// 🔍 Chercher dans toutes les discussions (messages chiffrés : recherche sur l'appareil) — Edge headless
// usage : node tests\e2e-global-search.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-gsearch-'));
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
// Envoie un message chiffré depuis la page (comme le bouton ➤)
const say = (convExpr, text) => `(async () => { const c = ${convExpr}; onMessage(await sendEncrypted(c, ${JSON.stringify(text)})); return 0; })()`;
const search = (q) => `(() => { const i = $('#gsInput'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input')); return 0; })()`;
const rows = `[...document.querySelectorAll('#gsResults .gs-row')]`;
const rowTexts = `${rows}.map((r) => r.querySelector('.name').textContent + ' | ' + r.querySelector('.gs-text').textContent)`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-gsearch-data-'));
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

  // Chacun ouvre Baro une fois (clés de chiffrement)
  const bs = await openBrowser();
  await login(bs, c.token);
  const bo = await openBrowser();
  await login(bo, b.token);
  await bo.close(); browsers = browsers.filter((x) => x !== bo);
  const bl = await openBrowser();
  await login(bl, a.token);
  const omar = `friend('${b.user.id}')`, sami = `friend('${c.user.id}')`;

  // Avec omar : un vieux message important, puis 230 messages (il n'est plus dans les 200 derniers)
  await bl.ev(say(omar, 'Le code du portail est 4821, ne le perds pas'));
  await bl.ev(`(async () => { for (let i = 0; i < 230; i++) await sendEncrypted(${omar}, 'Message banal numéro ' + i); return 0; })()`);
  // Avec sami et dans le groupe : « dimanche »
  await bl.ev(say(sami, 'On se voit dimanche au marché ?'));
  await sleep(50);
  await waitFor(bs, `!!group('${gid}')`, 10000);
  await bs.ev(say(`group('${gid}')`, 'Repas de famille dimanche midi chez mamie'));
  // Un long message avec le mot au milieu
  await bl.ev(say(sami, 'Alors voilà, je t\'écris un très long message pour raconter plein de choses sans importance, puis au milieu le mot girafe apparaît, et ensuite encore beaucoup de texte pour que ce soit vraiment long et que l\'extrait doive être coupé.'));
  await bl.send('Page.reload');
  await waitFor(bl, ready, 15000);

  // ---- Ouvrir la recherche ----
  await assert(await bl.ev(`!!$('#globalSearchBtn') && $('#globalSearchBtn').offsetParent !== null`), 'bouton 🔍 en haut de la liste des discussions');
  await bl.ev(`$('#globalSearchBtn').click(); 0`);
  await assert(await waitFor(bl, `!$('#modal').classList.contains('hidden') && !!$('#gsInput')`), 'la recherche s\'ouvre');
  await assert(await bl.ev(`document.activeElement === $('#gsInput')`), 'le clavier est prêt (champ sélectionné)');
  await assert(await bl.ev(`$('#gsResults').textContent.includes('les messages restent chiffrés')`), 'explication : tout est cherché sur le téléphone');

  // ---- Un vieux message (plus de 200 messages en arrière) ----
  await bl.ev(search('portail'));
  await assert(await waitFor(bl, `gs.done`, 30000), 'toutes les discussions ont été parcourues');
  await assert(await waitFor(bl, `${rows}.length === 1`), '« portail » : 1 résultat');
  const r1 = await bl.ev(`${rowTexts}[0]`);
  await assert(r1 === 'omar | Toi : Le code du portail est 4821, ne le perds pas', `retrouvé dans la discussion avec omar, même s'il est vieux (${r1})`);
  await assert(await bl.ev(`${rows}[0].querySelector('mark').textContent`) === 'portail', 'le mot est surligné');

  // Sans accents ni majuscules
  await bl.ev(search('PÔRTAIL'));
  await assert(await waitFor(bl, `${rows}.length === 1`), '« PÔRTAIL » (majuscules, accent) : trouvé aussi');

  // ---- Plusieurs discussions, les plus récents d'abord ----
  await bl.ev(search('dimanche'));
  await assert(await waitFor(bl, `${rows}.length === 2`), '« dimanche » : 2 résultats');
  const r2 = await bl.ev(rowTexts);
  await assert(r2[0] === 'Famille | sami : Repas de famille dimanche midi chez mamie' && r2[1] === 'sami | Toi : On se voit dimanche au marché ?', `dans le groupe (avec qui l'a écrit) et chez sami, le plus récent en premier`);
  await assert(await bl.ev(`$('.gs-count').textContent`) === '2 messages trouvés', '« 2 messages trouvés »');
  await shot(bl, 'recherche-globale.png');

  // Long message : extrait autour du mot
  await bl.ev(search('girafe'));
  await assert(await waitFor(bl, `${rows}.length === 1`), '« girafe » : trouvé dans un long message');
  const snip = await bl.ev(`${rows}[0].querySelector('.gs-text').textContent`);
  await assert(snip.includes('…') && snip.includes('girafe') && snip.length < 110, `extrait court autour du mot : « ${snip} »`);

  // Plusieurs résultats : on limite et on le dit
  await bl.ev(search('banal'));
  await assert(await waitFor(bl, `${rows}.length === 100`), '« banal » : les 100 plus récents affichés');
  await assert(await bl.ev(`$('.gs-count').textContent`) === '100 plus récents sur 230 messages trouvés', '« 100 plus récents sur 230 messages trouvés »');

  // Rien
  await bl.ev(search('ornithorynque'));
  await assert(await waitFor(bl, `$('.gs-count')?.textContent === 'Aucun message trouvé'`), '« ornithorynque » : « Aucun message trouvé »');

  // ---- Ouvrir un résultat : la discussion s'ouvre sur ce message ----
  await bl.ev(search('portail'));
  await waitFor(bl, `${rows}.length === 1`);
  await bl.ev(`${rows}[0].click(); 0`);
  await assert(await waitFor(bl, `$('#modal').classList.contains('hidden') && document.body.classList.contains('in-chat') && state.active?.key === ${omar}.key`), 'toucher le résultat : la discussion avec omar s\'ouvre');
  await assert(await waitFor(bl, `(() => { const el = [...document.querySelectorAll('#messages .bubble')].find((b) => b.textContent.includes('portail')); if (!el) return false; const r = el.getBoundingClientRect(), box = $('#messages').getBoundingClientRect(); return r.top >= box.top - 2 && r.bottom <= box.bottom + 2; })()`, 15000), 'le vieux message est chargé et affiché à l\'écran');
  await assert(await waitFor(bl, `!$('#msgSearchBar').classList.contains('hidden') && $('#msgSearchInput').value === 'portail' && !!document.querySelector('#messages mark')`), 'avec le mot surligné (barre 🔍 de la discussion)');
  await assert(await waitFor(bl, `$('#msgSearchCount').textContent === '1 sur 1'`), 'compteur « 1 sur 1 »');
  await shot(bl, 'recherche-globale-ouverte.png');

  // ---- Retour : la recherche se referme proprement ----
  await bl.ev(`closeSearch(); closeChat(); $('#globalSearchBtn').click(); 0`);
  await waitFor(bl, `!!$('#gsInput')`);
  await bl.ev(`closeModal(); 0`);
  await assert(await bl.ev(`gs === null && !$('#modalCard').classList.contains('gs-card')`), 'fermée : la recherche s\'arrête (rien ne continue en arrière-plan)');
  await bl.ev(`showModal('Test', [h('p', {}, 'x')]); 0`);
  await assert(await bl.ev(`!$('#modalCard').classList.contains('gs-card')`), 'les autres fenêtres gardent leur taille normale');
  await bl.ev(`closeModal(); 0`);

  for (const s of [sa, sb, sc]) s.close();
  console.log('\nTOUT PASSE (recherche dans toutes les discussions)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
