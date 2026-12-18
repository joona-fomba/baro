// 🔔 Notifications quand Baro est en arrière-plan (autre appli, écran éteint), même encore connecté — Edge headless
// Un faux service de notifications (https local) compte ce que le serveur Baro lui envoie.
// usage : node tests\e2e-push-bg.js <dossier chat-app>
const APP = process.argv[2];
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const forge = require(APP + '/node_modules/node-forge');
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

async function openBrowser() {
  const exe = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((b) => fs.existsSync(b));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-pushbg-'));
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
// Simule « Baro passe en arrière-plan / revient à l'écran » (comme le bouton d'accueil du téléphone)
const setVisible = (visible) => `(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => ${visible ? "'visible'" : "'hidden'"} });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${!visible} });
  document.dispatchEvent(new Event('visibilitychange')); return 0; })()`;

// Faux service de notifications (comme celui de Google pour Android), en https avec un certificat fait maison
function startPushService() {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 3600e3);
  cert.validity.notAfter = new Date(Date.now() + 24 * 3600e3);
  const attrs = [{ name: 'commonName', value: '127.0.0.1' }];
  cert.setSubject(attrs); cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const received = [];
  pushSrv = https.createServer({ key: forge.pki.privateKeyToPem(keys.privateKey), cert: forge.pki.certificateToPem(cert) }, (req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { received.push({ path: req.url, urgency: req.headers.urgency, body: Buffer.concat(chunks), at: Date.now() }); res.writeHead(201); res.end(); });
  });
  return new Promise((r) => pushSrv.listen(PUSH_PORT, '127.0.0.1', () => r(received)));
}
// Un « abonnement » de navigateur avec de vraies clés (le serveur chiffre la notification avec)
const phones = {}; // clés privées des faux téléphones, pour lire les notifications reçues
function fakeSubscription(name) {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  phones[name] = { ecdh, auth };
  return { endpoint: `https://127.0.0.1:${PUSH_PORT}/${name}`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
}
// Déchiffre une notification comme le ferait le téléphone
const ece = require(APP + '/node_modules/http_ece');
const readPush = (r) => JSON.parse(ece.decrypt(r.body, { version: 'aes128gcm', privateKey: phones[r.path.slice(1)].ecdh, authSecret: phones[r.path.slice(1)].auth }).toString());

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-pushbg-data-'));
  const received = await startPushService();
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000', NODE_TLS_REJECT_UNAUTHORIZED: '0', PUSH_TEST_DELAY_MS: '600' };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);

  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar');
  const sa = await sock(a.token), sb = await sock(b.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });
  // Le téléphone d'omar est abonné aux notifications
  const sub = await call(sb, 'push:subscribe', { subscription: fakeSubscription('omar') });
  await assert(sub.ok, 'omar est abonné aux notifications');
  sb.close();
  await sleep(300);
  const toOmar = () => received.filter((r) => r.path === '/omar').length;
  const say = async (text) => { const r = await call(sa, 'message:send', { to: b.user.id, text }); if (r.error) throw new Error(r.error); };

  // ---- Baro fermé : notification (comme avant) ----
  await say('Coucou, Baro est fermé');
  await assert(await until(() => toOmar() === 1), 'Baro fermé : 1 notification');

  // ---- Baro ouvert à l'écran : pas de notification ----
  const bo = await openBrowser();
  await login(bo, b.token);
  await sleep(500);
  await say('Tu regardes Baro');
  await sleep(1500);
  await assert(toOmar() === 1, 'Baro ouvert à l\'écran : pas de notification (le message s\'affiche directement)');

  // ---- Baro en arrière-plan mais toujours connecté (autre appli, écran éteint) ----
  await bo.ev(setVisible(false));
  await sleep(400);
  await assert(await bo.ev(`socket.connected`), 'en arrière-plan, Baro est encore connecté');
  await say('Tu es sur une autre appli');
  await assert(await until(() => toOmar() === 2), 'Baro en arrière-plan : la notification arrive quand même');
  await assert(received.at(-1).urgency === 'high', 'notification urgente (réveille le téléphone)');
  await say('Encore un');
  await assert(await until(() => toOmar() === 3), 'chaque nouveau message notifie');

  // ---- Appel vidéo pendant que Baro est en arrière-plan ----
  sa.emit('call:signal', { to: b.user.id, type: 'offer', payload: { sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n' } }); // (offre vidéo)
  await assert(await until(() => toOmar() === 4), 'appel vidéo avec Baro en arrière-plan : notification « appel entrant »');
  sa.emit('call:signal', { to: b.user.id, type: 'end' });
  await assert(await until(() => toOmar() === 5), 'lena raccroche avant qu\'il décroche : notification « Appel manqué »');

  // ---- Retour dans Baro : plus de notification ----
  await bo.ev(setVisible(true));
  await sleep(400);
  await say('Te revoilà');
  await sleep(1500);
  await assert(toOmar() === 5, 'retour dans Baro : plus de notification');

  // ---- Reconnexion pendant que Baro est en arrière-plan (changement Wi-Fi ↔ 4G) ----
  await bo.ev(setVisible(false));
  await bo.ev(`socket.disconnect(); 0`);
  await sleep(300);
  await bo.ev(`socket.connect(); 0`);
  await assert(await waitFor(bo, `socket.connected`), 'reconnecté (passage du Wi-Fi à la 4G)');
  await sleep(600);
  await say('Message après le changement de réseau');
  await assert(await until(() => toOmar() === 6), 'après la reconnexion en arrière-plan : la notification arrive');

  // ---- Deux appareils : si Baro est à l'écran sur l'un, pas de notification ----
  const sb2 = await sock(b.token); // (un ordinateur, Baro ouvert à l'écran)
  await sleep(300);
  await say('Tu es sur ton ordinateur');
  await sleep(1500);
  await assert(toOmar() === 6, 'Baro à l\'écran sur un autre appareil : pas de notification');
  sb2.close();
  await sleep(300);
  await say('Ordinateur fermé');
  await assert(await until(() => toOmar() === 7), 'ordinateur fermé, téléphone en arrière-plan : notification');

  // ---- Boutons sous la notification : ↩️ Répondre et ✅ Marquer comme lu ----
  const last = readPush(received.filter((r) => r.path === '/omar').at(-1));
  await assert(last.title === 'lena' && last.tag === 'u:' + a.user.id, `la notification vient de lena (${last.title})`);
  await assert(last.msg === true && typeof last.read === 'string', 'notification de message : avec les boutons ↩️ Répondre et ✅ Marquer comme lu');
  await assert(last.cn === 8 && last.n === 8, `🔴 8 messages de lena non lus : « (8 messages) » et 8 sur l'icône (cn=${last.cn}, n=${last.n})`);
  const callPush = readPush(received.filter((r) => r.path === '/omar')[3]);
  await assert(callPush.body.includes('Appel vidéo entrant') && !callPush.msg && !callPush.read, 'notification d\'appel : sans ces boutons');
  // Le service worker affiche bien ces boutons
  const swCode = fs.readFileSync(path.join(APP, 'public', 'sw.js'), 'utf8');
  await assert(swCode.includes("action: 'reply'") && swCode.includes("action: 'read'") && swCode.includes('/api/notif-read'), 'le téléphone affiche les 2 boutons et sait marquer comme lu');

  // ✅ Marquer comme lu, sans ouvrir Baro : lena voit « lu »
  await bo.close(); browsers = browsers.filter((x) => x !== bo);
  await sleep(300);
  const unread = await call(sa, 'messages:get', { friendId: b.user.id });
  await assert(unread.messages.filter((m) => m.from === a.user.id && !m.readAt).length > 0, 'avant : des messages de lena ne sont pas lus');
  const seen = new Promise((res) => sa.once('messages:read', res));
  const r = await fetch(URL + '/api/notif-read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: last.read }) });
  await assert(r.ok, '✅ Marquer comme lu : accepté');
  const ev = await Promise.race([seen, sleep(5000).then(() => null)]);
  await assert(ev?.by === b.user.id, 'lena est prévenue en direct : ses messages sont lus (✓✓ bleus)');
  const after = await call(sa, 'messages:get', { friendId: b.user.id });
  await assert(after.messages.every((m) => m.from !== a.user.id || m.readAt), 'tous les messages de lena sont marqués lus');
  await assert(toOmar() === 7, 'et omar n\'a pas eu besoin d\'ouvrir Baro (aucune connexion)');

  // Jeton abîmé ou inventé : refusé
  const bad = await fetch(URL + '/api/notif-read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: last.read.slice(0, -3) + 'abc' }) });
  await assert(bad.status === 403, 'jeton modifié : refusé');
  const forged = Buffer.from(`${b.user.id}|u:${a.user.id}|${Date.now() + 1e9}`).toString('base64url') + '.faux';
  const bad2 = await fetch(URL + '/api/notif-read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: forged }) });
  await assert(bad2.status === 403, 'jeton inventé (sans la signature du serveur) : refusé');

  // ---- Groupe : bouton « Marquer comme lu » aussi ----
  const g = await call(sa, 'group:create', { name: 'Famille', memberIds: [b.user.id] });
  const gid = g.group?.id || g.id;
  const n0 = toOmar();
  await call(sa, 'message:send', { groupId: gid, text: 'Repas dimanche ?' });
  const groupMsgPush = () => received.filter((x) => x.path === '/omar').slice(n0).map(readPush).find((p) => p.tag === 'g:' + gid && p.body.includes('Repas'));
  await assert(await until(() => !!groupMsgPush()), 'message de groupe : notification');
  const gp = groupMsgPush();
  await assert(gp.msg && gp.read, 'avec les 2 boutons');
  await assert(gp.n === 1 && gp.cn === 1, `après « Marquer comme lu » : plus que ce message de groupe sur l'icône (n=${gp.n})`);
  const gr = await fetch(URL + '/api/notif-read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: gp.read }) });
  const gm = await call(sa, 'messages:get', { groupId: gid });
  await assert(gr.ok && gm.messages.filter((m) => !m.system && m.from === a.user.id).every((m) => m.readBy.includes(b.user.id)), '✅ dans le groupe : lu par omar');

  // ---- ↩️ Répondre : Baro s'ouvre sur la discussion, clavier prêt ----
  const bo2 = await openBrowser();
  await login(bo2, b.token);
  await bo2.ev(`openFromUrl('/?c=u:${a.user.id}&reply=1'); 0`);
  await assert(await waitFor(bo2, `state.active?.key === 'u:${a.user.id}' && document.activeElement === $('#msgInput')`), '↩️ Répondre : la discussion avec lena s\'ouvre, prête à écrire');

  // ---- 📨 Notification de test (Paramètres → 🔔 Notifications) : arrive même si Baro est à l'écran ----
  const sb3 = await sock(b.token);
  const n1 = toOmar();
  const t = await call(sb3, 'push:test');
  await assert(t.wait === 1 && !t.error, 'omar demande une notification de test');
  await assert(await until(() => toOmar() === n1 + 1, 5000), 'elle arrive quelques secondes plus tard (même avec Baro ouvert)');
  const tp = readPush(received.filter((x) => x.path === '/omar').at(-1));
  await assert(tp.title === 'Baro' && tp.body.startsWith('✅ Ça marche'), `« ${tp.body} »`);
  sb3.close();
  const tl = await call(sa, 'push:test');
  await assert(/pas activées/.test(tl.error || ''), `lena (pas abonnée) : « ${tl.error} »`);
  sa.close();
  console.log('\nTOUT PASSE (notifications avec Baro en arrière-plan)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
