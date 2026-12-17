// « en train d'enregistrer un vocal… » : visible chez l'ami pendant l'enregistrement (Edge headless, micro simulé)
// usage : node tests\e2e-voice-typing.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-vtyping-'));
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
const head = `$('#chatPeer .sub').textContent`;
const rowPreview = (name) => `[...document.querySelectorAll('#tab-chats .row')].find((r) => r.querySelector('.name')?.textContent === '${name}')?.querySelector('.preview')?.textContent`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-vtyping-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token);
  for (const [s1, s2, u1, u2] of [[sa, sb, a, b], [sa, sc, a, c], [sb, sc, b, c]]) {
    await call(s1, 'friend:request', { userId: u2.user.id });
    await call(s2, 'friend:request', { userId: u1.user.id });
  }

  const bl = await login(a.token);
  const bo = await login(b.token);
  await bl.ev(`openChat(friend('${b.user.id}').key); 0`);
  await bo.ev(`openChat(friend('${a.user.id}').key); 0`);
  await assert(await waitFor(bo, `${head} === 'en ligne'`), 'omar a la discussion ouverte : « en ligne »');

  // ---- Lena touche 🎤 : omar voit « 🎤 en train d'enregistrer un vocal… » ----
  await bl.ev(`$('#composer').requestSubmit(); 0`);
  await assert(await waitFor(bl, `$('#composer').classList.contains('recording')`), 'lena enregistre (micro simulé)');
  await assert(await waitFor(bo, `${head} === '🎤 enregistre un vocal…'`), 'omar voit « 🎤 enregistre un vocal… » en haut');
  await assert(await bo.ev(`(() => { const s = $('#chatPeer .sub'); return s.scrollWidth <= s.clientWidth; })()`), 'le texte tient en entier (écran de 400 px)');
  await shot(bo, 'vocal-en-cours.png');
  await bo.ev(`closeChat(); 0`);
  await assert(await waitFor(bo, `${rowPreview('lena')} === '🎤 enregistre un vocal…'`), 'et dans la liste des discussions');
  await bo.ev(`openChat(friend('${a.user.id}').key); 0`);
  // Enregistrement long : l'indication reste (rappel toutes les 3 s, effacement après 5 s sans nouvelle)
  await sleep(7000);
  await assert(await bo.ev(`${head} === '🎤 enregistre un vocal…'`), 'après 7 s d\'enregistrement : toujours affiché');

  // Annuler : l'indication disparaît tout de suite
  await bl.ev(`$('#recCancel').click(); 0`);
  await assert(await waitFor(bo, `${head} === 'en ligne'`, 2000), 'lena annule : « en ligne » de nouveau (en moins de 2 s)');

  // Enregistrer puis envoyer : disparaît, et le vocal arrive
  await bl.ev(`$('#composer').requestSubmit(); 0`);
  await assert(await waitFor(bo, `${head}.includes('enregistre un vocal')`), 'lena enregistre de nouveau');
  await sleep(1800);
  await bl.ev(`$('#composer').requestSubmit(); 0`); // ➤ envoie
  await assert(await waitFor(bo, `${head} === 'en ligne'`, 3000), 'lena envoie : l\'indication disparaît');
  await assert(await waitFor(bo, `state.messages.some((m) => m.from === '${a.user.id}' && plain(m).voice)`, 15000), 'le message vocal arrive chez omar');

  // Écrire du texte : toujours « en train d'écrire… »
  await bl.ev(`$('#msgInput').value = 'Salut'; $('#msgInput').dispatchEvent(new Event('input')); 0`);
  await assert(await waitFor(bo, `${head} === "en train d'écrire…"`), 'écrire du texte : « en train d\'écrire… » (inchangé)');
  await bl.ev(`$('#msgInput').value = ''; stopTyping(); 0`);
  await waitFor(bo, `${head} === 'en ligne'`);

  // ---- Groupe : « 🎤 lena enregistre un vocal… · sami écrit… » ----
  const g = await call(sa, 'group:create', { name: 'Famille', memberIds: [b.user.id, c.user.id] });
  const gid = g.group?.id || g.id;
  await assert(!!gid, 'groupe « Famille » créé');
  await assert(await waitFor(bl, `!!group('${gid}')`) && await waitFor(bo, `!!group('${gid}')`), 'le groupe apparaît chez lena et omar');
  await bl.ev(`openChat('g:${gid}'); 0`);
  await bo.ev(`openChat('g:${gid}'); 0`);
  await bl.ev(`$('#composer').requestSubmit(); 0`);
  await assert(await waitFor(bo, `${head} === '🎤 lena enregistre un vocal…'`), 'dans le groupe : « 🎤 lena enregistre un vocal… »');
  sc.emit('typing', { groupId: gid, typing: true });
  await assert(await waitFor(bo, `${head} === '🎤 lena enregistre un vocal… · sami écrit…'`), 'avec sami qui écrit : « 🎤 lena enregistre un vocal… · sami écrit… »');
  await shot(bo, 'vocal-en-cours-groupe.png');
  await bl.ev(`$('#recCancel').click(); 0`);
  await assert(await waitFor(bo, `${head} === 'sami écrit…'`, 2000), 'lena annule : il reste « sami écrit… »');

  // ---- Le serveur ne relaie que « voice » (rien d'autre) ----
  const got = [];
  sb.on('typing', (d) => got.push(d));
  sa.emit('typing', { to: b.user.id, typing: true, kind: '<img src=x>' });
  sa.emit('typing', { to: b.user.id, typing: false, kind: 'voice' });
  await sleep(600);
  await assert(got.length === 2 && got[0].kind === undefined && got[1].kind === undefined, 'type inconnu ignoré ; « voice » seulement quand on enregistre');

  for (const s of [sa, sb, sc]) s.close();
  console.log('\nTOUT PASSE (en train d\'enregistrer un vocal)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); await cleanup(); process.exit(1); });
