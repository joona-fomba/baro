// 🔊 Lecture enchaînée des vocaux : quand un vocal finit, le vocal suivant démarre tout seul (Edge headless, micro simulé)
// usage : node tests\e2e-voice-chain.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-vchain-'));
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
const recordVoice = async (br, ms) => {
  await br.ev(`$('#composer').requestSubmit(); 0`);
  await waitFor(br, `$('#composer').classList.contains('recording')`);
  await sleep(ms);
  const n = await br.ev(`state.messages.length`);
  await br.ev(`$('#composer').requestSubmit(); 0`);
  await waitFor(br, `state.messages.length > ${n}`, 15000);
};

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-vchain-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar');
  const sa = await sock(a.token), sb = await sock(b.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });

  const bo = await openBrowser();
  await login(bo, b.token);
  const bl = await openBrowser();
  await login(bl, a.token);
  await bl.ev(`openChat(friend('${b.user.id}').key); 0`);
  await sleep(600);

  // lena envoie : vocal 1, vocal 2, vocal 3, un texte, puis vocal 4
  for (let i = 0; i < 3; i++) await recordVoice(bl, 1500);
  await bl.ev(`$('#msgInput').value = 'Un texte au milieu'; $('#composer').requestSubmit(); 0`);
  await waitFor(bl, `state.messages.some((m) => plain(m).text === 'Un texte au milieu')`);
  await recordVoice(bl, 1500);

  await bo.ev(`openChat(friend('${a.user.id}').key); 0`);
  await assert(await waitFor(bo, `state.messages.filter((m) => plain(m).voice).length === 4 && document.querySelectorAll('#messages .voice').length === 4`, 15000), 'omar a 4 vocaux (3 à la suite, un texte, puis 1)');
  const ids = await bo.ev(`state.messages.filter((m) => plain(m).voice).map((m) => m.id)`);
  const playing = (id) => `(() => { const a = voices.get('${id}'); return !!a && !a.paused && a.currentTime > 0; })()`;
  const playBtn = (id) => `document.querySelector('#messages .voice[data-id="${id}"] .voice-play')`;

  // ---- omar écoute le 1er : les 2 suivants s'enchaînent ----
  await bo.ev(`${playBtn(ids[0])}.click(); 0`);
  await assert(await waitFor(bo, playing(ids[0]), 4000), 'omar écoute le vocal 1');
  await assert(await waitFor(bo, playing(ids[1]), 6000), 'à la fin du vocal 1, le vocal 2 démarre tout seul 🔊');
  await assert(await bo.ev(`voices.get('${ids[0]}').paused && ${playBtn(ids[0])}.textContent === '▶' && ${playBtn(ids[1])}.textContent === '⏸'`), 'le bouton suit (1 : ▶, 2 : ⏸)');
  await assert(await waitFor(bo, playing(ids[2]), 6000), 'puis le vocal 3');
  // Après le 3e : un texte, donc on s'arrête
  await assert(await waitFor(bo, `voices.get('${ids[2]}').paused && playingId === null`, 6000), 'le vocal 3 se termine…');
  await sleep(1200);
  await assert(!(await bo.ev(`!!voices.get('${ids[3]}') && !voices.get('${ids[3]}').paused`)), '…et le vocal 4 ne démarre pas (un texte entre les deux)');

  // ---- Pause à la main : pas d'enchaînement ----
  await bo.ev(`${playBtn(ids[0])}.click(); 0`);
  await waitFor(bo, playing(ids[0]), 4000);
  await bo.ev(`${playBtn(ids[0])}.click(); 0`); // ⏸
  await sleep(2500);
  await assert(await bo.ev(`voices.get('${ids[0]}').paused && voices.get('${ids[1]}').paused`), 'mis en pause à la main : rien ne démarre');

  // ---- Vitesse 2× : gardée pour les vocaux enchaînés ----
  await bo.ev(`document.querySelector('#messages .voice-speed').click(); document.querySelector('#messages .voice-speed').click(); 0`); // 1× → 1,5× → 2×
  await assert(await bo.ev(`voiceSpeed`) === 2, 'omar passe en 2×');
  await bo.ev(`voices.get('${ids[1]}').currentTime = 0; ${playBtn(ids[1])}.click(); 0`);
  await assert(await waitFor(bo, playing(ids[2]), 6000), 'vocal 2 → vocal 3 enchaîné');
  await assert(await bo.ev(`voices.get('${ids[2]}').playbackRate`) === 2, 'le vocal enchaîné est lu à 2× aussi');

  // ---- Quitter la discussion : l'enchaînement s'arrête ----
  await bo.ev(`stopVoice(); voices.get('${ids[0]}').currentTime = 0; ${playBtn(ids[0])}.click(); 0`);
  await waitFor(bo, playing(ids[0]), 4000);
  await bo.ev(`stopVoice(); closeChat(); 0`);
  await sleep(2500);
  await assert(await bo.ev(`[...voices.values()].every((a) => a.paused)`), 'discussion fermée : plus aucun vocal ne joue');

  for (const s of [sa, sb]) s.close();
  console.log('\nTOUT PASSE (lecture enchaînée des vocaux)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
