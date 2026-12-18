// 🔄 Caméra avant / arrière pendant un appel vidéo (à deux et en groupe) — Edge headless, fausses caméras
// usage : node tests\e2e-flipcam.js <dossier chat-app>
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

// cams : nombre de fausses caméras du « téléphone »
async function openBrowser(cams = 2) {
  const exe = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((b) => fs.existsSync(b));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-flip-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--window-size=400,700',
    // (2 caméras : on en crée 3, car la 2e fausse caméra d'Edge a un format d'image impossible à envoyer — voir hideBadFakeCam)
    `--use-fake-device-for-media-stream=device-count=${cams > 1 ? cams + 1 : cams}`, '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required',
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
const ready = `typeof state !== 'undefined' && !!state.me && !$('#app').classList.contains('hidden')`;
// La fausse caméra n° 1 d'Edge produit des images de « profondeur » (Y16) qu'un appel ne peut pas envoyer
// (vérifié : 0 image reçue, même seule). Une vraie caméra arrière n'a pas ce problème : on la cache à Baro.
const hideBadFakeCam = `(() => { const md = navigator.mediaDevices, list = md.enumerateDevices.bind(md);
  md.enumerateDevices = async () => (await list()).filter((d) => d.label !== 'fake_device_1'); })()`;
const login = async (br, token) => {
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, ready, 15000);
  await br.ev(`${hideBadFakeCam}; 0`);
};
// Images reçues par l'autre : le compteur d'images décodées doit continuer d'avancer
const framesIn = (pcExpr) => `(async () => { const pc = ${pcExpr}; if (!pc) return -1; let n = 0; (await pc.getStats()).forEach((r) => { if (r.type === 'inbound-rtp' && r.kind === 'video') n += r.framesDecoded || 0; }); return n; })()`;
const visibleBtn = (id) => `!$('#${id}').classList.contains('hidden') && $('#${id}').offsetParent !== null`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-flip-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token);
  for (const [s1, s2, u1, u2] of [[sa, sb, a, b], [sa, sc, a, c], [sb, sc, b, c]]) {
    await call(s1, 'friend:request', { userId: u2.user.id });
    await call(s2, 'friend:request', { userId: u1.user.id });
  }
  const g = await call(sa, 'group:create', { name: 'Famille', memberIds: [b.user.id, c.user.id] });
  const gid = g.group?.id || g.id;
  for (const s of [sa, sb, sc]) s.close();

  const bl = await openBrowser(2); // téléphone de lena : caméra avant + arrière
  const bo = await openBrowser(1); // omar : une seule caméra (ordinateur)
  await login(bl, a.token);
  await login(bo, b.token);
  await waitFor(bl, `friend('${b.user.id}')?.online`, 10000);

  // ---- Appel à deux ----
  await bl.ev(`openChat('u:${b.user.id}'); 0`);
  await waitFor(bl, `state.active?.key === 'u:${b.user.id}'`);
  await bl.ev(`$('#callBtn').click(); 0`);
  await assert(await waitFor(bo, `!$('#acceptCall').classList.contains('hidden')`, 15000), 'omar reçoit l\'appel vidéo de lena');
  await bo.ev(`$('#acceptCall').click(); 0`);
  await assert(await waitFor(bl, `call.pc?.connectionState === 'connected'`, 20000) && await waitFor(bo, `call.pc?.connectionState === 'connected'`, 20000), 'appel connecté');
  await assert(await waitFor(bl, visibleBtn('flipCam')), 'lena (2 caméras) voit le bouton 🔄');
  await assert(await bo.ev(`$('#flipCam').classList.contains('hidden')`), 'omar (1 seule caméra) ne le voit pas');
  await assert(await bl.ev(`getComputedStyle($('#localVideo')).transform !== 'none'`), 'au départ : caméra avant, image en miroir (comme un miroir)');
  await shot(bl, 'appel-boutons.png');

  const camOf = `call.stream.getVideoTracks()[0].getSettings().deviceId`;
  const cam1 = await bl.ev(camOf);
  const fa = await bo.ev(framesIn('call.pc'));
  await sleep(1500);
  const f0 = await bo.ev(framesIn('call.pc'));
  await assert(f0 > fa, `avant : omar reçoit bien l'image de lena (${fa} → ${f0} images)`);
  await bl.ev(`$('#flipCam').click(); 0`);
  await assert(await waitFor(bl, `${camOf} !== ${JSON.stringify(cam1)}`), '🔄 : lena passe à l\'autre caméra');
  await assert(await waitFor(bl, `$('#toast').textContent === '📷 Caméra arrière'`), '« 📷 Caméra arrière »');  await assert(await bl.ev(`call.pc.getSenders().find((s) => s.track?.kind === 'video').track === call.stream.getVideoTracks()[0] && call.stream.getVideoTracks()[0].readyState === 'live'`), 'la nouvelle caméra est bien celle envoyée à omar');
  await assert(await bl.ev(`call.stream.getVideoTracks().length === 1 && call.stream.getAudioTracks()[0].readyState === 'live'`), 'une seule caméra à la fois, et le micro continue');
  await assert(await bl.ev(`getComputedStyle($('#localVideo')).transform === 'none'`), 'caméra arrière : plus de miroir (le texte se lit à l\'endroit)');
  await sleep(2500);
  await assert(await bl.ev(`call.pc.connectionState === 'connected'`), 'l\'appel n\'a pas été coupé');
  const f1 = await bo.ev(framesIn('call.pc'));
  await sleep(1500);
  const f2 = await bo.ev(framesIn('call.pc'));
  await assert(f2 > f1 && f1 > f0, `omar continue de recevoir l'image de lena (${f0} → ${f1} → ${f2} images)`);
  await shot(bl, 'appel-camera-arriere.png');

  // Caméra coupée (📷) puis 🔄 : elle reste coupée
  await bl.ev(`$('#toggleCam').click(); 0`);
  await bl.ev(`$('#flipCam').click(); 0`);
  await assert(await waitFor(bl, `${camOf} === ${JSON.stringify(cam1)} && $('#toast').textContent === '🤳 Caméra avant'`), '🔄 encore : retour à la caméra avant');
  await assert(await bl.ev(`call.stream.getVideoTracks()[0].enabled === false && $('#toggleCam').classList.contains('off')`), 'caméra coupée avant le 🔄 : elle reste coupée');
  await assert(await bl.ev(`getComputedStyle($('#localVideo')).transform !== 'none'`), 'caméra avant : de nouveau en miroir');
  await bl.ev(`$('#toggleCam').click(); 0`);

  // Fin d'appel : la caméra est bien éteinte
  await bl.ev(`$('#hangupBtn').click(); 0`);
  await assert(await waitFor(bl, `$('#callOverlay').classList.contains('hidden') && !call.stream`), 'raccroché : caméra éteinte');
  // Nouvel appel : on repart sur la caméra avant
  await waitFor(bo, `$('#callOverlay').classList.contains('hidden')`);
  await sleep(500);

  // ---- Appel de groupe ----
  const bs = await openBrowser(1);
  await login(bs, c.token);
  await bl.ev(`openChat('g:${gid}'); 0`);
  await waitFor(bl, `state.active?.key === 'g:${gid}'`);
  await bl.ev(`$('#callBtn').click(); 0`);
  await assert(await waitFor(bl, `!$('#groupCall').classList.contains('hidden')`), 'lena lance un appel de groupe');
  await assert(await waitFor(bl, visibleBtn('gcFlip')), 'bouton 🔄 aussi dans l\'appel de groupe');
  await bo.ev(`joinGroupCall('${gid}'); 0`);
  await bs.ev(`joinGroupCall('${gid}'); 0`);
  await assert(await waitFor(bl, `[...gc.peers.values()].filter((p) => p.pc.connectionState === 'connected').length === 2`, 25000), 'omar et sami rejoignent : 3 dans l\'appel');
  const gCam = `gc.stream.getVideoTracks()[0].getSettings().deviceId`;
  const g1 = await bl.ev(gCam);
  const before = await Promise.all([bo, bs].map((x) => x.ev(framesIn(`gc.peers.get('${a.user.id}')?.pc`))));
  await bl.ev(`$('#gcFlip').click(); 0`);
  await assert(await waitFor(bl, `${gCam} !== ${JSON.stringify(g1)}`), '🔄 dans le groupe : lena change de caméra');
  await assert(await bl.ev(`[...gc.peers.values()].every((p) => p.pc.getSenders().find((s) => s.track?.kind === 'video').track === gc.stream.getVideoTracks()[0])`), 'la nouvelle caméra part vers les 2 autres');
  await assert(await bl.ev(`getComputedStyle($('#gcallGrid [data-id="${a.user.id}"] video')).transform === 'none'`), 'ma vignette : plus de miroir');
  await sleep(2500);
  const after = await Promise.all([bo, bs].map((x) => x.ev(framesIn(`gc.peers.get('${a.user.id}')?.pc`))));
  await assert(after[0] > before[0] && after[1] > before[1], `omar et sami voient toujours lena (${before} → ${after} images)`);
  await shot(bl, 'appel-groupe-camera.png');
  await bl.ev(`$('#gcLeave').click(); 0`);
  await assert(await waitFor(bl, `$('#groupCall').classList.contains('hidden') && !gc.stream`), 'quitté : caméra éteinte');

  console.log('\nTOUT PASSE (caméra avant / arrière pendant un appel)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
