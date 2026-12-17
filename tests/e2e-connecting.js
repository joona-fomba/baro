// Partage de position : chiffrement, carte, envoi, refus d'accès (Edge headless, GPS simulé)
// usage : node e2e-voice.js <dossier chat-app>
const APP = process.argv[2];
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require(APP + '/node_modules/socket.io-client');
const PORT = 3998;
const URL = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let srv, browsers = [], dataDir;
const cleanup = async () => {
  for (const b of browsers) await b.close().catch(() => {});
  if (srv) srv.kill();
  await sleep(300);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
};
const assert = async (c, m) => { if (!c) { console.error('FAIL:', m); await cleanup(); process.exit(1); } console.log('ok -', m); };

async function openBrowser() {
  const exe = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((b) => fs.existsSync(b));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-loc-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required',
    `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100 && !port; i++) { await sleep(100); try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} }
  const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pending = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); } };
  const send = (method, params = {}) => new Promise((r, j) => { const i = ++id; pending.set(i, { r, j }); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const close = async () => { ws.close(); proc.kill(); await new Promise((r) => (proc.exitCode !== null ? r() : proc.on('exit', r))); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch {} };
  const b = { send, ev, close };
  browsers.push(b);
  return b;
}
const shot = async (br, file) => { if (!process.env.SHOTS) return; await br.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 700, deviceScaleFactor: 1, mobile: true }); await sleep(400); const { data } = await br.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.SHOTS, file), Buffer.from(data, 'base64')); };
const waitFor = async (b, expr, ms = 8000) => {
  for (let t = 0; t < ms; t += 200) { if (await b.ev(expr)) return true; await sleep(200); }
  return false;
};

const startServer = async (extra = {}) => {
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000', ...extra };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);
};
const stopServer = async () => { srv.kill('SIGTERM'); await new Promise((r) => (srv.exitCode !== null ? r() : srv.on('exit', r))); srv = null; };
const readDb = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
const upl = (u) => path.join(dataDir, 'uploads', path.basename(u));

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-conn-data-'));
  await startServer({});
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena');
  const br = await openBrowser();
  const vis = (sel) => br.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && getComputedStyle(e).display !== 'none'; })()`);

  // 1. Sans compte : pas de roue, écran de connexion
  await br.send('Page.navigate', { url: URL });
  await assert(await waitFor(br, `typeof state !== 'undefined' && !$('#auth').classList.contains('hidden')`), 'sans compte : écran de connexion');
  await assert(!(await vis('#connecting')), 'sans compte : la roue est cachée');

  // 2. Avec compte : la roue est là au départ (dans le HTML), puis disparaît une fois connecté
  await assert((await (await fetch(URL + '/')).text()).includes('id="connecting" class="connecting"'), 'la roue est visible dès le HTML (avant le JS)');
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(a.token)})`);
  await br.send('Page.navigate', { url: URL });
  await assert(await waitFor(br, `typeof state !== 'undefined' && !!state.me && !$('#app').classList.contains('hidden')`), 'connectée : appli affichée');
  await assert(!(await vis('#connecting')), 'connectée : la roue a disparu');
  await assert(await waitFor(br, `!!navigator.serviceWorker.controller`), 'service worker actif');
  await assert(await waitFor(br, `caches.open('baro-shell-v1').then((c) => c.keys()).then((k) => k.length >= 5)`), 'copie de l\'appli gardée sur le téléphone');

  // 3. Serveur « endormi » : l'appli s'ouvre quand même sur « Connexion... »
  await stopServer();
  await br.send('Page.navigate', { url: URL });
  await assert(await waitFor(br, `document.readyState === 'complete' && !!document.querySelector('#connecting')`), 'serveur arrêté : la page s\'ouvre quand même (copie)');
  await assert(await vis('#connecting'), 'serveur arrêté : roue « Connexion... » affichée');
  await assert((await br.ev(`$('#connecting .connecting-text').textContent`)) === 'Connexion...', 'texte « Connexion... »');
  await assert((await br.ev(`getComputedStyle($('#connecting .spinner')).animationName`)) === 'spin', 'la roue tourne');
  await assert(!(await vis('#connectingHint')), 'pas encore de message d\'attente');
  await shot(br, 'connexion-roue.png');
  await assert(await waitFor(br, `getComputedStyle($('#connectingHint')).display !== 'none'`, 9000), 'après 6 s : « Baro se réveille… »');
  await shot(br, 'connexion-reveil.png');

  // 4. Le serveur se réveille : l'appli apparaît toute seule
  await startServer({});
  await assert(await waitFor(br, `!!state.me && !$('#app').classList.contains('hidden') && getComputedStyle($('#connecting')).display === 'none'`, 20000), 'serveur réveillé : appli affichée, roue partie');

  // 5. Les appels API ne passent jamais par la copie
  await assert(await br.ev(`caches.open('baro-shell-v1').then((c) => c.keys()).then((k) => k.every((r) => !new URL(r.url).pathname.startsWith('/api')))`), 'rien de l\'API dans la copie');

  console.log('\nTOUT PASSE (écran Connexion)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); await cleanup(); process.exit(1); });

