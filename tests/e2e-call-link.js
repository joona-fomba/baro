// 🔗 Lien d'appel d'un groupe, réservé à ses membres : ouvert, il fait rejoindre l'appel en cours en une touche — Edge headless
// usage : node tests\e2e-call-link.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-clink-'));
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
const login = async (br, token, url = URL) => {
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url });
  await waitFor(br, ready, 15000);
};
const callText = `$('#callInfo').textContent`;
const overlayOpen = `!$('#callOverlay').classList.contains('hidden')`;
const overlayClosed = `$('#callOverlay').classList.contains('hidden')`;
const incoming = (what) => `${overlayOpen} && !$('#acceptCall').classList.contains('hidden') && ${callText}.includes('${what}')`;
const shown = (sel) => `(() => { const e = document.querySelector('${sel}'); return !!e && !e.classList.contains('hidden') && getComputedStyle(e).display !== 'none'; })()`;
const settings = (id) => `(() => { $('#settingsBtn').click(); document.querySelector('#modal #${id}').click(); return 0; })()`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-clink-data-'));
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000' };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);

  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });
  const g = await call(sa, 'group:create', { name: 'Famille', memberIds: [b.user.id] });
  const gid = g.group?.id || g.id;
  sa.close();

  // ---- Qui peut obtenir le lien ----
  await assert(!!(await call(sc, 'gcall:link', { groupId: gid })).error, 'sami (pas membre) ne peut pas obtenir le lien du groupe');
  const ob = await call(sb, 'gcall:link', { groupId: gid });
  await assert(ob.ok && /^[A-Za-z0-9_-]{16}$/.test(ob.code) && ob.admin === false, 'omar (membre) obtient le lien');
  await assert(!!(await call(sb, 'gcall:link', { groupId: gid, reset: true })).error, 'mais seul un administrateur peut le changer');
  await assert(!!(await call(sc, 'gcall:linkInfo', { code: 'AAAAAAAAAAAAAAAA' })).error, 'un lien inventé ne marche pas');
  sb.close();
  const link = `/?gc=${ob.code}`;

  const bl = await openBrowser();
  await login(bl, a.token);
  await bl.ev(`openChat('g:${gid}'); openGroupInfo('${gid}'); 0`);
  await waitFor(bl, `!!$('#callLinkRow')`);
  await bl.ev(`$('#callLinkRow').click(); 0`);
  await assert(await waitFor(bl, `$('#callLinkField')?.value.includes('${link}')`), 'infos du groupe → « 🔗 Lien d\'appel à partager » : le même lien pour tout le groupe');
  await assert(await bl.ev(`!!$('#callLinkReset') && $('#modal').textContent.includes('Seuls les membres du groupe peuvent entrer')`), 'réservé aux membres (c\'est écrit), et lena (administratrice) peut le changer');
  await shot(bl, 'clink-lien.png');
  await bl.ev(`closeModal(); 0`);

  // ---- sami (pas membre) ouvre le lien : refusé ----
  const bs = await openBrowser();
  await login(bs, c.token, URL + link);
  await assert(await waitFor(bs, `$('#callLinkError')?.textContent === "🔒 Ce lien d'appel est réservé aux membres du groupe"`, 15000), 'sami (pas membre) ouvre le lien : « 🔒 Ce lien d\'appel est réservé aux membres du groupe »');
  await assert(await bs.ev(`!$('#modal').textContent.includes('Famille')`), 'il n\'apprend même pas le nom du groupe');
  await shot(bs, 'clink-refuse.png');
  await bs.close(); browsers = browsers.filter((x) => x !== bs);

  // ---- omar (membre) ouvre le lien sans appel en cours ----
  const bo = await openBrowser();
  await login(bo, b.token, URL + link);
  await assert(await waitFor(bo, `$('#callLinkNone')?.textContent.includes('Aucun appel en cours dans « Famille »')`, 15000), 'omar ouvre le lien sans appel en cours : « Aucun appel en cours dans « Famille » »');
  await bo.ev(`closeModal(); 0`);

  // ---- lena lance un appel audio de groupe ----
  await bl.ev(`$('#audioCallBtn').click(); 0`);
  await assert(await waitFor(bl, `gc.groupId === '${gid}'`, 15000), 'lena lance un appel audio dans « Famille »');
  await bo.ev(`hideRing(); 0`); // (omar ne touche pas la sonnerie : il passera par le lien)
  await assert(await waitFor(bl, `!$('#gcLink').classList.contains('hidden')`), 'bouton 🔗 pendant l\'appel');
  await bl.ev(`$('#gcLink').click(); 0`);
  await assert(await waitFor(bl, `$('#callLinkField')?.value.includes('${link}')`), 'il donne le même lien');
  await bl.ev(`closeModal(); 0`);
  await assert(/introuvable/.test((await call(sc, 'gcall:join', { groupId: gid, audio: true })).error || ''), 'sami ne peut pas entrer dans l\'appel (pas membre)');
  await assert(!!(await call(sc, 'gcall:linkInfo', { code: ob.code })).error, 'et le lien ne lui dit rien de l\'appel en cours');

  // ---- omar ouvre le lien : il rejoint en une touche ----
  await bo.send('Page.navigate', { url: URL + link });
  await waitFor(bo, ready, 15000);
  await assert(await waitFor(bo, `$('#callLinkInfo')?.textContent === '📞 Appel audio en cours · 1 participant'`, 15000), 'omar ouvre le lien : « 📞 Appel audio en cours · 1 participant »');
  await shot(bo, 'clink-rejoindre.png');
  await bo.ev(`$('#callLinkJoin').click(); 0`);
  await assert(await waitFor(bo, `gc.groupId === '${gid}' && $('#groupCall').classList.contains('audio')`, 15000), '« Rejoindre l\'appel » : omar est dans l\'appel audio');
  await assert(await waitFor(bl, `[...gc.peers.values()].some((p) => p.pc.connectionState === 'connected')`, 20000)
    && await waitFor(bo, `[...gc.peers.values()].some((p) => p.pc.connectionState === 'connected')`, 20000), 'lena et omar sont connectés');
  await assert(await waitFor(bo, `$('#gcallGrid').querySelector('[data-id="${a.user.id}"] video').srcObject?.getAudioTracks().length === 1`), 'omar entend lena');
  await assert(await bo.ev(`$('#gcallGrid').querySelector('[data-id="${a.user.id}"] .tile-name').textContent === 'lena'`), 'avec son nom');

  // ---- Lien changé : l'ancien ne marche plus ----
  const fresh = await bl.ev(`emit('gcall:link', { groupId: '${gid}', reset: true }).then((r) => r.code)`);
  await assert(fresh !== ob.code, 'lena change le lien');
  await assert(/ne marche plus/.test(await bo.ev(`emit('gcall:linkInfo', { code: '${ob.code}' }).then(() => '', (e) => e.message)`)), 'l\'ancien lien : « Ce lien d\'appel ne marche plus »');
  await bo.ev(`$('#gcLeave').click(); 0`);
  await bl.ev(`$('#gcLeave').click(); 0`);
  sc.close();

  console.log('\nTOUT PASSE (lien d\'appel de groupe, membres seulement)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });