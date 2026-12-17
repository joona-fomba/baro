// Photo de profil en grand : appui sur la photo dans la liste, l'en-tête, la fiche, l'onglet Amis (Edge headless)
// usage : node tests\e2e-avatar-view.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-avview-'));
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

// Viewer ouvert sur la bonne photo, et au premier plan (pas caché derrière une fenêtre)
const viewerOn = (name, src) => `(() => { const v = $('#photoViewer'); if (!v) return false; const img = v.querySelector('.pv-body img'); const r = img.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return v.querySelector('.pv-name').textContent === ${JSON.stringify(name)} && img.src.endsWith(${JSON.stringify(src)}) && img.complete && img.naturalWidth > 0 && top === img; })()`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-avview-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token);
  for (const [s2, u2] of [[sb, b], [sc, c]]) {
    await call(sa, 'friend:request', { userId: u2.user.id });
    await call(s2, 'friend:request', { userId: a.user.id });
  }

  const bl = await openBrowser();
  await bl.send('Page.navigate', { url: URL }); await sleep(800);
  // Photos de profil (dessinées dans le navigateur) : lena en bleu, omar en orange ; sami n'en a pas
  const pic = (color) => bl.ev(`(() => { const c = document.createElement('canvas'); c.width = c.height = 300; const x = c.getContext('2d'); x.fillStyle = '${color}'; x.fillRect(0, 0, 300, 300); x.fillStyle = '#fff'; x.beginPath(); x.arc(150, 120, 60, 0, 7); x.fill(); x.fillRect(60, 200, 180, 100); return c.toDataURL('image/jpeg', 0.9); })()`);
  const ra = await call(sa, 'profile:avatar', { image: await pic('#1565c0') });
  const rb = await call(sb, 'profile:avatar', { image: await pic('#ef6c00') });
  await assert(ra.me?.avatar && rb.me?.avatar, 'lena et omar ont une photo de profil');
  const avA = ra.me.avatar, avB = rb.me.avatar;

  await bl.ev(`localStorage.setItem('token', ${JSON.stringify(a.token)})`);
  await bl.send('Page.navigate', { url: URL });
  await waitFor(bl, `typeof state !== 'undefined' && !!state.me && !$('#app').classList.contains('hidden') && state.friends.length === 2`, 15000);

  // ---- Liste des discussions : appui sur la photo d'omar ----
  const rowAv = (id) => `[...document.querySelectorAll('#tab-chats .row')].find((r) => r.querySelector('.name')?.textContent === '${id}')?.querySelector('.avatar')`;
  await assert(await waitFor(bl, `!!${rowAv('omar')}`), 'omar dans la liste des discussions');
  await assert(await bl.ev(`${rowAv('omar')}.classList.contains('zoomable') && !${rowAv('sami')}.classList.contains('zoomable')`), 'photo d\'omar cliquable ; sami (sans photo) : non');
  await bl.ev(`${rowAv('omar')}.click(); 0`);
  await assert(await waitFor(bl, viewerOn('omar', avB)), 'appui sur la photo : elle s\'affiche en grand, avec le nom');
  await assert(await bl.ev(`!state.active`), 'la discussion ne s\'ouvre pas en même temps');
  await shot(bl, 'photo-profil-grand.png');
  await bl.ev(`$('#photoViewer .icon-btn').click(); 0`);
  await assert(await bl.ev(`!$('#photoViewer')`), '✕ ferme');
  // Appui à côté de la photo / touche Échap
  await bl.ev(`${rowAv('omar')}.click(); 0`);
  await waitFor(bl, `!!$('#photoViewer')`);
  await bl.ev(`$('#photoViewer .pv-body').click(); 0`);
  await assert(await bl.ev(`!$('#photoViewer')`), 'appui à côté de la photo : ferme');
  await bl.ev(`${rowAv('omar')}.click(); 0`);
  await waitFor(bl, `!!$('#photoViewer')`);
  await bl.ev(`$('#photoViewer .pv-body img').click(); 0`);
  await assert(await bl.ev(`!!$('#photoViewer')`), 'appui sur la photo elle-même : reste ouverte');
  await bl.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 0`);
  await assert(await bl.ev(`!$('#photoViewer')`), 'touche Échap : ferme');

  // Le reste de la ligne ouvre toujours la discussion ; sami (sans photo) aussi
  await bl.ev(`[...document.querySelectorAll('#tab-chats .row')].find((r) => r.querySelector('.name')?.textContent === 'sami').click(); 0`);
  await assert(await waitFor(bl, `state.active?.username === 'sami' && !$('#photoViewer')`), 'appui sur sami (sans photo) : la discussion s\'ouvre normalement');

  // ---- En-tête de la discussion avec omar ----
  await bl.ev(`openChat(friend('${b.user.id}').key); 0`);
  await waitFor(bl, `state.active?.username === 'omar'`);
  await bl.ev(`$('#chatPeer .avatar').click(); 0`);
  await assert(await waitFor(bl, viewerOn('omar', avB)), 'en-tête de la discussion : photo en grand');
  await assert(await bl.ev(`$('#modal').classList.contains('hidden')`), 'sans ouvrir le menu d\'options');
  await bl.ev(`closePhotoViewer(); $('#chatPeer .name').click(); 0`);
  await assert(await waitFor(bl, `!$('#modal').classList.contains('hidden')`), 'appui sur le nom : le menu d\'options s\'ouvre toujours');

  // ---- Dans la fiche (au-dessus de la fenêtre) ----
  await bl.ev(`$('#modalCard .sheet-head .avatar').click(); 0`);
  await assert(await waitFor(bl, viewerOn('omar', avB)), 'fiche d\'omar : photo en grand, au-dessus de la fenêtre');
  await bl.ev(`closePhotoViewer(); closeModal(); closeChat(); 0`);

  // ---- Onglet Amis ----
  await bl.ev(`document.querySelector('.tabs button[data-tab="friends"]').click(); 0`);
  await bl.ev(`[...document.querySelectorAll('#friendLists .row')].find((r) => r.querySelector('.name')?.textContent === 'omar').querySelector('.avatar').click(); 0`);
  await assert(await waitFor(bl, viewerOn('omar', avB)), 'onglet Amis : photo en grand');
  await bl.ev(`closePhotoViewer(); 0`);

  // ---- Ma propre photo : en grand + « Changer ma photo » ----
  await bl.ev(`$('#meBox .avatar').click(); 0`);
  await assert(await waitFor(bl, viewerOn('lena (moi)', avA)), 'ma photo en grand');
  await assert(await bl.ev(`$('#photoViewer .pv-actions button')?.textContent === '📷 Changer ma photo'`), 'bouton « 📷 Changer ma photo »');
  await shot(bl, 'photo-profil-moi.png');
  await bl.ev(`closePhotoViewer(); 0`);

  // Omar change de photo : la nouvelle s'affiche
  const rb2 = await call(sb, 'profile:avatar', { image: await pic('#2e7d32') });
  await assert(await waitFor(bl, `friend('${b.user.id}').avatar === ${JSON.stringify(rb2.me.avatar)}`), 'omar change de photo');
  await bl.ev(`document.querySelector('.tabs button[data-tab="chats"]').click(); ${rowAv('omar')}.click(); 0`);
  await assert(await waitFor(bl, viewerOn('omar', rb2.me.avatar)), 'c\'est la nouvelle photo qui s\'affiche en grand');

  for (const s of [sa, sb, sc]) s.close();
  console.log('\nTOUT PASSE (photo de profil en grand)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); await cleanup(); process.exit(1); });
