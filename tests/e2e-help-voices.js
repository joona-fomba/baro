// 🎤 Voix de l'aide : la modération enregistre le texte d'aide (bambara…), le bouton 🔊 fait entendre la vraie voix — Edge headless
// usage : node tests\e2e-help-voices.js <dossier chat-app>
const APP = process.argv[2];
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require(APP + '/node_modules/socket.io-client');
const PORT = 3990;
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-hv-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--window-size=400,700', '--lang=fr-FR',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required',
    `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100 && !port; i++) { await sleep(100); try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} }
  const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pending = new Map();
  const errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); }
  };
  const send = (method, params = {}) => new Promise((r, j) => { const i = ++id; pending.set(i, { r, j }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable');
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const close = async () => { ws.close(); proc.kill(); await new Promise((r) => (proc.exitCode !== null ? r() : proc.on('exit', r))); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch {} };
  const b = { send, ev, close, errors };
  browsers.push(b);
  return b;
}
const shot = async (br, file) => { if (!process.env.SHOTS) return; await sleep(400); const { data } = await br.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.SHOTS, file), Buffer.from(data, 'base64')); };
const waitFor = async (b, expr, ms = 8000) => {
  for (let t = 0; t < ms; t += 150) { if (await b.ev(expr).catch(() => false)) return true; await sleep(150); }
  return false;
};
const ready = `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`;
const authShown = `!$('#auth').classList.contains('hidden')`;
const title = `$('#modal').classList.contains('hidden') ? '' : $('#modalCard h2').textContent`;
// Espions : quel son est joué, et la voix de synthèse
const spy = `window.__played = []; window.__spoken = [];
  const _A = window.Audio; window.Audio = function (u) { __played.push(u); return new _A(u); };
  speechSynthesis.speak = (u) => __spoken.push(u.text); 0`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-hv-data-'));
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000' };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'); // 1er compte : modératrice
  const b = await reg('omar');
  await sleep(300);

  // ---- Seule la modération peut enregistrer ----
  const sb = await new Promise((res, rej) => { const s = io(URL, { auth: { token: b.token }, transports: ['websocket'] }); s.on('connect', () => res(s)); s.on('connect_error', rej); });
  const tiny = 'data:audio/webm;base64,' + Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]).toString('base64');
  const r1 = await new Promise((res) => sb.timeout(10000).emit('help:voice:set', { lang: 'bm', screen: 'auth', audio: tiny }, (err, r) => res(err ? { error: 'timeout' } : r)));
  await assert(r1?.error === 'Réservé à la modération', `un compte normal ne peut pas enregistrer (${JSON.stringify(r1)})`);
  sb.close();
  await assert(JSON.stringify(await (await fetch(URL + '/api/help-voices')).json()) === '{}', 'au départ : aucune voix enregistrée');

  // ---- La modératrice enregistre l'aide de l'écran de connexion en bambara ----
  const br = await openBrowser();
  await br.send('Page.navigate', { url: URL }); await sleep(800);
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(a.token)})`);
  await br.send('Page.navigate', { url: URL });
  await assert(await waitFor(br, ready, 15000), 'connexion (français)');
  await br.ev(`$('#menuBtn').click(); 0`);
  await br.ev(`$('#modBtn').click(); 0`);
  await assert(await waitFor(br, `!!$('#helpVoicesBtn')`), 'Modération : bouton « 🎤 Voix de l\'aide »');
  await br.ev(`$('#helpVoicesBtn').click(); 0`);
  await assert(await waitFor(br, `${title} === "🎤 Voix de l'aide" && !!$('#hv-auth .hv-text')`), 'fenêtre « 🎤 Voix de l\'aide »');
  await assert(await br.ev(`$('#hvLang-bm').getAttribute('aria-checked') === 'true'`), 'langue proposée d\'abord : bambara');
  const txt = await br.ev(`[...document.querySelectorAll('.hv-text')].map((p) => p.textContent)`);
  await assert(txt.length === 3 && txt[0].startsWith('I ni ce Baro la!') && txt[1].startsWith('Baro filɛ nin ye.') && txt[2].startsWith('Yan, i bɛ Baro labɛn.'), `les 3 textes à lire, en bambara (${txt.map((t) => t.slice(0, 20)).join(' | ')})`);
  await br.ev(`$('#hvLang-wo').click(); 0`);
  await assert(await waitFor(br, `$('#hv-auth .hv-text').textContent.startsWith('Dalal jàmm ci Baro!')`), 'wolof : le texte change');
  await br.ev(`$('#hvLang-bm').click(); 0`);
  await waitFor(br, `$('#hv-auth .hv-text').textContent.startsWith('I ni ce')`);
  await br.ev(`$('#hvRec-auth').click(); 0`);
  await assert(await waitFor(br, `!!$('#hvStop')`), '🎤 → enregistrement en cours (⏹ Terminer)');
  await shot(br, 'voix-aide-enregistrement.png');
  await sleep(2500);
  await br.ev(`$('#hvStop').click(); 0`);
  await assert(await waitFor(br, `!!helpVoices['bm:auth'] && $('#hv-auth .hv-head .muted').textContent === '✅ Enregistrée'`, 20000), '⏹ → voix envoyée et marquée « ✅ Enregistrée »');
  await shot(br, 'voix-aide.png');
  const hv1 = await (await fetch(URL + '/api/help-voices')).json();
  await assert(Object.keys(hv1).join() === 'bm:auth' && /^\/uploads\/[\w-]+\.(weba|ogg|m4a)$/.test(hv1['bm:auth']), `serveur : la voix est gardée (${JSON.stringify(hv1)})`);
  const file = await fetch(URL + hv1['bm:auth']);
  await assert(file.ok && (await file.arrayBuffer()).byteLength > 1000, 'le fichier son est disponible');

  // ---- Une personne en bambara, sur l'écran de connexion, touche 🔊 : la vraie voix ----
  await br.ev(`localStorage.setItem('lang', 'bm'); localStorage.removeItem('token'); 0`);
  await br.send('Page.navigate', { url: URL });
  await assert(await waitFor(br, `document.documentElement.lang === 'bm' && ${authShown} && !!helpVoices['bm:auth']`, 15000), 'écran de connexion en bambara');
  await br.ev(spy);
  await br.ev(`$('#helpAuth').click(); 0`);
  await sleep(300);
  const played = await br.ev(`({ played: __played, spoken: __spoken })`);
  await assert(played.played.length === 1 && played.played[0] === hv1['bm:auth'] && !played.spoken.length, `🔊 joue l'enregistrement, pas la voix de synthèse (${JSON.stringify(played)})`);
  await br.ev(`$('#helpAuth').click(); 0`);
  await assert(await br.ev(`!helpAudio`), '2e appui : la voix s\'arrête');
  // Écran pas encore enregistré : voix de synthèse
  await br.ev(`localStorage.setItem('token', ${JSON.stringify(a.token)}); 0`);
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, ready, 15000);
  await br.ev(spy);
  await br.ev(`$('#helpHomeBtn').click(); 0`);
  await assert(await br.ev(`__played.length === 0 && __spoken.length === 1`), 'écran principal (pas encore enregistré) : voix de synthèse');

  // ---- Supprimer l'enregistrement ----
  await br.ev(`window.confirm = () => true; openHelpVoices(); 0`);
  await assert(await waitFor(br, `!!$('#hvDel-auth')`), 'la fenêtre s\'ouvre sur le bambara (langue de Baro) avec 🗑️');
  await br.ev(`$('#hvDel-auth').click(); 0`);
  await assert(await waitFor(br, `!helpVoices['bm:auth'] && !$('#hvDel-auth')`), '🗑️ → enregistrement supprimé');
  await assert(JSON.stringify(await (await fetch(URL + '/api/help-voices')).json()) === '{}', 'serveur : plus de voix');

  // ---- Fermer la fenêtre pendant l'enregistrement coupe le micro ----
  await br.ev(`$('#hvRec-home').click(); 0`);
  await waitFor(br, `!!hv.rec`);
  await br.ev(`closeModal(); 0`);
  await assert(await waitFor(br, `!hv.rec`, 3000), 'fenêtre fermée pendant l\'enregistrement : le micro est coupé');

  await assert(br.errors.length === 0, `aucune erreur JavaScript (${br.errors.join(' | ')})`);
  console.log('\nTOUT PASSE (voix de l\'aide)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
