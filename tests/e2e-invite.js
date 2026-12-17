// Lien d'invitation : ouvrir le lien, créer son compte → amis directement (Edge headless)
// usage : node tests\e2e-invite.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-invite-'));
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
  for (let t = 0; t < ms; t += 200) { if (await b.ev(expr).catch(() => false)) return true; await sleep(200); } // (page en cours de chargement : on réessaie)
  return false;
};

const startServer = async (extra = {}) => {
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000', ...extra };
  for (const k of ['PUBLIC_URL', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED', ...(extra.INVITE_CODE ? [] : ['INVITE_CODE'])]) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);
};
const stopServer = async () => { srv.kill('SIGTERM'); await new Promise((r) => (srv.exitCode !== null ? r() : srv.on('exit', r))); srv = null; };

const sock = (token) => new Promise((res, rej) => {
  const s = io(URL, { auth: { token }, transports: ['websocket'] });
  s.on('connect', () => res(s)); s.on('connect_error', rej);
});
const call = (s, ev, data, ms = 60000) => new Promise((res) => s.timeout(ms).emit(ev, data, (err, r) => res(err ? { error: 'timeout' } : r || {})));
const login = async (token, url = URL) => {
  const br = await openBrowser();
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url });
  await waitFor(br, `typeof state !== 'undefined' && !!state.me && !$('#app').classList.contains('hidden')`, 15000);
  return br;
};
const reg = (u, extra = {}) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u, ...extra }) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
const friendsOf = async (s) => (await call(s, 'init')).friends.map((f) => f.username).sort().join(',');

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-invite-data-'));
  await startServer({});
  const a = await reg('lena'), o = await reg('omar'), z = await reg('zoe');
  const sa = await sock(a.token), so = await sock(o.token), sz = await sock(z.token);

  // ---- Lena ouvre « Inviter un ami » dans l'onglet Amis ----
  const bl = await login(a.token);
  await bl.ev(`document.querySelector('.tabs button[data-tab="friends"]').click(); 0`);
  await assert(await waitFor(bl, `!!$('#inviteBtn') && $('#inviteBtn').textContent.includes('Inviter un ami avec un lien')`), 'bouton « Inviter un ami avec un lien » dans l\'onglet Amis');
  await bl.ev(`$('#inviteBtn').click(); 0`);
  await assert(await waitFor(bl, `!!$('#inviteLink')`), 'la fenêtre « Inviter un ami » s\'ouvre');
  const link = await bl.ev(`$('#inviteLink').value`);
  await assert(new RegExp(`^${URL}/\\?i=[A-Za-z0-9_-]{16}$`).test(link), 'lien de la forme ' + URL + '/?i=… (' + link + ')');
  await assert(await bl.ev(`[...document.querySelectorAll('.invite-actions > *')].map((x) => x.textContent).join('|')`).then((t) => t.includes('📋 Copier') && t.includes('💬 SMS') && t.includes('WhatsApp')), 'boutons Copier / SMS / WhatsApp');
  const sms = await bl.ev(`[...document.querySelectorAll('.invite-actions a')].find((x) => x.textContent === '💬 SMS').href`);
  await assert(decodeURIComponent(sms).includes('Rejoins-moi sur Baro') && decodeURIComponent(sms).includes(link), 'le SMS contient le message et le lien');
  await shot(bl, 'invitation-lien.png');

  // ---- QR code : affiché, et il se lit vraiment (décodé pixel par pixel) ----
  await assert(await bl.ev(`!!$('#inviteQr img') && $('#inviteQr img').src.startsWith('data:image/svg+xml')`), 'QR code affiché dans la fenêtre');
  await assert(await bl.ev(`$('.invite-qr-help').textContent.includes("appareil photo")`), 'explication « scanne avec l\'appareil photo »');
  const px = await bl.ev(`new Promise((ok) => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 400; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 400, 400); ok(Array.from(x.getImageData(0, 0, 400, 400).data)); }; img.src = $('#inviteQr img').src; })`);
  const jsqrPath = process.env.JSQR_PATH; // décodeur facultatif (npm jsqr), hors du projet
  if (jsqrPath) {
    const jsQR = require(jsqrPath);
    const dec = jsQR(Uint8ClampedArray.from(px), 400, 400);
    await assert(dec?.data === link, 'le QR code se décode en : ' + dec?.data);
  } else console.log('(décodage du QR non vérifié : JSQR_PATH absent)');
  await bl.ev(`$('#inviteQr').click(); 0`);
  await assert(await waitFor(bl, `!!$('#qrFull') && $('#qrFull p').textContent.includes('lena')`), 'appui sur le QR : affiché en grand, sur fond blanc');
  await shot(bl, 'invitation-qr-grand.png');
  await bl.ev(`$('#qrFull').click(); 0`);
  await assert(await bl.ev(`!$('#qrFull')`), 'appui : le grand QR se ferme');
  // Même lien la 2e fois
  await bl.ev(`closeModal(); $('#inviteBtn').click(); 0`);
  await waitFor(bl, `!!$('#inviteLink')`);
  await assert((await bl.ev(`$('#inviteLink').value`)) === link, 'le lien reste le même');
  await bl.ev(`closeModal(); 0`);

  // ---- Une nouvelle personne ouvre le lien ----
  const bn = await openBrowser();
  await bn.send('Page.navigate', { url: link });
  await assert(await waitFor(bn, `!$('#inviteWelcome').classList.contains('hidden') && $('#inviteWelcome').textContent.includes("lena t'invite sur Baro")`), 'accueil : « lena t\'invite sur Baro 👋 »');
  await assert(await bn.ev(`document.querySelector('.seg button[data-mode="register"]').classList.contains('active') && $('#authSubmit').textContent === 'Créer mon compte'`), 'l\'onglet Inscription est déjà choisi');
  await assert(await bn.ev(`location.search === ''`), 'l\'adresse est nettoyée (plus de ?i=)');
  await shot(bn, 'invitation-accueil.png');
  await bn.ev(`const f = $('#authForm'); f.username.value = 'nina'; f.password.value = 'secret-nina'; f.requestSubmit(); 0`);
  await assert(await waitFor(bn, `typeof state !== 'undefined' && !!state.me && state.me.username === 'nina' && !$('#app').classList.contains('hidden')`, 15000), 'nina crée son compte');
  await assert(await waitFor(bn, `$('#toast').textContent === '🎉 Tu es maintenant ami avec lena'`), 'toast « 🎉 Tu es maintenant ami avec lena »');
  await assert(await waitFor(bn, `state.friends.some((f) => f.username === 'lena') && state.active?.username === 'lena'`), 'lena dans ses amis, discussion ouverte');
  await assert(await waitFor(bl, `state.friends.some((f) => f.username === 'nina')`), 'chez lena, nina apparaît en direct dans ses amis');
  await assert(await bn.ev(`localStorage.getItem('baroInvite') === null`), 'le lien n\'est plus gardé après usage');
  await shot(bn, 'invitation-ami.png');

  // ---- Quelqu'un qui a déjà un compte ouvre le lien ----
  const bo = await login(o.token, link);
  await assert(await waitFor(bo, `$('#toast').textContent === '🎉 Tu es maintenant ami avec lena'`), 'omar (déjà inscrit, connecté) : ami avec lena');
  await assert((await friendsOf(sa)) === 'nina,omar', 'amis de lena : nina, omar');
  // Le rouvrir : « déjà ami »
  await bo.send('Page.navigate', { url: link });
  await assert(await waitFor(bo, `$('#toast').textContent === 'Tu es déjà ami avec lena'`, 15000), 'rouvrir le lien : « Tu es déjà ami avec lena »');

  // Son propre lien
  await assert((await call(sa, 'invite:accept', { code: link.split('=')[1] })).error === "C'est ton propre lien d'invitation", 'son propre lien : refusé');

  // Lien ouvert déconnecté, puis connexion avec un compte existant
  const bz = await openBrowser();
  await bz.send('Page.navigate', { url: link });
  await waitFor(bz, `!$('#inviteWelcome').classList.contains('hidden')`);
  await bz.ev(`document.querySelector('.seg button[data-mode="login"]').click(); const f = $('#authForm'); f.username.value = 'zoe'; f.password.value = 'secret-zoe'; f.requestSubmit(); 0`);
  await assert(await waitFor(bz, `$('#toast').textContent === '🎉 Tu es maintenant ami avec lena'`, 15000), 'zoe ouvre le lien puis se connecte : amie avec lena');

  // ---- Nouveau lien : l'ancien ne marche plus ----
  const { code: newCode } = await call(sa, 'invite:get', { reset: true });
  await assert(newCode && newCode !== link.split('=')[1], 'nouveau lien créé');
  const old = await fetch(URL + '/api/invite/' + link.split('=')[1]);
  await assert(old.status === 404, 'l\'ancien lien ne marche plus (404)');
  const bx = await openBrowser();
  await bx.send('Page.navigate', { url: link });
  await assert(await waitFor(bx, `$('#inviteWelcome').classList.contains('invalid') && $('#inviteWelcome').textContent.includes("n'est plus valable")`), 'ancien lien : « Ce lien d\'invitation n\'est plus valable »');
  const r1 = await reg('paul', { ref: link.split('=')[1] });
  await assert(r1.token && r1.invitedBy === null, 'inscription avec un ancien lien : compte créé, sans ami');

  // Bloqué : pas d'amitié par le lien
  const s1 = await sock(r1.token);
  await call(sa, 'user:block', { userId: r1.user.id });
  await assert(/plus valable/.test((await call(s1, 'invite:accept', { code: newCode })).error || ''), 'bloqué par lena : le lien ne marche pas');
  s1.close();

  // ---- Site avec code d'invitation obligatoire : le lien d'un membre suffit ----
  for (const s of [sa, so, sz]) s.close();
  await stopServer();
  await startServer({ INVITE_CODE: 'code-secret' });
  await assert((await reg('sans-lien')).status === 403, 'code obligatoire : sans lien ni code, refusé');
  const r2 = await reg('avec-lien', { ref: newCode });
  await assert(r2.token && r2.invitedBy?.username === 'lena', 'code obligatoire : le lien de lena suffit, et ils sont amis');

  // Lien bidon
  await assert((await fetch(URL + '/api/invite/xxx')).status === 404, 'lien bidon : 404');

  console.log('\nTOUT PASSE (lien d\'invitation)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => {
  console.error('ERREUR', e);
  if (srv) console.error('--- fin du journal du serveur ---\n' + srv.out.slice(-3000) + (srv.exitCode !== null ? `\n(serveur arrêté, code ${srv.exitCode})` : ''));
  await cleanup();
  process.exit(1);
});
