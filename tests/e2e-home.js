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
  await assert(await bl.ev(`[...document.querySelectorAll('#tab-chats .chip')].map((x) => x.textContent).join() === 'Toutes,Non lues,Favoris,Groupes' && $('#chip-all').classList.contains('on')`), 'filtres « Toutes / Non lues / Favoris / Groupes » (« Toutes » choisi)');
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

  // ---- ⭐ Favoris ----
  await bl.ev(`openChatActions(convByKey('u:${b.user.id}')); 0`);
  await assert(await waitFor(bl, `$('#modal #rowFavorite')?.textContent === '⭐ Ajouter aux favoris'`), 'appui long sur omar : « ⭐ Ajouter aux favoris »');
  await bl.ev(`$('#modal #rowFavorite').click(); 0`);
  await assert(await waitFor(bl, `!!state.favorites['u:${b.user.id}'] && $('#toast').textContent.includes('ajouté aux favoris')`), 'omar est dans mes favoris');
  await bl.ev(`$('#chip-favorites').click(); 0`);
  await assert(await waitFor(bl, `(${rows}).join() === 'omar' && !!document.querySelector('#tab-chats .row .fav-icon')`), 'filtre « Favoris » : seulement omar (avec ⭐)');
  await shot(bl, 'home-6-favoris.png');
  // Retrouvé sur un autre appareil (enregistré sur le serveur)
  const sa2 = await sock(a.token);
  const init = await call(sa2, 'init', {});
  sa2.close();
  await assert(!!(init.favorites || {})['u:' + b.user.id], 'enregistré sur le serveur : retrouvé sur mes autres appareils');
  await bl.ev(`openChatActions(convByKey('u:${b.user.id}')); 0`);
  await waitFor(bl, `$('#modal #rowFavorite')?.textContent === '☆ Retirer des favoris'`);
  await bl.ev(`$('#modal #rowFavorite').click(); 0`);
  await assert(await waitFor(bl, `!state.favorites['u:${b.user.id}'] && $('#tab-chats').textContent.includes('Aucun favori')`), '« ☆ Retirer des favoris » : la liste des favoris est vide (avec une explication)');
  await bl.ev(`$('#chip-all').click(); 0`);

  // ---- 👆 Glisser vers la gauche pour archiver ----
  await bl.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const rowBox = (name) => bl.ev(`(() => { const r = [...document.querySelectorAll('#tab-chats .row')].find((x) => x.querySelector('.name')?.textContent === '${name}').getBoundingClientRect(); return { x: r.left + r.width * 0.7, y: r.top + r.height / 2 }; })()`);
  const swipe = async (name, dist) => {
    const p = await rowBox(name);
    await bl.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
    for (let i = 1; i <= 8; i++) { await bl.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p.x - (dist * i) / 8, y: p.y }] }); await sleep(20); }
    await bl.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await swipe('sami', 40);
  await sleep(500);
  await assert(await bl.ev(`!state.archived['u:${c.user.id}'] && !state.active`), 'petit geste (40 px) : rien ne se passe (ni archivée, ni ouverte)');
  // capture pendant le geste
  { const p = await rowBox('sami');
    await bl.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
    for (let i = 1; i <= 6; i++) { await bl.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p.x - 20 * i, y: p.y }] }); await sleep(20); }
    await assert(await bl.ev(`!!document.querySelector('#tab-chats .row.swipe-ready')`), 'pendant le geste : « 🗄️ Archiver » apparaît à droite');
    await shot(bl, 'home-7-glisser.png');
    await bl.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
  await assert(await waitFor(bl, `!!state.archived['u:${c.user.id}'] && !(${rows}).includes('sami') && !!document.querySelector('.archive-row')`), 'glissé vers la gauche : sami est archivé (rangée « Archivées »)');
  await assert(await bl.ev(`!state.active`), 'et la discussion ne s\'est pas ouverte');
  await bl.ev(`$('.archive-row').click(); 0`);
  await waitFor(bl, `(${rows}).includes('sami')`);
  await assert(await bl.ev(`document.querySelector('#tab-chats .row:not(.archive-row)').dataset.swipeLabel === '📤 Désarchiver'`), 'dans « Archivées », le geste propose « 📤 Désarchiver »');
  await swipe('sami', 130);
  await assert(await waitFor(bl, `!state.archived['u:${c.user.id}'] && (${rows}).includes('sami') && (${rows}).length === 3`), 'glissé à nouveau : sami revient dans la liste');

  // ---- 📌 Épingler 3 discussions en haut ----
  const pinVia = async (key, label) => {
    await bl.ev(`openChatActions(convByKey('${key}')); 0`);
    await waitFor(bl, `$('#modal #rowTop')?.textContent === '${label}'`);
    await bl.ev(`$('#modal #rowTop').click(); 0`);
  };
  await assert(await bl.ev(`(${rows}).at(-1) === 'sami'`), 'avant : sami est en bas de la liste (message le plus ancien)');
  await pinVia(`u:${c.user.id}`, '📌 Épingler en haut');
  await assert(await waitFor(bl, `(${rows})[0] === 'sami' && !!document.querySelector('#tab-chats .row .top-icon') && $('#toast').textContent.includes('épinglé en haut')`), '« 📌 Épingler en haut » : sami monte tout en haut (avec 📌)');
  await pinVia(`u:${b.user.id}`, '📌 Épingler en haut');
  await assert(await waitFor(bl, `(${rows}).slice(0, 2).join() === 'omar,sami'`), 'omar épinglé ensuite : omar puis sami en haut');
  const sa3 = await sock(a.token);
  await call(sa3, 'group:create', { name: 'Sport', memberIds: [b.user.id] });
  await assert(await waitFor(bl, `(${rows}).length === 4`), '(nouveau groupe « Sport » : 4 discussions)');
  await assert(await bl.ev(`(${rows}).slice(0, 2).join() === 'omar,sami'`), 'les épinglées restent au-dessus du groupe le plus récent');
  await pinVia(`g:${gid}`, '📌 Épingler en haut');
  await assert(await waitFor(bl, `Object.keys(state.topConvs).length === 3 && (${rows}).slice(0, 3).join() === 'Famille,omar,sami'`), '3 discussions épinglées : Famille, omar, sami');
  await shot(bl, 'home-11-epingles.png');
  const sport = await bl.ev(`state.groups.find((g) => g.name === 'Sport').key`);
  await pinVia(sport, '📌 Épingler en haut');
  await assert(await waitFor(bl, `$('#toast').textContent.includes('3 discussions au maximum')`) && await bl.ev(`!state.topConvs['${sport}'] && (${rows})[3] === 'Sport'`), '4e : refusé, « Tu peux épingler 3 discussions au maximum »');
  await bl.ev(`closeModal(); 0`);
  const init2 = await call(sa3, 'init', {});
  await assert(Object.keys(init2.topConvs || {}).length === 3, 'enregistré sur le serveur : mêmes épinglées sur mes autres appareils');
  sa3.close();
  await bl.ev(`setArchived(convByKey('u:${c.user.id}'), true); 0`);
  await assert(await waitFor(bl, `!!state.archived['u:${c.user.id}'] && !state.topConvs['u:${c.user.id}']`), 'sami archivé : il n\'est plus épinglé');
  await bl.ev(`setArchived(convByKey('u:${c.user.id}'), false); 0`);
  await waitFor(bl, `!state.archived['u:${c.user.id}']`);
  await pinVia(`u:${b.user.id}`, '📌 Désépingler');
  await assert(await waitFor(bl, `!state.topConvs['u:${b.user.id}'] && (${rows})[0] === 'Famille'`), '« 📌 Désépingler » : omar reprend sa place normale');
  await pinVia(`g:${gid}`, '📌 Désépingler');
  await waitFor(bl, `!Object.keys(state.topConvs).length`);

  // ---- 📷 Statut tout de suite ----
  await bl.send('Page.setInterceptFileChooserDialog', { enabled: true });
  await assert(await bl.ev(shown('#statusCamBtn')), 'bouton 📷 en haut de l\'écran');
  await bl.ev(`$('#statusCamBtn').click(); 0`);
  await assert(await waitFor(bl, `!$('#statusComposer').classList.contains('hidden')`), '📷 : l\'écran « nouveau statut » s\'ouvre, avec le choix de la photo');
  await bl.ev(`closeComposer(); 0`);
  await bl.send('Page.setInterceptFileChooserDialog', { enabled: false });

  // ---- 🔵 Pastille « nouveau statut » ----
  await assert(await bl.ev(`$('#statusDot').classList.contains('hidden')`), 'pas de nouveau statut : pas de pastille sur ⭕ Statuts');
  const sb2 = await sock(b.token);
  await call(sb2, 'status:post', { text: 'Coucou tout le monde', bg: '#c62828' });
  sb2.close();
  await assert(await waitFor(bl, `!$('#statusDot').classList.contains('hidden') && $('#statusDot').title.includes('omar')`, 10000), 'omar publie un statut : pastille 🔵 sur ⭕ Statuts');
  await bl.ev(`$('#toast').style.visibility = 'hidden'; 0`); // (pour la capture)
  await shot(bl, 'home-8-statut.png');
  await bl.ev(`$('#toast').style.visibility = ''; 0`);
  await bl.ev(`document.querySelector('.tabs button[data-tab="status"]').click(); openStory('${b.user.id}'); 0`);
  await sleep(1500);
  await bl.ev(`closeStory(); 0`);
  await assert(await waitFor(bl, `$('#statusDot').classList.contains('hidden')`, 10000), 'lena regarde le statut : la pastille disparaît');
  await bl.ev(`document.querySelector('.tabs button[data-tab="chats"]').click(); 0`);

  // ---- 🎨 Couleur ----
  await bl.ev(`$('#themeBtn').click(); 0`);
  await assert(await waitFor(bl, `document.querySelectorAll('#modal .accent-opt').length === 5 && $('#accent-violet').classList.contains('on')`), '🎨 « Thème et couleur » : 5 couleurs, violet choisi');
  await bl.ev(`$('#accent-green').click(); 0`);
  await assert(await waitFor(bl, `document.documentElement.dataset.accent === 'green' && getComputedStyle(document.documentElement).getPropertyValue('--brand').trim() === '#1e9e6a' && $('#accent-green').classList.contains('on')`), 'vert choisi : Baro passe au vert tout de suite');
  await shot(bl, 'home-9-couleur.png');
  await bl.ev(`closeModal(); 0`);
  await shot(bl, 'home-10-vert.png');
  await bl.send('Page.reload', {});
  await waitFor(bl, ready, 15000);
  await assert(await bl.ev(`document.documentElement.dataset.accent === 'green' && getComputedStyle($('#newChatFab')).backgroundColor === 'rgb(30, 158, 106)'`), 'gardé après avoir rouvert Baro (bouton ＋ vert)');
  await bl.ev(`setAccent('violet'); 0`);
  await assert(await bl.ev(`!document.documentElement.dataset.accent && !localStorage.getItem('accent')`), 'retour au violet par défaut');

  // ---- 🔤 Taille du texte ----
  const fsz = (sel) => `parseFloat(getComputedStyle(document.querySelector('${sel}')).fontSize)`;
  await assert(await bl.ev(`${fsz('#tab-chats .row:not(.archive-row) .name')} === 15`), 'au départ : texte normal (15 px)');
  await bl.ev(`$('#menuBtn').click(); $('#settingsBtn').click(); 0`);
  await assert(await waitFor(bl, `$('#modal #textSizeBtn')?.textContent === '🔤 Taille du texte : normal'`), '⚙️ Paramètres : « 🔤 Taille du texte : normal »');
  await bl.ev(`$('#modal #textSizeBtn').click(); 0`);
  await assert(await waitFor(bl, `document.querySelectorAll('#modal .ts-opt').length === 4 && $('#ts-normal').classList.contains('on') && !!document.querySelector('#modal .ts-preview .bubble')`), '4 tailles (Petit, Normal, Grand, Très grand) avec un aperçu de messages');
  await bl.ev(`$('#ts-large').click(); 0`);
  await assert(await waitFor(bl, `document.documentElement.dataset.textSize === 'large' && ${fsz('#modal .ts-preview .bubble')} === 18 && $('#ts-large').classList.contains('on')`), '« Grand » : l\'aperçu grossit tout de suite (18 px)');
  await shot(bl, 'home-12-taille.png');
  await bl.ev(`closeModal(); 0`);
  await assert(await bl.ev(`${fsz('#tab-chats .row:not(.archive-row) .name')} === 18 && ${fsz('#tab-chats .row:not(.archive-row) .preview')} > 16`), 'la liste des discussions grossit aussi');
  await bl.send('Page.reload', {});
  await waitFor(bl, ready, 15000);
  await bl.ev(`openChat('u:${b.user.id}'); 0`);
  await assert(await waitFor(bl, `!!document.querySelector('#messages .bubble') && ${fsz('#messages .bubble')} === 18 && ${fsz('#msgInput')} === 18`), 'gardé après avoir rouvert Baro : messages et zone d\'écriture en grand');
  await shot(bl, 'home-13-grand.png');
  await bl.ev(`setTextSize('xlarge'); 0`);
  await assert(await waitFor(bl, `document.documentElement.dataset.textSize === 'xlarge' && ${fsz('#messages .bubble')} === 21 && ${fsz('#msgInput')} === 21 && localStorage.getItem('textSize') === 'xlarge'`), '« Très grand » : messages et zone d\'écriture à 21 px');
  await shot(bl, 'home-14-tres-grand.png');
  // 🔍 zoom avec deux doigts dans la discussion
  await bl.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  const mid = await bl.ev(`(() => { const r = $('#messages').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const pinchGesture = async (from, to) => {
    const pts = (d) => [{ x: mid.x - d / 2, y: mid.y, id: 1 }, { x: mid.x + d / 2, y: mid.y, id: 2 }];
    await bl.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(from) });
    for (let i = 1; i <= 10; i++) { await bl.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(from + ((to - from) * i) / 10) }); await sleep(20); }
    await bl.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await pinchGesture(200, 150);
  await assert(await waitFor(bl, `getTextSize() === 'large' && ${fsz('#messages .bubble')} === 18 && $('#toast').textContent === '🔤 Taille du texte : grand'`), '🔍 pincer avec deux doigts : le texte passe de « Très grand » à « Grand »');
  await pinchGesture(100, 300);
  await assert(await waitFor(bl, `getTextSize() === 'xlarge' && ${fsz('#messages .bubble')} === 21`), '🔍 écarter les doigts : retour à « Très grand » (pas plus loin)');
  await assert(await bl.ev(`!$('#modal') || $('#modal').classList.contains('hidden')`), 'le geste n\'ouvre pas le menu du message');
  // 🗣️ lire un message à voix haute (voix du téléphone simulée)
  await bl.ev(`window.__said = []; speechSynthesis.speak = (u) => { __said.push(u.text + '|' + u.lang); }; 0`);
  await assert(await bl.ev(`!document.querySelector('#messages .speak-btn')`), 'par défaut, pas de bouton 🔊 dans les bulles');
  await bl.ev(`openMessageActions(state.messages.find((m) => !m.system && m.from !== state.me.id)); 0`);
  await assert(await waitFor(bl, `!!$('#msgSpeak')`), 'menu du message : « 🔊 Lire à voix haute »');
  await bl.ev(`$('#msgSpeak').click(); 0`);
  await assert(await waitFor(bl, `__said.length === 1 && /^\\w+ a écrit : Salut lena !\\|fr-FR$/.test(__said[0])`), 'le message est lu en français : « omar a écrit : Salut lena ! »');
  await bl.ev(`openTextSize(); 0`);
  await waitFor(bl, `!!$('#readAloudToggle')`);
  await bl.ev(`$('#readAloudToggle').click(); closeModal(); 0`);
  await assert(await waitFor(bl, `localStorage.getItem('readAloud') === '1' && !!document.querySelector('#messages .bubble .speak-btn')`), 'option « 🔊 sur chaque message » : le bouton apparaît dans les bulles');
  await bl.ev(`document.querySelector('#messages .bubble .speak-btn').click(); 0`);
  await assert(await waitFor(bl, `__said.length === 2`), 'appui sur 🔊 : le message est lu');
  await shot(bl, 'home-15-voix-haute.png');
  await bl.ev(`setReadAloudBtn(false); 0`);
  await assert(await waitFor(bl, `!document.querySelector('#messages .speak-btn')`), 'option désactivée : plus de bouton 🔊');
  await bl.ev(`closeChat(); setTextSize('small'); 0`);
  await assert(await bl.ev(`${fsz('#tab-chats .row:not(.archive-row) .name')} < 14`), '« Petit » : texte plus petit');
  await bl.ev(`setTextSize('normal'); 0`);
  await assert(await bl.ev(`!document.documentElement.dataset.textSize && !localStorage.getItem('textSize') && ${fsz('#tab-chats .row:not(.archive-row) .name')} === 15`), 'retour à « Normal »');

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
