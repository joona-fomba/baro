// 👀 Vrai texte dans la notification (déchiffré sur le téléphone) et 🔕 Ne pas déranger — Edge headless
// La notification chiffrée envoyée par le serveur est donnée au VRAI service worker de Baro (celui d'omar),
// qui la déchiffre avec la clé du téléphone et l'affiche.
// usage : node tests\e2e-notif-text.js <dossier chat-app>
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

// Connexion « débogage » à une cible du navigateur (page ou service worker)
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-ntext-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--window-size=400,700',
    `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100 && !port; i++) { await sleep(100); try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} }
  const list = async () => (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = await cdp((await list()).find((p) => p.type === 'page').webSocketDebuggerUrl);
  const close = async () => { page.ws.close(); proc.kill(); await new Promise((r) => (proc.exitCode !== null ? r() : proc.on('exit', r))); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch {} };
  // Le service worker de Baro, pour lui donner une notification comme le ferait Android
  const worker = async () => {
    for (let i = 0; i < 50; i++) {
      const t = (await list()).find((x) => x.type === 'service_worker' && x.url.includes('/sw.js'));
      if (t) return cdp(t.webSocketDebuggerUrl);
      await sleep(200);
    }
    throw new Error('service worker introuvable');
  };
  const b = { ...page, close, worker, port };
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
const ready = `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`;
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

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-ntext-data-'));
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

  // omar ouvre Baro sur son « téléphone » (sa clé de chiffrement est créée), notifications autorisées
  const bo = await openBrowser();
  await bo.send('Browser.grantPermissions', { origin: URL, permissions: ['notifications'] }).catch(() => {});
  // (pas de VRAI abonnement de ce navigateur via Internet : ses notifications arrivaient en retard, au hasard,
  // et brouillaient le test ; seul le « téléphone » ci-dessous est abonné)
  await bo.send('Page.navigate', { url: URL }); await sleep(800);
  await bo.ev(`localStorage.setItem('push-off', '1'); 0`);
  await login(bo, b.token);
  const deviceId = await bo.ev(`E2E.device.id`);
  // Son téléphone est abonné aux notifications (avec l'appareil de chiffrement de ce navigateur)
  const s = await call(sb, 'push:subscribe', { subscription, deviceId });
  await assert(s.ok, 'omar est abonné aux notifications, avec la clé de son téléphone');
  sb.close(); // (cette connexion de test compterait comme « Baro à l'écran »)
  const bl = await openBrowser();
  await login(bl, a.token);
  await bo.ev(setVisible(false)); // omar passe sur une autre appli
  // (comme sur son téléphone, notifications activées : la page laisse le serveur prévenir, sans afficher
  // sa propre notification simple, qui pouvait remplacer celle qu'on vérifie ici)
  await bo.ev(`pushOn = true; 0`);
  await sleep(400);

  const pushes = () => received.filter((r) => r.path === '/omar');
  const sendFromLena = async (expr) => { const n = pushes().length; await bl.ev(`(async () => { ${expr}; return 0; })()`); await until(() => pushes().length > n); return readPush(pushes().at(-1)); };
  const sw = await bo.worker();
  // Donne la notification au service worker d'omar et renvoie ce qu'il affiche
  const show = async (payload) => sw.ev(`(async () => {
    for (const n of await self.registration.getNotifications()) n.close();
    // (la fermeture prend un instant : sinon on relirait l'ancienne notification)
    for (let i = 0; i < 30 && (await self.registration.getNotifications()).length; i++) await new Promise((r) => setTimeout(r, 100));
    const ev = new PushEvent('push', { data: ${JSON.stringify(JSON.stringify(payload))} });
    self.dispatchEvent(ev);
    for (let i = 0; i < 40; i++) { const l = await self.registration.getNotifications(); if (l.length) return l.map((n) => ({ title: n.title, body: n.body, silent: n.silent, actions: n.actions.map((x) => x.title) }))[0]; await new Promise((r) => setTimeout(r, 100)); }
    return null; })()`);
  // (le réglage est enregistré sur le téléphone un instant après : on réessaie jusqu'à 3 s)
  const showUntil = async (p, ok) => { let n; for (let i = 0; i < 15; i++) { n = await show(p); if (ok(n)) return n; await sleep(200); } return n; };
  const omarConv = `friend('${b.user.id}')`;

  // ---- Message privé ----
  const secret = 'Rendez-vous à 18h devant la gare 🚉';
  const p1 = await sendFromLena(`await sendEncrypted(${omarConv}, ${JSON.stringify(secret)})`);
  await assert(p1.body === '🔒 Nouveau message', 'le serveur ne peut pas lire le message : il envoie « 🔒 Nouveau message »');
  await assert(!!p1.e && !JSON.stringify(p1).includes('18h'), 'la notification contient le message chiffré (illisible en route)');
  await assert(Object.keys(p1.e).sort().join() === 'ct,d,iv,k,sd,spk' && p1.e.d === deviceId, 'et seulement la clé de CE téléphone (pas celles des autres appareils)');
  const n1 = await show(p1);
  await assert(n1?.title === 'lena' && n1.body === secret, `le téléphone d'omar affiche le vrai texte : « ${n1?.body} »`);
  await assert(n1.silent === false && n1.actions.length === 2, 'avec le son, et les boutons ↩️ Répondre / ✅ Marquer comme lu');

  // ---- Photo avec légende, document ----
  const png = await bl.ev(`(() => { const c = document.createElement('canvas'); c.width = c.height = 8; return c.toDataURL('image/png'); })()`);
  const p2 = await sendFromLena(`await sendEncrypted(${omarConv}, 'La vue depuis la terrasse', ${JSON.stringify(png)})`);
  const n2 = await show(p2);
  await assert(n2?.body === '📷 La vue depuis la terrasse', `photo : « ${n2?.body} »`);
  const p3 = await sendFromLena(`await sendEncrypted(${omarConv}, 'à signer', null, { kind: 'file', blob: new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), name: 'Contrat_location.pdf' })`);
  const n3 = await show(p3);
  await assert(n3?.body === '📄 Contrat_location.pdf — à signer', `document : « ${n3?.body} »`);
  // 🔴 Nombre de non lus : sur l'icône (n) et dans le titre de la notification (cn)
  await assert(p1.n === 1 && p1.cn === 1 && n1.title === 'lena', '1er message : « lena », 1 non lu')
  await assert(p3.n === 3 && p3.cn === 3 && n3.title === 'lena (3 messages)', `3e message non lu : « ${n3.title} », et 3 sur l'icône`);
  await assert(await waitFor(bo, `unreadTotal() === 3`), 'Baro compte aussi 3 non lus pour l\'icône');
  await bo.ev(`openChat('u:${a.user.id}'); 0`);
  await assert(await waitFor(bo, `unreadTotal() === 0`), 'omar ouvre la discussion : 0 non lu');
  const left = async () => sw.ev(`self.registration.getNotifications().then((l) => l.length)`);
  let gone = false;
  for (let i = 0; i < 30 && !gone; i++) { gone = (await left()) === 0; if (!gone) await sleep(200); }
  await assert(gone, 'et la notification de lena (déjà lue) disparaît du téléphone');
  await bo.ev(`closeChat(); 0`);

  // ---- Groupe ----
  await waitFor(bl, `!!group('${gid}')`);
  const p4 = await sendFromLena(`await sendEncrypted(group('${gid}'), 'Qui apporte le dessert ?')`);
  const n4 = await show(p4);
  await assert(n4?.title === 'Famille' && n4.body === 'lena : Qui apporte le dessert ?', `groupe : « ${n4?.title} — ${n4?.body} »`);

  // ---- Réglages : fenêtre « 🔔 Notifications » dans ⚙️ Paramètres ----
  await bo.ev(setVisible(true));
  await bo.ev(`$('#menuBtn').click(); $('#settingsBtn').click(); 0`);
  await waitFor(bo, `!!$('#notifBtn')`);
  await bo.ev(`$('#notifBtn').click(); 0`);
  await assert(await waitFor(bo, `$('#modalCard h2')?.textContent === '🔔 Notifications' && $('#notifPreview').checked && !$('#notifDnd').checked`), '⚙️ Paramètres → 🔔 Notifications : texte affiché, « Ne pas déranger » éteint au départ');
  await assert(await bo.ev(`$('#notifFrom').value === '22:00' && $('#notifTo').value === '07:00' && $('.dnd-hours').classList.contains('off')`), 'horaires proposés : de 22:00 à 07:00');
  // 📨 Tester (notifications activées sur ce téléphone)
  // (le téléphone d'omar est abonné côté serveur ; ce navigateur de test, lui, n'a pas la permission)
  await bo.ev(`pushOn = true; closeModal(); openNotifSettings(); 0`);
  await assert(await waitFor(bo, `!!$('#notifTest')`), 'bouton « 📨 Tester : m\'envoyer une notification »');
  const nTest = pushes().length;
  await bo.ev(`$('#notifTest').click(); 0`);
  await assert(await waitFor(bo, `$('#notifTestInfo')?.textContent.includes('Ferme Baro maintenant')`), 'il explique : « Ferme Baro maintenant… »');
  await assert(await until(() => pushes().length > nTest, 15000) && readPush(pushes().at(-1)).body.startsWith('✅ Ça marche'), 'et la notification « ✅ Ça marche ! » arrive sur le téléphone');
  await bo.ev(`closeModal(); $('#settingsBtn').click(); $('#notifBtn').click(); 0`);
  await waitFor(bo, `!!$('#notifFrom')`);

  // 👀 décoché : la notification reste neutre
  await bo.ev(`$('#notifPreview').click(); $('#notifSave').click(); 0`);
  await waitFor(bo, `$('#modal').classList.contains('hidden')`);
  const n5 = await showUntil(p1, (n) => n?.body === '🔒 Nouveau message');
  await assert(n5?.body === '🔒 Nouveau message', '👀 décoché : « 🔒 Nouveau message »');
  await bo.ev(`saveNotifPrefs({ ...notifPrefs(), preview: true }); 0`);
  await assert((await showUntil(p1, (n) => n?.body === secret))?.body === secret, '👀 recoché : le texte revient');

  // 🔐 Baro verrouillé par un code : texte caché, et la case est grisée
  await bo.ev(`lockSave({ test: 1 }); 0`);
  await assert((await showUntil(p1, (n) => n?.body === '🔒 Nouveau message'))?.body === '🔒 Nouveau message', '🔐 verrouillage activé : le texte reste caché');
  await bo.ev(`openNotifSettings(); 0`);
  await assert(await waitFor(bo, `$('#notifPreview').disabled && !$('#notifPreview').checked && $('#modalCard').textContent.includes('verrouillé par un code')`), 'et la case est grisée, avec l\'explication');
  await bo.ev(`closeModal(); lockSave(null); 0`);
  await assert((await showUntil(p1, (n) => n?.body === secret))?.body === secret, 'verrouillage retiré : le texte revient');

  // 🔕 Ne pas déranger, sur une plage qui contient l'heure actuelle
  const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const now = Date.now();
  await bo.ev(`openNotifSettings(); 0`);
  await waitFor(bo, `!!$('#notifDnd')`);
  await bo.ev(`$('#notifDnd').click(); $('#notifFrom').value = '${hm(new Date(now - 3600e3))}'; $('#notifTo').value = '${hm(new Date(now + 3600e3))}'; 0`);
  await assert(await bo.ev(`!$('.dnd-hours').classList.contains('off')`), '🔕 coché : les horaires deviennent modifiables');
  await shot(bo, 'notifications-reglages.png');
  await bo.ev(`$('#notifSave').click(); 0`);
  await assert(await waitFor(bo, `$('#toast').textContent.startsWith('🔕 Ne pas déranger de')`), '« 🔕 Ne pas déranger de … à … » enregistré');
  const n6 = await showUntil(p1, (n) => n?.silent === true);
  await assert(n6?.silent === true && n6.body === secret, '🔕 pendant les heures choisies : la notification arrive sans son ni vibration (texte visible)');
  const callPush = { title: 'lena', body: '📹 Appel vidéo entrant : touche pour répondre', tag: 'call:x', url: '/', to: b.user.id };
  await assert((await show(callPush))?.silent === true, '🔕 les appels aussi sont silencieux');
  // Plage qui passe minuit, hors de l'heure actuelle
  await bo.ev(`saveNotifPrefs({ ...notifPrefs(), from: '${hm(new Date(now + 2 * 3600e3))}', to: '${hm(new Date(now + 3 * 3600e3))}' }); 0`);
  await assert((await showUntil(p1, (n) => n?.silent === false))?.silent === false, 'en dehors des heures choisies : son normal');
  await assert(await bo.ev(`(() => { const s = notifPrefs(); saveNotifPrefs({ ...s, from: '22:00', to: '07:00' });
    const at = (h, m) => { const d = new Date(); d.setHours(h, m, 0, 0); return quietHours(d); };
    return at(23, 30) && at(3, 0) && at(6, 59) && !at(7, 0) && !at(12, 0) && !at(21, 59) && at(22, 0); })()`), 'de 22:00 à 07:00 : 23h30, 3h, 6h59 silencieux ; 7h, midi, 21h59 normaux');
  // Mauvais horaires refusés
  await bo.ev(`openNotifSettings(); 0`);
  await waitFor(bo, `!!$('#notifDnd')`);
  await bo.ev(`$('#notifFrom').value = '08:00'; $('#notifTo').value = '08:00'; $('#notifSave').click(); 0`);
  await assert(await waitFor(bo, `$('#toast').textContent.includes('heure de début et une heure de fin différentes') && !$('#modal').classList.contains('hidden')`), 'début = fin : refusé, avec une explication');
  await bo.ev(`closeModal(); 0`);

  // ---- Un autre compte sur ce téléphone ne peut pas lire : clé absente → texte neutre ----
  const other = { ...p1, to: 'quelqu-un-d-autre' };
  await assert((await show(other))?.body === '🔒 Nouveau message', 'sans la clé de ce compte sur le téléphone : « 🔒 Nouveau message »');
  // Message trafiqué en route : le déchiffrement échoue, texte neutre
  const tampered = { ...p1, e: { ...p1.e, ct: p1.e.ct.slice(0, -8) + 'AAAAAAA=' } };
  await assert((await show(tampered))?.body === '🔒 Nouveau message', 'message modifié en route : refusé, « 🔒 Nouveau message »');

  sw.ws.close();
  for (const x of [sa, sb]) x.close();
  console.log('\nTOUT PASSE (vrai texte dans les notifications, ne pas déranger)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
