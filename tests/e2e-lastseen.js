// « Vu à 14:32 » : heure de la dernière connexion d'un ami, et réglage pour la cacher (Edge headless)
// usage : node tests\e2e-lastseen.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-seen-'));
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
const hhmm = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const friendRow = (name) => `[...document.querySelectorAll('#friendLists .row')].find((r) => r.querySelector('.name')?.textContent === '${name}')?.querySelector('.preview')?.textContent`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-seen-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami');
  const sa = await sock(a.token);
  let sb = await sock(b.token), sc = await sock(c.token);
  for (const [s2, u2] of [[sb, b], [sc, c]]) {
    await call(sa, 'friend:request', { userId: u2.user.id });
    await call(s2, 'friend:request', { userId: a.user.id });
  }
  sc.close(); // sami se déconnecte tout de suite
  await sleep(300);

  const bl = await openBrowser();
  await bl.send('Page.navigate', { url: URL }); await sleep(800);
  await bl.ev(`localStorage.setItem('token', ${JSON.stringify(a.token)})`);
  await bl.send('Page.navigate', { url: URL });
  await waitFor(bl, `typeof state !== 'undefined' && !!state.me && state.friends.length === 2 && !$('#app').classList.contains('hidden')`, 15000);
  await bl.ev(`document.querySelector('.tabs button[data-tab="friends"]').click(); 0`);
  await assert(await waitFor(bl, `${friendRow('omar')} === 'en ligne'`), 'omar connecté : « en ligne »');
  await assert(await waitFor(bl, `/^vu à \\d\\d:\\d\\d$/.test(${friendRow('sami')})`), 'sami déconnecté : « vu à HH:MM » (' + await bl.ev(friendRow('sami')) + ')');

  // ---- Omar part : « vu à … » en direct, partout ----
  await bl.ev(`openChat(friend('${b.user.id}').key); 0`);
  await assert(await waitFor(bl, `$('#chatPeer .sub').textContent === 'en ligne'`), 'en-tête de la discussion : « en ligne »');
  const t0 = Date.now();
  sb.close();
  await assert(await waitFor(bl, `$('#chatPeer .sub').textContent.startsWith('vu à ')`), 'omar part : l\'en-tête passe à « vu à … » en direct');
  const label = await bl.ev(`$('#chatPeer .sub').textContent`);
  await assert([hhmm(t0), hhmm(Date.now())].some((x) => label === 'vu à ' + x), 'la bonne heure (' + label + ')');
  await shot(bl, 'vu-a-entete.png');
  await assert(await waitFor(bl, `${friendRow('omar')}?.startsWith('vu à ')`), 'onglet Amis : « vu à … » aussi');

  // Plusieurs appareils : il reste « en ligne » tant qu'un appareil est connecté
  sb = await sock(b.token);
  const sb2 = await sock(b.token);
  await assert(await waitFor(bl, `$('#chatPeer .sub').textContent === 'en ligne'`), 'omar revient : « en ligne »');
  sb2.close();
  await sleep(800);
  await assert(await bl.ev(`$('#chatPeer .sub').textContent === 'en ligne'`), 'un appareil sur deux fermé : toujours « en ligne »');

  // Enregistré sur le serveur (survit aux redémarrages)
  let saved = false;
  for (let i = 0; i < 25 && !saved; i++) { await sleep(200); try { saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8')).users.find((u) => u.id === c.user.id).lastSeen > 0; } catch {} }
  await assert(saved, 'heure enregistrée dans la base');

  // ---- Omar cache son heure ----
  await assert((await call(sb, 'privacy:lastSeen', { hide: true })).hideLastSeen === true, 'omar choisit « Cacher »');
  sb.close();
  await assert(await waitFor(bl, `$('#chatPeer .sub').textContent === 'hors ligne'`), 'omar part : lena voit seulement « hors ligne »');
  // Réciproque : omar ne voit plus l'heure de sami
  sb = await sock(b.token);
  // (sami doit d'abord être ami avec omar)
  sc = await sock(c.token);
  await call(sb, 'friend:request', { userId: c.user.id });
  await call(sc, 'friend:request', { userId: b.user.id });
  sc.close();
  await sleep(500);
  const omarInit = await call(sb, 'init');
  await assert(omarInit.friends.find((f) => f.username === 'sami').lastSeen === null, 'réciproque : omar ne voit plus l\'heure de sami (hors ligne)');
  const lenaSees = (await call(sa, 'init')).friends.find((f) => f.username === 'sami').lastSeen;
  await assert(lenaSees > 0, 'alors que lena, elle, voit l\'heure de sami');
  await assert(omarInit.me.hideLastSeen === true, 'le réglage est gardé');
  await call(sb, 'privacy:lastSeen', { hide: false });

  // ---- Lena change le réglage dans le menu ----
  await bl.ev(`$('#lastSeenBtn').click(); 0`);
  await assert(await waitFor(bl, `!!$('#lastSeenSave') && $('#modalCard input[value="show"]').checked`), 'menu « 🕒 Vu à… » : « Montrer » choisi par défaut');
  await shot(bl, 'vu-a-reglage.png');
  await bl.ev(`$('#modalCard input[value="hide"]').click(); $('#lastSeenSave').click(); 0`);
  await assert(await waitFor(bl, `$('#toast').textContent.includes('cachée') && state.me.hideLastSeen === true`), '« Ton heure « vu à… » est cachée »');
  await bl.ev(`document.querySelector('.tabs button[data-tab="friends"]').click(); 0`);
  await assert(await waitFor(bl, `${friendRow('sami')} === 'hors ligne'`), 'lena ne voit plus l\'heure de sami (réciproque)');
  await bl.send('Page.reload');
  await waitFor(bl, `typeof state !== 'undefined' && !!state.me && !$('#app').classList.contains('hidden')`, 15000);
  await assert(await bl.ev(`state.me.hideLastSeen === true`), 'après rechargement : toujours caché');

  // Libellés selon la date
  const lbl = await bl.ev(`(() => { const d = new Date(); d.setHours(9, 5, 0, 0); const y = d.getTime() - 864e5, w = d.getTime() - 3 * 864e5, old = d.getTime() - 20 * 864e5; return [lastSeenLabel(y), lastSeenLabel(w), lastSeenLabel(old), lastSeenLabel(null)]; })()`);
  await assert(lbl[0] === 'vu hier à 09:05' && /^vu (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) à 09:05$/.test(lbl[1]) && /^vu le \d\d\/\d\d$/.test(lbl[2]) && lbl[3] === 'hors ligne', 'libellés : ' + lbl.join(' / '));

  for (const s of [sa, sb]) s.close();
  console.log('\nTOUT PASSE (vu à…)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); await cleanup(); process.exit(1); });
