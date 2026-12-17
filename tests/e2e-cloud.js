// Baro avec ses données dans Supabase Storage (faux Supabase local) : sauvegarde, reprise après
// effacement du disque (comme Render), photos récupérées à la demande, suppression, erreurs.
// usage : node e2e-cloud.js <dossier chat-app>
const APP = process.argv[2];
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { io } = require(APP + '/node_modules/socket.io-client');
const PORT = 3998, MOCK = 3997, KEY = 'sb_secret_test123';
const URL = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let srv, dataDir, mockServer;
const cleanup = async () => {
  if (srv && srv.exitCode === null) srv.kill();
  mockServer?.close();
  await sleep(300);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
};
const assert = async (c, m) => { if (!c) { console.error('FAIL:', m); if (srv) console.error(srv.out.slice(-1500)); await cleanup(); process.exit(1); } console.log('ok -', m); };

// ---------- Faux Supabase Storage ----------
const store = { buckets: {}, objects: new Map() }; // "bucket/chemin" -> { buf, created }
const mock = { failDb: false, calls: [] };
const notFound = (res, what) => { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ statusCode: '404', error: 'not_found', message: what + ' not found' })); };
mockServer = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const u = decodeURIComponent(req.url.split('?')[0]);
    mock.calls.push(`${req.method} ${u}`);
    if (req.headers.apikey !== KEY) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end('{"message":"Invalid API key"}'); }
    if (req.headers.authorization) { res.writeHead(400); return res.end('{"message":"Invalid Compact JWS"}'); } // une clé sb_secret ne va pas dans Authorization
    let m;
    if (req.method === 'GET' && (m = /^\/storage\/v1\/bucket\/([^/]+)$/.exec(u))) {
      const b = store.buckets[m[1]];
      if (!b) return notFound(res, 'Bucket');
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(b));
    }
    if (req.method === 'POST' && u === '/storage/v1/bucket') {
      const j = JSON.parse(body);
      if (store.buckets[j.id]) { res.writeHead(409); return res.end('{}'); }
      store.buckets[j.id] = { id: j.id, name: j.name, public: !!j.public };
      res.writeHead(200); return res.end(JSON.stringify({ name: j.id }));
    }
    if (req.method === 'POST' && (m = /^\/storage\/v1\/object\/list\/([^/]+)$/.exec(u))) {
      const { prefix } = JSON.parse(body);
      const items = [...store.objects].filter(([k]) => k.startsWith(`${m[1]}/${prefix}/`)).map(([k, v]) => ({ name: k.slice(m[1].length + prefix.length + 2), id: k, created_at: new Date(v.created).toISOString() }));
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(items));
    }
    if (req.method === 'DELETE' && (m = /^\/storage\/v1\/object\/([^/]+)$/.exec(u))) {
      const { prefixes } = JSON.parse(body);
      const gone = prefixes.filter((p) => store.objects.delete(`${m[1]}/${p}`));
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(gone.map((name) => ({ name }))));
    }
    if ((m = /^\/storage\/v1\/object\/([^/]+)\/(.+)$/.exec(u))) {
      const key = `${m[1]}/${m[2]}`;
      if (!store.buckets[m[1]]) return notFound(res, 'Bucket');
      if (req.method === 'GET') {
        if (mock.failDb && m[2] === 'db.json') { res.writeHead(500); return res.end('panne'); }
        const o = store.objects.get(key);
        if (!o) return notFound(res, 'Object');
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); return res.end(o.buf);
      }
      if (req.method === 'POST') {
        if (store.objects.has(key) && req.headers['x-upsert'] !== 'true') { res.writeHead(400); return res.end('{"error":"Duplicate"}'); }
        store.objects.set(key, { buf: body, created: store.objects.get(key)?.created || Date.now() });
        res.writeHead(200); return res.end(JSON.stringify({ Key: key }));
      }
    }
    res.writeHead(404); res.end('?');
  });
});
const obj = (k) => store.objects.get('baro/' + k);

const start = (extra = {}, script = 'cloud-start.js') => {
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, HTTPS: '0', ANTISPAM_SCALE: '1000', SUPABASE_URL: `http://127.0.0.1:${MOCK}`, SUPABASE_SECRET_KEY: KEY, SUPABASE_DB_DELAY_MS: '300', ...extra };
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED', 'RENDER_EXTERNAL_URL']) delete env[k];
  srv = spawn(process.execPath, [path.join(APP, script)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.out = ''; srv.stdout.on('data', (d) => (srv.out += d)); srv.stderr.on('data', (d) => (srv.out += d));
  return new Promise(async (r) => { for (let i = 0; i < 100 && !srv.out.includes('Baro est lancé') && srv.exitCode === null; i++) await sleep(100); r(); });
};
const exited = () => new Promise((r) => (srv.exitCode !== null ? r(srv.exitCode) : srv.on('exit', (c) => r(c))));
const stop = async () => { srv.kill(); await exited(); };
const call = (s, ev, d) => new Promise((r) => s.emit(ev, d, r));
const conn = (t) => { const s = io(URL, { auth: { token: t } }); return new Promise((r) => s.on('connect', () => r(s))); };
const png = (color) => {
  // PNG 1×1 valide, couleur au choix (le contenu suffit à distinguer deux photos)
  const zlib = require('zlib');
  const crc = (b) => { let c, n = -1; for (const x of b) { c = (n ^ x) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; n = (n >>> 8) ^ c; } return (n ^ -1) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const raw = zlib.deflateSync(Buffer.from([0, ...color]));
  return 'data:image/png;base64,' + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', raw), chunk('IEND', Buffer.alloc(0))]).toString('base64');
};

(async () => {
  await new Promise((r) => mockServer.listen(MOCK, '127.0.0.1', r));
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-cloud-data-'));

  // 1. Premier démarrage : bucket privé créé, base vide
  await start();
  await assert(srv.out.includes('Baro est lancé'), 'Baro démarre avec Supabase');
  await assert(store.buckets.baro && store.buckets.baro.public === false, 'bucket « baro » créé, privé');
  await assert(/bucket « baro » créé, aucune donnée/.test(srv.out), 'message : premier démarrage');
  await sleep(600);
  await assert(!!obj('vapid.json'), 'clés de notification copiées dans Supabase');

  // 2. Activité : comptes, photo de profil
  const reg = (u) => fetch(URL + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret-' + u }) }).then((r) => r.json());
  const a = await reg('awa');
  await reg('bakary');
  const A = await conn(a.token);
  const r1 = await call(A, 'profile:avatar', { image: png([255, 0, 0]) });
  const avatar1 = r1.me.avatar;
  await sleep(900);
  const db1 = JSON.parse(obj('db.json').buf);
  await assert(db1.users.length === 2 && db1.users.some((u) => u.avatar === avatar1), 'base copiée dans Supabase (2 comptes, photo de profil)');
  await assert(!!obj('uploads/' + path.basename(avatar1)), 'photo copiée dans Supabase');
  const vapid1 = obj('vapid.json').buf.toString();
  A.disconnect();
  await stop();

  // 3. Le disque est effacé (comme à chaque réveil sur Render) : tout revient de Supabase
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir);
  await start();
  await assert(/récupéré : db\.json, vapid\.json/.test(srv.out), 'redémarrage : base et clés récupérées');
  await assert(fs.readFileSync(path.join(dataDir, 'vapid.json'), 'utf8') === vapid1, 'mêmes clés de notification (abonnements conservés)');
  const login = await fetch(URL + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'awa', password: 'secret-awa' }) }).then((r) => r.json());
  await assert(!!login.token, 'connexion avec le compte créé avant le redémarrage');
  await assert(!fs.existsSync(path.join(dataDir, 'uploads', path.basename(avatar1))), "la photo n'est pas encore sur le disque");
  const got = await fetch(URL + avatar1);
  const bytes = Buffer.from(await got.arrayBuffer());
  await assert(got.status === 200 && bytes.equals(obj('uploads/' + path.basename(avatar1)).buf), 'photo récupérée dans Supabase à la demande');
  await assert(fs.existsSync(path.join(dataDir, 'uploads', path.basename(avatar1))), 'puis gardée sur le disque');
  await assert((await fetch(URL + '/uploads/inexistant.jpg')).status === 404, 'photo inconnue : 404');
  await assert((await fetch(URL + '/uploads/..%2Fdb.json')).status === 404, 'pas d\'accès aux autres fichiers');

  // 4. Changement de photo : l'ancienne disparaît aussi de Supabase
  const A2 = await conn(login.token);
  const r2 = await call(A2, 'profile:avatar', { image: png([0, 0, 255]) });
  await sleep(900);
  await assert(!obj('uploads/' + path.basename(avatar1)) && !!obj('uploads/' + path.basename(r2.me.avatar)), 'ancienne photo supprimée de Supabase, nouvelle envoyée');
  A2.disconnect();
  await sleep(500);
  await stop();

  // 4b. Lancé par « node server.js » (commande de démarrage différente sur Render) : passe quand même par Supabase
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir);
  await start({}, 'server.js');
  // (la ligne « Données gardées… » arrive juste après « Baro est lancé » : on l'attend un peu)
  for (let i = 0; i < 30 && !/Données gardées dans Supabase/.test(srv.out); i++) await sleep(100);
  await assert(/récupéré : db\.json/.test(srv.out) && /Données gardées dans Supabase/.test(srv.out), 'node server.js : données récupérées dans Supabase aussi');
  const relog = await fetch(URL + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'awa', password: 'secret-awa' }) }).then((r) => r.json());
  await assert(!!relog.token, 'node server.js : connexion avec le compte existant');
  await stop();
  // 4c. Sur Render sans les variables Supabase : avertissement clair
  await start({ SUPABASE_URL: '', SUPABASE_SECRET_KEY: '', RENDER: 'true' }, 'server.js');
  await assert(/SANS Supabase/.test(srv.out), 'Render sans Supabase : avertissement dans le journal');
  await stop();

  // 5. Supabase en panne au démarrage : Baro refuse de démarrer (au lieu de repartir d'une base vide)
  const before = obj('db.json').buf;
  mock.failDb = true;
  await start();
  const code = await exited();
  await assert(code === 1 && /ne démarre pas/.test(srv.out), 'Supabase injoignable : Baro ne démarre pas');
  await assert(obj('db.json').buf.equals(before), 'la base en ligne est intacte');
  mock.failDb = false;

  // 6. Mauvaise clé : message clair
  await start({ SUPABASE_SECRET_KEY: 'sb_secret_faux' });
  await assert((await exited()) === 1 && /clé Supabase refusée/.test(srv.out), 'mauvaise clé : message clair, pas de démarrage');

  // 7. Bucket public : refusé (les photos seraient visibles par tous)
  store.buckets.baro.public = true;
  await start();
  await assert((await exited()) === 1 && /public/.test(srv.out), 'bucket public refusé');
  store.buckets.baro.public = false;

  // 8. Sans les variables Supabase : Baro marche comme avant, sans rien envoyer
  const n = mock.calls.length;
  await start({ SUPABASE_URL: '', SUPABASE_SECRET_KEY: '' });
  await assert(srv.out.includes('Baro est lancé') && mock.calls.length === n, 'sans Supabase : fonctionnement local inchangé');
  await stop();

  await cleanup();
  console.log('Tous les tests Supabase sont passés.');
  process.exit(0);
})().catch(async (e) => { console.error('FAIL:', e); await cleanup(); process.exit(1); });
