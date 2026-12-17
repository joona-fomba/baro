// ⏩ Vocaux en accéléré : bouton 1× / 1,5× / 2× sur les messages vocaux (Edge headless, micro simulé)
// usage : node tests\e2e-voice-speed.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-vspeed-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--window-size=400,700',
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
const shot = async (br, file) => { if (!process.env.SHOTS) return; await sleep(400); const { data } = await br.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.SHOTS, file), Buffer.from(data, 'base64')); };
const waitFor = async (b, expr, ms = 8000) => {
  for (let t = 0; t < ms; t += 200) { if (await b.ev(expr).catch(() => false)) return true; await sleep(200); }
  return false;
};
const startServer = async () => {
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000' };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);
};
const sock = (token) => new Promise((res, rej) => {
  const s = io(URL, { auth: { token }, transports: ['websocket'] });
  s.on('connect', () => res(s)); s.on('connect_error', rej);
});
const call = (s, ev, data, ms = 60000) => new Promise((res) => s.timeout(ms).emit(ev, data, (err, r) => res(err ? { error: 'timeout' } : r || {})));
const login = async (token) => {
  const br = await openBrowser();
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`, 15000);
  return br;
};
const labels = `[...document.querySelectorAll('#messages .voice-speed')].map((b) => b.textContent).join('|')`;
const clickSpeed = (i) => `document.querySelectorAll('#messages .voice-speed')[${i}].click(); 0`;
const playFirst = `document.querySelector('#messages .voice-play').click(); 0`;
const firstAudio = `voices.get(document.querySelector('#messages .voice').dataset.id)`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-vspeed-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar');
  const sa = await sock(a.token), sb = await sock(b.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });

  const bl = await login(a.token);
  const bo = await login(b.token);
  await bl.ev(`openChat(friend('${b.user.id}').key); 0`);
  await bo.ev(`openChat(friend('${a.user.id}').key); 0`);

  // Lena envoie deux vocaux (de 4 s et 2 s)
  for (const ms of [4000, 2000]) {
    await bl.ev(`$('#composer').requestSubmit(); 0`);
    await assert(await waitFor(bl, `$('#composer').classList.contains('recording')`), `lena enregistre un vocal (${ms / 1000} s)`);
    await sleep(ms);
    await bl.ev(`$('#composer').requestSubmit(); 0`);
    await waitFor(bl, `!$('#composer').classList.contains('recording')`);
  }
  await assert(await waitFor(bo, `document.querySelectorAll('#messages .voice').length === 2`, 20000), 'omar reçoit les 2 vocaux');
  await assert(await bo.ev(labels) === '1×|1×', 'chaque vocal a un bouton « 1× »');

  // 1× → 1,5× : le changement vaut pour tous les vocaux
  await bo.ev(clickSpeed(1));
  await assert(await bo.ev(labels) === '1,5×|1,5×', 'toucher « 1× » → « 1,5× » sur tous les vocaux');
  await assert(await bo.ev(`document.querySelector('#messages .voice-speed').classList.contains('on')`), 'le bouton est en couleur quand la vitesse n\'est pas 1×');

  // Lecture à 1,5× (voix pas plus aiguë)
  await bo.ev(playFirst);
  await assert(await waitFor(bo, `!${firstAudio}.paused`), 'omar écoute le premier vocal');
  await assert(await bo.ev(`${firstAudio}.playbackRate`) === 1.5, 'lecture à 1,5×');
  await assert(await bo.ev(`${firstAudio}.preservesPitch !== false`), 'la voix garde sa hauteur (pas de voix de « souris »)');
  await shot(bo, 'vocal-vitesse.png');

  // Pendant la lecture : 1,5× → 2× s'applique tout de suite
  await bo.ev(clickSpeed(0));
  await assert(await bo.ev(labels) === '2×|2×', 'toucher « 1,5× » → « 2× »');
  await assert(await bo.ev(`${firstAudio}.playbackRate`) === 2 && await bo.ev(`!${firstAudio}.paused`), 'le vocal en cours passe à 2× sans s\'arrêter');
  await bo.ev(`stopVoice(); 0`);

  // Retenu après rechargement de la page
  await bo.send('Page.reload');
  await waitFor(bo, `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`, 15000);
  await bo.ev(`openChat(friend('${a.user.id}').key); 0`);
  await assert(await waitFor(bo, `document.querySelectorAll('#messages .voice').length === 2`, 15000) && await bo.ev(labels) === '2×|2×', 'après rechargement : toujours « 2× »');
  await bo.ev(playFirst);
  await assert(await waitFor(bo, `!${firstAudio}.paused`) && await bo.ev(`${firstAudio}.playbackRate`) === 2, 'et la lecture se fait bien à 2×');
  await bo.ev(`stopVoice(); 0`);

  // 2× → 1× : retour à la normale
  await bo.ev(clickSpeed(0));
  await assert(await bo.ev(labels) === '1×|1×', 'toucher « 2× » → « 1× »');
  await assert(await bo.ev(`!document.querySelector('#messages .voice-speed').classList.contains('on')`), 'le bouton redevient discret');
  await bo.ev(playFirst);
  await assert(await waitFor(bo, `!${firstAudio}.paused`) && await bo.ev(`${firstAudio}.playbackRate`) === 1, 'lecture à vitesse normale');
  await bo.ev(`stopVoice(); 0`);

  // Valeur bidon dans le stockage : on revient à 1×
  await bo.ev(`localStorage.setItem('baro-voice-speed', '16'); 0`);
  await bo.send('Page.reload');
  await waitFor(bo, `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`, 15000);
  await assert(await bo.ev(`voiceSpeed`) === 1, 'vitesse inconnue dans le stockage : 1× par défaut');

  // Le vocal de lena (expéditrice) a aussi le bouton
  await assert(await waitFor(bl, `document.querySelectorAll('#messages .voice .voice-speed').length === 2`), 'lena voit aussi le bouton sur ses vocaux envoyés');

  for (const s of [sa, sb]) s.close();
  console.log('\nTOUT PASSE (vocaux en accéléré)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
