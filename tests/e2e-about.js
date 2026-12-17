// Petite phrase sous le nom (« Disponible », « Au travail »…) : écrire, effacer, affichage chez les amis (Edge headless)
// usage : node tests\e2e-about.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-about-'));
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
const login = async (token) => {
  const br = await openBrowser();
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, `typeof state !== 'undefined' && !!state.me && !$('#app').classList.contains('hidden')`, 15000);
  return br;
};
const lenaFor = async (s, id) => (await call(s, 'init')).friends.find((f) => f.id === id);

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-about-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar');
  const sa = await sock(a.token), sb = await sock(b.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });

  const bl = await login(a.token);
  const bo = await login(b.token);
  await assert(await bl.ev(`$('#meAbout').textContent === '+ Ajouter une petite phrase' && $('#meAbout').classList.contains('empty')`), 'sous mon nom : « + Ajouter une petite phrase »');

  // ---- Lena écrit sa phrase (menu ⋮ → « 📝 Ma petite phrase ») ----
  await bl.ev(`$('#aboutBtn').click(); 0`);
  await assert(await waitFor(bl, `!!$('#aboutInput') && $('#modalCard h2').textContent === 'Ma petite phrase'`), 'la fenêtre « Ma petite phrase » s\'ouvre');
  await assert((await bl.ev(`document.querySelectorAll('.about-ideas .chip').length`)) >= 6, 'idées proposées (Disponible, Au travail…)');
  await bl.ev(`[...document.querySelectorAll('.about-ideas .chip')].find((c) => c.textContent === 'Au travail 💼').click(); 0`);
  await assert(await bl.ev(`$('#aboutInput').value === 'Au travail 💼' && $('.about-count').textContent === '12 / 100'`), 'appui sur une idée : remplit le champ (12 / 100)');
  await shot(bl, 'phrase-editeur.png');
  await bl.ev(`$('#aboutSave').click(); 0`);
  await assert(await waitFor(bl, `$('#toast').textContent === 'Petite phrase enregistrée' && $('#modal').classList.contains('hidden')`), '« Petite phrase enregistrée »');
  await assert(await bl.ev(`$('#meAbout').textContent === 'Au travail 💼' && !$('#meAbout').classList.contains('empty')`), 'affichée sous mon nom');
  await assert(await bl.ev(`state.me.moderator === true`), 'le statut de modérateur est gardé');

  // ---- Chez omar, en direct ----
  await assert(await waitFor(bo, `friend('${a.user.id}')?.about === 'Au travail 💼'`), 'omar reçoit la phrase en direct');
  await bo.ev(`document.querySelector('.tabs button[data-tab="friends"]').click(); 0`);
  await assert(await waitFor(bo, `[...document.querySelectorAll('#friendLists .row')].some((r) => r.querySelector('.name')?.textContent === 'lena' && r.querySelector('.friend-about')?.textContent === 'Au travail 💼')`), 'onglet Amis : sous le nom de lena');
  await bo.ev(`openUserSheet(friend('${a.user.id}')); 0`);
  await assert(await waitFor(bo, `$('#modalCard .sheet-about')?.textContent === 'Au travail 💼'`), 'dans la fiche de lena');
  await shot(bo, 'phrase-fiche.png');
  await bo.ev(`closeModal(); 0`);

  // Sous la photo en grand (lena met une photo)
  const png = await bl.ev(`(() => { const c = document.createElement('canvas'); c.width = c.height = 200; const x = c.getContext('2d'); x.fillStyle = '#6a1b9a'; x.fillRect(0, 0, 200, 200); return c.toDataURL('image/jpeg'); })()`);
  await call(sa, 'profile:avatar', { image: png });
  await assert(await waitFor(bo, `!!friend('${a.user.id}')?.avatar`), 'lena a une photo');
  await bo.ev(`document.querySelector('.tabs button[data-tab="chats"]').click(); 0`);
  await bo.ev(`[...document.querySelectorAll('#tab-chats .row')].find((r) => r.querySelector('.name')?.textContent === 'lena').querySelector('.avatar').click(); 0`);
  await assert(await waitFor(bo, `$('#photoViewer .pv-about')?.textContent === 'Au travail 💼'`), 'sous la photo en grand');
  await bo.ev(`closePhotoViewer(); 0`);

  // ---- Le serveur nettoie la phrase ----
  let r = await call(sa, 'profile:about', { about: '  Ligne 1\n\tLigne 2\u202E  ' });
  await assert(r.about === 'Ligne 1 Ligne 2', 'retours à la ligne / caractères invisibles retirés (' + JSON.stringify(r.about) + ')');
  r = await call(sa, 'profile:about', { about: 'x'.repeat(300) });
  await assert(r.about.length === 100, '100 caractères maximum');
  r = await call(sa, 'profile:about', { about: '😀'.repeat(120) });
  await assert([...r.about].length === 100, 'les emojis comptent pour un caractère');
  r = await call(sa, 'profile:about', { about: { piege: 1 } });
  await assert(r.ok && r.about === '', 'valeur qui n\'est pas du texte : ignorée');

  // ---- Effacer depuis la fenêtre ----
  await call(sa, 'profile:about', { about: 'Disponible' });
  await waitFor(bl, `state.me.about === 'Disponible' || (refresh(), false)`, 4000);
  await bl.ev(`refresh(); 0`);
  await waitFor(bl, `$('#meAbout').textContent === 'Disponible'`);
  await bl.ev(`$('#meAbout').click(); 0`);
  await assert(await waitFor(bl, `$('#aboutInput')?.value === 'Disponible'`), 'appui sur ma phrase : la fenêtre s\'ouvre, phrase pré-remplie');
  await bl.ev(`[...document.querySelectorAll('#modalCard .modal-foot button')].find((x) => x.textContent === 'Effacer').click(); 0`);
  await assert(await waitFor(bl, `$('#toast').textContent === 'Petite phrase effacée' && $('#meAbout').textContent === '+ Ajouter une petite phrase'`), '« Effacer » : phrase retirée');
  await assert(await waitFor(bo, `friend('${a.user.id}') && !friend('${a.user.id}').about`), 'chez omar aussi');
  await assert(!(await lenaFor(sb, a.user.id)).about, 'le serveur n\'envoie plus de phrase');

  for (const s of [sa, sb]) s.close();
  console.log('\nTOUT PASSE (petite phrase)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); await cleanup(); process.exit(1); });
