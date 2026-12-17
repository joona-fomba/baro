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

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-svoice-data-'));
  await startServer({});
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar');
  const sa = await sock(a.token), sb = await sock(b.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });
  const list = async (s) => (await call(s, 'statuses:get')).groups || [];

  // ---- Le serveur refuse ce qui n'est pas un vrai fichier son ----
  const fake = 'data:audio/webm;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');
  const err = async (p) => (await call(sa, 'status:post', p)).error || '';
  await assert(/Enregistrement invalide/.test(await err({ audio: fake, d: 3 })), 'faux fichier son refusé');
  await assert(/Enregistrement invalide/.test(await err({ audio: 'data:text/html;base64,PGh0bWw+', d: 3 })), 'mauvais type refusé');
  await assert(/trop long/.test(await err({ audio: fake, d: 90 })), 'vocal de 90 s refusé (60 s max)');
  await assert(/trop long/.test(await err({ audio: fake })), 'durée manquante refusée');
  await assert(/OU un vocal/.test(await err({ audio: fake, image: 'data:image/png;base64,AAAA', d: 3 })), 'photo + vocal ensemble refusés');
  await assert(fs.readdirSync(path.join(dataDir, 'uploads')).length === 0, 'aucun fichier gardé après les refus');

  // ---- Lena enregistre un statut vocal (micro simulé) ----
  const br = await openBrowser();
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(a.token)})`);
  await br.send('Page.navigate', { url: URL });
  await assert(await waitFor(br, `typeof state !== 'undefined' && !!state.me && !$('#app').classList.contains('hidden')`), 'lena connectée');
  await br.ev(`openComposer(); 0`);
  await assert((await br.ev(`$('#composeMic').title`)) === 'Enregistrer un statut vocal', 'bouton 🎤 dans « nouveau statut »');

  // Annuler pendant l'enregistrement : le micro s'éteint
  await br.ev(`$('#composeMic').click(); 0`);
  await assert(await waitFor(br, `!!composer.rec && !$('#composeVoice').classList.contains('hidden') && !!$('#composeRecTime')`), 'enregistrement lancé (compteur visible)');
  await br.ev(`window.__s = composer.rec.stream; [...$('#composeVoice').querySelectorAll('button')].find((x) => x.textContent.includes('Annuler')).click(); 0`);
  await sleep(300);
  await assert(await br.ev(`!composer.rec && !composer.audio && $('#composeVoice').classList.contains('hidden') && window.__s.getTracks().every((t) => t.readyState === 'ended')`), 'annuler : micro éteint, rien gardé');

  // Trop court
  await br.ev(`$('#composeMic').click(); 0`);
  await waitFor(br, `!!$('#composeRecStop')`);
  await br.ev(`$('#composeRecStop').click(); 0`);
  await assert(await waitFor(br, `!composer.rec && !composer.audio && $('#toast').textContent.includes('Trop court')`), 'moins d\'1 s : « Trop court »');

  // Le vrai enregistrement
  await br.ev(`$('#composeColor').click(); $('#composeColor').click(); 0`); // 3e couleur
  await br.ev(`$('#composeMic').click(); 0`);
  await waitFor(br, `!!$('#composeRecStop')`);
  await sleep(1200);
  await assert(/^0:0[12] \/ 1:00$/.test(await br.ev(`$('#composeRecTime').textContent`)), 'le compteur avance (… / 1:00)');
  await br.ev(`$('#composePublish').click(); 0`);
  await assert(await waitFor(br, `$('#toast').textContent.includes("Termine d'abord")`), 'publier pendant l\'enregistrement : « Termine d\'abord »');
  await shot(br, 'statut-vocal-enregistrement.png');
  await sleep(1500);
  await br.ev(`$('#composeRecStop').click(); 0`);
  await assert(await waitFor(br, `!!composer.audio && !!$('#composeVoice audio')`), 'aperçu à réécouter');
  await assert(await br.ev(`$('#composeVoice').textContent.includes('🔄 Recommencer') && $('#composeVoice').textContent.includes('🗑 Supprimer')`), 'boutons « Recommencer » et « Supprimer »');
  await assert(await waitFor(br, `$('#composeVoice audio').readyState >= 1`), 'l\'aperçu se charge');
  await br.ev(`$('#composeText').value = 'Écoutez ça !'; 0`);
  await shot(br, 'statut-vocal-apercu.png');
  await br.ev(`$('#composePublish').click(); 0`);
  await assert(await waitFor(br, `$('#statusComposer').classList.contains('hidden')`, 20000), 'statut vocal publié');

  const item = (await list(sa)).find((g) => g.user.id === a.user.id)?.items[0];
  await assert(item && /\.weba$/.test(item.audio) && item.d >= 2.3 && item.d <= 4.5 && item.text === 'Écoutez ça !' && item.bg === '#c62828' && !item.image && !item.video, `serveur : son + durée (${item?.d} s) + légende + couleur`);
  await assert(fs.statSync(upl(item.audio)).size > 2000, 'fichier son enregistré');
  const r206 = await fetch(URL + item.audio, { headers: { Range: 'bytes=0-99' } });
  await assert(r206.status === 206 && (r206.headers.get('content-type') || '').startsWith('audio/webm'), 'le son se lit en streaming (206, audio/webm)');

  // ---- Omar écoute ----
  const br2 = await openBrowser();
  await br2.send('Page.navigate', { url: URL }); await sleep(800);
  await br2.ev(`localStorage.setItem('token', ${JSON.stringify(b.token)})`);
  await br2.send('Page.navigate', { url: URL });
  await assert(await waitFor(br2, `typeof state !== 'undefined' && !!state.me && state.statusGroups?.some((g) => g.user.username === 'lena')`), 'omar voit le statut de lena');
  await br2.ev(`openStory(state.statusGroups.find((g) => g.user.username === 'lena').user.id); 0`);
  await assert(await waitFor(br2, `!!$('#storyContent audio') && $('#storyContent audio').currentTime > 0.3`), 'le vocal se lance tout seul');
  await assert(await br2.ev(`$('#storyContent .story-voice').classList.contains('playing') && $('#storyContent').textContent.includes('Statut vocal') && $('#storyContent').textContent.includes('Écoutez ça !')`), '🎤 qui pulse + « Statut vocal » + légende');
  await assert((await br2.ev(`getComputedStyle($('#statusViewer')).backgroundColor`)) === 'rgb(198, 40, 40)', 'fond de la couleur choisie');
  const w1 = parseFloat(await br2.ev(`$('#storyBars span').style.width`));
  await shot(br2, 'statut-vocal-ecoute.png');
  await assert(w1 > 5 && w1 < 100, 'la barre avance avec le son (' + Math.round(w1) + ' %)');
  await assert(await br2.ev(`!$('#storySound').classList.contains('hidden')`), 'bouton 🔊/🔇 visible');
  await assert(await waitFor(br2, `$('#statusViewer').classList.contains('hidden')`, 9000), 'à la fin du vocal, le statut se ferme tout seul');
  await assert(await br2.ev(`!$('#storyContent audio')`), 'plus de son en fond');
  await sleep(600);
  await assert(((await list(sa)).find((g) => g.user.id === a.user.id).items[0].views) === 1, 'lena voit « vu par 1 ami »');

  // Son bloqué par le navigateur : bouton « Appuie pour écouter »
  await br2.ev(`window.__play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { HTMLMediaElement.prototype.play = window.__play; return Promise.reject(new DOMException('x', 'NotAllowedError')); }; openStory(state.statusGroups.find((g) => g.user.username === 'lena').user.id); 0`);
  await assert(await waitFor(br2, `!!$('#storyContent .story-listen') && !$('#storyContent .story-listen').classList.contains('hidden')`), 'son bloqué : bouton « ▶ Appuie pour écouter »');
  await assert(await br2.ev(`!$('#storyContent audio').muted`), 'le vocal n\'est pas mis en muet');
  await br2.ev(`$('#storyContent .story-listen').click(); 0`);
  await assert(await waitFor(br2, `$('#storyContent audio') && $('#storyContent audio').currentTime > 0.2`), 'après l\'appui : le vocal se lit');
  await br2.ev(`$('#storyClose').click(); 0`);

  // ---- Fermer la fenêtre pendant l'enregistrement : micro éteint ----
  await br.ev(`openComposer(); $('#composeMic').click(); 0`);
  await waitFor(br, `!!composer.rec`);
  await br.ev(`window.__s = composer.rec.stream; $('#composeClose').click(); 0`);
  await sleep(300);
  await assert(await br.ev(`!composer.rec && window.__s.getTracks().every((t) => t.readyState === 'ended')`), 'fermer ✕ pendant l\'enregistrement : micro éteint');

  // ---- Suppression : le fichier part aussi ----
  await assert(!(await call(sa, 'status:delete', { id: item.id })).error, 'lena supprime son statut');
  await sleep(300);
  await assert(!fs.existsSync(upl(item.audio)), 'fichier son effacé du serveur');

  for (const s of [sa, sb]) s.close();
  console.log('\nTOUT PASSE (statuts vocaux)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); await cleanup(); process.exit(1); });

