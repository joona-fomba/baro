// ✋ Lever la main pendant un appel de groupe — Edge headless
// usage : node tests\e2e-hand.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-hand-'));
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
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-hand-data-'));
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000' };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);

  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token);
  for (const [x, y, sx, sy] of [[a, b, sa, sb], [a, c, sa, sc]]) {
    await call(sx, 'friend:request', { userId: y.user.id });
    await call(sy, 'friend:request', { userId: x.user.id });
  }
  const g = await call(sa, 'group:create', { name: 'Famille', memberIds: [b.user.id, c.user.id] });
  const gid = g.group?.id || g.id;
  sa.close(); sb.close(); sc.close();
  await sleep(300);

  const bo = await openBrowser();
  await login(bo, b.token);
  const bl = await openBrowser();
  await login(bl, a.token);
  const badge = (id) => `$('#gcallGrid').querySelector('[data-id="${id}"] .tile-hand')?.textContent || ''`;

  // lena lance un appel de groupe, omar le rejoint
  await bl.ev(`openChat('g:${gid}'); 0`);
  await waitFor(bl, `state.active?.key === 'g:${gid}'`);
  await bl.ev(`joinGroupCall('${gid}'); 0`);
  await assert(await waitFor(bo, `!$('#gcallRing').classList.contains('hidden')`, 15000), 'omar : ça sonne');
  await bo.ev(`[...$('#gcallRing').querySelectorAll('button')].find((x) => x.textContent === 'Rejoindre').click(); 0`);
  await assert(await waitFor(bl, `[...gc.peers.values()].some((p) => p.pc.connectionState === 'connected')`, 20000), 'appel de groupe connecté');
  await assert(await waitFor(bl, `$('#gcallGrid').querySelector('[data-id="${b.user.id}"] .tile-net')?.dataset.q === 'good'`, 10000), `📶 groupe : 🟢 devant le nom d'omar (« ${await bl.ev(`$('#gcallGrid').querySelector('[data-id="${b.user.id}"] .tile-name')?.textContent`)} »)`);
  // 🔄 en groupe aussi : l'image envoyée à une personne mal connectée est allégée
  const gEnc = await bl.ev(`(async () => { const p = gc.peers.get('${b.user.id}'); p.vq = { v: 'poor' }; await updateGroupQuality();
    return p.pc.getSenders().find((s) => s.track?.kind === 'video').getParameters().encodings[0].maxBitrate; })()`);
  await assert(gEnc === 150000, `groupe : image allégée pour omar quand sa connexion est faible (${gEnc / 1000} kbit/s)`);
  await bl.ev(`gc.peers.get('${b.user.id}').vq = { v: 'good' }; 0`);
  await assert(await bo.ev(shown('#gcHand')) && await bo.ev(`$('#gcHand').textContent === '✋' && $('#gcHand').title === 'Lever la main'`), 'bouton ✋ « Lever la main »');

  // omar lève la main
  await bo.ev(`$('#gcHand').click(); 0`);
  await assert(await waitFor(bo, `$('#gcHand').classList.contains('hand-on') && $('#gcHand').title === 'Baisser la main'`), 'omar lève la main : son bouton s\'allume (« Baisser la main »)');
  await assert(await waitFor(bl, `${badge(b.user.id)} === '✋'`), 'chez lena : ✋ sur la vignette d\'omar');
  await assert(await bl.ev(`$('#gcallGrid').querySelector('[data-id="${b.user.id}"]').classList.contains('hand-up')`), 'vignette entourée');
  await assert(await bl.ev(`$('#toast').textContent.includes('✋ omar lève la main')`), 'lena est prévenue : « ✋ omar lève la main »');
  await assert(await bo.ev(`${badge(b.user.id)} === '✋'`), 'omar voit aussi sa main levée');
  await shot(bl, 'hand-lena-voit.png');

  // sami arrive après (par sa connexion) : il voit la main déjà levée, et lève la sienne en 2e
  const ss = await sock(c.token);
  const j = await call(ss, 'gcall:join', { groupId: gid, audio: false });
  await assert(!j.error, 'sami rejoint l\'appel');
  await bl.ev(`addTile('${c.user.id}', null); 0`); // (sa vignette « Connexion… », comme quand son téléphone appelle)
  await call(ss, 'gcall:hand', { groupId: gid, up: true });
  await assert(await waitFor(bl, `JSON.stringify(gc.hands) === JSON.stringify(['${b.user.id}', '${c.user.id}'])`), 'sami lève la main en 2e : ordre gardé (omar, puis sami)');
  await assert(await waitFor(bl, `${badge(b.user.id)} === '✋ 1'`), 'deux mains : « ✋ 1 » pour omar…');
  await assert(await waitFor(bl, `${badge(c.user.id)} === '✋ 2'`, 15000), '… et « ✋ 2 » pour sami');
  await shot(bl, 'hand-deux-mains.png');

  // omar baisse la main : sami passe 1er
  await bo.ev(`$('#gcHand').click(); 0`);
  await assert(await waitFor(bl, `${badge(b.user.id)} === '' && !$('#gcallGrid').querySelector('[data-id="${b.user.id}"]').classList.contains('hand-up')`), 'omar baisse la main : son ✋ disparaît');
  await assert(await waitFor(bl, `${badge(c.user.id)} === '✋'`), 'sami reste avec ✋');
  await assert(await bo.ev(`!$('#gcHand').classList.contains('hand-on')`), 'bouton d\'omar éteint');

  // sami quitte l'appel : sa main se baisse
  await call(ss, 'gcall:leave', { groupId: gid });
  await assert(await waitFor(bl, `gc.hands.length === 0`), 'sami quitte : plus aucune main levée');
  // On ne peut pas lever la main dans un appel où on n'est pas
  const r = await call(ss, 'gcall:hand', { groupId: gid, up: true });
  await assert(/pas dans cet appel/.test(r.error || ''), "hors de l'appel : impossible");
  ss.close();

  // ==================== 👑 Un admin baisse la main / coupe le micro ====================
  const tileSel = (id) => `$('#gcallGrid').querySelector('[data-id="${id}"]')`;
  await assert(await bl.ev(`!!${tileSel(b.user.id)}.querySelector('.tile-admin')`), 'lena (admin) : bouton ⋯ sur la vignette d\'omar');
  await assert(await bo.ev(`!${tileSel(a.user.id)}.querySelector('.tile-admin')`), 'omar (pas admin) : pas de bouton ⋯');
  await bo.ev(`$('#gcHand').click(); 0`);
  await waitFor(bl, `${badge(b.user.id)} === '✋'`);
  await bl.ev(`${tileSel(b.user.id)}.querySelector('.tile-admin').click(); 0`);
  await assert(await waitFor(bl, `$('#modal h2').textContent === '👑 omar' && !!$('#modal #admLowerHand') && !!$('#modal #admMute')`), '⋯ : « ✋ Baisser sa main » et « 🔇 Couper son micro »');
  await shot(bl, 'hand-admin.png');
  await bl.ev(`$('#modal #admLowerHand').click(); 0`);
  await assert(await waitFor(bo, `!$('#gcHand').classList.contains('hand-on')`) && await waitFor(bl, `${badge(b.user.id)} === ''`), 'lena baisse la main d\'omar');
  await assert(await waitFor(bo, `$('#toast').textContent.includes('✋ lena (admin) a baissé ta main')`), 'omar est prévenu : « ✋ lena (admin) a baissé ta main »');
  await bl.ev(`${tileSel(b.user.id)}.querySelector('.tile-admin').click(); 0`);
  await waitFor(bl, `!!$('#modal #admMute')`);
  await assert(await bl.ev(`!$('#modal #admLowerHand')`), 'main déjà baissée : plus ce choix');
  await bl.ev(`$('#modal #admMute').click(); 0`);
  await assert(await waitFor(bo, `gc.stream.getAudioTracks()[0].enabled === false && $('#gcMic').classList.contains('off')`), 'lena coupe le micro d\'omar : son micro est vraiment coupé');
  await assert(await waitFor(bo, `$('#toast').textContent.includes('🔇 lena (admin) a coupé ton micro')`), 'omar est prévenu (et peut le rallumer)');
  await assert(await waitFor(bl, `!!${tileSel(b.user.id)}.querySelector('.tile-mic')`), 'tout le monde voit 🔇 sur la vignette d\'omar');
  await shot(bl, 'hand-micro-coupe.png');
  await bo.ev(`$('#gcMic').click(); 0`);
  await assert(await waitFor(bo, `gc.stream.getAudioTracks()[0].enabled === true`) && await waitFor(bl, `!${tileSel(b.user.id)}.querySelector('.tile-mic')`), 'omar rallume son micro : le 🔇 disparaît');
  // Un membre qui n'est pas admin ne peut pas
  const s2 = await sock(c.token);
  await call(s2, 'gcall:join', { groupId: gid, audio: false });
  const nm = await call(s2, 'gcall:muteUser', { groupId: gid, userId: b.user.id });
  await assert(/administrateurs/.test(nm.error || ''), `sami (pas admin) : « ${nm.error} »`);
  const nh = await call(s2, 'gcall:lowerHand', { groupId: gid, userId: b.user.id });
  await assert(/administrateurs/.test(nh.error || ''), 'ni baisser la main des autres');
  await call(s2, 'gcall:leave', { groupId: gid });
  s2.close();
  // ==================== 😂 Réactions ====================
  await assert(await bo.ev(shown('#gcReact')) && await bo.ev(`$('#gcReactBar').classList.contains('hidden')`), 'bouton 😊 « Réagir »');
  await bo.ev(`$('#gcReact').click(); 0`);
  await assert(await waitFor(bo, `!$('#gcReactBar').classList.contains('hidden') && [...document.querySelectorAll('#gcReactBar [data-react]')].map((x) => x.textContent).join('') === '👍❤️😂😮👏🎉'`), 'il ouvre 👍 ❤️ 😂 😮 👏 🎉');
  await bo.ev(`document.querySelector('#gcReactBar [data-react="😂"]').click(); 0`);
  await assert(await waitFor(bo, `[...document.querySelectorAll('.react-float')].some((x) => x.textContent === '😂Toi')`, 2000), 'omar touche 😂 : elle s\'envole chez lui (« Toi »)');
  await assert(await waitFor(bl, `[...document.querySelectorAll('.react-float[data-from="${b.user.id}"]')].some((x) => x.textContent === '😂omar')`, 3000), 'et chez lena, depuis la vignette d\'omar (« omar »)');
  await shot(bl, 'hand-reaction.png');
  await assert(await waitFor(bl, `!document.querySelector('.react-float')`, 5000), 'elle disparaît toute seule après quelques secondes');
  await bo.ev(`$('#gcReact').click(); 0`);
  await assert(await bo.ev(`$('#gcReactBar').classList.contains('hidden')`), '😊 encore : la barre se referme');
  const s3 = await sock(c.token);
  const rx = await call(s3, 'gcall:react', { groupId: gid, emoji: '😂' });
  await assert(/pas dans cet appel/.test(rx.error || ''), 'hors de l\'appel : pas de réaction');
  await call(s3, 'gcall:join', { groupId: gid, audio: false });
  const bad = await call(s3, 'gcall:react', { groupId: gid, emoji: '<b>' });
  await assert(/inconnue/.test(bad.error || ''), 'réaction inventée : refusée');
  await call(s3, 'gcall:leave', { groupId: gid });
  s3.close();

  // ==================== 🔇 Tout le monde en sourdine ====================
  await assert(await bl.ev(shown('#gcAdminBtn')) && !(await bo.ev(shown('#gcAdminBtn'))), 'bouton 👑 en haut de l\'appel : pour lena (admin) seulement');
  await bl.ev(`$('#gcAdminBtn').click(); 0`);
  await assert(await waitFor(bl, `$('#modal #admMuteAll')?.textContent === '🔇 Tout le monde en sourdine'`), '👑 : « 🔇 Tout le monde en sourdine »');
  await shot(bl, 'hand-admin-menu.png');
  await bl.ev(`$('#modal #admMuteAll').click(); 0`);
  await assert(await waitFor(bo, `gc.stream.getAudioTracks()[0].enabled === false && $('#toast').textContent.includes('lena (admin) a mis tout le monde en sourdine')`), 'omar : micro coupé, « lena (admin) a mis tout le monde en sourdine »');
  await assert(await bl.ev(`gc.stream.getAudioTracks()[0].enabled === true`), 'le micro de lena reste allumé');
  await assert(await waitFor(bl, `$('#toast').textContent.includes('🔇 1 personne en sourdine')`), 'lena : « 🔇 1 personne en sourdine »');
  await bo.ev(`$('#gcMic').click(); 0`);
  await assert(await waitFor(bo, `gc.stream.getAudioTracks()[0].enabled === true`), 'omar peut rallumer son micro pour parler');
  const nm2 = await call(await sock(b.token), 'gcall:muteAll', { groupId: gid });
  await assert(!!nm2.error, 'omar (pas admin) ne peut pas mettre tout le monde en sourdine');

  // ==================== 🚪 Retirer quelqu'un de l'appel ====================
  const until = async (fn, ms = 8000) => { for (let t = 0; t < ms; t += 100) { if (fn()) return true; await sleep(100); } return false; };
  const s4 = await sock(c.token);
  let kicked = null;
  s4.on('gcall:admin', (x) => { kicked = x; });
  await call(s4, 'gcall:join', { groupId: gid, audio: false });
  await bl.ev(`addTile('${c.user.id}', null); 0`);
  await bl.ev(`window.confirm = () => true; ${tileSel(c.user.id)}.querySelector('.tile-admin').click(); 0`);
  await assert(await waitFor(bl, `$('#modal #admKick')?.textContent === "🚪 Retirer de l'appel"`), "⋯ sur la vignette de sami : « 🚪 Retirer de l'appel »");
  await bl.ev(`$('#modal #admKick').click(); 0`);
  await assert(await until(() => kicked?.action === 'kick'), 'sami est retiré (et prévenu)');
  await assert(await waitFor(bl, `!${tileSel(c.user.id)}`), 'sa vignette disparaît chez lena');
  const back = await call(s4, 'gcall:join', { groupId: gid, audio: false });
  await assert(/retiré de cet appel/.test(back.error || ''), `il ne peut pas revenir dans cet appel : « ${back.error} »`);
  await assert(await bl.ev(`!!group('${gid}').members.find((m) => m.id === '${c.user.id}')`), 'mais il reste dans le groupe');
  await assert(await waitFor(bl, `state.messages.some((m) => m.system && m.text === "🚪 lena a retiré sami de l'appel")`), 'message dans le groupe : « 🚪 lena a retiré sami de l\'appel »');
  s4.close();
  // omar (dans un vrai navigateur) retiré à son tour : son appel se ferme
  await bl.ev(`${tileSel(b.user.id)}.querySelector('.tile-admin').click(); 0`);
  await waitFor(bl, `!!$('#modal #admKick')`);
  await bl.ev(`$('#modal #admKick').click(); 0`);
  await assert(await waitFor(bo, `!gc.groupId && $('#groupCall').classList.contains('hidden') && $('#toast').textContent.includes("lena (admin) t'a retiré de l'appel")`), "chez omar : l'appel se ferme, « 🚪 lena (admin) t'a retiré de l'appel »");
  await bo.ev(`joinGroupCall('${gid}'); 0`);
  await assert(await waitFor(bo, `$('#toast').textContent.includes("t'a retiré de cet appel") && !gc.groupId`), 'il essaie de revenir : refusé, avec l\'explication');
  await bl.ev(`$('#gcLeave').click(); 0`);
  await sleep(500);
  // L'appel est fini : le suivant est ouvert à tout le monde
  await bo.ev(`joinGroupCall('${gid}'); 0`);
  await assert(await waitFor(bo, `gc.groupId === '${gid}'`, 15000), 'nouvel appel : omar peut y entrer');
  await bl.ev(`joinGroupCall('${gid}'); 0`);
  await assert(await waitFor(bl, `[...gc.peers.values()].some((p) => p.pc.connectionState === 'connected')`, 20000), 'lena le rejoint');
  // omar lève la main puis quitte : tout se remet à zéro chez lui
  await bo.ev(`$('#gcHand').click(); 0`);
  await waitFor(bl, `${badge(b.user.id)} === '✋'`);
  await bo.ev(`$('#gcLeave').click(); 0`);
  await assert(await waitFor(bl, `gc.hands.length === 0`), 'omar quitte : sa main se baisse');
  await assert(await bo.ev(`!$('#gcHand').classList.contains('hand-on') && (gc.hands || []).length === 0`), 'chez omar, le bouton est remis à zéro');
  await bl.ev(`$('#gcLeave').click(); 0`);

  console.log('\nTOUT PASSE (lever la main pendant un appel de groupe)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
