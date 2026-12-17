// 📵 Bandeau « Pas de connexion » en haut de l'appli (Edge headless, coupure simulée)
// usage : node tests\e2e-netbanner.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-netbanner-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--window-size=400,700',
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
  for (let t = 0; t < ms; t += 100) { if (await b.ev(expr).catch(() => false)) return true; await sleep(100); }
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
const ready = `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`;
const login = async (br, token) => {
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, ready, 15000);
};
const bar = `$('#netBanner')`;
const shown = `!${bar}.classList.contains('hidden')`;
const text = `${bar}.textContent`;
const airplane = (br, on) => br.send('Network.emulateNetworkConditions', { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-netbanner-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar');
  const sa = await sock(a.token), sb = await sock(b.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });
  const bo = await openBrowser();
  await login(bo, b.token); // clé de chiffrement d'omar
  const bl = await openBrowser();
  await bl.send('Network.enable');
  await login(bl, a.token);
  await assert(await bl.ev(`$('#netBanner').classList.contains('hidden') && !document.body.classList.contains('net-down')`), 'connecté : pas de bandeau');
  const gotByOmar = [];
  sb.on('message:new', (m) => gotByOmar.push(m.id));

  // ---- Connexion au serveur perdue ----
  await bl.ev(`socket.disconnect(); 0`);
  await sleep(400);
  await assert(!(await bl.ev(shown)), 'les 0,4 premières secondes : rien (pas de clignotement pour une micro-coupure)');
  await assert(await waitFor(bl, shown, 3000), 'puis le bandeau apparaît');
  await assert(await bl.ev(text) === '📵 Connexion perdue · reconnexion…', 'texte : « 📵 Connexion perdue · reconnexion… »');
  await assert(await bl.ev(`(() => { const b = $('#netBanner').getBoundingClientRect(), s = $('.side-head').getBoundingClientRect(); return b.top === 0 && b.height > 20 && s.top >= b.bottom - 1; })()`), 'il est tout en haut et ne cache rien (l\'appli descend)');
  await assert(await bl.ev(`$('#toast').classList.contains('hidden') || !$('#toast').textContent.includes('reconnexion')`), 'plus de message « Connexion perdue » qui disparaît en bas');

  // Un message envoyé pendant la coupure : compté dans le bandeau
  await bl.ev(`openChat(friend('${b.user.id}').key); 0`);
  await bl.ev(`$('#msgInput').value = 'Pendant la coupure'; $('#composer').requestSubmit(); 0`);
  await assert(await waitFor(bl, `${text} === '📵 Connexion perdue · reconnexion… · 1 en attente 🕓'`), 'un message envoyé : « · 1 en attente 🕓 »');
  await assert(await bl.ev(`(() => { const b = $('#netBanner').getBoundingClientRect(), h = $('#chatPeer').getBoundingClientRect(); return h.top >= b.bottom - 1; })()`), 'dans la discussion aussi, l\'en-tête reste visible');
  await shot(bl, 'bandeau-coupure.png');

  // Le téléphone passe en mode avion : le bandeau le dit
  await airplane(bl, true);
  await assert(await waitFor(bl, `${text} === '📵 Pas de connexion internet · 1 en attente 🕓'`, 4000), 'mode avion : « 📵 Pas de connexion internet · 1 en attente 🕓 »');
  await airplane(bl, false);
  await assert(await waitFor(bl, `${text}.startsWith('📵 Connexion perdue')`, 4000), 'réseau revenu, serveur pas encore : « Connexion perdue · reconnexion… »');

  // ---- Retour de la connexion ----
  await bl.ev(`socket.connect(); 0`);
  await assert(await waitFor(bl, `${bar}.classList.contains('up') && ${text} === '✅ Connexion rétablie'`, 8000), 'reconnecté : « ✅ Connexion rétablie » en vert');
  await assert(await waitFor(bl, `${bar}.classList.contains('hidden') && !document.body.classList.contains('net-down')`, 4000), 'qui disparaît après 2 secondes');
  await assert(await waitFor(bl, `document.querySelectorAll('#messages .bubble.outgoing').length === 0`) && gotByOmar.length === 1, 'et le message en attente est parti');

  // ---- Micro-coupure : rien ne s'affiche ----
  let seen = false;
  await bl.ev(`socket.disconnect(); setTimeout(() => socket.connect(), 300); 0`);
  for (let t = 0; t < 2500; t += 100) { if (await bl.ev(shown)) seen = true; await sleep(100); }
  await assert(!seen && await bl.ev(`socket.connected`), 'coupure de 0,3 s : pas de bandeau du tout');

  // ---- Vrai mode avion (le téléphone le sait tout de suite) ----
  await airplane(bl, true);
  await assert(await waitFor(bl, `${shown} && ${text}.startsWith('📵 Pas de connexion internet')`, 4000), 'mode avion : bandeau « Pas de connexion internet »');
  const t0 = Date.now();
  await bl.ev(`$('#msgInput').value = 'En mode avion'; $('#composer').requestSubmit(); 0`);
  const queuedFast = await waitFor(bl, `$('#toast').textContent.includes('Pas de connexion') && document.querySelectorAll('#messages .bubble.outgoing').length === 1`, 3000);
  await assert(queuedFast, `le message passe en attente 🕓 tout de suite (${((Date.now() - t0) / 1000).toFixed(1)} s, pas 15 s)`);
  await airplane(bl, false);
  await assert(await waitFor(bl, `${text} === '✅ Connexion rétablie' || $('#netBanner').classList.contains('hidden')`, 15000), 'fin du mode avion : Baro se reconnecte tout seul');
  await assert(await waitFor(bl, `document.querySelectorAll('#messages .bubble.outgoing').length === 0`, 15000), 'et le message part');
  await sleep(800);
  await assert(gotByOmar.length === 2, 'omar a reçu les 2 messages (une seule fois chacun)');

  // ---- Déconnexion du compte : pas de bandeau sur l'écran de connexion ----
  await bl.ev(`socket.disconnect(); 0`);
  await waitFor(bl, shown, 3000);
  await bl.ev(`logout()`);
  await assert(await waitFor(bl, `!$('#auth').classList.contains('hidden') && ${bar}.classList.contains('hidden') && !document.body.classList.contains('net-down')`), 'déconnecté du compte : plus de bandeau');

  for (const s of [sa, sb]) s.close();
  console.log('\nTOUT PASSE (bandeau « Pas de connexion »)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
