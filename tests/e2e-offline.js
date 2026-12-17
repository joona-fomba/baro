// 📶 Messages écrits sans réseau : en attente (🕓), puis envoyés tout seuls au retour de la connexion (Edge headless)
// usage : node tests\e2e-offline.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-offline-'));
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
const ready = `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`;
const login = async (br, token) => {
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, ready, 15000);
};
const row = (name) => `[...document.querySelectorAll('#tab-chats .row')].find((r) => r.querySelector('.name')?.textContent === '${name}')`;
const preview = (name) => `${row(name)}?.querySelector('.preview')?.textContent`;
const say = (text) => `(() => { $('#msgInput').value = ${JSON.stringify(text)}; $('#msgInput').dispatchEvent(new Event('input')); $('#composer').requestSubmit(); return 0; })()`;
const outgoingCount = `document.querySelectorAll('#messages .bubble.outgoing').length`;
// Textes reçus par omar de la part de lena, dans l'ordre
const received = (uid) => `state.messages.filter((m) => m.from === '${uid}').map((m) => plain(m).text)`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-offline-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token);
  for (const [s1, s2, u1, u2] of [[sa, sb, a, b], [sa, sc, a, c]]) {
    await call(s1, 'friend:request', { userId: u2.user.id });
    await call(s2, 'friend:request', { userId: u1.user.id });
  }

  const bo = await openBrowser();
  await login(bo, b.token);
  const bl = await openBrowser();
  await login(bl, a.token);
  const omarKey = await bl.ev(`friend('${b.user.id}').key`);
  await bo.ev(`openChat(friend('${a.user.id}').key); 0`);
  await bl.ev(`openChat('${omarKey}'); 0`);
  await waitFor(bl, `!!state.messages && $('#messages .placeholder') !== null`);

  // ---- Plus de réseau : deux messages écrits ----
  await bl.ev(`socket.disconnect(); 0`);
  await assert(await waitFor(bl, `!socket.connected`), 'lena perd la connexion');
  await bl.ev(say('Message 1 sans réseau'));
  await assert(await waitFor(bl, `$('#toast').textContent.includes('partira tout seul')`), 'message : « 🕓 Pas de connexion : ton message partira tout seul… »');
  await bl.ev(say('Message 2 sans réseau'));
  await assert(await waitFor(bl, `${outgoingCount} === 2`), 'les 2 messages sont dans la discussion');
  await assert(await bl.ev(`[...document.querySelectorAll('#messages .bubble.outgoing .tick')].every((t) => t.textContent.trim() === '🕓')`), 'avec une petite horloge 🕓 (en attente)');
  await assert(await bl.ev(`[...document.querySelectorAll('#messages .bubble.outgoing')].map((b) => b.textContent).join('|')`).then((t) => t.indexOf('Message 1') < t.indexOf('Message 2')), 'dans le bon ordre');
  await assert(await bl.ev(`$('#msgInput').value`) === '', 'le champ est vidé');
  await assert(await bl.ev(`${preview('omar')}`) === '🕓 Toi : Message 2 sans réseau', 'liste : « 🕓 Toi : Message 2 sans réseau »');
  await assert(await bl.ev(`JSON.parse(localStorage.getItem('baroOutbox:${a.user.id}')).length`) === 2, 'gardés sur le téléphone en attendant');
  await shot(bl, 'hors-ligne-attente.png');
  await sleep(1000);
  await assert((await bo.ev(received(a.user.id))).length === 0, 'omar n\'a encore rien reçu');

  // ---- Le réseau revient : ils partent tout seuls, dans l'ordre ----
  await bl.ev(`socket.connect(); 0`);
  await assert(await waitFor(bo, `${received(a.user.id)}.join('|') === 'Message 1 sans réseau|Message 2 sans réseau'`, 15000), 'réseau revenu : omar reçoit les 2 messages, dans l\'ordre');
  await assert(await waitFor(bl, `${outgoingCount} === 0`), 'chez lena : plus d\'horloge 🕓');
  await assert(await bl.ev(`[...document.querySelectorAll('#messages .bubble.mine .tick')].map((t) => t.textContent.trim()).join(',')`).then((t) => /^(✓✓?,){1}✓✓?$/.test(t)), 'les 2 messages ont leur ✓ (envoyés)');
  await assert(await bl.ev(`localStorage.getItem('baroOutbox:${a.user.id}')`) === null, 'plus rien en attente sur le téléphone');
  await shot(bl, 'hors-ligne-envoye.png');

  // ---- Sans réseau, puis l'appli est fermée et rouverte : le message part quand même ----
  await bl.ev(`socket.disconnect(); 0`);
  await waitFor(bl, `!socket.connected`);
  await bl.ev(say("Écrit avant de fermer l'appli"));
  await waitFor(bl, `${outgoingCount} === 1`);
  await bl.send('Page.reload');
  await assert(await waitFor(bl, ready, 15000), 'lena rouvre l\'appli');
  await assert(await waitFor(bo, `${received(a.user.id)}.at(-1) === "Écrit avant de fermer l'appli"`, 15000), 'le message écrit avant de fermer part tout seul');
  await assert((await bo.ev(received(a.user.id))).length === 3, 'omar a bien 3 messages (pas de double)');

  // ---- Réponse du serveur perdue : renvoyé, mais reçu une seule fois ----
  await bl.ev(`openChat('${omarKey}'); 0`);
  await waitFor(bl, `state.messages.length >= 3`);
  await bl.ev(`(() => { const o = socket.emit; let n = 1; socket.emit = function (ev, ...args) {
    if (ev === 'message:send' && n-- > 0 && typeof args.at(-1) === 'function') { const cb = args.pop(); return o.call(this, ev, ...args, () => cb(new Error('operation has timed out'))); }
    return o.call(this, ev, ...args); }; return 0; })()`);
  await bl.ev(say('Réponse perdue'));
  await assert(await waitFor(bl, `$('#toast').textContent.includes('Connexion perdue')`), 'la réponse du serveur se perd : le message passe en attente 🕓');
  await assert(await waitFor(bl, `${outgoingCount} === 0`, 12000), 'il est renvoyé tout seul quelques secondes après');
  await sleep(1500);
  const texts = await bo.ev(received(a.user.id));
  await assert(texts.filter((t) => t === 'Réponse perdue').length === 1, 'omar ne le reçoit qu\'une seule fois (pas de doublon)');
  await assert(await bl.ev(`state.messages.filter((m) => plain(m).text === 'Réponse perdue').length`) === 1, 'et lena ne le voit qu\'une fois');

  // ---- Serveur : même identifiant envoyé deux fois → distribué une seule fois ----
  let gotByOmar = 0;
  sb.on('message:new', (m) => { if (m.from === a.user.id) gotByOmar++; });
  const env = await bl.ev(`(async () => (await encryptMessage(['${b.user.id}'], 'test', null)).enc)()`);
  const r1 = await call(sa, 'message:send', { to: b.user.id, enc: env, cid: 'abcdef1234567890' });
  const r2 = await call(sa, 'message:send', { to: b.user.id, enc: env, cid: 'abcdef1234567890' });
  await sleep(800);
  await assert(r1.message?.id && r1.message.id === r2.message?.id && r2.duplicate === true && gotByOmar === 1, 'serveur : un message renvoyé avec le même identifiant n\'est distribué qu\'une fois');
  const r3 = await call(sa, 'message:send', { to: b.user.id, enc: env, cid: '<script>' });
  await assert(!!r3.message?.id && r3.message.id !== r1.message.id, 'identifiant invalide : ignoré (message normal)');

  // ---- Envoi refusé (sami n'a jamais ouvert Baro) : ❗ puis supprimer ----
  await bl.ev(`openChat(friend('${c.user.id}').key); 0`);
  await bl.ev(`socket.disconnect(); 0`);
  await waitFor(bl, `!socket.connected`);
  await bl.ev(say('Pour sami'));
  await waitFor(bl, `${outgoingCount} === 1`);
  await bl.ev(`socket.connect(); 0`);
  await assert(await waitFor(bl, `!!document.querySelector('#messages .bubble.outgoing.failed') && document.querySelector('#messages .bubble.outgoing .tick').textContent.trim() === '❗'`, 15000), 'impossible de l\'envoyer : la bulle passe à ❗');
  await bl.ev(`document.querySelector('#messages .bubble.outgoing').click(); 0`);
  await assert(await waitFor(bl, `!$('#modal').classList.contains('hidden') && $('#modal').textContent.includes('chiffrement') && $('#modal').textContent.includes('Réessayer')`), 'en la touchant : la raison, « 🔁 Réessayer » et « 🗑️ Supprimer »');
  await shot(bl, 'hors-ligne-echec.png');
  await bl.ev(`[...document.querySelectorAll('#modal .sheet-action')].find((b) => b.textContent.includes('Réessayer')).click(); 0`);
  await assert(await waitFor(bl, `!!document.querySelector('#messages .bubble.outgoing.failed')`), 'réessayer : toujours impossible, reste ❗');
  await bl.ev(`document.querySelector('#messages .bubble.outgoing').click(); 0`);
  await waitFor(bl, `!$('#modal').classList.contains('hidden')`);
  await bl.ev(`[...document.querySelectorAll('#modal .sheet-action')].find((b) => b.textContent.includes('Supprimer')).click(); 0`);
  await assert(await waitFor(bl, `${outgoingCount} === 0 && localStorage.getItem('baroOutbox:${a.user.id}') === null`), 'supprimer : le message disparaît');

  // ---- Annuler un message en attente ----
  await bl.ev(`openChat('${omarKey}'); 0`);
  await bl.ev(`socket.disconnect(); 0`);
  await waitFor(bl, `!socket.connected`);
  await bl.ev(say('Finalement non'));
  await waitFor(bl, `${outgoingCount} === 1`);
  await bl.ev(`document.querySelector('#messages .bubble.outgoing').click(); 0`);
  await assert(await waitFor(bl, `$('#modal').textContent.includes("Annuler l'envoi")`), 'toucher un message 🕓 : « 🗑️ Annuler l\'envoi »');
  await bl.ev(`[...document.querySelectorAll('#modal .sheet-action')].find((b) => b.textContent.includes("Annuler l'envoi")).click(); 0`);
  await assert(await waitFor(bl, `${outgoingCount} === 0`), 'le message est annulé');

  // ---- Déconnexion avec un message en attente : on prévient ----
  await bl.ev(say('Encore en attente'));
  await waitFor(bl, `${outgoingCount} === 1`);
  await bl.ev(`window.__asked = ''; window.confirm = (t) => { window.__asked = t; return false; }; 0`);
  await bl.ev(`logout()`);
  await assert(await bl.ev(`window.__asked.includes('pas encore parti') && !$('#app').classList.contains('hidden')`), 'se déconnecter : « 1 message pas encore parti (🕓) sera perdu… » ; non = on reste');
  await bl.ev(`socket.connect(); 0`);
  await assert(await waitFor(bo, `${received(a.user.id)}.includes('Encore en attente')`, 15000), 'et le message part au retour du réseau');
  await assert(!(await bo.ev(received(a.user.id))).includes('Finalement non'), 'le message annulé n\'est jamais parti');

  for (const s of [sa, sb, sc]) s.close();
  console.log('\nTOUT PASSE (messages hors connexion)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
