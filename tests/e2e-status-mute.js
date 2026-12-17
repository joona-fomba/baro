// Masquer les statuts d'un ami : section « Masqués », appui long, bouton 🔕 du lecteur (Edge headless)
// usage : node tests\e2e-status-mute.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-smute-'));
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
// Les sections de l'onglet Statuts, dans l'ordre : [titre ou nom, …]
const layout = `[...$('#tab-status').children].map((e) => e.tagName === 'H3' ? '#' + e.textContent : e.id === 'mutedToggle' ? '#' + e.textContent : e.dataset.user ? e.querySelector('.name').textContent : null).filter(Boolean).join(' | ')`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-smute-data-'));
  await startServer({});
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami'), x = await reg('zoe');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token), sx = await sock(x.token);
  for (const [s2, u2] of [[sb, b], [sc, c]]) {
    await call(sa, 'friend:request', { userId: u2.user.id });
    await call(s2, 'friend:request', { userId: a.user.id });
  }
  await call(sb, 'status:post', { text: 'Statut de omar', bg: '#c62828' });
  await call(sc, 'status:post', { text: 'Statut de sami', bg: '#1565c0' });
  await call(sa, 'status:post', { text: 'Statut de lena', bg: '#2e7d32' });

  const bl = await login(a.token);
  await bl.ev(`document.querySelector('[data-tab="status"]')?.click(); 0`);
  await assert(await waitFor(bl, `${layout} === '#Récents | omar | sami'`), 'au départ : omar et sami dans « Récents »');
  await assert(await bl.ev(`$('.status-tip')?.textContent.includes('appui long')`), 'astuce « appui long » affichée');

  // ---- Appui long sur omar : « Masquer les statuts de omar » ----
  await bl.ev(`$('#tab-status [data-user="${b.user.id}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); 0`);
  await assert(await waitFor(bl, `!$('#modal').classList.contains('hidden') && $('#statusMuteRow')?.textContent === '🔕 Masquer les statuts de omar'`), 'appui long : « 🔕 Masquer les statuts de omar »');
  await assert(await bl.ev(`$('#modalCard .sheet-note').textContent.includes('ne sera pas prévenu')`), '« omar ne sera pas prévenu »');
  await shot(bl, 'statut-masquer-menu.png');
  await bl.ev(`$('#statusMuteRow').click(); 0`);
  await assert(await waitFor(bl, `$('#toast').textContent === 'Statuts de omar masqués'`), 'toast « Statuts de omar masqués »');
  await assert(await waitFor(bl, `$('#statusMuteRow')?.textContent === '🔔 Afficher à nouveau les statuts de omar'`), 'le menu propose ensuite de réafficher');
  await bl.ev(`closeModal(); 0`);
  await assert(await waitFor(bl, `${layout} === '#Récents | sami | #🔕 Masqués (1) ▾'`), 'omar passe dans « Masqués (1) », replié');

  // Nouveau statut d'omar : reste masqué
  await call(sb, 'status:post', { text: 'Encore omar', bg: '#ef6c00' });
  await assert(await waitFor(bl, `state.statusGroups.find((g) => g.user.username === 'omar')?.items.length === 2`), 'nouveau statut d\'omar reçu');
  await assert(await bl.ev(`${layout} === '#Récents | sami | #🔕 Masqués (1) ▾'`), 'il reste dans « Masqués »');

  // Déplier : omar en grisé ; on peut encore le regarder
  await bl.ev(`$('#mutedToggle').click(); 0`);
  await assert(await waitFor(bl, `${layout} === '#Récents | sami | #🔕 Masqués (1) ▴ | omar'`), 'déplié : omar visible sous « Masqués »');
  await assert(await bl.ev(`$('#tab-status [data-user="${b.user.id}"]').classList.contains('status-muted')`), 'omar en grisé');
  await shot(bl, 'statut-masques.png');
  await bl.ev(`$('#tab-status [data-user="${b.user.id}"]').click(); 0`);
  await assert(await waitFor(bl, `!$('#statusViewer').classList.contains('hidden') && story.userId === '${b.user.id}'`), 'un statut masqué s\'ouvre quand même');
  await assert(await bl.ev(`!$('#storyMute').classList.contains('hidden') && $('#storyMute').textContent === '🔔'`), 'dans le lecteur : bouton 🔔 (réafficher)');

  // ---- Bouton du lecteur : réafficher omar ----
  await bl.ev(`$('#storyMute').click(); 0`);
  await assert(await waitFor(bl, `$('#toast').textContent === 'Statuts de omar à nouveau affichés' && $('#storyMute').textContent === '🔕'`), 'réaffiché depuis le lecteur (bouton devient 🔕)');
  await bl.ev(`$('#storyClose').click(); 0`);
  await assert(await waitFor(bl, `!${layout}.includes('Masqués') && ${layout}.includes('omar')`), 'omar revient dans la liste normale');

  // Pas de bouton 🔕 sur mon propre statut
  await bl.ev(`openStory(state.me.id); 0`);
  await assert(await waitFor(bl, `!$('#statusViewer').classList.contains('hidden')`) && await bl.ev(`$('#storyMute').classList.contains('hidden')`), 'pas de 🔕 sur mon propre statut');
  await bl.ev(`$('#storyClose').click(); 0`);

  // ---- Bouton 🔕 du lecteur sur sami ----
  await bl.ev(`openStory('${c.user.id}'); 0`);
  await waitFor(bl, `!$('#statusViewer').classList.contains('hidden')`);
  await bl.ev(`$('#storyMute').click(); 0`);
  await assert(await waitFor(bl, `$('#toast').textContent === 'Statuts de sami masqués'`), 'sami masqué depuis le lecteur');
  await bl.ev(`$('#storyClose').click(); 0`);

  // ---- Fiche de l'ami (onglet Amis ⋯) ----
  await bl.ev(`openUserSheet(friend('${c.user.id}')); 0`);
  await assert(await waitFor(bl, `$('#statusMuteRow')?.textContent === '🔔 Afficher à nouveau les statuts de sami'`), 'fiche de sami : « Afficher à nouveau les statuts »');
  await bl.ev(`$('#statusMuteRow').click(); 0`);
  await assert(await waitFor(bl, `$('#statusMuteRow')?.textContent === '🔕 Masquer les statuts de sami'`), 'fiche de sami : le bouton change après l\'appui');
  await bl.ev(`$('#statusMuteRow').click(); 0`);
  await waitFor(bl, `$('#statusMuteRow')?.textContent.startsWith('🔔')`);
  await bl.ev(`closeModal(); 0`);

  // ---- Enregistré sur le serveur (autres appareils), invisible pour l'ami ----
  const mine = await call(sa, 'statuses:get');
  await assert(mine.muted.length === 1 && mine.muted[0] === c.user.id, 'liste enregistrée sur le serveur (autres appareils)');
  const forSami = await call(sc, 'statuses:get');
  await assert(forSami.muted.length === 0 && forSami.groups.some((g) => g.user.id === a.user.id), 'sami n\'en sait rien et voit toujours les statuts de lena');
  await assert((await call(sa, 'status:mute', { userId: x.user.id, muted: true })).error, 'impossible de masquer un non-ami');
  await assert((await call(sx, 'status:mute', { userId: 'nimporte', muted: true })).error, 'utilisateur inconnu refusé');

  // Un autre appareil de lena se met à jour
  await bl.send('Page.reload');
  await waitFor(bl, `typeof state !== 'undefined' && !!state.me && state.statusGroups.length > 0`, 15000);
  await assert(await bl.ev(`isStatusMuted('${c.user.id}') && !isStatusMuted('${b.user.id}')`), 'après rechargement : sami toujours masqué, omar non');

  // Compte supprimé : retiré de la liste
  await call(sc, 'account:delete', {});
  let ok = false;
  for (let i = 0; i < 25 && !ok; i++) { await sleep(200); try { ok = !(readDb().users.find((u) => u.id === a.user.id).statusMuted || []).length; } catch {} }
  await assert(ok, 'compte supprimé : retiré des masqués');

  for (const s of [sa, sb, sx]) s.close();
  console.log('\nTOUT PASSE (masquer les statuts)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); await cleanup(); process.exit(1); });
