// 📶 Photos et vocaux sans réseau : en attente (🕓) sur l'appareil, envoyés tout seuls au retour de la connexion
// usage : node tests\e2e-offline-media.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-offmedia-'));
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
const ready = `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`;
const login = async (br, token) => {
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, ready, 15000);
};
const row = (name) => `[...document.querySelectorAll('#tab-chats .row')].find((r) => r.querySelector('.name')?.textContent === '${name}')`;
const preview = (name) => `${row(name)}?.querySelector('.preview')?.textContent`;
const outgoing = `document.querySelectorAll('#messages .bubble.outgoing')`;
// Choisir une photo (fabriquée dans la page) comme avec 📎 → Photo
const sendPhoto = (color) => `(async () => {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  const g = cv.getContext('2d'); g.fillStyle = '${color}'; g.fillRect(0, 0, 320, 240);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  const file = new File([blob], 'photo.png', { type: 'image/png' });
  pickMedia();
  const input = $('#mediaInput'); const dt = new DataTransfer(); dt.items.add(file); input.files = dt.files;
  await input.onchange(); return 0; })()`;
const recordVoice = async (br, ms) => {
  await br.ev(`$('#composer').requestSubmit(); 0`);
  await waitFor(br, `$('#composer').classList.contains('recording')`);
  await sleep(ms);
  await br.ev(`$('#composer').requestSubmit(); 0`);
};
// Messages reçus par omar de la part de lena : 'photo', 'vocal' ou le texte
const received = (uid) => `state.messages.filter((m) => m.from === '${uid}').map((m) => { const p = plain(m); return p.image ? 'photo' : p.voice ? 'vocal' : p.text; })`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-offmedia-data-'));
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
  const omarKey = await bl.ev(`friend('${b.user.id}').key`);
  await bo.ev(`openChat(friend('${a.user.id}').key); 0`);
  await bl.ev(`openChat('${omarKey}'); 0`);
  await sleep(800);
  // Régression : le 📎 des discussions et celui des statuts avaient une fonction du même nom (la photo ne partait plus)
  await assert(await bl.ev(`pickMedia.toString().includes('sendOrQueue') && typeof pickStatusMedia === 'function'`), '📎 → Photo des discussions utilise la bonne fonction');

  // ---- Sans réseau : une photo, un vocal, puis un texte ----
  await bl.ev(`socket.disconnect(); 0`);
  await assert(await waitFor(bl, `!socket.connected`), 'lena perd la connexion');
  await bl.ev(sendPhoto('#e91e63'));
  await assert(await waitFor(bl, `$('#toast').textContent.includes('ta photo partira toute seule')`), 'photo : « 🕓 Pas de connexion : ta photo partira toute seule… »');
  await assert(await waitFor(bl, `${outgoing}.length === 1 && !!${outgoing}[0].querySelector('img')`), 'la photo est dans la discussion, avec 🕓');
  await recordVoice(bl, 2200);
  await assert(await waitFor(bl, `$('#toast').textContent.includes('ton message vocal partira tout seul')`), 'vocal : « 🕓 Pas de connexion : ton message vocal partira tout seul… »');
  await assert(await waitFor(bl, `${outgoing}.length === 2 && !!${outgoing}[1].querySelector('.voice-play')`), 'le vocal est dans la discussion, avec 🕓');
  await bl.ev(`$('#msgInput').value = 'Et un texte'; $('#composer').requestSubmit(); 0`);
  await assert(await waitFor(bl, `${outgoing}.length === 3`), 'puis un texte : 3 messages en attente');
  await assert(await bl.ev(`[...${outgoing}].every((b) => b.querySelector('.tick').textContent.trim() === '🕓')`), 'tous avec 🕓');
  await shot(bl, 'hors-ligne-photo-vocal.png');

  // On peut réécouter le vocal en attente (sans ouvrir le menu)
  await bl.ev(`${outgoing}[1].querySelector('.voice-play').click(); 0`);
  await assert(await waitFor(bl, `[...voices.values()].some((a) => !a.paused && a.currentTime > 0.2)`, 4000), 'le vocal en attente peut être réécouté');
  await assert(await bl.ev(`$('#modal').classList.contains('hidden')`), '(sans ouvrir le menu du message)');
  await bl.ev(`stopVoice(); 0`);

  // Les fichiers sont gardés sur l'appareil (IndexedDB)
  const cids = await bl.ev(`JSON.parse(localStorage.getItem('baroOutbox:${a.user.id}')).filter((o) => o.kind).map((o) => o.cid)`);
  await assert(cids.length === 2, 'liste d\'attente : la photo et le vocal');
  await assert(await bl.ev(`(async () => { const p = await idbGet('outbox:${a.user.id}:${cids[0]}'); const v = await idbGet('outbox:${a.user.id}:${cids[1]}'); return p?.image?.startsWith('data:image/') && v?.bytes?.byteLength > 1000; })()`), 'les fichiers sont gardés sur le téléphone');
  await bl.ev(`closeChat(); 0`);
  await assert(await waitFor(bl, `${preview('omar')} === '🕓 Toi : Et un texte'`), 'liste : « 🕓 Toi : Et un texte »');
  await bl.ev(`openChat('${omarKey}'); 0`);
  await sleep(1000);
  await assert((await bo.ev(received(a.user.id))).length === 0, 'omar n\'a encore rien reçu');

  // ---- L'appli est fermée puis rouverte (fichiers relus sur l'appareil), le réseau revient : tout part dans l'ordre ----
  await bl.send('Page.reload');
  await assert(await waitFor(bl, ready, 15000), 'lena rouvre l\'appli');
  await assert(await waitFor(bo, `${received(a.user.id)}.join('|') === 'photo|vocal|Et un texte'`, 20000), 'omar reçoit la photo, le vocal puis le texte, dans l\'ordre');
  const photoOk = await bo.ev(`(async () => { const m = state.messages.find((x) => plain(x).image); const img = new Image(); img.src = plain(m).image; await img.decode(); return img.width > 100; })()`);
  await assert(photoOk, 'la photo s\'affiche bien chez omar');
  const voice = await bo.ev(`(async () => { const v = plain(state.messages.find((x) => plain(x).voice)).voice; const buf = await (await fetch(v.url)).arrayBuffer(); const ctx = new AudioContext(); const d = (await ctx.decodeAudioData(buf)).duration; ctx.close(); return { d, meta: v.d }; })()`);
  await assert(voice.d > 1.5 && voice.d < 3.2 && voice.meta > 1.5 && voice.meta < 3.2, `le vocal se lit bien chez omar (${voice.d.toFixed(1)} s)`);
  await assert(await bl.ev(`localStorage.getItem('baroOutbox:${a.user.id}')`) === null, 'plus rien en attente');
  await assert(await bl.ev(`(async () => !(await idbGet('outbox:${a.user.id}:${cids[0]}')) && !(await idbGet('outbox:${a.user.id}:${cids[1]}')))()`), 'les fichiers en attente sont effacés du téléphone');
  await bl.ev(`openChat('${omarKey}'); 0`);
  await assert(await waitFor(bl, `state.messages.filter((m) => plain(m).image || plain(m).voice).length === 2 && ${outgoing}.length === 0`), 'chez lena : la photo et le vocal envoyés (✓)');

  // ---- Photo : réponse du serveur perdue → renvoyée, reçue une seule fois ----
  await bl.ev(`(() => { const o = socket.emit; let n = 1; socket.emit = function (ev, ...args) {
    if (ev === 'message:send' && n-- > 0 && typeof args.at(-1) === 'function') { const cb = args.pop(); return o.call(this, ev, ...args, () => cb(new Error('operation has timed out'))); }
    return o.call(this, ev, ...args); }; return 0; })()`);
  await bl.ev(sendPhoto('#2196f3'));
  await assert(await waitFor(bl, `$('#toast').textContent.includes('Connexion perdue : ta photo')`), 'la réponse se perd : la photo passe en attente 🕓');
  await assert(await waitFor(bl, `${outgoing}.length === 0`, 12000), 'elle est renvoyée toute seule');
  await sleep(1500);
  await assert((await bo.ev(received(a.user.id))).filter((x) => x === 'photo').length === 2, 'omar ne la reçoit qu\'une fois (2 photos en tout, pas 3)');

  // ---- Annuler un vocal en attente : le fichier est effacé ----
  await bl.ev(`socket.disconnect(); 0`);
  await waitFor(bl, `!socket.connected`);
  await recordVoice(bl, 1500);
  await waitFor(bl, `${outgoing}.length === 1`);
  const vcid = await bl.ev(`${outgoing}[0].dataset.cid`);
  await bl.ev(`${outgoing}[0].querySelector('.meta').click(); 0`);
  await waitFor(bl, `$('#modal').textContent.includes("Annuler l'envoi")`);
  await bl.ev(`[...document.querySelectorAll('#modal .sheet-action')].find((b) => b.textContent.includes("Annuler l'envoi")).click(); 0`);
  await assert(await waitFor(bl, `${outgoing}.length === 0`), 'vocal en attente annulé');
  await assert(await waitFor(bl, `(async () => !(await idbGet('outbox:${a.user.id}:${vcid}')))()`), 'et son fichier est effacé du téléphone');

  // ---- Fichier perdu sur l'appareil : ❗ au lieu de bloquer les suivants ----
  await bl.ev(sendPhoto('#4caf50'));
  await waitFor(bl, `${outgoing}.length === 1`);
  const pcid = await bl.ev(`${outgoing}[0].dataset.cid`);
  await bl.ev(`(async () => { outboxMedia.clear(); await idbDel('outbox:${a.user.id}:${pcid}'); return 0; })()`);
  await bl.ev(`$('#msgInput').value = 'Après la photo perdue'; $('#composer').requestSubmit(); 0`);
  await bl.ev(`socket.connect(); 0`);
  await assert(await waitFor(bl, `!!document.querySelector('#messages .bubble.outgoing.failed')`, 15000), 'photo introuvable : ❗');
  await assert(await waitFor(bo, `${received(a.user.id)}.at(-1) === 'Après la photo perdue'`, 15000), 'le message suivant part quand même');
  await bl.ev(`document.querySelector('#messages .bubble.outgoing.failed').click(); 0`);
  await assert(await waitFor(bl, `$('#modal').textContent.includes('Photo introuvable')`), 'en la touchant : « Photo introuvable sur cet appareil »');
  await bl.ev(`closeModal(); 0`);

  for (const s of [sa, sb]) s.close();
  console.log('\nTOUT PASSE (photos et vocaux hors connexion)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
