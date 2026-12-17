// Partage de position : chiffrement, carte, envoi, refus d'accès (Edge headless, GPS simulé)
// usage : node e2e-voice.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-loc-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0',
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
const upl = (u) => path.join(dataDir, 'uploads', path.basename(u));

const sock = (token) => new Promise((res, rej) => {
  const s = io(URL, { auth: { token }, transports: ['websocket'] });
  s.on('connect', () => res(s)); s.on('connect_error', rej);
});
const call = (s, ev, data, ms = 60000) => new Promise((res) => s.timeout(ms).emit(ev, data, (err, r) => res(err ? { error: 'timeout' } : r || {})));
const login = async (token) => {
  const br = await openBrowser();
  await br.send('Emulation.setFocusEmulationEnabled', { enabled: true }); // focus() comme dans une vraie fenêtre
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`, 15000);
  return br;
};

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-sreply-data-'));
  await startServer({});
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar');
  const sa = await sock(a.token), sb = await sock(b.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });

  // Les deux ouvrent Baro (pour avoir leurs clés de chiffrement)
  const bl = await login(a.token);
  const bo = await login(b.token);
  await assert(await bl.ev(`!!E2E.device`) && await bo.ev(`!!E2E.device`), 'lena et omar connectés (clés de chiffrement prêtes)');

  // Lena publie un statut texte (fond rouge) puis un statut photo
  await assert(!(await call(sa, 'status:post', { text: 'Bonne journée à tous', bg: '#c62828' })).error, 'statut texte publié');
  const png = await bl.ev(`(() => { const c = document.createElement('canvas'); c.width = 300; c.height = 200; const x = c.getContext('2d'); x.fillStyle = '#2e7d32'; x.fillRect(0, 0, 300, 200); x.fillStyle = '#fff'; x.fillRect(100, 60, 100, 80); return c.toDataURL('image/png'); })()`);
  await assert(!(await call(sa, 'status:post', { image: png, text: 'Ma photo' })).error, 'statut photo publié');

  // ---- Omar ouvre les statuts de lena ----
  await assert(await waitFor(bo, `state.statusGroups?.some((g) => g.user.username === 'lena' && g.items.length === 2)`), 'omar voit les 2 statuts');
  await bo.ev(`openStory(state.statusGroups.find((g) => g.user.username === 'lena').user.id); 0`);
  await assert(await waitFor(bo, `!!$('#storyReplyInput')`), 'barre « Répondre… » sous le statut');
  await assert((await bo.ev(`$('#storyReplyInput').placeholder`)) === 'Répondre…', 'texte « Répondre… »');

  // Écrire met en pause
  await bo.ev(`$('#storyReplyInput').focus(); 0`);
  await assert(await bo.ev(`story.paused === true`), 'en écrivant, le statut est en pause');
  await sleep(6000);
  await assert(await bo.ev(`!$('#statusViewer').classList.contains('hidden') && story.index === 0`), 'après 6 s de pause : toujours sur le même statut');
  const wPaused = parseFloat(await bo.ev(`$('#storyBars span').style.width`));
  await bo.ev(`$('#storyReplyInput').value = 'Merci, à toi aussi !'; 0`);
  await shot(bo, 'statut-reponse-saisie.png');
  await bo.ev(`$('#storyReply').requestSubmit(); 0`);
  await assert(await waitFor(bo, `$('#toast').textContent.includes('Réponse envoyée à lena')`), '« Réponse envoyée à lena »');
  await assert(await bo.ev(`$('#storyReplyInput').value === ''`), 'champ vidé après l\'envoi');
  await assert(await waitFor(bo, `story.paused === false`), 'le statut reprend après l\'envoi');
  await assert(wPaused < 100, 'la barre ne s\'est pas remplie pendant la pause (' + Math.round(wPaused) + ' %)');
  // Passe tout seul au statut photo, et y répond aussi
  await assert(await waitFor(bo, `story.index === 1`, 9000), 'passe ensuite au statut suivant (photo)');
  await bo.ev(`$('#storyReplyInput').focus(); $('#storyReplyInput').value = 'Jolie photo'; $('#storyReply').requestSubmit(); 0`);
  await assert(await waitFor(bo, `$('#toast').textContent.includes('Réponse envoyée')`), 'réponse à la photo envoyée');
  await bo.ev(`$('#storyClose').click(); 0`);

  // ---- Le serveur ne voit pas le contenu ----
  await sleep(500);
  const raw = fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8');
  const sent = readDb().messages.filter((m) => m.from === b.user.id && m.to === a.user.id);
  await assert(sent.length === 2 && sent.every((m) => m.enc && !m.text), '2 messages privés chiffrés de omar à lena');
  await assert(!raw.includes('Merci, à toi aussi') && !raw.includes('Jolie photo'), 'les réponses ne sont pas lisibles sur le serveur');

  // ---- Lena voit les réponses dans sa discussion avec omar ----
  await bl.ev(`openChat(state.friends.find((f) => f.username === 'omar').key); 0`);
  await assert(await waitFor(bl, `document.querySelectorAll('#messages .squote').length === 2`, 15000), 'lena voit 2 réponses avec l\'aperçu du statut');
  const q = await bl.ev(`[...document.querySelectorAll('#messages .squote')].map((x) => ({ name: x.querySelector('.quote-name').textContent, text: x.querySelector('.quote-text').textContent, img: x.querySelector('img.squote-thumb')?.src?.slice(0, 23) || null, bg: x.querySelector('div.squote-thumb')?.style.background || null, bubble: x.closest('.bubble').textContent }))`);
  await assert(q[0].name === 'Ton statut' && q[0].text === 'Bonne journée à tous' && /rgb\(198, 40, 40\)/.test(q[0].bg) && q[0].bubble.includes('Merci, à toi aussi !'), 'réponse au statut texte : « Ton statut » + texte + fond rouge');
  await assert(q[1].name === 'Ton statut' && q[1].text === '📷 Photo · Ma photo' && q[1].img === 'data:image/jpeg;base64,' && q[1].bubble.includes('Jolie photo'), 'réponse au statut photo : miniature de la photo');
  await shot(bl, 'statut-reponse-discussion.png');

  // Omar voit « Statut de lena » dans sa propre discussion
  await bo.ev(`openChat(state.friends.find((f) => f.username === 'lena').key); 0`);
  await assert(await waitFor(bo, `[...document.querySelectorAll('#messages .squote .quote-name')].some((x) => x.textContent === 'Statut de lena')`), 'omar voit « Statut de lena »');

  // Appui sur l'aperçu : rouvre le statut
  await bl.ev(`document.querySelectorAll('#messages .squote')[1].click(); 0`);
  await assert(await waitFor(bl, `!$('#statusViewer').classList.contains('hidden') && story.index === 1 && $('#storyContent img')`), 'appui sur l\'aperçu : le statut s\'ouvre');
  await assert(await bl.ev(`!$('#storyReplyInput') && $('#storyFooter').textContent.includes('Vu par')`), 'sur son propre statut : pas de « Répondre », mais « Vu par »');
  await bl.ev(`$('#storyClose').click(); 0`);

  // Statut supprimé : l'aperçu reste, mais un appui explique qu'il a disparu
  const ids = (await call(sa, 'statuses:get')).groups.find((g) => g.user.id === a.user.id).items.map((i) => i.id);
  for (const id of ids) await call(sa, 'status:delete', { id });
  await assert(await waitFor(bl, `!(state.statusGroups || []).some((g) => g.user.username === 'lena')`), 'statuts supprimés');
  await assert(await bl.ev(`document.querySelectorAll('#messages .squote').length === 2`), 'les réponses gardent l\'aperçu du statut');
  await bl.ev(`document.querySelectorAll('#messages .squote')[0].click(); 0`);
  await assert(await waitFor(bl, `$('#toast').textContent.includes('Ce statut a disparu')`), 'appui : « Ce statut a disparu »');

  // Un aperçu piégé est refusé au déchiffrement
  await assert(await bl.ev(`cleanStatusReply({ k: 'photo', th: 'javascript:alert(1)', bg: 'red;x' }).th === null && cleanStatusReply({ k: 'x' }) === null && cleanStatusReply({ k: 'text', bg: 'url(x)' }).bg === null`), 'aperçu piégé nettoyé (miniature / couleur / type)');

  for (const s of [sa, sb]) s.close();
  console.log('\nTOUT PASSE (réponses aux statuts)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); await cleanup(); process.exit(1); });

