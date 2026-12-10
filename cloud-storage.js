// Stockage Supabase, pour un hébergeur sans disque permanent (ex. Render gratuit).
//
// Baro continue de travailler avec son dossier de données local (db.json, uploads/, vapid.json),
// et ce module en garde une copie dans un « bucket » privé de Supabase Storage :
//  - au démarrage (cloud-start.js), db.json et vapid.json sont rapatriés avant de lancer le serveur ;
//  - chaque fichier écrit est envoyé (db.json au plus toutes les 2 s, avec la dernière version) ;
//  - chaque fichier supprimé l'est aussi en ligne ;
//  - une photo absente du disque local est téléchargée à la demande (voir /uploads dans server.js).
//
// Activé seulement si SUPABASE_URL et SUPABASE_SECRET_KEY sont définis. Sinon, rien ne change.
// La clé secrète donne tous les droits sur le projet : elle ne doit jamais aller dans le navigateur.
const fs = require('fs');
const path = require('path');

// (espaces et retours à la ligne en trop, fréquents après un copier-coller, sont retirés)
// Sur Render, sans SUPABASE_URL : projet Supabase de Baro par défaut (l'adresse n'est pas secrète, seule la clé l'est)
const DEFAULT_URL = process.env.RENDER ? 'https://zufzyzjpnpjqorejwbcf.supabase.co' : '';
const BASE = (process.env.SUPABASE_URL || DEFAULT_URL).trim().replace(/\/(rest\/v1)?\/*$/, '').replace(/\/+$/, '');
const KEY = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const BUCKET = process.env.SUPABASE_BUCKET || 'baro';
const enabled = !!(BASE && KEY);
const DB_DELAY = Number(process.env.SUPABASE_DB_DELAY_MS) || 2000;

// Dossier de données : défini seulement après hydrate(). Avant ça, rien n'est envoyé, pour ne jamais
// écraser la copie en ligne avec des données locales (ex. « node server.js » lancé avec les variables Supabase).
let dataDir = null;

function headers(extra = {}) {
  const h = { apikey: KEY, ...extra };
  // Ancienne clé « service_role » (un JWT) : elle va aussi dans Authorization.
  // Les nouvelles clés secrètes (sb_secret_…) passent seulement par apikey.
  if (KEY.startsWith('eyJ')) h.Authorization = `Bearer ${KEY}`;
  return h;
}
const objectUrl = (name) => `${BASE}/storage/v1/object/${BUCKET}/${name.split('/').map(encodeURIComponent).join('/')}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Requête avec nouvelles tentatives si le réseau ou Supabase a un raté passager
async function call(url, opts = {}, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(30000) });
      if (r.status < 500 && r.status !== 429) return r;
      last = new Error(`Supabase a répondu ${r.status}`);
    } catch (e) {
      last = e;
    }
    if (i < tries - 1) await sleep(500 * 2 ** i);
  }
  throw last;
}
async function failure(r, what) {
  let detail = '';
  try { detail = (await r.text()).slice(0, 200); } catch {}
  if (r.status === 401 || r.status === 403 || /signature|invalid.*key|jwt|authorization/i.test(detail))
    return new Error(`${what} : clé Supabase refusée (vérifie SUPABASE_SECRET_KEY) — ${detail}`);
  return new Error(`${what} : Supabase a répondu ${r.status} — ${detail}`);
}
// Supabase Storage signale un objet absent par 404, ou par 400 avec « not_found » dans le corps
async function isNotFound(r) {
  if (r.status === 404) return true;
  if (r.status !== 400) return false;
  const t = await r.clone().text().catch(() => '');
  return /not.?found/i.test(t);
}

async function ensureBucket() {
  const r = await call(`${BASE}/storage/v1/bucket/${BUCKET}`, { headers: headers() });
  if (r.ok) {
    const b = await r.json();
    if (b.public) throw new Error(`Le bucket « ${BUCKET} » est public : rends-le privé dans Supabase (Storage → ${BUCKET} → Edit bucket)`);
    return 'existant';
  }
  if (!(await isNotFound(r))) throw await failure(r, 'Lecture du bucket');
  const c = await call(`${BASE}/storage/v1/bucket`, {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }),
  });
  if (!c.ok && c.status !== 409) throw await failure(c, 'Création du bucket');
  return 'créé';
}

async function download(name) {
  const r = await call(objectUrl(name), { headers: headers() });
  if (r.ok) return Buffer.from(await r.arrayBuffer());
  if (await isNotFound(r)) return null;
  throw await failure(r, `Téléchargement de ${name}`);
}
async function upload(name, buf) {
  const r = await call(objectUrl(name), {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/octet-stream', 'x-upsert': 'true', 'Cache-Control': 'no-cache' }),
    body: buf,
  });
  if (!r.ok) throw await failure(r, `Envoi de ${name}`);
}
async function removeMany(names) {
  if (!names.length) return;
  const r = await call(`${BASE}/storage/v1/object/${BUCKET}`, {
    method: 'DELETE',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ prefixes: names }),
  });
  if (!r.ok && !(await isNotFound(r))) throw await failure(r, 'Suppression');
}
// Liste les fichiers d'un dossier : [{ name, created_at }]
async function list(prefix) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const r = await call(`${BASE}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!r.ok) throw await failure(r, 'Liste des fichiers');
    const page = (await r.json()).filter((f) => f.id); // les sous-dossiers n'ont pas d'id
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

// Démarrage : rapatrie la base et les clés de notification. En cas de doute, on s'arrête
// plutôt que de démarrer avec une base vide qui écraserait la vraie.
async function hydrate(dir) {
  if (!/^(sb_secret_|eyJ)/.test(KEY)) throw new Error(`SUPABASE_SECRET_KEY ne ressemble pas à une clé secrète Supabase (elle doit commencer par sb_secret_, ici elle commence par « ${KEY.slice(0, 6)}… »)`);
  fs.mkdirSync(path.join(dir, 'uploads'), { recursive: true });
  const bucket = await ensureBucket();
  const found = [];
  for (const name of ['db.json', 'vapid.json']) {
    const buf = await download(name);
    if (buf) {
      if (name.endsWith('.json')) JSON.parse(buf.toString('utf8')); // fichier abîmé : on refuse de démarrer
      fs.writeFileSync(path.join(dir, name), buf);
      found.push(name);
    } else fs.rmSync(path.join(dir, name), { force: true }); // la copie en ligne fait foi
  }
  dataDir = dir;
  return { bucket, found };
}

// ---------- File d'envoi (un fichier à la fois, dans l'ordre) ----------
const pending = new Map(); // nom -> 'put' | 'del'
let dbTimer = null;
let running = null;
let lastError = null;

function queue(name, op) {
  if (!enabled || !dataDir) return;
  pending.delete(name); // la dernière opération gagne (ex. fichier supprimé avant son envoi)
  pending.set(name, op);
  if (!running) running = work().finally(() => { running = null; });
}
async function work() {
  while (pending.size) {
    const [name, op] = pending.entries().next().value;
    pending.delete(name);
    try {
      if (op === 'del') await removeMany([name]);
      else {
        let buf;
        try { buf = fs.readFileSync(path.join(dataDir, name)); } catch { continue; } // supprimé entre-temps
        await upload(name, buf);
      }
      if (lastError) console.log('☁️  Supabase : envois rétablis.');
      lastError = null;
    } catch (e) {
      if (!lastError) console.error('☁️  Supabase :', e.message);
      lastError = e;
      if (!pending.has(name)) pending.set(name, op); // on réessaiera
      await sleep(5000);
    }
  }
}
// Un fichier vient d'être écrit dans le dossier de données (chemin relatif, ex. « uploads/x.bin »)
function saved(name) {
  if (!enabled) return;
  if (name !== 'db.json') return queue(name, 'put');
  // La base change sans arrêt : on envoie la dernière version au plus toutes les DB_DELAY ms
  if (!dbTimer) dbTimer = setTimeout(() => { dbTimer = null; queue('db.json', 'put'); }, DB_DELAY);
}
function removed(name) {
  if (enabled) queue(name, 'del');
}
// Arrêt du serveur : on attend que tout soit parti (avec une limite de temps)
async function flush(ms = 10000) {
  if (!enabled) return true;
  if (dbTimer) {
    clearTimeout(dbTimer);
    dbTimer = null;
    queue('db.json', 'put');
  }
  const end = Date.now() + ms;
  while ((running || pending.size) && Date.now() < end) await sleep(100);
  return !pending.size && !running;
}

// Photo absente du disque local (après un redémarrage) : téléchargée puis gardée en cache
async function fetchToCache(name) {
  if (!dataDir) return false;
  const buf = await download(name);
  if (!buf) return false;
  fs.writeFileSync(path.join(dataDir, name), buf);
  return true;
}

module.exports = { enabled, BUCKET, ready: () => enabled && !!dataDir, hydrate, saved, removed, flush, fetchToCache, list, removeMany, ensureBucket, download, upload, status: () => ({ pending: pending.size, error: lastError?.message || null }) };
