// 🎵 Sonneries et sons, 📹 passer de l'audio à la vidéo sans raccrocher, 🔊 sortie du son,
// 🗓️ « Occupé » / « En réunion », 📞 appels audio de groupe — Edge headless
// usage : node tests\e2e-calls-more.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-cmore-'));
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
const callText = `$('#callInfo').textContent`;
const overlayOpen = `!$('#callOverlay').classList.contains('hidden')`;
const overlayClosed = `$('#callOverlay').classList.contains('hidden')`;
const incoming = (what) => `${overlayOpen} && !$('#acceptCall').classList.contains('hidden') && ${callText}.includes('${what}')`;
const shown = (sel) => `(() => { const e = document.querySelector('${sel}'); return !!e && !e.classList.contains('hidden') && getComputedStyle(e).display !== 'none'; })()`;
const settings = (id) => `(() => { $('#settingsBtn').click(); document.querySelector('#modal #${id}').click(); return 0; })()`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-cmore-data-'));
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000' };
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
  sa.close(); sb.close();
  await sleep(300);

  const bo = await openBrowser();
  await login(bo, b.token);
  const bl = await openBrowser();
  await login(bl, a.token);

  // ==================== 🎵 Sonneries et sons ====================
  await bo.ev(settings('soundBtn'));
  await assert(await waitFor(bo, `document.querySelectorAll('#modal input[name="snd-ring"]').length === 5 && document.querySelectorAll('#modal input[name="snd-msg"]').length === 4`),
    'Paramètres → « 🎵 Sonneries et sons » : 5 sonneries, 4 sons de message');
  await assert(await bo.ev(`document.querySelector('#modal input[name="snd-ring"]:checked').value === 'classique' && document.querySelector('#modal input[name="snd-msg"]:checked').value === 'pop'`), 'par défaut : « Classique » et « Pop »');
  await bo.ev(`soundLog.length = 0; document.querySelector('#modal [data-try="douce"]').click(); 0`);
  await assert(await bo.ev(`soundLog.join() === 'douce'`), '▶️ fait écouter une sonnerie avant de la choisir');
  await bo.ev(`document.querySelector('#modal input[value="marimba"]').click(); document.querySelector('#modal input[value="ding"]').click(); 0`);
  await shot(bo, 'cmore-sons.png');
  await bo.ev(`$('#soundSave').click(); 0`);
  await assert(await bo.ev(`soundPrefs().ring === 'marimba' && soundPrefs().msg === 'ding'`), 'omar choisit « Marimba » et « Ding »');
  await bo.ev(`soundLog.length = 0; 0`);
  await bl.ev(`sendEncrypted(friend('${b.user.id}'), 'Salut 👋').then(() => 0)`);
  await assert(await waitFor(bo, `soundLog.includes('ding')`), 'un message arrive, Baro à l\'écran : « Ding »');

  // ==================== 📞 → 📹 Passer en vidéo sans raccrocher ====================
  await bl.ev(`openChat('u:${b.user.id}'); 0`);
  await waitFor(bl, `state.active?.key === 'u:${b.user.id}'`);
  await bo.ev(`soundLog.length = 0; 0`);
  await bl.ev(`$('#audioCallBtn').click(); 0`);
  await assert(await waitFor(bo, incoming('Appel audio entrant'), 15000), 'lena appelle omar en audio');
  await assert(await waitFor(bo, `soundLog.includes('marimba') && !!ringLoop`), 'ça sonne chez omar avec SA sonnerie (« Marimba »)');
  await bo.ev(`$('#acceptCall').click(); 0`);
  await assert(await bo.ev(`ringLoop === null`), 'il décroche : la sonnerie s\'arrête');
  await assert(await waitFor(bl, `call.ready`, 20000) && await waitFor(bo, `call.ready`, 20000), 'appel audio connecté');
  await assert(await waitFor(bl, shown('#toVideoBtn')) && await bo.ev(shown('#toVideoBtn')), 'bouton 📹 « Passer en vidéo » chez les deux');
  // 🔊 sortie du son
  const outs = await bl.ev(`audioOutputs().then((l) => l.length)`);
  if (outs >= 2) {
    await assert(await waitFor(bl, shown('#speakerBtn')), `🔊 ${outs} sorties du son : bouton « Sortie du son »`);
    await bl.ev(`$('#speakerBtn').click(); 0`);
    await waitFor(bl, `document.querySelectorAll('#modal [data-sink]').length >= 2`);
    const sink = await bl.ev(`[...document.querySelectorAll('#modal [data-sink]')].map((x) => x.dataset.sink).find((s) => s !== 'default')`);
    await bl.ev(`document.querySelector('#modal [data-sink="${sink}"]').click(); 0`);
    await assert(await waitFor(bl, `$('#remoteVideo').sinkId === ${JSON.stringify(sink)}`), 'le son de l\'appel part vers la sortie choisie');
  } else {
    await assert(await bl.ev(`$('#speakerBtn').classList.contains('hidden')`), `🔊 une seule sortie du son (${outs}) : pas de bouton inutile`);
  }
  await shot(bl, 'cmore-audio-boutons.png');
  // lena allume sa caméra
  await bl.ev(`$('#toVideoBtn').click(); 0`);
  await assert(await waitFor(bl, `call.stream.getVideoTracks().length === 1 && !$('#callOverlay').classList.contains('no-local-video')`), 'lena touche 📹 : sa caméra s\'allume, sans raccrocher');
  await assert(await waitFor(bo, `$('#remoteVideo').videoWidth > 0 && !$('#callOverlay').classList.contains('audio')`, 15000), 'omar voit la vidéo de lena');
  await assert(await bo.ev(`$('#toast').textContent.includes('lena a allumé sa caméra')`), 'omar est prévenu : « 📹 lena a allumé sa caméra »');
  await assert(await bo.ev(`$('#callOverlay').classList.contains('no-local-video') && ${shown('#toVideoBtn')}`), 'la caméra d\'omar reste éteinte tant qu\'il ne touche pas 📹');
  await assert(await bl.ev(`!$('#callInfo').classList.contains('hidden') && ${callText}.includes('omar')`), 'chez lena : la photo d\'omar (pas d\'écran noir)');
  await shot(bo, 'cmore-video-un-cote.png');
  // omar allume la sienne
  await bo.ev(`$('#toVideoBtn').click(); 0`);
  await assert(await waitFor(bl, `$('#remoteVideo').videoWidth > 0 && $('#callInfo').classList.contains('hidden')`, 15000), 'omar touche 📹 : lena voit sa vidéo aussi');
  await assert(await bo.ev(`!$('#callOverlay').classList.contains('no-local-video') && $('#toVideoBtn').classList.contains('hidden')`), 'appel vidéo complet');
  // 📶 Qualité de la connexion
  await assert(await waitFor(bl, `$('#callQuality').textContent === '🟢 Bonne connexion' && !$('#callQuality').classList.contains('hidden')`, 10000), `📶 pastille « ${await bl.ev(`$('#callQuality').textContent`)} » (mesurée : ${await bl.ev(`$('#callQuality').title`)})`);
  await assert(await bl.ev(`qualityLevel({ rtt: 0.1, loss: 0 }) === 'good' && qualityLevel({ rtt: 0.5, loss: 0.05 }) === 'fair' && qualityLevel({ rtt: 1.2, loss: 0 }) === 'poor' && qualityLevel({ rtt: 0.1, loss: 0.2 }) === 'poor'`), 'bonne / moyenne / faible selon le temps de réponse et les pertes');
  await bl.ev(`clearInterval(call.qTimer); showCallQuality('poor', { rtt: 1.2, loss: 0.15 }); showCallQuality('poor', { rtt: 1.2, loss: 0.15 }); 0`);
  await assert(await bl.ev(`$('#callQuality').textContent === '🔴 Connexion faible' && $('#callQuality').classList.contains('q-poor')`), 'connexion faible : pastille rouge');
  await assert(await bl.ev(`$('#toast').textContent.includes('coupe ta caméra')`), 'et le conseil « coupe ta caméra (📷) pour garder un bon son »');
  await shot(bl, 'cmore-qualite-faible.png');

  // 🔄 Image adaptée à la connexion
  await assert(await bl.ev(`(() => { const s = {}; return JSON.stringify(['poor', 'poor', 'good', 'good', 'good', 'good', 'good', 'good'].map((l) => adaptVideo(s, l))); })()`)
    === JSON.stringify([null, 'poor', null, null, 'fair', null, null, 'good']), 'baisse après 2 mauvaises mesures, remonte d\'un cran après 3 bonnes (pas de changements sans arrêt)');
  const w0 = await bo.ev(`$('#remoteVideo').videoWidth`);
  const fake = `{ rtt: 1.2, loss: 0.15 }`;
  await bl.ev(`(async () => { await onCallQuality('poor', ${fake}); await onCallQuality('poor', ${fake}); return 0; })()`);
  const enc = () => bl.ev(`JSON.stringify(call.pc.getSenders().find((s) => s.track?.kind === 'video').getParameters().encodings[0])`);
  const e1 = JSON.parse(await enc());
  await assert(e1.maxBitrate === 150000 && e1.scaleResolutionDownBy === 3 && e1.maxFramerate === 12, `connexion faible : lena envoie une image allégée (${e1.maxBitrate / 1000} kbit/s, résolution ÷3, 12 images/s)`);
  await assert(await bl.ev(`$('#toast').textContent.includes('image très allégée pour éviter les coupures') && $('#callQuality').textContent.includes('📉 image allégée')`), 'lena est prévenue (« 📉 image allégée »)');
  await assert(await waitFor(bo, `$('#remoteVideo').videoWidth > 0 && $('#remoteVideo').videoWidth < ${w0}`, 15000), `omar reçoit toujours la vidéo, plus petite (${w0} → ${await bo.ev(`$('#remoteVideo').videoWidth`)} pixels de large)`);
  await bl.ev(`(async () => { for (let i = 0; i < 3; i++) await onCallQuality('good', { rtt: 0.05, loss: 0 }); return 0; })()`);
  await assert(JSON.parse(await enc()).maxBitrate === 500000, 'la connexion revient : on remonte d\'un cran (moyenne)');
  await bl.ev(`(async () => { for (let i = 0; i < 3; i++) await onCallQuality('good', { rtt: 0.05, loss: 0 }); return 0; })()`);
  const e3 = JSON.parse(await enc());
  await assert(e3.maxBitrate === 1500000 && e3.scaleResolutionDownBy === 1, 'puis bonne qualité');
  await assert(await bl.ev(`$('#toast').textContent.includes('📈 Connexion meilleure') && !$('#callQuality').textContent.includes('allégée')`), '« 📈 Connexion meilleure : image de nouveau en bonne qualité »');
  await assert(await waitFor(bo, `$('#remoteVideo').videoWidth >= ${w0}`, 15000), `omar retrouve la grande image (${await bo.ev(`$('#remoteVideo').videoWidth`)} pixels)`);
  await assert(await bl.ev(`call.pc.connectionState === 'connected' && $('#remoteVideo').srcObject.getAudioTracks().length === 1`), 'le son continue (même appel, pas de coupure)');

  // 🎙 Le son passe avant l'image ; 📹 caméra allégée (640×480 au plus)
  await assert(await bl.ev(`call.pc.getSenders().find((s) => s.track?.kind === 'audio').getParameters().encodings[0]?.networkPriority === 'high'`), '🎙 le son est prioritaire sur l\'image');
  const cam = JSON.parse(await bl.ev(`JSON.stringify(call.stream.getVideoTracks()[0].getSettings())`));
  await assert(cam.width <= 720 && cam.height <= 480 && cam.width >= 640, `📹 caméra en ${cam.width}×${cam.height} (720×480 au plus : pas de HD qui sature une petite connexion)`);

  // 📵 Connexion trop faible longtemps : la vidéo se met en pause, l'appel continue en audio
  await bl.ev(`(async () => { for (let i = 0; i < 3; i++) await onCallQuality('poor', ${fake}); return 0; })()`);
  await assert(await bl.ev(`!call.vq.paused && !!call.pc.getSenders().find((s) => s.track?.kind === 'video')`), 'faible depuis peu : l\'image est seulement allégée (pas encore en pause)');
  await bl.ev(`(async () => { await onCallQuality('poor', ${fake}); return 0; })()`);
  await assert(await bl.ev(`!!call.vq.paused && !call.pc.getSenders().some((s) => s.track?.kind === 'video') && $('#toast').textContent.includes('ta vidéo est en pause')`), '📵 toujours faible au plus léger : lena arrête d\'envoyer son image (« ta vidéo est en pause, l\'appel continue en audio »)');
  await assert(await bl.ev(`$('#callQuality').textContent.includes('📵 ta vidéo en pause')`), 'la pastille le dit aussi');
  await assert(await waitFor(bo, `!$('#peerPaused').classList.contains('hidden') && $('#peerPaused').textContent.includes('Image de lena en pause')`), 'omar voit « 📵 Image de lena en pause : sa connexion est faible. L\'appel continue en audio »');
  await shot(bo, 'cmore-video-pause.png');
  await assert(await bl.ev(`call.pc.connectionState === 'connected'`), 'l\'appel continue');
  await bl.ev(`(async () => { for (let i = 0; i < 4; i++) await onCallQuality('fair', { rtt: 0.5, loss: 0.05 }); return 0; })()`);
  await assert(await bl.ev(`!!call.vq.paused`), 'la connexion s\'améliore à peine : on attend encore (pas de va-et-vient)');
  await bl.ev(`(async () => { await onCallQuality('fair', { rtt: 0.5, loss: 0.05 }); return 0; })()`);
  await assert(await bl.ev(`!call.vq.paused && call.pc.getSenders().find((s) => s.track?.kind === 'video')?.getParameters().encodings[0].maxBitrate === 150000 && $('#toast').textContent.includes('ta vidéo reprend')`), '10 s correctes : la vidéo reprend toute seule, au plus léger (150 kbit/s)');
  await assert(await waitFor(bo, `$('#peerPaused').classList.contains('hidden') && $('#toast').textContent.includes("L'image de lena reprend")`), 'omar : « 📹 L\'image de lena reprend »');
  await assert(await bl.ev(`call.vq.resumeAfter === 10`), 'si ça rechute, on attendra plus longtemps avant de réessayer (20 s)');

  // 🔄 La connexion lâche pendant l'appel : Baro la rétablit au lieu de raccrocher
  // (on fait croire à Baro que la connexion a lâché : un vrai décrochage réseau ne se simule pas ici)
  await bl.ev(`Object.defineProperty(call.pc, 'connectionState', { get: () => 'disconnected', configurable: true }); call.caller = true; call.pc.onconnectionstatechange(); 0`);
  await assert(await bl.ev(`$('#callQuality').textContent === '🔄 Reconnexion…' && !${overlayClosed} && !!call.pc`), '🔄 connexion perdue : « Reconnexion… », l\'appel n\'est pas raccroché');
  await assert(await waitFor(bl, `call.reconnect?.tries >= 1`, 5000), 'Baro cherche un nouveau chemin (ICE restart)');
  await bl.ev(`delete call.pc.connectionState; 0`);
  await assert(await waitFor(bl, `call.pc.signalingState === 'stable' && call.pc.connectionState === 'connected'`, 10000), 'renégocié avec omar : toujours connectés');
  await bl.ev(`call.pc.onconnectionstatechange(); 0`);
  await assert(await waitFor(bl, `!call.reconnect && $('#toast').textContent.includes('Reconnecté')`), '« ✅ Reconnecté : l\'appel continue »');
  await assert(await waitFor(bo, `$('#remoteVideo').videoWidth > 0`, 10000) && await bo.ev(`!!call.pc && call.pc.connectionState === 'connected'`), 'omar voit toujours lena : même appel');

  // 📊 Économie de données (« vidéo légère »), activée pendant l'appel
  await bl.ev(`call.vq = {}; ${settings('dataSaverBtn')}`);
  await assert(await waitFor(bl, `!!$('#modal #dataSaverToggle') && !$('#dataSaverToggle').checked && $('#modal').textContent.includes('11 Mo par minute')`), '⚙️ « 📊 Économie de données » : décochée, avec la consommation de chaque mode');
  await bl.ev(`$('#dataSaverToggle').click(); 0`);
  await assert(await waitFor(bl, `localStorage.getItem('dataSaver') === '1' && $('#dataSaverToggle').checked && $('#modal .saver-table .on')?.textContent.includes('Vidéo légère')`), 'cochée : « 📊 Vidéo légère activée »');
  await shot(bl, 'cmore-economie.png');
  const encS = JSON.parse(await waitFor(bl, `call.pc.getSenders().find((s) => s.track?.kind === 'video').getParameters().encodings[0].maxBitrate === 300000`) && await enc());
  await assert(encS.maxBitrate === 300000 && encS.maxFramerate === 15, `tout de suite, pendant l'appel : 300 kbit/s et 15 images/s au plus (${encS.maxBitrate / 1000} kbit/s)`);
  await assert(await waitFor(bl, `call.stream.getVideoTracks()[0].getSettings().width <= 480`), `caméra passée en ${await bl.ev(`call.stream.getVideoTracks()[0].getSettings().width + '×' + call.stream.getVideoTracks()[0].getSettings().height`)}`);
  await bl.ev(`closeModal(); updateCallQuality(); 0`);
  await assert(await waitFor(bl, `$('#callQuality').textContent.includes('📊 vidéo légère')`), 'la pastille l\'indique : « 📊 vidéo légère »');
  await assert(await waitFor(bo, `$('#remoteVideo').videoWidth > 0 && $('#remoteVideo').videoWidth <= 480`, 15000), `omar voit toujours lena, en plus petit (${await bo.ev(`$('#remoteVideo').videoWidth`)} pixels de large)`);
  await shot(bl, 'cmore-economie-appel.png');
  await bl.ev(`setDataSaver(false); 0`);
  await assert(await waitFor(bl, `call.pc.getSenders().find((s) => s.track?.kind === 'video').getParameters().encodings[0].maxBitrate === 1500000 && !localStorage.getItem('dataSaver')`), 'désactivée : retour à la vidéo normale (1,5 Mbit/s), sans raccrocher');
  await shot(bl, 'cmore-video-deux-cotes.png');
  await bl.ev(`$('#hangupBtn').click(); 0`);
  await waitFor(bo, overlayClosed);
  await assert(await bl.ev(`$('#callQuality').classList.contains('hidden')`), 'raccroché : plus de pastille 📶');
  await assert(await waitFor(bl, `callLog[0]?.audio === false && callLog[0].status === 'done'`), 'historique : l\'appel compte comme 📹 vidéo');

  // ==================== 🗓️ En réunion ====================
  await bo.ev(settings('busyBtn'));
  await waitFor(bo, `!!document.querySelector('#modal input[name="busyKind"][value="meeting"]')`);
  await bo.ev(`document.querySelector('#modal input[name="busyKind"][value="meeting"]').click(); $('#busyFor').value = '60'; 0`);
  await shot(bo, 'cmore-dispo.png');
  await bo.ev(`$('#busySave').click(); 0`);
  await assert(await waitFor(bo, `$('#meBusy')?.textContent.startsWith("📅 En réunion jusqu'à")`), `omar se met « En réunion » pour 1 h : « ${await bo.ev(`$('#meBusy')?.textContent`)} » sous son nom`);
  await assert(await waitFor(bl, `$('#chatPeer .sub').textContent.includes("📅 En réunion jusqu'à")`), 'lena le voit en haut de leur discussion');
  await shot(bl, 'cmore-entete-reunion.png');
  await bo.ev(`soundLog.length = 0; 0`);
  await bl.ev(`$('#audioCallBtn').click(); 0`);
  await assert(await waitFor(bl, `$('#busyNotice')?.textContent.includes("omar est en réunion jusqu'à")`), 'lena appelle : prévenue tout de suite « omar est en réunion jusqu\'à … »');
  await shot(bl, 'cmore-appel-reunion.png');
  await assert(await bl.ev(overlayClosed), 'son appel s\'arrête');
  await sleep(800);
  await assert(await bo.ev(`${overlayClosed} && !soundLog.includes('marimba')`), 'chez omar : rien ne sonne');
  await assert(await waitFor(bo, `callLog[0]?.dnd === 'meeting' && callLog[0].status === 'missed'`), 'l\'appel est dans son historique');
  await bo.ev(`document.querySelector('.tabs button[data-tab="calls"]').click(); 0`);
  await assert(await waitFor(bo, `document.querySelector('#tab-calls .call-row')?.textContent.includes('pendant ta réunion')`), '« Appel manqué (📅 pendant ta réunion) »');
  await bo.ev(`document.querySelector('.tabs button[data-tab="chats"]').click(); closeModal(); 0`);
  await bl.ev(`closeModal(); 0`);
  // De nouveau disponible
  await bo.ev(settings('busyBtn'));
  await waitFor(bo, `!!document.querySelector('#modal input[name="busyKind"][value=""]')`);
  await bo.ev(`document.querySelector('#modal input[name="busyKind"][value=""]').click(); $('#busySave').click(); 0`);
  await assert(await waitFor(bo, `!$('#meBusy')`) && await waitFor(bl, `!$('#chatPeer .sub').textContent.includes('réunion')`), 'omar redevient disponible : plus rien chez lui ni chez lena');

  // ==================== 📞 Appel audio de groupe ====================
  await bl.ev(`openChat('g:${gid}'); 0`);
  await waitFor(bl, `state.active?.key === 'g:${gid}'`);
  await assert(await bl.ev(shown('#callMenuBtn')) && await bl.ev(`$('#audioCallBtn').title === 'Appel audio de groupe'`), 'groupe : bouton 📞 « Appel audio de groupe »');
  await bo.ev(`soundLog.length = 0; 0`);
  await bl.ev(`$('#audioCallBtn').click(); 0`);
  await assert(await waitFor(bo, `!$('#gcallRing').classList.contains('hidden') && $('#gcallRing').textContent.includes('📞 lena lance un appel audio')`, 15000), 'omar : « 📞 lena lance un appel audio »');
  await assert(await waitFor(bo, `soundLog.includes('marimba')`), 'avec sa sonnerie');
  await bo.ev(`[...$('#gcallRing').querySelectorAll('button')].find((x) => x.textContent === 'Rejoindre').click(); 0`);
  await assert(await waitFor(bo, `gc.groupId === '${gid}' && $('#groupCall').classList.contains('audio')`, 15000), 'omar rejoint : appel audio de groupe');
  await assert(await waitFor(bl, `[...gc.peers.values()].some((p) => p.pc.connectionState === 'connected')`, 20000)
    && await waitFor(bo, `[...gc.peers.values()].some((p) => p.pc.connectionState === 'connected')`, 20000), 'connectés');
  await assert(await bl.ev(`gc.stream.getVideoTracks().length === 0`) && await bo.ev(`gc.stream.getVideoTracks().length === 0`), 'aucune caméra allumée');
  await assert(await waitFor(bl, `$('#gcallGrid').querySelector('[data-id="${b.user.id}"] video').srcObject?.getAudioTracks().length === 1`), 'lena entend omar');
  await assert(await bl.ev(`getComputedStyle($('#gcallGrid').querySelector('[data-id="${b.user.id}"] .tile-avatar')).display !== 'none' && getComputedStyle($('#gcCam')).display === 'none'`), 'chaque vignette montre la photo (pas de vidéo), pas de bouton caméra');
  await assert(await bl.ev(`$('#gcallTitle').textContent.startsWith('📞 Famille · 2 participants')`), `titre : « ${await bl.ev(`$('#gcallTitle').textContent`)} »`);
  await shot(bl, 'cmore-groupe-audio.png');
  await bo.ev(`$('#gcLeave').click(); 0`);
  await bl.ev(`$('#gcLeave').click(); 0`);
  await assert(await waitFor(bl, `state.messages.some((m) => m.system && m.text.startsWith('📞 Appel audio terminé'))`), 'message « 📞 Appel audio terminé · 1 min » dans le groupe');
  await assert(await bl.ev(`state.messages.some((m) => m.system && m.text === '📞 lena a lancé un appel audio')`), 'et « 📞 lena a lancé un appel audio »');

  console.log('\nTOUT PASSE (sons, audio → vidéo, sortie du son, occupé, appels audio de groupe)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
