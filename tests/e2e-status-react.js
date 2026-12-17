// Réagir à un statut avec un emoji : enregistrement, message chiffré, « Vu par » (Edge headless)
// usage : node tests\e2e-status-react.js <dossier chat-app>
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-sreact-'));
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
  await waitFor(br, `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`, 15000);
  return br;
};
// Relit la base jusqu'à ce qu'elle soit à jour (sous Windows la sauvegarde peut être retardée d'1 s)
const statusWhen = async (sid, ok) => {
  let st;
  for (let i = 0; i < 25; i++) {
    await sleep(200);
    try { st = readDb().statuses.find((s) => s.id === sid); } catch { continue; }
    if (st && ok(st)) break;
  }
  return st;
};
const omarMsgs = (a, b) => readDb().messages.filter((m) => m.from === b.user.id && m.to === a.user.id);

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-sreact-data-'));
  await startServer({});
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar'), z = await reg('zoe'), x = await reg('sami');
  const sa = await sock(a.token), sb = await sock(b.token), sz = await sock(z.token), sx = await sock(x.token);
  for (const [s2, u2] of [[sb, b], [sz, z]]) {
    await call(sa, 'friend:request', { userId: u2.user.id });
    await call(s2, 'friend:request', { userId: a.user.id });
  }

  const bl = await login(a.token);
  const bo = await login(b.token);
  await assert(!(await call(sa, 'status:post', { text: 'Je suis en vacances !', bg: '#2e7d32' })).error, 'lena publie un statut');
  const sid = (await call(sa, 'statuses:get')).groups.find((g) => g.user.id === a.user.id).items[0].id;

  // ---- Omar ouvre le statut : 6 boutons emoji au-dessus de « Répondre… » ----
  await assert(await waitFor(bo, `state.statusGroups?.some((g) => g.user.username === 'lena')`), 'omar voit le statut');
  await bo.ev(`openStory(state.statusGroups.find((g) => g.user.username === 'lena').user.id); 0`);
  await assert(await waitFor(bo, `!!$('#storyReacts')`), 'barre de réactions sous le statut');
  await assert((await bo.ev(`[...document.querySelectorAll('#storyReacts button')].map((b) => b.textContent).join('')`)) === '❤️😂😮😢👏🔥', 'emojis ❤️ 😂 😮 😢 👏 🔥');
  await assert(await bo.ev(`!!$('#storyReplyInput')`), '« Répondre… » toujours là');

  await bo.ev(`$('#storyReacts [data-e="❤️"]').click(); 0`);
  await assert(await waitFor(bo, `$('#toast').textContent.includes('Réaction ❤️ envoyée à lena')`), '« Réaction ❤️ envoyée à lena »');
  await assert(await bo.ev(`$('#storyReacts [data-e="❤️"]').classList.contains('on')`), '❤️ marqué comme choisi');
  await shot(bo, 'statut-reaction.png');
  let st = await statusWhen(sid, (s) => s.reactions?.[b.user.id] && omarMsgs(a, b).length === 1);
  await assert(st.reactions?.[b.user.id] === '❤️', 'réaction enregistrée sur le statut');
  let sent = omarMsgs(a, b);
  await assert(sent.length === 1 && sent[0].enc && !sent[0].text, 'message privé chiffré envoyé à lena');

  // Même emoji : pas de 2e message ; autre emoji : remplace
  await bo.ev(`$('#storyReacts [data-e="❤️"]').click(); 0`);
  await assert(await waitFor(bo, `$('#toast').textContent.includes('Réaction déjà envoyée')`), 'même emoji : « Réaction déjà envoyée »');
  await bo.ev(`$('#storyReacts [data-e="🔥"]').click(); 0`);
  await assert(await waitFor(bo, `$('#toast').textContent.includes('Réaction 🔥 envoyée')`), 'autre emoji 🔥 envoyé');
  await assert(await bo.ev(`$('#storyReacts [data-e="🔥"]').classList.contains('on') && !$('#storyReacts [data-e="❤️"]').classList.contains('on')`), '🔥 remplace ❤️');
  st = await statusWhen(sid, (s) => s.reactions?.[b.user.id] === '🔥' && omarMsgs(a, b).length === 2);
  await assert(st.reactions[b.user.id] === '🔥' && omarMsgs(a, b).length === 2, 'une seule réaction gardée (🔥), 2 messages');
  await bo.ev(`$('#storyClose').click(); 0`);

  // ---- Le serveur refuse les réactions interdites ----
  await assert((await call(sb, 'status:react', { id: sid, emoji: '💩' })).error, 'emoji hors liste refusé');
  await assert((await call(sa, 'status:react', { id: sid, emoji: '❤️' })).error, 'réagir à son propre statut : refusé');
  await assert((await call(sx, 'status:react', { id: sid, emoji: '❤️' })).error, 'un non-ami ne peut pas réagir');
  await assert(!(await call(sz, 'status:react', { id: sid, emoji: '😂' })).error, 'zoe réagit sans avoir ouvert le statut');
  st = await statusWhen(sid, (s) => s.views.includes(z.user.id));
  await assert(st.views.includes(z.user.id) && st.viewAt[z.user.id], 'réagir compte comme une vue');

  // Les amis ne voient pas les réactions des autres
  const forOmar = (await call(sb, 'statuses:get')).groups.find((g) => g.user.id === a.user.id).items[0];
  await assert(forOmar.myReaction === '🔥' && forOmar.viewers === undefined && forOmar.reactions === undefined, 'omar ne voit que sa propre réaction');

  // ---- Chez lena : « A réagi ❤️ à ton statut » ----
  await bl.ev(`openChat(state.friends.find((f) => f.username === 'omar').key); 0`);
  await assert(await waitFor(bl, `document.querySelectorAll('#messages .sreact').length === 2`, 15000), 'lena voit 2 réactions dans la discussion');
  const lr = await bl.ev(`[...document.querySelectorAll('#messages .sreact')].map((x) => [x.textContent, x.closest('.bubble').querySelector('.squote .quote-name')?.textContent])`);
  await assert(lr[0][0] === 'A réagi ❤️ à ton statut' && lr[1][0] === 'A réagi 🔥 à ton statut' && lr.every((r) => r[1] === 'Ton statut'), '« A réagi ❤️ à ton statut » avec l\'aperçu « Ton statut »');
  await assert((await bl.ev(`previewOf(state.friends.find((f) => f.username === 'omar'))`)) === 'a réagi 🔥 à ton statut', 'aperçu dans la liste : « a réagi 🔥 à ton statut »');
  await shot(bl, 'statut-reaction-discussion.png');

  // Chez omar : « Tu as réagi … à son statut »
  await bo.ev(`openChat(state.friends.find((f) => f.username === 'lena').key); 0`);
  await assert(await waitFor(bo, `[...document.querySelectorAll('#messages .sreact')].some((x) => x.textContent === 'Tu as réagi 🔥 à son statut')`), 'omar voit « Tu as réagi 🔥 à son statut »');
  await assert((await bo.ev(`previewOf(state.friends.find((f) => f.username === 'lena'))`)) === 'Tu as réagi 🔥 à son statut', 'aperçu chez omar : « Tu as réagi 🔥 à son statut »');

  // ---- « Vu par » : l'emoji à côté du prénom ----
  await assert(await waitFor(bl, `state.statusGroups.find((g) => g.user.id === state.me.id)?.items[0].views === 2`), 'lena : vu par 2 amis');
  await bl.ev(`openStory(state.me.id); 0`);
  await bl.ev(`$('#storyViews').click(); 0`);
  await assert(await waitFor(bl, `document.querySelectorAll('#storyViewers .row').length === 2`), 'liste « Vu par » ouverte');
  const vr = await bl.ev(`Object.fromEntries([...document.querySelectorAll('#storyViewers .row')].map((r) => [r.querySelector('.name').textContent, r.querySelector('.viewer-react')?.textContent || '']))`);
  await assert(vr.omar === '🔥' && vr.zoe === '😂', 'emoji à côté du prénom (omar 🔥, zoe 😂)');
  await shot(bl, 'statut-reaction-vu-par.png');
  await bl.ev(`$('#storyClose').click(); 0`);

  // ---- Après rechargement, omar retrouve sa réaction ----
  await bo.send('Page.reload');
  await waitFor(bo, `typeof state !== 'undefined' && !!state.me && state.statusGroups?.some((g) => g.user.username === 'lena')`, 15000);
  await bo.ev(`openStory(state.statusGroups.find((g) => g.user.username === 'lena').user.id); 0`);
  await assert(await waitFor(bo, `$('#storyReacts [data-e="🔥"]')?.classList.contains('on')`), 'après rechargement : 🔥 toujours sélectionné');

  // Message piégé : pas de faux « a réagi »
  await assert(await bl.ev(`statusReaction({ text: 'Clique ici', statusReply: { r: 1 } }) === null && cleanStatusReply({ k: 'text', r: 'oui' }).r === undefined && statusReaction({ text: '❤️', statusReply: cleanStatusReply({ k: 'text', r: 1 }) }) === '❤️'`), 'réaction piégée ignorée');

  // Compte supprimé : sa réaction disparaît
  await call(sz, 'account:delete', {});
  st = await statusWhen(sid, (s) => !s.reactions[z.user.id]);
  await assert(!st.reactions[z.user.id], 'compte supprimé : réaction effacée');

  for (const s of [sa, sb, sx]) s.close();
  console.log('\nTOUT PASSE (réactions aux statuts)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); await cleanup(); process.exit(1); });
