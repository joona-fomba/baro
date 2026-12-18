// 📞 Liste « Appeler » et ⏺️ appels enregistrés (à deux, audio, groupe) — Edge headless
// usage : node tests\e2e-call-rec.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-crec-'));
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
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-crec-data-'));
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
  const recModal = (what) => `$('#modal').textContent.includes('⏺️ Appel enregistré') && !!document.querySelector('#modal ${what}')`;
  // Le fichier proposé se lit vraiment (durée, image)
  const playable = (what) => `new Promise((res) => { const m = document.querySelector('#modal ${what}'); const ok = () => res(${what === 'video' ? 'm.videoWidth > 0' : 'true'});
    if (m.readyState >= 1) ok(); else { m.onloadedmetadata = ok; m.onerror = () => res(false); setTimeout(() => res(false), 8000); } })`;

  // ==================== 📞 La liste « Appeler » ====================
  await bl.ev(`openChat('u:${b.user.id}'); 0`);
  await waitFor(bl, `state.active?.key === 'u:${b.user.id}'`);
  await assert(await bl.ev(`${shown('#callMenuBtn')} && !${shown('#callBtn')} && !${shown('#audioCallBtn')}`), 'en haut de la discussion : un seul bouton 📞 « Appeler »');
  await assert(await bl.ev(`!${shown('#msgSearchBtn')}`), 'discussion privée : pas de bouton 🔍 de recherche');
  await bl.ev(`$('#callMenuBtn').click(); 0`);
  await assert(await waitFor(bl, `!!$('#modal #menuVideoCall') && !!$('#modal #menuAudioCall') && !!$('#modal #menuRecCall')`), 'il ouvre la liste : 📹 Appel vidéo, 📞 Appel audio, ⏺️ Appel vidéo enregistré');
  await assert(await bl.ev(`$('#modal #menuVideoCall').textContent === '📹 Appel vidéo' && $('#modal #menuRecCall').textContent === '⏺️ Appel vidéo enregistré'`), 'libellés');
  await shot(bl, 'crec-liste.png');

  // ==================== ⏺️ Appel vidéo enregistré ====================
  await bl.ev(`$('#modal #menuRecCall').click(); 0`);
  await assert(await waitFor(bo, incoming('Appel vidéo entrant'), 15000), 'omar reçoit un appel vidéo');
  await bo.ev(`$('#acceptCall').click(); 0`);
  await assert(await waitFor(bl, `call.ready`, 20000) && await waitFor(bo, `call.ready`, 20000), 'connecté');
  await assert(await waitFor(bl, `crec?.kind === 'call' && $('#recBtn').classList.contains('rec-on')`), "l'enregistrement démarre tout seul à la connexion");
  await assert(await waitFor(bo, `$('#recBadge').textContent.includes("lena enregistre l'appel") && !$('#recBadge').classList.contains('hidden')`), "omar voit « 🔴 lena enregistre l'appel »");
  await assert(await waitFor(bl, `$('#recBadge').textContent.includes('🔴 Enregistrement 0:0')`), `chez lena : « ${await bl.ev(`$('#recBadge').textContent`)} »`);
  await sleep(3000);
  await shot(bl, 'crec-lena-enregistre.png');
  await shot(bo, 'crec-omar-prevenu.png');
  await bl.ev(`$('#recBtn').click(); 0`);
  await assert(await waitFor(bl, recModal('video')), 'lena touche ⏹️ : « ⏺️ Appel enregistré » avec la vidéo');
  await assert(await bl.ev(playable('video')), 'la vidéo enregistrée se lit (avec image)');
  await assert(await bl.ev(`/^Baro-appel-\\d{4}-\\d\\d-\\d\\d-\\d\\dh\\d\\d\\.(webm|mp4)$/.test($('#recSave').getAttribute('download')) && $('#recSave').href.startsWith('blob:')`), `bouton 💾 : fichier « ${await bl.ev(`$('#recSave').getAttribute('download')`)} »`);
  await assert(await bl.ev(`/📹 Vidéo · .+ · 0:0\\d · \\d+ Ko/.test($('#modal').textContent)`), `date, durée et taille : « ${await bl.ev(`$('#modal p').textContent`)} »`);
  await assert(await waitFor(bl, `$('#recKept')?.textContent.includes('📂 Gardé dans Baro sur cet appareil')`), '📂 gardé aussi dans Baro (sur cet appareil)');
  await shot(bl, 'crec-fichier.png');
  await assert(await waitFor(bo, `$('#recBadge').classList.contains('hidden')`), 'chez omar, la pastille 🔴 disparaît');
  await assert(await bl.ev(`call.pc.connectionState === 'connected' && !crec`), "l'appel continue");
  await bl.ev(`closeModal(); 0`);
  // omar enregistre à son tour ; lena raccroche : son fichier lui est proposé
  await bo.ev(`$('#recBtn').click(); 0`);
  await assert(await waitFor(bl, `$('#recBadge').textContent.includes("omar enregistre l'appel")`), "omar enregistre : lena est prévenue");
  await sleep(2000);
  await bl.ev(`$('#hangupBtn').click(); 0`);
  await assert(await waitFor(bo, `${overlayClosed} && ${recModal('video')}`), "lena raccroche : l'enregistrement d'omar s'arrête et lui est proposé");
  await assert(await bo.ev(playable('video')), 'il se lit');
  await bo.ev(`closeModal(); 0`);

  // ==================== ⏺️ pendant un appel audio ====================
  await bl.ev(`$('#callMenuBtn').click(); 0`);
  await waitFor(bl, `!!$('#modal #menuAudioCall')`);
  await bl.ev(`$('#modal #menuAudioCall').click(); 0`);
  await assert(await waitFor(bo, incoming('Appel audio entrant'), 15000), '📞 Appel audio depuis la liste');
  await bo.ev(`$('#acceptCall').click(); 0`);
  await assert(await waitFor(bl, `call.ready`, 20000), 'connecté');
  await assert(await waitFor(bl, shown('#recBtn')) && await bl.ev(`!crec`), 'bouton ⏺️ (pas d\'enregistrement sans le demander)');
  await bl.ev(`$('#recBtn').click(); 0`);
  await assert(await waitFor(bo, `$('#recBadge').textContent.includes("lena enregistre l'appel")`), 'omar est prévenu');
  await sleep(2000);
  await bl.ev(`$('#recBtn').click(); 0`);
  await assert(await waitFor(bl, recModal('audio')), 'appel audio : un fichier audio (pas de vidéo)');
  await assert(await bl.ev(playable('audio')) && await bl.ev(`$('#modal').textContent.includes('📞 Audio')`), 'il se lit');
  await bl.ev(`closeModal(); $('#hangupBtn').click(); 0`);
  await waitFor(bo, overlayClosed);

  // ==================== 📞 📹 Depuis la liste des discussions (appui long) ====================
  await bl.ev(`document.querySelector('.tabs button[data-tab="chats"]').click(); 0`);
  const row = (name) => `[...document.querySelectorAll('#tab-chats .row')].find((r) => r.querySelector('.name')?.textContent.startsWith('${name}'))`;
  await assert(await waitFor(bl, `!!${row('omar')}`), 'omar dans la liste des discussions');
  await bl.ev(`${row('omar')}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); 0`);
  await assert(await waitFor(bl, `$('#modal #rowAudioCall')?.textContent === '📞 Appel audio' && $('#modal #rowVideoCall')?.textContent === '📹 Appel vidéo'`), 'appui long sur omar : « 📞 Appel audio » et « 📹 Appel vidéo »');
  await shot(bl, 'crec-appui-long.png');
  await bl.ev(`$('#modal #rowVideoCall').click(); 0`);
  await assert(await waitFor(bo, incoming('Appel vidéo entrant'), 15000), '📹 Appel vidéo : omar reçoit l\'appel, sans que lena ouvre la discussion');
  await bo.ev(`$('#hangupBtn').click(); 0`);
  await waitFor(bl, overlayClosed);
  await sleep(500);
  await bl.ev(`${row('Famille')}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); 0`);
  await assert(await waitFor(bl, `$('#modal #rowAudioCall')?.textContent === '📞 Appel audio de groupe' && !!$('#modal #rowVideoCall')`), 'appui long sur un groupe : appels de groupe');
  await bl.ev(`closeModal(); 0`);

  // ==================== ⏺️ Appel de groupe ====================
  await bl.ev(`openChat('g:${gid}'); 0`);
  await waitFor(bl, `state.active?.key === 'g:${gid}'`);
  await assert(await bl.ev(shown('#msgSearchBtn')), 'groupe : le bouton 🔍 reste');
  await bl.ev(`$('#callMenuBtn').click(); 0`);
  await assert(await waitFor(bl, `$('#modal #menuVideoCall')?.textContent === '📹 Appel vidéo de groupe'`), 'groupe : « 📹 Appel vidéo de groupe » dans la liste');
  await bl.ev(`$('#modal #menuVideoCall').click(); 0`);
  await assert(await waitFor(bo, `!$('#gcallRing').classList.contains('hidden')`, 15000), 'omar : ça sonne');
  await bo.ev(`[...$('#gcallRing').querySelectorAll('button')].find((x) => x.textContent === 'Rejoindre').click(); 0`);
  await assert(await waitFor(bl, `[...gc.peers.values()].some((p) => p.pc.connectionState === 'connected')`, 20000), 'appel de groupe connecté');
  await assert(await waitFor(bo, shown('#gcRec')), 'bouton ⏺️ dans l\'appel de groupe');
  await bo.ev(`$('#gcRec').click(); 0`);
  await assert(await waitFor(bl, `$('#gcRecBadge').textContent.includes("omar enregistre l'appel")`), "lena voit « 🔴 omar enregistre l'appel »");
  await assert(await waitFor(bl, `state.messages.some((m) => m.system && m.text === "🔴 omar enregistre l'appel")`), 'et un message dans le groupe');
  await assert(await waitFor(bo, `$('#gcRecBadge').textContent.includes('🔴 Enregistrement')`), 'chez omar : « 🔴 Enregistrement 0:0x »');
  await sleep(3000);
  await shot(bl, 'crec-groupe-prevenu.png');
  await shot(bo, 'crec-groupe-enregistre.png');
  await bo.ev(`$('#gcLeave').click(); 0`);
  await assert(await waitFor(bo, recModal('video')), 'omar quitte : son enregistrement lui est proposé');
  await assert(await bo.ev(playable('video')), 'la vidéo du groupe se lit');
  await assert(await waitFor(bl, `$('#gcRecBadge').classList.contains('hidden')`), 'chez lena, la pastille 🔴 disparaît');
  await bl.ev(`$('#gcLeave').click(); 0`);
  // ==================== 📂 Mes enregistrements ====================
  await bl.ev(`closeModal(); openMoreActions(friend('${b.user.id}')); 0`);
  await assert(await waitFor(bl, `$('#modal #moreRecs')?.textContent === '📂 Mes enregistrements'`), '« ➕ Plus » : « 📂 Mes enregistrements »');
  await bl.ev(`$('#modal #moreRecs').click(); 0`);
  await assert(await waitFor(bl, `document.querySelectorAll('#recList .rec-row').length === 2`), 'lena : ses 2 appels enregistrés avec omar (vidéo et audio)');
  await assert(await bl.ev(`$('#modal h2').textContent === '📂 Mes enregistrements · omar' && document.querySelector('#recList .rec-row').textContent.startsWith('📞')`), 'le plus récent en premier (📞 audio)');
  await shot(bl, 'crec-mes-enregistrements.png');
  await bl.ev(`document.querySelectorAll('#recList .rec-row')[1].click(); 0`);
  await assert(await waitFor(bl, `!!document.querySelector('#modal video')`) && await bl.ev(playable('video')), 'toucher : la vidéo se relit');
  await assert(await bl.ev(`!!$('#recSave') && !!$('#recDelete') && !!$('#recBack')`), '💾 Enregistrer, 🗑️ Supprimer, ← Retour');
  await shot(bl, 'crec-relire.png');
  await bl.ev(`window.confirm = () => true; $('#recDelete').click(); 0`);
  await assert(await waitFor(bl, `document.querySelectorAll('#recList .rec-row').length === 1`), '🗑️ supprimé : il en reste 1');
  await bl.ev(`$('#recsBack').click(); 0`);
  await assert(await waitFor(bl, `!!$('#modal #moreRecs')`), '← Retour : la liste « ➕ Plus »');
  await bl.ev(`closeModal(); 0`);
  // Appel de groupe : dans les infos du groupe
  await bo.ev(`closeModal(); openGroupInfo('${gid}'); 0`);
  await assert(await waitFor(bo, `!!$('#modal #groupRecs')`), 'infos du groupe : « 📂 Mes enregistrements »');
  await bo.ev(`$('#modal #groupRecs').click(); 0`);
  await assert(await waitFor(bo, `document.querySelectorAll('#recList .rec-row').length === 1 && $('#modal h2').textContent === '📂 Mes enregistrements · Famille'`), 'omar : l\'appel de groupe enregistré');
  await bo.ev(`openRecordings('u:${a.user.id}'); 0`);
  await assert(await waitFor(bo, `document.querySelectorAll('#recList .rec-row').length === 1`), 'et son appel enregistré avec lena (chacun ses enregistrements)');
  await bo.ev(`closeModal(); 0`);
  // Personne d'autre ne peut se faire passer pour un participant
  const s3 = await sock(a.token);
  const r = await call(s3, 'gcall:rec', { groupId: gid, on: true });
  await assert(/pas dans cet appel/.test(r.error || ''), "hors de l'appel : impossible d'annoncer un enregistrement");
  s3.close();

  console.log('\nTOUT PASSE (liste Appeler, appels enregistrés)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
