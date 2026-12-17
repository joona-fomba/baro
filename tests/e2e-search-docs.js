// 🔍 Chercher les documents (par leur nom) et les liens dans toutes les discussions — Edge headless
// usage : node tests\e2e-search-docs.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-sdocs-'));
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
const say = (convExpr, text) => `(async () => { const c = ${convExpr}; onMessage(await sendEncrypted(c, ${JSON.stringify(text)})); return 0; })()`;
// Envoie un document (comme 📎 → Document), avec une légende éventuelle
const sendDoc = (convExpr, name, type, caption = '') => `(async () => { const c = ${convExpr};
  const blob = new Blob(['%PDF-1.4 faux document de test ' + ${JSON.stringify(name)} + ' '.repeat(3000)], { type: ${JSON.stringify(type)} });
  onMessage(await sendEncrypted(c, ${JSON.stringify(caption)}, null, { kind: 'file', blob, name: ${JSON.stringify(name)} })); return 0; })()`;
const search = (q) => `(() => { const i = $('#gsInput'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input')); return 0; })()`;
const tab = (kind) => `(() => { document.querySelector('.gs-tab[data-kind="${kind}"]').click(); return 0; })()`;
const rows = `[...document.querySelectorAll('#gsResults .gs-row')]`;
const rowTexts = `${rows}.map((r) => r.querySelector('.name').textContent + ' | ' + r.querySelector('.gs-text').textContent)`;
const count = `$('.gs-count')?.textContent`;

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-sdocs-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), c = await reg('sami');
  const sa = await sock(a.token), sb = await sock(b.token), sc = await sock(c.token);
  for (const [s1, s2, u1, u2] of [[sa, sb, a, b], [sa, sc, a, c]]) {
    await call(s1, 'friend:request', { userId: u2.user.id });
    await call(s2, 'friend:request', { userId: u1.user.id });
  }

  // sami et omar ouvrent Baro une fois (clés) ; sami envoie un PDF et un lien à lena
  const bo = await openBrowser();
  await login(bo, b.token);
  await bo.close(); browsers = browsers.filter((x) => x !== bo);
  const bl = await openBrowser();
  await login(bl, a.token);
  const bs = await openBrowser();
  await login(bs, c.token);
  await waitFor(bs, `!!friend('${a.user.id}')`, 10000);
  const lenaFromSami = `friend('${a.user.id}')`;
  await bs.ev(sendDoc(lenaFromSami, 'Facture_EDF_mars.pdf', 'application/pdf', 'Voilà la facture'));
  await bs.ev(say(lenaFromSami, 'La recette est ici : https://exemple.fr/recettes/tarte-aux-pommes, bon appétit !'));
  const omar = `friend('${b.user.id}')`, sami = `friend('${c.user.id}')`;
  // lena → omar : un tableur, un lien www, et un message banal
  await bl.ev(sendDoc(omar, 'Budget vacances 2026.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));
  await bl.ev(say(omar, 'Regarde www.meteo-dakar.sn avant de partir'));
  await bl.ev(say(omar, 'On parle de la facture demain'));
  await bl.send('Page.reload');
  await waitFor(bl, ready, 15000);

  await bl.ev(`$('#globalSearchBtn').click(); 0`);
  await assert(await waitFor(bl, `!!$('#gsInput') && document.querySelectorAll('.gs-tab').length === 3`), 'la recherche s\'ouvre avec 3 filtres : Tout, 📄 Documents, 🔗 Liens');
  await assert(await bl.ev(`$('.gs-tab.on').dataset.kind === 'all'`), '« Tout » est choisi au départ');
  await assert(await waitFor(bl, `gs.done`, 30000), 'toutes les discussions ont été parcourues');

  // ---- Tout : un PDF retrouvé par son nom ----
  await bl.ev(search('facture'));
  await assert(await waitFor(bl, `${rows}.length === 2`), '« facture » : 2 résultats (le PDF et un message)');
  const r1 = await bl.ev(rowTexts);
  await assert(r1.includes('omar | Toi : On parle de la facture demain'), 'le message texte avec « facture »');
  const pdf = r1.find((t) => t.includes('Facture_EDF_mars.pdf'));
  await assert(pdf && pdf.startsWith('sami | ') && /Ko/.test(pdf), `le PDF de sami, avec son nom et sa taille (${pdf})`);
  await bl.ev(search('EDF'));
  await assert(await waitFor(bl, `${rows}.length === 1 && ${rows}[0].textContent.includes('Facture_EDF_mars.pdf')`), '« EDF » (seulement dans le nom du fichier) : le PDF est trouvé');
  await assert(await bl.ev(`${rows}[0].querySelector('mark').textContent`) === 'EDF', 'le mot est surligné dans le nom du fichier');
  await assert(await bl.ev(count) === '1 message trouvé', '« 1 message trouvé »');
  await bl.ev(search('budget vacances'));
  await assert(await waitFor(bl, `${rows}.length === 1 && ${rows}[0].textContent.includes('Budget vacances 2026.xlsx')`), '« budget vacances » : le tableur envoyé à omar');

  // ---- 📄 Documents : sans mot, tous les documents ----
  await bl.ev(search(''));
  await bl.ev(tab('docs'));
  await assert(await waitFor(bl, `${rows}.length === 2`), '📄 Documents sans rien écrire : les 2 documents');
  await assert(await bl.ev(count) === '2 documents', '« 2 documents »');
  await assert(await bl.ev(`$('.gs-tab.on').dataset.kind === 'docs'`), 'le filtre 📄 est en couleur');
  await shot(bl, 'recherche-documents.png');
  await bl.ev(search('pdf'));
  await assert(await waitFor(bl, `${rows}.length === 1 && ${rows}[0].textContent.includes('Facture_EDF_mars.pdf')`), '📄 + « pdf » : seulement le PDF');
  await bl.ev(search('demain'));
  await assert(await waitFor(bl, `${count} === 'Aucun document'`), '📄 + « demain » (un message sans document) : « Aucun document »');

  // ---- 🔗 Liens ----
  await bl.ev(search(''));
  await bl.ev(tab('links'));
  await assert(await waitFor(bl, `${rows}.length === 2`), '🔗 Liens sans rien écrire : les 2 messages avec un lien');
  await assert(await bl.ev(count) === '2 liens', '« 2 liens »');
  const links = await bl.ev(rowTexts);
  await assert(links.some((t) => t === 'sami | 🔗 https://exemple.fr/recettes/tarte-aux-pommes'), `le lien de sami, sans la virgule qui suit (${links})`);
  await assert(links.some((t) => t === 'omar | 🔗 www.meteo-dakar.sn'), 'le lien « www. » aussi');
  await shot(bl, 'recherche-liens.png');
  await bl.ev(search('tarte'));
  await assert(await waitFor(bl, `${rows}.length === 1 && ${rows}[0].querySelector('mark')?.textContent === 'tarte'`), '🔗 + « tarte » : le lien de la recette, mot surligné');

  // ---- Ouvrir un document trouvé par son nom ----
  await bl.ev(tab('all'));
  await bl.ev(search('EDF'));
  await waitFor(bl, `${rows}.length === 1 && ${rows}[0].textContent.includes('Facture_EDF')`);
  await bl.ev(`${rows}[0].click(); 0`);
  await assert(await waitFor(bl, `$('#modal').classList.contains('hidden') && state.active?.key === ${sami}.key`), 'toucher le PDF : la discussion avec sami s\'ouvre');
  await assert(await waitFor(bl, `[...document.querySelectorAll('#messages .bubble')].some((b) => b.textContent.includes('Facture_EDF_mars.pdf'))`, 15000), 'le PDF est affiché dans la discussion');
  await assert(await bl.ev(`$('#msgSearchBar').classList.contains('hidden')`), 'pas de barre de recherche vide (le mot était dans le nom du fichier)');

  // ---- Ouvrir un lien trouvé par un mot ----
  await bl.ev(`closeChat(); $('#globalSearchBtn').click(); 0`);
  await waitFor(bl, `!!$('#gsInput') && gs.done`, 30000);
  await bl.ev(tab('links'));
  await bl.ev(search('meteo'));
  await waitFor(bl, `${rows}.length === 1 && ${rows}[0].textContent.includes('meteo')`);
  await bl.ev(`${rows}[0].click(); 0`);
  await assert(await waitFor(bl, `state.active?.key === ${omar}.key && !$('#msgSearchBar').classList.contains('hidden') && $('#msgSearchInput').value === 'meteo'`), 'toucher le lien : discussion avec omar, mot surligné');

  for (const s of [sa, sb, sc]) s.close();
  console.log('\nTOUT PASSE (recherche des documents et des liens)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
