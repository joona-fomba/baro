// ⚙️ Paramètres (menu ⋮) : ouvrir sur mon téléphone, tester les appels, changer ma photo, se déconnecter, supprimer mon compte — Edge headless
// usage : node tests\e2e-settings.js <dossier chat-app>
const APP = process.argv[2];
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-settings-'));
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
  for (let t = 0; t < ms; t += 150) { if (await b.ev(expr).catch(() => false)) return true; await sleep(150); }
  return false;
};
const startServer = async () => {
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000' };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);
};
const ready = `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`;
const login = async (br, token) => {
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(token)})`);
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, ready, 15000);
};
const title = `$('#modal').classList.contains('hidden') ? '' : $('#modalCard h2').textContent`;
const openSettings = async (br) => {
  await br.ev(`$('#menuBtn').click(); 0`);
  await waitFor(br, `!$('#menu').classList.contains('hidden')`);
  await br.ev(`$('#settingsBtn').click(); 0`);
  return waitFor(br, `${title} === '⚙️ Paramètres'`);
};

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-settings-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena');
  const bl = await openBrowser();
  await login(bl, a.token);

  // ---- Le menu ⋮ : « ⚙️ Paramètres » remplace les 5 boutons ----
  await bl.ev(`$('#menuBtn').click(); 0`);
  await waitFor(bl, `!$('#menu').classList.contains('hidden')`);
  const menu = await bl.ev(`[...document.querySelectorAll('#menu button')].filter((b) => !b.classList.contains('hidden')).map((b) => b.textContent.trim())`);
  await assert(menu.includes('⚙️ Paramètres'), `le menu ⋮ contient « ⚙️ Paramètres » (${menu.join(' / ')})`);
  await assert(!menu.some((t) => /téléphone|Tester les appels|Changer ma photo|Se déconnecter|Supprimer mon compte/.test(t)), 'les 5 actions ne sont plus en vrac dans le menu');
  await bl.ev(`document.body.click(); 0`);

  // ---- La liste Paramètres ----
  await assert(await openSettings(bl), 'toucher « ⚙️ Paramètres » ouvre la fenêtre « ⚙️ Paramètres »');
  await assert(await bl.ev(`$('#menu').classList.contains('hidden')`), 'le menu ⋮ se referme');
  const list = await bl.ev(`[...document.querySelectorAll('.settings-list button')].map((b) => b.textContent)`);
  await assert(JSON.stringify(list) === JSON.stringify(['🌍 Langue : Français', '📱 Ouvrir sur mon téléphone', '📶 Tester les appels', '📊 Économie de données', '🔤 Taille du texte : normal', "🖼️ Fond d'écran des discussions", '🔔 Notifications', '🎵 Sonneries et sons', '🗓️ Disponibilité (Occupé, En réunion)', '📷 Changer la photo de profil', '🚪 Se déconnecter', '🗑️ Supprimer mon compte']), `les 12 actions, dans l'ordre (${list.join(' / ')})`);
  await assert(await bl.ev(`$('#deleteAccount').classList.contains('danger') && getComputedStyle($('#deleteAccount')).color !== getComputedStyle($('#logoutBtn')).color`), '« Supprimer mon compte » est en rouge');
  await shot(bl, 'parametres.png');

  // ---- 📱 Ouvrir sur mon téléphone ----
  await bl.ev(`$('#phoneBtn').click(); 0`);
  await assert(await waitFor(bl, `${title} === 'Ouvrir sur mon téléphone'`), '📱 → la fenêtre « Ouvrir sur mon téléphone »');
  await bl.ev(`closeModal(); 0`);

  // ---- 📶 Tester les appels ----
  await openSettings(bl);
  await bl.ev(`$('#testCallsBtn').click(); 0`);
  await assert(await waitFor(bl, `${title} === 'Tester les appels'`), '📶 → la fenêtre « Tester les appels »');
  await bl.ev(`closeModal(); 0`);

  // ---- 📷 Changer ma photo (vrai choix de fichier) ----
  const png = await bl.ev(`(() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.fillStyle = '#e91e63'; x.fillRect(0, 0, 64, 64); return c.toDataURL('image/png'); })()`);
  const pngFile = path.join(dataDir, 'photo.png');
  fs.writeFileSync(pngFile, Buffer.from(png.split(',')[1], 'base64'));
  const before = await bl.ev(`state.me.avatar || ''`);
  await openSettings(bl);
  await bl.ev(`$('#changeAvatar').click(); 0`);
  await assert(await waitFor(bl, `$('#modal').classList.contains('hidden')`), '📷 → la fenêtre se ferme pour choisir une photo');
  const { root } = await bl.send('DOM.getDocument');
  const { nodeId } = await bl.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#fileInput' });
  await bl.send('DOM.setFileInputFiles', { nodeId, files: [pngFile] });
  await assert(await waitFor(bl, `!!state.me.avatar && state.me.avatar !== ${JSON.stringify(before)}`, 15000), '📷 → la nouvelle photo de profil est enregistrée');
  await assert(await waitFor(bl, `document.body.textContent.includes('Photo de profil mise à jour')`), '« Photo de profil mise à jour »');

  // ---- Retour du téléphone : ferme la fenêtre Paramètres sans quitter Baro ----
  await openSettings(bl);
  const hist = await bl.send('Page.getNavigationHistory');
  if (hist.currentIndex > 0) {
    await bl.send('Page.navigateToHistoryEntry', { entryId: hist.entries[hist.currentIndex - 1].id });
    await assert(await waitFor(bl, `$('#modal').classList.contains('hidden') && !$('#app').classList.contains('hidden')`), 'bouton retour : la fenêtre Paramètres se ferme, on reste dans Baro');
  }

  // ---- 🚪 Se déconnecter ----
  await openSettings(bl);
  await bl.ev(`$('#logoutBtn').click(); 0`);
  await assert(await waitFor(bl, `$('#app').classList.contains('hidden') && !localStorage.getItem('token')`), '🚪 → déconnecté, retour à l\'écran de connexion');

  // ---- 🗑️ Supprimer mon compte ----
  const b2 = await reg('omar');
  await login(bl, b2.token);
  await openSettings(bl);
  await bl.ev(`window.confirm = () => false; $('#deleteAccount').click(); 0`);
  await sleep(800);
  await assert(await bl.ev(`!!state.me && !$('#app').classList.contains('hidden')`), '🗑️ puis « Annuler » : le compte est gardé');
  await openSettings(bl);
  await bl.ev(`window.confirm = () => true; $('#deleteAccount').click(); 0`);
  await assert(await waitFor(bl, `$('#app').classList.contains('hidden') && document.body.textContent.includes('Ton compte a été supprimé')`), '🗑️ puis « OK » : compte supprimé');
  const relog = await fetch(URL + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'omar', password: 'secret-omar' }) });
  await assert(!relog.ok, 'le compte supprimé ne peut plus se connecter');

  console.log('\nTOUT PASSE (paramètres)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
