// 🌍 Langues : anglais, arabe (de droite à gauche), bambara, wolof, retour au français — Edge headless
// usage : node tests\e2e-i18n.js <dossier chat-app>
const APP = process.argv[2];
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require(APP + '/node_modules/socket.io-client');
const PORT = 3991;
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-i18n-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--window-size=400,700', '--lang=fr-FR',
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
const startServer = async () => {
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000' };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  for (let i = 0; i < 80 && !srv.out.includes('Baro est lancé'); i++) await sleep(100);
};
const ready = `typeof state !== 'undefined' && !!state.me && !!E2E.device && !$('#app').classList.contains('hidden')`;
const authShown = `!$('#auth').classList.contains('hidden')`;
const title = `$('#modal').classList.contains('hidden') ? '' : $('#modalCard h2').textContent`;
const openSettings = async (br) => {
  await br.ev(`$('#menuBtn').click(); 0`);
  await waitFor(br, `!$('#menu').classList.contains('hidden')`);
  await br.ev(`$('#settingsBtn').click(); 0`);
  return waitFor(br, `!$('#modal').classList.contains('hidden') && !!document.querySelector('.settings-list')`);
};
const settingsList = (br) => br.ev(`[...document.querySelectorAll('.settings-list button')].map((b) => b.textContent)`);
// Passe par ⚙️ → 🌍 Langue → <langue> (la page se recharge)
const switchLang = async (br, code) => {
  await openSettings(br);
  await br.ev(`$('#langBtn').click(); 0`);
  await waitFor(br, `!!$('#lang-${code}')`);
  await br.ev(`$('#lang-${code}').click(); 0`);
  await sleep(1200);
  return waitFor(br, `document.documentElement.lang === '${code}' && (${ready})`, 15000);
};

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-i18n-data-'));
  await startServer();
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('lena'), b = await reg('omar');
  const sock = (token) => new Promise((res, rej) => { const s = io(URL, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => res(s)); s.on('connect_error', rej); });
  const call = (s, ev, data) => new Promise((res) => s.timeout(60000).emit(ev, data, (err, r) => res(err ? { error: 'timeout' } : r || {})));
  const sa = await sock(a.token), sb = await sock(b.token);
  await call(sa, 'friend:request', { userId: b.user.id });
  await call(sb, 'friend:request', { userId: a.user.id });
  sa.close(); sb.close();
  const br = await openBrowser();

  // ---- Écran de connexion : français par défaut, liens des langues ----
  await br.send('Page.navigate', { url: URL });
  await waitFor(br, authShown, 15000);
  await assert(await br.ev(`document.documentElement.lang === 'fr' && $('#authSubmit').textContent === 'Se connecter'`), 'premier lancement (téléphone en français) : Baro est en français');
  const links = await br.ev(`[...document.querySelectorAll('.auth-langs a, .auth-langs b')].map((x) => x.textContent)`);
  await assert(JSON.stringify(links) === JSON.stringify(['Français', 'English', 'العربية', 'Bamanankan', 'Wolof']), `écran de connexion : les 5 langues (${links.join(' · ')})`);

  // ---- English depuis l'écran de connexion ----
  await br.ev(`$('#authLang-en').click(); 0`);
  await sleep(1000);
  await assert(await waitFor(br, `document.documentElement.lang === 'en' && ${authShown}`, 15000), 'clic sur « English » : la page se recharge en anglais');
  const auth = await br.ev(`({ sub: $('#authSubmit').textContent, tag: $('.auth-card .muted').textContent, segs: [...document.querySelectorAll('.seg button')].map((b) => b.textContent), ph: $('#authForm [name=password]').placeholder })`);
  await assert(auth.sub === 'Log in' && auth.tag === 'Chat, share and call your friends.' && auth.segs.join('/') === 'Log in/Sign up' && auth.ph === 'Password', `écran de connexion en anglais (${JSON.stringify(auth)})`);
  // 🎙️ Aide à écouter sur l'écran de connexion
  const stubSpeak = `window.__spoken = []; speechSynthesis.speak = (u) => __spoken.push({ text: u.text, lang: u.lang }); 0`;
  const lastSpoken = `__spoken.length ? __spoken[__spoken.length - 1] : null`;
  await br.ev(stubSpeak);
  await assert(await br.ev(`$('#helpAuth')?.textContent === '🔊 Listen to help'`), 'écran de connexion : bouton « 🔊 Listen to help »');
  await shot(br, 'langue-en-connexion.png');
  await br.ev(`$('#helpAuth').click(); 0`);
  const spAuth = await br.ev(lastSpoken);
  await assert(spAuth && spAuth.text.startsWith('Welcome to Baro!') && spAuth.text.includes('Sign up') && spAuth.lang === 'en-GB' && !/🔊|“/.test(spAuth.text), `l'aide est lue en anglais (${spAuth && spAuth.text.slice(0, 60)}…)`);
  // Erreur venue du serveur (en français) → traduite
  await br.ev(`$('#authForm [name=username]').value = 'lena'; $('#authForm [name=password]').value = 'mauvais'; $('#authSubmit').click(); 0`);
  await assert(await waitFor(br, `$('#authError').textContent === 'Incorrect username or password'`), `erreur du serveur traduite (« ${await br.ev(`$('#authError').textContent`)} »)`);
  await br.ev(`$('#authForm [name=password]').value = 'secret-lena'; $('#authSubmit').click(); 0`);
  await assert(await waitFor(br, ready, 15000), 'connexion en anglais');

  // ---- L'appli en anglais ----
  const tabs = await br.ev(`[...document.querySelectorAll('.tabs button, .tab-bar button, nav button')].map((b) => b.textContent.trim()).join(' | ')`);
  await assert(/Chats/.test(tabs) && /Friends/.test(tabs) && !/Discussions|Amis/.test(tabs), `onglets en anglais (${tabs})`);
  await assert(await openSettings(br), 'ouvre ⚙️');
  await assert(await br.ev(title) === '⚙️ Settings', 'titre « ⚙️ Settings »');
  const listEn = await settingsList(br);
  await assert(listEn[0] === '🌍 Language: English' && listEn.includes('🚪 Log out') && !listEn.some((t) => /Paramètres|Se déconnecter|Taille du texte|Supprimer/.test(t)), `paramètres en anglais (${listEn.join(' / ')})`);
  await br.ev(stubSpeak);
  await br.ev(`$('#helpSettings').click(); 0`);
  await assert((await br.ev(lastSpoken))?.text.startsWith('Here, you set up Baro.'), 'Paramètres : 🔊 lit l\'aide des paramètres');
  await shot(br, 'langue-en.png');
  await br.ev(`closeModal(); 0`);
  // Date du jour dans la langue
  await assert(await br.ev(`LOCALE`) === 'en-GB', 'dates au format anglais');
  // Message système du serveur (« X a créé le groupe « Y » ») → traduit ; le nom du groupe reste tel quel
  const g = await br.ev(`emit('group:create', { name: 'Famille Diallo', memberIds: ['${b.user.id}'] }).then((r) => r.group.id)`);
  await br.ev(`openChat('g:${g}'); 0`);
  await assert(await waitFor(br, `[...document.querySelectorAll('#messages .system')].some((d) => d.textContent === 'lena created the group “Famille Diallo”')`),
    `message système traduit (${await br.ev(`[...document.querySelectorAll('#messages .system')].map((d) => d.textContent).join(' | ')`)})`);
  await br.ev(`$('#msgInput, #input, textarea')?.focus(); 0`);
  await shot(br, 'langue-en-chat.png');
  // Toast d'une erreur du serveur → traduite
  const err = await br.ev(`emit('group:remove', { groupId: 'nexistepas', userId: 'x' }).then(() => '', (e) => e.message)`);
  await assert(err === 'Group not found', `erreur de socket traduite (« ${err} »)`);
  // Service worker : la langue est mémorisée pour les notifications
  await assert(await waitFor(br, `idbGet('lang').then((v) => v === 'en')`), 'langue mémorisée pour les notifications (service worker)');

  // ---- العربية : de droite à gauche ----
  await assert(await switchLang(br, 'ar'), '⚙️ → 🌍 → العربية : la page se recharge en arabe');
  await assert(await br.ev(`document.documentElement.dir === 'rtl'`), 'arabe : écriture de droite à gauche');
  await openSettings(br);
  const listAr = await settingsList(br);
  await assert(listAr[0] === '🌍 اللغة: العربية' && listAr.includes('🚪 تسجيل الخروج'), `paramètres en arabe (${listAr.join(' / ')})`);
  await shot(br, 'langue-ar.png');
  await br.ev(`closeModal(); openChat('g:${g}'); 0`);
  await sleep(800);
  await shot(br, 'langue-ar-chat.png');
  await br.ev(`closeChat?.(); 0`);
  // la mise en page ne déborde pas
  await assert(await br.ev(`document.documentElement.scrollWidth <= innerWidth + 1`), 'arabe : rien ne dépasse sur le côté');

  // ---- Bamanankan, Wolof ----
  for (const [code, name, settingsTitle] of [['bm', 'Bamanankan', '⚙️ Labɛnni'], ['wo', 'Wolof', '⚙️ Paramètar']]) {
    await assert(await switchLang(br, code), `⚙️ → 🌍 → ${name}`);
    await assert(await br.ev(`document.documentElement.dir === 'ltr'`), `${name} : de gauche à droite`);
    await openSettings(br);
    const t = await br.ev(title);
    const list = await settingsList(br);
    await assert(t === settingsTitle && list[0].endsWith(name) && !list.some((x) => /Paramètres|Se déconnecter/.test(x)), `${name} : paramètres traduits (${t} — ${list.join(' / ')})`);
    await shot(br, `langue-${code}.png`);
    await br.ev(`closeModal(); 0`);
    // 🎙️ 🔊 en haut de l'écran principal : voix française, orthographe adaptée (ɛ → è, ɲ → gn, u → ou…)
    await br.ev(stubSpeak);
    await br.ev(`$('#helpHomeBtn').click(); 0`);
    const sp = await br.ev(lastSpoken);
    const expected = code === 'bm' ? 'Baro filè nin yé. Dougouma, yoro nani bè yén. Barow' : 'Baro a ngui ni. Tchi souf, am na gnènti';
    await assert(sp && sp.text.startsWith(expected) && sp.lang === 'fr-FR' && !/[ɛɔɲŋëñ]/.test(sp.text), `${name} : aide lue par la voix française, orthographe adaptée (${sp && sp.text.slice(0, 70)}…)`);
  }

  // ---- Retour au français ----
  await assert(await switchLang(br, 'fr'), '⚙️ → 🌍 → Français');
  await openSettings(br);
  await assert(await br.ev(title) === '⚙️ Paramètres' && (await settingsList(br))[0] === '🌍 Langue : Français', 'de nouveau en français');
  await assert(await br.ev(`document.documentElement.dir === 'ltr' && LOCALE === 'fr-FR'`), 'français : sens et dates d\'origine');

  await assert(br.errors.length === 0, `aucune erreur JavaScript (${br.errors.join(' | ')})`);
  console.log('\nTOUT PASSE (langues)');
  await cleanup();
  process.exit(0);
})().catch(async (e) => { console.error('ERREUR', e); console.error(srv?.out?.slice(-2000)); await cleanup(); process.exit(1); });
