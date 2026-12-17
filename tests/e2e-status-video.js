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
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-svid-data-'));
  await startServer({});
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('zoe');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });
  const list = async (s) => (await call(s, 'statuses:get')).groups || [];
  await assert((await list(sb)).length === 0, 'au départ : aucun statut');

  // ---- Le serveur refuse ce qui n'est pas une vraie vidéo ----
  const fake = 'data:video/mp4;base64,' + Buffer.from('<html>pas une video</html>').toString('base64');
  await assert(/Vidéo invalide/.test((await call(sa, 'status:post', { video: fake, d: 3 })).error || ''), 'faux fichier vidéo refusé');
  await assert(/trop longue/.test((await call(sa, 'status:post', { video: fake, d: 120 })).error || ''), 'vidéo de 2 min refusée (60 s max)');
  await assert(/trop longue/.test((await call(sa, 'status:post', { video: fake })).error || ''), 'durée manquante refusée');
  await assert(/OU une vidéo/.test((await call(sa, 'status:post', { video: fake, image: 'data:image/png;base64,AAAA', d: 3 })).error || ''), 'photo + vidéo ensemble refusées');
  const htmlAsWebm = 'data:video/webm;base64,' + Buffer.from('ftypisomxxxxxxxx').toString('base64');
  await assert(/Vidéo invalide/.test((await call(sa, 'status:post', { video: htmlAsWebm, d: 3 })).error || ''), 'contenu qui ne correspond pas au type refusé');
  await assert(fs.readdirSync(path.join(dataDir, 'uploads')).length === 0, 'aucun fichier gardé après les refus');

  // ---- Lena publie un statut vidéo depuis l'appli ----
  const br = await openBrowser();
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(a.token)})`);
  await br.send('Page.navigate', { url: URL });
  await assert(await waitFor(br, `typeof state !== 'undefined' && !!state.me && !$('#app').classList.contains('hidden')`), 'lena connectée');
  // Fabrique une petite vidéo de 2,5 s (avec du son) dans le navigateur
  const clipB64 = await br.ev(`(async () => {
    const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
    const ctx = cv.getContext('2d'); const st = cv.captureStream(25);
    const ac = new AudioContext(); const osc = ac.createOscillator(); const dst = ac.createMediaStreamDestination(); osc.connect(dst); osc.start();
    dst.stream.getAudioTracks().forEach((t) => st.addTrack(t));
    const rec = new MediaRecorder(st, { mimeType: 'video/webm;codecs=vp8,opus' }); const ch = [];
    rec.ondataavailable = (e) => ch.push(e.data);
    let f = 0; const iv = setInterval(() => { ctx.fillStyle = 'hsl(' + (f * 12) % 360 + ',80%,50%)'; ctx.fillRect(0, 0, 320, 240); ctx.fillStyle = '#fff'; ctx.font = '40px sans-serif'; ctx.fillText('Baro ' + f++, 60, 130); }, 40);
    rec.start(200); await new Promise((r) => setTimeout(r, 2500)); rec.stop(); await new Promise((r) => (rec.onstop = r)); clearInterval(iv); ac.close();
    const buf = new Uint8Array(await new Blob(ch).arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 8192) s += String.fromCharCode(...buf.subarray(i, i + 8192)); return btoa(s);
  })()`);
  const clipDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-clip-'));
  const clip = path.join(clipDir, 'mon-clip.webm');
  fs.writeFileSync(clip, Buffer.from(clipB64, 'base64'));
  await assert(fs.statSync(clip).size > 1000, 'petite vidéo de test créée');

  await br.ev(`$('[data-tab="status"], #tabs [data-tab="status"]')?.click?.(); openComposer(); 0`);
  await assert(await waitFor(br, `!$('#statusComposer').classList.contains('hidden')`), 'fenêtre « nouveau statut » ouverte');
  await assert((await br.ev(`$('#composePhoto').title`)).includes('vidéo'), 'bouton « photo ou vidéo »');
  await br.ev(`$('#composePhoto').click(); 0`);
  const { root } = await br.send('DOM.getDocument', {});
  const { nodeId } = await br.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#mediaInput' });
  await br.send('DOM.setFileInputFiles', { nodeId, files: [clip] });
  await assert(await waitFor(br, `!$('#composeVideo').classList.contains('hidden') && $('#composeVideo').readyState >= 2`), 'aperçu de la vidéo dans la fenêtre');
  await assert(await br.ev(`$('#composeNote').textContent.startsWith('🎬 0:02') || $('#composeNote').textContent.startsWith('🎬 0:03')`), 'durée affichée : ' + (await br.ev(`$('#composeNote').textContent`)));
  await br.ev(`$('#composeText').value = 'Mon premier statut vidéo'; 0`);
  await shot(br, 'statut-video-creation.png');
  await br.ev(`$('#composePublish').click(); 0`);
  await assert(await waitFor(br, `$('#statusComposer').classList.contains('hidden')`, 20000), 'statut vidéo publié (fenêtre fermée)');
  await assert(await br.ev(`$('#composeVideo').paused && !$('#composeVideo').getAttribute('src')`), 'la vidéo d\'aperçu est arrêtée');

  const mine = (await list(sa)).find((g) => g.user.id === a.user.id);
  const item = mine?.items[0];
  await assert(item && /\.webm$/.test(item.video) && /\.jpg$/.test(item.poster || '') && item.d >= 2 && item.d <= 3.5 && item.text === 'Mon premier statut vidéo', 'serveur : vidéo + miniature + durée + légende');
  await assert(fs.existsSync(upl(item.video)) && fs.existsSync(upl(item.poster)), 'fichiers enregistrés');
  const r206 = await fetch(URL + item.video, { headers: { Range: 'bytes=0-99' } });
  await assert(r206.status === 206 && (r206.headers.get('content-type') || '').startsWith('video/webm'), 'la vidéo se lit en streaming (206, video/webm)');
  await assert(!(await list(sc)).some((g) => g.user.id === a.user.id), 'zoe (pas amie) ne voit pas le statut');

  // ---- Omar regarde le statut ----
  const br2 = await openBrowser();
  await br2.send('Page.navigate', { url: URL }); await sleep(800);
  await br2.ev(`localStorage.setItem('token', ${JSON.stringify(b.token)})`);
  await br2.send('Page.navigate', { url: URL });
  await assert(await waitFor(br2, `typeof state !== 'undefined' && !!state.me && state.statusGroups?.some((g) => g.user.username === 'lena')`), 'omar voit le statut de lena');
  await assert(await br2.ev(`$('#tab-status').textContent.includes('vidéo')`), 'texte « une photo ou une vidéo » dans l\'onglet');
  await br2.ev(`openStory(state.statusGroups.find((g) => g.user.username === 'lena').user.id); 0`);
  await assert(await waitFor(br2, `!!$('#storyContent video') && $('#storyContent video').currentTime > 0.3`), 'la vidéo se lance toute seule');
  await assert(await br2.ev(`$('#storyContent').textContent.includes('Mon premier statut vidéo')`), 'légende affichée sous la vidéo');
  await assert(await br2.ev(`!$('#storySound').classList.contains('hidden')`), 'bouton son 🔊/🔇 visible');
  const w1 = parseFloat(await br2.ev(`$('#storyBars span').style.width`));
  await shot(br2, 'statut-video-lecture.png');
  await assert(w1 > 5 && w1 < 100, 'la barre avance avec la vidéo (' + Math.round(w1) + ' %)');
  const before = await br2.ev(`$('#storySound').textContent`);
  await br2.ev(`$('#storySound').click(); 0`);
  await assert((await br2.ev(`$('#storySound').textContent`)) !== before && (await br2.ev(`$('#storyContent video').muted`)) === (before === '🔊'), 'appui sur le bouton : son coupé / remis');
  await assert(await waitFor(br2, `$('#statusViewer').classList.contains('hidden')`, 8000), 'à la fin de la vidéo, le statut se ferme tout seul');
  await assert(await br2.ev(`!$('#storyContent video')`), 'plus de vidéo qui tourne en fond');
  await sleep(600);
  await assert(((await list(sa)).find((g) => g.user.id === a.user.id).items[0].views) === 1, 'lena voit « vu par 1 ami »');

  // Fermer au milieu arrête la vidéo
  await br2.ev(`openStory(state.statusGroups.find((g) => g.user.username === 'lena').user.id); 0`);
  await waitFor(br2, `!!$('#storyContent video') && $('#storyContent video').currentTime > 0.2`);
  const vid = await br2.ev(`window.__v = $('#storyContent video'); 1`);
  await br2.ev(`$('#storyClose').click(); 0`);
  await assert(vid && await br2.ev(`window.__v.paused && $('#statusViewer').classList.contains('hidden')`), 'fermer ✕ arrête la vidéo');

  // ---- Les statuts photo et texte marchent toujours ----
  const png = path.join(clipDir, 'photo.png');
  fs.writeFileSync(png, Buffer.from(await br.ev(`(() => { const c = document.createElement('canvas'); c.width = 200; c.height = 120; const x = c.getContext('2d'); x.fillStyle = 'orange'; x.fillRect(0, 0, 200, 120); return c.toDataURL('image/png').split(',')[1]; })()`), 'base64'));
  await br.ev(`openComposer(); $('#composePhoto').click(); 0`);
  const d2 = await br.send('DOM.getDocument', {});
  const n2 = await br.send('DOM.querySelector', { nodeId: d2.root.nodeId, selector: '#mediaInput' });
  await br.send('DOM.setFileInputFiles', { nodeId: n2.nodeId, files: [png] });
  await assert(await waitFor(br, `!$('#composeImg').classList.contains('hidden') && $('#composeVideo').classList.contains('hidden')`), 'photo choisie : aperçu photo (pas vidéo)');
  await br.ev(`$('#composePublish').click(); 0`);
  await assert(await waitFor(br, `$('#statusComposer').classList.contains('hidden')`), 'statut photo publié');
  await br.ev(`openComposer(); $('#composeText').value = 'Juste du texte'; $('#composePublish').click(); 0`);
  await assert(await waitFor(br, `$('#statusComposer').classList.contains('hidden')`), 'statut texte publié');
  const items = (await list(sa)).find((g) => g.user.id === a.user.id).items;
  await assert(items.length === 3 && /\.(jpg|png|webp)$/.test(items[1].image) && !items[1].video && items[2].text === 'Juste du texte' && !items[2].image && !items[2].video, 'serveur : photo et texte corrects');
  for (const it of items.slice(1)) await call(sa, 'status:delete', { id: it.id });

  // ---- Suppression : les fichiers partent aussi ----
  const del = await call(sa, 'status:delete', { id: item.id });
  await assert(!del.error, 'lena supprime son statut');
  await sleep(300);
  await assert(!fs.existsSync(upl(item.video)) && !fs.existsSync(upl(item.poster)), 'vidéo et miniature effacées du serveur');

  // ---- Expiration après 24 h : fichiers effacés aussi ----
  const r2 = await call(sa, 'status:post', { video: 'data:video/webm;base64,' + clipB64, d: 2.5 });
  await assert(!r2.error, 'publication directe (sans miniature) acceptée');
  const it2 = (await list(sa)).find((g) => g.user.id === a.user.id).items[0];
  for (let i = 0; i < 50 && !readDb().statuses.some((s) => s.id === it2.id); i++) await sleep(200); // sauvegarde différée
  await assert(readDb().statuses.some((s) => s.id === it2.id), 'statut enregistré dans la base');
  await stopServer();
  const dbj = readDb(); dbj.statuses.forEach((s) => (s.expiresAt = Date.now() - 1000)); fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(dbj));
  await startServer({});
  const sa2 = await sock(a.token);
  await assert((await list(sa2)).length === 0, 'après 24 h : statut disparu');
  await sleep(300);
  await assert(!fs.existsSync(upl(it2.video)), 'après 24 h : vidéo effacée du serveur');
  sa2.close();

  for (const s of [sa, sb, sc]) s.close();
  fs.rmSync(clipDir, { recursive: true, force: true });
  console.log('\nTOUT PASSE (statuts vidéo)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); await cleanup(); process.exit(1); });

