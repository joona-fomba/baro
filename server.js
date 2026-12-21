// Baro : serveur Express + Socket.IO
// Données stockées dans data/db.json (suffisant pour un prototype).

const express = require('express');
const http = require('http');
const https = require('https');
const QRCode = require('qrcode');
const { setupLocalHttps, lanAddresses } = require('./https-local');
const phonePage = require('./phone-page');
const { privacyPage, termsPage, deletePage } = require('./legal-pages');
const { loadTurnConfig, iceConfigFor, describeTurn } = require('./turn-config');
const { Server } = require('socket.io');
const crypto = require('crypto');
const webpush = require('web-push');
const fs = require('fs');
const path = require('path');
const cloud = require('./cloud-storage'); // copie des données dans Supabase (voir cloud-start.js)
// Lancé par « node server.js » avec les variables Supabase : on passe d'abord par cloud-start.js,
// qui rapatrie les données puis relance ce fichier.
if (cloud.enabled && !cloud.ready()) {
  require('./cloud-start');
  return;
}
if (process.env.RENDER && !cloud.enabled) {
  console.warn('⚠️  Hébergé sur Render SANS Supabase : comptes, messages et photos seront effacés à chaque mise en veille.');
  console.warn('   Ajoute SUPABASE_URL et SUPABASE_SECRET_KEY dans Render → Environment.');
}

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
// Adresse publique quand Baro est en ligne (ex. https://baro.mon-domaine.fr) ; vide en local
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
// Code d'invitation demandé à l'inscription (vide = inscription libre)
const INVITE_CODE = process.env.INVITE_CODE || '';
// Adresse de contact affichée dans la politique de confidentialité (exigée par le Play Store)
const CONTACT_EMAIL = process.env.CONTACT_EMAIL || '';
// En ligne, il faut accepter les conditions d'utilisation pour s'inscrire
const TERMS_REQUIRED = !!PUBLIC_URL || process.env.TERMS_REQUIRED === '1';
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const STATUS_TTL = 24 * 60 * 60 * 1000; // 24 h
const MAX_IMAGE = 3 * 1024 * 1024; // 3 Mo
const MAX_VIDEO = 16 * 1024 * 1024; // 16 Mo (l'appli compresse les vidéos plus lourdes avant l'envoi)
const MAX_FILE = 16 * 1024 * 1024; // documents : 16 Mo
const STATUS_COLORS = ['#4a5fd8', '#6a1b9a', '#c62828', '#ef6c00', '#2e7d32', '#1565c0', '#37474f'];
const STATUS_REACTIONS = ['❤️', '😂', '😮', '😢', '👏', '🔥']; // mêmes emojis que dans l'appli

// ---------- Stockage ----------
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
let db = { users: [], sessions: {}, friendships: [], messages: [], statuses: [], groups: [], blocks: [], reports: [], pushSubs: [], devices: [], declines: [], scheduled: [], calls: [], helpVoices: {} };
if (fs.existsSync(DB_FILE)) db = { ...db, ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) };

// Migration : anciens groupes à administrateur unique -> liste d'administrateurs + créateur
db.groups.forEach((g) => {
  if (!g.admins) {
    g.admins = g.admin ? [g.admin] : g.members.slice(0, 1);
    g.creator = g.creator || g.admin || g.members[0];
    delete g.admin;
  }
});

// ---------- Notifications push (Web Push + clés VAPID) ----------
// Les clés VAPID identifient ce serveur auprès des services de push des navigateurs.
// Elles sont créées au premier lancement. Ne les change pas : les abonnements existants deviendraient invalides.
const VAPID_FILE = path.join(DATA_DIR, 'vapid.json');
if (!fs.existsSync(VAPID_FILE)) {
  fs.writeFileSync(VAPID_FILE, JSON.stringify(webpush.generateVAPIDKeys()));
  cloud.saved('vapid.json');
}
const vapid = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
webpush.setVapidDetails(process.env.VAPID_SUBJECT || PUBLIC_URL || 'mailto:contact@papote.example', vapid.publicKey, vapid.privateKey);

// Écriture groupée (200 ms) et atomique (fichier temporaire puis renommage)
let saveTimer = null;
function writeDb() {
  clearTimeout(saveTimer);
  saveTimer = null;
  fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(db));
  // Sous Windows, le remplacement échoue si un autre programme (antivirus, sauvegarde…) lit
  // le fichier à cet instant : on réessaie un peu plus tard au lieu d'arrêter le serveur.
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(DB_FILE + '.tmp', DB_FILE);
      break;
    } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || i >= 4) {
        console.error('⚠️  Sauvegarde de la base reportée :', e.code || e.message);
        saveTimer = setTimeout(writeDb, 1000);
        return;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); // courte pause, puis on réessaie
    }
  }
  cloud.saved('db.json');
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeDb, 200);
}

const newId = () => crypto.randomUUID();

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function checkPassword(pw, stored) {
  const [salt, hash] = stored.split(':');
  return crypto.timingSafeEqual(crypto.scryptSync(pw, salt, 64), Buffer.from(hash, 'hex'));
}

function saveImage(dataUrl) {
  const m = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) throw new Error('Image invalide');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_IMAGE) throw new Error('Image trop lourde (3 Mo max)');
  const name = newId() + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  cloud.saved('uploads/' + name);
  return '/uploads/' + name;
}
// Vidéo de statut (non chiffrée, comme les photos de statut) : on vérifie que c'est bien une vidéo
function saveVideo(dataUrl) {
  const m = /^data:video\/(mp4|webm|quicktime)(?:;[^,]*)?;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) throw new Error('Vidéo invalide (MP4 ou WebM)');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_VIDEO) throw new Error('Vidéo trop lourde (16 Mo max)');
  const isWebm = buf.length > 4 && buf.readUInt32BE(0) === 0x1a45dfa3;
  const isMp4 = buf.length > 12 && buf.toString('latin1', 4, 8) === 'ftyp';
  if (!(m[1] === 'webm' ? isWebm : isMp4)) throw new Error('Vidéo invalide (MP4 ou WebM)');
  const name = newId() + '.' + (m[1] === 'webm' ? 'webm' : m[1] === 'quicktime' ? 'mov' : 'mp4');
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  cloud.saved('uploads/' + name);
  return '/uploads/' + name;
}
const STATUS_VIDEO_SECONDS = 60;
const MAX_STATUS_AUDIO = 3 * 1024 * 1024; // 60 s de voix ≈ 400 Ko : large marge
// Statut vocal (non chiffré, comme les autres statuts) : on vérifie que c'est bien un fichier son
function saveAudio(dataUrl) {
  const m = /^data:audio\/(webm|ogg|mp4)(?:;[^,]*)?;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) throw new Error('Enregistrement invalide');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_STATUS_AUDIO) throw new Error('Enregistrement trop lourd (3 Mo max)');
  const ok = m[1] === 'webm' ? buf.length > 4 && buf.readUInt32BE(0) === 0x1a45dfa3
    : m[1] === 'ogg' ? buf.toString('latin1', 0, 4) === 'OggS'
      : buf.length > 12 && buf.toString('latin1', 4, 8) === 'ftyp';
  if (!ok) throw new Error('Enregistrement invalide');
  const name = newId() + '.' + (m[1] === 'mp4' ? 'm4a' : m[1] === 'ogg' ? 'ogg' : 'weba');
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  cloud.saved('uploads/' + name);
  return '/uploads/' + name;
}
const statusFiles = (s) => [s.image, s.video, s.poster, s.audio].filter(Boolean);

// ---------- Chiffrement de bout en bout ----------
// Le serveur ne voit jamais le contenu des messages chiffrés : il stocke une « enveloppe » opaque
// et des fichiers photo chiffrés. Il vérifie seulement la forme, pas le contenu.
const isB64 = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max && /^[A-Za-z0-9+/=]+$/.test(s);

function cleanEnvelope(enc, uid) {
  if (!enc || typeof enc !== 'object' || enc.v !== 1) throw new Error('Message chiffré invalide');
  const sender = db.devices.find((d) => d.id === enc.sd && d.userId === uid && !d.revoked);
  if (!sender) throw new Error("Cet appareil n'est pas enregistré pour le chiffrement : recharge la page");
  // ct : texte chiffré (+ miniature d'une vidéo, d'où la marge)
  if (!isB64(enc.iv, 32) || !isB64(enc.ct, 64000) || !isB64(enc.spk, 200) || (enc.ii != null && !isB64(enc.ii, 32)))
    throw new Error('Message chiffré invalide');
  const entries = Object.entries(enc.keys && typeof enc.keys === 'object' ? enc.keys : {});
  if (!entries.length || entries.length > 600) throw new Error('Message chiffré invalide');
  const keys = {};
  for (const [deviceId, k] of entries) {
    if (!isB64(k?.iv, 32) || !isB64(k?.wk, 200)) throw new Error('Message chiffré invalide');
    keys[String(deviceId).slice(0, 64)] = { iv: k.iv, wk: k.wk };
  }
  return { v: 1, sd: enc.sd, spk: enc.spk, iv: enc.iv, ct: enc.ct, ii: enc.ii || null, keys };
}

// Pièce jointe chiffrée : le serveur ne peut pas vérifier son contenu, il la stocke telle quelle
function saveEncrypted(b64, max = MAX_IMAGE) {
  if (!isB64(b64, Math.ceil((max + 64) / 3) * 4)) throw new Error(`Pièce jointe chiffrée invalide ou trop lourde (${max / 1024 / 1024} Mo max)`);
  const name = newId() + '.bin';
  fs.writeFileSync(path.join(UPLOAD_DIR, name), Buffer.from(b64, 'base64'));
  cloud.saved('uploads/' + name);
  return '/uploads/' + name;
}

function removeUpload(url) {
  if (!url || !url.startsWith('/uploads/')) return;
  fs.rm(path.join(UPLOAD_DIR, path.basename(url)), { force: true }, () => {});
  cloud.removed('uploads/' + path.basename(url));
}

// ---------- Helpers métier ----------
const userById = (id) => db.users.find((u) => u.id === id);
const publicUser = (u) => ({ id: u.id, username: u.username, avatar: u.avatar || null, ...(u.about ? { about: u.about } : {}) });
// 🗓️ Disponibilité : « Occupé » ou « En réunion », jusqu'à une heure donnée (ou jusqu'à ce qu'on la change).
// Les appels ne sonnent pas : l'appelant est prévenu tout de suite.
const BUSY_KINDS = ['busy', 'meeting'];
const BUSY_MINUTES = [30, 60, 120, 240, 480, 0]; // 0 = jusqu'à ce que je change
const busyOf = (u) => (u?.busy && (!u.busy.until || u.busy.until > Date.now()) ? u.busy : null);
const withBusy = (u) => (busyOf(u) ? { busy: busyOf(u) } : {});
// Petite phrase sous le nom : une ligne, 100 caractères max, sans caractères de contrôle
const ABOUT_MAX = 100;
const cleanAbout = (s) => [...String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f​-\u200F\u202A-\u202E\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, ABOUT_MAX).join('').trim();
const findFriendship = (a, b) =>
  db.friendships.find((f) => (f.from === a && f.to === b) || (f.from === b && f.to === a));
const areFriends = (a, b) => findFriendship(a, b)?.status === 'accepted';
// Statuts : visibles par les amis, sauf ceux que l'auteur a exclus (« tous sauf… »)
const canSeeStatus = (viewer, author) => areFriends(viewer, author) && !userById(author)?.statusHide?.includes(viewer);
const friendIds = (uid) =>
  db.friendships
    .filter((f) => f.status === 'accepted' && (f.from === uid || f.to === uid))
    .map((f) => (f.from === uid ? f.to : f.from));
const between = (a, b) => (m) => (m.from === a && m.to === b) || (m.from === b && m.to === a);

// ---------- Blocage ----------
const hasBlocked = (a, b) => db.blocks.some((x) => x.by === a && x.user === b);
const blockedIds = (uid) => db.blocks.filter((x) => x.by === uid).map((x) => x.user);

// ---------- Modération ----------
// Modérateurs : les pseudos listés dans la variable ADMINS (séparés par des virgules).
// Sans ADMINS, le plus ancien compte. (En ligne, on fixe ADMINS : sinon le premier inconnu à s'inscrire deviendrait modérateur.)
const ADMINS = (process.env.ADMINS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const isModerator = (u) => !!u && (u.moderator === true || ADMINS.includes(u.username.toLowerCase()));
function ensureModerator() {
  if (ADMINS.length) return;
  if (db.users.length && !db.users.some((u) => u.moderator)) {
    db.users[0].moderator = true;
    save();
  }
}
ensureModerator();

const REPORT_REASONS = {
  spam: 'Spam ou arnaque',
  harassment: 'Harcèlement ou menaces',
  inappropriate: 'Contenu choquant ou inapproprié',
  minor: "Mise en danger d'un mineur",
  fake: 'Faux profil ou usurpation',
  other: 'Autre',
};

// ---------- Groupes ----------
const MAX_GROUP = 50;
const groupById = (id) => db.groups.find((g) => g.id === id);
const isMember = (g, uid) => !!g && g.members.includes(uid);
const uname = (id) => userById(id)?.username || 'Ancien membre';

// Appels vidéo de groupe en cours (en mémoire) : groupId -> { participants: Map(userId -> socketId), startedAt }
// Chaque participant est relié directement à chacun des autres (« mesh ») : au-delà de 8, ça sature.
const MAX_CALL = 8;
const calls = new Map();
const callParticipants = (gid) => (calls.has(gid) ? [...calls.get(gid).participants.keys()] : []);

// État de l'appel envoyé aux membres du groupe
function callState(gid) {
  const c = calls.get(gid);
  // recording : 🔴 participants en train d'enregistrer l'appel (tout le monde le voit, même en arrivant après)
  // hands : ✋ mains levées, dans l'ordre (la première levée d'abord)
  return { groupId: gid, participants: callParticipants(gid), audio: !!c?.audio, recording: c?.recording ? [...c.recording] : [], hands: c?.hands || [],
    micOff: c?.micOff ? [...c.micOff] : [] }; // 🔇 micros coupés
}
function emitCallState(g, extra = []) {
  toUsers(...new Set([...g.members, ...extra])).emit('gcall:state', callState(g.id));
}

function leaveCall(gid, userId) {
  const c = calls.get(gid);
  if (!c || !c.participants.has(userId)) return;
  c.participants.delete(userId);
  c.recording?.delete(userId); // (son enregistrement s'arrête avec son départ)
  if (c.hands) c.hands = c.hands.filter((i) => i !== userId); // (sa main se baisse)
  c.micOff?.delete(userId);
  // Prévient les autres participants et la personne elle-même (utile si elle a été retirée du groupe)
  toUsers(userId, ...c.participants.keys()).emit('gcall:left', { groupId: gid, userId });
  const g = groupById(gid);
  if (!c.participants.size) {
    calls.delete(gid);
    if (g) {
      const minutes = Math.max(1, Math.round((Date.now() - c.startedAt) / 60000));
      const m = addSystemMessage(g, userId, `${c.audio ? '📞 Appel audio' : '📹 Appel vidéo'} terminé · ${minutes} min`);
      save();
      toUsers(...g.members).emit('message:new', m);
    }
  }
  if (g) emitCallState(g, [userId]);
}

// « Supprimer pour moi » : le message reste pour les autres mais n'est plus envoyé à cette personne
const hiddenFrom = (m, uid) => !!m.hiddenFor?.includes(uid);
// Version d'un message envoyée aux navigateurs (sans la liste de ceux qui l'ont masqué)
const msgView = (m) => {
  if (!m?.hiddenFor) return m;
  const { hiddenFor, ...rest } = m;
  return rest;
};
const DELETE_FOR_ALL_DELAY = 48 * 3600 * 1000; // l'auteur peut supprimer pour tout le monde pendant 48 h
const EDIT_DELAY = 15 * 60 * 1000; // l'auteur peut modifier son message pendant 15 min
// Position en direct : durées possibles (15 min, 1 h, 8 h)
const LIVE_CHOICES = [15 * 60 * 1000, 3600 * 1000, 8 * 3600 * 1000];
// Messages éphémères : durées possibles (0 = désactivés)
const DAY = 24 * 3600 * 1000;
const EPHEMERAL_CHOICES = { 0: 'désactivés', [DAY]: '24 heures', [7 * DAY]: '7 jours', [90 * DAY]: '90 jours' };

// Un membre ne voit que les messages postés après son arrivée dans le groupe (all : y compris ceux qu'il a masqués)
const groupMessages = (g, uid, all = false) =>
  db.messages.filter((m) => m.group === g.id && m.at >= (g.joined[uid] || 0) && (all || !hiddenFrom(m, uid)));

function groupView(g, uid) {
  const conv = groupMessages(g, uid);
  return {
    id: g.id,
    name: g.name,
    photo: g.photo || null,
    admins: g.admins,
    creator: g.creator,
    joined: g.joined,
    createdAt: g.createdAt,
    members: g.members.map((i) => publicUser(userById(i))),
    call: callParticipants(g.id), // participants de l'appel en cours ([] si aucun)
    callAudio: !!calls.get(g.id)?.audio, // 📞 appel audio (sinon vidéo)
    ephemeral: g.ephemeral || 0,
    last: msgView(conv[conv.length - 1]) || null,
    unread: conv.filter((m) => !m.system && !m.deleted && m.from !== uid && !m.readBy.includes(uid) && !hasBlocked(uid, m.from)).length,
    mentioned: conv.some((m) => m.mentions?.includes(uid) && !m.deleted && !m.readBy.includes(uid) && !hasBlocked(uid, m.from)), // mention non lue
  };
}

function addSystemMessage(g, from, text) {
  const m = { id: newId(), from, group: g.id, system: true, text, at: Date.now(), readBy: [] };
  db.messages.push(m);
  return m;
}

// Retire un membre ; supprime le groupe s'il devient vide. Renvoie le message système éventuel.
function leaveGroup(g, userId, reason = `${uname(userId)} a quitté le groupe`) {
  g.members = g.members.filter((i) => i !== userId);
  delete g.joined[userId];
  if (!g.members.length) {
    db.messages.filter((m) => m.group === g.id).forEach((m) => removeUpload(m.image));
    db.messages = db.messages.filter((m) => m.group !== g.id);
    removeUpload(g.photo);
    db.groups = db.groups.filter((x) => x !== g);
    return null;
  }
  let text = reason;
  g.admins = g.admins.filter((i) => i !== userId);
  if (!g.admins.length) {
    // Plus aucun administrateur : le membre le plus ancien prend le relais
    g.admins = [g.members[0]];
    text += ` · ${uname(g.members[0])} est maintenant administrateur`;
  }
  return addSystemMessage(g, userId, text);
}

// « Vu à 14:32 » : heure de la dernière déconnexion d'un ami. Réciproque, comme ailleurs :
// qui cache la sienne ne voit pas non plus celle des autres.
function lastSeenFor(viewerId, userId) {
  const viewer = userById(viewerId), u = userById(userId);
  if (!viewer || !u || viewer.hideLastSeen || u.hideLastSeen) return null;
  return u.lastSeen || null;
}

function friendsState(uid) {
  const friends = friendIds(uid)
    .map((fid) => {
      const conv = db.messages.filter((m) => between(uid, fid)(m) && !hiddenFrom(m, uid));
      return {
        ...publicUser(userById(fid)),
        ...withBusy(userById(fid)),
        online: online.has(fid),
        lastSeen: online.has(fid) ? null : lastSeenFor(uid, fid),
        last: msgView(conv[conv.length - 1]) || null,
        unread: conv.filter((m) => m.to === uid && !m.readAt && !m.deleted && !m.system).length,
        ephemeral: findFriendship(uid, fid)?.ephemeral || 0,
      };
    })
    .sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0));
  const pending = db.friendships.filter((f) => f.status === 'pending');
  const groups = db.groups.filter((g) => isMember(g, uid)).map((g) => groupView(g, uid));
  return {
    friends,
    groups,
    blocked: blockedIds(uid).map(userById).filter(Boolean).map(publicUser),
    incoming: pending.filter((f) => f.to === uid).map((f) => ({ id: f.id, user: publicUser(userById(f.from)) })),
    outgoing: pending.filter((f) => f.from === uid).map((f) => ({ id: f.id, user: publicUser(userById(f.to)) })),
  };
}

function purgeStatuses() {
  const now = Date.now();
  const expired = db.statuses.filter((s) => s.expiresAt <= now);
  if (!expired.length) return;
  expired.forEach((s) => statusFiles(s).forEach(removeUpload));
  db.statuses = db.statuses.filter((s) => s.expiresAt > now);
  save();
}
setInterval(purgeStatuses, 10 * 60 * 1000);

// ---------- Suppression automatique des vieux fichiers ----------
// Les photos, vidéos et messages vocaux des discussions sont effacés du serveur au bout de
// MEDIA_RETENTION_DAYS jours (90 par défaut, 0 = jamais). Le message reste, marqué « expiré ».
// Les fichiers qui ne servent plus à rien (orphelins) sont aussi effacés.
const MEDIA_RETENTION_DAYS = (() => {
  const raw = process.env.MEDIA_RETENTION_DAYS;
  const n = raw === undefined || raw === '' ? 90 : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 90;
})();
const ORPHAN_GRACE = 24 * 3600 * 1000; // un fichier tout juste envoyé n'est jamais considéré comme orphelin

// Même nettoyage dans Supabase (le disque local d'un hébergeur comme Render n'a qu'une partie des fichiers)
async function purgeCloudOrphans(used) {
  try {
    const old = (await cloud.list('uploads')).filter((f) => !used.has(f.name) && Date.now() - Date.parse(f.created_at) > ORPHAN_GRACE);
    for (let i = 0; i < old.length; i += 100) await cloud.removeMany(old.slice(i, i + 100).map((f) => 'uploads/' + f.name));
    if (old.length) console.log(`Nettoyage Supabase : ${old.length} fichier(s) inutilisé(s) supprimés.`);
  } catch (e) {
    console.error('☁️  Nettoyage Supabase :', e.message);
  }
}
function purgeOldFiles() {
  let expired = 0;
  if (MEDIA_RETENTION_DAYS > 0) {
    const cutoff = Date.now() - MEDIA_RETENTION_DAYS * 24 * 3600 * 1000;
    for (const m of db.messages) {
      if (m.image && !m.system && m.at < cutoff) {
        removeUpload(m.image);
        m.image = null;
        m.mediaExpired = true;
        expired++;
      }
    }
    if (expired) save();
  }
  // Orphelins : seulement si la base contient bien des comptes (sécurité si db.json manquait)
  let orphans = 0;
  if (db.users.length) {
    const used = new Set();
    const keep = (url) => url && url.startsWith('/uploads/') && used.add(path.basename(url));
    db.messages.forEach((m) => keep(m.image));
    db.users.forEach((u) => keep(u.avatar));
    db.groups.forEach((g) => keep(g.photo));
    db.statuses.forEach((s) => statusFiles(s).forEach(keep));
    db.scheduled.forEach((s) => keep(s.image)); // photo d'un message programmé, en attente d'envoi
    Object.values(db.helpVoices || {}).forEach(keep); // 🎤 voix de l'aide enregistrées par la modération
    let files = [];
    try { files = fs.readdirSync(UPLOAD_DIR); } catch {}
    for (const f of files) {
      if (used.has(f)) continue;
      const file = path.join(UPLOAD_DIR, f);
      try {
        const st = fs.statSync(file);
        if (st.isFile() && Date.now() - st.mtimeMs > ORPHAN_GRACE) {
          fs.rmSync(file, { force: true });
          orphans++;
        }
      } catch {}
    }
    if (cloud.ready()) purgeCloudOrphans(used);
  }
  if (expired || orphans) {
    console.log(`Nettoyage : ${expired} pièce(s) jointe(s) de plus de ${MEDIA_RETENTION_DAYS} jours et ${orphans} fichier(s) inutilisé(s) supprimés.`);
  }
  return { expired, orphans };
}
setTimeout(purgeOldFiles, Number(process.env.PURGE_DELAY_MS) || 60 * 1000); // peu après le démarrage
setInterval(purgeOldFiles, 6 * 3600 * 1000);

// Messages éphémères arrivés à échéance : effacés pour de bon (pièce jointe comprise)
function purgeEphemeral() {
  const now = Date.now();
  const gone = db.messages.filter((m) => m.expiresAt && m.expiresAt <= now);
  if (!gone.length) return 0;
  const ids = new Set(gone.map((m) => m.id));
  db.messages = db.messages.filter((m) => !ids.has(m.id));
  const byUser = new Map(); // destinataire → ids à retirer
  for (const m of gone) {
    removeUpload(m.image);
    const g = m.group ? groupById(m.group) : null;
    for (const u of g ? g.members : [m.from, m.to]) {
      if (!byUser.has(u)) byUser.set(u, []);
      byUser.get(u).push(m.id);
    }
  }
  save();
  for (const [u, list] of byUser) toUsers(u).emit('messages:expired', { ids: list });
  return gone.length;
}
setInterval(purgeEphemeral, Number(process.env.EPHEMERAL_SWEEP_MS) || 60 * 1000);

// Crée et distribue un message (envoyé tout de suite, ou message programmé arrivé à son heure)
// 📶 Identifiants « client » des derniers messages reçus (personne|cid -> id du message), en mémoire :
// un message renvoyé après une coupure n'est pas distribué deux fois
const sentCids = new Map();
function rememberCid(key, id) {
  sentCids.set(key, id);
  if (sentCids.size > 20000) sentCids.delete(sentCids.keys().next().value); // les plus anciens partent
}

function deliverMessage(from, { g, to, text = '', image = null, kind, envelope, mentioned = [], live }) {
  const ttl = (g ? g.ephemeral : findFriendship(from, to)?.ephemeral) || 0; // messages éphémères
  const now = Date.now();
  const message = {
    id: newId(),
    from,
    text,
    image,
    ...(kind ? { kind } : {}),
    ...(live ? { live: { until: now + live } } : {}), // position en direct : mises à jour chiffrées dans live.enc
    ...(envelope ? { enc: envelope } : {}),
    at: now,
    ...(ttl ? { expiresAt: now + ttl } : {}),
    ...(mentioned.length ? { mentions: mentioned } : {}),
    ...(g ? { group: g.id, readBy: [] } : { to, readAt: null }),
  };
  db.messages.push(message);
  save();
  toUsers(...(g ? g.members : [from, to])).emit('message:new', message);
  const me = userById(from);
  if (g) {
    g.members
      // Une mention passe outre la sourdine
      .filter((i) => i !== from && !hasBlocked(i, from) && (!isMuted(i, 'g:' + g.id) || mentioned.includes(i)))
      .forEach((i) => pushTo(i, {
        title: g.name, tag: 'g:' + g.id, url: '/?c=g:' + g.id, icon: g.photo, msg: true, m: message, who: me.username, mention: mentioned.includes(i),
        body: mentioned.includes(i) ? `📣 ${me.username} t'a mentionné` : `${me.username} : ${preview(message)}`,
      }));
  } else if (!isMuted(to, 'u:' + from)) {
    pushTo(to, { title: me.username, body: preview(message), tag: 'u:' + from, url: '/?c=u:' + from, icon: me.avatar, msg: true, m: message });
  }
  return message;
}

// Messages programmés : chiffrés sur l'appareil au moment où on les écrit, gardés par le serveur
// (qui ne peut pas les lire) et envoyés à l'heure choisie, même si le téléphone est éteint.
const SCHEDULE_MAX = 50; // messages en attente par personne
const SCHEDULE_MAX_AHEAD = 365 * DAY;
const scheduleTarget = (s) => (s.group ? { groupId: s.group } : { friendId: s.to });
function sendScheduled() {
  const now = Date.now();
  const due = db.scheduled.filter((s) => s.sendAt <= now);
  if (!due.length) return 0;
  db.scheduled = db.scheduled.filter((s) => s.sendAt > now);
  for (const s of due.sort((a, b) => a.sendAt - b.sendAt)) {
    const g = s.group ? groupById(s.group) : null;
    const user = userById(s.from);
    // Toujours ami, toujours membre du groupe ? Sinon le message n'est pas envoyé
    const ok = !!user && !user.banned && (s.group ? isMember(g, s.from) : areFriends(s.from, s.to));
    if (!ok) removeUpload(s.image);
    if (ok) deliverMessage(s.from, { g, to: s.to, envelope: s.enc, image: s.image || null, mentioned: g ? (s.mentions || []).filter((i) => g.members.includes(i)) : [] });
    toUsers(s.from).emit('scheduled:changed', { ...scheduleTarget(s), ...(ok ? { sent: s.id } : { failed: s.id }) });
  }
  save();
  return due.length;
}
setInterval(sendScheduled, Number(process.env.SCHEDULE_SWEEP_MS) || 10 * 1000);

// ---------- Anti-spam : limitation du nombre d'actions ----------
// « Seau de jetons » : chaque action consomme un jeton ; le seau se remplit à vitesse constante.
// On autorise donc de courtes rafales (capacité du seau) mais pas un débit soutenu.
// ANTISPAM_SCALE multiplie toutes les limites (ex. 1000 pour les tests automatiques).
const SCALE = Number(process.env.ANTISPAM_SCALE) || 1;
class RateLimiter {
  constructor(capacity, perSeconds) {
    this.capacity = capacity * SCALE;
    this.rate = this.capacity / perSeconds; // jetons regagnés par seconde
    this.buckets = new Map();
  }
  bucket(key) {
    const now = Date.now();
    let b = this.buckets.get(key);
    if (!b) this.buckets.set(key, (b = { tokens: this.capacity, at: now }));
    b.tokens = Math.min(this.capacity, b.tokens + ((now - b.at) / 1000) * this.rate);
    b.at = now;
    return b;
  }
  // Secondes à attendre avant de pouvoir agir (0 = autorisé), sans rien consommer
  wait(key, cost = 1) {
    const b = this.bucket(key);
    return b.tokens >= cost ? 0 : Math.ceil((cost - b.tokens) / this.rate);
  }
  // Consomme un jeton si possible ; sinon renvoie l'attente en secondes
  take(key, cost = 1) {
    const w = this.wait(key, cost);
    if (!w) this.bucket(key).tokens -= cost;
    return w;
  }
  cleanup() {
    for (const [k, b] of this.buckets) if (b.tokens + ((Date.now() - b.at) / 1000) * this.rate >= this.capacity) this.buckets.delete(k);
  }
}

const LIMITS = {
  message: [new RateLimiter(15, 30), 'Tu envoies trop de messages', 'messages'], // rafale de 15, puis 1 toutes les 2 s
  image: [new RateLimiter(5, 60), 'Tu envoies trop de photos', 'photos'],
  voice: [new RateLimiter(10, 60), 'Tu envoies trop de messages vocaux', 'messages vocaux'],
  react: [new RateLimiter(30, 30), 'Trop de réactions en peu de temps', 'réactions'],
  mute: [new RateLimiter(30, 60), 'Trop de changements de sourdine', 'sourdine'],
  archive: [new RateLimiter(60, 60), "Trop d'archivages en peu de temps", 'archivage'],
  edit: [new RateLimiter(20, 60), 'Trop de modifications en peu de temps', 'modifications de messages'],
  schedule: [new RateLimiter(20, 600), 'Tu programmes trop de messages', 'messages programmés'],
  live: [new RateLimiter(20, 120), 'Position en direct mise à jour trop souvent', 'positions en direct'], // 1 toutes les 6 s
  pin: [new RateLimiter(20, 300), 'Trop de messages épinglés en peu de temps', 'épinglages'],
  history: [new RateLimiter(120, 60), 'Trop de recherches en peu de temps', 'recherches'],
  video: [new RateLimiter(5, 600), 'Tu envoies trop de vidéos', 'vidéos'],
  file: [new RateLimiter(10, 600), 'Tu envoies trop de documents', 'documents'],
  poll: [new RateLimiter(10, 600), 'Tu crées trop de sondages', 'sondages'],
  vote: [new RateLimiter(30, 60), 'Tu votes trop vite', 'votes'],
  star: [new RateLimiter(60, 60), 'Trop de favoris en peu de temps', 'favoris'],
  friendRequest: [new RateLimiter(20, 3600), "Tu as envoyé trop de demandes d'ami", "demandes d'ami"],
  groupCreate: [new RateLimiter(10, 3600), 'Tu as créé trop de groupes', 'création de groupes'],
  groupEdit: [new RateLimiter(30, 600), 'Trop de modifications de groupe', 'modifications de groupe'],
  status: [new RateLimiter(10, 3600), 'Tu as publié trop de statuts', 'statuts'],
  report: [new RateLimiter(10, 3600), 'Tu as envoyé trop de signalements', 'signalements'],
  search: [new RateLimiter(30, 30), 'Trop de recherches', 'recherches'],
  call: [new RateLimiter(10, 60), "Tu lances trop d'appels", 'appels'],
  profile: [new RateLimiter(10, 600), 'Trop de changements de profil', 'profil'],
  typing: [new RateLimiter(10, 5), '', 'indicateur de frappe'],
  signal: [new RateLimiter(400, 10), '', 'signalisation des appels'],
  any: [new RateLimiter(120, 10), 'Trop d\'actions en peu de temps', 'actions'], // toutes actions confondues
  login: [new RateLimiter(10, 900), '', ''], // par adresse IP + pseudo
  loginIp: [new RateLimiter(50, 900), '', ''], // par adresse IP
  register: [new RateLimiter(10, 3600), '', ''], // par adresse IP
};
setInterval(() => Object.values(LIMITS).forEach(([l]) => l.cleanup()), 10 * 60 * 1000);

const fmtWait = (s) => (s < 60 ? `${s} s` : s < 3600 ? `${Math.ceil(s / 60)} min` : `${Math.ceil(s / 3600)} h`);

// Quelqu'un qui bute sans arrêt sur les limites est probablement un robot : signalement automatique
const STRIKES_BEFORE_REPORT = 20;
const strikes = new Map(); // userId -> { count, since, kinds }
function strike(uid, kind) {
  const now = Date.now();
  let s = strikes.get(uid);
  if (!s || now - s.since > 3600e3) strikes.set(uid, (s = { count: 0, since: now, kinds: new Set() }));
  s.count++;
  s.kinds.add(kind);
  if (s.count === STRIKES_BEFORE_REPORT && !db.reports.some((r) => r.user === uid && r.by === 'system' && r.status === 'open')) {
    db.reports.push({
      id: newId(), by: 'system', user: uid, reason: 'spam', context: [], at: now, status: 'open',
      details: `Signalement automatique : limites anti-spam dépassées ${s.count} fois en moins d'une heure (${[...s.kinds].map((k) => LIMITS[k][2]).join(', ')}).`,
    });
    save();
    io.to('mods').emit('mod:changed');
  }
}

// Demande d'ami refusée : pas de nouvelle demande à la même personne pendant 24 h
const DECLINE_COOLDOWN = 24 * 3600e3;
const recentlyDeclined = (from, to) => db.declines.some((d) => d.from === from && d.to === to && Date.now() - d.at < DECLINE_COOLDOWN);
setInterval(() => { db.declines = db.declines.filter((d) => Date.now() - d.at < DECLINE_COOLDOWN); }, 3600e3);

// ---------- HTTP ----------
// ---------- HTTPS pour le téléphone (voir https-local.js) ----------
// HTTPS=0 pour le désactiver ; HTTPS_PORT pour changer le port (3443 par défaut).
const HTTPS_PORT = Number(process.env.HTTPS_PORT) || 3443;

// Serveurs STUN/TURN pour les appels (voir turn-config.js)
const turn = loadTurnConfig(DATA_DIR);
turn.warnings.forEach((w) => console.warn('⚠️  TURN :', w));
let tlsInfo = null;
// En ligne, le vrai certificat est géré par le proxy (Caddy) : le HTTPS local n'est pas utile
if (process.env.HTTPS === '1' || (process.env.HTTPS !== '0' && !PUBLIC_URL)) {
  try {
    tlsInfo = setupLocalHttps(path.join(DATA_DIR, 'https'));
  } catch (e) {
    console.error('HTTPS indisponible :', e.message);
  }
}
const isLoopback = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

const app = express();
const server = http.createServer(app);
// Derrière un proxy (Nginx, hébergeur…), mets TRUST_PROXY=1 pour lire la vraie adresse IP des visiteurs
// (un seul intermédiaire de confiance : l'adresse qu'il transmet est celle du visiteur, impossible à falsifier)
// (sur Render, toujours derrière son relais : activé par défaut)
app.set('trust proxy', process.env.TRUST_PROXY === '1' || (process.env.RENDER && process.env.TRUST_PROXY !== '0') ? 1 : false);
const clientIp = (req) => req.ip || req.socket.remoteAddress || '?';
app.use(express.json({ limit: '10kb' }));
app.disable('x-powered-by');

// En-têtes de sécurité : pas d'intégration dans un autre site, pas de devinette de type de fichier,
// caméra et micro réservés à Baro lui-même
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(self)',
  });
  next();
});

// Depuis un autre appareil, on passe toujours en HTTPS (sinon le mot de passe circulerait en clair sur le Wi-Fi).
// Exceptions : la page d'aide /telephone et le certificat à installer, qui doivent s'ouvrir avant le HTTPS.
app.use((req, res, next) => {
  if (!tlsInfo || req.secure || isLoopback(req) || req.path === '/telephone' || req.path === '/baro-ca.crt') return next();
  res.redirect(302, `https://${req.hostname}:${HTTPS_PORT}${req.originalUrl}`);
});

// Certificat de l'autorité locale, à installer sur le téléphone
app.get('/baro-ca.crt', (req, res) => {
  if (!tlsInfo) return res.status(404).send('HTTPS désactivé');
  res.set('Content-Type', 'application/x-x509-ca-cert');
  res.set('Content-Disposition', 'attachment; filename="baro-ca.crt"');
  res.send(tlsInfo.caDer);
});

// Permet à la page d'aide de vérifier que le téléphone fait bien confiance au certificat
app.get('/api/ping', (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.send('ok');
});

// Adresses à ouvrir depuis le téléphone (+ QR code), pour le menu « Ouvrir sur mon téléphone »
app.get('/api/phone', async (req, res) => {
  // En ligne : l'adresse publique suffit, rien à installer
  if (PUBLIC_URL) return res.json({ available: true, online: true, appUrl: PUBLIC_URL, helpUrl: PUBLIC_URL, qr: await QRCode.toDataURL(PUBLIC_URL, { margin: 1, width: 240 }) });
  const ip = lanAddresses()[0];
  if (!tlsInfo || !ip) return res.json({ available: false, reason: !tlsInfo ? 'HTTPS désactivé' : 'Aucun réseau Wi-Fi détecté' });
  const helpUrl = `http://${ip}:${PORT}/telephone`;
  res.json({ available: true, helpUrl, appUrl: `https://${ip}:${HTTPS_PORT}`, qr: await QRCode.toDataURL(helpUrl, { margin: 1, width: 240 }) });
});

app.get('/telephone', (req, res) => {
  if (!tlsInfo) return res.status(404).send('HTTPS désactivé sur ce serveur (variable HTTPS=0).');
  res.type('html').send(phonePage(`https://${req.hostname}:${HTTPS_PORT}`, tlsInfo.caName));
});

// Pages publiques (Play Store) : confidentialité, conditions, suppression de compte
const legal = { email: CONTACT_EMAIL, url: PUBLIC_URL, mediaDays: MEDIA_RETENTION_DAYS };
app.get('/confidentialite', (req, res) => res.type('html').send(privacyPage(legal)));
app.get('/conditions', (req, res) => res.type('html').send(termsPage(legal)));
app.get('/supprimer-mon-compte', (req, res) => res.type('html').send(deletePage(legal)));

// Lien entre l'appli Android et ce site (Digital Asset Links), créé par outils/creer-apk.js
const ASSETLINKS_FILE = path.join(__dirname, 'assetlinks.json');
app.get('/.well-known/assetlinks.json', (req, res) => {
  if (!fs.existsSync(ASSETLINKS_FILE)) return res.status(404).json([]);
  res.type('application/json').send(fs.readFileSync(ASSETLINKS_FILE));
});

// 🎤 Voix de l'aide (« langue:écran » → fichier son), enregistrées par la modération ; publique (écran de connexion)
const HELP_LANGS = ['fr', 'en', 'ar', 'bm', 'wo'];
const HELP_SCREENS = ['auth', 'home', 'settings'];
app.get('/api/help-voices', (req, res) => {
  res.set('Cache-Control', 'no-cache').json(db.helpVoices || {});
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR));
// Hébergé sans disque permanent : une photo absente du disque est récupérée dans Supabase
if (cloud.enabled) {
  app.get('/uploads/:name', async (req, res) => {
    const name = req.params.name;
    if (!/^[\w-]{1,80}\.(bin|jpg|png|gif|webp|mp4|webm|mov|weba|ogg|m4a)$/.test(name)) return res.sendStatus(404);
    try {
      if (!(await cloud.fetchToCache('uploads/' + name))) return res.sendStatus(404);
      res.sendFile(path.join(UPLOAD_DIR, name));
    } catch (e) {
      console.error('☁️  Supabase :', e.message);
      res.sendStatus(503);
    }
  });
}

function newSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions[token] = user.id;
  save();
  return token;
}

// Réglages utiles à l'écran de connexion
app.get('/api/config', (req, res) => res.json({ inviteRequired: !!INVITE_CODE, termsRequired: TERMS_REQUIRED }));

const sameText = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

app.post('/api/register', (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  if (TERMS_REQUIRED && req.body.acceptTerms !== true)
    return res.status(400).json({ error: "Accepte les conditions d'utilisation pour créer un compte" });
  const inviter = inviterByCode(req.body.ref); // lien d'invitation d'un membre : vaut code d'invitation
  if (INVITE_CODE && !inviter) {
    // Compte dans le quota d'inscriptions : on ne peut pas essayer les codes à la chaîne
    const ok = sameText(String(req.body.invite || '').trim(), INVITE_CODE);
    if (!ok) {
      const wait = LIMITS.register[0].take(clientIp(req));
      if (wait) return res.status(429).json({ error: `Trop d'essais depuis cette connexion. Réessaie dans ${fmtWait(wait)}.` });
      return res.status(403).json({ error: "Code d'invitation incorrect" });
    }
  }
  if (!/^[\p{L}0-9_.-]{3,20}$/u.test(username))
    return res.status(400).json({ error: 'Pseudo : 3 à 20 caractères (lettres, chiffres, _ . -)' });
  if (password.length < 6) return res.status(400).json({ error: 'Mot de passe : 6 caractères minimum' });
  if (db.users.some((u) => u.username.toLowerCase() === username.toLowerCase()))
    return res.status(409).json({ error: 'Ce pseudo est déjà pris' });
  const wait = LIMITS.register[0].take(clientIp(req));
  if (wait) return res.status(429).json({ error: `Trop de comptes créés depuis cette connexion. Réessaie dans ${fmtWait(wait)}.` });
  const user = { id: newId(), username, password: hashPassword(password), avatar: null, createdAt: Date.now() };
  if (req.body.acceptTerms === true) user.termsAcceptedAt = Date.now();
  db.users.push(user);
  ensureModerator(); // le tout premier compte devient modérateur
  let invitedBy = null;
  if (inviter) {
    try { invitedBy = publicUser(acceptInvite(req.body.ref, user.id, true).inviter); } catch {} // le compte est créé quand même
  }
  res.json({ token: newSession(user), user: publicUser(user), invitedBy });
});

// Qui m'invite ? (pour l'écran d'accueil du lien) — rien d'autre que le pseudo et la photo
app.get('/api/invite/:code', (req, res) => {
  const wait = LIMITS.loginIp[0].wait(clientIp(req));
  if (wait) return res.status(429).json({ error: 'Trop de demandes' });
  const u = inviterByCode(req.params.code);
  if (!u) {
    LIMITS.loginIp[0].take(clientIp(req)); // on ne devine pas les liens à la chaîne
    return res.status(404).json({ error: "Ce lien d'invitation n'est plus valable" });
  }
  res.json({ user: publicUser(u) });
});

app.post('/api/login', (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  // Contre les essais de mots de passe à la chaîne : seuls les échecs consomment le quota
  const ip = clientIp(req);
  const wait = Math.max(LIMITS.loginIp[0].wait(ip), LIMITS.login[0].wait(ip + '|' + username));
  if (wait) return res.status(429).json({ error: `Trop de tentatives de connexion. Réessaie dans ${fmtWait(wait)}.` });
  const user = db.users.find((u) => u.username.toLowerCase() === username);
  if (!user || !checkPassword(String(req.body.password || ''), user.password)) {
    LIMITS.loginIp[0].take(ip);
    LIMITS.login[0].take(ip + '|' + username);
    return res.status(401).json({ error: 'Pseudo ou mot de passe incorrect' });
  }
  if (user.banned) return res.status(403).json({ error: 'Ce compte a été suspendu suite à des signalements' });
  res.json({ token: newSession(user), user: publicUser(user) });
});

// ---------- Temps réel ----------
// Assez pour une vidéo chiffrée de 16 Mo envoyée en base64 (+ enveloppe)
const io = new Server(server, { maxHttpBufferSize: 24e6 });
const online = new Map(); // userId -> nombre de connexions ouvertes

const toUsers = (...ids) => io.to(ids.map((i) => 'u:' + i));
const notifyFriends = (uid, event, data) => {
  const ids = friendIds(uid);
  if (ids.length) toUsers(...ids).emit(event, data);
};

// Discussions en sourdine (réglage personnel) : user.muted = { 'u:<id>' | 'g:<id>': échéance en ms, ou -1 = toujours }
const isMuted = (userId, key) => {
  const until = userById(userId)?.muted?.[key];
  return until === -1 || (until > Date.now());
};
const activeMutes = (user) => Object.fromEntries(Object.entries(user?.muted || {}).filter(([, v]) => v === -1 || v > Date.now()));

// Envoie une notification push à un utilisateur, seulement s'il n'a pas Baro ouvert
// (sinon l'application l'avertit déjà elle-même).
// ---- Lien d'invitation personnel : https://…/?i=<code> ----
// Qui ouvre le lien et crée son compte (ou se connecte) devient directement ami avec l'auteur du lien.
const inviterByCode = (code) => {
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{12,32}$/.test(code)) return null;
  const u = db.users.find((x) => x.inviteCode === code);
  return u && !u.banned ? u : null;
};
function inviteCodeOf(user) {
  if (!user.inviteCode) { user.inviteCode = crypto.randomBytes(12).toString('base64url'); save(); }
  return user.inviteCode;
}
// QR code en SVG (noir sur blanc, marge de 4 modules pour que les téléphones le lisent bien)
function qrSvg(text) {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = modules.size, m = 4;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (modules.get(y, x)) d += `M${x + m} ${y + m}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
// Adresse du site pour le lien : l'adresse publique si elle est connue, sinon celle de la page
function siteOrigin(clientOrigin) {
  if (PUBLIC_URL) return PUBLIC_URL.replace(/\/+$/, '');
  try {
    const u = new URL(String(clientOrigin || ''));
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin;
  } catch {}
  return '';
}

// Renvoie l'auteur du lien si l'amitié est faite (ou existait déjà), sinon lève une erreur
function acceptInvite(code, uid, isNew) {
  const inviter = inviterByCode(code);
  if (!inviter) throw new Error("Ce lien d'invitation n'est plus valable");
  if (inviter.id === uid) throw new Error("C'est ton propre lien d'invitation");
  if (hasBlocked(uid, inviter.id) || hasBlocked(inviter.id, uid)) throw new Error("Ce lien d'invitation n'est plus valable");
  const f = findFriendship(uid, inviter.id);
  if (f?.status === 'accepted') return { inviter, already: true };
  if (f) f.status = 'accepted';
  else db.friendships.push({ id: newId(), from: inviter.id, to: uid, status: 'accepted', at: Date.now(), via: 'invite' });
  save();
  toUsers(uid, inviter.id).emit('friends:changed');
  toUsers(uid, inviter.id).emit('status:changed');
  pushTo(inviter.id, {
    title: isNew ? 'Ton invitation a marché 🎉' : 'Nouvel ami',
    body: isNew ? `${uname(uid)} a rejoint Baro grâce à ton lien : vous êtes amis` : `${uname(uid)} a ouvert ton lien d'invitation : vous êtes amis`,
    tag: 'friends', url: '/?c=u:' + uid,
  });
  return { inviter, already: false };
}

// Baro est-il à l'écran sur au moins un appareil de cette personne ?
// (Sur un téléphone, Baro reste connecté un moment en arrière-plan : connecté ne veut pas dire « en train de regarder ».)
function isWatching(userId) {
  const ids = io.sockets.adapter.rooms.get('u:' + userId);
  if (!ids) return false;
  for (const id of ids) if (io.sockets.sockets.get(id)?.visible !== false) return true;
  return false;
}
// ✅ « Marquer comme lu » depuis une notification, sans ouvrir Baro : la notification porte un jeton signé
// qui ne permet qu'une chose : marquer CETTE discussion comme lue pour CETTE personne (valable 7 jours).
const READ_KEY = crypto.createHash('sha256').update('baro-notif-read|' + vapid.privateKey).digest();
const readSig = (data) => crypto.createHmac('sha256', READ_KEY).update(data).digest('base64url');
function makeReadToken(userId, convKey) {
  const data = `${userId}|${convKey}|${Date.now() + 7 * 24 * 3600e3}`;
  return Buffer.from(data).toString('base64url') + '.' + readSig(data);
}
function checkReadToken(token) {
  const [b64, sig] = String(token || '').split('.');
  if (!b64 || !sig || sig.length > 100) return null;
  const data = Buffer.from(b64, 'base64url').toString();
  const good = Buffer.from(readSig(data)), given = Buffer.from(sig);
  if (good.length !== given.length || !crypto.timingSafeEqual(good, given)) return null;
  const [userId, convKey, exp] = data.split('|');
  return Number(exp) > Date.now() ? { userId, convKey } : null;
}
function markReadFor(uid, friendId) {
  let changed = false;
  db.messages.forEach((m) => {
    if (m.from === friendId && m.to === uid && !m.readAt) {
      m.readAt = Date.now();
      changed = true;
    }
  });
  if (changed) {
    save();
    toUsers(friendId, uid).emit('messages:read', { by: uid, peer: friendId, at: Date.now() });
  }
}
function markGroupReadFor(uid, g) {
  let changed = false;
  const now = Date.now();
  groupMessages(g, uid).forEach((m) => {
    if (!m.system && m.from !== uid && !m.readBy.includes(uid)) {
      m.readBy.push(uid);
      m.readTimes = { ...(m.readTimes || {}), [uid]: now };
      changed = true;
    }
  });
  if (changed) {
    save();
    toUsers(...g.members).emit('messages:read', { by: uid, group: g.id, at: now });
  }
}
app.post('/api/notif-read', (req, res) => {
  const t = checkReadToken(req.body?.t);
  const user = t && userById(t.userId);
  if (!user || user.banned) return res.status(403).json({ error: 'Lien expiré' });
  const [type, id] = [t.convKey.slice(0, 2), t.convKey.slice(2)];
  if (type === 'u:' && areFriends(user.id, id)) markReadFor(user.id, id);
  else if (type === 'g:' && isMember(groupById(id), user.id)) markGroupReadFor(user.id, groupById(id));
  else return res.status(403).json({ error: 'Discussion introuvable' });
  res.json({ ok: true });
});

// 👀 Partie du message chiffré que CET appareil sait ouvrir (sa clé seulement, pas celles des autres),
// avec la clé publique de l'appareil émetteur tirée de l'annuaire (comme dans l'appli).
// Le serveur ne peut toujours pas lire le message ; trop gros pour une notification : rien (« 🔒 Nouveau message »).
const PUSH_MAX = 3600; // octets (une notification push en accepte un peu plus de 4000)
function envelopeFor(m, deviceId) {
  const e = m?.enc;
  if (!e || !deviceId || !e.keys?.[deviceId]) return null;
  const sender = db.devices.find((d) => d.id === e.sd && d.userId === m.from);
  if (!sender) return null;
  return { sd: e.sd, spk: sender.pub, iv: e.iv, ct: e.ct, k: e.keys[deviceId], d: deviceId };
}

// 📲 Appels en attente pour quelqu'un dont Baro est fermé : appelé → { from, payload, ice, at, timer }
const CALL_WAIT = 60000; // (le temps de déverrouiller le téléphone et d'ouvrir Baro)
const pendingCalls = new Map();
function dropPendingCall(to, missed) {
  const p = pendingCalls.get(to);
  if (!p) return;
  clearTimeout(p.timer);
  pendingCalls.delete(to);
  if (missed) {
    toUsers(p.from).emit('call:signal', { from: to, type: 'unavailable' });
    logCallEnd(p.from, to); // → « Appel manqué » (notification avec « 📞 Rappeler »)
  }
}

// 📋 Historique des appels à deux : qui a appelé qui, quand, audio ou vidéo, et la durée (ou manqué / refusé).
// Le serveur relaie déjà la signalisation : il sait quand un appel commence, est décroché et se termine.
const isAudioOffer = (d) => typeof d?.sdp === 'string' && !/^m=video /m.test(d.sdp);
const callKind = (audio) => (audio ? '📞 Appel audio' : '📹 Appel vidéo');
const liveCalls = new Map(); // 'idA|idB' (triés) → { from, to, audio, at, answeredAt }
const callPair = (a, b) => [a, b].sort().join('|');
const CALL_LOG_MAX = 20000, CALL_LOG_DAYS = 180;
function logCallStart(from, to, audio) {
  logCallEnd(from, to); // (un ancien appel resté ouvert entre eux)
  liveCalls.set(callPair(from, to), { from, to, audio, at: Date.now(), answeredAt: null });
}
function logCallAnswered(by, other) {
  const c = liveCalls.get(callPair(by, other));
  if (c && c.to === by && !c.answeredAt) c.answeredAt = Date.now();
}
function logCallEnd(a, b, type) {
  const k = callPair(a, b);
  const c = liveCalls.get(k);
  if (!c) return;
  liveCalls.delete(k);
  const status = c.answeredAt ? 'done' : type === 'reject' ? 'rejected' : 'missed';
  const entry = { id: newId(), from: c.from, to: c.to, audio: c.audio, at: c.at, status, dur: c.answeredAt ? Math.round((Date.now() - c.answeredAt) / 1000) : 0, hidden: [] };
  if (type === 'dnd') entry.dnd = busyOf(userById(c.to))?.kind || 'busy'; // (manqué pendant « Occupé » / « En réunion »)
  const old = Date.now() - CALL_LOG_DAYS * 864e5;
  db.calls = db.calls.filter((x) => x.at > old).slice(-(CALL_LOG_MAX - 1));
  db.calls.push(entry);
  save();
  toUsers(c.from, c.to).emit('calls:changed');
  if (status === 'missed' && type !== 'dnd') { // (pas de notification pendant « Occupé » / « En réunion »)
    pushTo(c.to, { title: `${c.audio ? '📞' : '📹'} Appel manqué`, body: `${uname(c.from)} a essayé de t'appeler`, tag: 'call:' + c.from, url: '/?c=u:' + c.from, callback: c.audio ? 'audio' : 'video' });
  }
}

// msg : message (m) → boutons « ↩️ Répondre » et « ✅ Marquer comme lu », et vrai texte déchiffré par le téléphone
// callback : appel manqué → bouton « 📞 Rappeler » ('audio' ou 'video')
// 🔴 Messages non lus d'un utilisateur : par discussion, et le total (sans les discussions en sourdine)
// → le nombre sur l'icône de Baro (comme « 999+ » sur WhatsApp)
function unreadCounts(uid) {
  const friends = new Set(friendIds(uid));
  const groups = new Map(db.groups.filter((g) => g.members.includes(uid)).map((g) => [g.id, g]));
  const byKey = {};
  for (const m of db.messages) {
    if (m.system || m.deleted || m.from === uid || hiddenFrom(m, uid)) continue;
    let key;
    if (m.group) {
      const g = groups.get(m.group);
      if (!g || m.readBy?.includes(uid) || m.at < (g.joined[uid] || 0) || hasBlocked(uid, m.from)) continue;
      key = 'g:' + g.id;
    } else {
      if (m.to !== uid || m.readAt || !friends.has(m.from)) continue;
      key = 'u:' + m.from;
    }
    byKey[key] = (byKey[key] || 0) + 1;
  }
  const total = Object.entries(byKey).reduce((sum, [k, n]) => sum + (isMuted(uid, k) ? 0 : n), 0);
  return { total, byKey };
}
const PUSH_TEST_DELAY = Number(process.env.PUSH_TEST_DELAY_MS) || 10000;
// 📌 Discussions épinglées en haut de la liste (par personne)
const MAX_TOP_CONVS = 3;
function dropTopConv(user, key, drop = true) {
  if (!drop || !user.topConvs?.[key]) return;
  user.topConvs = { ...user.topConvs };
  delete user.topConvs[key];
  toUsers(user.id).emit('tops:changed', { topConvs: user.topConvs });
}
// force : même si Baro est à l'écran (📨 notification de test)
function pushTo(userId, { title, body, tag, url, icon, msg, m, who, mention, call, callback, force }) {
  const user = userById(userId);
  if (!user || user.banned || (!force && isWatching(userId))) return;
  const base = { title, body: String(body || '').slice(0, 140), tag, url: url || '/', icon, to: userId, ...(call ? { call: true } : {}),
    ...(callback ? { cb: callback } : {}),
    ...(msg ? { msg: true, read: makeReadToken(userId, tag) } : {}),
    ...(m ? { who, mention: !!mention, ph: !!m.image && !m.kind } : {}) };
  // 🔴 n : total non lu (nombre sur l'icône) ; cn : non lus de cette discussion (« omar (3 messages) »)
  const counts = unreadCounts(userId);
  base.n = counts.total;
  if (msg) base.cn = counts.byKey[tag] || 1;
  db.pushSubs
    .filter((s) => s.userId === userId)
    .forEach((s) => {
      let payload = JSON.stringify(base);
      const e = m ? envelopeFor(m, s.deviceId) : null;
      if (e) {
        const withText = JSON.stringify({ ...base, e });
        if (Buffer.byteLength(withText) <= PUSH_MAX) payload = withText;
      }
      webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 24 * 3600, urgency: 'high' }).catch((err) => {
        if (err.statusCode === 404 || err.statusCode === 410) {
          // Abonnement expiré ou révoqué par le navigateur : on l'oublie
          db.pushSubs = db.pushSubs.filter((x) => x.endpoint !== s.endpoint);
          save();
        } else console.warn('Échec de notification push :', err.statusCode || err.message);
      });
    });
}
// Le serveur ne peut pas lire un message chiffré : la notification reste neutre
const preview = (m) => (m.kind === 'voice' ? '🎤 Message vocal' : m.kind === 'video' ? '🎬 Vidéo' : m.kind === 'file' ? '📄 Document' : m.kind === 'poll' ? '📊 Sondage' : m.kind === 'location' ? (m.live ? '📍 Position en direct' : '📍 Position') : m.enc ? '🔒 Nouveau message' : m.text || '📷 Photo');

// Personnes concernées par les clés d'un utilisateur : lui-même, ses amis et les membres de ses groupes
function contactsOf(uid) {
  const ids = new Set([uid, ...friendIds(uid)]);
  db.groups.filter((g) => isMember(g, uid)).forEach((g) => g.members.forEach((i) => ids.add(i)));
  return [...ids];
}
const notifyKeysChanged = (uid) => toUsers(...contactsOf(uid)).emit('keys:changed', { userId: uid });

// Révoque un appareil : on ne chiffre plus pour lui, et sa session est fermée
function revokeDevice(d) {
  d.revoked = true;
  if (d.token) {
    delete db.sessions[d.token];
    for (const s of io.sockets.sockets.values()) if (s.token === d.token) s.disconnect(true);
  }
}

io.use((socket, next) => {
  const uid = db.sessions[socket.handshake.auth?.token];
  if (!uid || !userById(uid) || userById(uid).banned) return next(new Error('unauthorized'));
  socket.uid = uid;
  socket.token = socket.handshake.auth.token;
  next();
});

io.on('connection', (socket) => {
  const uid = socket.uid;
  socket.join('u:' + uid);
  if (isModerator(userById(uid))) socket.join('mods');
  online.set(uid, (online.get(uid) || 0) + 1);
  if (online.get(uid) === 1) notifyFriends(uid, 'presence', { id: uid, online: true });

  // Anti-spam : lève une erreur claire si le quota de cette action est épuisé
  const limit = (kind, cost = 1) => {
    const wait = LIMITS[kind][0].take(uid, cost);
    if (!wait) return;
    strike(uid, kind);
    throw new Error(`Doucement ! ${LIMITS[kind][1]}. Réessaie dans ${fmtWait(wait)}.`);
  };
  // Pour les événements sans réponse (frappe, signalisation) : on ignore simplement l'excès
  const allowed = (kind) => {
    if (LIMITS.any[0].take(uid) || LIMITS[kind][0].take(uid)) {
      strike(uid, kind);
      return false;
    }
    return true;
  };

  // Enveloppe : renvoie { ok, ...résultat } ou { error } au client
  const on = (event, fn) =>
    socket.on(event, (data, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!userById(uid)) return reply({ error: 'Compte introuvable' });
      try {
        limit('any');
        reply({ ok: true, ...(fn(data || {}) || {}) });
      } catch (e) {
        reply({ error: e.message });
      }
    });

  // 🔔 Le téléphone dit si Baro est à l'écran ou en arrière-plan (pour savoir s'il faut une notification)
  socket.on('presence:visible', (data) => { socket.visible = data?.visible !== false; });

  const requireFriend = (id) => {
    if (!areFriends(uid, id)) throw new Error("Cette personne n'est pas dans tes amis");
  };

  on('init', () => {
    const moderator = isModerator(userById(uid));
    return {
      me: { ...publicUser(userById(uid)), ...withBusy(userById(uid)), moderator, hideLastSeen: !!userById(uid).hideLastSeen },
      openReports: moderator ? db.reports.filter((r) => r.status === 'open').length : 0,
      muted: activeMutes(userById(uid)),
      archived: userById(uid).archived || {},
      favorites: userById(uid).favorites || {}, // ⭐ discussions favorites
      topConvs: userById(uid).topConvs || {}, // 📌 discussions épinglées en haut
      removed: userById(uid).removed || {}, // 🗑️ discussions retirées (et quand)
      starred: userById(uid).starred || {},
      ...friendsState(uid),
    };
  });

  // Serveurs STUN/TURN, avec des identifiants TURN neufs, demandés au début de chaque appel.
  // Réservés aux utilisateurs connectés : le relais ne peut pas servir à n'importe qui.
  on('ice:config', () => iceConfigFor(turn.cfg, uid));

  // --- Amis ---
  on('search', ({ q }) => {
    limit('search');
    const query = String(q || '').trim().toLowerCase();
    if (query.length < 1) return { users: [] };
    const users = db.users
      // Les comptes suspendus et ceux qui m'ont bloqué n'apparaissent pas
      .filter((u) => u.id !== uid && !u.banned && !hasBlocked(u.id, uid) && u.username.toLowerCase().includes(query))
      .slice(0, 20)
      .map((u) => {
        const f = findFriendship(uid, u.id);
        const relation = hasBlocked(uid, u.id) ? 'blocked'
          : !f ? 'none' : f.status === 'accepted' ? 'friend' : f.from === uid ? 'sent' : 'received';
        return { ...publicUser(u), relation, requestId: f?.id };
      });
    return { users };
  });

  on('friend:request', ({ userId }) => {
    if (userId === uid || !userById(userId) || userById(userId).banned) throw new Error('Utilisateur introuvable');
    if (hasBlocked(uid, userId)) throw new Error("Tu as bloqué cette personne : débloque-la d'abord");
    if (hasBlocked(userId, uid)) throw new Error("Impossible d'envoyer une demande à cette personne");
    if (recentlyDeclined(uid, userId)) throw new Error('Cette personne a refusé ta demande récemment. Réessaie dans 24 h.');
    limit('friendRequest');
    const f = findFriendship(uid, userId);
    if (f?.status === 'accepted') throw new Error('Vous êtes déjà amis');
    if (f && f.from === uid) throw new Error('Demande déjà envoyée');
    if (f) {
      f.status = 'accepted'; // l'autre m'avait déjà invité : on accepte
      pushTo(userId, { title: 'Demande acceptée', body: `${uname(uid)} a accepté ta demande d'ami`, tag: 'friends', url: '/?c=u:' + uid });
    } else {
      db.friendships.push({ id: newId(), from: uid, to: userId, status: 'pending', at: Date.now() });
      pushTo(userId, { title: "Nouvelle demande d'ami", body: `${uname(uid)} veut devenir ton ami`, tag: 'friends', url: '/?tab=friends' });
    }
    save();
    toUsers(uid, userId).emit('friends:changed');
  });

  // Mon lien d'invitation (créé à la demande) ; reset : nouveau lien, l'ancien ne marche plus
  on('invite:get', ({ reset, origin } = {}) => {
    const me = userById(uid);
    if (reset) { limit('profile'); delete me.inviteCode; }
    const code = inviteCodeOf(me);
    const base = siteOrigin(origin);
    const link = base ? `${base}/?i=${code}` : null;
    return { code, link, qr: link ? qrSvg(link) : null };
  });
  // Lien ouvert alors qu'on a déjà un compte (connecté ou après connexion)
  on('invite:accept', ({ code }) => {
    limit('friendRequest');
    const { inviter, already } = acceptInvite(code, uid, false);
    return { user: publicUser(inviter), already };
  });

  on('friend:respond', ({ id, accept }) => {
    const f = db.friendships.find((x) => x.id === id && x.to === uid && x.status === 'pending');
    if (!f) throw new Error('Demande introuvable');
    if (accept) f.status = 'accepted';
    else {
      db.friendships = db.friendships.filter((x) => x !== f);
      db.declines.push({ from: f.from, to: f.to, at: Date.now() }); // pas de nouvelle demande avant 24 h
    }
    save();
    toUsers(f.from, f.to).emit('friends:changed');
    if (accept) {
      toUsers(f.from, f.to).emit('status:changed');
      pushTo(f.from, { title: 'Demande acceptée', body: `${uname(uid)} a accepté ta demande d'ami`, tag: 'friends', url: '/?c=u:' + uid });
    }
  });

  on('friend:remove', ({ userId }) => {
    const f = findFriendship(uid, userId);
    if (!f) throw new Error('Aucun lien avec cette personne');
    db.friendships = db.friendships.filter((x) => x !== f);
    save();
    toUsers(uid, userId).emit('friends:changed');
    toUsers(uid, userId).emit('status:changed');
  });

  // --- Messages ---
  const markRead = (friendId) => markReadFor(uid, friendId);

  const requireGroup = (id) => {
    const g = groupById(id);
    if (!isMember(g, uid)) throw new Error('Groupe introuvable');
    return g;
  };
  // Toutes les actions d'administration d'un groupe passent par ici : on y applique aussi le quota
  const requireAdmin = (g) => {
    if (!g.admins.includes(uid)) throw new Error('Seuls les administrateurs du groupe peuvent faire ça');
    limit('groupEdit');
  };

  // readBy : qui a lu ; readTimes : quand (pour « Infos du message » ; absent pour les messages lus avant cette version)
  const markGroupRead = (g) => markGroupReadFor(uid, g);

  on('messages:get', ({ friendId, groupId }) => {
    if (groupId) {
      const g = requireGroup(groupId);
      const messages = groupMessages(g, uid).slice(-200).map(msgView);
      markGroupRead(g);
      return { messages };
    }
    requireFriend(friendId);
    const messages = db.messages.filter((m) => between(uid, friendId)(m) && !hiddenFrom(m, uid)).slice(-200).map(msgView);
    markRead(friendId);
    return { messages };
  });

  // Messages plus anciens que « before » (recherche et remontée dans l'historique, faites sur l'appareil :
  // le serveur ne peut pas chercher dans des messages chiffrés). Ne marque rien comme lu.
  on('messages:older', ({ friendId, groupId, before, at, limit: n }) => {
    limit('history');
    const list = groupId ? groupMessages(requireGroup(groupId), uid)
      : (requireFriend(friendId), db.messages.filter((m) => between(uid, friendId)(m) && !hiddenFrom(m, uid)));
    let end = list.findIndex((m) => m.id === before);
    if (end < 0) { end = list.findIndex((m) => m.at >= Number(at)); if (end < 0) end = list.length; }
    const count = Math.min(Math.max(Number(n) || 200, 1), 500);
    const start = Math.max(0, end - count);
    return { messages: list.slice(start, end).map(msgView), done: start === 0 };
  });
  // Galerie : photos, vidéos et documents encore disponibles dans la discussion, les plus récents d'abord, par pages de 60.
  // (Les pièces jointes expirées ou supprimées n'y sont plus.)
  on('media:list', ({ friendId, groupId, before }) => {
    limit('history');
    const list = (groupId ? groupMessages(requireGroup(groupId), uid)
      : (requireFriend(friendId), db.messages.filter((m) => between(uid, friendId)(m) && !hiddenFrom(m, uid))))
      .filter((m) => m.image && !m.deleted && m.kind !== 'voice');
    let end = before ? list.findIndex((m) => m.id === before) : list.length;
    if (end < 0) end = list.length;
    const start = Math.max(0, end - 60);
    return { messages: list.slice(start, end).reverse().map(msgView), done: start === 0 };
  });
  on('message:read', ({ friendId, groupId }) => {
    if (groupId) return markGroupRead(requireGroup(groupId));
    requireFriend(friendId);
    markRead(friendId);
  });

  // Message chiffré : { enc, encImage } (le texte et la photo sont illisibles pour le serveur).
  // Message en clair (anciennes versions de l'application) : { text, image }.
  // Message vocal ou vidéo : { enc, encImage, kind: 'voice' | 'video' } — toujours chiffré, le fichier voyage dans encImage.
  on('message:send', ({ to, groupId, text, image, enc, encImage, kind, mentions, live, cid }) => {
    const g = groupId ? requireGroup(groupId) : null;
    if (!g) requireFriend(to);
    // 📶 Message renvoyé après une coupure (réponse perdue) : déjà reçu, on ne le distribue pas deux fois
    const cidKey = typeof cid === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(cid) ? uid + '|' + cid : null;
    if (cidKey && sentCids.has(cidKey)) {
      const already = db.messages.find((x) => x.id === sentCids.get(cidKey));
      if (already) return { message: already, duplicate: true };
    }
    const voice = kind === 'voice';
    const video = kind === 'video';
    const location = kind === 'location'; // position : chiffrée dans le message, sans pièce jointe
    const file = kind === 'file'; // document : le nom et le contenu sont chiffrés
    const poll = kind === 'poll'; // sondage (groupes) : la question et les réponses sont chiffrées
    if (voice && (!enc || !encImage)) throw new Error('Message vocal invalide');
    if (video && (!enc || !encImage)) throw new Error('Vidéo invalide');
    if (location && (!enc || encImage)) throw new Error('Position invalide');
    if (file && (!enc || !encImage)) throw new Error('Document invalide');
    if (poll && (!g || !enc || encImage)) throw new Error('Un sondage se crée dans un groupe');
    if (live && (!location || !LIVE_CHOICES.includes(live))) throw new Error('Durée de partage invalide');
    limit('message');
    if (voice) limit('voice');
    else if (video) limit('video');
    else if (file) limit('file');
    else if (poll) limit('poll');
    else if (image || encImage) limit('image');
    const envelope = enc ? cleanEnvelope(enc, uid) : null;
    const clean = envelope ? '' : String(text || '').trim().slice(0, 2000);
    if (!envelope && !clean && !image) throw new Error('Message vide');
    if (envelope && encImage && !envelope.ii) throw new Error('Message chiffré invalide');
    // Mentions @ (groupes) : le serveur sait qui est mentionné, pour le prévenir, mais pas le texte
    const mentioned = g && Array.isArray(mentions) ? [...new Set(mentions.map(String))].filter((i) => i !== uid && g.members.includes(i)).slice(0, 50) : [];
    const message = deliverMessage(uid, {
      g, to, text: clean, envelope, mentioned, live,
      image: envelope ? (encImage ? saveEncrypted(encImage, video ? MAX_VIDEO : file ? MAX_FILE : MAX_IMAGE) : null) : image ? saveImage(image) : null,
      kind: voice || video || location || file || poll ? kind : undefined,
    });
    if (cidKey) rememberCid(cidKey, message.id);
    return { message };
  });

  // Message que cette personne peut voir (participant de la discussion, pas un message système)
  const visibleMessage = (id) => {
    const m = db.messages.find((x) => x.id === id);
    const g = m?.group ? groupById(m.group) : null;
    const visible = m && !m.system && (g
      ? isMember(g, uid) && m.at >= (g.joined[uid] || 0)
      : m.from === uid || m.to === uid);
    if (!visible || hiddenFrom(m, uid)) throw new Error('Message introuvable');
    return { m, g };
  };

  // --- Messages épinglés (3 maximum par discussion ; dans un groupe, seuls les administrateurs épinglent) ---
  const MAX_PINS = 3;
  const convMessages = (m) => (m.group ? db.messages.filter((x) => x.group === m.group)
    : db.messages.filter((x) => !x.group && ((x.from === m.from && x.to === m.to) || (x.from === m.to && x.to === m.from))));
  // Prévient chaque participant (il redemandera la liste avec pins:get)
  const pinsChanged = (m, g) => {
    if (g) toUsers(...g.members).emit('pins:changed', { groupId: g.id });
    else {
      toUsers(m.from).emit('pins:changed', { friendId: m.to });
      toUsers(m.to).emit('pins:changed', { friendId: m.from });
    }
  };

  on('pins:get', ({ friendId, groupId }) => {
    let list;
    if (groupId) list = groupMessages(requireGroup(groupId), uid);
    else {
      requireFriend(friendId);
      list = db.messages.filter((m) => between(uid, friendId)(m) && !hiddenFrom(m, uid));
    }
    const pins = list.filter((m) => m.pinned && !m.deleted)
      .sort((a, b) => b.pinned.at - a.pinned.at)
      .map((m) => ({ message: msgView(m), by: m.pinned.by, at: m.pinned.at }));
    return { pins };
  });

  on('message:pin', ({ id, pin }) => {
    const { m, g } = visibleMessage(id);
    if (m.deleted) throw new Error('Ce message a été supprimé');
    if (g && !g.admins.includes(uid)) throw new Error('Dans un groupe, seuls les administrateurs peuvent épingler des messages');
    limit('pin');
    if (!pin) {
      if (!m.pinned) return { ok: true };
      delete m.pinned;
    } else {
      m.pinned = { by: uid, at: Date.now() };
      // Au-delà de 3, le plus ancien épinglage est retiré
      const pinned = convMessages(m).filter((x) => x.pinned).sort((a, b) => b.pinned.at - a.pinned.at);
      pinned.slice(MAX_PINS).forEach((x) => delete x.pinned);
    }
    save();
    pinsChanged(m, g);
    return { ok: true };
  });

  // Réaction à un message : un emoji chiffré par personne (enc null = retirer sa réaction).
  // Le serveur sait qui a réagi, mais pas avec quel emoji.
  on('message:react', ({ id, enc }) => {
    const { m, g } = visibleMessage(id);
    if (m.deleted) throw new Error('Ce message a été supprimé');
    limit('react');
    const reaction = enc ? { enc: cleanEnvelope(enc, uid), at: Date.now() } : null;
    if (reaction) m.reactions = { ...(m.reactions || {}), [uid]: reaction };
    else if (m.reactions?.[uid]) {
      delete m.reactions[uid];
      if (!Object.keys(m.reactions).length) delete m.reactions;
    } else return { ok: true };
    save();
    toUsers(...(g ? g.members : [m.from, m.to])).emit('message:reaction', { id: m.id, userId: uid, reaction });
    return { ok: true };
  });

  // Messages favoris ⭐ : liste personnelle (partagée entre mes appareils). Le serveur sait quels messages
  // sont en favoris, pas ce qu'ils contiennent.
  const MAX_STARS = 500;
  on('message:star', ({ id, starred }) => {
    const me = userById(uid);
    const list = { ...(me.starred || {}) };
    if (starred) {
      const { m } = visibleMessage(id);
      if (m.deleted) throw new Error('Ce message a été supprimé');
      limit('star');
      if (!list[m.id] && Object.keys(list).length >= MAX_STARS) throw new Error(`Tu as déjà ${MAX_STARS} messages favoris : retires-en quelques-uns`);
      list[m.id] = Date.now();
    } else {
      if (!list[id]) return { starred: list };
      limit('star');
      delete list[id];
    }
    me.starred = list;
    save();
    toUsers(uid).emit('stars:changed', { starred: list }); // mes autres appareils
    return { starred: list };
  });
  // Les favoris encore visibles (les messages supprimés, effacés ou masqués sont ignorés), du plus récent au plus ancien
  on('stars:list', () => {
    const me = userById(uid);
    const items = [];
    for (const [id, at] of Object.entries(me.starred || {})) {
      try {
        const { m } = visibleMessage(id);
        if (!m.deleted) items.push({ message: msgView(m), at });
      } catch {}
    }
    return { items: items.sort((a, b) => b.at - a.at) };
  });

  // Sondages : chaque vote est chiffré ({ vote: [numéros des réponses], rx: id du sondage }) :
  // le serveur sait qui a voté, pas pour quoi. enc: null retire son vote.
  on('poll:vote', ({ id, enc }) => {
    const { m, g } = visibleMessage(id);
    if (m.kind !== 'poll' || m.deleted) throw new Error('Sondage introuvable');
    if (m.pollClosed) throw new Error('Ce sondage est terminé');
    limit('vote');
    if (enc) m.votes = { ...(m.votes || {}), [uid]: { enc: cleanEnvelope(enc, uid), at: Date.now() } };
    else if (m.votes?.[uid]) {
      delete m.votes[uid];
      if (!Object.keys(m.votes).length) delete m.votes;
    } else return { ok: true };
    save();
    toUsers(...g.members).emit('message:edited', { message: msgView(m) });
    return { ok: true };
  });
  // Terminer un sondage : son auteur ou un administrateur du groupe. Les votes restent visibles.
  on('poll:close', ({ id }) => {
    const { m, g } = visibleMessage(id);
    if (m.kind !== 'poll' || m.deleted) throw new Error('Sondage introuvable');
    if (m.from !== uid && !g.admins.includes(uid)) throw new Error("Seul l'auteur du sondage ou un administrateur peut le terminer");
    if (m.pollClosed) return { ok: true };
    m.pollClosed = true;
    save();
    toUsers(...g.members).emit('message:edited', { message: msgView(m) });
    return { ok: true };
  });

  // Messages éphémères : réglage par discussion (entre amis : l'un ou l'autre ; dans un groupe : les administrateurs).
  // S'applique aux messages envoyés ensuite ; ils sont effacés du serveur à l'échéance.
  on('conv:ephemeral', ({ friendId, groupId, duration }) => {
    const d = Number(duration) || 0;
    if (!(d in EPHEMERAL_CHOICES)) throw new Error('Durée invalide');
    let g = null, f = null;
    if (groupId) {
      g = requireGroup(groupId);
      if (!g.admins.includes(uid)) throw new Error('Dans un groupe, seuls les administrateurs peuvent changer ce réglage');
    } else {
      requireFriend(friendId);
      f = findFriendship(uid, friendId);
    }
    limit('groupEdit');
    const target = g || f;
    if ((target.ephemeral || 0) === d) return { ok: true };
    if (d) target.ephemeral = d;
    else delete target.ephemeral;
    const text = d ? `${uname(uid)} a activé les messages éphémères : les nouveaux messages disparaîtront après ${EPHEMERAL_CHOICES[d]}`
      : `${uname(uid)} a désactivé les messages éphémères`;
    if (g) groupChanged(g, addSystemMessage(g, uid, text));
    else {
      const m = { id: newId(), from: uid, to: friendId, system: true, text, at: Date.now(), readAt: null };
      db.messages.push(m);
      save();
      toUsers(uid, friendId).emit('message:new', m);
      toUsers(uid, friendId).emit('friends:changed');
    }
    return { ok: true };
  });

  // Mettre une discussion en sourdine (pour moi seulement) : plus de notifications pendant 8 h, 1 semaine ou toujours
  const MUTE_CHOICES = [8 * 3600 * 1000, 7 * DAY];
  on('conv:mute', ({ friendId, groupId, duration }) => {
    let key;
    if (groupId) key = 'g:' + requireGroup(groupId).id;
    else { requireFriend(friendId); key = 'u:' + friendId; }
    limit('mute');
    const me = userById(uid);
    const muted = activeMutes(me); // au passage, on oublie les sourdines échues
    if (!duration) delete muted[key];
    else if (duration === 'always') muted[key] = -1;
    else if (MUTE_CHOICES.includes(Number(duration))) muted[key] = Date.now() + Number(duration);
    else throw new Error('Durée invalide');
    me.muted = muted;
    save();
    toUsers(uid).emit('mutes:changed', { muted }); // mes autres appareils
    return { muted };
  });

  // Archiver une discussion (pour moi seulement) : elle quitte la liste principale, sans rien supprimer
  on('conv:archive', ({ friendId, groupId, archived }) => {
    let key;
    if (groupId) key = 'g:' + requireGroup(groupId).id;
    else { requireFriend(friendId); key = 'u:' + friendId; }
    limit('archive');
    const me = userById(uid);
    const list = { ...(me.archived || {}) };
    if (archived) list[key] = Date.now();
    else delete list[key];
    me.archived = list;
    dropTopConv(me, key, archived); // (une discussion archivée n'est plus épinglée)
    save();
    toUsers(uid).emit('archives:changed', { archived: list }); // mes autres appareils
    return { archived: list };
  });

  // ⭐ Discussion favorite (pour moi seulement) : retrouvée d'un geste avec le filtre « Favoris »
  on('conv:favorite', ({ friendId, groupId, favorite }) => {
    let key;
    if (groupId) key = 'g:' + requireGroup(groupId).id;
    else { requireFriend(friendId); key = 'u:' + friendId; }
    limit('archive');
    const me = userById(uid);
    const list = { ...(me.favorites || {}) };
    if (favorite) {
      if (!list[key] && Object.keys(list).length >= 100) throw new Error('100 favoris au maximum');
      list[key] = list[key] || Date.now();
    } else delete list[key];
    me.favorites = list;
    save();
    toUsers(uid).emit('favorites:changed', { favorites: list }); // mes autres appareils
    return { favorites: list };
  });

  // 📌 Épingler une discussion en haut de ma liste (3 au maximum, pour moi seulement)
  on('conv:top', ({ friendId, groupId, pinned }) => {
    let key;
    if (groupId) key = 'g:' + requireGroup(groupId).id;
    else { requireFriend(friendId); key = 'u:' + friendId; }
    limit('archive');
    const me = userById(uid);
    const list = { ...(me.topConvs || {}) };
    for (const k of Object.keys(list)) { // (ami retiré, groupe quitté : ne compte plus)
      try { k.startsWith('g:') ? requireGroup(k.slice(2)) : requireFriend(k.slice(2)); } catch { delete list[k]; }
    }
    if (pinned) {
      if (!list[key] && Object.keys(list).length >= MAX_TOP_CONVS) throw new Error(`Tu peux épingler ${MAX_TOP_CONVS} discussions au maximum : désépingle-en une d'abord`);
      if (me.archived?.[key]) throw new Error('Désarchive d\'abord cette discussion pour l\'épingler');
      list[key] = list[key] || Date.now();
    } else delete list[key];
    me.topConvs = list;
    save();
    toUsers(uid).emit('tops:changed', { topConvs: list }); // mes autres appareils
    return { topConvs: list };
  });

  // 📨 Notification de test : envoyée quelques secondes plus tard (le temps de fermer Baro),
  // pour vérifier que le téléphone reçoit bien les messages quand Baro est fermé
  on('push:test', () => {
    if (!db.pushSubs.some((x) => x.userId === uid)) throw new Error("Les notifications ne sont pas activées sur ce téléphone : touche d'abord « 🔔 Activer »");
    limit('profile');
    setTimeout(() => pushTo(uid, { title: 'Baro', body: '✅ Ça marche ! Baro peut te prévenir même quand il est fermé.', tag: 'test', url: '/', force: true }), PUSH_TEST_DELAY);
    return { wait: Math.round(PUSH_TEST_DELAY / 1000) };
  });
  // 🗑️ Retirer une discussion (pour moi seulement) : ses messages sont masqués pour moi et elle quitte
  // la liste jusqu'au prochain message. L'autre personne (ou le groupe) garde tout.
  on('conv:remove', ({ friendId, groupId }) => {
    let key, msgs;
    if (groupId) {
      const g = requireGroup(groupId);
      key = 'g:' + g.id;
      msgs = groupMessages(g, uid);
    } else {
      requireFriend(friendId);
      key = 'u:' + friendId;
      msgs = db.messages.filter((m) => between(uid, friendId)(m) && !hiddenFrom(m, uid));
    }
    limit('archive');
    for (const m of msgs) m.hiddenFor = [...(m.hiddenFor || []), uid];
    const me = userById(uid);
    me.removed = { ...(me.removed || {}), [key]: Date.now() };
    dropTopConv(me, key, true);
    if (me.archived?.[key]) { // (plus rien à archiver)
      me.archived = { ...me.archived };
      delete me.archived[key];
      toUsers(uid).emit('archives:changed', { archived: me.archived });
    }
    save();
    toUsers(uid).emit('conv:removed', { removed: me.removed, key }); // mes autres appareils
    return { removed: me.removed };
  });

  // Modifier son message (15 min) : le nouveau texte est chiffré à part, comme une réaction ({ t, ex: id }).
  // La pièce jointe ne change pas ; le serveur sait seulement que le message a été modifié.
  on('message:edit', ({ id, enc }) => {
    const { m, g } = visibleMessage(id);
    if (m.from !== uid) throw new Error('Tu ne peux modifier que tes propres messages');
    if (m.deleted) throw new Error('Ce message a été supprimé');
    if (!m.enc || m.kind === 'voice' || m.kind === 'location' || m.kind === 'poll') throw new Error('Ce message ne peut pas être modifié');
    if (Date.now() - m.at > EDIT_DELAY) throw new Error('Trop tard : un message ne peut être modifié que pendant 15 minutes');
    limit('edit');
    m.edit = { enc: cleanEnvelope(enc, uid), at: Date.now() };
    save();
    toUsers(...(g ? g.members : [m.from, m.to])).emit('message:edited', { message: msgView(m) });
    return { ok: true };
  });

  // --- Messages programmés (texte seulement, chiffré ; le serveur connaît seulement l'heure d'envoi) ---
  const scheduledView = (s) => ({ id: s.id, enc: s.enc, image: s.image || null, sendAt: s.sendAt, at: s.at, from: s.from, ...(s.group ? { group: s.group } : { to: s.to }) });
  on('message:schedule', ({ to, groupId, enc, encImage, mentions, sendAt }) => {
    const g = groupId ? requireGroup(groupId) : null;
    if (!g) requireFriend(to);
    const when = Number(sendAt);
    if (!Number.isFinite(when) || when < Date.now() + 30 * 1000) throw new Error('Choisis une heure à venir');
    if (when > Date.now() + SCHEDULE_MAX_AHEAD) throw new Error("Un message peut être programmé jusqu'à un an à l'avance");
    if (!enc) throw new Error('Message programmé invalide');
    limit('schedule');
    if (encImage) limit('image');
    if (db.scheduled.filter((s) => s.from === uid).length >= SCHEDULE_MAX) throw new Error(`Tu as déjà ${SCHEDULE_MAX} messages programmés : attends qu'ils partent ou annules-en`);
    const envelope = cleanEnvelope(enc, uid);
    if (!!envelope.ii !== !!encImage) throw new Error('Message programmé invalide');
    const mentioned = g && Array.isArray(mentions) ? [...new Set(mentions.map(String))].filter((i) => i !== uid && g.members.includes(i)).slice(0, 50) : [];
    const image = encImage ? saveEncrypted(encImage, MAX_IMAGE) : null; // photo chiffrée, gardée jusqu'à l'envoi
    const s = { id: newId(), from: uid, ...(g ? { group: g.id } : { to }), enc: envelope, ...(image ? { image } : {}), sendAt: when, at: Date.now(), ...(mentioned.length ? { mentions: mentioned } : {}) };
    db.scheduled.push(s);
    save();
    toUsers(uid).emit('scheduled:changed', scheduleTarget(s)); // mes autres appareils
    return { scheduled: scheduledView(s) };
  });
  on('scheduled:list', ({ friendId, groupId }) => {
    const list = db.scheduled
      .filter((s) => s.from === uid && (groupId ? s.group === groupId : !s.group && s.to === friendId))
      .sort((a, b) => a.sendAt - b.sendAt);
    return { scheduled: list.map(scheduledView) };
  });
  const myScheduled = (id) => {
    const s = db.scheduled.find((x) => x.id === id && x.from === uid);
    if (!s) throw new Error('Message programmé introuvable (il est peut-être déjà parti)');
    return s;
  };
  on('scheduled:cancel', ({ id }) => {
    const s = myScheduled(id);
    db.scheduled = db.scheduled.filter((x) => x !== s);
    removeUpload(s.image);
    save();
    toUsers(uid).emit('scheduled:changed', scheduleTarget(s));
  });
  on('scheduled:send-now', ({ id }) => {
    limit('message');
    myScheduled(id).sendAt = Date.now();
    sendScheduled();
  });

  // Position en direct : l'auteur envoie sa nouvelle position, chiffrée comme une modification ({ loc, ex: id }).
  // Le serveur garde seulement la dernière ; il ne voit ni les coordonnées ni le trajet.
  const myLive = (id) => {
    const { m, g } = visibleMessage(id);
    if (m.from !== uid || m.kind !== 'location' || !m.live || m.deleted) throw new Error('Position en direct introuvable');
    return { m, g };
  };
  on('location:update', ({ id, enc }) => {
    const { m, g } = myLive(id);
    if (m.live.stopped || Date.now() >= m.live.until) throw new Error('Le partage de position est terminé');
    limit('live');
    m.live.enc = cleanEnvelope(enc, uid);
    m.live.at = Date.now();
    save();
    toUsers(...(g ? g.members : [m.from, m.to])).emit('location:updated', { message: msgView(m) });
    return { ok: true };
  });
  on('location:stop', ({ id }) => {
    const { m, g } = myLive(id);
    if (!m.live.stopped && Date.now() < m.live.until) {
      m.live.stopped = true;
      m.live.until = Date.now();
      save();
    }
    toUsers(...(g ? g.members : [m.from, m.to])).emit('location:updated', { message: msgView(m) });
    return { ok: true };
  });

  // Supprimer un message : pour moi (masqué seulement pour moi) ou pour tout le monde
  // (l'auteur pendant 48 h, ou un administrateur du groupe à tout moment).
  on('message:delete', ({ id, forEveryone }) => {
    const { m, g } = visibleMessage(id);
    if (!forEveryone) {
      m.hiddenFor = [...(m.hiddenFor || []), uid];
      save();
      toUsers(uid).emit('message:hidden', { id: m.id }); // mes autres appareils
      return { ok: true };
    }
    if (m.deleted) throw new Error('Ce message est déjà supprimé');
    const mine = m.from === uid;
    const admin = g && g.admins.includes(uid);
    if (!mine && !admin) throw new Error('Tu ne peux supprimer pour tout le monde que tes propres messages');
    if (mine && !admin && Date.now() - m.at > DELETE_FOR_ALL_DELAY) {
      throw new Error('Trop tard pour supprimer ce message pour tout le monde (48 h maximum) : tu peux le supprimer pour toi');
    }
    removeUpload(m.image);
    m.text = '';
    m.image = null;
    const wasPinned = !!m.pinned;
    for (const k of ['enc', 'kind', 'mediaExpired', 'reactions', 'pinned', 'edit', 'mentions', 'live', 'votes', 'pollClosed']) delete m[k];
    m.deleted = true;
    m.deletedBy = mine ? null : uid; // supprimé par un administrateur
    save();
    toUsers(...(g ? g.members : [m.from, m.to])).emit('message:deleted', { message: msgView(m) });
    if (wasPinned) pinsChanged(m, g);
    return { ok: true };
  });

  // « en train d'écrire… » ou, avec kind: 'voice', « en train d'enregistrer un vocal… »
  socket.on('typing', ({ to, groupId, typing, kind } = {}) => {
    if (!allowed('typing')) return;
    const k = typing && kind === 'voice' ? { kind: 'voice' } : {};
    if (groupId) {
      const g = groupById(groupId);
      const others = isMember(g, uid) ? g.members.filter((i) => i !== uid) : [];
      if (others.length) toUsers(...others).emit('typing', { from: uid, group: g.id, typing: !!typing, ...k });
    } else if (areFriends(uid, to)) toUsers(to).emit('typing', { from: uid, typing: !!typing, ...k });
  });

  // --- Groupes ---
  const cleanGroupName = (name) => {
    const n = String(name || '').trim().slice(0, 40);
    if (!n) throw new Error('Donne un nom au groupe');
    return n;
  };
  const newMembers = (g, ids) => {
    const list = [...new Set(Array.isArray(ids) ? ids : [])].filter((i) => !g.members.includes(i));
    if (!list.length) throw new Error('Choisis au moins un ami');
    if (list.some((i) => !areFriends(uid, i))) throw new Error('Tu ne peux ajouter que tes amis');
    if (g.members.length + list.length > MAX_GROUP) throw new Error(`Un groupe compte ${MAX_GROUP} membres maximum`);
    return list;
  };
  const pushAdded = (g, ids) => ids.forEach((i) =>
    pushTo(i, { title: g.name, body: `${uname(uid)} t'a ajouté au groupe`, tag: 'g:' + g.id, url: '/?c=g:' + g.id }));
  // Enregistre, prévient tous les concernés et diffuse le message système
  const groupChanged = (g, sysMsg, extra = []) => {
    save();
    toUsers(...g.members, ...extra).emit('friends:changed');
    if (sysMsg) toUsers(...g.members).emit('message:new', sysMsg);
  };

  on('group:create', ({ name, memberIds, image }) => {
    limit('groupCreate');
    const now = Date.now();
    const g = { id: newId(), name: cleanGroupName(name), photo: null, admins: [uid], creator: uid, members: [uid], joined: { [uid]: now }, createdAt: now };
    const add = newMembers(g, memberIds);
    if (image) g.photo = saveImage(image); // après les vérifications, pour ne pas laisser de fichier orphelin
    add.forEach((i) => { g.joined[i] = now; });
    g.members.push(...add);
    db.groups.push(g);
    const m = addSystemMessage(g, uid, `${uname(uid)} a créé le groupe « ${g.name} »`);
    groupChanged(g, m);
    pushAdded(g, add);
    return { group: groupView(g, uid) };
  });

  on('group:add', ({ groupId, userIds }) => {
    const g = requireGroup(groupId);
    requireAdmin(g);
    const add = newMembers(g, userIds);
    const now = Date.now();
    add.forEach((i) => { g.joined[i] = now; });
    g.members.push(...add);
    groupChanged(g, addSystemMessage(g, uid, `${uname(uid)} a ajouté ${add.map(uname).join(', ')}`));
    pushAdded(g, add);
  });

  on('group:remove', ({ groupId, userId }) => {
    const g = requireGroup(groupId);
    requireAdmin(g);
    if (userId === uid) throw new Error('Utilise « Quitter le groupe »');
    if (!g.members.includes(userId)) throw new Error("Cette personne n'est pas dans le groupe");
    if (userId === g.creator) throw new Error('Le créateur du groupe ne peut pas être retiré');
    leaveCall(g.id, userId);
    g.members = g.members.filter((i) => i !== userId);
    g.admins = g.admins.filter((i) => i !== userId);
    delete g.joined[userId];
    groupChanged(g, addSystemMessage(g, uid, `${uname(uid)} a retiré ${uname(userId)}`), [userId]);
  });

  // Nommer (admin: true) ou retirer (admin: false) un administrateur.
  // Règles : tout administrateur peut le faire, sauf rétrograder le créateur ;
  // on peut se retirer soi-même, mais le groupe garde toujours au moins un administrateur.
  on('group:setAdmin', ({ groupId, userId, admin }) => {
    const g = requireGroup(groupId);
    requireAdmin(g);
    if (!g.members.includes(userId)) throw new Error("Cette personne n'est pas dans le groupe");
    const isAdmin = g.admins.includes(userId);
    let text;
    if (admin) {
      if (isAdmin) throw new Error('Cette personne est déjà administrateur');
      g.admins.push(userId);
      text = `${uname(uid)} a nommé ${uname(userId)} administrateur`;
    } else {
      if (!isAdmin) throw new Error("Cette personne n'est pas administrateur");
      if (userId === g.creator && uid !== g.creator) throw new Error("Le créateur du groupe ne peut pas perdre ses droits d'administrateur");
      if (g.admins.length === 1) throw new Error('Le groupe doit garder au moins un administrateur');
      g.admins = g.admins.filter((i) => i !== userId);
      text = userId === uid ? `${uname(uid)} n'est plus administrateur` : `${uname(uid)} a retiré ${uname(userId)} des administrateurs`;
    }
    groupChanged(g, addSystemMessage(g, uid, text));
  });

  on('group:rename', ({ groupId, name }) => {
    const g = requireGroup(groupId);
    requireAdmin(g);
    g.name = cleanGroupName(name);
    groupChanged(g, addSystemMessage(g, uid, `${uname(uid)} a renommé le groupe en « ${g.name} »`));
  });

  // Changer (image) ou supprimer (image vide) la photo du groupe
  on('group:photo', ({ groupId, image }) => {
    const g = requireGroup(groupId);
    requireAdmin(g);
    if (!image && !g.photo) throw new Error("Le groupe n'a pas de photo");
    const old = g.photo;
    g.photo = image ? saveImage(image) : null;
    removeUpload(old);
    const text = image ? `${uname(uid)} a changé la photo du groupe` : `${uname(uid)} a supprimé la photo du groupe`;
    groupChanged(g, addSystemMessage(g, uid, text));
    return { photo: g.photo };
  });

  on('group:leave', ({ groupId }) => {
    const g = requireGroup(groupId);
    leaveCall(g.id, uid);
    groupChanged(g, leaveGroup(g, uid), [uid]);
  });

  // --- Appels vidéo de groupe ---
  // audio : 📞 appel audio de groupe (choisi par celui qui lance l'appel ; les suivants rejoignent le même)
  on('gcall:join', ({ groupId, audio }) => {
    const g = requireGroup(groupId); // (membres seulement, même avec le 🔗 lien d'appel)
    limit('call');
    let c = calls.get(g.id);
    if (c?.participants.has(uid)) throw new Error('Tu es déjà dans cet appel (peut-être sur un autre appareil)');
    if (c?.kicked?.has(uid)) throw new Error("🚪 Un administrateur t'a retiré de cet appel : tu pourras rejoindre le prochain");
    if (c && c.participants.size >= MAX_CALL) throw new Error(`Appel complet : ${MAX_CALL} personnes maximum`);
    const others = c ? [...c.participants.keys()] : [];
    if (!c) {
      // Premier arrivé : l'appel démarre, on fait sonner les autres membres
      c = { participants: new Map(), startedAt: Date.now(), audio: !!audio };
      calls.set(g.id, c);
      const what = c.audio ? '📞 ' + uname(uid) + ' a lancé un appel audio' : '📹 ' + uname(uid) + ' a lancé un appel vidéo';
      const m = addSystemMessage(g, uid, what);
      save();
      toUsers(...g.members).emit('message:new', m);
      // (pas de sonnerie pour qui l'a bloqué, ni pour qui est « Occupé » / « En réunion »)
      const ring = g.members.filter((i) => i !== uid && !hasBlocked(i, uid) && !busyOf(userById(i)));
      if (ring.length) toUsers(...ring).emit('gcall:ring', { groupId: g.id, from: uid, audio: c.audio });
      ring.filter((i) => !isMuted(i, 'g:' + g.id)).forEach((i) => pushTo(i, { title: g.name, body: what, tag: 'gcall:' + g.id, url: '/?c=g:' + g.id }));
    }
    c.participants.set(uid, socket.id);
    if (others.length) toUsers(...others).emit('gcall:joined', { groupId: g.id, userId: uid });
    emitCallState(g);
    // Le nouvel arrivant appellera chacun des participants déjà présents
    return { participants: others, audio: c.audio };
  });

  // 🔗 Lien d'appel du groupe, réservé à ses membres : ouvert, il fait rejoindre l'appel en une touche
  // (le même lien tant qu'un administrateur ne le change pas)
  on('gcall:link', ({ groupId, reset, origin } = {}) => {
    const g = requireGroup(groupId);
    if (reset) {
      if (!g.admins.includes(uid)) throw new Error('Seuls les administrateurs peuvent changer le lien');
      limit('profile');
      delete g.callLink;
    }
    if (!g.callLink) { g.callLink = crypto.randomBytes(12).toString('base64url'); save(); }
    const base = siteOrigin(origin);
    const link = base ? `${base}/?gc=${g.callLink}` : null;
    return { code: g.callLink, link, qr: link ? qrSvg(link) : null, admin: g.admins.includes(uid) };
  });
  // Lien ouvert : de quel groupe s'agit-il, et un appel est-il en cours ? (rien n'est dit à qui n'est pas membre)
  on('gcall:linkInfo', ({ code }) => {
    const g = typeof code === 'string' && /^[A-Za-z0-9_-]{16}$/.test(code) ? db.groups.find((x) => x.callLink === code) : null;
    if (!g) throw new Error("Ce lien d'appel ne marche plus (il a peut-être été changé)");
    if (!isMember(g, uid)) throw new Error("🔒 Ce lien d'appel est réservé aux membres du groupe");
    const c = calls.get(g.id);
    return { groupId: g.id, name: g.name, ongoing: !!c, audio: !!c?.audio, count: c ? c.participants.size : 0 };
  });

  on('gcall:leave', ({ groupId }) => leaveCall(groupId, uid));

  // ✋ Lever / baisser la main pendant un appel de groupe (chacun la sienne)
  on('gcall:hand', ({ groupId, up }) => {
    const c = calls.get(groupId);
    const g = groupById(groupId);
    if (!c || !g || c.participants.get(uid) !== socket.id) throw new Error("Tu n'es pas dans cet appel");
    limit('signal');
    const hands = (c.hands || []).filter((i) => i !== uid);
    if (up) hands.push(uid);
    c.hands = hands;
    emitCallState(g);
    return {};
  });
  // 😂 Réaction pendant un appel de groupe : elle s'envole sur l'écran de tous les participants
  const CALL_REACTIONS = ['👍', '❤️', '😂', '😮', '👏', '🎉'];
  on('gcall:react', ({ groupId, emoji }) => {
    const c = calls.get(groupId);
    if (!c || c.participants.get(uid) !== socket.id) throw new Error("Tu n'es pas dans cet appel");
    if (!CALL_REACTIONS.includes(emoji)) throw new Error('Réaction inconnue');
    if (!allowed('signal')) throw new Error('Doucement !');
    for (const [id, sid] of c.participants) if (id !== uid) io.to(sid).emit('gcall:react', { groupId, from: uid, emoji });
    return {};
  });
  // 🔇 Mon micro est coupé / rallumé (tout le monde voit 🔇 sur ma vignette)
  on('gcall:mic', ({ groupId, on: micOn }) => {
    const c = calls.get(groupId);
    const g = groupById(groupId);
    if (!c || !g || c.participants.get(uid) !== socket.id) throw new Error("Tu n'es pas dans cet appel");
    limit('signal');
    if (!c.micOff) c.micOff = new Set();
    if (micOn) c.micOff.delete(uid); else c.micOff.add(uid);
    emitCallState(g);
    return {};
  });

  // 👑 Un administrateur du groupe, présent dans l'appel, agit sur un autre participant
  const callAdminTarget = (groupId, userId) => {
    const c = calls.get(groupId);
    const g = groupById(groupId);
    if (!c || !g || c.participants.get(uid) !== socket.id) throw new Error("Tu n'es pas dans cet appel");
    if (!g.admins.includes(uid)) throw new Error('Seuls les administrateurs du groupe peuvent faire ça');
    if (userId === uid || !c.participants.has(userId)) throw new Error("Cette personne n'est pas dans l'appel");
    limit('signal');
    return { c, g };
  };
  // ✋ Baisser la main de quelqu'un
  on('gcall:lowerHand', ({ groupId, userId }) => {
    const { c, g } = callAdminTarget(groupId, userId);
    if (!(c.hands || []).includes(userId)) return {};
    c.hands = c.hands.filter((i) => i !== userId);
    io.to(c.participants.get(userId)).emit('gcall:admin', { groupId, by: uid, action: 'hand' });
    emitCallState(g);
    return {};
  });
  // 🚪 Retirer quelqu'un de l'appel (il reste dans le groupe ; il ne peut pas revenir dans CET appel)
  on('gcall:kick', ({ groupId, userId }) => {
    const { c, g } = callAdminTarget(groupId, userId);
    if (g.admins.includes(userId)) throw new Error('Impossible de retirer un autre administrateur');
    if (!c.kicked) c.kicked = new Set();
    c.kicked.add(userId);
    io.to(c.participants.get(userId)).emit('gcall:admin', { groupId, by: uid, action: 'kick' });
    leaveCall(groupId, userId);
    const m = addSystemMessage(g, uid, `🚪 ${uname(uid)} a retiré ${uname(userId)} de l'appel`);
    save();
    toUsers(...g.members).emit('message:new', m);
    return {};
  });
  // 🔇 Tout le monde en sourdine (sauf moi) : chacun est prévenu et peut rallumer son micro
  on('gcall:muteAll', ({ groupId }) => {
    const c = calls.get(groupId);
    const g = groupById(groupId);
    if (!c || !g || c.participants.get(uid) !== socket.id) throw new Error("Tu n'es pas dans cet appel");
    if (!g.admins.includes(uid)) throw new Error('Seuls les administrateurs du groupe peuvent faire ça');
    limit('signal');
    let count = 0;
    for (const [id, sid] of c.participants) if (id !== uid) { io.to(sid).emit('gcall:admin', { groupId, by: uid, action: 'mute', all: true }); count++; }
    return { count };
  });
  // 🔇 Couper le micro de quelqu'un (son appli le coupe ; il peut le rallumer lui-même)
  on('gcall:muteUser', ({ groupId, userId }) => {
    const { c } = callAdminTarget(groupId, userId);
    io.to(c.participants.get(userId)).emit('gcall:admin', { groupId, by: uid, action: 'mute' });
    return {};
  });
  // ⏺️ Enregistrement d'un appel de groupe : il se fait sur l'appareil de celui qui enregistre,
  // mais tout le monde est prévenu (pastille 🔴 pendant l'appel + message dans le groupe)
  on('gcall:rec', ({ groupId, on: rec }) => {
    const c = calls.get(groupId);
    const g = groupById(groupId);
    if (!c || !g || c.participants.get(uid) !== socket.id) throw new Error("Tu n'es pas dans cet appel");
    limit('signal');
    if (!c.recording) c.recording = new Set();
    if (!!rec === c.recording.has(uid)) return {};
    if (rec) c.recording.add(uid); else c.recording.delete(uid);
    const m = addSystemMessage(g, uid, rec ? `🔴 ${uname(uid)} enregistre l'appel` : `⏹️ ${uname(uid)} a arrêté d'enregistrer l'appel`);
    save();
    toUsers(...g.members).emit('message:new', m);
    emitCallState(g);
    return {};
  });

  // Relais de la signalisation WebRTC entre deux participants du même appel (vers le bon appareil)
  socket.on('gcall:signal', ({ groupId, to, type, payload } = {}) => {
    if (!['offer', 'answer', 'ice'].includes(type)) return;
    if (!allowed('signal')) return;
    const c = calls.get(groupId);
    if (!c || c.participants.get(uid) !== socket.id || !c.participants.has(to)) return;
    io.to(c.participants.get(to)).emit('gcall:signal', { groupId, from: uid, type, payload });
  });

  // --- Statuts (visibles 24 h par les amis uniquement) ---
  // Qui a vu mon statut, et quand (le plus récent d'abord) : envoyé seulement à l'auteur
  function statusViewers(s) {
    const viewers = s.views
      .map((id) => userById(id))
      .filter(Boolean)
      .map((u) => ({ user: publicUser(u), at: s.viewAt?.[u.id] || null, r: s.reactions?.[u.id] || null }))
      .sort((a, b) => (b.at || 0) - (a.at || 0));
    return { views: viewers.length, viewers };
  }

  on('statuses:get', () => {
    purgeStatuses();
    const groups = [uid, ...friendIds(uid).filter((id) => canSeeStatus(uid, id))]
      .map((id) => ({
        user: publicUser(userById(id)),
        items: db.statuses
          .filter((s) => s.author === id)
          .sort((a, b) => a.at - b.at)
          .map((s) => ({
            id: s.id,
            text: s.text,
            image: s.image,
            video: s.video || null,
            poster: s.poster || null,
            audio: s.audio || null,
            d: s.d || null,
            bg: s.bg,
            at: s.at,
            seen: s.author === uid || s.views.includes(uid),
            ...(s.author === uid ? statusViewers(s) : { myReaction: s.reactions?.[uid] || null }),
          })),
      }))
      .filter((g) => g.items.length);
    return { groups, hidden: userById(uid).statusHide || [], muted: userById(uid).statusMuted || [] };
  });

  // Masquer les statuts d'un ami (pour moi seulement : il n'en sait rien)
  on('status:mute', ({ userId, muted }) => {
    if (typeof userId !== 'string' || !areFriends(uid, userId)) throw new Error('Ami introuvable');
    limit('archive');
    const me = userById(uid);
    const list = (me.statusMuted || []).filter((id) => id !== userId);
    if (muted) list.push(userId);
    me.statusMuted = list;
    save();
    toUsers(uid).emit('status:changed'); // mes autres appareils
    return { muted: list };
  });

  // Qui ne voit pas mes statuts (s'applique tout de suite, aussi aux statuts déjà publiés)
  on('status:privacy', ({ hidden }) => {
    if (!Array.isArray(hidden) || hidden.length > 5000) throw new Error('Liste invalide');
    const me = userById(uid);
    const before = me.statusHide || [];
    const next = [...new Set(hidden.map(String))].filter((id) => id !== uid && userById(id));
    me.statusHide = next;
    save();
    // Ceux dont l'accès change rechargent la liste des statuts
    const changed = [...new Set([...before, ...next])].filter((id) => before.includes(id) !== next.includes(id));
    toUsers(uid, ...changed).emit('status:changed');
    return { hidden: next };
  });

  on('status:post', ({ text, image, bg, video, poster, audio, d }) => {
    const clean = String(text || '').trim().slice(0, 500);
    if (!clean && !image && !video && !audio) throw new Error('Statut vide');
    if ([image, video, audio].filter(Boolean).length > 1) throw new Error('Une photo OU une vidéo OU un vocal par statut');
    const dur = Number(d);
    if (video && !(dur > 0 && dur <= STATUS_VIDEO_SECONDS + 1)) throw new Error(`Vidéo trop longue : ${STATUS_VIDEO_SECONDS} secondes maximum`);
    if (audio && !(dur > 0 && dur <= STATUS_VIDEO_SECONDS + 1)) throw new Error(`Vocal trop long : ${STATUS_VIDEO_SECONDS} secondes maximum`);
    limit('status');
    if (video) limit('video');
    if (audio) limit('voice');
    const now = Date.now();
    const s = {
      id: newId(),
      author: uid,
      text: clean,
      image: image ? saveImage(image) : null,
      bg: STATUS_COLORS.includes(bg) ? bg : STATUS_COLORS[0],
      at: now,
      expiresAt: now + STATUS_TTL,
      views: [],
    };
    if (video) {
      s.video = saveVideo(video);
      try {
        s.poster = poster ? saveImage(poster) : null;
      } catch { s.poster = null; } // miniature ratée : la vidéo reste
      s.d = Math.round(dur * 10) / 10;
    }
    if (audio) {
      s.audio = saveAudio(audio);
      s.d = Math.round(dur * 10) / 10;
    }
    db.statuses.push(s);
    save();
    toUsers(uid, ...friendIds(uid)).emit('status:changed');
  });

  on('status:view', ({ id }) => {
    const s = db.statuses.find((x) => x.id === id);
    if (!s || !canSeeStatus(uid, s.author)) throw new Error('Statut introuvable');
    if (!s.views.includes(uid)) {
      s.views.push(uid);
      s.viewAt = s.viewAt || {};
      s.viewAt[uid] = Date.now();
      save();
      toUsers(s.author).emit('status:changed');
    }
  });

  // Réaction rapide (une seule par ami, remplaçable). Le message privé qui l'annonce part chiffré à côté.
  on('status:react', ({ id, emoji }) => {
    if (!STATUS_REACTIONS.includes(emoji)) throw new Error('Réaction inconnue');
    const s = db.statuses.find((x) => x.id === id);
    if (!s || s.author === uid || !canSeeStatus(uid, s.author)) throw new Error('Statut introuvable');
    limit('react');
    s.reactions = s.reactions || {};
    if (s.reactions[uid] === emoji) return { same: true };
    s.reactions[uid] = emoji;
    if (!s.views.includes(uid)) { // réagir, c'est forcément l'avoir vu
      s.views.push(uid);
      s.viewAt = s.viewAt || {};
      s.viewAt[uid] = Date.now();
    }
    save();
    toUsers(s.author).emit('status:changed');
    return {};
  });

  on('status:delete', ({ id }) => {
    const s = db.statuses.find((x) => x.id === id && x.author === uid);
    if (!s) throw new Error('Statut introuvable');
    statusFiles(s).forEach(removeUpload);
    db.statuses = db.statuses.filter((x) => x !== s);
    save();
    toUsers(uid, ...friendIds(uid)).emit('status:changed');
  });

  // --- Blocage ---
  // Bloquer retire l'amitié (et les demandes en cours) : plus de messages privés, d'appels, ni de statuts.
  function blockUser(userId) {
    if (userId === uid || !userById(userId)) throw new Error('Utilisateur introuvable');
    if (!hasBlocked(uid, userId)) db.blocks.push({ by: uid, user: userId, at: Date.now() });
    const f = findFriendship(uid, userId);
    if (f) db.friendships = db.friendships.filter((x) => x !== f);
    toUsers(uid, userId).emit('friends:changed');
    toUsers(uid, userId).emit('status:changed');
    toUsers(userId).emit('call:signal', { from: uid, type: 'end' }); // coupe un appel en cours
    logCallEnd(uid, userId, 'reject'); // (pas de « appel manqué » à cause d'un blocage)
    if (pendingCalls.get(userId)?.from === uid) dropPendingCall(userId, false);
  }

  on('user:block', ({ userId }) => {
    blockUser(userId);
    save();
  });

  on('user:unblock', ({ userId }) => {
    db.blocks = db.blocks.filter((x) => !(x.by === uid && x.user === userId));
    save();
    toUsers(uid).emit('friends:changed');
  });

  // --- Signalement ---
  // evidence : { idMessage: texte déchiffré } fourni par le navigateur du signaleur pour les messages chiffrés
  on('report', ({ userId, reason, details, groupId, block, evidence }) => {
    if (userId === uid || !userById(userId)) throw new Error('Utilisateur introuvable');
    if (!REPORT_REASONS[reason]) throw new Error('Choisis un motif');
    limit('report');
    if (db.reports.some((r) => r.by === uid && r.user === userId && r.status === 'open'))
      throw new Error('Tu as déjà signalé cette personne : la modération va examiner ton signalement');
    // Contexte transmis à la modération : les 20 derniers messages échangés avec cette personne
    // en privé, plus ses messages dans le groupe où le signalement a été fait.
    const g = groupId ? groupById(groupId) : null;
    let msgs = db.messages.filter(between(uid, userId));
    if (isMember(g, uid)) msgs = msgs.concat(groupMessages(g, uid, true).filter((m) => m.from === userId && !m.system));
    const context = msgs
      .sort((a, b) => a.at - b.at)
      .slice(-20)
      .map((m) => {
        const where = m.group ? `groupe « ${g.name} »` : 'privé';
        if (m.deleted) return { from: uname(m.from), text: '🚫 message supprimé', image: null, at: m.at, where };
        if (!m.enc) return { from: uname(m.from), text: m.text, image: m.image, at: m.at, where };
        // Message chiffré : seul le texte vient du signaleur (auteur, date et lieu restent ceux du serveur)
        const given = evidence && typeof evidence[m.id] === 'string' ? evidence[m.id].slice(0, 2000) : null;
        return {
          from: uname(m.from), at: m.at, where, image: null, byReporter: given != null,
          text: (given ?? '🔒 chiffré, non transmis') + (m.kind === 'voice' ? ' [message vocal chiffré]' : m.kind === 'video' ? ' [vidéo chiffrée]' : m.kind === 'file' ? ' [document chiffré]' : m.kind === 'poll' ? ' [sondage chiffré]' : m.kind === 'location' ? ' [position chiffrée]' : m.image ? ' [photo chiffrée]' : ''),
        };
      });
    db.reports.push({
      id: newId(),
      by: uid,
      user: userId,
      reason,
      details: String(details || '').trim().slice(0, 1000),
      context,
      at: Date.now(),
      status: 'open',
    });
    if (block) blockUser(userId);
    save();
    io.to('mods').emit('mod:changed');
  });

  // --- Modération (réservée aux modérateurs) ---
  const requireModerator = () => {
    if (!isModerator(userById(uid))) throw new Error('Réservé à la modération');
  };
  // 🎤 Voix de l'aide : un modérateur enregistre le texte d'aide d'un écran, dans une langue
  const helpKey = (lang, screen) => {
    if (!HELP_LANGS.includes(lang) || !HELP_SCREENS.includes(screen)) throw new Error('Choix invalide');
    return lang + ':' + screen;
  };
  on('help:voice:set', ({ lang, screen, audio }) => {
    requireModerator();
    const key = helpKey(lang, screen);
    const url = saveAudio(audio);
    db.helpVoices ||= {};
    removeUpload(db.helpVoices[key]);
    db.helpVoices[key] = url;
    save();
    return { url };
  });
  on('help:voice:delete', ({ lang, screen }) => {
    requireModerator();
    const key = helpKey(lang, screen);
    db.helpVoices ||= {};
    removeUpload(db.helpVoices[key]);
    delete db.helpVoices[key];
    save();
    return {};
  });
  const someone = (id) => publicUser(userById(id) || { id, username: id === 'system' ? 'Anti-spam (automatique)' : 'Compte supprimé' });

  on('mod:list', () => {
    requireModerator();
    const open = db.reports.filter((r) => r.status === 'open');
    return {
      reports: open
        .sort((a, b) => b.at - a.at)
        .map((r) => ({
          id: r.id,
          reason: REPORT_REASONS[r.reason],
          details: r.details,
          at: r.at,
          context: r.context,
          reporter: someone(r.by),
          user: someone(r.user),
          reportsOnUser: open.filter((x) => x.user === r.user).length,
        })),
      banned: db.users.filter((u) => u.banned).map(publicUser),
    };
  });

  on('mod:resolve', ({ id, action }) => {
    requireModerator();
    const r = db.reports.find((x) => x.id === id && x.status === 'open');
    if (!r) throw new Error('Signalement introuvable ou déjà traité');
    const close = (x, status) => Object.assign(x, { status, resolvedBy: uid, resolvedAt: Date.now() });
    if (action === 'dismiss') close(r, 'dismissed');
    else if (action === 'ban') {
      const target = userById(r.user);
      if (target) {
        if (isModerator(target)) throw new Error('Impossible de suspendre un modérateur');
        target.banned = true;
        for (const [t, id2] of Object.entries(db.sessions)) if (id2 === target.id) delete db.sessions[t];
        io.in('u:' + target.id).disconnectSockets(true);
      }
      // Tous les signalements en attente sur ce compte sont traités d'un coup
      db.reports.filter((x) => x.user === r.user && x.status === 'open').forEach((x) => close(x, 'banned'));
    } else throw new Error('Action inconnue');
    save();
    io.to('mods').emit('mod:changed');
  });

  on('mod:unban', ({ userId }) => {
    requireModerator();
    const target = userById(userId);
    if (!target?.banned) throw new Error("Ce compte n'est pas suspendu");
    target.banned = false;
    save();
    io.to('mods').emit('mod:changed');
  });

  // --- Clés de chiffrement (annuaire des appareils) ---
  const MAX_DEVICES = 10;

  // Chaque navigateur enregistre sa clé publique au démarrage (la clé privée ne quitte jamais le navigateur)
  on('device:register', ({ pub, name }) => {
    if (!isB64(pub, 200)) throw new Error('Clé invalide');
    const label = String(name || 'Appareil').slice(0, 60);
    let d = db.devices.find((x) => x.pub === pub);
    if (d && d.userId !== uid) throw new Error('Clé déjà utilisée par un autre compte');
    if (d?.revoked) throw new Error('APPAREIL_REVOQUE'); // le navigateur doit créer une nouvelle clé
    const isNew = !d;
    if (isNew) {
      d = { id: newId(), userId: uid, pub, name: label, createdAt: Date.now() };
      db.devices.push(d);
      // Trop d'appareils : on révoque le moins récemment utilisé
      const active = db.devices.filter((x) => x.userId === uid && !x.revoked).sort((a, b) => (a.lastSeen || 0) - (b.lastSeen || 0));
      while (active.length > MAX_DEVICES) revokeDevice(active.shift());
    }
    Object.assign(d, { name: label, lastSeen: Date.now(), token: socket.token });
    save();
    if (isNew) notifyKeysChanged(uid);
    return { deviceId: d.id };
  });

  // Clés publiques d'une liste d'utilisateurs (y compris les appareils révoqués, pour vérifier l'historique)
  on('keys:get', ({ userIds }) => {
    const ids = [...new Set(Array.isArray(userIds) ? userIds : [])].slice(0, 100);
    const keys = {};
    ids.forEach((id) => {
      keys[id] = db.devices.filter((d) => d.userId === id).map((d) => ({ id: d.id, pub: d.pub, revoked: !!d.revoked }));
    });
    return { keys };
  });

  on('device:list', () => ({
    devices: db.devices
      .filter((d) => d.userId === uid && !d.revoked)
      .map((d) => ({ id: d.id, name: d.name, createdAt: d.createdAt, lastSeen: d.lastSeen, current: d.token === socket.token })),
  }));

  on('device:revoke', ({ deviceId }) => {
    const d = db.devices.find((x) => x.id === deviceId && x.userId === uid && !x.revoked);
    if (!d) throw new Error('Appareil introuvable');
    if (d.token === socket.token) throw new Error('Pour cet appareil, utilise « Se déconnecter »');
    revokeDevice(d);
    save();
    notifyKeysChanged(uid);
  });

  // --- Notifications push ---
  on('push:key', () => ({ key: vapid.publicKey }));

  on('push:subscribe', ({ subscription, deviceId }) => {
    const endpoint = String(subscription?.endpoint || '');
    const keys = subscription?.keys;
    if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string')
      throw new Error('Abonnement invalide');
    // 👀 Appareil de chiffrement de ce navigateur : la notification lui apporte SA clé du message,
    // pour qu'il affiche le vrai texte (déchiffré sur le téléphone, jamais par le serveur)
    const dev = db.devices.find((d) => d.id === deviceId && d.userId === uid && !d.revoked);
    // Un navigateur = un abonnement, rattaché au dernier compte connecté dessus
    db.pushSubs = db.pushSubs.filter((s) => s.endpoint !== endpoint);
    db.pushSubs.push({ userId: uid, endpoint, keys: { p256dh: keys.p256dh.slice(0, 200), auth: keys.auth.slice(0, 100) }, at: Date.now(), ...(dev ? { deviceId: dev.id } : {}) });
    // Au plus 10 appareils par compte
    const mine = db.pushSubs.filter((s) => s.userId === uid);
    if (mine.length > 10) db.pushSubs = db.pushSubs.filter((s) => s !== mine[0]);
    save();
  });

  on('push:unsubscribe', ({ endpoint }) => {
    db.pushSubs = db.pushSubs.filter((s) => !(s.endpoint === endpoint && s.userId === uid));
    save();
  });

  // --- Profil & compte ---
  on('profile:avatar', ({ image }) => {
    limit('profile');
    const user = userById(uid);
    const old = user.avatar;
    user.avatar = saveImage(image);
    removeUpload(old);
    save();
    toUsers(uid, ...friendIds(uid)).emit('friends:changed');
    return { me: publicUser(user) };
  });

  on('privacy:lastSeen', ({ hide }) => {
    limit('profile');
    const user = userById(uid);
    if (hide) user.hideLastSeen = true;
    else delete user.hideLastSeen;
    save();
    toUsers(uid, ...friendIds(uid)).emit('friends:changed'); // chacun recharge les heures visibles
    return { hideLastSeen: !!user.hideLastSeen };
  });

  // 🗓️ Occupé / En réunion (kind vide : disponible)
  on('profile:busy', ({ kind, minutes }) => {
    limit('profile');
    const user = userById(uid);
    if (!kind) delete user.busy;
    else {
      if (!BUSY_KINDS.includes(kind) || !BUSY_MINUTES.includes(minutes)) throw new Error('Choix invalide');
      user.busy = { kind, until: minutes ? Date.now() + minutes * 60000 : null };
    }
    save();
    toUsers(uid, ...friendIds(uid)).emit('friends:changed');
    return { busy: busyOf(user) };
  });

  on('profile:about', ({ about }) => {
    limit('profile');
    const user = userById(uid);
    const clean = typeof about === 'string' ? cleanAbout(about) : '';
    if (clean) user.about = clean;
    else delete user.about;
    save();
    toUsers(uid, ...friendIds(uid)).emit('friends:changed');
    return { about: clean };
  });

  on('logout', () => {
    delete db.sessions[socket.token];
    save();
  });

  on('account:delete', () => {
    for (const gid of calls.keys()) leaveCall(gid, uid);
    const friends = friendIds(uid);
    const user = userById(uid);
    removeUpload(user.avatar);
    db.messages.filter((m) => m.from === uid).forEach((m) => removeUpload(m.image));
    db.statuses.filter((s) => s.author === uid).forEach((s) => statusFiles(s).forEach(removeUpload));
    const pendingWith = db.friendships.filter((f) => f.from === uid || f.to === uid).map((f) => (f.from === uid ? f.to : f.from));
    db.users = db.users.filter((u) => u.id !== uid);
    db.friendships = db.friendships.filter((f) => f.from !== uid && f.to !== uid);
    db.messages = db.messages.filter((m) => m.from !== uid && m.to !== uid);
    db.scheduled.filter((s) => s.from === uid || s.to === uid).forEach((s) => removeUpload(s.image));
    db.scheduled = db.scheduled.filter((s) => s.from !== uid && s.to !== uid);
    db.messages.forEach((m) => {
      if (m.reactions?.[uid]) delete m.reactions[uid]; // ses réactions aux messages des autres
      if (m.votes?.[uid]) delete m.votes[uid]; // ses votes aux sondages
      if (m.hiddenFor) m.hiddenFor = m.hiddenFor.filter((i) => i !== uid);
      if (m.readTimes?.[uid]) delete m.readTimes[uid]; // quand il a lu les messages de groupe
    });
    db.statuses = db.statuses.filter((s) => s.author !== uid);
    db.statuses.forEach((s) => { // ses vues sur les statuts des autres
      s.views = s.views.filter((i) => i !== uid);
      if (s.viewAt?.[uid]) delete s.viewAt[uid];
      if (s.reactions?.[uid]) delete s.reactions[uid];
    });
    db.users.forEach((u) => {
      if (u.statusHide?.includes(uid)) u.statusHide = u.statusHide.filter((i) => i !== uid);
      if (u.statusMuted?.includes(uid)) u.statusMuted = u.statusMuted.filter((i) => i !== uid);
    });
    for (const [t, id] of Object.entries(db.sessions)) if (id === uid) delete db.sessions[t];
    db.blocks = db.blocks.filter((x) => x.by !== uid && x.user !== uid);
    db.declines = db.declines.filter((d) => d.from !== uid && d.to !== uid);
    db.pushSubs = db.pushSubs.filter((s) => s.userId !== uid);
    db.devices = db.devices.filter((d) => d.userId !== uid);
    db.reports = db.reports.filter((r) => r.by !== uid && r.user !== uid);
    db.calls = db.calls.filter((c) => c.from !== uid && c.to !== uid); // 📋 son historique d'appels
    if (user.moderator) ensureModerator(); // un autre compte prend le relais
    io.to('mods').emit('mod:changed');
    // Après la suppression de ses messages : on le retire de ses groupes
    db.groups.filter((g) => isMember(g, uid)).forEach((g) => {
      const m = leaveGroup(g, uid, `${user.username} a supprimé son compte`);
      if (m) {
        toUsers(...g.members).emit('friends:changed');
        toUsers(...g.members).emit('message:new', m);
      }
    });
    save();
    if (pendingWith.length) toUsers(...pendingWith).emit('friends:changed');
    if (friends.length) toUsers(...friends).emit('status:changed');
    setTimeout(() => io.in('u:' + uid).disconnectSockets(true), 50);
  });

  // --- Appels vidéo : le serveur relaie seulement la signalisation WebRTC ---
  socket.on('call:signal', ({ to, type, payload } = {}) => {
    // reoffer / reanswer : renégociation pendant l'appel (📹 passer de l'audio à la vidéo sans raccrocher)
    // rec : ⏺️ « j'enregistre l'appel » / « j'ai arrêté » (l'autre est toujours prévenu)
    // vpause : 📵 « ma vidéo est en pause, ma connexion est trop faible » (l'appel continue en audio)
    if (!['offer', 'answer', 'ice', 'end', 'reject', 'busy', 'reoffer', 'reanswer', 'rec', 'vpause'].includes(type)) return;
    if (!areFriends(uid, to)) return;
    if (type === 'rec' || type === 'vpause') {
      if (!allowed('signal')) return;
      toUsers(to).emit('call:signal', { from: uid, type, payload: { on: !!payload?.on } });
      return;
    }
    if (type === 'offer') {
      // Lancer un appel consomme le quota « appels » : on prévient l'appelant s'il est épuisé
      const wait = LIMITS.call[0].take(uid);
      if (wait) {
        strike(uid, 'call');
        socket.emit('call:signal', { from: to, type: 'limited', payload: { wait: fmtWait(wait) } });
        return;
      }
    } else if (!allowed('signal')) return;
    // 📋 Historique : début, décroché, fin (refusé, occupé…)
    if (type === 'offer') logCallStart(uid, to, isAudioOffer(payload));
    else if (type === 'answer') logCallAnswered(uid, to);
    else if (type === 'end' || type === 'reject' || type === 'busy') logCallEnd(uid, to, type);
    else if (type === 'reoffer' && !isAudioOffer(payload)) { const c = liveCalls.get(callPair(uid, to)); if (c) c.audio = false; } // devenu vidéo
    // 🗓️ Il est « Occupé » ou « En réunion » : ça ne sonne pas, l'appelant est prévenu tout de suite
    const busy = type === 'offer' && busyOf(userById(to));
    if (busy) {
      socket.emit('call:signal', { from: to, type: 'dnd', payload: busy });
      logCallEnd(uid, to, 'dnd');
      return;
    }
    // 📲 Appel vers quelqu'un dont Baro est fermé : la notification fait sonner son téléphone, et l'appel
    // l'attend ici (1 min) ; s'il ouvre Baro à temps, il le reçoit et peut décrocher
    const waiting = pendingCalls.get(to);
    if (waiting?.from === uid) { // (tant qu'il n'a pas récupéré l'appel, tout ce qui le concerne attend avec lui)
      if (type === 'ice') { if (waiting.ice.length < 100) waiting.ice.push(payload); return; }
      if (type === 'end') { dropPendingCall(to, !online.has(to)); if (!online.has(to)) return; }
    }
    if (type === 'offer' && !online.has(to)) {
      if (!db.pushSubs.some((s) => s.userId === to)) { // pas de notifications : impossible de le prévenir
        socket.emit('call:signal', { from: to, type: 'unavailable' });
        logCallEnd(uid, to);
        return;
      }
      if (waiting && waiting.from !== uid) { socket.emit('call:signal', { from: to, type: 'busy' }); logCallEnd(uid, to); return; }
      dropPendingCall(to, false);
      pendingCalls.set(to, { from: uid, payload, ice: [], at: Date.now(), timer: setTimeout(() => dropPendingCall(to, true), CALL_WAIT) });
      socket.emit('call:signal', { from: to, type: 'ringing' });
      pushTo(to, { title: uname(uid), body: `${callKind(isAudioOffer(payload))} entrant : touche pour répondre`, tag: 'call:' + uid, url: '/?c=u:' + uid, call: true });
      return;
    }
    // Baro connecté mais en arrière-plan (autre appli, écran éteint) : on fait aussi sonner par une notification
    if (type === 'offer') {
      pushTo(to, { title: uname(uid), body: `${callKind(isAudioOffer(payload))} entrant : touche pour répondre`, tag: 'call:' + uid, url: '/?c=u:' + uid, call: true });
    }
    toUsers(to).emit('call:signal', { from: uid, type, payload });
  });

  // 📋 Mon historique des appels (100 derniers), avec le nom et la photo de l'autre personne
  on('calls:list', () => {
    const calls = db.calls.filter((c) => (c.from === uid || c.to === uid) && !c.hidden?.includes(uid)).slice(-100).reverse()
      .map((c) => {
        const other = userById(c.from === uid ? c.to : c.from);
        return { id: c.id, from: c.from, to: c.to, audio: c.audio, at: c.at, status: c.status, dur: c.dur, ...(c.dnd ? { dnd: c.dnd } : {}),
          peer: { id: other?.id || null, username: other?.username || 'Ancien membre', avatar: other?.avatar || null } };
      });
    return { calls };
  });
  // 🗑️ Effacer mon historique (pour moi seulement)
  on('calls:clear', () => {
    db.calls.forEach((c) => { if ((c.from === uid || c.to === uid) && !c.hidden.includes(uid)) c.hidden.push(uid); });
    db.calls = db.calls.filter((c) => c.hidden.length < 2); // (effacé des deux côtés : on l'oublie)
    save();
    toUsers(uid).emit('calls:changed');
  });

  // 📲 Baro vient de s'ouvrir (souvent depuis la notification) : un appel m'attend-il ?
  on('call:pending', () => {
    const p = pendingCalls.get(uid);
    if (!p || Date.now() - p.at > CALL_WAIT || !areFriends(uid, p.from)) return { call: null };
    clearTimeout(p.timer);
    pendingCalls.delete(uid);
    return { call: { from: p.from, payload: p.payload, ice: p.ice } };
  });

  socket.on('disconnect', () => {
    // Fermer l'onglet ou perdre la connexion fait quitter l'appel de groupe en cours
    for (const [gid, c] of calls) if (c.participants.get(uid) === socket.id) leaveCall(gid, uid);
    const n = (online.get(uid) || 1) - 1;
    if (n > 0) return online.set(uid, n);
    online.delete(uid);
    // L'appelant est parti pendant que ça sonnait chez un ami dont Baro est fermé : appel manqué
    for (const [to, p] of pendingCalls) if (p.from === uid) dropPendingCall(to, true);
    for (const c of [...liveCalls.values()]) if (c.from === uid || c.to === uid) logCallEnd(c.from, c.to); // 📋 appel coupé
    const me = userById(uid);
    if (me) {
      me.lastSeen = Date.now();
      save();
      // Chaque ami reçoit l'heure… ou rien, selon les réglages des deux
      for (const fid of friendIds(uid)) toUsers(fid).emit('presence', { id: uid, online: false, lastSeen: lastSeenFor(fid, uid) });
    }
  });
});

// Arrêt propre (Ctrl+C, redémarrage du serveur en ligne) : on écrit les dernières modifications
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, () => {
    try {
      if (saveTimer) writeDb();
    } catch (e) {
      console.error('Échec de la sauvegarde finale :', e.message);
    }
    // Données dans Supabase : on attend la fin des derniers envois
    cloud.flush(8000).then((ok) => {
      if (!ok) console.error('☁️  Supabase : certains envois n\'ont pas pu se terminer.');
      console.log('Baro est arrêté.');
      process.exit(0);
    });
  });
}

server.listen(PORT, () => {
  console.log(`Baro est lancé sur ${PUBLIC_URL || `http://localhost:${PORT}`}`);
  if (INVITE_CODE) console.log("Inscription : code d'invitation demandé");
  console.log(describeTurn(turn.cfg));
  if (cloud.ready()) console.log(`☁️  Données gardées dans Supabase (bucket « ${cloud.BUCKET} »)`);
  if (!tlsInfo) return;
  // Le même Socket.IO sert aussi les connexions HTTPS (téléphones)
  const httpsServer = https.createServer({ key: tlsInfo.key, cert: tlsInfo.cert }, app);
  io.attach(httpsServer);
  httpsServer.on('error', (e) => console.error(`HTTPS indisponible sur le port ${HTTPS_PORT} :`, e.code || e.message));
  httpsServer.listen(HTTPS_PORT, async () => {
    const ip = lanAddresses()[0];
    if (!ip) return console.log(`HTTPS prêt sur https://localhost:${HTTPS_PORT} (aucun Wi-Fi détecté pour le téléphone)`);
    const help = `http://${ip}:${PORT}/telephone`;
    console.log(`\n📱 Sur ton téléphone (même Wi-Fi), ouvre : ${help}`);
    console.log('   ou scanne ce QR code :');
    try { console.log(await QRCode.toString(help, { type: 'terminal', small: true })); } catch {}
    console.log(`   Adresse sécurisée de Baro : https://${ip}:${HTTPS_PORT}\n`);
  });
});
