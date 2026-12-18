// ➕ Liste « Plus » : signaler, bloquer, retirer la discussion, vérifier le chiffrement — Edge headless
// usage : node tests\e2e-more.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-more-'));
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
const login = async (br, token) => {
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, ready, 15000);
};
const callText = `$('#callInfo').textContent`;
const overlayOpen = `!$('#callOverlay').classList.contains('hidden')`;
const overlayClosed = `$('#callOverlay').classList.contains('hidden')`;
const incoming = (what) => `${overlayOpen} && !$('#acceptCall').classList.contains('hidden') && ${callText}.includes('${what}')`;
const shown = (sel) => `(() => { const e = document.querySelector('${sel}'); return !!e && !e.classList.contains('hidden') && getComputedStyle(e).display !== 'none'; })()`;
const settings = (id) => `(() => { $('#settingsBtn').click(); document.querySelector('#modal #${id}').click(); return 0; })()`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-more-data-'));
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000' };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);

  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar');
  const sa = await sock(a.token), sb = await sock(b.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });
  const g = await call(sa, 'group:create', { name: 'Famille', memberIds: [b.user.id] });
  const gid = g.group?.id || g.id;
  sa.close(); sb.close();
  await sleep(300);

  const bo = await openBrowser();
  await login(bo, b.token);
  const bl = await openBrowser();
  await login(bl, a.token);
  await bl.ev(`window.confirm = () => true; 0`);
  const omarRow = `[...document.querySelectorAll('#tab-chats .row')].find((r) => r.querySelector('.name')?.textContent.startsWith('omar'))`;
  const lenaRow = `[...document.querySelectorAll('#tab-chats .row')].find((r) => r.querySelector('.name')?.textContent.startsWith('lena'))`;

  await bl.ev(`sendEncrypted(friend('${b.user.id}'), 'Coucou omar').then(() => 0)`);
  await bo.ev(`sendEncrypted(friend('${a.user.id}'), 'Salut lena').then(() => 0)`);
  await bl.ev(`openChat('u:${b.user.id}'); 0`);
  await assert(await waitFor(bl, `state.messages.length === 2`), 'lena et omar ont 2 messages');

  // ==================== ➕ Plus ====================
  await bl.ev(`$('#chatMenuBtn').click(); 0`);
  await assert(await waitFor(bl, `!!$('#modal #moreBtn') && $('#modal #moreBtn').textContent === '➕ Plus'`), 'options de la discussion : « ➕ Plus »');
  await assert(await bl.ev(`![...document.querySelectorAll('#modal .sheet-action')].some((x) => /Signaler|Bloquer|Vérifier le chiffrement/.test(x.textContent))`), 'Signaler, Bloquer et Vérifier ne sont plus mélangés aux autres options');
  await assert(await bl.ev(`![...document.querySelectorAll('#modal .sheet-action')].some((x) => x.textContent.includes('Retirer de mes amis'))`), '« Retirer de mes amis » non plus');
  await bl.ev(`$('#modal #moreBtn').click(); 0`);
  await assert(await waitFor(bl, `$('#modal h2').textContent === '➕ Plus · omar'`), 'la liste « ➕ Plus » s\'ouvre');
  const items = await bl.ev(`[...document.querySelectorAll('#modal .settings-list button')].map((x) => x.textContent).join(' | ')`);
  await assert(items === '📂 Mes enregistrements | ⚠️ Signaler | 🚫 Bloquer | 🗑️ Retirer la discussion | 👋 Retirer de mes amis | 🔒 Vérifier le chiffrement', `dedans : ${items}`);
  await shot(bl, 'more-liste.png');
  await bl.ev(`$('#modal #moreSafety').click(); 0`);
  await assert(await waitFor(bl, `$('#modal').textContent.includes('omar') && !$('#modal #moreSafety')`), '🔒 Vérifier le chiffrement : ouvre la vérification');
  await bl.ev(`openMoreActions(friend('${b.user.id}')); 0`);
  await bl.ev(`$('#modal #moreReport').click(); 0`);
  await assert(await waitFor(bl, `/Signaler/.test($('#modal h2').textContent)`), `⚠️ Signaler : « ${await bl.ev(`$('#modal h2').textContent`)} »`);
  await bl.ev(`openMoreActions(friend('${b.user.id}')); 0`);
  await bl.ev(`$('#modal #moreBack').click(); 0`);
  await assert(await waitFor(bl, `!!$('#modal #moreBtn')`), '← Retour : revient aux options');

  // ==================== 🗑️ Retirer la discussion ====================
  await bl.ev(`$('#modal #moreBtn').click(); 0`);
  await waitFor(bl, `!!$('#modal #moreRemove')`);
  await bl.ev(`$('#modal #moreRemove').click(); 0`);
  await assert(await waitFor(bl, `!state.active && $('#modal').classList.contains('hidden')`), 'retirée : la discussion se ferme');
  await assert(await waitFor(bl, `!${omarRow}`), 'omar n\'est plus dans la liste des discussions');
  await assert(await bl.ev(`$('#toast').textContent.includes('🗑️ Discussion avec omar retirée')`), 'message « 🗑️ Discussion avec omar retirée »');
  await shot(bl, 'more-retiree.png');
  await assert(await bl.ev(`!!friend('${b.user.id}')`), 'ils restent amis');
  await bl.ev(`openChat('u:${b.user.id}'); 0`);
  await assert(await waitFor(bl, `state.active?.key === 'u:${b.user.id}'`) && await waitFor(bl, `state.messages.length === 0`), 'en la rouvrant : plus aucun ancien message (pour lena)');
  await bl.ev(`closeChat(); 0`);
  await bo.ev(`openChat('u:${a.user.id}'); 0`);
  await assert(await waitFor(bo, `state.messages.length === 2`), 'omar garde ses 2 messages');
  // Elle revient au prochain message
  await bo.ev(`sendEncrypted(friend('${a.user.id}'), 'Tu es là ?').then(() => 0)`);
  await assert(await waitFor(bl, `!!${omarRow}`), 'omar écrit : la discussion revient dans la liste');
  await bl.ev(`openChat('u:${b.user.id}'); 0`);
  await assert(await waitFor(bl, `state.messages.length === 1`), 'avec seulement le nouveau message');
  // Après rechargement (le serveur s'en souvient)
  await bl.ev(`closeChat(); 0`);
  const sl = await sock(a.token);
  await call(sl, 'conv:remove', { friendId: b.user.id });
  await assert(await waitFor(bl, `!${omarRow}`), 'retirée depuis un autre appareil : disparaît ici aussi');
  await bl.send('Page.reload'); await waitFor(bl, ready, 15000);
  await sleep(800);
  await assert(await bl.ev(`!${omarRow}`), 'toujours retirée après rechargement');
  const r = await call(sl, 'conv:remove', { friendId: 'inconnu' });
  await assert(!!r.error, 'impossible avec quelqu\'un qui n\'est pas un ami');
  sl.close();

  // ==================== 🗑️ Retirer la discussion d'un groupe ====================
  const famRow = `[...document.querySelectorAll('#tab-chats .row')].find((r) => r.querySelector('.name')?.textContent.startsWith('Famille'))`;
  await bl.ev(`sendEncrypted(group('${gid}'), 'Bonjour la famille').then(() => 0)`);
  await bo.ev(`sendEncrypted(group('${gid}'), 'Bonjour lena').then(() => 0)`);
  await bl.ev(`openChat('g:${gid}'); 0`);
  await assert(await waitFor(bl, `state.messages.filter((m) => !m.system).length === 2`), 'groupe Famille : 2 messages');
  await bl.ev(`openGroupInfo('${gid}'); 0`);
  await assert(await waitFor(bl, `$('#modal #groupRemoveConv')?.textContent === '🗑️ Retirer la discussion'`), 'infos du groupe : « 🗑️ Retirer la discussion »');
  await shot(bl, 'more-groupe.png');
  await bl.ev(`window.confirm = () => true; $('#modal #groupRemoveConv').click(); 0`);
  await assert(await waitFor(bl, `!state.active && !${famRow}`), 'retirée : le groupe quitte la liste des discussions');
  await assert(await bl.ev(`$('#toast').textContent.includes('🗑️ Discussion « Famille » retirée')`), 'message « 🗑️ Discussion « Famille » retirée »');
  await assert(await bl.ev(`!!group('${gid}')`), 'lena reste dans le groupe');
  await bo.ev(`openChat('g:${gid}'); 0`);
  await assert(await waitFor(bo, `state.messages.filter((m) => !m.system).length === 2`), 'omar garde les messages du groupe');
  await bo.ev(`sendEncrypted(group('${gid}'), 'Quelqu\\'un ?').then(() => 0)`);
  await assert(await waitFor(bl, `!!${famRow}`), 'nouveau message : le groupe revient dans la liste');
  await bl.ev(`openChat('g:${gid}'); 0`);
  await assert(await waitFor(bl, `state.messages.filter((m) => !m.system).length === 1`), 'avec seulement le nouveau message');
  await bl.ev(`closeChat(); 0`);

  // ==================== 👋 Retirer de mes amis ====================
  const omarUser = await bl.ev(`({ id: friend('${b.user.id}').id, username: 'omar' })`);
  await bl.ev(`window.confirm = () => true; openMoreActions(friend('${b.user.id}')); 0`);
  await bl.ev(`$('#modal #moreUnfriend').click(); 0`);
  await assert(await waitFor(bl, `!friend('${b.user.id}')`) && await waitFor(bo, `!friend('${a.user.id}')`), '👋 Retirer de mes amis : ils ne sont plus amis');
  await bl.ev(`openMoreActions(${JSON.stringify(omarUser)}); 0`);
  await assert(await waitFor(bl, `!!$('#modal #moreBlock') && !$('#modal #moreUnfriend') && !$('#modal #moreRemove')`), 'plus ami : Signaler, Bloquer et Vérifier restent');

  // ==================== 🚫 Bloquer ====================
  await bl.ev(`$('#modal #moreBlock').click(); 0`);
  await assert(await waitFor(bl, `isBlocked('${b.user.id}')`), '🚫 Bloquer : omar est bloqué');

  console.log('\nTOUT PASSE (liste « Plus » : signaler, bloquer, retirer la discussion, vérifier le chiffrement)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
