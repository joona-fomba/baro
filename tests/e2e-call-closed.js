// 📲 Appel vers quelqu'un dont Baro est FERMÉ : la notification fait sonner son téléphone, et l'appel l'attend
// jusqu'à ce qu'il ouvre Baro (1 min) — Edge headless, faux service de notifications en https local
// usage : node tests\e2e-call-closed.js <dossier chat-app>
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

async function openBrowser() {
  const exe = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((b) => fs.existsSync(b));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-cclosed-'));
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
const login = async (br, token, url = URL) => {
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url });
  await waitFor(br, ready, 15000);
};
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

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-cclosed-data-'));
  const received = await startPushService();
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000', NODE_TLS_REJECT_UNAUTHORIZED: '0' };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);

  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token);
  for (const [s1, s2, u1, u2] of [[sa, sb, a, b], [sa, sc, a, c]]) {
    await call(s1, 'friend:request', { userId: u2.user.id });
    await call(s2, 'friend:request', { userId: u1.user.id });
  }
  await assert((await call(sb, 'push:subscribe', { subscription })).ok, 'omar a activé les notifications sur son téléphone');
  for (const s of [sa, sb, sc]) s.close(); // omar et sami : Baro fermé
  await sleep(300);
  const pushes = () => received.filter((r) => r.path === '/omar').map(readPush);

  const bl = await openBrowser();
  await login(bl, a.token);
  await assert(await bl.ev(`!friend('${b.user.id}').online`), 'omar n\'est pas en ligne (Baro fermé)');

  // ---- lena appelle omar : ça sonne sur son téléphone ----
  await bl.ev(`openChat('u:${b.user.id}'); 0`);
  await waitFor(bl, `state.active?.key === 'u:${b.user.id}'`);
  await bl.ev(`$('#callBtn').click(); 0`);
  await assert(await waitFor(bl, `${callText}.includes('Ça sonne sur son téléphone')`, 15000), 'lena voit « 📲 Ça sonne sur son téléphone… » (plus « pas en ligne »)');
  await assert(await until(() => pushes().some((p) => p.call && p.body.includes('Appel vidéo entrant'))), 'le téléphone d\'omar reçoit la notification « 📹 Appel vidéo entrant »');
  const p1 = pushes().find((p) => p.call);
  await assert(p1.title === 'lena' && p1.url === `/?c=u:${a.user.id}`, 'elle vient de lena, et ouvre la discussion avec elle');
  const swCode = fs.readFileSync(path.join(APP, 'public', 'sw.js'), 'utf8');
  await assert(swCode.includes('requireInteraction: true') && swCode.includes('data.call'), 'notification d\'appel : reste affichée et vibre comme une sonnerie');
  await shot(bl, 'appel-ca-sonne.png');

  // ---- omar touche la notification : Baro s'ouvre, l'appel l'attend ----
  await sleep(3000); // (le temps de prendre son téléphone)
  const bo = await openBrowser();
  await login(bo, b.token, URL + `/?c=u:${a.user.id}`);
  await assert(await waitFor(bo, `!$('#callOverlay').classList.contains('hidden') && !$('#acceptCall').classList.contains('hidden')`, 15000), 'omar ouvre Baro : l\'appel de lena est là, avec le bouton 📞 Décrocher');
  await assert(await bo.ev(`${callText}.includes('lena') && ${callText}.includes('Appel vidéo entrant')`), '« lena · Appel vidéo entrant… »');
  await shot(bo, 'appel-recu-apres-ouverture.png');
  await bo.ev(`$('#acceptCall').click(); 0`);
  await assert(await waitFor(bl, `call.pc?.connectionState === 'connected'`, 20000) && await waitFor(bo, `call.pc?.connectionState === 'connected'`, 20000), 'omar décroche : l\'appel est connecté');
  await assert(await waitFor(bo, `$('#remoteVideo').videoWidth > 0`, 10000) && await waitFor(bl, `$('#remoteVideo').videoWidth > 0`, 10000), 'chacun voit la vidéo de l\'autre');
  await bl.ev(`$('#hangupBtn').click(); 0`);
  await assert(await waitFor(bo, `$('#callOverlay').classList.contains('hidden')`), 'lena raccroche : fini chez omar aussi');
  const sCheck = await sock(b.token);
  await assert((await call(sCheck, 'call:pending')).call === null, 'plus aucun appel en attente');
  sCheck.close();
  await bo.close(); browsers = browsers.filter((x) => x !== bo);
  await sleep(500);

  // ---- Personne ne décroche : lena raccroche → « Appel manqué » chez omar ----
  const n0 = pushes().length;
  await bl.ev(`$('#callBtn').click(); 0`);
  await waitFor(bl, `${callText}.includes('Ça sonne sur son téléphone')`, 15000);
  await until(() => pushes().length > n0);
  await bl.ev(`$('#hangupBtn').click(); 0`);
  await assert(await until(() => pushes().slice(n0).some((p) => p.title === '📹 Appel manqué' && p.body === 'lena a essayé de t\'appeler')), 'lena raccroche avant : omar reçoit « 📹 Appel manqué — lena a essayé de t\'appeler »');
  const so = await sock(b.token);
  await assert((await call(so, 'call:pending')).call === null, 'et l\'appel ne l\'attend plus (il n\'ouvrira pas un appel fini)');
  so.close();
  await sleep(500);

  // ---- sami n'a pas activé les notifications : impossible de le joindre ----
  await bl.ev(`openChat('u:${c.user.id}'); 0`);
  await waitFor(bl, `state.active?.key === 'u:${c.user.id}'`);
  await bl.ev(`$('#callBtn').click(); 0`);
  await assert(await waitFor(bl, `$('#toast').textContent === 'sami n\\'est pas joignable pour le moment' || ${callText}.includes('pas joignable')`, 15000), 'sami (Baro fermé, sans notifications) : « sami n\'est pas joignable pour le moment »');

  // ---- L'appelant ferme Baro (sur tous ses appareils) pendant que ça sonne : appel manqué aussi ----
  await bl.close(); browsers = browsers.filter((x) => x !== bl);
  await sleep(500);
  const sa2 = await sock(a.token);
  const n1 = pushes().length;
  sa2.emit('call:signal', { to: b.user.id, type: 'offer', payload: { type: 'offer', sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n' } }); // (offre vidéo)
  await until(() => pushes().length > n1);
  sa2.close();
  await assert(await until(() => pushes().slice(n1).some((p) => p.title === '📹 Appel manqué')), 'l\'appelant ferme Baro pendant la sonnerie : « Appel manqué »');

  console.log('\nTOUT PASSE (appels quand Baro est fermé)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
