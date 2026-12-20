// 🏠 Écran principal : titre « Baro », 🔍 barre de recherche, filtres Toutes / Non lues / Groupes,
// ➕ bouton rond, onglets en bas avec pastilles — Edge headless
// usage : node tests\e2e-home.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-hand-'));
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
const shown = (sel) => `(() => { const e = document.querySelector('${sel}'); return !!e && !e.classList.contains('hidden') && getComputedStyle(e).display !== 'none'; })()`;
const rows = `[...document.querySelectorAll('#tab-chats .row:not(.archive-row) .name')].map((n) => n.textContent)`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-home-data-'));
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000' };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);

  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token);
  for (const [x, y, sx, sy] of [[a, b, sa, sb], [a, c, sa, sc]]) {
    await call(sx, 'friend:request', { userId: y.user.id });
    await call(sy, 'friend:request', { userId: x.user.id });
  }
  const g = await call(sa, 'group:create', { name: 'Famille', memberIds: [b.user.id, c.user.id] });
  const gid = g.group?.id || g.id;
  sa.close(); sb.close(); sc.close();
  await sleep(300);

  const bl = await openBrowser();
  await login(bl, a.token);
  // ---- En haut : titre, recherche ; en bas : onglets ----
  await assert(await bl.ev(`$('.app-title').textContent === 'Baro'`), 'en haut : le titre « Baro » en grand');
  await assert(await bl.ev(shown('#globalSearchBtn')) && await bl.ev(`$('#globalSearchBtn').textContent.includes('Rechercher')`), 'dessous : la barre « 🔍 Rechercher… »');
  await assert(await bl.ev(`(() => { const t = $('.tabs').getBoundingClientRect(); return Math.abs(t.bottom - innerHeight) < 2; })()`), 'les onglets sont tout en bas de l\'écran');
  await assert(await bl.ev(`[...document.querySelectorAll('.tabs .tab-label')].map((x) => x.textContent).join()`) === 'Discussions,Appels,Statuts,Amis', 'onglets : 💬 Discussions, 📞 Appels, ⭕ Statuts, 👥 Amis');
  await assert(await bl.ev(`document.querySelectorAll('#tab-chats .chip').length === 3 && $('#chip-all').classList.contains('on')`), 'filtres « Toutes / Non lues / Groupes » (« Toutes » choisi)');
  await assert(await bl.ev(`(${rows}).length === 3 && !document.querySelector('#tab-chats .new-group')`), '3 discussions, sans la ligne « Nouveau groupe » (elle passe dans ➕)');
  await assert(await bl.ev(`$('#chatsBadge').classList.contains('hidden')`), 'aucun non lu : pas de pastille sur « Discussions »');

  // ---- omar écrit à lena, et dans le groupe ----
  const bo = await openBrowser();
  await login(bo, b.token);
  await bo.ev(`(async () => { await sendEncrypted(friend('${a.user.id}'), 'Salut lena !'); await sendEncrypted(group('${gid}'), 'Qui vient samedi ?'); return 0; })()`);
  await assert(await waitFor(bl, `$('#chip-unread').textContent === 'Non lues2'`), 'filtre « Non lues 2 »');
  await assert(await waitFor(bl, `!$('#chatsBadge').classList.contains('hidden') && $('#chatsBadge').textContent === '2'`), 'pastille « 2 » sur l\'onglet 💬 Discussions');
  await assert(await bl.ev(`document.querySelectorAll('#tab-chats .row .time.new').length === 2`), 'l\'heure des discussions non lues est en couleur');
  await shot(bl, 'home-1-toutes.png');
  await bl.ev(`$('#chip-unread').click(); 0`);
  await assert(await waitFor(bl, `(${rows}).sort().join() === 'Famille,omar' && $('#chip-unread').classList.contains('on')`), '« Non lues » : seulement omar et Famille');
  await shot(bl, 'home-2-nonlues.png');
  await bl.ev(`$('#chip-groups').click(); 0`);
  await assert(await waitFor(bl, `(${rows}).join() === 'Famille'`), '« Groupes » : seulement Famille');
  await bl.ev(`$('#chip-all').click(); 0`);
  await assert(await waitFor(bl, `(${rows}).length === 3`), '« Toutes » : les 3 reviennent');
  await bl.ev(`openChat('u:${b.user.id}'); 0`);
  await assert(await waitFor(bl, `$('#chatsBadge').textContent === '1'`), 'lena lit omar : la pastille passe à 1');
  await bl.ev(`closeChat(); 0`);

  // ---- ➕ ----
  await assert(await bl.ev(shown('#newChatFab')), 'bouton rond ➕ en bas à droite');
  await bl.ev(`$('#newChatFab').click(); 0`);
  await assert(await waitFor(bl, `!!document.querySelector('#modal #fabGroup') && [...document.querySelectorAll('#modal .fab-friend')].map((x) => x.textContent).join() === '💬 omar,💬 sami'`), '➕ : « 👥 Nouveau groupe », « 👤 Ajouter un ami » et mes amis omar, sami');
  await shot(bl, 'home-3-plus.png');
  await bl.ev(`[...document.querySelectorAll('#modal .fab-friend')][1].click(); 0`);
  await assert(await waitFor(bl, `state.active?.key === 'u:${c.user.id}'`), 'toucher sami ouvre la discussion avec sami');
  await bl.ev(`closeChat(); $('#newChatFab').click(); 0`);
  await waitFor(bl, `!!document.querySelector('#modal #fabGroup')`);
  await bl.ev(`$('#modal #fabGroup').click(); 0`);
  await assert(await waitFor(bl, `$('#modal').textContent.includes('Nom du groupe') || !!document.querySelector('#modal input[placeholder="Nom du groupe"]')`), '« 👥 Nouveau groupe » ouvre la création de groupe');
  await bl.ev(`closeModal(); 0`);

  // ---- Autres onglets : pas de 🔍 ni de ➕ ----
  await bl.ev(`document.querySelector('.tabs button[data-tab="calls"]').click(); 0`);
  await assert(await bl.ev(`!${shown('#globalSearchBtn')} && !${shown('#newChatFab')}`), 'onglet Appels : la barre de recherche et ➕ disparaissent');
  await shot(bl, 'home-4-appels.png');
  await bl.ev(`document.querySelector('.tabs button[data-tab="chats"]').click(); 0`);
  await assert(await bl.ev(`${shown('#globalSearchBtn')} && ${shown('#newChatFab')}`), 'retour aux Discussions : ils reviennent');
  await bl.ev(`document.documentElement.dataset.theme = 'dark'; 0`);
  await shot(bl, 'home-5-sombre.png');

  console.log('\nTOUT PASSE (écran principal)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); await cleanup(); process.exit(1); });
