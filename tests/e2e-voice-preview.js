// 🎧 Pause et réécoute d'un vocal avant de l'envoyer (Edge headless, micro simulé)
// usage : node tests\e2e-voice-preview.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-vpreview-'));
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
const login = async (token) => {
  const br = await openBrowser();
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`, 15000);
  return br;
};
const head = `$('#chatPeer .sub').textContent`;
const visible = (sel) => `(() => { const e = $('${sel}'); return !!e && e.offsetParent !== null; })()`;
const voicesFrom = (uid) => `state.messages.filter((m) => m.from === '${uid}' && plain(m).voice)`;
// Durée réelle du son reçu (décodé), en secondes
const realDuration = (uid) => `(async () => { const v = plain(${voicesFrom(uid)}.at(-1)).voice; const buf = await (await fetch(v.url)).arrayBuffer(); const ctx = new AudioContext(); const d = (await ctx.decodeAudioData(buf)).duration; ctx.close(); return { d, meta: v.d }; })()`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-vpreview-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar');
  const sa = await sock(a.token), sb = await sock(b.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });

  const bl = await login(a.token);
  const bo = await login(b.token);
  await bl.ev(`openChat(friend('${b.user.id}').key); 0`);
  await bo.ev(`openChat(friend('${a.user.id}').key); 0`);
  await waitFor(bo, `${head} === 'en ligne'`);

  // ---- Enregistrer 2 s, puis ⏸ ----
  await bl.ev(`$('#composer').requestSubmit(); 0`);
  await assert(await waitFor(bl, `$('#composer').classList.contains('recording')`), 'lena enregistre');
  await assert(await bl.ev(visible('#recPause')) && await bl.ev(`$('#recPause').textContent`) === '⏸', 'bouton ⏸ visible pendant l\'enregistrement');
  await assert(!(await bl.ev(visible('#recPlay'))), 'pas de ▶ tant qu\'on enregistre');
  await assert(await waitFor(bo, `${head} === '🎤 enregistre un vocal…'`), 'omar voit « 🎤 enregistre un vocal… »');
  await sleep(2200);
  await bl.ev(`$('#recPause').click(); 0`);
  await assert(await waitFor(bl, `$('#composer').classList.contains('rec-paused') && !!rec.preview`, 4000), '⏸ : enregistrement en pause, réécoute prête');
  await assert(await bl.ev(`rec.recorder.state`) === 'paused', 'le micro est bien en pause');
  await assert(await bl.ev(visible('#recPlay')) && await bl.ev(visible('#recProgress')) && !(await bl.ev(visible('.rec-dot'))), 'en pause : ▶ et barre de lecture, plus de point rouge');
  await assert(await bl.ev(`$('#recPause').textContent`) === '🎤' && await bl.ev(`$('#recPause').title`) === "Reprendre l'enregistrement", 'le bouton devient 🎤 « Reprendre l\'enregistrement »');
  await assert(await bl.ev(`(() => { const r = $('.rec-bar'); return r.scrollWidth <= r.clientWidth + 1 && $('#sendBtn').getBoundingClientRect().right <= innerWidth; })()`), 'tout tient sur un écran de 400 px');
  const pausedTime = await bl.ev(`$('#recTime').textContent`);
  await assert(pausedTime === '0:02', `durée affichée : ${pausedTime}`);
  await assert(await waitFor(bo, `${head} === 'en ligne'`, 2000), 'en pause : omar ne voit plus « enregistre un vocal »');
  await sleep(2500);
  await assert(await bl.ev(`$('#recTime').textContent`) === '0:02', 'le compteur ne tourne pas pendant la pause');
  await shot(bl, 'vocal-pause.png');

  // ---- ▶ Réécouter ----
  await bl.ev(`$('#recPlay').click(); 0`);
  await assert(await waitFor(bl, `!rec.preview.paused && rec.preview.currentTime > 0.3`, 4000), '▶ : lena réécoute son vocal');
  await assert(await bl.ev(`$('#recPlay').textContent`) === '⏸', 'le bouton devient ⏸ pendant la réécoute');
  await shot(bl, 'vocal-reecoute.png');
  await assert(await waitFor(bl, `rec.preview.paused && $('#recPlay').textContent === '▶'`, 5000), 'la réécoute va jusqu\'au bout puis revient à ▶');
  await assert(await bl.ev(`$('#recTime').textContent`) === '0:02', 'la durée affichée revient à 0:02');
  await assert(await bl.ev(`!!rec && rec.recorder.state === 'paused'`), 'rien n\'est envoyé pendant la réécoute');
  await assert((await bo.ev(`${voicesFrom(a.user.id)}.length`)) === 0, 'omar n\'a rien reçu');

  // ---- 🎤 Reprendre, 2 s de plus, puis ➤ ----
  await bl.ev(`$('#recPlay').click(); 0`); // la réécoute recommence…
  await waitFor(bl, `!rec.preview.paused`, 3000);
  await bl.ev(`$('#recPause').click(); 0`); // …et s'arrête quand on reprend
  await assert(await waitFor(bl, `!$('#composer').classList.contains('rec-paused') && rec.recorder.state === 'recording'`), '🎤 : l\'enregistrement reprend');
  await assert(await bl.ev(`!rec.preview`), 'la réécoute s\'arrête quand on reprend');
  await assert(await waitFor(bo, `${head} === '🎤 enregistre un vocal…'`), 'omar revoit « 🎤 enregistre un vocal… »');
  await assert(await waitFor(bl, `$('#recTime').textContent === '0:03'`, 3000), 'le compteur repart de 0:02 (pas de 0:00)');
  await sleep(1300);
  await bl.ev(`$('#composer').requestSubmit(); 0`);
  await assert(await waitFor(bo, `${voicesFrom(a.user.id)}.length === 1`, 15000), '➤ : omar reçoit le vocal');
  await assert(await waitFor(bo, `${head} === 'en ligne'`, 3000), 'omar ne voit plus « enregistre un vocal »');
  const d1 = await bo.ev(realDuration(a.user.id));
  await assert(d1.meta >= 3.5 && d1.meta <= 5, `durée annoncée ≈ 4 s, sans le temps de pause (${d1.meta.toFixed(1)} s)`);
  await assert(d1.d >= 3.3 && d1.d <= 5.2, `le son reçu contient bien les 2 morceaux, sans la pause (${d1.d.toFixed(1)} s)`);

  // ---- Envoyer directement depuis la pause (pendant la réécoute) ----
  await bl.ev(`$('#composer').requestSubmit(); 0`);
  await waitFor(bl, `!!rec && rec.recorder.state === 'recording'`);
  await sleep(1500);
  await bl.ev(`$('#recPause').click(); 0`);
  await waitFor(bl, `!!rec?.preview`, 4000);
  await bl.ev(`$('#recPlay').click(); 0`);
  await waitFor(bl, `!rec.preview.paused`, 3000);
  await bl.ev(`window.__pv = rec.preview; $('#composer').requestSubmit(); 0`);
  await assert(await waitFor(bo, `${voicesFrom(a.user.id)}.length === 2`, 15000), 'envoyer pendant la pause : omar reçoit le 2e vocal');
  await assert(await bl.ev(`window.__pv.paused && !$('#composer').classList.contains('recording') && !$('#composer').classList.contains('rec-paused')`), 'la réécoute s\'arrête et la barre de saisie revient');
  const d2 = await bo.ev(realDuration(a.user.id));
  await assert(d2.d >= 1 && d2.d <= 2.6, `2e vocal ≈ 1,5 s (${d2.d.toFixed(1)} s)`);

  // ---- 🗑️ depuis la pause : rien n'est envoyé ----
  await bl.ev(`$('#composer').requestSubmit(); 0`);
  await waitFor(bl, `!!rec && rec.recorder.state === 'recording'`);
  await sleep(1500);
  await bl.ev(`$('#recPause').click(); 0`);
  await waitFor(bl, `!!rec?.preview`, 4000);
  await bl.ev(`$('#recCancel').click(); 0`);
  await assert(await waitFor(bl, `!rec && !$('#composer').classList.contains('recording') && !$('#composer').classList.contains('rec-paused')`), '🗑️ en pause : enregistrement supprimé');
  await sleep(1500);
  await assert((await bo.ev(`${voicesFrom(a.user.id)}.length`)) === 2, 'omar ne reçoit rien de plus');

  // Un nouvel enregistrement repart bien de zéro, sans pause
  await bl.ev(`$('#composer').requestSubmit(); 0`);
  await assert(await waitFor(bl, `!!rec && rec.recorder.state === 'recording' && $('#recPause').textContent === '⏸' && $('#recTime').textContent === '0:00'`), 'nouvel enregistrement : repart de 0:00 avec ⏸');
  await bl.ev(`$('#recCancel').click(); 0`);

  for (const s of [sa, sb]) s.close();
  console.log('\nTOUT PASSE (pause et réécoute avant envoi)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
