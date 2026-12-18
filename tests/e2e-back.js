// ⬅️ Bouton « retour » du téléphone : ferme ce qui est ouvert au lieu de quitter Baro (Edge headless, écran de téléphone)
// usage : node tests\e2e-back.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-back-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--window-size=400,700',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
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
const waitFor = async (b, expr, ms = 8000) => {
  for (let t = 0; t < ms; t += 100) { if (await b.ev(expr).catch(() => false)) return true; await sleep(100); }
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

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-back-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar');
  const sa = await sock(a.token), sb = await sock(b.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });

  const bl = await openBrowser();
  await bl.send('Page.navigate', { url: URL }); await sleep(800);
  await bl.ev(`localStorage.setItem('token', ${JSON.stringify(a.token)})`);
  await bl.send('Page.navigate', { url: URL });
  await assert(await waitFor(bl, ready, 15000), 'lena est connectée');
  const startIndex = (await bl.send('Page.getNavigationHistory')).currentIndex;

  // Appui sur le bouton « retour » du navigateur / du téléphone (vraie navigation dans l'historique)
  const pressBack = async () => {
    const h = await bl.send('Page.getNavigationHistory');
    await bl.send('Page.navigateToHistoryEntry', { entryId: h.entries[h.currentIndex - 1].id });
    await sleep(300);
  };
  // « Un retour maintenant quitterait Baro » : on est revenu à l'entrée de départ (pas de garde en haut)
  const wouldExit = async () => (await bl.send('Page.getNavigationHistory')).currentIndex === startIndex;
  const stillBaro = `!!state.me && !$('#app').classList.contains('hidden')`;
  const omarRow = `[...document.querySelectorAll('#tab-chats .row')].find((r) => r.querySelector('.name')?.textContent === 'omar')`;
  const inChat = `document.body.classList.contains('in-chat')`;

  await assert(await wouldExit(), 'rien d\'ouvert : un retour quitterait Baro (comme avant)');

  // ---- Discussion ouverte → retour = revenir à la liste ----
  await bl.ev(`${omarRow}.click(); 0`);
  await assert(await waitFor(bl, inChat), 'lena ouvre la discussion avec omar');
  await assert(await waitFor(bl, `history.state?.baroBack === 1`), '(une « garde » est ajoutée à l\'historique)');
  await pressBack();
  await assert(await waitFor(bl, `!${inChat} && ${stillBaro}`), '⬅️ retour : la discussion se ferme, on reste dans Baro (liste des discussions)');
  await assert(await wouldExit(), 'puis un nouveau retour quitterait Baro');

  // ---- Discussion + fenêtre : deux retours ----
  await bl.ev(`${omarRow}.click(); 0`);
  await waitFor(bl, inChat);
  await bl.ev(`$('#chatMenuBtn').click(); 0`);
  await assert(await waitFor(bl, `!$('#modal').classList.contains('hidden')`), 'fenêtre d\'options ouverte par-dessus la discussion');
  await pressBack();
  await assert(await waitFor(bl, `$('#modal').classList.contains('hidden')`) && await bl.ev(inChat), '⬅️ 1er retour : seule la fenêtre se ferme');
  await pressBack();
  await assert(await waitFor(bl, `!${inChat} && ${stillBaro}`), '⬅️ 2e retour : la discussion se ferme');

  // ---- Recherche dans la discussion ----
  await bl.ev(`${omarRow}.click(); 0`);
  await waitFor(bl, inChat);
  await bl.ev(`openSearch(); 0`);
  await assert(await waitFor(bl, `!$('#msgSearchBar').classList.contains('hidden')`), 'recherche ouverte');
  await pressBack();
  await assert(await waitFor(bl, `$('#msgSearchBar').classList.contains('hidden')`) && await bl.ev(inChat), '⬅️ retour : la recherche se ferme, la discussion reste');

  // ---- Vocal en cours : le retour ne le perd pas ----
  await bl.ev(`$('#composer').requestSubmit(); 0`);
  await assert(await waitFor(bl, `$('#composer').classList.contains('recording')`), 'lena enregistre un vocal');
  await pressBack();
  await assert(await waitFor(bl, `$('#toast').textContent.includes('Envoie (➤) ou supprime (🗑️)')`), '⬅️ retour pendant un vocal : message « Envoie ou supprime d\'abord ton vocal »');
  await assert(await bl.ev(`$('#composer').classList.contains('recording') && ${inChat}`), 'le vocal continue, rien n\'est perdu');
  await bl.ev(`$('#recCancel').click(); 0`);
  await waitFor(bl, `!$('#composer').classList.contains('recording')`);
  await pressBack();
  await assert(await waitFor(bl, `!${inChat} && ${stillBaro}`), 'vocal supprimé : le retour ferme la discussion');

  // ---- Fermer avec le bouton ← de l'appli : la garde disparaît aussi ----
  await bl.ev(`${omarRow}.click(); 0`);
  await waitFor(bl, inChat);
  await waitFor(bl, `history.state?.baroBack === 1`);
  await bl.ev(`$('#backBtn').click(); 0`);
  await assert(await waitFor(bl, `!${inChat}`), 'discussion fermée avec ← de l\'appli');
  await sleep(300);
  await assert(await wouldExit(), 'et un retour quitterait Baro (pas de retour « pour rien »)');

  // ---- Photo de profil en grand ----
  await bl.ev(`openPhotoViewer('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', 'omar'); 0`);
  await assert(await waitFor(bl, `!!$('#photoViewer')`), 'photo de profil en grand');
  await pressBack();
  await assert(await waitFor(bl, `!$('#photoViewer')`) && await bl.ev(stillBaro), '⬅️ retour : la photo se ferme');

  // ---- Menu ⋮ ----
  await bl.ev(`$('#menuBtn').click(); 0`);
  await assert(await waitFor(bl, `!$('#menu').classList.contains('hidden')`), 'menu ⋮ ouvert');
  await pressBack();
  await assert(await waitFor(bl, `$('#menu').classList.contains('hidden')`) && await bl.ev(stillBaro), '⬅️ retour : le menu se ferme');

  // ---- Onglets : Amis → Discussions ----
  await bl.ev(`document.querySelector('.tabs button[data-tab="friends"]').click(); 0`);
  await assert(await waitFor(bl, `!$('#tab-friends').classList.contains('hidden')`), 'onglet « Amis »');
  await pressBack();
  await assert(await waitFor(bl, `!$('#tab-chats').classList.contains('hidden') && $('#tab-friends').classList.contains('hidden')`), '⬅️ retour : revient à l\'onglet « Discussions »');
  await assert(await wouldExit(), 'sur « Discussions », un retour quitterait Baro');

  // ---- Statut en cours d'écriture : on demande avant de l'abandonner ----
  await bl.ev(`openComposer(); $('#composeText').value = 'Mon statut'; 0`);
  await assert(await waitFor(bl, `!$('#statusComposer').classList.contains('hidden')`), 'écriture d\'un statut');
  await bl.ev(`window.__asked = 0; window.confirm = () => { window.__asked++; return false; }; 0`);
  await pressBack();
  await assert(await waitFor(bl, `window.__asked === 1`) && await bl.ev(`!$('#statusComposer').classList.contains('hidden')`), '⬅️ retour : « Abandonner ce statut ? » → Non : le statut reste');
  await bl.ev(`window.confirm = () => true; 0`);
  await pressBack();
  await assert(await waitFor(bl, `$('#statusComposer').classList.contains('hidden')`), '→ Oui : le statut est abandonné');

  // ---- Plusieurs couches d'affilée, puis on peut quitter ----
  await bl.ev(`document.querySelector('.tabs button[data-tab="status"]').click(); 0`);
  await bl.ev(`document.querySelector('.tabs button[data-tab="chats"]').click(); 0`);
  await bl.ev(`${omarRow}.click(); 0`);
  await waitFor(bl, inChat);
  await bl.ev(`$('#chatMenuBtn').click(); 0`);
  await waitFor(bl, `!$('#modal').classList.contains('hidden')`);
  await pressBack(); await pressBack();
  await assert(await waitFor(bl, `!${inChat} && $('#modal').classList.contains('hidden')`) && await wouldExit(), 'fenêtre puis discussion fermées, puis retour = quitter');

  // ---- Fermer puis rouvrir très vite (le bug : Baro quittait sa propre page) ----
  const pageId = await bl.ev(`window.__page = Math.random(); window.__page`);
  for (let i = 0; i < 5; i++) {
    // onglet Amis → Discussions, et aussitôt la photo de profil en grand, puis on la ferme avec ✕
    await bl.ev(`document.querySelector('.tabs button[data-tab="friends"]').click(); 0`);
    await sleep(50);
    await bl.ev(`document.querySelector('.tabs button[data-tab="chats"]').click(); openPhotoViewer('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', 'omar'); 0`);
    await sleep(30 * i);
    await bl.ev(`closePhotoViewer(); 0`);
    await sleep(30);
    // fenêtre ouverte puis fermée, puis rouverte aussitôt
    await bl.ev(`$('#menuBtn').click(); $('#settingsBtn').click(); 0`);
    await bl.ev(`closeModal(); $('#menuBtn').click(); 0`);
    await bl.ev(`document.body.click(); 0`);
  }
  await sleep(2000);
  await assert(await bl.ev(`window.__page`) === pageId && await bl.ev(stillBaro), 'fermer / rouvrir très vite 5 fois : Baro ne quitte pas sa page');
  await assert(await wouldExit(), 'tout est fermé : un retour quitterait Baro (aucune garde en trop)');
  await bl.ev(`openPhotoViewer('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', 'omar'); 0`);
  await waitFor(bl, `history.state?.baroBack === 1`);
  await pressBack();
  await assert(await waitFor(bl, `!$('#photoViewer')`) && await bl.ev(`window.__page`) === pageId, 'et le bouton retour marche toujours normalement');

  for (const s of [sa, sb]) s.close();
  console.log('\nTOUT PASSE (bouton retour)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
