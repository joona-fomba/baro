// « Qui voit mes statuts » : tous mes amis sauf ceux que je coche (Edge headless)
// usage : node tests\e2e-status-privacy.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-sprivacy-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0',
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
const shot = async (br, file) => { if (!process.env.SHOTS) return; await br.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 700, deviceScaleFactor: 1, mobile: true }); await sleep(400); const { data } = await br.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.SHOTS, file), Buffer.from(data, 'base64')); };
const waitFor = async (b, expr, ms = 8000) => {
  for (let t = 0; t < ms; t += 200) { if (await b.ev(expr)) return true; await sleep(200); }
  return false;
};

const startServer = async (extra = {}) => {
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000', ...extra };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);
};
const stopServer = async () => { srv.kill('SIGTERM'); await new Promise((r) => (srv.exitCode !== null ? r() : srv.on('exit', r))); srv = null; };
const readDb = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));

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
const seesLena = async (s, a) => !!(await call(s, 'statuses:get')).groups.find((g) => g.user.id === a.user.id);

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-sprivacy-data-'));
  await startServer({});
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami'), d = await reg('zoe');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token), sd = await sock(d.token);
  for (const [s2, u2] of [[sb, b], [sc, c], [sd, d]]) {
    await call(sa, 'friend:request', { userId: u2.user.id });
    await call(s2, 'friend:request', { userId: a.user.id });
  }
  await assert(!(await call(sa, 'status:post', { text: 'Pas pour tout le monde', bg: '#6a1b9a' })).error, 'lena publie un statut');
  const sid = (await call(sa, 'statuses:get')).groups.find((g) => g.user.id === a.user.id).items[0].id;
  await assert(await seesLena(sb, a) && await seesLena(sc, a) && await seesLena(sd, a), 'au départ : omar, sami et zoe voient le statut');

  // ---- Lena ouvre le réglage dans l'onglet Statuts ----
  const bl = await login(a.token);
  const bo = await login(b.token);
  await assert(await waitFor(bo, `state.statusGroups.some((g) => g.user.username === 'lena')`), 'omar voit le statut de lena dans l\'appli');
  await assert(await waitFor(bl, `$('#statusPrivacy')?.textContent === '🔒 Qui voit mes statuts : tous mes amis ›'`), '« Qui voit mes statuts : tous mes amis »');
  await bl.ev(`$('#statusPrivacy').click(); 0`);
  await assert(await waitFor(bl, `!$('#modal').classList.contains('hidden') && $('#modalCard h2').textContent === 'Qui voit mes statuts'`), 'la fenêtre s\'ouvre');
  await assert((await bl.ev(`[...document.querySelectorAll('#modalCard label.row .name')].map((x) => x.textContent).join(',')`)) === 'omar,sami,zoe', 'liste des amis (omar, sami, zoe)');
  await assert(await bl.ev(`$('.privacy-count').textContent === '✅ Tous tes amis voient tes statuts'`), '« Tous tes amis voient tes statuts »');

  // Coche omar et sami
  await bl.ev(`[...document.querySelectorAll('#modalCard label.row')].filter((l) => ['omar', 'sami'].includes(l.querySelector('.name').textContent)).forEach((l) => l.querySelector('input').click()); 0`);
  await assert(await bl.ev(`$('.privacy-count').textContent === '🚫 2 amis ne verront pas tes statuts'`), 'compteur : « 2 amis ne verront pas tes statuts »');
  await shot(bl, 'statut-confidentialite.png');
  await bl.ev(`$('#modalCard .modal-foot .primary').click(); 0`);
  await assert(await waitFor(bl, `$('#toast').textContent === 'Enregistré : 2 amis ne verront pas tes statuts'`), 'toast « Enregistré : 2 amis ne verront pas tes statuts »');
  await assert(await waitFor(bl, `$('#statusPrivacy').textContent === '🔒 Qui voit mes statuts : tous sauf 2 amis ›'`), '« tous sauf 2 amis »');

  // ---- Effet immédiat, même pour le statut déjà publié ----
  await assert(await waitFor(bo, `!state.statusGroups.some((g) => g.user.username === 'lena')`), 'en direct : le statut disparaît chez omar');
  await assert(!(await seesLena(sb, a)) && !(await seesLena(sc, a)), 'omar et sami ne reçoivent plus le statut');
  await assert(await seesLena(sd, a), 'zoe le voit toujours');
  await assert((await call(sb, 'status:view', { id: sid })).error, 'omar ne peut pas le marquer comme vu');
  await assert((await call(sc, 'status:react', { id: sid, emoji: '❤️' })).error, 'sami ne peut pas y réagir');
  await assert(!(await call(sd, 'status:react', { id: sid, emoji: '🔥' })).error, 'zoe peut y réagir');

  // Nouveau statut : aussi caché
  await call(sa, 'status:post', { text: 'Deuxième', bg: '#c62828' });
  await assert(!(await seesLena(sb, a)), 'nouveau statut : toujours caché à omar');

  // Rouvrir : les cases restent cochées
  await bl.ev(`$('#statusPrivacy').click(); 0`);
  await assert(await waitFor(bl, `[...document.querySelectorAll('#modalCard label.row')].filter((l) => l.querySelector('input').checked).map((l) => l.querySelector('.name').textContent).join(',') === 'omar,sami'`), 'en rouvrant : omar et sami cochés');
  // Décocher sami
  await bl.ev(`[...document.querySelectorAll('#modalCard label.row')].find((l) => l.querySelector('.name').textContent === 'sami').querySelector('input').click(); $('#modalCard .modal-foot .primary').click(); 0`);
  await assert(await waitFor(bl, `$('#statusPrivacy').textContent.includes('tous sauf 1 ami ')`), '« tous sauf 1 ami »');
  await assert(await seesLena(sc, a) && !(await seesLena(sb, a)), 'sami revoit les statuts, omar toujours pas');

  // Annuler ne change rien
  await bl.ev(`$('#statusPrivacy').click(); 0`);
  await bl.ev(`document.querySelector('#modalCard label.row input').click(); [...document.querySelectorAll('#modalCard .modal-foot button')].find((b) => b.textContent === 'Annuler').click(); 0`);
  await sleep(500);
  await assert(!(await seesLena(sb, a)) && await bl.ev(`$('#statusPrivacy').textContent.includes('tous sauf 1 ami ')`), 'Annuler : rien ne change');

  // ---- Le serveur refuse les listes invalides, ignore les inconnus ----
  await assert((await call(sa, 'status:privacy', { hidden: 'omar' })).error, 'liste invalide refusée');
  const r = await call(sa, 'status:privacy', { hidden: [b.user.id, 'inconnu', a.user.id, b.user.id] });
  await assert(r.hidden?.length === 1 && r.hidden[0] === b.user.id, 'doublons, inconnus et soi-même ignorés');
  await assert((await call(sb, 'statuses:get')).hidden.length === 0, 'omar ne sait pas qui lena exclut (il reçoit sa propre liste, vide)');

  // ---- Après un redémarrage du serveur, le réglage est gardé ----
  for (let i = 0; i < 25; i++) { await sleep(200); try { if (readDb().users.find((u) => u.id === a.user.id).statusHide?.length === 1) break; } catch {} }
  await assert(readDb().users.find((u) => u.id === a.user.id).statusHide.join() === b.user.id, 'réglage enregistré dans la base');
  for (const s of [sa, sb, sc, sd]) s.close();
  await stopServer();
  await startServer({});
  const sb2 = await sock(b.token), sd2 = await sock(d.token);
  await assert(!(await seesLena(sb2, a)) && await seesLena(sd2, a), 'après redémarrage : omar toujours exclu, zoe voit');

  // Compte supprimé : retiré de la liste
  await call(sb2, 'account:delete', {});
  for (let i = 0; i < 25; i++) { await sleep(200); try { if (!readDb().users.find((u) => u.id === a.user.id).statusHide.length) break; } catch {} }
  await assert(readDb().users.find((u) => u.id === a.user.id).statusHide.length === 0, 'compte supprimé : retiré de la liste des exclus');

  sd2.close();
  console.log('\nTOUT PASSE (qui voit mes statuts)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); await cleanup(); process.exit(1); });
