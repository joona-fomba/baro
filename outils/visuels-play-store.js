// Prépare les images de la fiche Play Store dans android/play-store/ :
//   icone-512.png (PNG 32 bits), banniere-1024x500.png, et des captures d'écran du vrai Baro
//   (format téléphone 1080 x 1920) remplies avec des comptes de démonstration.
// Utilise Microsoft Edge (ou Chrome) sans fenêtre. Aucune donnée réelle n'est utilisée.
//   node outils/visuels-play-store.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'android', 'play-store');
const PORT = 3990;
const BASE = `http://localhost:${PORT}`;
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { console.error('❌ ' + m); process.exit(1); };

// ---------- PNG : ajout d'un canal alpha (le Play Store veut une icône en PNG 32 bits) ----------
function pngToRgba(buf) {
  const chunks = [];
  for (let o = 8; o < buf.length;) {
    const len = buf.readUInt32BE(o), type = buf.toString('latin1', o + 4, o + 8);
    chunks.push({ type, data: buf.subarray(o + 8, o + 8 + len) });
    o += 12 + len;
  }
  const ihdr = chunks.find((c) => c.type === 'IHDR').data;
  const w = ihdr.readUInt32BE(0), h = ihdr.readUInt32BE(4), depth = ihdr[8], ctype = ihdr[9];
  if (depth !== 8 || ihdr[12] !== 0) throw new Error('PNG non pris en charge');
  if (ctype === 6) return buf;
  if (ctype !== 2) throw new Error('PNG non pris en charge (type ' + ctype + ')');
  const raw = zlib.inflateSync(Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)));
  const bpp = 3, stride = w * bpp;
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) { // annule les filtres PNG
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[y * stride + x] = (line[x] + pred) & 0xff;
    }
  }
  const out = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * (w * 4 + 1) + 1 + x * 4, j = y * stride + x * 3;
    out[i] = px[j]; out[i + 1] = px[j + 1]; out[i + 2] = px[j + 2]; out[i + 3] = 255;
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const hdr = Buffer.from(ihdr); hdr[9] = 6;
  return Buffer.concat([buf.subarray(0, 8), chunk('IHDR', hdr), chunk('IDAT', zlib.deflateSync(out, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- Pilotage du navigateur (protocole DevTools) ----------
async function openBrowser() {
  const exe = BROWSERS.find((b) => fs.existsSync(b));
  if (!exe) fail('Edge ou Chrome introuvable.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'papote-captures-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, '--lang=fr-FR', 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    await sleep(100);
    try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {}
  }
  if (!port) fail('Le navigateur ne démarre pas.');
  const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); }
  };
  const send = (method, params = {}) => new Promise((r, j) => { const i = ++id; pending.set(i, { r, j }); ws.send(JSON.stringify({ id: i, method, params })); });
  const close = async () => {
    ws.close(); proc.kill();
    await new Promise((r) => (proc.exitCode !== null ? r() : proc.on('exit', r)));
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch {}
  };
  return { send, close };
}

async function shot(b, file, { width, height, scale = 1 }) {
  await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: scale > 1 });
  await sleep(300);
  const { data } = await b.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
}
async function go(b, url, wait = 1500) {
  await b.send('Page.navigate', { url });
  await sleep(wait);
}
const evaluate = (b, expression) => b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }).then((r) => r.result.value);

// ---------- Données de démonstration ----------
async function startDemoServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'papote-demo-'));
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dir, HTTPS: '0', ANTISPAM_SCALE: '1000' };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED']) delete env[k];
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  srv.stdout.on('data', (d) => (out += d));
  srv.stderr.on('data', (d) => (out += d));
  for (let i = 0; i < 80 && !out.includes('Baro est lancé'); i++) await sleep(100);
  if (!out.includes('Baro est lancé')) fail('Serveur de démonstration : ' + out);
  return { srv, dir };
}

async function demoData() {
  const { io } = require(path.join(ROOT, 'node_modules', 'socket.io-client'));
  const reg = async (username) => {
    const r = await fetch(BASE + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'demo-' + username }) });
    return r.json();
  };
  const users = {};
  for (const n of ['Camille', 'Léa', 'Hugo', 'Inès', 'Malik']) users[n] = await reg(n);
  const sock = {};
  for (const [n, u] of Object.entries(users)) {
    sock[n] = io(BASE, { auth: { token: u.token } });
    await new Promise((r) => sock[n].on('connect', r));
  }
  const call = (n, ev, d) => new Promise((r) => sock[n].emit(ev, d, r));
  for (const n of ['Léa', 'Hugo', 'Inès', 'Malik']) {
    await call('Camille', 'friend:request', { userId: users[n].user.id });
    await call(n, 'friend:request', { userId: users.Camille.user.id });
  }
  const say = async (from, to, text) => { await call(from, 'message:send', { to: users[to].user.id, text }); await sleep(30); };
  await say('Malik', 'Camille', 'Merci pour hier soir 🙏');
  await say('Inès', 'Camille', 'Tu as vu le match ? ⚽');
  await say('Hugo', 'Camille', 'Je t’envoie les photos ce soir 📸');
  await say('Léa', 'Camille', 'Coucou ! On se voit toujours samedi ? 😊');
  await say('Camille', 'Léa', 'Oui ! Vers 15 h au parc ?');
  await say('Léa', 'Camille', 'Parfait, j’apporte le goûter 🍰');
  await say('Camille', 'Léa', 'Super, à samedi alors 👋');
  const g = await call('Camille', 'group:create', { name: 'Week-end à la mer 🌊', memberIds: [users['Léa'].user.id, users.Hugo.user.id, users['Inès'].user.id] });
  const gsay = async (from, text) => { await call(from, 'message:send', { groupId: g.group?.id || g.id, text }); await sleep(30); };
  await gsay('Hugo', 'J’ai réservé la maison pour vendredi ! 🏠');
  await gsay('Inès', 'Trop bien, je prends la voiture 🚗');
  await gsay('Léa', 'Qui s’occupe des courses ?');
  await gsay('Camille', 'Moi ! Envoyez-moi vos envies 🛒');
  await call('Léa', 'status:post', { text: 'Vivement le week-end ☀️', bg: '#ef6c00' });
  Object.values(sock).forEach((s) => s.close());
  return { users, groupId: g.group?.id || g.id };
}

// ---------- Programme ----------
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'icone-512.png'), pngToRgba(fs.readFileSync(path.join(ROOT, 'public', 'icon-512.png'))));
  console.log('✓ icone-512.png (PNG 32 bits)');

  const { srv, dir } = await startDemoServer();
  const b = await openBrowser();
  try {
    await b.send('Page.enable');
    // Bannière 1024 x 500
    const svg = fs.readFileSync(path.join(ROOT, 'public', 'icon.svg'), 'utf8').replace('<svg ', '<svg width="260" height="260" style="border-radius:56px" ');
    const banner = `<html><body style="margin:0;width:1024px;height:500px;display:flex;align-items:center;gap:56px;padding:0 90px;box-sizing:border-box;background:linear-gradient(135deg,#4527a0,#2f80ed);font-family:Segoe UI,Roboto,sans-serif;color:#fff">${svg}<div><div style="font-size:96px;font-weight:700;line-height:1">Baro</div><div style="font-size:34px;margin-top:18px;opacity:.92">Discute, partage et appelle tes amis.</div><div style="font-size:26px;margin-top:14px;opacity:.8">🔒 Messages chiffrés de bout en bout</div></div></body></html>`;
    await go(b, 'data:text/html;charset=utf-8,' + encodeURIComponent(banner), 500);
    await shot(b, path.join(OUT, 'banniere-1024x500.png'), { width: 1024, height: 500 });
    console.log('✓ banniere-1024x500.png');

    // Captures d'écran (téléphone 1080 x 1920)
    const phone = { width: 432, height: 768, scale: 2.5 };
    const { users, groupId } = await demoData();
    await b.send('Emulation.setDeviceMetricsOverride', { width: phone.width, height: phone.height, deviceScaleFactor: phone.scale, mobile: true });
    await go(b, BASE + '/');
    await evaluate(b, "document.querySelector('.seg [data-mode=register]')?.click()");
    await shot(b, path.join(OUT, 'capture-1-inscription.png'), phone);
    await evaluate(b, `localStorage.setItem('token', ${JSON.stringify(users.Camille.token)})`);
    const clean = "document.getElementById('pushBanner')?.classList.add('hidden')";
    await go(b, BASE + '/', 2500);
    await evaluate(b, clean);
    await shot(b, path.join(OUT, 'capture-2-discussions.png'), phone);
    await go(b, `${BASE}/?c=u:${users['Léa'].user.id}`, 2500);
    await evaluate(b, clean);
    await shot(b, path.join(OUT, 'capture-3-conversation.png'), phone);
    await go(b, `${BASE}/?c=g:${groupId}`, 2500);
    await evaluate(b, clean);
    await shot(b, path.join(OUT, 'capture-4-groupe.png'), phone);
    console.log('✓ 4 captures d\'écran (1080 x 1920)');
  } finally {
    await b.close();
    srv.kill();
    await new Promise((r) => srv.on('exit', r));
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
  console.log(`\nImages prêtes dans ${OUT}`);
})().catch((e) => fail(e.stack || e.message));
