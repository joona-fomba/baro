// « Vu par » : liste des amis qui ont vu mon statut, avec l'heure (Edge headless)
// usage : node tests\e2e-status-viewers.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-views-'));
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

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-views-data-'));
  await startServer({});
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token);
  for (const [s1, s2, u1, u2] of [[sa, sb, a, b], [sa, sc, a, c]]) {
    await call(s1, 'friend:request', { userId: u2.user.id });
    await call(s2, 'friend:request', { userId: u1.user.id });
  }

  await assert(!(await call(sa, 'status:post', { text: 'Qui me regarde ?', bg: '#c62828' })).error, 'lena publie un statut');
  const sid = (await call(sa, 'statuses:get')).groups.find((g) => g.user.id === a.user.id).items[0].id;

  // Seul l'auteur reçoit la liste des vues
  const seenByOmar = (await call(sb, 'statuses:get')).groups.find((g) => g.user.id === a.user.id).items[0];
  await assert(seenByOmar.viewers === undefined && seenByOmar.views === undefined, 'les amis ne reçoivent pas la liste des vues');

  // Lena ouvre son statut : personne ne l'a vu
  const bl = await login(a.token);
  await bl.ev(`openStory(state.me.id); 0`);
  await assert(await waitFor(bl, `!!$('#storyViews')`), 'bouton « Vu par » sous mon statut');
  await assert(await bl.ev(`$('#storyViews').disabled && $('#storyViews').textContent.includes("Personne ne l'a encore vu")`), '« Personne ne l\'a encore vu »');

  // Omar le regarde : le compteur se met à jour en direct, sans relancer le statut
  const t0 = Date.now();
  await assert(!(await call(sb, 'status:view', { id: sid })).error, 'omar voit le statut');
  await assert(await waitFor(bl, `$('#storyViews')?.textContent.includes('Vu par 1 ami') && !$('#storyViews').disabled`), 'en direct : « Vu par 1 ami »');
  await assert(await bl.ev(`!$('#statusViewer').classList.contains('hidden') && story.userId === state.me.id`), 'le statut reste ouvert');

  // Appui : la liste s'ouvre, le statut est en pause
  await bl.ev(`$('#storyViews').click(); 0`);
  await assert(await waitFor(bl, `!!$('#storyViewers .viewers-list .row')`), 'appui : la liste s\'ouvre');
  await assert(await bl.ev(`story.paused === true`), 'le statut est en pause pendant la lecture de la liste');
  const hhmm = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const rows1 = await bl.ev(`[...document.querySelectorAll('#storyViewers .row')].map((r) => [r.querySelector('.name').textContent, r.querySelector('.preview').textContent])`);
  await assert(rows1.length === 1 && rows1[0][0] === 'omar' && rows1[0][1].startsWith("Aujourd'hui à "), 'omar dans la liste, « Aujourd\'hui à … » (' + rows1[0]?.[1] + ')');
  await assert([hhmm(t0), hhmm(Date.now())].some((x) => rows1[0][1].endsWith(x)), 'la bonne heure');

  // Sami regarde pendant que la liste est ouverte : elle se met à jour, le plus récent en haut
  await sleep(1100);
  await call(sc, 'status:view', { id: sid });
  await assert(await waitFor(bl, `document.querySelectorAll('#storyViewers .row').length === 2`), 'en direct : sami ajouté à la liste ouverte');
  const rows2 = await bl.ev(`[...document.querySelectorAll('#storyViewers .row .name')].map((x) => x.textContent)`);
  await assert(rows2.join(',') === 'sami,omar', 'le plus récent en haut (sami, omar)');
  await assert(await bl.ev(`$('#storyViewers .viewers-title').textContent.includes('Vu par 2 amis')`), 'titre « Vu par 2 amis »');
  await shot(bl, 'statut-vu-par.png');

  // Revoir ne compte pas deux fois
  await call(sb, 'status:view', { id: sid });
  await sleep(600);
  await assert(await bl.ev(`document.querySelectorAll('#storyViewers .row').length === 2`), 'revoir le statut ne compte pas deux fois');

  // ✕ ferme la liste et relance le statut ; appui sur le fond aussi
  await bl.ev(`$('#storyViewers .icon-btn').click(); 0`);
  await assert(await bl.ev(`!$('#storyViewers') && story.paused === false`), '✕ ferme la liste et le statut reprend');
  await bl.ev(`$('#storyViews').click(); 0`);
  await bl.ev(`$('#storyViewers').click(); 0`);
  await assert(await bl.ev(`!$('#storyViewers') && story.paused === false`), 'appui à côté : la liste se ferme');
  await bl.ev(`$('#storyViews').click(); 0`);
  await bl.ev(`$('#storyClose').click(); 0`);
  await assert(await bl.ev(`!$('#storyViewers')`), 'fermer le statut ferme aussi la liste');

  // Base : l'heure de chaque vue est enregistrée
  // (la sauvegarde peut être retardée d'1 s si le fichier est lu au même moment, sous Windows)
  let st;
  for (let i = 0; i < 25; i++) {
    await sleep(200);
    try { st = readDb().statuses.find((s) => s.id === sid); } catch { continue; }
    if (st?.viewAt?.[c.user.id]) break;
  }
  await assert(st.viewAt &&st.viewAt[b.user.id] >= t0 - 1000 /* horloges Windows : quelques ms d'écart */ && st.viewAt[c.user.id] >= st.viewAt[b.user.id], 'heure des vues enregistrée ' + JSON.stringify({ t0, b: st.viewAt?.[b.user.id], c: st.viewAt?.[c.user.id] }));
  await assert(await bl.ev(`viewedAt(null) === 'Vu plus tôt'`), 'ancienne vue sans heure : « Vu plus tôt »');

  // Un compte supprimé disparaît de la liste
  await call(sc, 'account:delete', {});
  await assert(await waitFor(bl, `state.statusGroups.find((g) => g.user.id === state.me.id).items[0].views === 1`), 'compte supprimé : retiré des vues');
  let st2;
  for (let i = 0; i < 25; i++) {
    await sleep(200);
    try { st2 = readDb().statuses.find((s) => s.id === sid); } catch { continue; }
    if (!st2.views.includes(c.user.id)) break;
  }
  await assert(!st2.views.includes(c.user.id) && !st2.viewAt[c.user.id], 'compte supprimé : effacé de la base');

  for (const s of [sa, sb, sc]) s.close();
  console.log('\nTOUT PASSE (vu par)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); await cleanup(); process.exit(1); });
