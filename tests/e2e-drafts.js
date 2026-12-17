// ✏️ Brouillons : un message commencé mais pas envoyé reste dans sa discussion (Edge headless)
// usage : node tests\e2e-drafts.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-drafts-'));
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
const ready = `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`;
const login = async (br, token) => {
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, ready, 15000);
};
const row = (name) => `[...document.querySelectorAll('#tab-chats .row')].find((r) => r.querySelector('.name')?.textContent === '${name}')`;
const preview = (name) => `${row(name)}?.querySelector('.preview')?.textContent`;
const type = (text) => `(() => { const i = $('#msgInput'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`;
const input = `$('#msgInput').value`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-drafts-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token);
  for (const [s1, s2, u1, u2] of [[sa, sb, a, b], [sa, sc, a, c], [sb, sc, b, c]]) {
    await call(s1, 'friend:request', { userId: u2.user.id });
    await call(s2, 'friend:request', { userId: u1.user.id });
  }
  const g = await call(sa, 'group:create', { name: 'Famille', memberIds: [b.user.id, c.user.id] });
  const gid = g.group?.id || g.id;

  // omar ouvre Baro une fois (clé de chiffrement de son appareil) ; sami jamais
  const bo = await openBrowser();
  await login(bo, b.token);
  await bo.close();
  browsers = browsers.filter((x) => x !== bo);

  const bl = await openBrowser();
  await login(bl, a.token);
  await assert(await waitFor(bl, `!!${row('omar')} && !!${row('sami')} && !!${row('Famille')}`), 'lena voit ses discussions');
  const omarKey = await bl.ev(`friend('${b.user.id}').key`);
  const samiKey = await bl.ev(`friend('${c.user.id}').key`);

  // ---- Commencer un message à omar, puis quitter ----
  const SECRET = 'Salut omar, je voulais te dire un secret';
  await bl.ev(`openChat('${omarKey}'); 0`);
  await bl.ev(type(SECRET));
  await bl.ev(`closeChat(); 0`);
  await assert(await waitFor(bl, `${preview('omar')} === '✏️ Brouillon : ${SECRET}'`), 'liste : « ✏️ Brouillon : Salut omar… »');
  await assert(await bl.ev(`!!${row('omar')}.querySelector('.draft-label')`), '« Brouillon » est mis en évidence');
  await shot(bl, 'brouillon-liste.png');

  // ---- Les autres discussions ne sont pas touchées ----
  await bl.ev(`openChat('${samiKey}'); 0`);
  await assert(await bl.ev(input) === '', 'chez sami : champ vide');
  await bl.ev(type('Coucou sami'));
  // Passer directement d'une discussion à l'autre (sans revenir à la liste)
  await bl.ev(`openChat('${omarKey}'); 0`);
  await assert(await waitFor(bl, `${input} === ${JSON.stringify(SECRET)}`), 'retour chez omar : le message commencé est revenu');
  await assert(await bl.ev(`$('#sendBtn').textContent`) === '➤', 'le bouton est ➤ (prêt à envoyer), pas 🎤');
  await assert(await bl.ev(`${preview('sami')} === '✏️ Brouillon : Coucou sami'`), 'sami a son propre brouillon');
  await assert(await bl.ev(`!${row('omar')}.querySelector('.draft-label')`), 'pas de « Brouillon » sur la discussion ouverte');
  await shot(bl, 'brouillon-revenu.png');

  // ---- Brouillon de groupe, sur plusieurs lignes ----
  await bl.ev(`closeChat(); openChat('g:${gid}'); 0`);
  await bl.ev(type('Qui vient   dimanche ?'));
  await bl.ev(`closeChat(); 0`);
  await assert(await waitFor(bl, `${preview('Famille')} === '✏️ Brouillon : Qui vient dimanche ?'`), 'groupe : « ✏️ Brouillon : Qui vient dimanche ? »');

  // ---- Un message arrive : le brouillon reste ----
  sb.emit('typing', { to: a.user.id, typing: true });
  await assert(await waitFor(bl, `${preview('omar')} === "en train d'écrire…"`), 'omar écrit : « en train d\'écrire… » passe avant le brouillon');
  sb.emit('typing', { to: a.user.id, typing: false });
  await assert(await waitFor(bl, `${preview('omar')} === '✏️ Brouillon : ${SECRET}'`), 'puis le brouillon revient');

  // ---- Rien n'est envoyé au serveur ----
  await sleep(1500);
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const leaked = files(dataDir).filter((f) => fs.readFileSync(f).includes('voulais te dire') || fs.readFileSync(f).includes('Coucou sami'));
  await assert(leaked.length === 0, 'le brouillon n\'est jamais envoyé au serveur (reste sur le téléphone)');

  // ---- Fermer et rouvrir l'appli : toujours là ----
  await bl.send('Page.reload');
  await waitFor(bl, ready, 15000);
  await assert(await waitFor(bl, `${preview('omar')} === '✏️ Brouillon : ${SECRET}' && ${preview('sami')} === '✏️ Brouillon : Coucou sami'`), 'après avoir rouvert l\'appli : les brouillons sont toujours là');
  await bl.ev(`openChat('${omarKey}'); 0`);
  await assert(await waitFor(bl, `${input} === ${JSON.stringify(SECRET)}`), 'et le texte revient dans la discussion');

  // ---- Envoyer : le brouillon disparaît ----
  const got = new Promise((r) => sb.on('message:new', r));
  await bl.ev(`$('#composer').requestSubmit(); 0`);
  await assert(await Promise.race([got.then(() => true), sleep(10000).then(() => false)]), 'lena envoie : omar reçoit le message');
  await bl.ev(`closeChat(); 0`);
  await assert(await waitFor(bl, `${preview('omar')}?.startsWith('Toi : ')`), 'liste : « Toi : … » (plus de brouillon)');
  await assert(await bl.ev(`!localStorage.getItem('baroDrafts:${a.user.id}').includes('voulais')`), 'le brouillon est effacé du téléphone');

  // ---- Envoi impossible (sami n'a jamais ouvert Baro) : le texte n'est pas perdu ----
  await bl.ev(`openChat('${samiKey}'); 0`);
  await waitFor(bl, `${input} === 'Coucou sami'`);
  await bl.ev(`$('#composer').requestSubmit(); 0`);
  await assert(await waitFor(bl, `!$('#toast').classList.contains('hidden') && $('#toast').textContent.includes('chiffrement')`), 'envoi impossible : message d\'erreur');
  await assert(await waitFor(bl, `${input} === 'Coucou sami'`), 'le texte revient dans le champ');
  await bl.ev(`closeChat(); 0`);
  await assert(await waitFor(bl, `${preview('sami')} === '✏️ Brouillon : Coucou sami'`), 'et reste en brouillon');

  // ---- Effacer le texte : plus de brouillon ----
  await bl.ev(`openChat('${samiKey}'); 0`);
  await waitFor(bl, `${input} === 'Coucou sami'`);
  await bl.ev(type(''));
  await bl.ev(`closeChat(); 0`);
  await assert(await waitFor(bl, `!${preview('sami')}?.includes('Brouillon')`), 'texte effacé : plus de brouillon chez sami');

  // ---- Valeur abîmée dans le stockage : pas de plantage ----
  await bl.ev(`localStorage.setItem('baroDrafts:${a.user.id}', '{pas du json'); 0`);
  await bl.send('Page.reload');
  await assert(await waitFor(bl, ready, 15000) && await waitFor(bl, `!!${row('omar')}`), 'stockage abîmé : l\'appli s\'ouvre quand même');
  await bl.ev(`openChat('${samiKey}'); 0`);
  await bl.ev(type('Nouveau brouillon'));
  await bl.ev(`closeChat(); 0`);
  await assert(await waitFor(bl, `${preview('sami')} === '✏️ Brouillon : Nouveau brouillon'`), 'et les brouillons remarchent');

  // ---- Déconnexion : les brouillons sont effacés ----
  await bl.ev(`logout()`);
  await assert(await waitFor(bl, `!$('#auth').classList.contains('hidden')`), 'lena se déconnecte');
  await assert(await bl.ev(`localStorage.getItem('baroDrafts:${a.user.id}')`) === null, 'déconnexion : brouillons effacés de l\'appareil');
  const a2 = await fetch(URL + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'lena', password: 'secret-lena' }) }).then((r) => r.json());
  await login(bl, a2.token);
  await assert(await waitFor(bl, `!!${row('sami')}`) && !(await bl.ev(`${preview('sami')}.includes('Brouillon')`)), 'reconnectée : plus aucun brouillon');

  for (const s of [sa, sb, sc]) s.close();
  console.log('\nTOUT PASSE (brouillons)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
