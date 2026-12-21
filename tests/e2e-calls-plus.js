// 📞 Appels audio, 📋 historique des appels, 🔁 « Rappeler » depuis la notification d'appel manqué,
// 🖼️ fond d'écran de chaque discussion — Edge headless, faux service de notifications en https local
// usage : node tests\e2e-calls-plus.js <dossier chat-app>
const APP = process.argv[2];
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const forge = require(APP + '/node_modules/node-forge');
const ece = require(APP + '/node_modules/http_ece');
const { io } = require(APP + '/node_modules/socket.io-client');
const PORT = 3998, PUSH_PORT = 3997;
const URL = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let srv, pushSrv, browsers = [], dataDir;
const cleanup = async () => {
  for (const b of browsers) await b.close().catch(() => {});
  if (srv) srv.kill();
  pushSrv?.close();
  await sleep(300);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
};
const assert = async (c, m) => { if (!c) { console.error('FAIL:', m); await cleanup(); process.exit(1); } console.log('ok -', m); };

async function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pending = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); } };
  const send = (method, params = {}) => new Promise((r, j) => { const i = ++id; pending.set(i, { r, j }); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { ws, send, ev };
}
async function openBrowser() {
  const exe = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((b) => fs.existsSync(b));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-cplus-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--window-size=400,700',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required',
    `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100 && !port; i++) { await sleep(100); try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} }
  const list = async () => (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = await cdp((await list()).find((p) => p.type === 'page').webSocketDebuggerUrl);
  const close = async () => { page.ws.close(); proc.kill(); await new Promise((r) => (proc.exitCode !== null ? r() : proc.on('exit', r))); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch {} };
  const worker = async () => {
    for (let i = 0; i < 50; i++) {
      const t = (await list()).find((x) => x.type === 'service_worker' && x.url.includes('/sw.js'));
      if (t) return cdp(t.webSocketDebuggerUrl);
      await sleep(200);
    }
    throw new Error('service worker introuvable');
  };
  const b = { ...page, close, worker };
  browsers.push(b);
  return b;
}
const shot = async (br, file) => { if (!process.env.SHOTS) return; await sleep(400); const { data } = await br.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.SHOTS, file), Buffer.from(data, 'base64')); };
const waitFor = async (b, expr, ms = 8000) => {
  for (let t = 0; t < ms; t += 150) { if (await b.ev(expr).catch(() => false)) return true; await sleep(150); }
  return false;
};
const until = async (fn, ms = 8000) => { for (let t = 0; t < ms; t += 100) { if (fn()) return true; await sleep(100); } return false; };
const sock = (token) => new Promise((res, rej) => {
  const s = io(URL, { auth: { token }, transports: ['websocket'] });
  s.on('connect', () => res(s)); s.on('connect_error', rej);
});
const call = (s, ev, data, ms = 60000) => new Promise((res) => s.timeout(ms).emit(ev, data, (err, r) => res(err ? { error: 'timeout' } : r || {})));
const ready = `typeof state !== 'undefined' && !!state.me && !$('#app').classList.contains('hidden')`;
const login = async (br, token) => {
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, ready, 15000);
};
const setVisible = (visible) => `(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => ${visible ? "'visible'" : "'hidden'"} });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${!visible} });
  document.dispatchEvent(new Event('visibilitychange')); return 0; })()`;
function startPushService() {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey; cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 3600e3); cert.validity.notAfter = new Date(Date.now() + 24 * 3600e3);
  const attrs = [{ name: 'commonName', value: '127.0.0.1' }];
  cert.setSubject(attrs); cert.setIssuer(attrs); cert.sign(keys.privateKey, forge.md.sha256.create());
  const received = [];
  pushSrv = https.createServer({ key: forge.pki.privateKeyToPem(keys.privateKey), cert: forge.pki.certificateToPem(cert) }, (req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { received.push({ path: req.url, body: Buffer.concat(chunks) }); res.writeHead(201); res.end(); });
  });
  return new Promise((r) => pushSrv.listen(PUSH_PORT, '127.0.0.1', () => r(received)));
}
const phone = (() => { const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys(); return { ecdh, auth: crypto.randomBytes(16) }; })();
const subscription = { endpoint: `https://127.0.0.1:${PUSH_PORT}/omar`, keys: { p256dh: phone.ecdh.getPublicKey().toString('base64url'), auth: phone.auth.toString('base64url') } };
const readPush = (r) => JSON.parse(ece.decrypt(r.body, { version: 'aes128gcm', privateKey: phone.ecdh, authSecret: phone.auth }).toString());
const callText = `$('#callInfo').textContent`;
const overlayOpen = `!$('#callOverlay').classList.contains('hidden')`;
const overlayClosed = `$('#callOverlay').classList.contains('hidden')`;
const incoming = (what) => `${overlayOpen} && !$('#acceptCall').classList.contains('hidden') && ${callText}.includes('${what}')`;
const rowsText = `[...document.querySelectorAll('#tab-calls .call-row')].map((r) => r.textContent)`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-cplus-data-'));
  const received = await startPushService();
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000', NODE_TLS_REJECT_UNAUTHORIZED: '0' };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);

  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar');
  const sa = await sock(a.token), sb = await sock(b.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });
  const g = await call(sa, 'group:create', { name: 'Famille', memberIds: [b.user.id] });
  const gid = g.group?.id || g.id;
  await assert((await call(sb, 'push:subscribe', { subscription })).ok, 'omar a activé les notifications');
  sa.close(); sb.close(); // (ces connexions de test compteraient comme « Baro à l'écran »)
  await sleep(300);
  const pushes = () => received.filter((r) => r.path === '/omar').map(readPush);

  const bo = await openBrowser();
  await bo.send('Browser.grantPermissions', { origin: URL, permissions: ['notifications'] }).catch(() => {});
  await login(bo, b.token);
  const bl = await openBrowser();
  await login(bl, a.token);

  // ==================== 📞 Appel audio ====================
  await bl.ev(`openChat('u:${b.user.id}'); 0`);
  await waitFor(bl, `state.active?.key === 'u:${b.user.id}'`);
  await assert(await bl.ev(`!$('#callMenuBtn').classList.contains('hidden') && $('#audioCallBtn').textContent === '📞'`), 'bouton 📞 « Appeler » dans la discussion (appel audio dans sa liste)');
  await shot(bl, 'cplus-entete.png');
  await bl.ev(`$('#audioCallBtn').click(); 0`);
  await assert(await waitFor(bo, incoming('Appel audio entrant'), 15000), 'omar reçoit « Appel audio entrant… »');
  await assert(await bo.ev(`$('#callOverlay').classList.contains('audio') && getComputedStyle($('#toggleCam')).display === 'none'`), 'écran d\'appel audio : sans bouton caméra');
  await shot(bo, 'cplus-audio-entrant.png');
  await bo.ev(`$('#acceptCall').click(); 0`);
  await assert(await waitFor(bl, `call.pc?.connectionState === 'connected'`, 20000) && await waitFor(bo, `call.pc?.connectionState === 'connected'`, 20000), 'omar décroche : l\'appel audio est connecté');
  await assert(await bl.ev(`call.stream.getVideoTracks().length === 0 && call.stream.getAudioTracks().length === 1`)
    && await bo.ev(`call.stream.getVideoTracks().length === 0`), 'aucune caméra allumée (ni chez lena, ni chez omar) : seulement le micro');
  await assert(await waitFor(bo, `$('#remoteVideo').srcObject?.getAudioTracks().length === 1 && $('#remoteVideo').srcObject.getVideoTracks().length === 0`, 8000), 'omar reçoit la voix de lena (son seulement)');
  await assert(await bl.ev(`!call.pc.getSenders().some((s) => s.track?.kind === 'video')`), 'aucune vidéo envoyée sur le réseau (plus léger en 4G)');
  await assert(await waitFor(bl, `/📞 0:0[1-9]/.test(${callText})`, 6000), `chronomètre de l'appel : « ${await bl.ev(callText)} »`);
  await assert(await bl.ev(`getComputedStyle($('#localVideo')).display === 'none' && ${callText}.includes('omar')`), 'la photo et le nom d\'omar restent à l\'écran (pas d\'image noire)');
  await shot(bl, 'cplus-audio-en-cours.png');
  await sleep(1500);
  await bl.ev(`$('#hangupBtn').click(); 0`);
  await assert(await waitFor(bo, overlayClosed), 'lena raccroche : fini chez omar aussi');

  // ==================== 📋 Historique ====================
  await bl.ev(`document.querySelector('.tabs button[data-tab="calls"]').click(); 0`);
  await assert(await waitFor(bl, `${rowsText}.length === 1`), 'lena : onglet « Appels » avec 1 appel');
  const lr = (await bl.ev(rowsText))[0];
  await assert(lr.includes('omar') && lr.includes('Appel passé') && /\d+ s/.test(lr), `lena : « ${lr} »`);
  await assert(await bl.ev(`callLog[0].audio === true && callLog[0].dur >= 2 && document.querySelector('#tab-calls .call-again').textContent === '📞'`), 'durée enregistrée, et bouton 📞 pour rappeler en audio');
  await assert(await waitFor(bo, `callLog.length === 1 && callLog[0].status === 'done'`), 'omar : l\'appel est aussi dans son historique');
  await assert(await bo.ev(`$('#callsBadge').classList.contains('hidden')`), 'appel décroché : pas de pastille « manqué »');

  // ---- Appel vidéo manqué (omar est sur une autre appli) ----
  await bo.ev(setVisible(false));
  await sleep(400);
  const n0 = pushes().length;
  await bl.ev(`$('#callBtn').click(); 0`);
  await assert(await waitFor(bo, incoming('Appel vidéo entrant'), 15000), 'lena appelle en vidéo : ça sonne chez omar');
  await assert(await until(() => pushes().slice(n0).some((p) => p.call && p.body.startsWith('📹 Appel vidéo entrant'))), 'notification « 📹 Appel vidéo entrant »');
  await sleep(1000);
  await bl.ev(`$('#hangupBtn').click(); 0`);
  await assert(await until(() => pushes().slice(n0).some((p) => p.title === '📹 Appel manqué' && p.cb === 'video' && p.body === 'lena a essayé de t\'appeler')), 'personne ne décroche : notification « 📹 Appel manqué », avec de quoi rappeler en vidéo');
  await assert(await waitFor(bo, `$('#callsBadge').textContent === '1' && !$('#callsBadge').classList.contains('hidden')`), 'omar : pastille « 1 » sur l\'onglet Appels');
  await bo.ev(setVisible(true));
  await bo.ev(`document.querySelector('.tabs button[data-tab="calls"]').click(); 0`);
  await assert(await waitFor(bo, `document.querySelector('#tab-calls .call-row.missed')?.textContent.includes('Appel manqué')`), 'omar : l\'appel manqué est en rouge dans l\'historique');
  await assert(await bo.ev(`$('#callsBadge').classList.contains('hidden')`), 'onglet ouvert : la pastille disparaît');
  await shot(bo, 'cplus-historique.png');

  // ---- Appel audio refusé ----
  await bl.ev(`$('#audioCallBtn').click(); 0`);
  await waitFor(bo, incoming('Appel audio entrant'), 15000);
  await bo.ev(`$('#hangupBtn').click(); 0`);
  await assert(await waitFor(bl, `$('#toast').textContent === 'Appel refusé'`), 'omar refuse : « Appel refusé » chez lena');
  await assert(await waitFor(bl, `${rowsText}[0]?.includes('Refusé')`), 'et « Refusé » dans l\'historique de lena');
  await assert(await waitFor(bo, `${rowsText}.length === 3`), 'omar : 3 appels dans l\'historique');

  // ---- 🔁 Rappeler depuis l'historique ----
  await bo.ev(`document.querySelector('#tab-calls .call-again').click(); 0`); // (le dernier : audio)
  await assert(await waitFor(bl, incoming('Appel audio entrant'), 15000), 'omar touche 📞 dans son historique : lena reçoit son appel audio');
  await bl.ev(`$('#hangupBtn').click(); 0`);
  await waitFor(bo, overlayClosed);
  await sleep(500);

  // ==================== 🔁 « 📞 Rappeler » sur la notification d'appel manqué ====================
  const sw = await bo.worker();
  const shown = await sw.ev(`(async () => {
    for (const n of await self.registration.getNotifications()) n.close();
    self.dispatchEvent(new PushEvent('push', { data: ${JSON.stringify(JSON.stringify({ title: '📞 Appel manqué', body: "lena a essayé de t'appeler", tag: 'call:' + a.user.id, url: '/?c=u:' + a.user.id, cb: 'audio', to: b.user.id }))} }));
    for (let i = 0; i < 40; i++) { const l = await self.registration.getNotifications(); if (l.length) return { title: l[0].title, actions: l[0].actions.map((x) => x.title) }; await new Promise((r) => setTimeout(r, 100)); }
    return null; })()`);
  await assert(shown?.title === '📞 Appel manqué' && shown.actions.join() === '📞 Rappeler,💬 Message', `notification d'appel manqué avec les boutons ${shown?.actions.join(' / ')}`);
  await sw.ev(`(async () => {
    const [n] = await self.registration.getNotifications();
    try { self.dispatchEvent(new NotificationEvent('notificationclick', { notification: n, action: 'callback' })); } catch {}
    return 0; })()`);
  await assert(await waitFor(bl, incoming('Appel audio entrant'), 15000) && await bl.ev(`${callText}.includes('omar')`), 'omar touche « 📞 Rappeler » : Baro appelle lena tout de suite, en audio');
  await bl.ev(`$('#hangupBtn').click(); 0`);
  await waitFor(bo, overlayClosed);

  // ---- 🗑️ Effacer son historique (chez soi seulement) ----
  await bl.ev(`window.confirm = () => true; $('#clearCalls').click(); 0`);
  await assert(await waitFor(bl, `callLog.length === 0 && $('#tab-calls').textContent.includes('Aucun appel')`), 'lena efface son historique');
  await assert(await bo.ev(`emit('calls:list').then((r) => r.calls.length >= 4)`), 'celui d\'omar est intact');

  // ==================== 🖼️ Fond d'écran ====================
  await bl.ev(`document.querySelector('.tabs button[data-tab="chats"]').click(); openChat('u:${b.user.id}'); 0`);
  await waitFor(bl, `state.active?.key === 'u:${b.user.id}'`);
  await assert(await bl.ev(`$('#messages').style.background === ''`), 'au départ : fond par défaut');
  await bl.ev(`openUserSheet(friend('${b.user.id}')); 0`);
  await assert(await waitFor(bl, `[...document.querySelectorAll('#modal .sheet-action')].some((x) => x.textContent === "🖼️ Fond d'écran")`), '« 🖼️ Fond d\'écran » dans les options de la discussion');
  await bl.ev(`[...document.querySelectorAll('#modal .sheet-action')].find((x) => x.textContent === "🖼️ Fond d'écran").click(); 0`);
  await assert(await waitFor(bl, `document.querySelectorAll('.wall-swatch').length === 13`), 'choix : par défaut + 8 couleurs + 4 motifs dessinés, ou une photo');
  await shot(bl, 'cplus-fond-choix.png');
  await bl.ev(`document.querySelector('.wall-swatch[data-wall="nuit"]').click(); 0`);
  await assert(await waitFor(bl, `$('#messages').style.background.includes('rgb(23, 34, 45)')`), 'fond « Nuit » appliqué à la discussion avec omar');
  await assert(await bo.ev(`openChat('u:${a.user.id}').then(() => $('#messages').style.background === '')`), 'chez omar, rien ne change (le fond reste sur l\'appareil de lena)');
  // groupe : pas de 📞, et fond pour toutes les discussions
  await bl.ev(`openChat('g:${gid}'); 0`);
  await waitFor(bl, `state.active?.key === 'g:${gid}'`);
  await assert(await bl.ev(`!$('#callMenuBtn').classList.contains('hidden') && $('#audioCallBtn').title === 'Appel audio de groupe'`), 'groupe : la liste 📞 lance un appel audio de groupe');
  await assert(await waitFor(bl, `$('#messages').style.background === ''`), 'le groupe garde le fond par défaut');
  await bl.ev(`openWallpaper(group('${gid}')); 0`);
  await waitFor(bl, `!!$('#wallAll')`);
  await bl.ev(`$('#wallAll').checked = true; document.querySelector('.wall-swatch[data-wall="menthe"]').click(); 0`);
  await assert(await waitFor(bl, `$('#messages').style.background.includes('rgb(213, 239, 227)')`), '« Pour toutes mes discussions » : le groupe passe en « Menthe »');
  await bl.ev(`openChat('u:${b.user.id}'); 0`);
  await assert(await waitFor(bl, `state.active?.key === 'u:${b.user.id}' && $('#messages').style.background.includes('rgb(23, 34, 45)')`), 'omar garde son fond à lui (« Nuit »)');
  // photo à soi
  const png = await bl.ev(`(() => { const c = document.createElement('canvas'); c.width = 60; c.height = 80; const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 60, 80); return c.toDataURL('image/jpeg'); })()`);
  await bl.ev(`pickImage = async () => ${JSON.stringify(png)}; openWallpaper(friend('${b.user.id}')); 0`);
  await waitFor(bl, `!!$('#wallPhoto')`);
  await bl.ev(`$('#wallPhoto').click(); 0`);
  await assert(await waitFor(bl, `$('#messages').style.background.includes('url("data:image/jpeg')`), 'photo de son téléphone en fond d\'écran');
  await bl.ev(`(async () => { for (let i = 0; i < 3; i++) await sendEncrypted(friend('${b.user.id}'), ['Coucou', 'On se voit ce soir ?', 'Bonne idée 👍'][i]); return 0; })()`).catch(() => {});
  await sleep(800);
  await shot(bl, 'cplus-fond-photo.png');
  // rechargement : le fond est gardé
  await bl.send('Page.reload');
  await waitFor(bl, ready, 15000);
  await bl.ev(`openChat('u:${b.user.id}'); 0`);
  await assert(await waitFor(bl, `state.active?.key === 'u:${b.user.id}' && $('#messages').style.background.includes('url("data:image/jpeg')`), 'après rechargement, le fond est toujours là');
  // retour au fond par défaut de cette discussion → celui de « toutes les discussions »
  await bl.ev(`openWallpaper(friend('${b.user.id}')); 0`);
  await waitFor(bl, `!!document.querySelector('.wall-swatch[data-wall="none"]')`);
  await bl.ev(`document.querySelector('.wall-swatch[data-wall="none"]').click(); 0`);
  await assert(await waitFor(bl, `$('#messages').style.background.includes('rgb(213, 239, 227)')`), '« Par défaut » pour omar : il reprend le fond de toutes les discussions');

  // ⚙️ Paramètres → « 🖼️ Fond d'écran des discussions » (pour toutes)
  await bl.ev(`openChat('g:${gid}'); closeModal(); $('#menuBtn').click(); $('#settingsBtn').click(); 0`);
  await assert(await waitFor(bl, `!!$('#modal #wallpaperBtn')`), '⚙️ Paramètres : « 🖼️ Fond d\'écran des discussions »');
  await bl.ev(`$('#modal #wallpaperBtn').click(); 0`);
  await assert(await waitFor(bl, `!!document.querySelector('.wall-swatch[data-wall="menthe"].active') && !$('#wallAll')`), 'le fond de toutes les discussions (« Menthe ») est coché');
  await bl.ev(`document.querySelector('.wall-swatch[data-wall="ciel"]').click(); 0`);
  await assert(await waitFor(bl, `$('#messages').style.background.includes('rgb(212, 229, 247)')`), 'depuis les Paramètres : le groupe passe en « Ciel »');
  await assert(await bl.ev(`idbGet(wallKey('*')).then((w) => w?.preset === 'ciel')`), 'le fond « toutes les discussions » est bien gardé');
  await shot(bl, 'cplus-fond-parametres.png');
  // appui long sur une discussion de la liste → 🖼️ Fond d'écran
  await bl.ev(`closeChat(); openChatActions(convByKey('u:${b.user.id}')); 0`);
  await assert(await waitFor(bl, `[...document.querySelectorAll('#modal .sheet-action')].some((x) => x.textContent === "🖼️ Fond d'écran")`), 'appui long sur une discussion : « 🖼️ Fond d\'écran »');
  await bl.ev(`[...document.querySelectorAll('#modal .sheet-action')].find((x) => x.textContent === "🖼️ Fond d'écran").click(); 0`);
  await assert(await waitFor(bl, `!!$('#wallAll') && $('#modal').textContent.includes('omar')`), 'il ouvre le fond de cette discussion');
  await bl.ev(`closeModal(); 0`);
  // 🖼️ motifs dessinés
  const bg = `$('#messages').style.background`;
  await bl.ev(`openChat('u:${b.user.id}'); 0`);
  await waitFor(bl, `state.active?.key === 'u:${b.user.id}' && ${bg}.includes('rgb(212, 229, 247)')`);
  await bl.ev(`openWallpaper(friend('${b.user.id}')); 0`);
  await assert(await waitFor(bl, `['etoiles', 'feuilles', 'bulles', 'coeurs'].every((x) => document.querySelector('.wall-swatch[data-wall="' + x + '"]')?.style.background.includes('data:image/svg+xml'))`), '4 motifs dessinés (étoiles, feuilles, bulles, cœurs)');
  await shot(bl, 'cplus-fond-motifs.png');
  await bl.ev(`document.querySelector('.wall-swatch[data-wall="etoiles"]').click(); 0`);
  await assert(await waitFor(bl, `${bg}.includes('data:image/svg+xml') && ${bg}.includes('rgb(27, 42, 74)')`), 'motif « Étoiles » appliqué à la discussion');
  await sleep(300);
  await shot(bl, 'cplus-fond-etoiles.png');
  // 🎚️ luminosité
  await bl.ev(`openWallpaper(friend('${b.user.id}')); 0`);
  await assert(await waitFor(bl, `$('#wallLight')?.value === '0' && !!document.querySelector('.wall-preview .bubble')`), 'curseur 🎚️ Luminosité du fond, avec un aperçu');
  await bl.ev(`(() => { const r = $('#wallLight'); r.value = '-30'; r.dispatchEvent(new Event('input')); return 0; })()`);
  await assert(await waitFor(bl, `${bg}.includes('rgba(0, 0, 0, 0.3)') && $('.wall-preview').style.background.includes('rgba(0, 0, 0, 0.3)') && localStorage.getItem('wallLight') === '-30'`), 'plus sombre : voile noir sur la discussion et l\'aperçu');
  await bl.ev(`(() => { const r = $('#wallLight'); r.value = '40'; r.dispatchEvent(new Event('input')); return 0; })()`);
  await assert(await waitFor(bl, `${bg}.includes('rgba(255, 255, 255, 0.36)')`), 'plus clair : voile blanc');
  await shot(bl, 'cplus-fond-luminosite.png');
  await bl.ev(`(() => { const r = $('#wallLight'); r.value = '0'; r.dispatchEvent(new Event('input')); closeModal(); return 0; })()`);
  await assert(await waitFor(bl, `!localStorage.getItem('wallLight') && !${bg}.includes('rgba(')`), 'curseur au milieu : fond normal');
  // 🌗 mode sombre : fond clair assombri, fond déjà sombre inchangé
  await bl.ev(`idbSet(wallKey('u:${b.user.id}'), { preset: 'menthe' }).then(() => applyWallpaper('u:${b.user.id}')).then(() => 0)`);
  await assert(await waitFor(bl, `${bg}.includes('rgb(213, 239, 227)') && !${bg}.includes('rgba(')`), 'en clair : « Menthe » sans voile');
  await bl.ev(`setTheme('dark'); 0`);
  await assert(await waitFor(bl, `${bg}.includes('rgba(0, 0, 0, 0.45)') && ${bg}.includes('rgb(213, 239, 227)')`), '🌗 en mode sombre : le fond clair est assombri tout seul');
  await sleep(300);
  await shot(bl, 'cplus-fond-sombre.png');
  await bl.ev(`idbSet(wallKey('u:${b.user.id}'), { preset: 'etoiles' }).then(() => applyWallpaper('u:${b.user.id}')).then(() => 0)`);
  await assert(await waitFor(bl, `${bg}.includes('rgb(27, 42, 74)') && !${bg}.includes('rgba(0, 0, 0')`), 'un fond déjà sombre (« Étoiles ») n\'est pas assombri davantage');
  await bl.ev(`idbSet(wallKey('u:${b.user.id}'), { preset: 'menthe' }).then(() => setTheme('light')).then(() => 0)`);
  await assert(await waitFor(bl, `${bg}.includes('rgb(213, 239, 227)') && !${bg}.includes('rgba(')`), 'retour en clair : plus de voile');

  console.log('\nTOUT PASSE (appels audio, historique, rappeler, fond d\'écran)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
