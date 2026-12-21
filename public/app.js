// Baro : code du navigateur (JavaScript sans framework)

// ---------- Outils ----------
const $ = (s) => document.querySelector(s);
translateDom(document.body); // 🌍 textes écrits dans la page (voir i18n.js)

// Crée un élément HTML. Le texte passe toujours par des nœuds texte, donc pas d'injection HTML.
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') e.style.cssText = v;
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) {
    if (k == null || k === false) continue;
    e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return e;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = _tx(msg); // (déjà traduit en général ; sinon message du serveur, traduit ici)
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3500);
}

const hueOf = (name) => [...name].reduce((a, c) => a + c.charCodeAt(0) * 7, 0) % 360;

function avatar(u, size = 40) {
  if (u.avatar) return h('img', { class: 'avatar', src: u.avatar, alt: '', style: `width:${size}px;height:${size}px` });
  return h('div', {
    class: 'avatar',
    style: `width:${size}px;height:${size}px;background:hsl(${hueOf(u.username)} 50% 45%);font-size:${Math.round(size * 0.42)}px`,
  }, u.username[0].toUpperCase());
}

// ---- Photo de profil en grand : appui sur la photo (ligne, en-tête, fiche…) ----
function openPhotoViewer(src, name, actions = [], about = '') {
  closePhotoViewer();
  const el = h('div', { class: 'photo-viewer', id: 'photoViewer', role: 'dialog', 'aria-label': _t('Photo de ') + name },
    h('div', { class: 'pv-head' }, h('div', { style: 'min-width:0' }, h('div', { class: 'pv-name' }, name), about ? h('div', { class: 'pv-about' }, about) : null),
      h('button', { type: 'button', class: 'icon-btn', title: _t('Fermer'), onclick: closePhotoViewer }, '✕')),
    h('div', { class: 'pv-body' }, h('img', { src, alt: _t('Photo de profil de ') + name })),
    actions.length ? h('div', { class: 'pv-actions' }, ...actions) : null);
  // Appui à côté de la photo : fermer
  el.onclick = (e) => { if (e.target === el || e.target.classList.contains('pv-body')) closePhotoViewer(); };
  document.body.append(el);
}
function closePhotoViewer() {
  $('#photoViewer')?.remove();
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePhotoViewer(); });
// Rend une photo cliquable (sans déclencher l'action de la ligne autour) ; rien à agrandir sans photo
function zoomAvatar(el, src, name, actions, about = '') {
  if (!src) return el;
  el.classList.add('zoomable');
  el.title = _t('Voir la photo');
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    openPhotoViewer(src, name, actions ? actions() : [], about);
  });
  return el;
}
const convPhoto = (c) => (isGroup(c) ? c.photo : c.avatar) || null;
const zoomConv = (c, size) => zoomAvatar(convAvatar(c, size), convPhoto(c), convName(c), null, isGroup(c) ? '' : c.about);
const zoomUser = (u, size) => zoomAvatar(avatar(u, size), u.avatar, u.username, null, u.about);

const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const hhmm = (t) => new Date(t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
function shortTime(t) {
  if (sameDay(t, Date.now())) return hhmm(t);
  if (sameDay(t, Date.now() - 864e5)) return _t('Hier');
  return new Date(t).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit' });
}
function dayLabel(t) {
  if (sameDay(t, Date.now())) return _t("Aujourd'hui");
  if (sameDay(t, Date.now() - 864e5)) return _t('Hier');
  return new Date(t).toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
}
// « vu à 14:32 », « vu hier à 9:05 », « vu lundi à 18:40 », « vu le 03/11 »
function lastSeenLabel(t) {
  if (!t) return _t('hors ligne');
  if (sameDay(t, Date.now())) return _tr`vu à ${hhmm(t)}`;
  if (sameDay(t, Date.now() - 864e5)) return _tr`vu hier à ${hhmm(t)}`;
  if (Date.now() - t < 6 * 864e5) return _tr`vu ${new Date(t).toLocaleDateString(LOCALE, { weekday: 'long' })} à ${hhmm(t)}`;
  return _tr`vu le ${new Date(t).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit' })}`;
}
const presenceLabel = (u) => (u.online ? _t('en ligne') : lastSeenLabel(u.lastSeen));

function ago(t) {
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return _t("à l'instant");
  if (min < 60) return _tr`il y a ${min} min`;
  return _tr`il y a ${Math.round(min / 60)} h`;
}
const byName = (a, b) => a.username.localeCompare(b.username);

// Envoie un événement au serveur et attend sa réponse
function emit(event, data, timeout = 15000) {
  return new Promise((resolve, reject) => {
    if (!socket?.connected) return reject(new Error(_t('Connexion au serveur perdue')));
    socket.timeout(timeout).emit(event, data, (err, res) => {
      if (err) reject(new Error(_t('Le serveur ne répond pas')));
      else if (res?.error) reject(new Error(_tx(res.error))); // (erreur du serveur, en français : traduite ici)
      else resolve(res);
    });
  });
}

// Choisit une image et la réduit (1280 px max) avant l'envoi
function pickImage() {
  return new Promise((resolve) => {
    const input = $('#fileInput');
    input.value = '';
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return resolve(null);
      try {
        resolve(await resizeImage(file));
      } catch {
        toast(_t('Impossible de lire cette image'));
        resolve(null);
      }
    };
    input.click();
  });
}
function resizeImage(file, max = 1280) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s);
      c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

// ---------- État ----------
const state = {
  token: localStorage.getItem('token'),
  me: null,
  friends: [], // conversations à deux (type 'user', clé 'u:<id>')
  groups: [], // groupes (type 'group', clé 'g:<id>')
  incoming: [],
  outgoing: [],
  blocked: [], // personnes que j'ai bloquées
  openReports: 0, // signalements en attente (modérateurs)
  active: null, // conversation ouverte (ami ou groupe)
  messages: [],
  typing: {}, // clé de conversation -> { userId: true }
  statusGroups: [],
};
let socket = null;
const typingTimers = {};

// ---------- Conversations : un ami ou un groupe ----------
const friend = (id) => state.friends.find((f) => f.id === id);
const group = (id) => state.groups.find((g) => g.id === id);
const convByKey = (key) => (key.startsWith('g:') ? group(key.slice(2)) : friend(key.slice(2)));
const conversations = () => [...state.friends, ...state.groups].sort((a, b) => (b.last?.at || b.createdAt || 0) - (a.last?.at || a.createdAt || 0));
const isGroup = (c) => c.type === 'group';
const convName = (c) => (isGroup(c) ? c.name : c.username);
const readTarget = (c) => (isGroup(c) ? { groupId: c.id } : { friendId: c.id });
const sendTarget = (c) => (isGroup(c) ? { groupId: c.id } : { to: c.id });
const keyFromTarget = (key) => (key.startsWith('g:') ? { groupId: key.slice(2) } : { to: key.slice(2) });

function convAvatar(c, size) {
  if (!isGroup(c)) return avatar(c, size);
  if (c.photo) return h('img', { class: 'avatar', src: c.photo, alt: '', style: `width:${size}px;height:${size}px` });
  return h('div', { class: 'avatar group-av', style: `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.48)}px` }, '👥');
}

const isBlocked = (userId) => state.blocked.some((u) => u.id === userId);

function memberName(c, userId) {
  if (userId === state.me.id) return _t('Toi');
  return c.members?.find((m) => m.id === userId)?.username || friend(userId)?.username || _t('Ancien membre');
}

// state.typing[clé][userId] = 'text' (écrit) ou 'voice' (enregistre un vocal)
function typingText(c) {
  const t = state.typing[c.key] || {};
  const ids = Object.keys(t);
  if (!ids.length) return null;
  const voice = ids.filter((i) => t[i] === 'voice');
  const text = ids.filter((i) => t[i] !== 'voice');
  if (!isGroup(c)) return voice.length ? _t('🎤 enregistre un vocal…') : _t("en train d'écrire…"); // (court : tient sur un petit écran)
  const part = (list, one, many) => {
    if (!list.length) return null;
    const names = list.map((i) => memberName(c, i));
    return names.length === 1 ? `${names[0]} ${one}` : `${names.join(', ')} ${many}`;
  };
  return [part(voice, _t('enregistre un vocal…'), _t('enregistrent un vocal…')), part(text, _t('écrit…'), _t('écrivent…'))]
    .filter(Boolean).join(' · ').replace(/^/, voice.length ? '🎤 ' : '');
}

// Un message est « vu » quand tous les destinataires présents à son envoi l'ont lu
function isRead(c, m) {
  if (!isGroup(c)) return !!m.readAt;
  const others = c.members.filter((u) => u.id !== m.from && (c.joined[u.id] || 0) <= m.at);
  return others.length > 0 && others.every((u) => m.readBy.includes(u.id));
}

// ---------- Chiffrement de bout en bout ----------
// Principe (proche de Signal/WhatsApp, sans le « double ratchet ») :
//  - chaque navigateur (« appareil ») a sa propre paire de clés ECDH P-256 ; la clé privée,
//    non exportable, reste dans le navigateur (IndexedDB) et n'est jamais envoyée ;
//  - chaque message est chiffré (AES-256-GCM) avec une clé à usage unique ;
//  - cette clé est chiffrée pour chaque appareil de chaque participant, avec une clé
//    dérivée (ECDH + HKDF) entre l'appareil émetteur et l'appareil destinataire ;
//  - le serveur ne stocke que des données illisibles pour lui.
const E2E = {
  available: !!(window.crypto?.subtle && window.indexedDB),
  device: null, // { id, priv, pub } de ce navigateur pour le compte connecté
  keyCache: new Map(), // userId -> [{ id, pub, revoked }]
  ready: null, // Promise : clé de cet appareil prête
  readyFor: null, // compte pour lequel la clé a été préparée
  shared: new Map(), // clé publique distante -> Promise<CryptoKey> partagée
  plain: new Map(), // id de message -> { text, image } ou { error }
  pending: new Map(), // id de message -> Promise (déchiffrement en cours)
};
const utf8 = new TextEncoder();
const unutf8 = new TextDecoder();
function toB64(buf) {
  const b = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const randomIv = () => crypto.getRandomValues(new Uint8Array(12));

// Petit stockage IndexedDB pour la clé privée (un CryptoKey non exportable peut y être rangé tel quel)
function keyStore(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('papote', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('keys', mode);
      const req = fn(tx.objectStore('keys'));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
    };
  });
}
const idbGet = (k) => keyStore('readonly', (s) => s.get(k));
const idbSet = (k, v) => keyStore('readwrite', (s) => s.put(v, k));
const idbDel = (k) => keyStore('readwrite', (s) => s.delete(k));
if (window.indexedDB) idbSet('lang', BARO_LANG).catch(() => {}); // 🌍 pour les notifications (service worker)

function deviceName() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : _t('Navigateur');
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}

// Crée (une seule fois par navigateur et par compte) la paire de clés, puis l'enregistre auprès du serveur
async function ensureDevice() {
  E2E.device = null;
  E2E.shared.clear();
  if (!E2E.available) return null;
  const slot = 'device:' + state.me.id;
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      let rec = await idbGet(slot);
      if (!rec) {
        const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
        rec = { priv: kp.privateKey, pub: toB64(await crypto.subtle.exportKey('raw', kp.publicKey)) };
        await idbSet(slot, rec);
      }
      try {
        const { deviceId } = await emit('device:register', { pub: rec.pub, name: deviceName() });
        E2E.device = { id: deviceId, priv: rec.priv, pub: rec.pub };
        return E2E.device;
      } catch (e) {
        if (e.message !== 'APPAREIL_REVOQUE') throw e;
        await idbDel(slot); // clé révoquée depuis un autre appareil : on en crée une nouvelle
      }
    }
  } catch (e) {
    console.warn('Chiffrement indisponible :', e);
  }
  return null;
}

async function getKeys(userIds) {
  const missing = userIds.filter((id) => !E2E.keyCache.has(id));
  if (missing.length) {
    const { keys } = await emit('keys:get', { userIds: missing });
    missing.forEach((id) => E2E.keyCache.set(id, keys[id] || []));
  }
  return userIds.map((id) => ({ userId: id, devices: E2E.keyCache.get(id) }));
}

// Clé AES partagée entre cet appareil et un autre (même résultat des deux côtés grâce à ECDH)
function sharedKey(pubB64) {
  if (!E2E.shared.has(pubB64)) {
    E2E.shared.set(pubB64, (async () => {
      const pub = await crypto.subtle.importKey('raw', fromB64(pubB64), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, E2E.device.priv, 256);
      const hkdf = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
      return crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8.encode('papote-e2e-v1') },
        hkdf, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    })());
  }
  return E2E.shared.get(pubB64);
}

// Chiffre un message pour tous les appareils actifs des participants (et mes autres appareils)
// fileBytes : photo, enregistrement vocal ou vidéo ; meta (chiffré avec le texte) :
// { k: 'voice', m: type MIME, d: durée en s } ou { k: 'video', m, d, w, h, th: miniature JPEG }
// reply (chiffré aussi, le serveur ne sait pas à quoi on répond) : { id, f: auteur, t: extrait }
// extra : champs supplémentaires chiffrés (ex. { rx: id du message } pour une réaction)
async function encryptMessage(userIds, text, fileBytes, meta = null, reply = null, extra = null) {
  const dev = E2E.device;
  const people = await getKeys([...new Set([state.me.id, ...userIds])]);
  const targets = people.flatMap((p) => p.devices.filter((d) => !d.revoked));
  const without = people.filter((p) => p.userId !== state.me.id && !p.devices.some((d) => !d.revoked)).map((p) => p.userId);

  const msgKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const rawKey = await crypto.subtle.exportKey('raw', msgKey);
  const iv = randomIv();
  const body = utf8.encode(JSON.stringify({ t: text || '', ...(meta ? { a: meta } : {}), ...(reply ? { r: reply } : {}), ...(extra || {}) }));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(dev.id) }, msgKey, body);
  let encImage = null;
  let ii = null;
  if (fileBytes) {
    const imgIv = randomIv();
    encImage = toB64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: imgIv }, msgKey, fileBytes));
    ii = toB64(imgIv);
  }
  const keys = {};
  for (const d of targets) {
    const wiv = randomIv();
    // Les identifiants des deux appareils sont liés au chiffrement : impossible de déplacer une clé vers un autre destinataire
    const wk = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: wiv, additionalData: utf8.encode(dev.id + '>' + d.id) }, await sharedKey(d.pub), rawKey);
    keys[d.id] = { iv: toB64(wiv), wk: toB64(wk) };
  }
  return { enc: { v: 1, sd: dev.id, spk: dev.pub, iv: toB64(iv), ct: toB64(ct), ii, keys }, encImage, without };
}

// Citation d'une réponse, lue dans un message déchiffré : on n'accepte que la forme attendue
function cleanReply(r) {
  if (!r || typeof r !== 'object' || typeof r.id !== 'string') return null;
  return { id: r.id.slice(0, 64), f: String(r.f || '').slice(0, 64), t: String(r.t || '').slice(0, 200) };
}

// Réponse à un statut : aperçu du statut (il disparaît après 24 h, le message garde ce souvenir)
// { id, k: 'text'|'photo'|'video'|'voice', t: texte, th: miniature JPEG, bg: couleur de fond }
const STATUS_KINDS = ['text', 'photo', 'video', 'voice'];
function cleanStatusReply(s) {
  if (!s || typeof s !== 'object' || !STATUS_KINDS.includes(s.k)) return null;
  const th = typeof s.th === 'string' && s.th.length <= 16000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s.th) ? s.th : null;
  const bg = typeof s.bg === 'string' && /^#[0-9a-fA-F]{6}$/.test(s.bg) ? s.bg : null;
  return { id: String(s.id || '').slice(0, 64), k: s.k, t: String(s.t || '').slice(0, 120), th, bg, ...(s.r === 1 ? { r: 1 } : {}) };
}
// Réaction rapide à un statut : le message ne contient que l'emoji, avec sr.r = 1
const STATUS_REACTIONS = ['❤️', '😂', '😮', '😢', '👏', '🔥'];
const statusReaction = (p) => (p?.statusReply?.r && STATUS_REACTIONS.includes(p.text) ? p.text : null);

// Position partagée ({ lat, lon, acc } en degrés et mètres), vérifiée avant affichage
function cleanLoc(l) {
  if (!l || typeof l !== 'object') return null;
  const lat = Number(l.lat), lon = Number(l.lon), acc = Number(l.acc) || 0;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, acc: Math.min(Math.max(Math.round(acc), 0), 100000) };
}

// Sondage ({ q: question, o: réponses, multi: plusieurs choix possibles }), vérifié avant affichage
const POLL_MAX_OPTIONS = 12;
function cleanPoll(p) {
  if (!p || typeof p !== 'object' || typeof p.q !== 'string' || !Array.isArray(p.o)) return null;
  const q = p.q.trim().slice(0, 300);
  const o = p.o.map((x) => String(x ?? '').trim().slice(0, 100)).filter(Boolean).slice(0, POLL_MAX_OPTIONS);
  return q && o.length >= 2 ? { q, o, multi: p.multi === true } : null;
}

// Document : nom (sans chemin ni caractères de contrôle), type et taille, vérifiés avant affichage
function cleanFileMeta(a) {
  const n = String(a?.n || '').replace(/[\u0000-\u001f\u007f\\/]/g, '_').replace(/^\.+/, '').trim().slice(0, 120) || 'document';
  return { n, m: String(a?.m || '').slice(0, 100), s: Math.max(0, Number(a?.s) || 0) };
}

async function decryptMessage(m, textOnly = false) {
  const e = m.enc;
  await E2E.ready;
  if (!E2E.device) return { error: E2E.available ? _t('Clé de chiffrement indisponible sur cet appareil') : _t('Le chiffrement nécessite https ou localhost') };
  const entry = e.keys[E2E.device.id];
  if (!entry) return { error: _t('Message envoyé avant la connexion de cet appareil') };
  // L'appareil émetteur doit appartenir à l'expéditeur dans l'annuaire des clés
  let [{ devices }] = await getKeys([m.from]);
  if (!devices.some((d) => d.id === e.sd)) {
    E2E.keyCache.delete(m.from);
    [{ devices }] = await getKeys([m.from]);
  }
  const sender = devices.find((d) => d.id === e.sd);
  if (!sender || sender.pub !== e.spk) return { error: _t("Impossible de vérifier l'expéditeur de ce message") };
  try {
    const raw = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(entry.iv), additionalData: utf8.encode(e.sd + '>' + E2E.device.id) },
      await sharedKey(e.spk), fromB64(entry.wk));
    const msgKey = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const body = JSON.parse(unutf8.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(e.iv), additionalData: utf8.encode(e.sd) }, msgKey, fromB64(e.ct))));
    const ex = typeof body.ex === 'string' ? body.ex : null; // modification : le message visé
    // Recherche : sans télécharger les pièces jointes (le nom d'un document est dans le message chiffré)
    if (textOnly) return { text: typeof body.t === 'string' ? body.t : '', ex, file: body.a?.k === 'file' ? cleanFileMeta(body.a) : null };
    let image = null;
    let voice = null;
    const reply = cleanReply(body.r);
    const forwarded = body.fw === 1; // message transféré
    const statusReply = cleanStatusReply(body.sr); // réponse à un statut
    // Pièce jointe effacée du serveur après le délai de conservation
    if (e.ii && !m.image) return { text: body.t, reply, forwarded, statusReply, expired: body.a?.k === 'video' ? 'video' : body.a?.k === 'voice' ? 'voice' : body.a?.k === 'file' ? 'file' : 'photo' };
    if (body.a?.k === 'file' && m.image && e.ii) {
      // Document : rien n'est téléchargé tant qu'on n'appuie pas dessus
      const file = { ...cleanFileMeta(body.a), url: null };
      file.load = () => (file.loading ??= (async () => {
        const data = await (await fetch(m.image)).arrayBuffer();
        const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(e.ii) }, msgKey, data);
        // Toujours en « téléchargement » (octet-stream) : un fichier reçu ne s'ouvre jamais dans la page
        file.url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
        return file.url;
      })().catch((err) => { file.loading = null; throw err; }));
      return { text: body.t, file, reply, forwarded, statusReply };
    }
    if (body.a?.k === 'video' && m.image && e.ii) {
      // Vidéo : on n'affiche d'abord que la miniature ; le fichier n'est téléchargé que si on appuie sur ▶
      const a = body.a;
      const th = typeof a.th === 'string' && a.th.startsWith('data:image/jpeg;base64,') ? a.th : null;
      const video = { th, d: Number(a.d) || 0, w: Number(a.w) || 0, h: Number(a.h) || 0, url: null };
      video.load = () => (video.loading ??= (async () => {
        const data = await (await fetch(m.image)).arrayBuffer();
        const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(e.ii) }, msgKey, data);
        video.url = URL.createObjectURL(new Blob([bytes], { type: String(a.m || 'video/mp4') }));
        return video.url;
      })().catch((err) => { video.loading = null; throw err; }));
      return { text: body.t, image, voice, video, reply, forwarded, statusReply };
    }
    if (m.image && e.ii) {
      const data = await (await fetch(m.image)).arrayBuffer();
      const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(e.ii) }, msgKey, data);
      if (body.a?.k === 'voice') {
        voice = { url: URL.createObjectURL(new Blob([bytes], { type: String(body.a.m || 'audio/webm') })), d: Number(body.a.d) || 0 };
      } else {
        image = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
      }
    }
    // rx : pour une réaction, le message visé (vérifié par l'appelant : une réaction ne peut pas être déplacée)
    return {
      text: body.t, image, voice, reply, forwarded, statusReply, loc: cleanLoc(body.loc), poll: cleanPoll(body.poll),
      vote: Array.isArray(body.vote) ? body.vote : null, rx: typeof body.rx === 'string' ? body.rx : null, ex,
    };
  } catch {
    return { error: _t('Message illisible (altéré ou mauvaise clé)') };
  }
}

// Oublie tout ce qui est lié au compte (à la déconnexion) : clés en mémoire et messages déchiffrés
function resetE2E() {
  cancelRecording();
  stopVoice();
  voices.clear();
  E2E.plain.forEach((p) => {
    if (p.image?.startsWith('blob:')) URL.revokeObjectURL(p.image);
    if (p.voice) URL.revokeObjectURL(p.voice.url);
    if (p.video?.url) URL.revokeObjectURL(p.video.url);
    if (p.file?.url) URL.revokeObjectURL(p.file.url);
  });
  videoEls.clear();
  E2E.plain.clear();
  reactCache.clear();
  E2E.pending.clear();
  E2E.keyCache.clear();
  E2E.shared.clear();
  Object.assign(E2E, { device: null, ready: null, readyFor: null });
}

// Version en clair d'un message, déchiffrée une seule fois puis mise en cache
function ensurePlain(m) {
  if (!m.enc) return Promise.resolve(plain(m));
  if (E2E.plain.has(m.id)) return Promise.resolve(E2E.plain.get(m.id));
  if (!E2E.pending.has(m.id)) {
    E2E.pending.set(m.id, decryptMessage(m)
      .catch(() => ({ error: _t('Déchiffrement impossible pour le moment') }))
      .then((r) => {
        E2E.plain.set(m.id, r);
        E2E.pending.delete(m.id);
        scheduleRender();
        return r;
      }));
  }
  return E2E.pending.get(m.id);
}
// Version synchrone pour l'affichage : lance le déchiffrement si besoin et réaffiche ensuite
function plain(m) {
  if (!m.enc) return { text: m.text, image: m.image, expired: m.mediaExpired ? 'photo' : null };
  const p = E2E.plain.get(m.id);
  if (p) return withLive(m, withEdit(m, p));
  ensurePlain(m);
  return { pending: true };
}
let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    if (!state.me) return;
    renderChats();
    if (state.active) { renderMessages(false); renderPinBar(); }
  });
}

// Message modifié : le nouveau texte est dans m.edit.enc, chiffré par l'auteur ({ t, ex: m.id }).
// On vérifie qu'il vient bien d'un appareil de l'auteur et qu'il vise ce message (le serveur ne peut pas le déplacer).
const editCache = new Map(); // `${id}|${iv}` → { v: texte | false (invalide) | undefined (en cours), pr }
function editEntry(m) {
  const key = `${m.id}|${m.edit.enc.iv}`;
  let e = editCache.get(key);
  if (!e) {
    e = { v: undefined };
    e.pr = decryptMessage({ id: key, from: m.from, enc: m.edit.enc, image: null })
      .then((r) => (!r.error && r.ex === m.id && typeof r.text === 'string' ? r.text : false), () => false)
      .then((v) => { e.v = v; scheduleRender(); return v; });
    editCache.set(key, e);
  }
  return e;
}
// Texte modifié (promesse) ; null si le message n'a pas été modifié ou si la modification est invalide
async function editedText(m) {
  if (!m.enc || !m.edit?.enc) return null;
  return (await editEntry(m).pr) || null;
}
// Position en direct : la dernière position est dans m.live.enc, chiffrée par l'auteur ({ loc, ex: m.id }).
// Même vérification que pour une modification. On garde l'ancienne position affichée pendant le déchiffrement.
const liveCache = new Map(); // id → { iv, v: position | false | undefined, prev }
function liveEntry(m) {
  const iv = m.live.enc.iv;
  const old = liveCache.get(m.id);
  if (old?.iv === iv) return old;
  const e = { iv, v: undefined, prev: old?.v || old?.prev };
  e.pr = decryptMessage({ id: m.id + '|' + iv, from: m.from, enc: m.live.enc, image: null })
    .then((r) => (!r.error && r.ex === m.id && r.loc ? r.loc : false), () => false)
    .then((v) => { e.v = v; scheduleRender(); return v; });
  liveCache.set(m.id, e);
  return e;
}
function withLive(m, p) {
  if (!m.live || !p.loc || p.error || p.pending) return p;
  const e = m.live.enc ? liveEntry(m) : null;
  const loc = e?.v || e?.prev || null;
  return { ...p, loc: loc || p.loc, live: { until: m.live.until, stopped: !!m.live.stopped, at: e?.v ? m.live.at : null } };
}
function withEdit(m, p) {
  if (!m.edit?.enc || p.error || p.pending) return p;
  const v = editEntry(m).v;
  return v === false ? p : { ...p, text: v ?? p.text, edited: true };
}

// Envoie un message chiffré (texte et/ou photo en data URL) dans une conversation.
// media : { kind: 'voice', blob, d } pour un message vocal, { kind: 'video', blob, d, w, h, th } pour une vidéo,
// { kind: 'location', loc: { lat, lon, acc } } pour une position.
// reply : { id, f, t } si c'est une réponse à un message ; forwarded : message transféré
// statusReply : aperçu du statut auquel on répond (voir cleanStatusReply)
// cid : identifiant choisi par l'appareil (📶 un message renvoyé après une coupure n'arrive qu'une fois)
async function sendEncrypted(c, text, imageDataUrl, media = null, reply = null, forwarded = false, statusReply = null, cid = null) {
  await E2E.ready;
  if (!E2E.device) {
    throw new Error(E2E.available
      ? _t('Clé de chiffrement indisponible : recharge la page')
      : _t("Le chiffrement nécessite https ou localhost : impossible d'envoyer depuis cette adresse"));
  }
  const userIds = isGroup(c) ? c.members.map((m) => m.id) : [c.id];
  const imageBytes = imageDataUrl ? fromB64(imageDataUrl.split(',')[1]) : null;
  const loc = media?.kind === 'location' ? media.loc : null;
  const d = media?.d ? Math.round(media.d * 10) / 10 : 0;
  const poll = media?.kind === 'poll' ? media.poll : null;
  const meta = !media || loc || poll ? null
    : media.kind === 'file' ? { k: 'file', ...cleanFileMeta({ n: media.name, m: media.blob.type || 'application/octet-stream', s: media.blob.size }) }
    : media.kind === 'video'
      ? { k: 'video', m: media.blob.type || 'video/webm', d, w: media.w, h: media.h, th: media.th }
      : { k: 'voice', m: media.blob.type || 'audio/webm', d };
  const fileBytes = media?.blob ? new Uint8Array(await media.blob.arrayBuffer()) : imageBytes;
  const extra = { ...(forwarded ? { fw: 1 } : {}), ...(loc ? { loc } : {}), ...(poll ? { poll } : {}), ...(statusReply ? { sr: statusReply } : {}) };
  const { enc, encImage, without } = await encryptMessage(userIds, text, fileBytes, meta, reply, Object.keys(extra).length ? extra : null);
  if (!isGroup(c) && without.length) {
    throw new Error(_tr`${c.username} doit se reconnecter une fois à Baro pour activer le chiffrement`);
  }
  // Une vidéo peut mettre du temps à partir sur une connexion lente
  // Mentions @ (groupes) : qui prévenir ; le serveur ne voit pas le texte
  const mentions = isGroup(c) && !forwarded && typeof findMentions === 'function' ? [...new Set(findMentions(c, text).map((x) => x.user.id))] : [];
  const r = await emit('message:send', { ...sendTarget(c), enc, encImage, ...(media ? { kind: media.kind } : {}), ...(media?.live ? { live: media.live } : {}), ...(mentions.length ? { mentions } : {}), ...(cid ? { cid } : {}) },
    media?.kind === 'video' || media?.kind === 'file' ? 10 * 60 * 1000 : 15000);
  // Inutile de déchiffrer son propre message (blob: plutôt que data: pour pouvoir ouvrir la photo dans un onglet)
  const url = media?.blob ? URL.createObjectURL(media.blob) : null;
  E2E.plain.set(r.message.id, {
    text,
    reply,
    forwarded,
    statusReply: cleanStatusReply(statusReply),
    image: imageBytes ? URL.createObjectURL(new Blob([imageBytes], { type: 'image/jpeg' })) : null,
    voice: media?.kind === 'voice' ? { url, d } : null,
    video: media?.kind === 'video' ? { th: media.th, d, w: media.w, h: media.h, url, load: async () => url } : null,
    file: media?.kind === 'file' ? { ...cleanFileMeta({ n: media.name, m: media.blob.type, s: media.blob.size }), url, load: async () => url } : null,
    loc,
    poll,
  });
  if (without.length) {
    const several = without.length > 1;
    toast(_tr`${without.map((id) => memberName(c, id)).join(', ')} ne ${several ? 'pourront' : 'pourra'} pas lire ce message (${several ? 'doivent' : 'doit'} se reconnecter à Baro)`);
  }
  return r.message;
}

// Code de sécurité : empreinte des clés des deux personnes, identique des deux côtés.
// Si vous voyez le même code, personne (pas même le serveur) ne s'est glissé entre vous.
async function safetyCode(userId) {
  E2E.keyCache.delete(userId);
  E2E.keyCache.delete(state.me.id);
  const people = await getKeys([state.me.id, userId]);
  const part = (p) => p.userId + ':' + p.devices.filter((d) => !d.revoked).map((d) => d.pub).sort().join(',');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-512', utf8.encode(people.map(part).sort().join('|'))));
  const groups = [];
  for (let i = 0; i < 12; i++) {
    let n = 0;
    for (let j = 0; j < 5; j++) n = n * 256 + hash[i * 5 + j];
    groups.push(String(n % 100000).padStart(5, '0'));
  }
  const count = (id) => people.find((p) => p.userId === id).devices.filter((d) => !d.revoked).length;
  return { groups, mine: count(state.me.id), theirs: count(userId) };
}

async function openSafety(user) {
  modalRender = null;
  if (!E2E.available) return toast(_t('Le chiffrement nécessite https ou localhost'));
  let code;
  try {
    code = await safetyCode(user.id);
  } catch (e) {
    return toast(e.message);
  }
  showModal(_t('Vérifier le chiffrement'), [
    h('div', { class: 'sheet-head' }, avatar(user, 64), h('div', { class: 'name' }, user.username)),
    h('p', { class: 'note' }, _tr`Compare ce code avec celui que ${user.username} voit sur son écran (en vrai ou pendant un appel vidéo). S'il est identique, vos messages sont bien chiffrés de bout en bout entre vous deux.`),
    h('div', { class: 'safety' }, code.groups.map((g) => h('span', {}, g))),
    h('p', { class: 'note' }, _tr`Ce code change quand l'un de vous ajoute ou retire un appareil (toi : ${code.mine} appareil${code.mine > 1 ? 's' : ''}, ${user.username} : ${code.theirs}).`),
  ]);
}

// Mes appareils : chaque navigateur connecté a sa propre clé
async function openDevices() {
  modalRender = openDevices;
  let list;
  try {
    ({ devices: list } = await emit('device:list'));
  } catch (e) {
    return toast(e.message);
  }
  if (modalRender !== openDevices) return;
  const when = (t) => new Date(t).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  showModal(_t('Mes appareils'), [
    h('p', { class: 'note' }, _t("Chaque navigateur où tu es connecté possède sa propre clé de chiffrement. Un nouvel appareil ne peut pas lire les messages envoyés avant sa connexion. Déconnecte ceux que tu ne reconnais pas.")),
    ...list.map((d) => h('div', { class: 'row' },
      h('div', { class: 'avatar', style: 'width:40px;height:40px;background:#8696a0;font-size:18px' }, '💻'),
      h('div', { class: 'body' },
        h('div', { class: 'name' }, d.name),
        h('div', { class: 'preview' }, _tr`Ajouté le ${when(d.createdAt)}` + (d.lastSeen ? _tr` · actif le ${when(d.lastSeen)}` : ''))),
      h('div', { class: 'actions' }, d.current
        ? h('span', { class: 'tag' }, _t('Cet appareil'))
        : h('button', {
          type: 'button', class: 'small-btn danger',
          onclick: () => confirm(_tr`Déconnecter « ${d.name} » ? Il ne recevra plus tes messages.`)
            && serverAction('device:revoke', { deviceId: d.id }, _t('Appareil déconnecté')).then((ok) => ok && openDevices()),
        }, _t('Déconnecter'))))),
  ]);
}

// ---------- Connexion / inscription ----------
let authMode = 'login';
// En ligne, le serveur peut demander un code d'invitation et l'acceptation des conditions à l'inscription
let inviteRequired = false;
let termsRequired = false;
fetch('/api/config').then((r) => r.json()).then((c) => {
  inviteRequired = !!c.inviteRequired;
  termsRequired = !!c.termsRequired;
  showInvite();
}).catch(() => {});
function showInvite() {
  const f = $('#authForm');
  const reg = authMode === 'register';
  f.invite.classList.toggle('hidden', !(inviteRequired && reg));
  f.invite.required = inviteRequired && reg;
  $('#termsRow').classList.toggle('hidden', !(termsRequired && reg));
  f.terms.required = termsRequired && reg;
}
document.querySelectorAll('.seg button').forEach((b) => {
  b.onclick = () => {
    authMode = b.dataset.mode;
    showInvite();
    document.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('active', x === b));
    $('#authSubmit').textContent = authMode === 'login' ? _t('Se connecter') : _t('Créer mon compte');
    $('#authForm').password.autocomplete = authMode === 'login' ? 'current-password' : 'new-password';
    $('#authError').textContent = '';
  };
});

$('#authForm').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  $('#authError').textContent = '';
  try {
    const r = await fetch('/api/' + authMode, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: f.username.value, password: f.password.value, invite: f.invite.value, acceptTerms: f.terms.checked, ...(authMode === 'register' && pendingInvite() ? { ref: pendingInvite() } : {}) }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error ? _tx(d.error) : _t('Erreur'));
    if (authMode === 'register' && pendingInvite()) {
      clearInvite(); // le lien a servi à l'inscription
      invitedBy = d.invitedBy || null;
    }
    $('#inviteWelcome').classList.add('hidden');
    state.token = d.token;
    localStorage.setItem('token', d.token);
    f.reset();
    connect();
  } catch (err) {
    $('#authError').textContent = err.message;
  }
};

// Écran « Connexion… » (roue) : visible dès l'ouverture, caché quand Baro est prêt
let connectingTimer = null;
function hideConnecting() {
  clearTimeout(connectingTimer);
  $('#connecting')?.classList.add('hidden');
}
function showAuth() {
  hideConnecting();
  $('#app').classList.add('hidden');
  $('#auth').classList.remove('hidden');
}
function showApp() {
  hideConnecting();
  $('#auth').classList.add('hidden');
  $('#app').classList.remove('hidden');
}

// ---------- 📵 Bandeau « Pas de connexion » ----------
// Gris tant que le réseau (ou le serveur) est injoignable, vert « Connexion rétablie » 2 s au retour.
// Une coupure de moins d'une seconde ne l'affiche pas (pas de clignotement).
let netDownSince = 0;
let netTimer = null;
function renderNetBanner() {
  const bar = $('#netBanner');
  const hide = () => { bar.className = 'net-banner hidden'; document.body.classList.remove('net-down'); };
  clearTimeout(netTimer);
  const inApp = !!state.me && !$('#app').classList.contains('hidden');
  if (!inApp) { netDownSince = 0; return hide(); } // écran de connexion : il a déjà sa roue
  const offline = navigator.onLine === false;
  if (offline || !socket?.connected) {
    if (!netDownSince) netDownSince = Date.now();
    const wait = 1000 - (Date.now() - netDownSince);
    if (wait > 0 && !bar.classList.contains('down')) { netTimer = setTimeout(renderNetBanner, wait); return; }
    const n = loadOutbox().filter((o) => !o.failed).length;
    bar.className = 'net-banner down';
    bar.replaceChildren(h('span', {}, (offline ? _t('📵 Pas de connexion internet') : _t('📵 Connexion perdue · reconnexion…'))
      + (n ? _tr` · ${n} en attente 🕓` : '')));
    bar.title = n ? _tr`${n} message${n > 1 ? 's' : ''} partira${n > 1 ? 'ont' : ''} tout seul${n > 1 ? 's' : ''} au retour du réseau` : _t('Les messages envoyés partiront tout seuls au retour du réseau');
    document.body.classList.add('net-down');
    return;
  }
  netDownSince = 0;
  if (bar.classList.contains('down')) {
    bar.className = 'net-banner up';
    bar.replaceChildren(h('span', {}, _t('✅ Connexion rétablie')));
    bar.title = '';
  }
  if (bar.classList.contains('up')) netTimer = setTimeout(hide, 2000);
  else hide();
}
window.addEventListener('online', renderNetBanner);
window.addEventListener('offline', renderNetBanner);

function logoutLocal() {
  if (gc.groupId) leaveGroupCall(true);
  if (call.peerId) endCall(true);
  hideRing();
  stopAllLiveWatches();
  schedText.clear();
  voteCache.clear();
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
  localStorage.removeItem('token');
  resetE2E();
  closeModal();
  closeChat();
  clearDrafts(); // les brouillons restent privés : effacés à la déconnexion
  clearOutbox(); // comme les messages pas encore partis
  lockSave(null); // le verrouillage est lié au compte connecté sur cet appareil
  unlock();
  navigator.clearAppBadge?.().catch(() => {}); // 🔴 (déconnecté : plus de nombre sur l'icône)
  Object.assign(state, { token: null, me: null, friends: [], groups: [], incoming: [], outgoing: [], blocked: [], openReports: 0, active: null, messages: [], typing: {}, statusGroups: [], statusHidden: [], statusMuted: [], muted: {}, archived: {}, favorites: {}, topConvs: {}, removed: {}, starred: {} });
  showAuth();
  renderNetBanner(); // déconnecté du compte : plus de bandeau
}

// ---------- Socket ----------
// 🔔 Dire au serveur si Baro est à l'écran : quand il est en arrière-plan (autre appli, écran éteint),
// le serveur envoie les notifications, même si Baro est encore connecté (Wi-Fi ou 4G)
function sendVisibility() {
  if (socket?.connected) socket.emit('presence:visible', { visible: document.visibilityState === 'visible' });
}
document.addEventListener('visibilitychange', sendVisibility);
window.addEventListener('pagehide', () => { if (socket?.connected) socket.emit('presence:visible', { visible: false }); });
window.addEventListener('pageshow', sendVisibility);

function connect() {
  socket = io({ auth: { token: state.token } });

  socket.on('connect_error', (err) => {
    if (err.message === 'unauthorized') logoutLocal();
  });
  socket.on('connect', async () => {
    sendVisibility(); // (reconnexion en arrière-plan : le serveur doit savoir qu'on ne regarde pas)
    E2E.readyFor = null; // (ré)enregistre la clé de l'appareil à chaque connexion
    try {
      await refresh();
      showApp();
      renderNetBanner(); // ✅ Connexion rétablie
      saveNotifPrefs(); // (réglages des notifications lisibles par le service worker)
      syncPush();
      checkPendingCall(); // 📲 un appel m'attend (Baro était fermé quand il a sonné)
      loadCalls(); // 📋 historique des appels (et pastille des appels manqués)
      resumeLiveShares();
      if (pendingUrl) {
        openFromUrl(pendingUrl); // arrivée depuis le clic sur une notification
        pendingUrl = null;
      } else if (state.active) await openChat(state.active.key);
      handlePendingInvite();
      flushOutbox(); // 📶 les messages écrits sans réseau partent maintenant
    } catch (e) {
      showApp(); // ne jamais rester bloqué sur la roue
      renderNetBanner();
      toast(e.message);
    }
  });
  socket.on('disconnect', (reason) => {
    if (gc.groupId) leaveGroupCall(false, _t("Connexion perdue : tu as quitté l'appel"));
    if (reason === 'io server disconnect') {
      logoutLocal();
      toast(_t('Tu as été déconnecté'));
    } else renderNetBanner(); // 📵 bandeau en haut (au lieu d'un message qui disparaît)
  });

  socket.on('friends:changed', () => refresh().catch(() => {}));
  socket.on('calls:changed', () => loadCalls());
  socket.on('presence', ({ id, online, lastSeen }) => {
    const f = friend(id);
    if (!f) return;
    f.online = online;
    if (!online) f.lastSeen = lastSeen || null;
    renderChats();
    renderFriends();
    if (state.active?.key === f.key) renderChatHead();
  });
  socket.on('message:new', onMessage);
  socket.on('message:deleted', onDeleted);
  socket.on('message:reaction', onReaction);
  socket.on('message:hidden', ({ id }) => onHidden(id));
  socket.on('message:edited', ({ message }) => onEdited(message));
  socket.on('location:updated', ({ message }) => onLiveUpdated(message));
  socket.on('scheduled:changed', onScheduledChanged);
  socket.on('stars:changed', ({ starred }) => onStars(starred));
  socket.on('messages:expired', ({ ids }) => onExpired(ids));
  socket.on('mutes:changed', ({ muted }) => onMutes(muted));
  socket.on('archives:changed', ({ archived }) => onArchives(archived));
  socket.on('favorites:changed', ({ favorites }) => onFavorites(favorites));
  socket.on('tops:changed', ({ topConvs }) => onTopConvs(topConvs));
  socket.on('conv:removed', ({ removed, key }) => onRemoved(removed, key)); // 🗑️ retirée depuis un autre appareil
  socket.on('pins:changed', ({ friendId, groupId }) => {
    const c = state.active;
    if (c && (groupId ? isGroup(c) && c.id === groupId : !isGroup(c) && c.id === friendId)) loadPins();
  });
  socket.on('messages:read', onRead);
  socket.on('typing', ({ from, group: gid, typing, kind }) => {
    if (!isBlocked(from)) setTyping(gid ? 'g:' + gid : 'u:' + from, from, typing, kind);
  });
  socket.on('mod:changed', () => refresh().catch(() => {}));
  socket.on('keys:changed', ({ userId }) => E2E.keyCache.delete(userId));
  socket.on('status:changed', () => loadStatuses().catch(() => {}));
  socket.on('call:signal', onSignal);
  socket.on('gcall:signal', onGroupSignal);
  socket.on('gcall:ring', ({ groupId, from, audio }) => {
    if (!inAnyCall() && !isBlocked(from)) showRing(groupId, from, audio);
  });
  socket.on('gcall:admin', onGcAdmin);
  socket.on('gcall:react', ({ groupId, from, emoji }) => { if (groupId === gc.groupId) showCallReaction(from, emoji); }); // 😂 // 👑 un admin a coupé mon micro / baissé ma main
  socket.on('gcall:state', ({ groupId, participants, audio, recording = [], hands = [], micOff = [] }) => {
    const g = group(groupId);
    if (g) {
      g.call = participants;
      g.callAudio = !!audio;
      g.callRecording = recording; // 🔴 qui enregistre l'appel
      g.callHands = hands; // ✋ mains levées
      g.callMicOff = micOff; // 🔇
      renderChats();
      if (state.active?.key === g.key) renderChatHead();
    }
    if (gc.groupId === groupId) {
      renderCallTitle();
      const before = gc.recording || [];
      for (const id of recording) if (id !== state.me.id && !before.includes(id)) toast(_tr`🔴 ${memberName(g || {}, id)} enregistre l'appel`);
      gc.recording = recording;
      renderRecBadges();
      gc.micOff = micOff;
      onHands(hands);
    }
    if (!participants.length && gc.ringing === groupId) hideRing();
  });
  socket.on('gcall:joined', ({ groupId, userId }) => {
    if (groupId === gc.groupId) toast(_tr`${memberName(group(groupId), userId)} a rejoint l'appel`);
  });
  socket.on('gcall:left', ({ groupId, userId }) => {
    if (groupId !== gc.groupId) return;
    if (userId === state.me.id) leaveGroupCall(false, _t("Tu ne fais plus partie de cet appel"));
    else closePeer(userId);
  });
}

async function refresh() {
  const d = await emit('init');
  d.friends.forEach((f) => Object.assign(f, { type: 'user', key: 'u:' + f.id }));
  d.groups.forEach((g) => Object.assign(g, { type: 'group', key: 'g:' + g.id }));
  Object.assign(state, {
    me: d.me, friends: d.friends, groups: d.groups, incoming: d.incoming, outgoing: d.outgoing,
    blocked: d.blocked, openReports: d.openReports, muted: d.muted || {}, archived: d.archived || {}, favorites: d.favorites || {}, topConvs: d.topConvs || {}, removed: d.removed || {}, starred: d.starred || {},
  });
  if (E2E.readyFor !== state.me.id) {
    E2E.readyFor = state.me.id;
    E2E.ready = ensureDevice();
  }
  if (state.active) {
    const c = convByKey(state.active.key);
    if (c) state.active = c;
    else closeChat(); // ami retiré, groupe quitté ou exclu
  }
  renderMe();
  renderChats();
  renderFriends();
  if (state.statusGroups) renderStatuses(); // « Qui voit mes statuts » dépend de la liste d'amis
  if (searchInput.value.trim()) runSearch();
  if (state.active) {
    renderChatHead();
    renderMessages(false); // les noms ou les membres ont pu changer
  }
  if (modalRender) modalRender();
  await loadStatuses();
}

// ---------- En-tête, menu et onglets ----------
let busyTimer = null;
function renderMe() {
  $('#meBox').replaceChildren(zoomAvatar(avatar(state.me, 40), state.me.avatar, state.me.username + _t(' (moi)'), () => [
    h('button', { type: 'button', class: 'small-btn', onclick: () => { closePhotoViewer(); changeMyAvatar(); } }, _t('📷 Changer ma photo')),
    h('button', { type: 'button', class: 'small-btn', onclick: () => { closePhotoViewer(); openAboutEditor(); } }, state.me.about ? _t('📝 Modifier ma phrase') : _t('📝 Ajouter une phrase')),
  ], state.me.about), h('div', { style: 'min-width:0' }, h('div', { class: 'name' }, state.me.username),
    h('button', { type: 'button', class: 'me-about' + (state.me.about ? '' : ' empty'), id: 'meAbout', title: _t('Modifier ma petite phrase'), onclick: openAboutEditor },
      state.me.about || _t('+ Ajouter une petite phrase')),
    // 🗓️ « Occupé » / « En réunion » en cours : rappel sous mon nom (toucher pour changer)
    activeBusy(state.me) ? h('button', { type: 'button', class: 'me-busy', id: 'meBusy', title: _t('Changer ma disponibilité'), onclick: openBusySettings },
      busyLabel(activeBusy(state.me))) : null));
  clearTimeout(busyTimer);
  const until = activeBusy(state.me)?.until;
  if (until) busyTimer = setTimeout(renderMe, Math.min(until - Date.now() + 500, 2 ** 31 - 1)); // (fin automatique)
  $('#modBtn').classList.toggle('hidden', !state.me.moderator);
  $('#modBadge').textContent = state.openReports;
  $('#modBadge').classList.toggle('hidden', !state.openReports);
  // Pastille sur le bouton du menu pour que le modérateur voie les signalements en attente
  $('#menuBtn').textContent = state.me.moderator && state.openReports ? '⋮ •' : '⋮';
}

document.querySelectorAll('.tabs button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('hidden', p.id !== 'tab-' + b.dataset.tab));
    document.querySelector('.sidebar').dataset.tab = b.dataset.tab; // (🔍 et ➕ seulement dans « Discussions »)
    if (b.dataset.tab === 'calls') renderCalls(); // (les appels manqués sont maintenant vus)
  };
});

$('#menuBtn').onclick = (e) => {
  e.stopPropagation();
  $('#menu').classList.toggle('hidden');
};
document.addEventListener('click', () => $('#menu').classList.add('hidden'));

$('#devicesBtn').onclick = () => openDevices();

// ---------- Thème clair / sombre ----------
// (appliqué par theme.js dès le chargement ; enregistré sur cet appareil seulement)
const THEMES = [['auto', _t('📱 Automatique'), _t('Comme ton téléphone ou ton ordinateur')], ['light', _t('☀️ Clair'), ''], ['dark', _t('🌙 Sombre'), '']];
function getTheme() {
  try { return localStorage.getItem('theme') || 'auto'; } catch { return 'auto'; }
}
function setTheme(pref) {
  try { pref === 'auto' ? localStorage.removeItem('theme') : localStorage.setItem('theme', pref); } catch { /* stockage indisponible */ }
  window.applyTheme?.();
}
// 🔤 Taille du texte des messages, de la liste des discussions et de la zone d'écriture (sur cet appareil)
const TEXT_SIZES = [['small', _t('Petit'), 13], ['normal', _t('Normal'), 15], ['large', _t('Grand'), 18], ['xlarge', _t('Très grand'), 21]];
function getTextSize() {
  try { const v = localStorage.getItem('textSize'); return TEXT_SIZES.some(([x]) => x === v) ? v : 'normal'; } catch { return 'normal'; }
}
function setTextSize(size) {
  try { size === 'normal' ? localStorage.removeItem('textSize') : localStorage.setItem('textSize', size); } catch { /* stockage indisponible */ }
  window.applyTheme?.();
}
// 🔍 Zoom avec deux doigts dans une discussion : écarter les doigts = texte plus grand, pincer = plus petit
// (on passe d'une taille à la suivante : Petit, Normal, Grand, Très grand ; gardé comme le réglage)
let pinch = null;
const touchGap = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1;
$('#messages').addEventListener('touchstart', (e) => { if (e.touches.length === 2) pinch = { d: touchGap(e.touches) }; }, { passive: true });
$('#messages').addEventListener('touchmove', (e) => {
  if (!pinch || e.touches.length !== 2) return;
  e.preventDefault(); // (pas le zoom de toute la page)
  const ratio = touchGap(e.touches) / pinch.d;
  if (ratio < 1.25 && ratio > 0.8) return;
  pinch.d = touchGap(e.touches); // pour aller encore plus loin, il faut continuer d'écarter
  const i = TEXT_SIZES.findIndex(([v]) => v === getTextSize());
  const j = Math.max(0, Math.min(TEXT_SIZES.length - 1, i + (ratio > 1 ? 1 : -1)));
  if (j === i) return toast(ratio > 1 ? _t('🔤 Le texte est déjà au plus grand') : _t('🔤 Le texte est déjà au plus petit'));
  setTextSize(TEXT_SIZES[j][0]);
  toast(_t('🔤 Taille du texte : ') + TEXT_SIZES[j][1].toLowerCase());
}, { passive: false });
const endPinch = (e) => { if (e.touches.length < 2) pinch = null; };
$('#messages').addEventListener('touchend', endPinch);
$('#messages').addEventListener('touchcancel', endPinch);

// 🗣️ Lire un message à voix haute (voix du téléphone, en français ; Baro n'envoie rien sur Internet pour ça)
const canSpeak = () => 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
function readAloudBtn() {
  try { return localStorage.getItem('readAloud') === '1'; } catch { return false; }
}
function setReadAloudBtn(on) {
  try { on ? localStorage.setItem('readAloud', '1') : localStorage.removeItem('readAloud'); } catch { /* stockage indisponible */ }
  if (state.active) renderMessages(false);
}
let speakingId = null;
function stopSpeaking() {
  speakingId = null;
  if (canSpeak()) speechSynthesis.cancel();
}
function speakMessage(m) {
  const c = state.active;
  const text = plain(m).text;
  if (!c || !text) return;
  if (!canSpeak()) return toast(_t('La lecture à voix haute ne marche pas sur cet appareil'));
  if (speakingId === m.id && (speechSynthesis.speaking || speechSynthesis.pending)) return stopSpeaking(); // 2e appui : stop
  speechSynthesis.cancel();
  const who = m.from === state.me.id ? _t('Tu as écrit') : _tr`${isGroup(c) ? memberName(c, m.from) : convName(c)} a écrit`;
  const u = new SpeechSynthesisUtterance(`${who} : ${text}`);
  u.lang = SPEECH_LANG;
  u.rate = 0.95;
  // Une voix française installée sur l'appareil (pas une voix « en ligne » : le message chiffré ne doit pas partir sur Internet)
  const fr = speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith(SPEECH_LANG.slice(0, 2)) && v.localService);
  if (fr) u.voice = fr;
  u.onend = u.onerror = () => { if (speakingId === m.id) speakingId = null; };
  speakingId = m.id;
  speechSynthesis.speak(u);
  toast(_t('🔊 Lecture… (appuie encore sur 🔊 pour arrêter)'));
}

// 🎙️ Aide à écouter (pour qui lit difficilement) : écran de connexion, écran principal, Paramètres.
// Voix de synthèse du téléphone. Pas de voix bambara ou wolof : la voix française lit le texte,
// avec l'orthographe adaptée pour qu'elle prononce mieux (ɛ → è, u → ou, c → tch…).
// (le texte français sert de clé de traduction : helpText(écran, dictionnaire) → texte dans cette langue)
const HELP = {
  auth: () => _t("Bienvenue sur Baro ! Si tu es nouveau, touche « Inscription ». Écris un pseudo, c'est ton nom dans Baro, puis un mot de passe secret. Si une petite case apparaît, coche-la. Puis touche le grand bouton en bas. Si tu as déjà un compte, écris ton pseudo et ton mot de passe, puis touche « Se connecter »."),
  home: () => _t("Voici Baro. En bas, il y a quatre onglets. Discussions : tes messages. Appels : tes appels. Statuts : les photos et vidéos de tes amis. Amis : pour chercher et ajouter des amis. Le bouton rond avec le signe plus sert à commencer une discussion. Le bouton avec trois points, en haut, ouvre le menu et les paramètres."),
  settings: () => _t("Ici, tu règles Baro. Langue : choisir la langue de Baro. Taille du texte : écrire plus gros. Notifications : être prévenu des nouveaux messages. Se déconnecter : quitter ton compte sur ce téléphone."),
};
const HELP_SCREENS = [['auth', '🔑 Écran de connexion'], ['home', '🏠 Écran principal'], ['settings', '⚙️ Paramètres']];
// Texte d'aide dans une autre langue que celle de Baro (pour l'enregistrer) : on lit son dictionnaire
function helpTextIn(which, dict) {
  if (!dict) return HELP[which]();
  const saved = I18N;
  try { I18N = dict; return HELP[which](); } finally { I18N = saved; }
}
function speakable(s, lang) {
  s = s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '').replace(/[«»“”]/g, '');
  if (lang !== 'bm' && lang !== 'wo') return s;
  const map = lang === 'bm'
    ? { e: 'é', E: 'É', ɛ: 'è', Ɛ: 'È', ɔ: 'o', Ɔ: 'O', ɲ: 'gn', Ɲ: 'Gn', ŋ: 'ng', u: 'ou', U: 'Ou', c: 'tch', C: 'Tch', j: 'dj', J: 'Dj' }
    : { e: 'è', E: 'È', ë: 'eu', à: 'a', ó: 'o', ñ: 'gn', Ñ: 'Gn', ŋ: 'ng', u: 'ou', U: 'Ou', c: 'tch', C: 'Tch', j: 'dj', J: 'Dj', x: 'r', X: 'R', q: 'k', Q: 'K' };
  return [...s.replace(/([aeiouɛɔëéó])\1/gi, '$1')].map((ch) => map[ch] ?? ch).join('') // (voyelle longue « aa » : lue « a »)
    .replace(/g(?=[eéèi])/g, 'gu')
    .replace(/([aeiouéèy])s(?=[aeiouéèy])/gi, '$1ss');
}
let helpSpeaking = null;
// 🎤 Vraies voix enregistrées par la modération (« langue:écran » → fichier son) : prioritaires sur la synthèse
let helpVoices = {};
const loadHelpVoices = () => fetch('/api/help-voices').then((r) => (r.ok ? r.json() : {})).then((v) => { helpVoices = v && typeof v === 'object' ? v : {}; }).catch(() => {});
loadHelpVoices();
let helpAudio = null;
function stopHelpAudio() {
  if (helpAudio) { helpAudio.pause(); helpAudio = null; }
}
function speakHelp(which) {
  const recorded = helpVoices[BARO_LANG + ':' + which];
  const wasPlaying = helpSpeaking === which && (helpAudio || (canSpeak() && (speechSynthesis.speaking || speechSynthesis.pending)));
  stopHelpAudio();
  if (canSpeak()) speechSynthesis.cancel();
  helpSpeaking = null;
  if (wasPlaying) return; // 2e appui : stop
  if (recorded) {
    stopSpeaking();
    helpAudio = new Audio(recorded);
    helpAudio.onended = helpAudio.onerror = () => { helpAudio = null; if (helpSpeaking === which) helpSpeaking = null; };
    helpSpeaking = which;
    helpAudio.play().catch(() => { helpAudio = null; helpSpeaking = null; toast(_t("Impossible de lire l'enregistrement")); });
    return;
  }
  if (!canSpeak()) return toast(_t('La lecture à voix haute ne marche pas sur cet appareil'));
  stopSpeaking();
  const voices = speechSynthesis.getVoices();
  const want = SPEECH_LANG.slice(0, 2).toLowerCase();
  // (texte d'aide public : une voix « en ligne » est permise ici)
  const voice = voices.find((v) => v.lang?.toLowerCase().startsWith(want) && v.localService) || voices.find((v) => v.lang?.toLowerCase().startsWith(want));
  if (voices.length && !voice) toast(_t("Pas de voix dans cette langue sur ce téléphone : installe-la dans les réglages du téléphone (Synthèse vocale)"));
  const u = new SpeechSynthesisUtterance(speakable(HELP[which](), BARO_LANG));
  u.lang = SPEECH_LANG;
  u.rate = 0.9;
  if (voice) u.voice = voice;
  u.onend = u.onerror = () => { if (helpSpeaking === which) helpSpeaking = null; };
  helpSpeaking = which;
  speechSynthesis.speak(u);
}
// 🎤 Enregistrer les voix de l'aide (modération) : pour chaque langue et chaque écran, on lit le texte au micro
const helpDicts = {};
async function helpDict(lang) {
  if (lang === 'fr') return {};
  if (lang === BARO_LANG) return I18N;
  if (!helpDicts[lang]) {
    const js = await (await fetch(`/i18n/${lang}.js`)).text();
    helpDicts[lang] = JSON.parse(js.slice(js.indexOf('{'), js.lastIndexOf('}') + 1));
  }
  return helpDicts[lang];
}
let hv = { lang: BARO_LANG === 'fr' ? 'bm' : BARO_LANG, rec: null, busy: null };
function stopHelpVoiceRec(keep) {
  const r = hv.rec;
  if (!r) return Promise.resolve(null);
  hv.rec = null;
  clearInterval(r.timer);
  return new Promise((resolve) => {
    r.recorder.onstop = () => {
      r.stream.getTracks().forEach((t) => t.stop());
      resolve(keep ? { blob: new Blob(r.chunks, { type: r.recorder.mimeType || 'audio/webm' }), d: (Date.now() - r.start) / 1000, screen: r.screen, lang: r.lang } : null);
    };
    try { r.recorder.stop(); } catch { r.recorder.onstop(); }
  });
}
async function startHelpVoiceRec(screen) {
  if (hv.rec || hv.busy) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast(_t("Ton navigateur ne permet pas d'enregistrer"));
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    return toast(e.name === 'NotAllowedError' ? _t('Autorise le micro pour Baro afin de pouvoir enregistrer') : _t('Micro introuvable ou déjà utilisé'));
  }
  if (modalRender !== renderHelpVoices) return stream.getTracks().forEach((t) => t.stop());
  stopHelpAudio();
  const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 48000 });
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  hv.rec = { recorder, stream, chunks, start: Date.now(), screen, lang: hv.lang };
  recorder.start(1000);
  hv.rec.timer = setInterval(() => {
    if (modalRender !== renderHelpVoices) return stopHelpVoiceRec(false); // fenêtre fermée : on coupe le micro
    const el = $('#hvTime');
    const s = hv.rec ? (Date.now() - hv.rec.start) / 1000 : 0;
    if (el) el.textContent = fmtDuration(s);
    if (s >= 180) finishHelpVoiceRec(); // 3 minutes au plus
  }, 250);
  renderHelpVoices();
}
async function finishHelpVoiceRec() {
  const a = await stopHelpVoiceRec(true);
  if (!a) return;
  if (a.d < 1 || !a.blob.size) { renderHelpVoices(); return toast(_t('Trop court : touche 🎤, parle, puis touche ⏹ Terminer')); }
  const mime = audioMime(a.blob);
  if (!mime) { renderHelpVoices(); return toast(_t("Format d'enregistrement non pris en charge par ce navigateur")); }
  hv.busy = a.screen;
  renderHelpVoices();
  try {
    const data = await blobToDataUrl(a.blob);
    const { url } = await emit('help:voice:set', { lang: a.lang, screen: a.screen, audio: 'data:' + mime + data.slice(data.indexOf(';base64,')) }, 60000);
    helpVoices[a.lang + ':' + a.screen] = url;
    toast(_t('✅ Voix enregistrée : tout le monde l\'entend maintenant en touchant 🔊'));
  } catch (e) {
    toast(e.message);
  }
  hv.busy = null;
  if (modalRender === renderHelpVoices) renderHelpVoices();
}
function openHelpVoices() {
  modalRender = renderHelpVoices;
  loadHelpVoices().then(() => modalRender === renderHelpVoices && renderHelpVoices());
  renderHelpVoices();
}
async function renderHelpVoices() {
  const lang = hv.lang;
  let dict;
  try { dict = await helpDict(lang); } catch { dict = {}; }
  if (modalRender !== renderHelpVoices || lang !== hv.lang) return;
  const langs = h('div', { class: 'hv-langs', role: 'radiogroup', 'aria-label': _t('Langue') },
    ...BARO_LANGS.map(([code, name]) => h('button', {
      type: 'button', id: 'hvLang-' + code, class: 'small-btn' + (code === lang ? '' : ' ghost'), role: 'radio', 'aria-checked': String(code === lang), lang: code,
      disabled: !!hv.rec || !!hv.busy,
      onclick: () => { hv.lang = code; renderHelpVoices(); },
    }, name + (HELP_SCREENS.every(([s]) => helpVoices[code + ':' + s]) ? ' ✅' : ''))));
  const cards = HELP_SCREENS.map(([screen, label]) => {
    const key = lang + ':' + screen;
    const url = helpVoices[key];
    const recording = hv.rec?.screen === screen;
    return h('div', { class: 'hv-card', id: 'hv-' + screen },
      h('div', { class: 'hv-head' }, h('b', {}, _t(label)), h('span', { class: 'muted' }, url ? _t('✅ Enregistrée') : _t('Pas encore : voix de synthèse'))),
      h('p', { class: 'hv-text', lang, dir: lang === 'ar' ? 'rtl' : 'ltr' }, helpTextIn(screen, dict)),
      h('div', { class: 'btns' },
        recording
          ? [h('button', { type: 'button', class: 'small-btn danger', id: 'hvStop', onclick: finishHelpVoiceRec }, _t('⏹ Terminer')), h('span', { id: 'hvTime', class: 'muted' }, '0:00')]
          : hv.busy === screen ? h('span', { class: 'muted' }, _t('Envoi…'))
            : h('button', { type: 'button', class: 'small-btn', id: 'hvRec-' + screen, disabled: !!hv.rec || !!hv.busy, onclick: () => startHelpVoiceRec(screen) }, url ? _t('🎤 Recommencer') : _t('🎤 Enregistrer')),
        url && !recording ? h('button', { type: 'button', class: 'small-btn ghost', onclick: () => { stopHelpAudio(); helpAudio = new Audio(url); helpAudio.play().catch(() => toast(_t("Impossible de lire l'enregistrement"))); } }, _t('▶️ Écouter')) : null,
        url && !recording ? h('button', {
          type: 'button', class: 'small-btn ghost', id: 'hvDel-' + screen, disabled: !!hv.busy,
          onclick: async () => {
            if (!confirm(_t('Supprimer cet enregistrement ? La voix de synthèse sera utilisée à la place.'))) return;
            try { await emit('help:voice:delete', { lang, screen }); delete helpVoices[key]; } catch (e) { toast(e.message); }
            if (modalRender === renderHelpVoices) renderHelpVoices();
          },
        }, '🗑️') : null));
  });
  showModal(_t("🎤 Voix de l'aide"), [
    h('p', { class: 'muted', style: 'font-size:13px' }, _t("Choisis une langue, touche 🎤 et lis le texte à voix haute, calmement. Quand une voix est enregistrée, le bouton 🔊 la fait entendre à tout le monde à la place de la voix de synthèse.")),
    langs, ...cards,
  ]);
}
const helpBtn = (which, id) => h('button', { type: 'button', id, class: 'help-btn', 'aria-label': _t("🔊 Écouter l'aide"), onclick: () => speakHelp(which) }, _t("🔊 Écouter l'aide"));

// 🌍 Langue de Baro (sur cet appareil). Le nom de chaque langue est écrit dans cette langue.
function openLanguage() {
  modalRender = null;
  showModal(_t('🌍 Langue'), [
    h('div', { class: 'ts-options', role: 'radiogroup', 'aria-label': _t('Langue') },
      ...BARO_LANGS.map(([code, name]) => h('button', {
        type: 'button', class: 'ts-opt' + (code === BARO_LANG ? ' on' : ''), id: 'lang-' + code, role: 'radio', 'aria-checked': String(code === BARO_LANG),
        lang: code, dir: code === 'ar' ? 'rtl' : 'ltr',
        onclick: () => { if (code === BARO_LANG) return closeModal(); setLang(code); location.reload(); },
      }, h('span', {}, name), code === BARO_LANG ? h('span', { style: 'margin-inline-start:auto' }, '✓') : null))),
    h('p', { class: 'muted', style: 'font-size:13px;margin-top:10px' }, _t('Tes messages ne sont pas traduits : seulement les boutons et les textes de Baro. Réglage de ce téléphone seulement.')),
  ]);
}
// Écran de connexion : choix de la langue en bas
$('.auth-card')?.append(h('p', { class: 'auth-langs' }, '🌍 ',
  ...BARO_LANGS.flatMap(([code, name], i) => [i ? ' · ' : null,
    code === BARO_LANG ? h('b', { lang: code }, name)
      : h('a', { href: '#', id: 'authLang-' + code, lang: code, onclick: (e) => { e.preventDefault(); setLang(code); location.reload(); } }, name)])));
// 🎙️ Aide à écouter : sous « Discute, partage… » sur l'écran de connexion, et 🔊 en haut de l'écran principal
$('.auth-card .muted')?.after(helpBtn('auth', 'helpAuth'));
$('#menuBtn').before(h('button', { type: 'button', id: 'helpHomeBtn', class: 'icon-btn', title: _t("🔊 Écouter l'aide"), 'aria-label': _t("🔊 Écouter l'aide"), onclick: () => speakHelp('home') }, '🔊'));

function openTextSize() {
  modalRender = () => {
    const cur = getTextSize();
    showModal(_t('🔤 Taille du texte'), [
      h('div', { class: 'ts-options', role: 'radiogroup', 'aria-label': _t('Taille du texte') },
        ...TEXT_SIZES.map(([value, label, px]) => h('button', {
          type: 'button', class: 'ts-opt' + (value === cur ? ' on' : ''), id: 'ts-' + value, role: 'radio', 'aria-checked': String(value === cur),
          onclick: () => { setTextSize(value); modalRender(); },
        }, h('span', { class: 'ts-aa', style: `font-size:${px + 4}px` }, 'Aa'), h('span', {}, label), value === cur ? h('span', { style: 'margin-left:auto' }, '✓') : null))),
      // Aperçu, à la taille choisie
      h('div', { class: 'ts-preview' },
        h('div', { class: 'bubble' }, _t('Salut ! Tu viens samedi ? 😊'), h('div', { class: 'meta' }, '10:42')),
        h('div', { class: 'bubble mine' }, _t('Oui, avec plaisir !'), h('div', { class: 'meta' }, '10:43 ✓✓'))),
      h('p', { class: 'muted', style: 'font-size:13px;margin-top:10px' }, _t('Messages, liste des discussions et zone d\'écriture. Réglage de ce téléphone seulement.')
        + _t(' 🔍 Astuce : dans une discussion, écarte deux doigts pour grossir le texte, pince-les pour le réduire.')),
      canSpeak() ? h('label', { class: 'notif-opt' },
        h('input', { type: 'checkbox', id: 'readAloudToggle', checked: readAloudBtn(), onchange: (e) => setReadAloudBtn(e.target.checked) }),
        h('span', {}, _t('🔊 Bouton « Lire à voix haute » sur chaque message'))) : null,
    ]);
  };
  modalRender();
}

// 🎨 Couleur de Baro (boutons, onglets, bulles envoyées…), sur cet appareil seulement
const ACCENTS = [['violet', _t('Violet'), '#4a5fd8'], ['green', _t('Vert'), '#1e9e6a'], ['blue', _t('Bleu'), '#1a73e8'], ['orange', _t('Orange'), '#d9650a'], ['pink', _t('Rose'), '#d63384']];
function getAccent() {
  try { return localStorage.getItem('accent') || 'violet'; } catch { return 'violet'; }
}
function setAccent(accent) {
  try { accent === 'violet' ? localStorage.removeItem('accent') : localStorage.setItem('accent', accent); } catch { /* stockage indisponible */ }
  window.applyTheme?.();
}
function openTheme() {
  modalRender = () => {
    const current = getTheme(), accent = getAccent();
    showModal(_t('🎨 Thème et couleur'), [
      ...THEMES.map(([value, label, hint]) => h('label', { class: 'row theme-option' },
        h('input', { type: 'radio', name: 'theme', checked: value === current, onchange: () => { setTheme(value); modalRender(); } }),
        h('div', { class: 'body' }, h('div', { class: 'name' }, label), hint ? h('div', { class: 'preview' }, hint) : null))),
      h('h4', { class: 'accent-title' }, _t('Couleur de Baro')),
      h('div', { class: 'accent-list', role: 'radiogroup', 'aria-label': _t('Couleur de Baro') },
        ...ACCENTS.map(([value, label, color]) => h('button', {
          type: 'button', class: 'accent-opt' + (value === accent ? ' on' : ''), id: 'accent-' + value, role: 'radio', 'aria-checked': String(value === accent),
          onclick: () => { setAccent(value); modalRender(); },
        }, h('span', { class: 'accent-dot', style: `background:${color}` }, value === accent ? '✓' : ''), label))),
    ]);
  };
  modalRender();
}
$('#themeBtn').onclick = openTheme;
$('#starredBtn').onclick = openStarred;

// ---------- Verrouillage de l'appli 🔐 ----------
// Code de 4 à 6 chiffres propre à cet appareil, jamais envoyé au serveur : on ne garde qu'une
// empreinte PBKDF2. Protège contre quelqu'un qui prend le téléphone déverrouillé ; ce n'est pas
// un chiffrement des données (les messages restent chiffrés de bout en bout, comme avant).
const LOCK_KEY = 'baro-lock';
const LOCK_DELAYS = [[0, _t('Immédiatement')], [60000, _t('Après 1 minute')], [300000, _t('Après 5 minutes')], [1800000, _t('Après 30 minutes')]];
const LOCK_FREE_TRIES = 5; // ensuite : attente de 30 s, doublée à chaque erreur (1 h au plus)
const LOCK_ITER = 150000;
let locked = false;
let lockEntry = '';
let lockNote = '';
let lockBusy = false;
let lockTick = null;
let lockHiddenAt = null;
let lockPicker = false; // sélecteur de fichier ouvert : la page passe en arrière-plan sans verrouiller
let bioActive = false; // fenêtre d'empreinte ouverte (idem)
let bioEndedAt = 0;

function lockCfg() {
  try { return JSON.parse(localStorage.getItem(LOCK_KEY)) || null; } catch { return null; }
}
function lockSave(cfg) {
  try { cfg ? localStorage.setItem(LOCK_KEY, JSON.stringify(cfg)) : localStorage.removeItem(LOCK_KEY); } catch { /* stockage indisponible */ }
  if (typeof saveNotifPrefs === 'function') saveNotifPrefs(); // 🔐 verrouillé : le texte des notifications est caché
}
const lockB64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const lockBytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const validPin = (p) => /^\d{4,6}$/.test(p);
async function lockHash(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return lockB64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: LOCK_ITER }, key, 256));
}
async function lockCheck(pin) {
  const cfg = lockCfg();
  return !!cfg && (await lockHash(pin, lockBytes(cfg.salt))) === cfg.hash;
}
async function lockSetPin(pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const old = lockCfg() || { delay: 0 };
  lockSave({ ...old, salt: lockB64(salt), hash: await lockHash(pin, salt), len: pin.length, fails: 0, until: 0 });
}
const lockWait = (cfg) => Math.max(0, (cfg?.until || 0) - Date.now());
function lockFailed() {
  const c = lockCfg();
  if (!c) return;
  c.fails = (c.fails || 0) + 1;
  if (c.fails >= LOCK_FREE_TRIES) c.until = Date.now() + Math.min(3600000, 30000 * 2 ** (c.fails - LOCK_FREE_TRIES));
  lockSave(c);
}
function lockPassed() {
  const c = lockCfg();
  if (c && (c.fails || c.until)) lockSave({ ...c, fails: 0, until: 0 });
}
function waitLabel(ms) {
  const s = Math.ceil(ms / 1000);
  return s < 60 ? `${s} s` : _tr`${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}

// Empreinte / visage (WebAuthn, authentificateur de l'appareil)
async function bioAvailable() {
  try { return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
}
async function bioRun(fn) {
  bioActive = true;
  try { return await fn(); } finally { bioActive = false; bioEndedAt = Date.now(); }
}
function bioRegister() {
  return bioRun(async () => {
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: 'Baro' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: state.me?.username || 'baro', displayName: 'Baro' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      attestation: 'none',
      timeout: 60000,
    } });
    return lockB64(cred.rawId);
  });
}
function bioCheck(id) {
  return bioRun(async () => {
    const a = await navigator.credentials.get({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: [{ type: 'public-key', id: lockBytes(id), transports: ['internal'] }],
      userVerification: 'required',
      timeout: 60000,
    } });
    return !!(new Uint8Array(a.response.authenticatorData)[32] & 0x04); // l'appareil a bien vérifié la personne
  });
}

// Écran de verrouillage
$('#lockPad').append(...['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k) => (k
  ? h('button', { type: 'button', class: 'lock-key' + (k === '⌫' ? ' erase' : ''), 'aria-label': k === '⌫' ? _t('Effacer') : k, onclick: () => lockPress(k) }, k)
  : h('span'))));
$('#lockBio').onclick = () => lockBio(true);
$('#lockForgot').onclick = async () => {
  if (!confirm(_t("Code oublié ? Tu vas être déconnecté de cet appareil et le verrouillage sera retiré. Reconnecte-toi ensuite avec ton mot de passe : tes discussions seront toujours là."))) return;
  lockSave(null);
  unlock();
  await logout();
};

function lockNow() {
  if (locked || !state.token || !lockCfg()) return;
  locked = true;
  lockEntry = '';
  lockNote = '';
  if (story.userId) closeStory(); // coupe aussi le son d'un statut vidéo
  document.body.classList.add('locked');
  for (const id of ['#app', '#auth', '#modal', '#statusViewer', '#statusComposer']) $(id).inert = true;
  document.activeElement?.blur?.();
  $('#lockScreen').classList.remove('hidden');
  renderLock();
}
// Action qui attend que Baro soit déverrouillé (ex. « 📞 Rappeler » : on n'appelle pas derrière l'écran de verrouillage)
function afterUnlock(fn, until = Date.now() + 120000) {
  if (!locked) return fn();
  if (Date.now() < until) setTimeout(() => afterUnlock(fn, until), 400);
}
function unlock() {
  locked = false;
  lockEntry = '';
  lockNote = '';
  clearTimeout(lockTick);
  document.body.classList.remove('locked');
  for (const id of ['#app', '#auth', '#modal', '#statusViewer', '#statusComposer']) $(id).inert = false;
  $('#lockScreen').classList.add('hidden');
}
function renderLock() {
  clearTimeout(lockTick);
  if (!locked) return;
  const cfg = lockCfg();
  if (!cfg) return unlock();
  const wait = lockWait(cfg);
  $('#lockDots').replaceChildren(...Array.from({ length: cfg.len || 4 }, (_, i) => h('span', { class: 'lock-dot' + (i < lockEntry.length ? ' on' : '') })));
  $('#lockMsg').textContent = wait ? _tr`Trop d'essais. Réessaie dans ${waitLabel(wait)}` : lockNote || _t('Entre ton code');
  $('#lockMsg').classList.toggle('bad', !!(wait || lockNote));
  for (const b of $('#lockPad').querySelectorAll('button')) b.disabled = !!wait;
  $('#lockBio').classList.toggle('hidden', !cfg.bio);
  if (wait) lockTick = setTimeout(renderLock, 1000);
}
async function lockPress(k) {
  const cfg = lockCfg();
  if (!locked || !cfg || lockBusy || lockWait(cfg)) return;
  if (k === '⌫') lockEntry = lockEntry.slice(0, -1);
  else if (lockEntry.length < (cfg.len || 6)) lockEntry += k;
  lockNote = '';
  renderLock();
  if (lockEntry.length !== cfg.len) return;
  lockBusy = true;
  const ok = await lockCheck(lockEntry).catch(() => false);
  lockBusy = false;
  if (ok) {
    lockPassed();
    return unlock();
  }
  lockFailed();
  lockEntry = '';
  lockNote = _t('Code incorrect');
  $('#lockDots').classList.remove('shake');
  void $('#lockDots').offsetWidth; // relance l'animation
  $('#lockDots').classList.add('shake');
  renderLock();
}
async function lockBio(fromClick) {
  const cfg = lockCfg();
  if (!locked || !cfg?.bio || lockBusy || bioActive) return;
  if (!fromClick && Date.now() - bioEndedAt < 2000) return; // on revient juste de la fenêtre d'empreinte
  lockBusy = true;
  try {
    if (await bioCheck(cfg.bio)) {
      lockPassed();
      unlock();
    } else throw new Error();
  } catch {
    lockNote = fromClick ? _t('Empreinte non reconnue : entre ton code') : '';
    renderLock();
  } finally {
    lockBusy = false;
  }
}
document.addEventListener('keydown', (e) => {
  if (!locked) return;
  e.stopImmediatePropagation();
  if (/^[0-9]$/.test(e.key)) lockPress(e.key);
  else if (e.key === 'Backspace') lockPress('⌫');
  else return;
  e.preventDefault();
}, true);

// Quand verrouiller : au démarrage, puis après un passage en arrière-plan plus long que le délai choisi
const isFileInput = (t) => t instanceof HTMLInputElement && t.type === 'file';
document.addEventListener('click', (e) => { if (isFileInput(e.target)) lockPicker = true; }, true);
for (const ev of ['change', 'cancel']) document.addEventListener(ev, (e) => { if (isFileInput(e.target)) lockPicker = false; }, true);
document.addEventListener('visibilitychange', () => {
  const cfg = lockCfg();
  if (!cfg || !state.token) return;
  if (document.visibilityState === 'hidden') {
    if (lockPicker || bioActive) return;
    lockHiddenAt = Date.now();
    if (!cfg.delay) lockNow(); // tout de suite : l'aperçu des applis récentes ne montre rien
    return;
  }
  if (bioActive) return;
  lockPicker = false;
  if (lockHiddenAt != null && Date.now() - lockHiddenAt >= (cfg.delay || 0)) lockNow();
  lockHiddenAt = null;
  if (locked) lockBio(false);
});

// Réglages
let lockSetup = null; // { step: 'new'|'confirm'|'old', first, then }
function openLock() {
  lockSetup = null;
  modalRender = renderLockSettings;
  renderLockSettings();
}
function pinForm(label, onPin, button = _t('Continuer')) {
  const input = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: '6', class: 'lock-input', placeholder: '••••', 'aria-label': label });
  const err = h('p', { class: 'note error' });
  const go = async () => {
    const pin = input.value.trim();
    if (!validPin(pin)) return (err.textContent = _t('Le code doit avoir 4 à 6 chiffres'));
    err.textContent = '';
    const msg = await onPin(pin);
    if (msg) {
      err.textContent = msg;
      input.value = '';
      input.focus();
    }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  setTimeout(() => input.focus(), 50);
  return [h('label', { class: 'lock-label' }, label), input, err, h('button', { type: 'button', class: 'primary', onclick: go }, button)];
}
async function checkCurrentPin(pin) {
  const cfg = lockCfg();
  if (lockWait(cfg)) return _tr`Trop d'essais. Réessaie dans ${waitLabel(lockWait(cfg))}`;
  if (await lockCheck(pin)) {
    lockPassed();
    return null;
  }
  lockFailed();
  return lockWait(lockCfg()) ? _tr`Code incorrect. Réessaie dans ${waitLabel(lockWait(lockCfg()))}` : _t('Code incorrect');
}
async function renderLockSettings() {
  const cfg = lockCfg();
  const s = lockSetup;
  if (s?.step === 'new' || s?.step === 'confirm') {
    return showModal(_t('Verrouillage'), [
      h('p', { class: 'note' }, s.step === 'new' ? _t('Choisis un code de 4 à 6 chiffres. Il ne quitte jamais cet appareil.') : _t('Tape le même code une deuxième fois.')),
      ...pinForm(s.step === 'new' ? _t('Nouveau code') : _t('Confirme le code'), async (pin) => {
        if (s.step === 'new') {
          lockSetup = { step: 'confirm', first: pin };
          return renderLockSettings();
        }
        if (pin !== s.first) {
          lockSetup = { step: 'new' };
          renderLockSettings();
          return toast(_t('Les deux codes sont différents, recommence'));
        }
        const enabling = !lockCfg();
        await lockSetPin(pin);
        lockSetup = null;
        renderLockSettings();
        toast(enabling ? _t('🔐 Verrouillage activé') : _t('Code changé'));
      }, s.step === 'new' ? _t('Continuer') : _t('Valider')),
      h('button', { type: 'button', class: 'small-btn ghost', onclick: () => { lockSetup = null; renderLockSettings(); } }, _t('Annuler')),
    ]);
  }
  if (s?.step === 'old') {
    return showModal(_t('Verrouillage'), [
      h('p', { class: 'note' }, s.why),
      ...pinForm(_t('Code actuel'), async (pin) => {
        const msg = await checkCurrentPin(pin);
        if (msg) return msg;
        s.then();
      }),
      h('button', { type: 'button', class: 'small-btn ghost', onclick: () => { lockSetup = null; renderLockSettings(); } }, _t('Annuler')),
    ]);
  }
  if (!cfg) {
    return showModal(_t('Verrouillage'), [
      h('p', { class: 'note' }, _t("Demande un code à chaque ouverture de Baro sur cet appareil, pour que personne ne lise tes discussions si on prend ton téléphone ou ton ordinateur déverrouillé.")),
      h('p', { class: 'note' }, _t('Le code reste sur cet appareil : il n\'est jamais envoyé au serveur.')),
      h('button', { type: 'button', class: 'primary', onclick: () => { lockSetup = { step: 'new' }; renderLockSettings(); } }, _t('🔐 Activer le verrouillage')),
    ]);
  }
  const canBio = await bioAvailable();
  if (modalRender !== renderLockSettings || lockSetup) return; // fenêtre fermée ou changée entre-temps
  showModal(_t('Verrouillage'), [
    h('p', { class: 'note' }, _t('🔐 Activé sur cet appareil. Verrouiller :')),
    ...LOCK_DELAYS.map(([ms, label]) => h('label', { class: 'row theme-option' },
      h('input', { type: 'radio', name: 'lockDelay', checked: (cfg.delay || 0) === ms, onchange: () => { lockSave({ ...lockCfg(), delay: ms }); toast(_t('Délai enregistré')); } }),
      h('div', { class: 'body' }, h('div', { class: 'name' }, label)))),
    canBio || cfg.bio
      ? h('label', { class: 'row theme-option' },
        h('input', { type: 'checkbox', checked: !!cfg.bio, onchange: async (e) => {
          const box = e.target;
          if (!box.checked) {
            lockSave({ ...lockCfg(), bio: null });
            return toast(_t('Empreinte désactivée'));
          }
          try {
            const id = await bioRegister();
            lockSave({ ...lockCfg(), bio: id });
            toast(_t('👆 Empreinte activée'));
          } catch {
            box.checked = false;
            toast(_t("Empreinte impossible à activer sur cet appareil"));
          }
        } }),
        h('div', { class: 'body' }, h('div', { class: 'name' }, _t('👆 Déverrouiller avec l\'empreinte ou le visage')), h('div', { class: 'preview' }, _t('Le code reste possible'))))
      : null,
    h('button', { type: 'button', class: 'small-btn ghost', onclick: () => { lockSetup = { step: 'old', why: _t('Pour changer le code, tape d\'abord le code actuel.'), then: () => { lockSetup = { step: 'new' }; renderLockSettings(); } }; renderLockSettings(); } }, _t('Changer le code')),
    h('button', { type: 'button', class: 'small-btn danger', onclick: () => { lockSetup = { step: 'old', why: _t('Pour désactiver le verrouillage, tape ton code.'), then: () => { lockSave(null); lockSetup = null; renderLockSettings(); toast(_t('Verrouillage désactivé')); } }; renderLockSettings(); } }, _t('Désactiver le verrouillage')),
    h('p', { class: 'note' }, _t('Code oublié ? Sur l\'écran de verrouillage, « Code oublié ? » te déconnecte de cet appareil ; tu te reconnectes avec ton mot de passe.')),
  ]);
}
$('#lockBtn').onclick = openLock;
// ---- ⚙️ Paramètres : téléphone, appels, photo, déconnexion, suppression du compte ----
function openSettings() {
  modalRender = null;
  const item = (id, label, action, cls = '') => h('button', {
    type: 'button', id, class: cls,
    onclick: () => { closeModal(); action(); },
  }, label);
  showModal(_t('⚙️ Paramètres'), [helpBtn('settings', 'helpSettings'), h('div', { class: 'settings-list' },
    item('langBtn', _t('🌍 Langue : ') + BARO_LANG_INFO[1], openLanguage),
    item('phoneBtn', _t('📱 Ouvrir sur mon téléphone'), openPhone),
    item('testCallsBtn', _t('📶 Tester les appels'), () => testCalls()),
    item('dataSaverBtn', dataSaver() ? _t('📊 Économie de données : activée') : _t('📊 Économie de données'), openDataSaver),
    item('textSizeBtn', _t('🔤 Taille du texte : ') + TEXT_SIZES.find(([v]) => v === getTextSize())[1].toLowerCase(), openTextSize),
    item('wallpaperBtn', _t("🖼️ Fond d'écran des discussions"), () => openWallpaper(null)),
    item('notifBtn', _t('🔔 Notifications'), openNotifSettings),
    item('soundBtn', _t('🎵 Sonneries et sons'), openSoundSettings),
    item('busyBtn', activeBusy(state.me) ? _t('🗓️ Disponibilité : ') + busyLabel(activeBusy(state.me)) : _t('🗓️ Disponibilité (Occupé, En réunion)'), openBusySettings),
    item('changeAvatar', _t('📷 Changer la photo de profil'), changeMyAvatar),
    item('logoutBtn', _t('🚪 Se déconnecter'), logout),
    item('deleteAccount', _t('🗑️ Supprimer mon compte'), deleteMyAccount, 'danger'))]);
}
$('#settingsBtn').onclick = openSettings;
async function openPhone() {
  modalRender = null;
  let info;
  try {
    const r = await fetch('/api/phone');
    if (!r.ok) throw new Error();
    info = await r.json();
  } catch {
    return toast(_t('Impossible de joindre le serveur'));
  }
  if (!info.available) return showModal(_t('Ouvrir sur mon téléphone'), [h('p', { class: 'note' }, _tr`Indisponible : ${info.reason}.`)]);
  if (info.online) return showModal(_t('Ouvrir sur mon téléphone'), [
    h('p', { class: 'note' }, _t("Scanne ce code avec l'appareil photo du téléphone (4G ou n'importe quel Wi-Fi) :")),
    h('img', { src: info.qr, alt: _t('QR code'), style: 'display:block;margin:12px auto;width:220px;height:220px;image-rendering:pixelated' }),
    h('p', { class: 'note' }, _t('Ou tape cette adresse : '), h('b', {}, info.appUrl)),
    h('p', { class: 'note' }, _t("Pour l'installer comme une appli : menu du navigateur → « Ajouter à l'écran d'accueil ». Sur iPhone, c'est nécessaire pour recevoir les notifications.")),
  ]);
  showModal(_t('Ouvrir sur mon téléphone'), [
    h('p', { class: 'note' }, _t("Connecte ton téléphone au même Wi-Fi que cet ordinateur, puis scanne ce code avec l'appareil photo :")),
    h('img', { src: info.qr, alt: _t('QR code'), style: 'display:block;margin:12px auto;width:220px;height:220px;image-rendering:pixelated' }),
    h('p', { class: 'note' }, _t('Ou tape cette adresse dans le navigateur du téléphone : '), h('b', {}, info.helpUrl)),
    h('p', { class: 'note' }, _t("La page t'aide à installer le certificat de sécurité (une seule fois), puis ouvre Baro en HTTPS : ") + info.appUrl),
  ]);
}
async function changeMyAvatar() {
  const img = await pickImage();
  if (!img) return;
  try {
    const r = await emit('profile:avatar', { image: img });
    state.me = { ...state.me, ...r.me }; // (garde « modérateur », que le serveur ne renvoie pas ici)
    renderMe();
    toast(_t('Photo de profil mise à jour'));
  } catch (e) {
    toast(e.message);
  }
}
// ---- Ma petite phrase sous mon nom (« Disponible », « Au travail »…) ----
const ABOUT_MAX = 100;
const ABOUT_IDEAS = [_t('Disponible'), _t('Occupé(e)'), _t('Au travail 💼'), _t("À l'école 📚"), _t('En vacances 🌴'), _t('Au sport 🏃'), _t('Ne pas déranger 🔕'), _t('Batterie faible 🔋'), _t('Seulement les urgences ☎️')];
function openAboutEditor() {
  modalRender = null;
  const input = h('input', { id: 'aboutInput', maxlength: String(ABOUT_MAX), placeholder: _t('Ex. : Disponible, Au travail…'), autocomplete: 'off', value: state.me.about || '' });
  const count = h('small', { class: 'about-count' });
  const paint = () => { count.textContent = `${[...input.value].length} / ${ABOUT_MAX}`; };
  input.addEventListener('input', paint);
  paint();
  const save = async (value) => {
    try {
      const { about } = await emit('profile:about', { about: value });
      state.me = { ...state.me, about: about || undefined };
      renderMe();
      closeModal();
      toast(about ? _t('Petite phrase enregistrée') : _t('Petite phrase effacée'));
    } catch (e) {
      toast(e.message);
    }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(input.value); } });
  showModal(_t('Ma petite phrase'), [
    h('p', { class: 'muted' }, _t('Elle s\'affiche sous ton nom chez tes amis : dans ta fiche, sous ta photo en grand et dans leur liste d\'amis.')),
    input, count,
    h('div', { class: 'about-ideas' }, ...ABOUT_IDEAS.map((t) => h('button', { type: 'button', class: 'chip', onclick: () => { input.value = t; paint(); input.focus(); } }, t))),
  ], [
    state.me.about ? h('button', { type: 'button', class: 'small-btn ghost', onclick: () => save('') }, _t('Effacer')) : null,
    h('button', { type: 'button', class: 'primary', id: 'aboutSave', onclick: () => save(input.value) }, _t('Enregistrer')),
  ]);
  setTimeout(() => input.focus(), 50);
}
$('#aboutBtn').onclick = openAboutEditor;

// ---- Réglage « Vu à… » : montrer ou cacher l'heure de ma dernière connexion ----
function openLastSeenSettings() {
  modalRender = null;
  const choice = (hide, title, sub) => h('label', { class: 'row theme-option' },
    h('input', { type: 'radio', name: 'lastSeen', value: hide ? 'hide' : 'show', checked: !!state.me.hideLastSeen === hide }),
    h('div', { class: 'body' }, h('div', { class: 'name' }, title), h('div', { class: 'preview' }, sub)));
  const save = h('button', { type: 'button', class: 'primary', id: 'lastSeenSave' }, _t('Enregistrer'));
  save.onclick = async () => {
    const hide = $('#modalCard input[name="lastSeen"]:checked')?.value === 'hide';
    try {
      const r = await emit('privacy:lastSeen', { hide });
      state.me = { ...state.me, hideLastSeen: r.hideLastSeen };
      closeModal();
      toast(r.hideLastSeen ? _t("Ton heure « vu à… » est cachée") : _t("Tes amis voient à nouveau « vu à… »"));
    } catch (e) {
      toast(e.message);
    }
  };
  showModal(_t('« Vu à… »'), [
    h('p', { class: 'muted' }, _t('Quand tu quittes Baro, tes amis voient sous ton nom l\'heure de ta dernière connexion (par ex. « vu à 14:32 »).')),
    choice(false, _t('Montrer à mes amis'), _t('Tu vois aussi l\'heure de tes amis')),
    choice(true, _t('Cacher'), _t('Personne ne voit ton heure… et tu ne vois plus celle des autres')),
    h('p', { class: 'muted note' }, _t('« En ligne » reste visible quand Baro est ouvert.')),
  ], [h('button', { type: 'button', class: 'small-btn ghost', onclick: closeModal }, _t('Annuler')), save]);
}
$('#lastSeenBtn').onclick = openLastSeenSettings;

async function logout() {
  const waiting = state.me ? loadOutbox().length : 0;
  if (waiting && !confirm(_tr`${waiting} message${waiting > 1 ? 's' : ''} pas encore parti${waiting > 1 ? 's' : ''} (🕓) ${waiting > 1 ? _t('seront perdus') : _t('sera perdu')}. Te déconnecter quand même ?`)) return;
  // Position en direct : arrêtée pour tout le monde avant de partir
  await Promise.all([...liveShares.keys()].map((id) => emit('location:stop', { id }).catch(() => {})));
  await dropPushSubscription(); // plus de notifications de ce compte sur ce navigateur
  await emit('logout').catch(() => {});
  logoutLocal();
}
async function deleteMyAccount() {
  if (!confirm(_t('Supprimer définitivement ton compte, tes messages, tes statuts et tes amis ? Cette action est irréversible.'))) return;
  try {
    await dropPushSubscription();
    const me = state.me.id;
    await emit('account:delete');
    await idbDel('device:' + me).catch(() => {}); // la clé privée de ce compte est effacée du navigateur
    logoutLocal();
    toast(_t('Ton compte a été supprimé'));
  } catch (e) {
    toast(e.message);
  }
}

// ---------- Fenêtre modale ----------
let modalRender = null; // fonction de rendu à rappeler quand les données changent
let gs = null; // 🔍 recherche globale ouverte : { q, index: Map(clé -> { c, msgs }), done, scanned, total, run, timer }
function showModal(title, body, foot) {
  $('#modalCard').classList.remove('gs-card'); // (taille spéciale de la recherche globale)
  // (sans pied de fenêtre, on ne passe rien : replaceChildren afficherait « null »)
  $('#modalCard').replaceChildren(
    h('div', { class: 'modal-head' }, h('h2', {}, title), h('button', { type: 'button', class: 'icon-btn', title: _t('Fermer'), onclick: closeModal }, '✕')),
    h('div', { class: 'modal-body' }, body),
    ...(foot ? [h('div', { class: 'modal-foot' }, foot)] : []));
  $('#modal').classList.remove('hidden');
}
function closeModal() {
  modalRender = null;
  infoFor = null;
  gs = null; // 🔍 recherche globale fermée : on arrête de charger l'historique
  $('#modalCard').classList.remove('gs-card');
  $('#modal').classList.add('hidden');
  $('#modalCard').replaceChildren();
}
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').classList.contains('hidden')) closeModal(); });

// Liste d'amis à cocher
function friendPicker(friends, checked = []) {
  const items = [...friends].sort(byName).map((f) => ({ f, box: h('input', { type: 'checkbox', checked: checked.includes(f.id) }) }));
  const nodes = items.map(({ f, box }) => h('label', { class: 'row' }, box, avatar(f, 36), h('div', { class: 'body' }, h('div', { class: 'name' }, f.username))));
  return { nodes, selected: () => items.filter((i) => i.box.checked).map((i) => i.f.id) };
}

// ---------- Groupes ----------
function openNewGroup() {
  if (!state.friends.length) return toast(_t("Ajoute d'abord des amis pour créer un groupe"));
  modalRender = null;
  const name = h('input', { placeholder: _t('Nom du groupe'), maxlength: 40 });
  const picker = friendPicker(state.friends);

  // Photo facultative : clic sur le rond pour la choisir
  let image = null;
  const photoSlot = h('div');
  const renderPhoto = () => photoSlot.replaceChildren(photoPicker(image, 88, async () => {
    const img = await pickImage();
    if (img) { image = img; renderPhoto(); }
  }));
  renderPhoto();

  const create = h('button', { type: 'button', class: 'primary' }, _t('Créer le groupe'));
  create.onclick = async () => {
    const memberIds = picker.selected();
    if (!name.value.trim()) return toast(_t('Donne un nom au groupe'));
    if (!memberIds.length) return toast(_t('Choisis au moins un ami'));
    create.disabled = true;
    try {
      const r = await emit('group:create', { name: name.value, memberIds, image });
      closeModal();
      await refresh();
      document.querySelector('.tabs button[data-tab="chats"]').click();
      openChat('g:' + r.group.id);
    } catch (e) {
      toast(e.message);
      create.disabled = false;
    }
  };
  showModal(_t('Nouveau groupe'), [
    h('div', { class: 'photo-head' }, photoSlot, h('div', { class: 'muted', style: 'font-size:13px' }, _t('Photo du groupe (facultatif)'))),
    h('div', { class: 'field' }, name),
    h('h3', {}, _t('Participants')),
    ...picker.nodes,
  ], create);
  name.focus();
}

// Rond cliquable affichant une photo (ou une icône d'appareil photo)
function photoPicker(src, size, onclick) {
  return h('button', { type: 'button', class: 'photo-pick', title: src ? _t('Changer la photo') : _t('Choisir une photo'), style: `width:${size}px;height:${size}px`, onclick },
    src ? h('img', { src, alt: '' }) : h('span', { style: `font-size:${Math.round(size * 0.4)}px` }, '👥'),
    h('span', { class: 'photo-pick-badge' }, '📷'));
}

function openGroupInfo(groupId) {
  modalRender = () => renderGroupInfo(groupId);
  modalRender();
}

async function serverAction(event, data, okMessage) {
  try {
    await emit(event, data);
    if (okMessage) toast(okMessage);
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}

function renderGroupInfo(groupId) {
  const g = group(groupId);
  if (!g) return closeModal();
  const admin = g.admins.includes(state.me.id);
  const body = [];

  // Photo du groupe : modifiable par les administrateurs
  const changePhoto = async () => {
    const image = await pickImage();
    if (image) serverAction('group:photo', { groupId, image }, _t('Photo du groupe mise à jour'));
  };
  body.push(h('div', { class: 'photo-head' },
    admin ? photoPicker(g.photo, 112, changePhoto)
      : g.photo ? h('img', { class: 'avatar', src: g.photo, alt: '', style: 'width:112px;height:112px;cursor:zoom-in', onclick: () => window.open(g.photo, '_blank') })
      : zoomConv(g, 112),
    admin && g.photo ? h('button', {
      type: 'button', class: 'small-btn ghost',
      onclick: () => confirm(_t('Supprimer la photo du groupe ?')) && serverAction('group:photo', { groupId, image: null }, _t('Photo supprimée')),
    }, _t('Supprimer la photo')) : null));

  if (admin) {
    const input = h('input', { value: g.name, maxlength: 40 });
    body.push(h('div', { class: 'field' }, input,
      h('button', { type: 'button', class: 'small-btn', onclick: () => serverAction('group:rename', { groupId, name: input.value }, _t('Groupe renommé')) }, _t('Renommer'))));
  }

  body.push(galleryRow(g), callLinkRow(g), wallpaperRow(g), scheduleRow(g), ephemeralRow(g), muteRow(g), archiveRow(g),
    // 🗑️ Messages effacés pour moi seulement ; je reste dans le groupe, la discussion revient au prochain message
    h('button', { type: 'button', id: 'groupRecs', class: 'sheet-action', onclick: () => openRecordings(g.key, () => openGroupInfo(g.id)) }, _t('📂 Mes enregistrements')),
    h('button', { type: 'button', id: 'groupRemoveConv', class: 'sheet-action danger', onclick: () => removeConv(g) }, _t('🗑️ Retirer la discussion')));
  body.push(h('h3', {}, _tr`${g.members.length} membres · ${g.admins.length} admin${g.admins.length > 1 ? 's' : ''}`));
  // Administrateurs en premier, puis ordre alphabétique
  const isAdm = (m) => g.admins.includes(m.id);
  const members = [...g.members].sort((a, b) => isAdm(b) - isAdm(a) || byName(a, b));
  members.forEach((m) => {
    const me = m.id === state.me.id;
    body.push(h('div', { class: 'row' }, avatar(m, 36),
      h('div', { class: 'body' }, h('div', { class: 'name' }, me ? _tr`${m.username} (toi)` : m.username),
        m.id === g.creator ? h('div', { class: 'preview' }, _t('Créateur du groupe')) : null),
      h('div', { class: 'actions' },
        isAdm(m) ? h('span', { class: 'tag' }, _t('Admin')) : null,
        // Un administrateur peut renoncer à son rôle s'il en reste un autre
        me && admin && g.admins.length > 1 ? h('button', {
          type: 'button', class: 'small-btn ghost', title: _t('Ne plus être administrateur'),
          onclick: () => confirm(_t('Ne plus être administrateur de ce groupe ?'))
            && serverAction('group:setAdmin', { groupId, userId: m.id, admin: false }, _t("Tu n'es plus administrateur")),
        }, _t('Quitter le rôle')) : null,
        !me ? h('button', { type: 'button', class: 'small-btn ghost', title: _t('Actions'), onclick: () => openUserSheet(m, groupId) }, '⋯') : null)));
  });

  if (admin) {
    const candidates = state.friends.filter((f) => !g.members.some((m) => m.id === f.id));
    body.push(h('h3', {}, _t('Ajouter des amis')));
    if (!candidates.length) body.push(h('p', { class: 'placeholder' }, _t('Tous tes amis sont déjà dans le groupe.')));
    else {
      const picker = friendPicker(candidates);
      body.push(...picker.nodes, h('div', { class: 'field' }, h('button', {
        type: 'button', class: 'small-btn',
        onclick: () => {
          const userIds = picker.selected();
          if (!userIds.length) return toast(_t('Coche au moins un ami'));
          serverAction('group:add', { groupId, userIds }, _t('Membres ajoutés'));
        },
      }, _t('Ajouter au groupe'))));
    }
  } else {
    body.push(h('p', { class: 'placeholder' }, _t('Seuls les administrateurs peuvent ajouter ou retirer des membres, renommer le groupe ou changer sa photo.')));
  }

  body.push(h('button', {
    type: 'button', class: 'leave',
    onclick: async () => {
      if (!confirm(_tr`Quitter le groupe « ${g.name} » ?`)) return;
      if (await serverAction('group:leave', { groupId })) {
        closeModal();
        if (state.active?.key === g.key) closeChat();
      }
    },
  }, _t('Quitter le groupe')));

  showModal(g.name, body);
}

// ---------- Blocage et signalement ----------
// Panneau d'actions sur une personne (depuis une discussion, un groupe ou la liste d'amis)
function openUserSheet(user, groupId = null) {
  modalRender = null;
  const actions = [];

  // Ouvert depuis un groupe dont je suis administrateur : gestion du membre
  const g = groupId ? group(groupId) : null;
  if (g && g.admins.includes(state.me.id) && g.members.some((m) => m.id === user.id)) {
    const backToGroup = (ok) => ok && openGroupInfo(groupId);
    if (!g.admins.includes(user.id)) {
      actions.push(h('button', {
        type: 'button', class: 'sheet-action',
        onclick: async () => backToGroup(await serverAction('group:setAdmin', { groupId, userId: user.id, admin: true }, _tr`${user.username} est maintenant administrateur`)),
      }, _t('⭐ Nommer administrateur')));
    } else if (user.id !== g.creator) {
      actions.push(h('button', {
        type: 'button', class: 'sheet-action',
        onclick: async () => backToGroup(await serverAction('group:setAdmin', { groupId, userId: user.id, admin: false }, _tr`${user.username} n'est plus administrateur`)),
      }, _t('☆ Retirer des administrateurs')));
    }
    if (user.id !== g.creator) {
      actions.push(h('button', {
        type: 'button', class: 'sheet-action danger',
        onclick: async () => confirm(_tr`Retirer ${user.username} du groupe « ${g.name} » ?`)
          && backToGroup(await serverAction('group:remove', { groupId, userId: user.id }, _tr`${user.username} a été retiré du groupe`)),
      }, _t('➖ Retirer du groupe')));
    }
  }

  if (friend(user.id)) {
    if (!groupId) actions.push(galleryRow(friend(user.id)), wallpaperRow(friend(user.id)), scheduleRow(friend(user.id)), ephemeralRow(friend(user.id)), muteRow(friend(user.id)), archiveRow(friend(user.id)), statusMuteRow(user));
    actions.push(h('button', { type: 'button', class: 'sheet-action', onclick: () => { closeModal(); openChatFromFriends(user.id); } }, _t('💬 Envoyer un message')));
  }
  // ➕ Plus : Mes enregistrements, Signaler, Bloquer, Retirer la discussion, Retirer de mes amis, Vérifier le chiffrement
  actions.push(h('button', { type: 'button', id: 'moreBtn', class: 'sheet-action', onclick: () => openMoreActions(user, groupId) }, _t('➕ Plus')));
  const fresh = friend(user.id) || user; // la phrase la plus récente
  showModal(user.username, [h('div', { class: 'sheet-head' }, zoomUser(fresh, 72), h('div', { class: 'name' }, user.username),
    fresh.about ? h('div', { class: 'sheet-about' }, fresh.about) : null), ...actions]);
}

async function block(user) {
  const msg = _tr`Bloquer ${user.username} ?\n\n`
    + _t('• Vous ne serez plus amis.\n')
    + _t("• Cette personne ne pourra plus t'écrire en privé, t'appeler, voir tes statuts ni t'envoyer de demande d'ami.\n")
    + _t('• Dans vos groupes en commun, ses messages seront masqués pour toi.');
  if (!confirm(msg)) return false;
  return serverAction('user:block', { userId: user.id }, _tr`${user.username} est bloqué(e)`);
}
function unblock(user) {
  return serverAction('user:unblock', { userId: user.id }, _tr`${user.username} est débloqué(e). Renvoie une demande d'ami pour discuter à nouveau.`);
}

const REPORT_REASONS = [
  ['spam', _t('Spam ou arnaque')],
  ['harassment', _t('Harcèlement ou menaces')],
  ['inappropriate', _t('Contenu choquant ou inapproprié')],
  ['minor', _t("Mise en danger d'un mineur")],
  ['fake', _t('Faux profil ou usurpation')],
  ['other', _t('Autre')],
];

// Les messages sont chiffrés : c'est le navigateur du signaleur qui les déchiffre pour la modération
// (les 20 derniers échangés en privé, et ceux de la personne dans le groupe concerné)
async function reportEvidence(userId, groupId) {
  const lists = [];
  if (friend(userId)) lists.push(emit('messages:get', { friendId: userId }).then((r) => r.messages).catch(() => []));
  if (groupId) lists.push(emit('messages:get', { groupId }).then((r) => r.messages.filter((m) => m.from === userId)).catch(() => []));
  const msgs = (await Promise.all(lists)).flat().filter((m) => m.enc).sort((a, b) => a.at - b.at).slice(-20);
  const evidence = {};
  for (const m of msgs) {
    const p = await ensurePlain(m);
    if (!p.error) evidence[m.id] = (await editedText(m)) ?? p.text ?? '';
  }
  return evidence;
}

function openReport(user, groupId = null) {
  modalRender = null;
  const radios = REPORT_REASONS.map(([value, label]) => {
    const input = h('input', { type: 'radio', name: 'reason', value });
    return { input, node: h('label', {}, input, label) };
  });
  const details = h('textarea', { class: 'details', maxlength: 1000, placeholder: _t("Explique ce qui s'est passé (facultatif)") });
  const alreadyBlocked = isBlocked(user.id);
  const blockBox = h('input', { type: 'checkbox', checked: !alreadyBlocked });
  const send = h('button', { type: 'button', class: 'primary' }, _t('Envoyer le signalement'));
  send.onclick = async () => {
    const reason = radios.find((x) => x.input.checked)?.input.value;
    if (!reason) return toast(_t('Choisis un motif'));
    send.disabled = true;
    try {
      const evidence = await reportEvidence(user.id, groupId);
      await emit('report', { userId: user.id, reason, details: details.value, groupId, block: !alreadyBlocked && blockBox.checked, evidence });
      closeModal();
      toast(_t('Merci, ton signalement a été transmis à la modération'));
    } catch (e) {
      toast(e.message);
      send.disabled = false;
    }
  };
  showModal(`Signaler ${user.username}`, [
    h('h3', {}, _t('Motif')),
    h('div', { class: 'reasons' }, radios.map((x) => x.node)),
    h('h3', {}, _t('Détails')),
    details,
    alreadyBlocked ? null : h('label', { class: 'check' }, blockBox, _tr`Bloquer aussi ${user.username}`),
    h('p', { class: 'note' }, _t('Tes messages sont chiffrés : en signalant, ton appareil déchiffre et transmet à la modération vos 20 derniers messages échangés')
      + (groupId ? _t(' (en privé et dans ce groupe)') : '') + _t(". La personne signalée ne saura pas que c'est toi.")),
  ], send);
}

// ---------- Modération (visible uniquement par les modérateurs) ----------
$('#modBtn').onclick = () => {
  modalRender = renderModeration;
  renderModeration();
};

async function renderModeration() {
  let d;
  try {
    d = await emit('mod:list');
  } catch (e) {
    toast(e.message);
    return closeModal();
  }
  if (modalRender !== renderModeration) return; // fenêtre fermée entre-temps
  const when = (t) => new Date(t).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const body = [
    h('button', { type: 'button', class: 'help-btn', id: 'helpVoicesBtn', onclick: openHelpVoices }, _t("🎤 Voix de l'aide (bambara, wolof…)")),
    h('h3', {}, _tr`Signalements en attente (${d.reports.length})`)];
  if (!d.reports.length) body.push(h('p', { class: 'placeholder' }, _t('Aucun signalement en attente. 🎉')));
  d.reports.forEach((r) => body.push(h('div', { class: 'report' },
    h('div', { class: 'who' }, avatar(r.user, 36), h('div', {},
      h('div', { class: 'name' }, r.user.username),
      h('div', { class: 'muted', style: 'font-size:13px' }, r.reportsOnUser > 1 ? _tr`${r.reportsOnUser} signalements en attente` : _t('1 signalement')))),
    h('div', { class: 'reason' }, r.reason),
    r.details ? h('div', { class: 'details-text' }, r.details) : null,
    h('div', { class: 'meta' }, _tr`Signalé par ${r.reporter.username} · ${when(r.at)}`),
    h('details', {},
      h('summary', {}, _tr`Messages joints (${r.context.length})`),
      h('div', { class: 'ctx' }, r.context.length
        ? r.context.map((m) => h('div', {}, h('b', {}, m.from), ` · ${m.where} · ${when(m.at)} : `, m.text || '',
          m.byReporter ? h('i', { class: 'muted', title: _t('Message chiffré : texte déchiffré et transmis par la personne qui signale') }, _t(' (texte fourni par le signaleur)')) : null,
          m.image ? h('img', { src: m.image, alt: _t('Photo') }) : null))
        : _t('Aucun message échangé.'))),
    h('div', { class: 'btns' },
      h('button', { type: 'button', class: 'small-btn ghost', onclick: () => serverAction('mod:resolve', { id: r.id, action: 'dismiss' }, _t('Signalement classé')) }, _t('Classer sans suite')),
      h('button', {
        type: 'button', class: 'small-btn danger',
        onclick: () => confirm(_tr`Suspendre le compte de ${r.user.username} ? Il sera déconnecté et ne pourra plus se connecter.`)
          && serverAction('mod:resolve', { id: r.id, action: 'ban' }, _t('Compte suspendu')),
      }, _t('Suspendre le compte'))))));

  body.push(h('h3', {}, _tr`Comptes suspendus (${d.banned.length})`));
  if (!d.banned.length) body.push(h('p', { class: 'placeholder' }, _t('Aucun compte suspendu.')));
  d.banned.forEach((u) => body.push(h('div', { class: 'row' }, avatar(u, 36),
    h('div', { class: 'body' }, h('div', { class: 'name' }, u.username)),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'small-btn ghost', onclick: () => serverAction('mod:unban', { userId: u.id }, _t('Compte réactivé')) }, _t('Réactiver'))))));
  showModal(_t('Modération'), body);
}

// ---------- Brouillons ----------
// Message commencé mais pas envoyé : gardé pour chaque discussion, sur cet appareil seulement
// (jamais envoyé au serveur), et effacé à la déconnexion.
let drafts = null;
let draftsOwner = null;
const draftStore = (id) => 'baroDrafts:' + id;
function loadDrafts() {
  if (drafts && draftsOwner === state.me?.id) return drafts;
  draftsOwner = state.me?.id;
  drafts = Object.create(null);
  try {
    const d = JSON.parse(localStorage.getItem(draftStore(draftsOwner)) || '{}');
    if (d && typeof d === 'object' && !Array.isArray(d)) {
      for (const [k, v] of Object.entries(d)) if (typeof v === 'string' && v.trim()) drafts[k] = v.slice(0, 2000);
    }
  } catch { /* stockage illisible : on repart de zéro */ }
  return drafts;
}
function getDraft(key) {
  if (!state.me || !key) return '';
  return loadDrafts()[key] || '';
}
function setDraft(key, text) {
  if (!state.me || !key) return;
  const d = loadDrafts();
  if (text.trim()) d[key] = text.slice(0, 2000);
  else if (key in d) delete d[key];
  else return;
  try {
    if (Object.keys(d).length) localStorage.setItem(draftStore(draftsOwner), JSON.stringify(d));
    else localStorage.removeItem(draftStore(draftsOwner));
  } catch { /* stockage plein ou indisponible : le brouillon reste en mémoire */ }
}
function clearDrafts() {
  if (state.me) try { localStorage.removeItem(draftStore(state.me.id)); } catch { /* stockage indisponible */ }
  drafts = null;
  draftsOwner = null;
}
// Le champ de saisie de la discussion ouverte devient son brouillon
const saveActiveDraft = () => state.active && setDraft(state.active.key, $('#msgInput').value);

// ---------- 📶 Messages en attente (hors connexion) ----------
// Écrit sans réseau : le message attend sur l'appareil (🕓) et part tout seul, dans l'ordre, au retour
// de la connexion. Il n'est chiffré qu'au moment de partir (avec les clés à jour des destinataires).
// Chaque message a un identifiant (cid) : renvoyé après une réponse perdue, le serveur ne le distribue qu'une fois.
// Photos et vocaux : le fichier attend dans IndexedDB (trop gros pour localStorage), la liste dans localStorage.
let outbox = null; // [{ cid, key, text, reply, at, kind?: 'photo'|'voice', d?, failed? }]
let outboxOwner = null;
const outboxStore = (id) => 'baroOutbox:' + id;
const outboxMedia = new Map(); // cid -> { image } (data URL) ou { blob, url } (vocal), déjà en mémoire
const mediaSlot = (cid) => _tr`outbox:${outboxOwner}:${cid}`;
async function saveOutboxMedia(cid, media) {
  outboxMedia.set(cid, media);
  try {
    await idbSet(mediaSlot(cid), media.image ? { image: media.image } : { type: media.blob.type, bytes: await media.blob.arrayBuffer() });
  } catch { /* stockage indisponible : le fichier reste en mémoire tant que l'appli est ouverte */ }
}
async function getOutboxMedia(cid) {
  if (outboxMedia.has(cid)) return outboxMedia.get(cid);
  let v = null;
  try { v = await idbGet(mediaSlot(cid)); } catch { /* stockage indisponible */ }
  if (!v) return null;
  const media = typeof v.image === 'string' ? { image: v.image } : v.bytes ? (() => { const blob = new Blob([v.bytes], { type: v.type || 'audio/webm' }); return { blob, url: URL.createObjectURL(blob) }; })() : null;
  if (media) outboxMedia.set(cid, media);
  return media;
}
function dropOutboxMedia(cid) {
  const m = outboxMedia.get(cid);
  if (m?.url) URL.revokeObjectURL(m.url);
  outboxMedia.delete(cid);
  idbDel(mediaSlot(cid)).catch(() => {});
}
const outboxLabel = (o) => (o.kind === 'photo' ? _t('📷 Photo') : o.kind === 'voice' ? _tr`🎤 Message vocal (${fmtDuration(o.d)})` : '');
const newCid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
function loadOutbox() {
  if (outbox && outboxOwner === state.me?.id) return outbox;
  outboxOwner = state.me?.id;
  outbox = [];
  try {
    const list = JSON.parse(localStorage.getItem(outboxStore(outboxOwner)) || '[]');
    if (Array.isArray(list)) {
      const kindOk = (k) => k === 'photo' || k === 'voice';
      outbox = list.filter((o) => o && typeof o.cid === 'string' && typeof o.key === 'string' && typeof o.text === 'string' && (o.text.trim() || kindOk(o.kind)))
        .map((o) => ({
          cid: o.cid, key: o.key, text: o.text.slice(0, 2000), reply: o.reply && typeof o.reply === 'object' ? o.reply : null, at: Number(o.at) || Date.now(),
          ...(kindOk(o.kind) ? { kind: o.kind } : {}), ...(o.kind === 'voice' ? { d: Number(o.d) || 0 } : {}),
          ...(typeof o.failed === 'string' ? { failed: o.failed } : {}),
        }));
    }
  } catch { /* stockage illisible */ }
  return outbox;
}
function saveOutbox() {
  try {
    if (outbox?.length) localStorage.setItem(outboxStore(outboxOwner), JSON.stringify(outbox));
    else localStorage.removeItem(outboxStore(outboxOwner));
  } catch { /* stockage plein : les messages restent au moins en mémoire */ }
}
const outboxFor = (key) => (state.me ? loadOutbox().filter((o) => o.key === key) : []);
function clearOutbox() {
  if (state.me) {
    loadOutbox().forEach((o) => o.kind && dropOutboxMedia(o.cid));
    try { localStorage.removeItem(outboxStore(state.me.id)); } catch { /* stockage indisponible */ }
  }
  outbox = null;
  outboxOwner = null;
}
function outboxChanged(key) {
  saveOutbox();
  if (document.body.classList.contains('net-down')) renderNetBanner(); // « · 2 en attente 🕓 »
  if (state.active?.key === key) renderMessages(false);
  renderChats();
}
// content : { text, image? (data URL), voice? ({ blob, d }) }
async function queueMessage(c, { text = '', image = null, voice = null }, reply, cid = newCid()) {
  const o = { cid, key: c.key, text, reply: reply || null, at: Date.now(), ...(image ? { kind: 'photo' } : voice ? { kind: 'voice', d: voice.d } : {}) };
  loadOutbox();
  const saving = image ? saveOutboxMedia(cid, { image }) : voice ? saveOutboxMedia(cid, { blob: voice.blob, url: URL.createObjectURL(voice.blob) }) : null;
  outbox.push(o);
  outboxChanged(c.key);
  if (state.active?.key === c.key) $('#messages').scrollTop = $('#messages').scrollHeight;
  await saving; // le fichier est gardé même si l'appli est fermée
}
// Envoie tout de suite ; sans réseau (ou si des messages attendent déjà dans cette discussion, pour garder l'ordre),
// ou si la connexion coupe pendant l'envoi : mis en attente 🕓, il partira tout seul. Les autres erreurs sont renvoyées.
async function sendOrQueue(c, content, reply, what = _t('ton message partira tout seul')) {
  const cid = newCid();
  const queue = async (why) => {
    await queueMessage(c, content, reply, cid);
    clearReply(reply);
    if (why) toast(_tr`🕓 ${why} : ${what} dès que le réseau revient`);
    else $('#toast').classList.add('hidden');
  };
  // Le téléphone sait tout de suite qu'il n'a plus de réseau (navigator.onLine) : inutile d'attendre 15 s
  const offline = !socket?.connected || navigator.onLine === false;
  if (offline || outboxFor(c.key).some((o) => !o.failed)) {
    await queue(offline ? _t('Pas de connexion') : null); // connecté : il part juste après les précédents
    flushOutbox();
    return;
  }
  try {
    const media = content.voice ? { kind: 'voice', blob: content.voice.blob, d: content.voice.d } : null;
    const sent = await sendEncrypted(c, content.text || '', content.image || null, media, reply, false, null, cid);
    clearReply(reply);
    onMessage(sent);
    return sent;
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    await queue(_t('Connexion perdue')); // il repartira avec le même identifiant : reçu une seule fois
    clearTimeout(flushRetry);
    flushRetry = setTimeout(flushOutbox, 5000);
  }
}
// Coupure de réseau (on réessaiera) ou vrai refus (pas amis, chiffrement impossible…) ?
const isNetworkError = (e) => !socket?.connected || /Connexion au serveur perdue|Le serveur ne répond pas/.test(e?.message || '');
let flushing = false;
let flushRetry = null;
async function flushOutbox() {
  clearTimeout(flushRetry);
  if (flushing || !state.me || !socket?.connected) return;
  flushing = true;
  try {
    for (;;) {
      const o = loadOutbox().find((x) => !x.failed);
      if (!o || !socket?.connected) break;
      const c = convByKey(o.key);
      if (!c) {
        o.failed = _t("Cette discussion n'existe plus");
        outboxChanged(o.key);
        continue;
      }
      const media = o.kind ? await getOutboxMedia(o.cid) : null;
      if (o.kind && !media) {
        o.failed = o.kind === 'photo' ? _t('Photo introuvable sur cet appareil') : _t('Message vocal introuvable sur cet appareil');
        outboxChanged(o.key);
        continue;
      }
      try {
        const sent = await sendEncrypted(c, o.text, media?.image || null, o.kind === 'voice' ? { kind: 'voice', blob: media.blob, d: o.d } : null, o.reply, false, null, o.cid);
        outbox = loadOutbox().filter((x) => x.cid !== o.cid);
        saveOutbox();
        if (o.kind) dropOutboxMedia(o.cid);
        onMessage(sent); // remplace la bulle 🕓 par le vrai message (✓)
        if (state.active?.key === o.key) renderMessages(false);
      } catch (e) {
        if (isNetworkError(e)) {
          if (socket?.connected) flushRetry = setTimeout(flushOutbox, 5000); // serveur lent : on réessaie bientôt
          break;
        }
        o.failed = e.message;
        outboxChanged(o.key);
      }
    }
  } finally {
    flushing = false;
  }
}
// Bulle d'un message pas encore parti : 🕓 en attente, ❗ refusé (toucher pour réessayer ou supprimer)
function pendingBubble(c, o) {
  const media = o.kind ? outboxMedia.get(o.cid) : null;
  if (o.kind && !media) { // après réouverture de l'appli : le fichier est relu sur l'appareil
    getOutboxMedia(o.cid).then((m) => { if (m && state.active?.key === o.key) renderMessages(false); });
  }
  return h('div', {
    class: 'bubble mine outgoing' + (o.failed ? ' failed' : ''), 'data-cid': o.cid,
    title: o.failed ? _t('Pas envoyé : ') + o.failed : _t('En attente de connexion : partira tout seul'),
    onclick: () => openPendingActions(o),
  },
  o.reply ? quoteBlock(c, o.reply) : null,
  o.kind === 'photo' ? (media ? h('img', { src: media.image, alt: _t('Photo') }) : h('div', { class: 'expired' }, _t('📷 Photo'))) : null,
  o.kind === 'voice'
    ? (media ? h('div', { onclick: (e) => e.stopPropagation() }, voicePlayer(o.cid, { url: media.url, d: o.d })) : h('div', { class: 'expired' }, outboxLabel(o)))
    : null,
  o.text ? richText(c, o.text) : null,
  h('div', { class: 'meta' }, hhmm(o.at), h('span', { class: 'tick' }, o.failed ? ' ❗' : ' 🕓')));
}
function openPendingActions(o) {
  modalRender = null;
  const drop = () => {
    if (o.kind) dropOutboxMedia(o.cid);
    outbox = loadOutbox().filter((x) => x.cid !== o.cid);
    closeModal();
    outboxChanged(o.key);
  };
  showModal(o.failed ? _t('Message pas envoyé') : _t('Message en attente'), [
    h('p', { class: 'note' }, o.failed ? `❗ ${o.failed}` : _t('🕓 Pas de connexion pour le moment : ce message partira tout seul dès que le réseau revient.')),
    o.failed ? h('button', { type: 'button', class: 'sheet-action', onclick: () => { delete o.failed; closeModal(); outboxChanged(o.key); flushOutbox(); } }, _t('🔁 Réessayer')) : null,
    h('button', { type: 'button', class: 'sheet-action danger', onclick: drop }, o.failed ? _t('🗑️ Supprimer') : _t("🗑️ Annuler l'envoi")),
  ]);
}

// ---------- Onglet Discussions ----------
function previewOf(c) {
  const m = c.last;
  if (!m) return isGroup(c) ? _t('Groupe créé') : _t('Dites bonjour 👋');
  if (m.system) return _tx(m.text); // (écrit par le serveur, en français : traduit ici)
  if (isBlocked(m.from)) return _t('🚫 Message masqué');
  if (m.deleted) return deletedLabel(m);
  const prefix = m.from === state.me.id ? _t('Toi : ') : isGroup(c) ? `${memberName(c, m.from)} : ` : '';
  const p = plain(m);
  if (p.pending) return prefix + '🔒 …';
  if (p.error) return prefix + _t('🔒 Message chiffré');
  if (statusReaction(p) && m.from === state.me.id) return _tr`Tu as réagi ${p.text} à son statut`;
  return prefix + plainLabel(p);
}
// Texte court pour un message déchiffré (aperçu, notification)
const EXPIRED_LABEL = { photo: _t('📷 Photo expirée'), video: _t('🎬 Vidéo expirée'), voice: _t('🎤 Message vocal expiré'), file: _t('📄 Document expiré') };
const plainLabel = (p) => (statusReaction(p) ? _tr`a réagi ${p.text} à ton statut` : p.text)
  || (p.poll ? `📊 ${p.poll.q}` : p.loc ? (p.live ? _t('📍 Position en direct') : _t('📍 Position')) : p.expired ? EXPIRED_LABEL[p.expired] : p.voice ? _tr`🎤 Message vocal (${fmtDuration(p.voice.d)})` : p.video ? _tr`🎬 Vidéo (${fmtDuration(p.video.d)})` : p.file ? `📄 ${p.file.n}` : _t('📷 Photo'));

// Une ligne de la liste des discussions ; appui long ou clic droit : archiver, mettre en sourdine
function chatRow(c) {
  const typing = typingText(c);
  const draft = state.active?.key !== c.key && getDraft(c.key); // pas pour la discussion ouverte : on le voit déjà
  const waiting = outboxFor(c.key).at(-1); // 📶 dernier message pas encore parti
  const time = c.last?.at || c.createdAt;
  return swipeToArchive(h('button', {
    type: 'button', class: 'row' + (state.active?.key === c.key ? ' active' : ''),
    onclick: (e) => { if (!e.currentTarget.dataset.swiped) openChat(c.key); },
    oncontextmenu: (e) => { e.preventDefault(); if (!e.currentTarget.classList.contains('swiping')) openChatActions(c); },
    'data-swipe-label': isArchived(c) ? '📤 Désarchiver' : '🗄️ Archiver',
  },
    h('div', { class: c.online ? 'dot-online' : '' }, zoomConv(c, 48)),
    h('div', { class: 'body' },
      h('div', { class: 'top' }, h('span', { class: 'name' }, convName(c)), time ? h('span', { class: 'time' + (c.unread && !isMutedConv(c) ? ' new' : '') }, shortTime(time)) : null),
      h('div', { class: 'bottom' },
        h('span', { class: 'preview' + (typing || c.call?.length ? ' typing' : '') },
          typing || (c.call?.length ? _tr`📹 Appel en cours (${c.call.length})`
            : draft ? [h('span', { class: 'draft-label' }, _t('✏️ Brouillon : ')), draft.replace(/\s+/g, ' ').trim()]
            : waiting ? _tr`${waiting.failed ? '❗' : '🕓'} Toi : ${waiting.text.replace(/\s+/g, ' ').trim() || outboxLabel(waiting)}` : previewOf(c))),
        h('span', { class: 'row-icons' },
          c.mentioned && c.unread ? h('span', { class: 'badge mention-badge', title: _t('On t\'a mentionné') }, '@') : null,
          isMutedConv(c) ? h('span', { class: 'mute-icon', title: _t('En sourdine') }, '🔕') : null,
          isFavorite(c) ? h('span', { class: 'fav-icon', title: _t('Favori') }, '⭐') : null,
          isTopConv(c) && !isArchived(c) ? h('span', { class: 'top-icon', title: _t('Épinglée en haut') }, '📌') : null,
          c.unread ? h('span', { class: 'badge' + (isMutedConv(c) ? ' muted' : '') }, c.unread) : null)))), c);
}

// 👆 Glisser une discussion vers la gauche (doigt) : archivée d'un geste (ou désarchivée, dans « Archivées »)
const SWIPE_AT = 90; // px à parcourir pour valider
function swipeToArchive(el, c) {
  let x0 = null, y0 = 0, dx = 0, active = false;
  const reset = () => { el.style.transform = ''; el.classList.remove('swiping', 'swipe-ready'); x0 = null; active = false; };
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; active = false;
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (x0 === null) return;
    const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
    if (!active) {
      if (mx < -12 && Math.abs(mx) > Math.abs(my) * 1.5) active = true; // geste horizontal vers la gauche
      else if (Math.abs(my) > 12 || mx > 12) { x0 = null; return; } // défilement : on laisse faire
      else return;
    }
    dx = Math.max(-150, Math.min(0, mx));
    el.classList.add('swiping');
    el.classList.toggle('swipe-ready', dx <= -SWIPE_AT);
    el.style.transform = `translateX(${dx}px)`;
  }, { passive: true });
  el.addEventListener('touchend', () => {
    if (!active) { x0 = null; return; }
    const go = dx <= -SWIPE_AT;
    reset();
    el.dataset.swiped = '1'; // (le « clic » qui suit le geste n'ouvre pas la discussion)
    setTimeout(() => delete el.dataset.swiped, 400);
    if (go) { navigator.vibrate?.(15); setArchived(c, !isArchived(c)); }
  });
  el.addEventListener('touchcancel', reset);
  return el;
}

let archiveView = false; // liste des discussions archivées affichée
let chatFilter = 'all'; // filtre de la liste : all / unread / favorites / groups

// ➕ Bouton rond : nouvelle discussion (avec un ami) ou nouveau groupe
function openNewChat() {
  const go = (fn) => () => { closeModal(); fn(); };
  modalRender = null;
  showModal(_t('Nouvelle discussion'), h('div', { class: 'settings-list' },
    h('button', { type: 'button', id: 'fabGroup', onclick: go(openNewGroup) }, _t('👥 Nouveau groupe')),
    h('button', { type: 'button', id: 'fabFriend', onclick: go(() => {
      document.querySelector('.tabs button[data-tab="friends"]').click();
      $('#searchInput').focus();
    }) }, _t('👤 Ajouter un ami')),
    ...[...state.friends].sort(byName).map((f) => h('button', { type: 'button', class: 'fab-friend', onclick: go(() => openChatFromFriends(f.id)) },
      '💬 ', f.username))));
}
$('#newChatFab').onclick = openNewChat;
function renderChats() {
  const panel = $('#tab-chats');
  const all = conversations().filter((c) => !isRemoved(c)); // 🗑️ (retirées : jusqu'au prochain message)
  const archived = all.filter(isArchived);
  if (archiveView && !archived.length) archiveView = false;
  const nodes = [];
  if (archiveView) {
    nodes.push(h('button', { type: 'button', class: 'new-group archive-head', onclick: () => { archiveView = false; renderChats(); } },
      h('span', { class: 'archive-back' }, '←'), _tr`Archivées (${archived.length})`));
    nodes.push(h('p', { class: 'note' }, _t('Ces discussions restent ici même quand un nouveau message arrive. Appui long (ou clic droit) sur l\'une d\'elles pour la désarchiver.')));
    archived.forEach((c) => nodes.push(chatRow(c)));
  } else {
    // Filtres : Toutes / Non lues / Groupes
    const all0 = all.filter((c) => !isArchived(c));
    const unreadConvs = all0.filter((c) => c.unread).length;
    const chip = (id, label, extra) => h('button', { type: 'button', class: 'chip' + (chatFilter === id ? ' on' : ''), id: 'chip-' + id,
      'aria-pressed': String(chatFilter === id), onclick: () => { chatFilter = id; renderChats(); } }, label, extra ? h('span', { class: 'chip-n' }, extra) : null);
    nodes.push(h('div', { class: 'chips' }, chip('all', _t('Toutes')),
      chip('unread', _t('Non lues'), unreadConvs ? (unreadConvs > 99 ? _t('Plus de 99') : String(unreadConvs)) : ''), chip('favorites', _t('Favoris')), chip('groups', _t('Groupes'))));
    if (archived.length && chatFilter === 'all') {
      const unread = archived.filter((c) => c.unread).length;
      nodes.push(h('button', { type: 'button', class: 'row archive-row', onclick: () => { archiveView = true; renderChats(); panel.scrollTop = 0; } },
        h('div', { class: 'archive-icon' }, '🗄️'),
        h('div', { class: 'body' }, h('div', { class: 'name' }, _t('Archivées'))),
        h('span', { class: 'row-icons' }, unread
          ? h('span', { class: 'badge muted', title: _tr`${unread} discussion${unread > 1 ? 's' : ''} archivée${unread > 1 ? 's' : ''} avec des messages non lus` }, unread)
          : h('span', { class: 'time' }, String(archived.length)))));
    }
    const main = all0.filter((c) => chatFilter === 'unread' ? c.unread || c.key === state.active?.key
      : chatFilter === 'groups' ? isGroup(c) : chatFilter === 'favorites' ? isFavorite(c) : true).sort(byTopConv);
    if (!conversations().length) {
      nodes.push(h('p', { class: 'placeholder' }, _t("Tu n'as pas encore d'amis. Va dans l'onglet « Amis » pour en chercher.")));
    } else if (!main.length) {
      nodes.push(h('p', { class: 'placeholder' }, chatFilter === 'unread' ? _t('Aucun message non lu 👍')
        : chatFilter === 'groups' ? _t('Tu n\'es dans aucun groupe. Touche ＋ pour en créer un.')
        : chatFilter === 'favorites' ? _t('Aucun favori pour l\'instant. Appui long sur une discussion → « ⭐ Ajouter aux favoris ».')
        : archived.length ? _t('Toutes tes discussions sont archivées.') : _t('Aucune discussion pour le moment.')));
    }
    main.forEach((c) => nodes.push(chatRow(c)));
  }
  panel.replaceChildren(...nodes);
  // Pastille sur l'onglet « Discussions » : nombre de discussions avec des messages non lus
  const unreadChats = all.filter((c) => c.unread && !isMutedConv(c) && !isArchived(c)).length;
  $('#chatsBadge').textContent = unreadChats > 99 ? '99+' : String(unreadChats);
  $('#chatsBadge').classList.toggle('hidden', !unreadChats);
  scheduleBadgeSync();
}

// 🔴 Nombre de messages non lus sur l'icône de Baro (sans les discussions en sourdine), et
// notifications des discussions déjà lues retirées (sinon Android garde le point / le nombre)
let badgeTimer = null;
const unreadTotal = () => conversations().reduce((sum, c) => sum + (c.unread && !isMutedConv(c) ? c.unread : 0), 0);
function scheduleBadgeSync() {
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(syncBadge, 400);
}
async function syncBadge() {
  if (!state.me) return;
  const n = unreadTotal();
  try {
    if (n > 0) await navigator.setAppBadge?.(n);
    else await navigator.clearAppBadge?.();
  } catch { /* pas pris en charge sur cet appareil */ }
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    for (const note of (await reg?.getNotifications?.()) || []) {
      const c = convByKey(note.data?.key || note.tag || '');
      if (c && !c.unread && note.data?.read) note.close(); // (notifications de message seulement)
    }
  } catch { /* rien à faire */ }
}
function setTyping(key, userId, typing, kind = 'text') {
  const t = (state.typing[key] ||= {});
  const timerKey = key + '|' + userId;
  clearTimeout(typingTimers[timerKey]);
  if (typing) {
    t[userId] = kind === 'voice' ? 'voice' : 'text';
    typingTimers[timerKey] = setTimeout(() => setTyping(key, userId, false), 5000);
  } else {
    if (!t[userId]) return;
    delete t[userId];
  }
  renderChats();
  if (state.active?.key === key) renderChatHead();
}

// ---------- Discussion ----------
function renderChatHead() {
  const c = state.active;
  let sub = typingText(c);
  if (!sub) sub = isGroup(c)
    ? [...c.members].sort(byName).map((m) => (m.id === state.me.id ? _t('Toi') : m.username)).join(', ')
    : (activeBusy(c) ? busyLabel(activeBusy(c)) + ' · ' : '') + presenceLabel(c); // 🗓️ « En réunion jusqu'à 15:30 · en ligne »
  const peer = $('#chatPeer');
  peer.replaceChildren(zoomConv(c, 40), h('div', { style: 'min-width:0' },
    h('div', { class: 'name' }, convName(c), c.ephemeral ? h('span', { class: 'eph-badge', title: _t('Messages éphémères : ') + EPHEMERAL_LABEL[c.ephemeral] }, ' ⏱️') : null,
      isMutedConv(c) ? h('span', { class: 'mute-badge', title: _t('En sourdine ') + muteLabel(c) }, ' 🔕') : null),
    h('div', { class: 'sub', style: 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, sub)));
  peer.classList.add('clickable');
  peer.title = isGroup(c) ? _t('Infos du groupe') : _t('Options');
  // 🔍 Pas de bouton de recherche dans une discussion privée (seulement dans les groupes) ;
  // la recherche globale peut toujours y surligner un mot trouvé
  $('#msgSearchBtn').classList.toggle('hidden', !isGroup(c));
  $('#callBtn').title = isGroup(c) ? _t('Appel vidéo de groupe') : _t('Appel vidéo');
  $('#audioCallBtn').title = isGroup(c) ? _t('Appel audio de groupe') : _t('Appel audio');

  // Bandeau « appel en cours » dans un groupe dont on ne fait pas (encore) partie de l'appel
  const banner = $('#gcallBanner');
  const ongoing = isGroup(c) && c.call?.length && gc.groupId !== c.id;
  banner.classList.toggle('hidden', !ongoing);
  if (ongoing) {
    banner.replaceChildren(
      h('span', {}, _tr`${c.callAudio ? _t('📞 Appel audio') : _t('📹 Appel vidéo')} en cours · ${c.call.length} participant${c.call.length > 1 ? 's' : ''}`),
      h('button', { type: 'button', class: 'small-btn', onclick: () => joinGroupCall(c.id) }, _t('Rejoindre')));
  }
}
// Clic sur l'en-tête ou sur ⋮ : infos du groupe, ou actions sur l'ami (signaler, bloquer…)
function openActiveInfo() {
  const c = state.active;
  if (!c) return;
  if (isGroup(c)) openGroupInfo(c.id);
  else openUserSheet(c);
}
$('#chatPeer').onclick = openActiveInfo;
$('#chatMenuBtn').onclick = openActiveInfo;

async function openChat(key) {
  const c = convByKey(key);
  if (!c) return;
  const switching = state.active?.key !== key;
  if (switching) { stopTyping(); saveActiveDraft(); stopSpeaking(); }
  state.active = c;
  $('#chatEmpty').classList.add('hidden');
  $('#chatView').classList.remove('hidden');
  document.body.classList.add('in-chat');
  renderChatHead();
  if (switching) applyWallpaper(key); // 🖼️
  if (switching) {
    cancelRecording();
    state.messages = [];
    renderMessages();
    $('#msgInput').value = getDraft(key); // ✏️ le brouillon revient
    updateSendBtn();
    renderChats(); // le brouillon de la discussion quittée apparaît dans la liste
  }
  renderReplyBar();
  if (switching) { pins = []; pinIndex = 0; renderPinBar(); closeSearch(); hideMentionBox(); scheduled = []; renderSchedBar(); }
  loadPins();
  loadScheduled();
  try {
    const d = await emit('messages:get', readTarget(c));
    if (state.active?.key !== key) return;
    state.messages = d.messages;
    resetHistory();
    state.active.unread = 0;
    state.active.mentioned = false;
    renderMessages();
    renderChats();
    if (matchMedia('(min-width: 761px)').matches) $('#msgInput').focus();
  } catch (e) {
    toast(e.message);
  }
}

function closeChat() {
  stopSpeaking();
  stopTyping();
  saveActiveDraft();
  cancelRecording();
  replying = null;
  closeSearch();
  hideMentionBox();
  if (!gs) { searchText.clear(); searchFile.clear(); } // (pas pendant une recherche dans toutes les discussions)
  pins = [];
  pinIndex = 0;
  renderPinBar();
  scheduled = [];
  renderSchedBar();
  state.active = null;
  state.messages = [];
  $('#chatView').classList.add('hidden');
  $('#chatEmpty').classList.remove('hidden');
  document.body.classList.remove('in-chat');
  if (state.me) renderChats();
}
$('#backBtn').onclick = closeChat;

function renderMessages(scroll = true) {
  const c = state.active;
  if (!c) return;
  const box = $('#messages');
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  // Rappel cliquable en tête de chaque discussion
  const nodes = [h('button', {
    type: 'button', class: 'e2e-note',
    onclick: () => (isGroup(c) ? toast(_t('Dans un groupe, vérifie le code de sécurité de chaque membre via son bouton ⋯')) : openSafety(c)),
  }, _t('🔒 Les messages, photos, vidéos, messages vocaux et documents sont chiffrés de bout en bout. Personne en dehors de cette discussion, pas même le serveur Baro, ne peut les lire.')
    + (isGroup(c) ? '' : _t(' Clique pour vérifier.')))];
  let prev = null;
  const now = Date.now();
  for (const m of state.messages) {
    if (m.expiresAt && m.expiresAt <= now) continue; // message éphémère arrivé à échéance
    const newDay = !prev || !sameDay(prev.at, m.at);
    if (newDay) nodes.push(h('div', { class: 'day' }, dayLabel(m.at)));
    const p = plain(m);
    if (m.system) {
      nodes.push(h('div', { class: 'system' }, _tx(m.text)));
    } else if (isBlocked(m.from)) {
      // Dans un groupe, les messages d'une personne bloquée restent masqués
      nodes.push(withActions(h('div', { class: 'bubble masked' }, _t('🚫 Message masqué (personne bloquée)')), m));
    } else if (m.deleted || p.pending || p.error) {
      // Supprimé, en cours de déchiffrement, ou illisible sur cet appareil
      const mine = m.from === state.me.id;
      const showSender = isGroup(c) && !mine && (newDay || prev.system || prev.from !== m.from);
      nodes.push(withActions(h('div', { class: 'bubble masked' + (mine ? ' mine' : '') },
        showSender ? h('div', { class: 'sender' }, memberName(c, m.from)) : null,
        m.deleted ? deletedLabel(m) : p.pending ? _t('🔒 Déchiffrement…') : `🔒 ${p.error}`,
        h('div', { class: 'meta' }, hhmm(m.at))), m));
    } else {
      const mine = m.from === state.me.id;
      // Dans un groupe, on affiche le nom de l'auteur au début de chaque série de messages
      const showSender = isGroup(c) && !mine && (newDay || prev.system || prev.from !== m.from);
      const senderName = memberName(c, m.from);
      const read = mine && isRead(c, m);
      const pill = reactionsPill(m);
      nodes.push(withActions(h('div', { class: 'bubble' + (mine ? ' mine' : '') + (pill ? ' has-reactions' : '') },
        showSender ? h('div', { class: 'sender', style: `color:hsl(${hueOf(senderName)} 55% var(--name-l))` }, senderName) : null,
        p.forwarded ? h('div', { class: 'fwd' }, _t('↪️ Transféré')) : null,
        p.reply ? quoteBlock(c, p.reply) : null,
        p.statusReply && !isGroup(c) ? statusQuote(c, m, p.statusReply) : null,
        p.image ? h('img', { src: p.image, alt: _t('Photo'), onclick: () => window.open(p.image, '_blank') }) : null,
        p.voice ? voicePlayer(m.id, p.voice) : null,
        p.video ? videoBubble(m.id, p.video) : null,
        p.loc ? locationBubble(p.loc, p.live, m) : null,
        p.file ? fileBubble(p.file) : null,
        p.poll ? pollBubble(m, p.poll) : null,
        p.expired ? h('div', { class: 'expired', title: _t('Les fichiers sont effacés du serveur après un certain temps') }, EXPIRED_LABEL[p.expired]) : null,
        statusReaction(p) && !isGroup(c)
          ? h('div', { class: 'sreact' }, mine ? _t('Tu as réagi ') : _t('A réagi '), h('span', { class: 'sreact-emoji' }, p.text), mine ? _t(' à son statut') : _t(' à ton statut'))
          : p.text ? richText(c, p.text) : null,
        h('div', { class: 'meta' }, isPinned(m.id) ? h('span', { class: 'pin-mark', title: _t('Message épinglé') }, '📌 ') : null,
          isStarred(m.id) ? h('span', { class: 'star-mark', title: _t('Dans tes favoris') }, '⭐ ') : null,
          m.expiresAt ? h('span', { class: 'eph-mark', title: _t('Message éphémère : disparaît le ') + new Date(m.expiresAt).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' }) }, '⏱️ ') : null,
          p.text && !statusReaction(p) && readAloudBtn() && canSpeak()
            ? h('button', { type: 'button', class: 'speak-btn', title: _t('Lire à voix haute'), 'aria-label': _t('Lire à voix haute'), onclick: (e) => { e.stopPropagation(); speakMessage(m); } }, '🔊')
            : null,
          p.edited ? h('span', { class: 'edited', title: m.edit?.at ? _t('Modifié à ') + hhmm(m.edit.at) : _t('Modifié') }, _t('modifié ')) : null, hhmm(m.at),
          mine ? h('span', { class: 'tick' + (read ? ' read' : ''), title: tickTitle(c, m, read) }, read ? ' ✓✓' : ' ✓') : null),
        pill), m));
    }
    prev = m;
  }
  const waiting = outboxFor(c.key); // 📶 pas encore partis : toujours en bas
  waiting.forEach((o) => nodes.push(pendingBubble(c, o)));
  if (!state.messages.length && !waiting.length) nodes.push(h('p', { class: 'placeholder' }, _t('Aucun message pour le moment.')));
  scheduleExpiry();
  box.replaceChildren(...nodes);
  if (scroll || nearBottom) {
    box.scrollTop = box.scrollHeight;
    box.querySelectorAll('img').forEach((img) => img.addEventListener('load', () => { box.scrollTop = box.scrollHeight; }, { once: true }));
  }
}

function onMessage(m) {
  const key = m.group ? 'g:' + m.group : 'u:' + (m.from === state.me.id ? m.to : m.from);
  const c = convByKey(key);
  if (!c) return; // ex. : groupe pas encore chargé, le prochain refresh s'en charge
  const isNew = !c.last || c.last.id !== m.id;
  c.last = m;
  const fromOther = m.from !== state.me.id && !m.system && !isBlocked(m.from);
  const mentionsMe = fromOther && !!m.mentions?.includes(state.me.id);
  if (fromOther) setTyping(key, m.from, false);

  if (state.active?.key === key) {
    if (!state.messages.some((x) => x.id === m.id)) {
      state.messages.push(m);
      renderMessages(m.from === state.me.id);
    }
    if (fromOther) emit('message:read', readTarget(c)).catch(() => {});
  } else if (fromOther && isNew) {
    c.unread = (c.unread || 0) + 1;
    if (mentionsMe) c.mentioned = true;
  }
  // 🎵 Baro à l'écran : petit son choisi dans les réglages (sinon c'est la notification qui sonne)
  if (fromOther && isNew && !document.hidden && (!isMutedConv(c) || mentionsMe)) playMessageSound();
  // Une mention passe outre la sourdine
  if (fromOther && isNew && document.hidden && (!isMutedConv(c) || mentionsMe)) {
    // Le déchiffrement se fait ici, sur l'appareil : la notification locale peut montrer le texte
    ensurePlain(m).then((p) => notify(isGroup(c) ? `${c.name} · ${memberName(c, m.from)}` : c.username,
      (mentionsMe ? _t('📣 T\'a mentionné : ') : '') + (p.error || !showPreview() ? _t('🔒 Nouveau message') : plainLabel(p)), key));
  }
  renderChats();
}

// ---------- Réactions ----------
// Chaque réaction est un petit message chiffré ({ t: emoji, rx: id du message visé }) :
// le serveur sait qui a réagi, pas avec quel emoji.
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const isEmoji = (s) => typeof s === 'string' && s.length <= 16 && /\p{Extended_Pictographic}/u.test(s) && !/[\p{L}\p{N}]/u.test(s);
const reactCache = new Map(); // « message|personne|iv » -> emoji, null (en cours) ou false (illisible)

// Réactions déchiffrées d'un message : [{ userId, emoji, at }] (sans les personnes bloquées)
function reactionsOf(m) {
  const out = [];
  for (const [userId, r] of Object.entries(m.reactions || {})) {
    if (isBlocked(userId) || !r?.enc) continue;
    const key = `${m.id}|${userId}|${r.enc.iv}`;
    const v = reactCache.get(key);
    if (v === undefined) {
      reactCache.set(key, null);
      decryptMessage({ id: key, from: userId, enc: r.enc, image: null })
        .then((p) => reactCache.set(key, !p.error && p.rx === m.id && isEmoji(p.text) ? p.text : false))
        .catch(() => reactCache.set(key, false))
        .finally(scheduleRender);
    } else if (v) out.push({ userId, emoji: v, at: r.at });
  }
  return out.sort((a, b) => a.at - b.at);
}
const myReaction = (m) => reactionsOf(m).find((r) => r.userId === state.me.id)?.emoji || null;

// Réagir (emoji) ou retirer sa réaction (null)
async function react(m, emoji) {
  const c = state.active;
  if (!c) return;
  try {
    let enc = null;
    if (emoji) {
      await E2E.ready;
      if (!E2E.device) throw new Error(_t('Clé de chiffrement indisponible : recharge la page'));
      const userIds = isGroup(c) ? c.members.map((x) => x.id) : [c.id];
      ({ enc } = await encryptMessage(userIds, emoji, null, null, null, { rx: m.id }));
      reactCache.set(`${m.id}|${state.me.id}|${enc.iv}`, emoji); // inutile de déchiffrer sa propre réaction
    }
    await emit('message:react', { id: m.id, enc });
  } catch (e) {
    toast(e.message);
  }
}

function onReaction({ id, userId, reaction }) {
  const apply = (m) => {
    if (m?.id !== id) return false;
    m.reactions = { ...(m.reactions || {}) };
    if (reaction) m.reactions[userId] = reaction;
    else delete m.reactions[userId];
    return true;
  };
  let shown = false;
  state.messages.forEach((m) => { if (apply(m)) shown = true; });
  [...state.friends, ...state.groups].forEach((c) => apply(c.last));
  if (shown) renderMessages(false);
}

// Petite pastille sous la bulle : les emojis les plus utilisés + le nombre de réactions
function reactionsPill(m) {
  const list = reactionsOf(m);
  if (!list.length) return null;
  const counts = new Map();
  list.forEach((r) => counts.set(r.emoji, (counts.get(r.emoji) || 0) + 1));
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([e]) => e).join('');
  const mine = list.some((r) => r.userId === state.me.id);
  return h('button', {
    type: 'button', class: 'reactions' + (mine ? ' mine' : ''), title: _t('Voir les réactions'),
    onclick: (e) => { e.stopPropagation(); openReactions(m); },
  }, top, list.length > 1 ? h('span', { class: 'count' }, String(list.length)) : null);
}

// Qui a réagi, avec quoi ; on peut retirer la sienne
function openReactions(m) {
  modalRender = null;
  const c = state.active;
  const list = reactionsOf(m);
  if (!list.length) return;
  showModal(_tr`Réactions (${list.length})`, list.map((r) => {
    const mine = r.userId === state.me.id;
    const user = mine ? state.me : c.members?.find((x) => x.id === r.userId) || friend(r.userId) || { id: r.userId, username: memberName(c, r.userId) };
    return h('div', { class: 'row react-row' },
      avatar(user, 36),
      h('div', { class: 'body' }, h('div', { class: 'name' }, mine ? _t('Toi') : user.username)),
      mine ? h('button', { type: 'button', class: 'small-btn ghost', onclick: () => { closeModal(); react(m, null); } }, _t('Retirer')) : null,
      h('span', { class: 'react-emoji' }, r.emoji));
  }));
}

// Barre d'emojis en haut du menu d'un message
function reactionBar(m) {
  const mine = myReaction(m);
  return h('div', { class: 'react-bar' }, QUICK_REACTIONS.map((e) => h('button', {
    type: 'button', class: e === mine ? 'active' : '', title: e === mine ? _t('Retirer ta réaction') : _tr`Réagir ${e}`,
    onclick: () => { closeModal(); react(m, e === mine ? null : e); },
  }, e)));
}

// ---------- Transfert ----------
// Le message est déchiffré sur cet appareil, puis rechiffré pour chaque discussion choisie.
const FORWARD_MAX = 5;
const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
const canForward = (m, p) => !m.deleted && !m.system && !p.pending && !p.error && !p.expired && !p.poll && !!(p.text || p.image || p.voice || p.video || p.loc || p.file);

function openForward(m) {
  modalRender = null;
  const p = plain(m);
  if (!canForward(m, p)) return toast(_t('Ce message ne peut pas être transféré'));
  const convs = [...state.friends, ...state.groups]
    .filter((c) => !(isGroup(c) ? false : isBlocked(c.id)))
    .sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0));
  const chosen = new Set();
  const send = h('button', { type: 'button', class: 'primary', disabled: true }, _t('Envoyer'));
  const status = h('p', { class: 'note' });
  const search = h('input', { class: 'forward-search', placeholder: _t('Rechercher une discussion'), autocomplete: 'off' });
  const list = h('div', { class: 'forward-list' });
  const update = () => {
    send.disabled = !chosen.size;
    send.textContent = chosen.size ? _tr`Envoyer (${chosen.size})` : _t('Envoyer');
  };
  const renderList = () => {
    const q = search.value.trim().toLowerCase();
    list.replaceChildren(...convs.filter((c) => convName(c).toLowerCase().includes(q)).map((c) => {
      const box = h('input', { type: 'checkbox', checked: chosen.has(c.key) });
      box.onchange = () => {
        if (box.checked && chosen.size >= FORWARD_MAX) {
          box.checked = false;
          return toast(_tr`${FORWARD_MAX} discussions maximum à la fois`);
        }
        box.checked ? chosen.add(c.key) : chosen.delete(c.key);
        update();
      };
      return h('label', { class: 'row' }, box, convAvatar(c, 36), h('div', { class: 'body' }, h('div', { class: 'name' }, convName(c))));
    }));
    if (!list.children.length) list.append(h('p', { class: 'placeholder' }, _t('Aucune discussion')));
  };
  search.oninput = renderList;
  renderList();

  send.onclick = async () => {
    send.disabled = true;
    const targets = [...chosen].map(convByKey).filter(Boolean);
    try {
      // On prépare le contenu une seule fois
      let image = null;
      let media = null;
      if (p.image) image = await blobToDataUrl(await (await fetch(p.image)).blob());
      if (p.voice) media = { kind: 'voice', blob: await (await fetch(p.voice.url)).blob(), d: p.voice.d };
      if (p.loc) media = { kind: 'location', loc: p.loc };
      if (p.video) {
        status.textContent = _t('Téléchargement de la vidéo…');
        const blob = await (await fetch(await p.video.load())).blob();
        media = { kind: 'video', blob, d: p.video.d, w: p.video.w, h: p.video.h, th: p.video.th };
      }
      if (p.file) {
        status.textContent = _t('Téléchargement du document…');
        const blob = await (await fetch(await p.file.load())).blob();
        media = { kind: 'file', blob: new Blob([blob], { type: p.file.m || 'application/octet-stream' }), name: p.file.n };
      }
      const failed = [];
      for (const [i, c] of targets.entries()) {
        status.textContent = _tr`Envoi ${i + 1} sur ${targets.length} : ${convName(c)}…`;
        try {
          onMessage(await sendEncrypted(c, p.text || '', image, media, null, true));
        } catch (e) {
          failed.push(`${convName(c)} (${e.message})`);
        }
      }
      closeModal();
      if (failed.length) toast(_tr`Pas transféré à : ${failed.join(', ')}`);
      else toast(targets.length === 1 ? _tr`Transféré à ${convName(targets[0])}` : _tr`Transféré dans ${targets.length} discussions`);
    } catch (e) {
      status.textContent = '⚠️ ' + (e.message || _t('Transfert impossible'));
      send.disabled = false;
    }
  };
  showModal(_t('Transférer à…'), [
    h('p', { class: 'msg-summary' }, shorten(plainLabel(p), 120)),
    search, list, status,
  ], [h('button', { type: 'button', class: 'small-btn ghost', onclick: closeModal }, _t('Annuler')), send]);
}

// ---------- Réponses ----------
// La citation (auteur + extrait) voyage dans le message chiffré : le serveur ne sait pas à quoi on répond.
// (cleanReply, qui la vérifie au déchiffrement, est dans la partie « Chiffrement de bout en bout ».)
const shorten = (s, n = 100) => (s.length > n ? s.slice(0, n) + '…' : s);
let replying = null; // { key: conversation, r: { id, f, t } }
function startReply(m) {
  const c = state.active;
  if (!c || m.deleted || m.system) return;
  const p = plain(m);
  replying = { key: c.key, r: { id: m.id, f: m.from, t: shorten(p.pending || p.error ? _t('🔒 Message chiffré') : plainLabel(p)) } };
  renderReplyBar();
  if (!rec) $('#msgInput').focus();
}
const replyFor = (c) => (replying && c && replying.key === c.key ? replying.r : null);
// clearReply() : efface la réponse en cours. clearReply(r) : seulement si c'est toujours r (rien si r est null).
function clearReply(r) {
  if (r === null || (r && replying?.r !== r)) return;
  replying = null;
  renderReplyBar();
}
function renderReplyBar() {
  const bar = $('#replyBar');
  const c = state.active;
  const r = replyFor(c);
  bar.classList.toggle('hidden', !r);
  if (!r) return bar.replaceChildren();
  bar.replaceChildren(
    h('div', { class: 'quote' },
      h('div', { class: 'quote-name' }, _tr`Réponse à ${r.f === state.me.id ? _t('toi-même') : memberName(c, r.f)}`),
      h('div', { class: 'quote-text' }, r.t)),
    h('button', { type: 'button', class: 'icon-btn', title: _t('Annuler la réponse'), onclick: () => clearReply() }, '✕'));
}
// Citation en haut d'une bulle ; un clic ramène au message d'origine
// Réponse à un statut : « Ton statut » / « Statut de X », avec son aperçu.
// Un appui rouvre le statut s'il est encore en ligne (24 h).
const STATUS_KIND_LABEL = { text: '', photo: _t('📷 Photo'), video: _t('🎬 Vidéo'), voice: _t('🎤 Vocal') };
function findStatus(id) {
  for (const g of state.statusGroups || []) {
    const i = g.items.findIndex((x) => x.id === id);
    if (i >= 0) return { g, i };
  }
  return null;
}
function statusQuote(c, m, s) {
  const mine = m.from === state.me.id; // j'ai répondu au statut de mon ami
  const label = [STATUS_KIND_LABEL[s.k], s.t].filter(Boolean).join(' · ') || _t('Statut');
  const thumb = s.th
    ? h('img', { class: 'squote-thumb', src: s.th, alt: '' })
    : h('div', { class: 'squote-thumb' + (s.k === 'voice' ? ' voice' : ''), style: `background:${s.bg || 'var(--brand)'}` }, s.k === 'voice' ? '🎤' : (s.t || '').slice(0, 14));
  return h('div', {
    class: 'quote squote', title: _t('Voir le statut'),
    onclick: (e) => {
      e.stopPropagation();
      const f = findStatus(s.id);
      if (!f) return toast(_t('Ce statut a disparu (les statuts restent 24 h)'));
      openStory(f.g.user.id, f.i);
    },
  }, h('div', { class: 'squote-body' },
    h('div', { class: 'quote-name' }, mine ? _tr`Statut de ${c.username}` : _t('Ton statut')),
    h('div', { class: 'quote-text' }, label)), thumb);
}

function quoteBlock(c, r) {
  const orig = state.messages.find((x) => x.id === r.id);
  let text = r.t;
  if (orig?.deleted) text = _t('🚫 Message supprimé');
  else if (orig) {
    const p = plain(orig);
    if (!p.pending && !p.error) text = plainLabel(p);
  }
  const name = memberName(c, r.f);
  return h('div', {
    class: 'quote', style: `border-left-color:hsl(${hueOf(name)} 55% 45%)`, title: _t('Voir le message d\'origine'),
    onclick: (e) => { e.stopPropagation(); jumpToMessage(r.id); },
  }, h('div', { class: 'quote-name', style: `color:hsl(${hueOf(name)} 55% var(--name-l))` }, name), h('div', { class: 'quote-text' }, shorten(text)));
}
async function jumpToMessage(id) {
  const find = () => document.querySelector(`#messages [data-id="${CSS.escape(id)}"]`);
  let el = find();
  // Message plus ancien que ceux affichés : on remonte l'historique jusqu'à lui
  let loaded = false;
  if (!el && state.active && !state.messages.some((m) => m.id === id) && await loadUntil(id).catch(() => false)) { el = find(); loaded = true; }
  if (!el) return toast(_t('Ce message n\'est plus disponible (supprimé)'));
  el.scrollIntoView({ behavior: loaded ? 'auto' : 'smooth', block: 'center' });
  el.classList.remove('flash');
  void el.offsetWidth; // relance l'animation
  el.classList.add('flash');
}

// ---------- Galerie de la discussion 🗂️ ----------
// Photos, vidéos et documents échangés, les plus récents d'abord. Tout est déchiffré sur l'appareil.
let gal = null; // { c, items, done, tab, loading }
// ---------- 🖼️ Fond d'écran de chaque discussion ----------
// Gardé sur cet appareil seulement (IndexedDB) : une couleur toute prête, ou une photo à soi.
// « * » = fond de toutes les discussions (une discussion peut avoir le sien par-dessus).
// 🖼️ Motifs dessinés : un petit dessin SVG répété comme du papier peint
const wallTile = (body, size = 80) => `url("data:image/svg+xml,${encodeURIComponent(_tr`<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}'>${body}</svg>`)}") 0 0 / ${size}px ${size}px repeat`;
const STAR = "points='0,-6 1.8,-2.5 5.7,-1.9 2.9,0.9 3.5,4.9 0,3 -3.5,4.9 -2.9,0.9 -5.7,-1.9 -1.8,-2.5'";
const HEART = "d='M0 2C0-2-6-2-6 2C-6 5-3 7 0 10C3 7 6 5 6 2C6-2 0-2 0 2Z'";
// [id, nom, fond CSS, déjà sombre ? (pas assombri davantage le soir)]
const WALLPAPERS = [
  ['sable', _t('Sable'), '#efe6d8'], ['menthe', _t('Menthe'), '#d5efe3'], ['ciel', _t('Ciel'), '#d4e5f7'], ['lavande', _t('Lavande'), '#e3dbf5'],
  ['peche', _t('Pêche'), '#f8dccd'], ['nuit', _t('Nuit'), '#17222d', true], ['foret', _t('Forêt'), 'linear-gradient(160deg, #1e3a2c, #356b50)', true],
  ['soleil', _t('Coucher de soleil'), 'linear-gradient(160deg, #f7b267, #f4845f 55%, #c0505e)'],
  ['etoiles', _t('✨ Étoiles'), wallTile(_tr`<g fill='#ffd166' opacity='.75'><polygon transform='translate(16 18)' ${STAR}/><polygon transform='translate(58 52) scale(.7)' ${STAR}/></g>`
    + "<g fill='#fff' opacity='.6'><circle cx='42' cy='12' r='1.3'/><circle cx='20' cy='62' r='1.1'/><circle cx='70' cy='24' r='1'/><circle cx='36' cy='40' r='.9'/></g>") + ', #1b2a4a', true],
  ['feuilles', _t('🍃 Feuilles'), wallTile("<g fill='#7fb77e' opacity='.5'><ellipse cx='18' cy='20' rx='10' ry='4' transform='rotate(-35 18 20)'/><ellipse cx='60' cy='56' rx='10' ry='4' transform='rotate(30 60 56)'/><ellipse cx='64' cy='16' rx='6' ry='2.5' transform='rotate(60 64 16)'/><ellipse cx='20' cy='62' rx='6' ry='2.5' transform='rotate(-70 20 62)'/></g>") + ', #e3f1df'],
  ['bulles', _t('🫧 Bulles'), wallTile("<g fill='none' stroke='#fff' stroke-width='1.6' opacity='.85'><circle cx='16' cy='18' r='8'/><circle cx='56' cy='52' r='12'/><circle cx='63' cy='14' r='4'/><circle cx='22' cy='62' r='5'/></g>") + ', #cfe3f6'],
  ['coeurs', _t('💗 Cœurs'), wallTile(_tr`<g fill='#e8798a' opacity='.45'><path transform='translate(18 16)' ${HEART}/><path transform='translate(58 50) scale(.8)' ${HEART}/></g>`) + ', #fbe3dc'],
];
const convKey = (c) => c.key || (isGroup(c) ? 'g:' : 'u:') + c.id;
const wallKey = (key) => _tr`wall:${state.me.id}:${key}`;
async function getWallpaper(key) {
  return (await idbGet(wallKey(key)).catch(() => null)) || (await idbGet(wallKey('*')).catch(() => null)) || null;
}
// 🎚️ Luminosité du fond, de -50 (plus sombre) à +50 (plus clair), sur cet appareil
function wallLight() {
  try { const v = Number(localStorage.getItem('wallLight')); return Number.isFinite(v) ? Math.max(-50, Math.min(50, Math.round(v))) : 0; } catch { return 0; }
}
function setWallLight(v) {
  try { Number(v) ? localStorage.setItem('wallLight', String(v)) : localStorage.removeItem('wallLight'); } catch { /* stockage indisponible */ }
}
const veil = (rgb, a) => _tr`linear-gradient(rgba(${rgb},${a.toFixed(2)}), rgba(${rgb},${a.toFixed(2)}))`;
function wallCss(w) {
  const preset = WALLPAPERS.find((x) => x[0] === w?.preset);
  const base = w?.photo ? `url("${w.photo}") center / cover no-repeat` : preset?.[2];
  if (!base) return '';
  // 🌗 En mode sombre, le fond est assombri pour ne pas éblouir (sauf les fonds déjà sombres)
  const dark = document.documentElement.dataset.theme === 'dark' && !preset?.[3];
  const lum = wallLight();
  const black = Math.min(0.85, (w.photo ? 0.12 : 0) + (dark ? (w.photo ? 0.33 : 0.45) : 0) + (lum < 0 ? -lum / 100 : 0));
  const white = lum > 0 ? (lum / 100) * 0.9 : 0;
  return [white ? veil('255,255,255', white) : null, black ? veil('0,0,0', black) : null, base].filter(Boolean).join(', ');
}
async function applyWallpaper(key) {
  const w = await getWallpaper(key);
  if (state.active?.key !== key) return; // (autre discussion ouverte entre-temps)
  $('#messages').style.background = wallCss(w);
  $('#messages').classList.toggle('has-wall', !!wallCss(w));
}
// Passage clair ↔ sombre (réglage ou téléphone qui passe en mode nuit) : le fond suit
new MutationObserver(() => { if (state.active) applyWallpaper(state.active.key); })
  .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
function wallpaperRow(c) {
  return h('button', { type: 'button', class: 'sheet-action', onclick: () => openWallpaper(c) }, _t("🖼️ Fond d'écran"));
}
// (c = null : depuis ⚙️ Paramètres, fond de toutes les discussions)
async function openWallpaper(c) {
  modalRender = null;
  const key = c ? convKey(c) : '*';
  const current = c ? await getWallpaper(key) : await idbGet(wallKey('*')).catch(() => null);
  const all = h('input', { type: 'checkbox', id: 'wallAll', checked: !c });
  const choose = async (w) => {
    const target = all.checked ? '*' : key;
    try {
      if (w) await idbSet(wallKey(target), w);
      else await idbDel(wallKey(target));
      if (all.checked && key !== '*') await idbDel(wallKey(key)); // (sinon son fond à elle resterait par-dessus)
    } catch { return toast(_t("Impossible d'enregistrer le fond d'écran sur cet appareil")); }
    closeModal();
    if (state.active) applyWallpaper(state.active.key);
    toast(!w ? _t("Fond d'écran par défaut") : all.checked ? _t("🖼️ Fond d'écran changé pour toutes tes discussions") : _t("🖼️ Fond d'écran changé"));
  };
  const swatch = (label, css, w, active) => h('button', {
    type: 'button', class: 'wall-swatch' + (active ? ' active' : ''), title: label, 'aria-label': label, 'data-wall': w?.preset || (w ? 'photo' : 'none'),
    style: css ? `background:${css}` : '', onclick: () => choose(w),
  }, h('span', {}, label));
  const photo = h('button', {
    type: 'button', class: 'sheet-action', id: 'wallPhoto',
    onclick: async () => {
      const image = await pickImage();
      if (image) choose({ photo: image });
    },
  }, _t('📷 Choisir une photo de mon téléphone'));
  showModal(_t("🖼️ Fond d'écran"), [
    h('p', { class: 'muted', style: 'margin:0 0 10px' }, c
      ? _tr`Pour la discussion « ${convName(c)} ». Il est gardé sur cet appareil seulement : ton ami ne le voit pas.`
      : _t('Pour toutes tes discussions (sauf celles qui ont leur propre fond). Gardé sur cet appareil seulement : tes amis ne le voient pas.')),
    h('div', { class: 'wall-grid' },
      swatch(_t('Par défaut'), '', null, !current),
      ...WALLPAPERS.map(([id, label, css]) => swatch(label, css, { preset: id }, current?.preset === id)),
      current?.photo ? swatch(_t('Ma photo'), wallCss(current), current, true) : null),
    photo,
    c ? h('label', { class: 'notif-opt' }, all, h('span', {}, _t('Pour toutes mes discussions'))) : null,
    current ? wallLightBox(current) : null,
  ]);
}
// 🎚️ Curseur de luminosité, avec un aperçu (le changement se voit tout de suite)
function wallLightBox(w) {
  const preview = h('div', { class: 'wall-preview', style: `background:${wallCss(w)}` },
    h('div', { class: 'bubble' }, _t('Salut ! Ça se lit bien ?'), h('div', { class: 'meta' }, '10:42')),
    h('div', { class: 'bubble mine' }, _t('Oui, parfait 👍'), h('div', { class: 'meta' }, '10:43 ✓✓')));
  const range = h('input', {
    type: 'range', id: 'wallLight', min: -50, max: 50, step: 5, value: wallLight(), 'aria-label': _t('Luminosité du fond'),
    oninput: () => {
      setWallLight(Number(range.value));
      preview.style.background = wallCss(w);
      if (state.active) applyWallpaper(state.active.key);
    },
  });
  return h('div', { class: 'wall-light' },
    h('h4', {}, _t('🎚️ Luminosité du fond')),
    preview,
    h('div', { class: 'wall-range' }, h('span', {}, _t('🌑 Plus sombre')), range, h('span', {}, _t('☀️ Plus clair'))),
    h('p', { class: 'muted', style: 'font-size:12px;margin:6px 0 0' }, _t('🌗 En mode sombre, le fond est aussi un peu assombri tout seul, pour ne pas éblouir le soir.')));
}

function galleryRow(c) {
  return h('button', { type: 'button', class: 'sheet-action', onclick: () => openGallery(c) }, _t('🗂️ Photos, vidéos et documents'));
}
async function openGallery(c) {
  gal = { c, items: [], done: false, tab: 'media', loading: true };
  modalRender = renderGallery;
  renderGallery();
  await loadGallery();
}
async function loadGallery() {
  const g = gal;
  if (!g) return;
  g.loading = true;
  if (modalRender === renderGallery) renderGallery();
  try {
    const d = await emit('media:list', { ...readTarget(g.c), before: g.items.at(-1)?.id });
    const fresh = d.messages.filter((m) => !isBlocked(m.from));
    // On attend un peu le déchiffrement (3 s maximum) ; la suite s'affiche dès qu'elle est prête
    const all = Promise.all(fresh.map((m) => ensurePlain(m)));
    await Promise.race([all, new Promise((r) => setTimeout(r, 3000))]);
    all.then(() => { if (gal === g && modalRender === renderGallery) renderGallery(); });
    g.items.push(...fresh);
    g.done = d.done;
  } catch (e) {
    toast(e.message);
    g.done = true;
  }
  g.loading = false;
  if (gal === g && modalRender === renderGallery) renderGallery();
}
// Aller au message dans la discussion
async function galleryJump(m) {
  const key = gal.c.key;
  closeModal();
  if (state.active?.key !== key) await openChat(key);
  jumpToMessage(m.id);
}
function renderGallery() {
  const g = gal;
  if (!g) return closeModal();
  const entries = g.items.map((m) => ({ m, p: plain(m) }));
  const media = entries.filter(({ m, p }) => p.image || p.video || (p.pending && m.kind !== 'file'));
  const docs = entries.filter(({ m, p }) => p.file || (p.pending && m.kind === 'file'));
  const tab = (id, label, n) => h('button', {
    type: 'button', class: 'gal-tab' + (g.tab === id ? ' active' : ''),
    onclick: () => { g.tab = id; renderGallery(); },
  }, `${label} (${n})`);
  let body;
  if (g.tab === 'media') {
    body = media.length
      ? h('div', { class: 'gal-grid' }, ...media.map(({ m, p }) => h('button', {
        type: 'button', class: 'gal-tile', title: `${memberName(g.c, m.from)} · ${shortTime(m.at)}`, onclick: () => galleryJump(m),
      },
      p.pending ? h('span', { class: 'gal-wait' }, '🔒')
        : p.video ? [p.video.th ? h('img', { src: p.video.th, alt: '' }) : null, h('span', { class: 'gal-badge' }, `▶ ${fmtDuration(p.video.d)}`)]
          : h('img', { src: p.image, alt: _t('Photo') }))))
      : h('p', { class: 'placeholder' }, g.loading ? _t('Chargement…') : _t('Aucune photo ni vidéo dans cette discussion.'));
  } else {
    body = docs.length
      ? h('div', { class: 'gal-docs' }, ...docs.map(({ m, p }) => h('div', { class: 'gal-doc' },
        p.pending ? h('div', { class: 'doc-card' }, h('span', { class: 'doc-icon' }, '🔒'), h('div', { class: 'doc-body' }, _t('Déchiffrement…'))) : fileBubble(p.file),
        h('div', { class: 'gal-doc-meta' }, `${memberName(g.c, m.from)} · ${shortTime(m.at)} · `,
          h('button', { type: 'button', class: 'gal-link', onclick: () => galleryJump(m) }, _t('Voir dans la discussion'))))))
      : h('p', { class: 'placeholder' }, g.loading ? _t('Chargement…') : _t('Aucun document dans cette discussion.'));
  }
  showModal('🗂️ ' + convName(g.c), [
    h('div', { class: 'gal-tabs' }, tab('media', _t('Photos et vidéos'), media.length), tab('docs', _t('Documents'), docs.length)),
    body,
    !g.done && !g.loading ? h('button', { type: 'button', class: 'poll-more gal-more', onclick: loadGallery }, _t('Afficher plus')) : null,
    g.loading && g.items.length ? h('p', { class: 'placeholder' }, _t('Chargement…')) : null,
  ]);
}

// ---------- Messages favoris ⭐ ----------
// Liste personnelle, partagée entre mes appareils. Le serveur sait quels messages sont en favoris, pas ce qu'ils contiennent.
const isStarred = (id) => !!state.starred?.[id];
async function starMessage(id, starred) {
  try {
    const d = await emit('message:star', { id, starred });
    onStars(d.starred);
    toast(starred ? _t('⭐ Ajouté aux favoris') : _t('Retiré des favoris'));
  } catch (e) {
    toast(e.message);
  }
}
function onStars(starred) {
  state.starred = starred || {};
  if (state.active) renderMessages(false);
  if (modalRender === renderStarred) loadStarred();
}
let starredItems = [];
async function openStarred() {
  modalRender = renderStarred;
  starredItems = null;
  renderStarred();
  await loadStarred();
}
async function loadStarred() {
  try {
    const { items } = await emit('stars:list');
    // Déchiffrés avant l'affichage (3 s maximum : la liste s'affiche quand même)
    await Promise.race([Promise.all(items.map((x) => ensurePlain(x.message))), new Promise((r) => setTimeout(r, 3000))]);
    starredItems = items;
  } catch (e) {
    starredItems = [];
    toast(e.message);
  }
  if (modalRender === renderStarred) renderStarred();
}
function starKey(m) {
  return m.group ? 'g:' + m.group : 'u:' + (m.from === state.me.id ? m.to : m.from);
}
function renderStarred() {
  if (!starredItems) return showModal(_t('⭐ Messages favoris'), [h('p', { class: 'placeholder' }, _t('Chargement…'))]);
  if (!starredItems.length) {
    return showModal(_t('⭐ Messages favoris'), [h('p', { class: 'placeholder' },
      _t('Aucun message favori pour le moment. Appui long (ou clic droit) sur un message → « ⭐ Ajouter aux favoris » pour le retrouver ici.'))]);
  }
  const rows = starredItems.map(({ message: m }) => {
    const key = starKey(m);
    const c = convByKey(key);
    const p = plain(m);
    const who = m.from === state.me.id ? _t('Toi') : c ? memberName(c, m.from) : _t('Ancien contact');
    const where = !c ? _t('Ancienne discussion') : isGroup(c) ? `${who} · ${convName(c)}` : who;
    const text = p.pending ? _t('🔒 Déchiffrement…') : p.error ? '🔒 ' + p.error : plainLabel(p);
    return h('div', { class: 'star-item' },
      h('button', {
        type: 'button', class: 'star-open', disabled: !c, title: c ? _t('Aller au message') : '',
        onclick: async () => {
          closeModal();
          if (state.active?.key !== key) await openChat(key);
          jumpToMessage(m.id);
        },
      },
      h('div', { class: 'star-head' }, h('span', { class: 'star-where' }, where), h('span', { class: 'star-date' }, shortTime(m.at))),
      h('div', { class: 'star-text' }, shorten(text, 200))),
      h('button', { type: 'button', class: 'icon-btn small star-remove', title: _t('Retirer des favoris'), onclick: () => starMessage(m.id, false) }, '✕'));
  });
  showModal(_t('⭐ Messages favoris'), [...rows, h('p', { class: 'note' }, _t('Touche un message pour y aller dans sa discussion.'))]);
}

// ---------- Messages épinglés ----------
// Jusqu'à 3 par discussion. Le serveur sait quels messages sont épinglés, pas ce qu'ils contiennent.
let pins = []; // [{ message, by, at }] de la discussion ouverte, du plus récent au plus ancien
let pinIndex = 0; // épingle affichée dans la barre
let pinsLoad = 0;
const isPinned = (id) => pins.some((p) => p.message.id === id);

async function loadPins() {
  const c = state.active;
  if (!c) return;
  const n = ++pinsLoad;
  try {
    const d = await emit('pins:get', readTarget(c));
    if (n !== pinsLoad || state.active?.key !== c.key) return;
    // Nouvelle épingle : on la montre ; sinon on garde celle qui était affichée
    const current = pins[pinIndex]?.message.id;
    const added = d.pins.some((p) => !isPinned(p.message.id));
    pins = d.pins;
    const i = pins.findIndex((p) => p.message.id === current);
    pinIndex = !added && i >= 0 ? i : 0;
    renderPinBar();
    renderMessages(false);
  } catch { /* la barre reste telle quelle */ }
}

function renderPinBar() {
  const bar = $('#pinBar');
  const c = state.active;
  if (!c || !pins.length) { bar.classList.add('hidden'); bar.replaceChildren(); return; }
  if (pinIndex >= pins.length) pinIndex = 0;
  const pin = pins[pinIndex];
  const m = pin.message;
  const p = plain(m);
  const label = p.pending ? _t('🔒 Déchiffrement…') : p.error ? _t('🔒 Message chiffré') : plainLabel(p);
  const canUnpin = !isGroup(c) || c.admins?.includes(state.me.id);
  bar.replaceChildren(
    h('button', {
      type: 'button', class: 'pin-main', title: pins.length > 1 ? _t('Voir ce message (clique encore pour le suivant)') : _t('Voir ce message'),
      onclick: () => {
        jumpToMessage(m.id);
        if (pins.length > 1) { pinIndex = (pinIndex + 1) % pins.length; renderPinBar(); }
      },
    },
    h('span', { class: 'pin-icon' }, '📌'),
    h('span', { class: 'pin-body' },
      h('span', { class: 'pin-title' }, pins.length > 1 ? _tr`Message épinglé ${pinIndex + 1}/${pins.length}` : _t('Message épinglé')),
      h('span', { class: 'pin-text' }, `${memberName(c, m.from)} : ${shorten(label)}`))),
    canUnpin ? h('button', { type: 'button', class: 'pin-close', title: _t('Désépingler'), onclick: () => pinMessage(m, false) }, '✕') : null,
  );
  bar.classList.remove('hidden');
}

// ---------- Historique plus ancien et recherche ----------
// Seuls les 200 derniers messages sont chargés à l'ouverture. Les plus anciens sont demandés page par page
// et gardés dans hist.older (tous plus anciens que state.messages[0]).
// La recherche se fait sur l'appareil : le serveur ne peut pas lire les messages chiffrés.
let hist = { key: null, older: [], done: false, loading: null };
const searchText = new Map(); // id → texte déchiffré (sans pièce jointe) des messages pas encore affichés
const searchFile = new Map(); // id → { n, m, s } : nom, type et taille d'un document (sans le télécharger)

function resetHistory() {
  hist = { key: state.active?.key || null, older: [], done: false, loading: null };
}
function fetchOlder() {
  const c = state.active;
  if (!c || hist.done) return Promise.resolve(false);
  if (hist.key !== c.key) resetHistory();
  const h0 = hist;
  return (h0.loading ??= (async () => {
    try {
      const first = h0.older[0] || state.messages[0];
      if (!first) { h0.done = true; return false; }
      const d = await emit('messages:older', { ...readTarget(c), before: first.id, at: first.at, limit: 300 });
      if (hist !== h0) return false;
      h0.older = [...d.messages, ...h0.older];
      h0.done = d.done;
      return d.messages.length > 0;
    } finally { h0.loading = null; }
  })());
}
// Charge l'historique jusqu'au message id et l'ajoute à la discussion affichée
async function loadUntil(id) {
  const key = state.active?.key;
  for (let i = 0; i < 100; i++) {
    if (state.active?.key !== key) return false;
    const at = hist.key === key ? hist.older.findIndex((m) => m.id === id) : -1;
    if (at >= 0) {
      // On déchiffre d'abord (3 s max) pour n'afficher qu'une fois : un nouvel affichage interromprait le défilement
      const add = hist.older.slice(at);
      await Promise.race([Promise.all(add.map((m) => ensurePlain(m))), new Promise((r) => setTimeout(r, 3000))]);
      if (state.active?.key !== key || hist.older[at]?.id !== id) continue;
      state.messages = [...add, ...state.messages];
      hist.older = hist.older.slice(0, at);
      renderMessages(false);
      return true;
    }
    if (hist.key === key && hist.done) return false;
    if (!(await fetchOlder()) && hist.done) return false;
  }
  return false;
}

const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const msgSearch = { open: false, q: '', ids: [], i: -1, run: 0, busy: false };

function searchableText(m, loaded) {
  if (m.deleted || m.system || isBlocked(m.from) || (m.expiresAt && m.expiresAt <= Date.now())) return '';
  if (!m.enc) return m.text || '';
  if (loaded) { const p = plain(m); return p.pending || p.error ? searchText.get(m.id) || '' : p.text || ''; }
  return searchText.get(m.id) || '';
}
async function decryptTexts(list) {
  const todo = list.filter((m) => m.enc && !m.deleted && !searchText.has(m.id));
  for (let i = 0; i < todo.length; i += 50) {
    await Promise.all(todo.slice(i, i + 50).map((m) => decryptMessage(m, true)
      .then(async (r) => {
        if (r.file) searchFile.set(m.id, r.file); // 📄 nom du document, pour la recherche
        searchText.set(m.id, (await editedText(m)) ?? r.text ?? '');
      }, () => searchText.set(m.id, ''))));
  }
}
function collectMatches() {
  const q = fold(msgSearch.q.trim());
  if (!q) return [];
  const all = [...(hist.key === state.active?.key ? hist.older.map((m) => [m, false]) : []), ...state.messages.map((m) => [m, true])];
  return all.filter(([m, loaded]) => fold(searchableText(m, loaded)).includes(q)).map(([m]) => m.id);
}
function updateMatches(keepCurrent) {
  const cur = msgSearch.ids[msgSearch.i];
  msgSearch.ids = collectMatches();
  const i = keepCurrent ? msgSearch.ids.indexOf(cur) : -1;
  msgSearch.i = i >= 0 ? i : msgSearch.ids.length - 1; // par défaut : le résultat le plus récent
}
function renderSearchCount() {
  const n = msgSearch.ids.length;
  $('#msgSearchCount').textContent = !msgSearch.q.trim() ? ''
    : n ? `${msgSearch.i + 1} sur ${n}${msgSearch.busy ? '…' : ''}` : msgSearch.busy ? _t('Recherche…') : _t('Aucun résultat');
  $('#msgSearchUp').disabled = msgSearch.i <= 0;
  $('#msgSearchDown').disabled = msgSearch.i < 0 || msgSearch.i >= n - 1;
}
async function runMsgSearch() {
  const run = ++msgSearch.run;
  const c = state.active;
  if (!c) return;
  msgSearch.q = $('#msgSearchInput').value;
  renderMessages(false); // surlignage
  if (!msgSearch.q.trim()) { msgSearch.ids = []; msgSearch.i = -1; msgSearch.busy = false; renderSearchCount(); return; }
  msgSearch.busy = true;
  await Promise.all(state.messages.map((m) => ensurePlain(m)));
  await decryptTexts(hist.key === c.key ? hist.older : []);
  if (run !== msgSearch.run) return;
  updateMatches(false);
  renderSearchCount();
  if (msgSearch.i >= 0) jumpToMessage(msgSearch.ids[msgSearch.i]);
  // Puis les messages plus anciens, page par page
  while (run === msgSearch.run && state.active === c && !hist.done) {
    try { await fetchOlder(); } catch (e) { toast(e.message); break; }
    await decryptTexts(hist.older);
    if (run !== msgSearch.run) return;
    const had = msgSearch.ids.length;
    updateMatches(true);
    if (!had && msgSearch.ids.length) jumpToMessage(msgSearch.ids[msgSearch.i]);
    renderSearchCount();
  }
  if (run !== msgSearch.run) return;
  msgSearch.busy = false;
  renderSearchCount();
}
function moveSearch(step) {
  const i = msgSearch.i + step;
  if (i < 0 || i >= msgSearch.ids.length) return;
  msgSearch.i = i;
  renderSearchCount();
  jumpToMessage(msgSearch.ids[i]);
}
function openSearch() {
  if (!state.active) return;
  msgSearch.open = true;
  $('#msgSearchBar').classList.remove('hidden');
  $('#msgSearchInput').focus();
  $('#msgSearchInput').select();
}
function closeSearch() {
  if (!msgSearch.open && !msgSearch.q) return;
  msgSearch.run++;
  Object.assign(msgSearch, { open: false, q: '', ids: [], i: -1, busy: false });
  $('#msgSearchInput').value = '';
  $('#msgSearchCount').textContent = '';
  $('#msgSearchBar').classList.add('hidden');
  if (state.active) renderMessages(false);
}
// Texte d'une bulle avec les mots recherchés surlignés (sans tenir compte des accents ni des majuscules)
const highlight = (text) => highlightIn(text, msgSearch.open ? msgSearch.q : '');
function highlightIn(text, query) {
  const q = fold((query || '').trim());
  if (!q) return text;
  let folded = '';
  const pos = []; // position dans le texte d'origine de chaque caractère « plié »
  for (let i = 0; i < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(i));
    const fc = fold(ch);
    folded += fc;
    for (let k = 0; k < fc.length; k++) pos.push(i);
    i += ch.length;
  }
  pos.push(text.length);
  const out = [];
  let last = 0;
  for (let at = folded.indexOf(q); at >= 0; at = folded.indexOf(q, at + q.length)) {
    const s = pos[at], e = pos[at + q.length];
    if (s < last) continue;
    out.push(text.slice(last, s), h('mark', {}, text.slice(s, e)));
    last = e;
  }
  if (!out.length) return text;
  out.push(text.slice(last));
  return h('span', {}, out);
}
let msgSearchTimer = null;
$('#msgSearchBtn').onclick = () => (msgSearch.open ? closeSearch() : openSearch());
$('#msgSearchInput').addEventListener('input', () => { clearTimeout(msgSearchTimer); msgSearchTimer = setTimeout(runMsgSearch, 250); });
$('#msgSearchInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); moveSearch(e.shiftKey ? 1 : -1); }
  if (e.key === 'Escape') closeSearch();
});
$('#msgSearchUp').onclick = () => moveSearch(-1);
$('#msgSearchDown').onclick = () => moveSearch(1);
$('#msgSearchClose').onclick = closeSearch;

// ---------- 🔍 Chercher dans toutes les discussions ----------
// Les messages sont chiffrés : le serveur ne peut pas chercher. On charge l'historique de chaque discussion
// et on le déchiffre ici, sur l'appareil (une fois par ouverture de la recherche), puis on filtre à chaque lettre.
const GS_MAX_RESULTS = 100;
const GS_MAX_PER_CONV = 5000; // messages lus au maximum par discussion
function openGlobalSearch() {
  modalRender = null;
  gs = { q: '', kind: 'all', index: new Map(), done: false, scanned: 0, total: 0, run: 0, timer: null };
  const input = h('input', { type: 'search', class: 'gs-input', id: 'gsInput', placeholder: _t('Un mot, un prénom, un nom de fichier…'), autocomplete: 'off', enterkeyhint: 'search' });
  const results = h('div', { class: 'gs-results', id: 'gsResults' });
  input.addEventListener('input', () => { clearTimeout(gs.timer); gs.timer = setTimeout(() => { gs.q = input.value; renderGlobalResults(); }, 200); });
  // Filtres : tout, seulement les documents (📄), seulement les messages avec un lien (🔗)
  const tabs = h('div', { class: 'gs-tabs', role: 'tablist' }, ...GS_KINDS.map(([kind, label]) => h('button', {
    type: 'button', class: 'chip gs-tab' + (kind === 'all' ? ' on' : ''), 'data-kind': kind, role: 'tab',
    onclick: (e) => {
      gs.kind = kind;
      gs.q = input.value; // sans attendre la fin de la frappe
      tabs.querySelectorAll('.gs-tab').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
      renderGlobalResults();
      input.focus();
    },
  }, label)));
  showModal(_t('🔍 Chercher dans les discussions'), [input, tabs, h('p', { class: 'gs-status', id: 'gsStatus' }), results]);
  $('#modalCard').classList.add('gs-card');
  input.focus();
  buildGlobalIndex(gs);
}
// Charge et déchiffre l'historique de toutes les discussions, la plus récente d'abord
async function buildGlobalIndex(s) {
  const convs = conversations().slice().sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0));
  s.total = convs.length;
  for (const c of convs) {
    if (gs !== s) return; // recherche fermée
    try {
      const target = readTarget(c);
      const first = await emit('messages:get', target);
      let msgs = first.messages;
      await decryptTexts(msgs);
      s.index.set(c.key, { c, msgs });
      if (gs === s) renderGlobalResults();
      let done = msgs.length < 200;
      while (!done && gs === s && msgs.length < GS_MAX_PER_CONV) {
        const d = await emit('messages:older', { ...target, before: msgs[0].id, at: msgs[0].at, limit: 300 });
        await decryptTexts(d.messages);
        msgs = [...d.messages, ...msgs];
        s.index.set(c.key, { c, msgs });
        done = d.done || !d.messages.length;
        if (gs === s) renderGlobalResults();
      }
    } catch (e) {
      if (gs === s && !socket?.connected) { s.error = _t('Pas de connexion : résultats incomplets'); break; }
      // une discussion illisible (quittée entre-temps…) ne bloque pas les autres
    }
    s.scanned++;
    if (gs === s) renderGlobalStatus();
  }
  s.done = true;
  if (gs === s) renderGlobalResults();
}
function renderGlobalStatus() {
  const el = $('#gsStatus');
  if (!el || !gs) return;
  el.textContent = gs.error || (gs.done ? '' : _tr`Recherche dans tes discussions… (${gs.scanned}/${gs.total})`);
}
// Extrait autour du mot trouvé, pour les longs messages
function gsSnippet(text, q) {
  const one = text.replace(/\s+/g, ' ').trim();
  const at = fold(one).indexOf(fold(q.trim()));
  if (one.length <= 90 || at < 40) return one.length > 90 ? one.slice(0, 90) + '…' : one;
  let start = Math.max(0, at - 30);
  let end = Math.min(one.length, start + 90);
  // Couper entre deux mots plutôt qu'au milieu d'un mot
  const sp = one.indexOf(' ', start);
  if (sp >= 0 && sp < at) start = sp + 1;
  const ep = one.lastIndexOf(' ', end);
  if (end < one.length && ep > at + q.trim().length) end = ep;
  return '…' + one.slice(start, end) + (end < one.length ? '…' : '');
}
const GS_KINDS = [['all', _t('Tout')], ['docs', _t('📄 Documents')], ['links', _t('🔗 Liens')]];
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+[^\s<>"'.,;:!?)\]]/gi;
const GS_WORDS = { // [un, plusieurs, aucun]
  all: [_t('message trouvé'), _t('messages trouvés'), _t('Aucun message trouvé')],
  docs: ['document', 'documents', _t('Aucun document')],
  links: ['lien', 'liens', _t('Aucun lien')],
};
function renderGlobalResults() {
  const box = $('#gsResults');
  if (!box || !gs) return;
  renderGlobalStatus();
  const q = fold(gs.q.trim());
  const kind = gs.kind;
  if (!q && kind === 'all') {
    box.replaceChildren(h('p', { class: 'placeholder' }, _t('Écris un mot pour le retrouver dans toutes tes discussions : messages, noms de documents et liens. Tout est cherché sur ton téléphone : les messages restent chiffrés.')));
    return;
  }
  const now = Date.now();
  const found = [];
  for (const { c, msgs } of gs.index.values()) {
    for (const m of msgs) {
      if (m.deleted || m.system || isBlocked(m.from) || (m.expiresAt && m.expiresAt <= now)) continue;
      const text = m.enc ? searchText.get(m.id) || '' : m.text || '';
      const file = searchFile.get(m.id);
      const inText = !!q && fold(text).includes(q);
      if (kind === 'docs') {
        if (file && (!q || inText || fold(file.n).includes(q))) found.push({ c, m, text, file, inText });
      } else if (kind === 'links') {
        const links = text.match(URL_RE);
        if (links && (!q || inText)) found.push({ c, m, text, links, inText });
      } else if (inText || (file && fold(file.n).includes(q))) {
        found.push({ c, m, text, file, inText });
      }
    }
  }
  found.sort((x, y) => y.m.at - x.m.at); // les plus récents d'abord
  const rows = found.slice(0, GS_MAX_RESULTS).map((r) => {
    const { c, m } = r;
    const who = m.from === state.me.id ? _t('Toi : ') : isGroup(c) ? `${memberName(c, m.from)} : ` : '';
    let line;
    if (r.links) { // 🔗 les liens du message (ceux qui contiennent le mot d'abord)
      const shown = q ? [...r.links].sort((x, y) => fold(y).includes(q) - fold(x).includes(q)) : r.links;
      line = h('div', { class: 'gs-text gs-link' }, '🔗 ', highlightIn(shown.slice(0, 2).join('  ·  '), gs.q));
    } else if (r.file && (kind === 'docs' || !r.inText || fold(r.file.n).includes(q))) { // 📄 le document (nom surligné), puis sa légende
      line = h('div', { class: 'gs-text' }, `${fileIcon(r.file.n)} `, highlightIn(r.file.n, gs.q),
        r.file.s ? h('span', { class: 'gs-size' }, ` · ${fmtSize(r.file.s)}`) : null, r.text ? h('span', { class: 'gs-caption' }, ' — ', highlightIn(gsSnippet(r.text, gs.q), gs.q)) : null);
    } else {
      line = h('div', { class: 'gs-text' }, who, highlightIn(gsSnippet(r.text, gs.q), gs.q));
    }
    return h('button', { type: 'button', class: 'row gs-row', 'data-id': m.id, onclick: () => openGlobalResult(c, m, r.inText) },
      convAvatar(c, 40),
      h('div', { class: 'body' },
        h('div', { class: 'top' }, h('span', { class: 'name' }, convName(c)), h('span', { class: 'time' }, shortTime(m.at))),
        line));
  });
  const n = found.length;
  const [one, many, none] = GS_WORDS[kind];
  box.replaceChildren(
    h('p', { class: 'gs-count' }, n ? `${n > GS_MAX_RESULTS ? _tr`${GS_MAX_RESULTS} plus récents sur ${n}` : n} ${n > 1 ? many : one}` : gs.done ? none : _t('Recherche…')),
    ...rows);
}
// Ouvre la discussion du résultat et montre le message (en remontant l'historique si besoin).
// Si le mot est dans le texte, il est aussi surligné dans la discussion.
async function openGlobalResult(c, m, inText = true) {
  const q = gs?.q || '';
  closeModal();
  gs = null;
  await openChat(c.key);
  if (state.active?.key !== c.key) return;
  if (!q.trim() || !inText) return jumpToMessage(m.id); // document trouvé par son nom, ou liste des liens
  // Mots surlignés dans la discussion (barre 🔍 de la discussion ouverte, placée sur CE message)
  openSearch();
  $('#msgSearchInput').value = q;
  msgSearch.q = q;
  renderMessages(false);
  await jumpToMessage(m.id);
  if (state.active?.key !== c.key) return;
  await Promise.all(state.messages.map((x) => ensurePlain(x)));
  await decryptTexts(hist.key === c.key ? hist.older : []);
  if (state.active?.key !== c.key || msgSearch.q !== q) return;
  updateMatches(false);
  const i = msgSearch.ids.indexOf(m.id);
  if (i >= 0) msgSearch.i = i;
  renderSearchCount();
}
$('#globalSearchBtn').onclick = openGlobalSearch;

async function pinMessage(m, pin) {
  try {
    await emit('message:pin', { id: m.id, pin });
    closeModal();
    toast(pin ? _t('Message épinglé') : _t('Message désépinglé'));
    loadPins();
  } catch (e) {
    toast(e.message);
  }
}

// ---------- Suppression des messages ----------
const DELETE_FOR_ALL_DELAY = 48 * 3600 * 1000; // comme sur le serveur
const deletedLabel = (m) => (m.from === state.me.id ? _t('🚫 Tu as supprimé ce message')
  : m.deletedBy ? _t('🚫 Supprimé par un administrateur') : _t('🚫 Ce message a été supprimé'));

// Appui long (téléphone), clic droit ou bouton ⌄ (ordinateur) sur une bulle : menu du message
let menuFor = null; // message dont le menu est ouvert
function withActions(el, m) {
  el.dataset.id = m.id;
  let timer = null;
  let start = null;
  const cancel = () => { clearTimeout(timer); timer = null; };
  let pressedAt = 0; // appui long sur CETTE bulle
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); pressedAt = Date.now(); openMessageActions(m); });
  // Glisser vers la droite (téléphone) : répondre
  let swipe = 0;
  let swipedAt = 0;
  const resetSwipe = () => { swipe = 0; el.style.transform = ''; el.classList.remove('swiping'); };
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    start = [e.clientX, e.clientY];
    swipe = 0;
    timer = setTimeout(() => { timer = null; pressedAt = Date.now(); openMessageActions(m); }, 550);
  });
  el.addEventListener('pointermove', (e) => {
    if (!start || e.pointerType === 'mouse') return;
    if (pinch) { cancel(); resetSwipe(); start = null; return; } // 🔍 zoom à deux doigts : ni menu ni « répondre »
    const dx = e.clientX - start[0];
    const dy = e.clientY - start[1];
    if (timer && Math.hypot(dx, dy) > 10) cancel();
    if (!m.deleted && !m.system && dx > 0 && Math.abs(dy) < 30 && Math.abs(dx) > Math.abs(dy)) {
      swipe = Math.min(dx, 90);
      el.classList.add('swiping');
      el.style.transform = `translateX(${swipe}px)`;
    }
  });
  const end = () => {
    cancel();
    if (swipe >= 60) startReply(m);
    if (swipe) { swipedAt = Date.now(); resetSwipe(); }
    start = null;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', () => { cancel(); resetSwipe(); start = null; });
  // Le relâchement après un appui long ne doit pas aussi ouvrir la photo ou lancer la vidéo
  el.addEventListener('click', (e) => { if (Date.now() - pressedAt < 800 || Date.now() - swipedAt < 400) { e.stopPropagation(); e.preventDefault(); } }, true);
  el.append(h('button', { type: 'button', class: 'msg-menu', title: _t('Options du message'), onclick: (e) => { e.stopPropagation(); openMessageActions(m); } }, '⌄'));
  return el;
}

function openMessageActions(m) {
  // Sur Android, un appui long déclenche aussi « clic droit » : on n'ouvre pas deux fois le même menu
  if (menuFor === m.id && !$('#modal').classList.contains('hidden')) return;
  menuFor = m.id;
  const c = state.active;
  if (!c) return;
  modalRender = null;
  const p = plain(m);
  const mine = m.from === state.me.id;
  const admin = isGroup(c) && c.admins?.includes(state.me.id);
  const canAll = !m.deleted && (admin || (mine && Date.now() - m.at <= DELETE_FOR_ALL_DELAY));
  const del = async (forEveryone) => {
    try {
      await emit('message:delete', { id: m.id, forEveryone });
      closeModal();
      if (!forEveryone) onHidden(m.id);
      toast(forEveryone ? _t('Message supprimé pour tout le monde') : _t('Message supprimé pour toi'));
    } catch (e) {
      toast(e.message);
    }
  };
  const actions = [];
  if (!m.deleted) {
    actions.push(h('button', { type: 'button', class: 'sheet-action', onclick: () => { closeModal(); startReply(m); } }, _t('↩️ Répondre')));
  }
  if (canForward(m, p)) {
    actions.push(h('button', { type: 'button', class: 'sheet-action', onclick: () => openForward(m) }, _t('➡️ Transférer')));
  }
  if (!m.deleted && !m.system && (!isGroup(c) || admin)) {
    const pinned = isPinned(m.id);
    actions.push(h('button', { type: 'button', class: 'sheet-action', onclick: () => pinMessage(m, !pinned) },
      pinned ? _t('📌 Désépingler') : _t('📌 Épingler')));
  }
  if (!m.deleted && !m.system) {
    const starred = isStarred(m.id);
    actions.push(h('button', { type: 'button', class: 'sheet-action', onclick: () => { closeModal(); starMessage(m.id, !starred); } },
      starred ? _t('⭐ Retirer des favoris') : _t('⭐ Ajouter aux favoris')));
  }
  if (mine && !m.deleted && !m.system) {
    actions.push(h('button', { type: 'button', class: 'sheet-action', onclick: () => openMessageInfo(m) }, isGroup(c) ? _t('ℹ️ Infos (vu par…)') : _t('ℹ️ Infos')));
  }
  if (canEdit(m, p)) {
    actions.push(h('button', { type: 'button', class: 'sheet-action', onclick: () => openEdit(m) }, _t('✏️ Modifier')));
  }
  if (p.text && !m.deleted && !m.system && canSpeak()) {
    actions.push(h('button', { type: 'button', class: 'sheet-action', id: 'msgSpeak', onclick: () => { closeModal(); speakMessage(m); } }, _t('🔊 Lire à voix haute')));
  }
  if (p.text && !m.deleted && navigator.clipboard) {
    actions.push(h('button', {
      type: 'button', class: 'sheet-action',
      onclick: () => navigator.clipboard.writeText(p.text).then(() => { closeModal(); toast(_t('Texte copié')); }, () => toast(_t('Copie impossible'))),
    }, _t('📋 Copier le texte')));
  }
  actions.push(h('button', { type: 'button', class: 'sheet-action danger', onclick: () => del(false) }, _t('🗑️ Supprimer pour moi')));
  if (canAll) {
    actions.push(h('button', { type: 'button', class: 'sheet-action danger', onclick: () => del(true) },
      mine ? _t('🗑️ Supprimer pour tout le monde') : _t('🗑️ Supprimer pour tout le monde (administrateur)')));
  }
  const summary = m.deleted ? deletedLabel(m) : p.pending || p.error ? _t('🔒 Message chiffré') : plainLabel(p);
  const note = !m.deleted && mine && !canAll
    ? _t('Ce message a plus de 48 h : il ne peut plus être supprimé pour tout le monde.')
    : canAll ? _t('« Pour tout le monde » : le message est effacé chez tous les participants et remplacé par « Ce message a été supprimé ».') : '';
  showModal(_t('Message'), [
    m.deleted ? null : reactionBar(m),
    h('p', { class: 'msg-summary' }, summary.length > 120 ? summary.slice(0, 120) + '…' : summary),
    ...actions,
    note ? h('p', { class: 'note' }, note) : null,
  ]);
}

// ---------- Messages éphémères ----------
// Réglage par discussion ; le serveur fixe l'échéance (expiresAt) de chaque nouveau message et l'efface à l'heure dite.
const DAY_MS = 24 * 3600 * 1000;
const EPHEMERAL_LABEL = { 0: _t('Désactivés'), [DAY_MS]: _t('24 heures'), [7 * DAY_MS]: _t('7 jours'), [90 * DAY_MS]: _t('90 jours') };

// Retire de l'écran les messages arrivés à échéance, sans attendre le serveur
let expiryTimer = null;
function scheduleExpiry() {
  clearTimeout(expiryTimer);
  const now = Date.now();
  const next = Math.min(...state.messages.map((m) => (m.expiresAt > now ? m.expiresAt : Infinity)));
  if (next === Infinity) return;
  expiryTimer = setTimeout(() => {
    if (!state.active) return;
    renderMessages(false);
    renderPinBar();
  }, Math.min(next - now + 50, DAY_MS));
}

function onExpired(ids) {
  ids.forEach(stopLiveWatch);
  const gone = new Set(ids);
  ids.forEach(forgetMessage);
  if (state.active) {
    const before = state.messages.length;
    state.messages = state.messages.filter((m) => !gone.has(m.id));
    hist.older = hist.older.filter((m) => !gone.has(m.id));
    if (pins.some((p) => gone.has(p.message.id))) loadPins();
    if (state.messages.length !== before) renderMessages(false);
  }
  // Le dernier message d'une discussion a disparu : on recharge les aperçus
  if ([...state.friends, ...state.groups].some((c) => gone.has(c.last?.id))) refresh().catch(() => {});
}

function ephemeralRow(c) {
  return h('button', { type: 'button', class: 'sheet-action', onclick: () => openEphemeral(c) },
    _tr`⏱️ Messages éphémères : ${EPHEMERAL_LABEL[c.ephemeral || 0] || _t('Activés')}`);
}

function openEphemeral(c) {
  modalRender = null;
  const canChange = !isGroup(c) || c.admins?.includes(state.me.id);
  const current = c.ephemeral || 0;
  const choose = async (d) => {
    if (d === current) return closeModal();
    try {
      await emit('conv:ephemeral', { ...readTarget(c), duration: d });
      closeModal();
      toast(d ? _tr`Messages éphémères : ${EPHEMERAL_LABEL[d]}` : _t('Messages éphémères désactivés'));
    } catch (e) {
      toast(e.message);
    }
  };
  const options = [0, DAY_MS, 7 * DAY_MS, 90 * DAY_MS].map((d) => h('label', { class: 'row eph-option' + (canChange ? '' : ' disabled') },
    h('input', { type: 'radio', name: 'eph', checked: d === current, disabled: !canChange, onchange: () => choose(d) }),
    h('div', { class: 'body' }, h('div', { class: 'name' }, EPHEMERAL_LABEL[d]))));
  showModal(_t('Messages éphémères'), [
    h('p', { class: 'note' }, _t('Quand ils sont activés, les nouveaux messages de cette discussion disparaissent pour tout le monde après la durée choisie, et sont effacés du serveur. Les messages déjà envoyés ne changent pas.')),
    ...options,
    h('p', { class: 'note' }, canChange
      ? (isGroup(c) ? _t('Tous les membres seront prévenus dans la discussion.') : _t('Ton ami(e) sera prévenu(e) dans la discussion et pourra aussi changer ce réglage.'))
        + _t(' Attention : quelqu\'un peut toujours faire une capture d\'écran ou copier un message avant qu\'il disparaisse.')
      : _t('Dans un groupe, seuls les administrateurs peuvent changer ce réglage.')),
  ]);
}

// ---------- Sourdine (réglage personnel, gardé sur le serveur pour couper aussi les notifications push) ----------
const MUTE_CHOICES = [[8 * 3600 * 1000, _t('8 heures')], [7 * DAY_MS, _t('1 semaine')], ['always', _t('Toujours')]];
function isMutedConv(c) {
  const v = state.muted?.[c?.key];
  return v === -1 || v > Date.now();
}
function muteLabel(c) {
  const v = state.muted?.[c.key];
  if (v === -1) return 'toujours';
  return _t('jusqu\'au ') + new Date(v).toLocaleString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
async function setMute(c, duration) {
  try {
    const d = await emit('conv:mute', { ...readTarget(c), duration });
    onMutes(d.muted);
    closeModal();
    toast(duration ? _tr`🔕 ${convName(c)} : en sourdine` : _tr`🔔 Notifications réactivées pour ${convName(c)}`);
  } catch (e) {
    toast(e.message);
  }
}
function onMutes(muted) {
  state.muted = muted || {};
  renderChats();
  if (state.active) renderChatHead();
  if (modalRender) modalRender();
}
function muteRow(c) {
  return isMutedConv(c)
    ? h('button', { type: 'button', class: 'sheet-action', onclick: () => setMute(c, 0) }, _tr`🔔 Réactiver les notifications (en sourdine ${muteLabel(c)})`)
    : h('button', { type: 'button', class: 'sheet-action', onclick: () => openMute(c) }, _t('🔕 Mettre en sourdine'));
}
function openMute(c) {
  modalRender = null;
  showModal(_t('Mettre en sourdine'), [
    h('p', { class: 'note' }, _tr`Tu ne recevras plus de notifications pour « ${convName(c)} ». Les messages arrivent quand même, et ${isGroup(c) ? _t('les membres ne sont pas prévenus') : _t('la personne n\'est pas prévenue')}.`),
    ...MUTE_CHOICES.map(([d, label]) => h('button', { type: 'button', class: 'sheet-action', onclick: () => setMute(c, d) }, label)),
  ]);
}

// ---------- Infos du message : qui l'a lu, et quand ----------
let infoFor = null; // id du message dont les infos sont affichées
const when = (t) => `${dayLabel(t).replace(/^./, (x) => x.toLowerCase())} à ${hhmm(t)}`;
// Membres concernés par un message de groupe : présents à l'envoi, sauf l'auteur
const readersOf = (c, m) => c.members.filter((u) => u.id !== m.from && (c.joined[u.id] || 0) <= m.at);
function tickTitle(c, m, read) {
  if (!isGroup(c)) return read ? _t('Vu') : _t('Envoyé');
  const all = readersOf(c, m);
  const n = all.filter((u) => m.readBy.includes(u.id)).length;
  return read ? _t('Vu par tous') : n ? _tr`Vu par ${n} sur ${all.length}` : _t('Envoyé');
}
function openMessageInfo(m) {
  infoFor = m.id;
  modalRender = () => renderMessageInfo(m.id);
  modalRender();
}
function renderMessageInfo(id) {
  const c = state.active;
  const m = state.messages.find((x) => x.id === id);
  if (!c || !m || m.deleted) { infoFor = null; return closeModal(); }
  const p = plain(m);
  const summary = p.pending || p.error ? _t('🔒 Message chiffré') : plainLabel(p);
  const body = [
    h('p', { class: 'msg-summary' }, summary.length > 120 ? summary.slice(0, 120) + '…' : summary),
    h('div', { class: 'info-line' }, h('span', {}, _t('✓ Envoyé')), h('span', { class: 'muted' }, when(m.at))),
  ];
  if (!isGroup(c)) {
    body.push(h('div', { class: 'info-line' }, h('span', { class: m.readAt ? 'read-label' : '' }, _t('✓✓ Lu')),
      h('span', { class: 'muted' }, m.readAt ? when(m.readAt) : _t('pas encore'))));
  } else {
    const all = readersOf(c, m);
    const read = all.filter((u) => m.readBy.includes(u.id))
      .sort((a, b) => (m.readTimes?.[a.id] || 0) - (m.readTimes?.[b.id] || 0));
    const unread = all.filter((u) => !m.readBy.includes(u.id)).sort(byName);
    const row = (u, sub) => h('div', { class: 'row' }, avatar(u, 36),
      h('div', { class: 'body' }, h('div', { class: 'name' }, u.username), sub ? h('div', { class: 'preview' }, sub) : null));
    body.push(h('h3', { class: 'read-label' }, _tr`✓✓ Lu par ${read.length}`));
    if (read.length) body.push(...read.map((u) => row(u, m.readTimes?.[u.id] ? when(m.readTimes[u.id]) : _t('Lu'))));
    else body.push(h('p', { class: 'note' }, _t('Personne n\'a encore lu ce message.')));
    if (unread.length) body.push(h('h3', {}, _tr`Pas encore lu (${unread.length})`), ...unread.map((u) => row(u, null)));
    if (!all.length) body.push(h('p', { class: 'note' }, _t('Il n\'y avait personne d\'autre dans le groupe à l\'envoi.')));
  }
  showModal(_t('Infos du message'), body);
}

// ---------- Mentions @ dans les groupes ----------
// Pseudos : lettres, chiffres, _ . - (3 à 20 caractères). « @bob. » en fin de phrase vise bien bob.
const MENTION_RE = /(^|[^\p{L}0-9_.@-])@([\p{L}0-9_.-]{1,20})/gu;
function findMentions(c, text) {
  if (!isGroup(c) || !text) return [];
  const out = [];
  for (const mt of text.matchAll(MENTION_RE)) {
    let name = mt[2];
    let user = null;
    for (;;) {
      user = c.members.find((u) => u.username.toLowerCase() === name.toLowerCase());
      if (user || name.length <= 3 || !/[.-]$/.test(name)) break;
      name = name.slice(0, -1); // ponctuation collée au pseudo
    }
    if (!user) continue;
    const start = mt.index + mt[1].length;
    out.push({ start, end: start + 1 + name.length, user });
  }
  return out;
}
// Texte d'une bulle : mentions en couleur (cliquables) + surlignage de la recherche
function richText(c, text) {
  const found = findMentions(c, text);
  if (!found.length) return highlight(text);
  const parts = [];
  let last = 0;
  for (const { start, end, user } of found) {
    if (start > last) parts.push(highlight(text.slice(last, start)));
    const me = user.id === state.me.id;
    parts.push(h('span', {
      class: 'mention' + (me ? ' mention-me' : ''), title: me ? _t('Toi') : user.username,
      onclick: (e) => { e.stopPropagation(); if (!me) openUserSheet(user, c.id); },
    }, text.slice(start, end)));
    last = end;
  }
  if (last < text.length) parts.push(highlight(text.slice(last)));
  return h('span', {}, parts);
}

// Suggestions pendant la frappe : « @ » puis le début d'un pseudo
const mentionPick = { list: [], i: 0, start: -1, q: null };
function hideMentionBox() {
  mentionPick.list = [];
  mentionPick.q = null;
  $('#mentionBox').classList.add('hidden');
}
function updateMentionBox() {
  const c = state.active;
  const input = $('#msgInput');
  if (!c || !isGroup(c) || rec) return hideMentionBox();
  const caret = input.selectionStart ?? input.value.length;
  const mt = input.value.slice(0, caret).match(/(^|[^\p{L}0-9_.@-])@([\p{L}0-9_.-]{0,20})$/u);
  if (!mt) return hideMentionBox();
  const q = fold(mt[2]);
  if (q !== mentionPick.q) mentionPick.i = 0;
  mentionPick.q = q;
  mentionPick.start = caret - mt[2].length - 1;
  mentionPick.list = c.members.filter((u) => u.id !== state.me.id && fold(u.username).startsWith(q)).sort(byName).slice(0, 6);
  if (!mentionPick.list.length) return hideMentionBox();
  mentionPick.i = Math.min(mentionPick.i, mentionPick.list.length - 1);
  $('#mentionBox').replaceChildren(...mentionPick.list.map((u, k) => h('button', {
    type: 'button', class: 'row mention-option' + (k === mentionPick.i ? ' active' : ''),
    onmousedown: (e) => e.preventDefault(), // garde le clavier ouvert
    onclick: () => pickMention(u),
  }, avatar(u, 28), h('div', { class: 'body' }, h('div', { class: 'name' }, u.username)))));
  $('#mentionBox').classList.remove('hidden');
}
function pickMention(u) {
  const input = $('#msgInput');
  const caret = input.selectionStart ?? input.value.length;
  const before = input.value.slice(0, mentionPick.start);
  const after = input.value.slice(caret).replace(/^\s+/, '');
  const ins = '@' + u.username + ' ';
  input.value = before + ins + after;
  const pos = before.length + ins.length;
  input.focus();
  input.setSelectionRange(pos, pos);
  saveActiveDraft();
  hideMentionBox();
  updateSendBtn();
}
$('#msgInput').addEventListener('input', updateMentionBox);
$('#msgInput').addEventListener('click', updateMentionBox);
$('#msgInput').addEventListener('blur', () => setTimeout(hideMentionBox, 150));
$('#msgInput').addEventListener('keydown', (e) => {
  if (!mentionPick.list.length) return;
  const n = mentionPick.list.length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    mentionPick.i = (mentionPick.i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
    updateMentionBox();
  } else if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault(); // choisit la personne au lieu d'envoyer
    pickMention(mentionPick.list[mentionPick.i]);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    hideMentionBox();
  }
});

// ---------- Archivage (réglage personnel, partagé entre mes appareils) ----------
const isArchived = (c) => !!state.archived?.[c?.key];
async function setArchived(c, archived) {
  try {
    const d = await emit('conv:archive', { ...readTarget(c), archived });
    onArchives(d.archived);
    closeModal();
    toast(archived ? _tr`🗄️ ${convName(c)} : discussion archivée` : _tr`📤 ${convName(c)} : de retour dans la liste`);
  } catch (e) {
    toast(e.message);
  }
}
function onArchives(archived) {
  state.archived = archived || {};
  renderChats();
  if (modalRender) modalRender();
}
const archiveRow = (c) => (isArchived(c)
  ? h('button', { type: 'button', class: 'sheet-action', onclick: () => setArchived(c, false) }, _t('📤 Désarchiver la discussion'))
  : h('button', { type: 'button', class: 'sheet-action', onclick: () => setArchived(c, true) }, _t('🗄️ Archiver la discussion')));

// ---------- ⭐ Favoris (réglage personnel, partagé entre mes appareils) ----------
const isFavorite = (c) => !!state.favorites?.[c?.key];
async function setFavorite(c, favorite) {
  try {
    const d = await emit('conv:favorite', { ...readTarget(c), favorite });
    onFavorites(d.favorites);
    closeModal();
    toast(favorite ? _tr`⭐ ${convName(c)} ajouté aux favoris` : _tr`${convName(c)} retiré des favoris`);
  } catch (e) {
    toast(e.message);
  }
}
function onFavorites(favorites) {
  state.favorites = favorites || {};
  renderChats();
  if (modalRender) modalRender();
}
const favoriteRow = (c) => h('button', { type: 'button', class: 'sheet-action', id: 'rowFavorite', onclick: () => setFavorite(c, !isFavorite(c)) },
  isFavorite(c) ? _t('☆ Retirer des favoris') : _t('⭐ Ajouter aux favoris'));

// ---------- 📌 Discussions épinglées en haut de la liste (3 au maximum, partagé entre mes appareils) ----------
const isTopConv = (c) => !!state.topConvs?.[c?.key];
async function setTopConv(c, pinned) {
  try {
    const d = await emit('conv:top', { ...readTarget(c), pinned });
    onTopConvs(d.topConvs);
    closeModal();
    toast(pinned ? _tr`📌 ${convName(c)} épinglé en haut de la liste` : _tr`${convName(c)} désépinglé`);
  } catch (e) {
    toast(e.message);
  }
}
function onTopConvs(topConvs) {
  state.topConvs = topConvs || {};
  renderChats();
  if (modalRender) modalRender();
}
// (dernière épinglée tout en haut, puis les autres épinglées, puis le reste par date)
const byTopConv = (a, b) => (state.topConvs?.[b.key] || 0) - (state.topConvs?.[a.key] || 0);
const topConvRow = (c) => (isArchived(c) ? null
  : h('button', { type: 'button', class: 'sheet-action', id: 'rowTop', onclick: () => setTopConv(c, !isTopConv(c)) },
    isTopConv(c) ? _t('📌 Désépingler') : _t('📌 Épingler en haut')));

// ---------- 🗑️ Retirer une discussion (pour moi seulement ; elle revient au prochain message) ----------
const isRemoved = (c) => { const t = state.removed?.[c?.key]; return !!t && !((c.last?.at || 0) > t); };
async function removeConv(c) {
  const name = convName(c);
  const msg = isGroup(c)
    ? _tr`Retirer la discussion « ${name} » ?\n\nSes messages seront effacés pour toi seulement (pas pour les autres membres). Tu restes dans le groupe : la discussion reviendra au prochain message.`
    : _tr`Retirer la discussion avec ${name} ?\n\nVos messages seront effacés pour toi seulement (${name} garde les siens). Vous restez amis : la discussion reviendra au prochain message.`;
  if (!confirm(msg)) return;
  try {
    const d = await emit('conv:remove', readTarget(c));
    closeModal();
    onRemoved(d.removed, c.key);
    toast(isGroup(c) ? _tr`🗑️ Discussion « ${name} » retirée` : _tr`🗑️ Discussion avec ${name} retirée`);
  } catch (e) {
    toast(e.message);
  }
}
function onRemoved(removed, key) {
  state.removed = removed || {};
  const c = convByKey(key);
  if (c) Object.assign(c, { last: null, unread: 0, mentioned: false });
  if (state.active?.key === key) closeChat();
  renderChats();
}

// ➕ « Plus » : les actions plus rares d'une discussion privée, regroupées dans une 2e liste
function openMoreActions(user, groupId = null) {
  modalRender = null;
  const c = friend(user.id);
  const back = h('button', { type: 'button', id: 'moreBack', class: 'small-btn ghost', onclick: () => openUserSheet(user, groupId) }, _t('← Retour'));
  showModal(_tr`➕ Plus · ${user.username}`, [h('div', { class: 'settings-list' },
    !groupId ? h('button', { type: 'button', id: 'moreRecs', onclick: () => openRecordings('u:' + user.id, () => openMoreActions(user, groupId)) }, _t('📂 Mes enregistrements')) : null,
    h('button', { type: 'button', id: 'moreReport', class: 'danger', onclick: () => openReport(user, groupId) }, _t('⚠️ Signaler')),
    isBlocked(user.id)
      ? h('button', { type: 'button', id: 'moreBlock', onclick: async () => { if (await unblock(user)) closeModal(); } }, _t('✅ Débloquer'))
      : h('button', { type: 'button', id: 'moreBlock', class: 'danger', onclick: async () => { if (await block(user)) closeModal(); } }, _t('🚫 Bloquer')),
    c && !groupId ? h('button', { type: 'button', id: 'moreRemove', class: 'danger', onclick: () => removeConv(c) }, _t('🗑️ Retirer la discussion')) : null,
    c ? h('button', { type: 'button', id: 'moreUnfriend', class: 'danger', onclick: () => { closeModal(); removeFriend(user); } }, _t('👋 Retirer de mes amis')) : null,
    h('button', { type: 'button', id: 'moreSafety', onclick: () => openSafety(user) }, _t('🔒 Vérifier le chiffrement')))],
  back);
}
// Appui long / clic droit sur une ligne de la liste
function openChatActions(c) {
  modalRender = () => {
    const fresh = convByKey(c.key);
    if (!fresh) return closeModal();
    showModal(convName(fresh), [
      h('div', { class: 'sheet-head' }, zoomConv(fresh, 64), h('div', { class: 'name' }, convName(fresh)),
        !isGroup(fresh) && fresh.about ? h('div', { class: 'sheet-about' }, fresh.about) : null),
      // 📞 📹 Appeler directement depuis la liste des discussions (appui long), sans ouvrir la discussion
      ...(isGroup(fresh) || friend(fresh.id) ? [
        h('button', { type: 'button', class: 'sheet-action', id: 'rowAudioCall',
          onclick: () => { closeModal(); isGroup(fresh) ? joinGroupCall(fresh.id, true) : startCall(fresh.id, true); } },
        isGroup(fresh) ? _t('📞 Appel audio de groupe') : _t('📞 Appel audio')),
        h('button', { type: 'button', class: 'sheet-action', id: 'rowVideoCall',
          onclick: () => { closeModal(); isGroup(fresh) ? joinGroupCall(fresh.id) : startCall(fresh.id, false); } },
        isGroup(fresh) ? _t('📹 Appel vidéo de groupe') : _t('📹 Appel vidéo')),
      ] : []),
      topConvRow(fresh), favoriteRow(fresh), archiveRow(fresh), muteRow(fresh), wallpaperRow(fresh),
      h('button', { type: 'button', class: 'sheet-action', onclick: () => { closeModal(); openChat(fresh.key); } }, _t('💬 Ouvrir la discussion')),
    ]);
  };
  modalRender();
}

// ---------- Modification des messages ----------
const EDIT_DELAY = 15 * 60 * 1000; // comme sur le serveur
const canEdit = (m, p) => m.from === state.me.id && !!m.enc && !m.deleted && !m.system && m.kind !== 'voice' && m.kind !== 'location' && m.kind !== 'poll'
  && !p.pending && !p.error && !p.voice && Date.now() - m.at <= EDIT_DELAY;

function openEdit(m) {
  modalRender = null;
  const c = state.active;
  const p = plain(m);
  if (!c || !canEdit(m, p)) return toast(_t('Ce message ne peut plus être modifié (15 minutes maximum)'));
  const hasMedia = !!(p.image || p.video || p.expired);
  const input = h('textarea', { class: 'edit-text', maxlength: 2000, rows: 3, placeholder: hasMedia ? _t('Légende (facultative)') : _t('Message') });
  input.value = p.text || '';
  const save = h('button', { type: 'button', class: 'primary' }, _t('Enregistrer'));
  const submit = async () => {
    const text = input.value.trim();
    if (text === (p.text || '').trim()) return closeModal();
    if (!text && !hasMedia) return toast(_t('Le message ne peut pas être vide : supprime-le plutôt'));
    if (Date.now() - m.at > EDIT_DELAY) return toast(_t('Trop tard : un message ne peut être modifié que pendant 15 minutes'));
    save.disabled = true;
    try {
      await E2E.ready;
      if (!E2E.device) throw new Error(_t('Clé de chiffrement indisponible : recharge la page'));
      const userIds = isGroup(c) ? c.members.map((x) => x.id) : [c.id];
      const { enc } = await encryptMessage(userIds, text, null, null, null, { ex: m.id });
      editCache.set(`${m.id}|${enc.iv}`, { v: text, pr: Promise.resolve(text) }); // inutile de déchiffrer sa propre modification
      await emit('message:edit', { id: m.id, enc });
      closeModal();
      toast(_t('Message modifié'));
    } catch (e) {
      save.disabled = false;
      toast(e.message);
    }
  };
  save.onclick = submit;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer: fine)').matches) { e.preventDefault(); submit(); }
  });
  showModal(_t('Modifier le message'), [
    input,
    h('p', { class: 'note' }, _t('Tes correspondants verront la mention « modifié ». Possible pendant 15 minutes après l\'envoi.')),
  ], [h('button', { type: 'button', class: 'ghost', onclick: closeModal }, _t('Annuler')), save]);
  setTimeout(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, 50);
}

function onEdited(m) {
  searchText.delete(m.id);
  const key = m.group ? 'g:' + m.group : 'u:' + (m.from === state.me.id ? m.to : m.from);
  const c = convByKey(key);
  if (!c) return;
  if (c.last?.id === m.id) c.last = m;
  if (state.active?.key === key) {
    const i = state.messages.findIndex((x) => x.id === m.id);
    if (i >= 0) state.messages[i] = m;
    hist.older = hist.older.map((x) => (x.id === m.id ? m : x));
    pins = pins.map((x) => (x.message.id === m.id ? { ...x, message: m } : x));
    if (i >= 0) renderMessages(false);
    renderPinBar();
    if (modalRender) modalRender(); // ex. les votes d'un sondage, affichés en direct
  }
  renderChats();
}

// Oublie la version déchiffrée et les lecteurs d'un message supprimé
function forgetMessage(id) {
  if (replying?.r.id === id) clearReply();
  const p = E2E.plain.get(id);
  if (p?.image?.startsWith('blob:')) URL.revokeObjectURL(p.image);
  if (p?.voice) URL.revokeObjectURL(p.voice.url);
  if (p?.video?.url) URL.revokeObjectURL(p.video.url);
  if (p?.file?.url) URL.revokeObjectURL(p.file.url);
  E2E.plain.delete(id);
  searchText.delete(id);
  searchFile.delete(id);
  const a = voices.get(id);
  if (a) { a.pause(); voices.delete(id); if (playingId === id) playingId = null; }
  const v = videoEls.get(id);
  if (v) { v.pause(); videoEls.delete(id); }
}

function onDeleted({ message: m }) {
  stopLiveWatch(m.id);
  forgetMessage(m.id);
  const key = m.group ? 'g:' + m.group : 'u:' + (m.from === state.me.id ? m.to : m.from);
  const c = convByKey(key);
  if (!c) return;
  if (c.last?.id === m.id) c.last = m;
  if (state.active?.key === key) {
    const i = state.messages.findIndex((x) => x.id === m.id);
    if (i >= 0) {
      state.messages[i] = m;
      renderMessages(false);
    }
    hist.older = hist.older.map((x) => (x.id === m.id ? m : x));
  } else if (c.unread) {
    refresh().catch(() => {}); // le message supprimé n'était peut-être pas encore lu
  }
  renderChats();
}

function onHidden(id) {
  forgetMessage(id);
  if (isPinned(id)) { pins = pins.filter((p) => p.message.id !== id); renderPinBar(); }
  hist.older = hist.older.filter((x) => x.id !== id);
  if (state.active && state.messages.some((x) => x.id === id)) {
    state.messages = state.messages.filter((x) => x.id !== id);
    renderMessages(false);
  }
  // C'était le dernier message d'une discussion : on recharge l'aperçu
  if ([...state.friends, ...state.groups].some((c) => c.last?.id === id)) refresh().catch(() => {});
}

function onRead({ by, peer, group: gid, at }) {
  const key = gid ? 'g:' + gid : 'u:' + (by === state.me.id ? peer : by);
  const c = convByKey(key);
  if (!c) return;
  if (by === state.me.id) {
    // J'ai lu (peut-être depuis un autre onglet)
    c.unread = 0;
    renderChats();
    return;
  }
  const apply = (m) => {
    if (gid) {
      if (!m.system && m.from !== by && !m.readBy.includes(by)) {
        m.readBy.push(by);
        m.readTimes = { ...(m.readTimes || {}), [by]: at || Date.now() };
      }
    } else if (m.from === state.me.id && !m.readAt) m.readAt = at || Date.now();
  };
  if (state.active?.key === key) {
    state.messages.forEach(apply);
    renderMessages(false);
  }
  if (c.last) apply(c.last);
  renderChats();
  if (infoFor) modalRender?.(); // « Infos du message » ouvert : mise à jour en direct
}

// ---- 🔔 Réglages des notifications (propres à ce téléphone) ----
// 👀 preview : vrai texte du message (déchiffré sur le téléphone) ; caché si Baro est verrouillé par un code.
// 🔕 dnd : de « from » à « to », les notifications arrivent sans son ni vibration.
// Rangés aussi dans IndexedDB : le service worker les lit quand Baro est fermé.
const NOTIF_DEFAULTS = { preview: true, dnd: false, from: '22:00', to: '07:00' };
function notifPrefs() {
  try { return { ...NOTIF_DEFAULTS, ...JSON.parse(localStorage.getItem('baroNotif:' + state.me?.id) || '{}') }; } catch { return { ...NOTIF_DEFAULTS }; }
}
const showPreview = () => notifPrefs().preview && !lockCfg();
function quietHours(now = new Date()) {
  const p = notifPrefs();
  if (!p.dnd) return false;
  const min = (t) => { const [h, m] = String(t).split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  const a = min(p.from), b = min(p.to), n = now.getHours() * 60 + now.getMinutes();
  if (a === b) return false;
  return a < b ? n >= a && n < b : n >= a || n < b;
}
function saveNotifPrefs(prefs) {
  if (!state.me) return;
  if (prefs) try { localStorage.setItem('baroNotif:' + state.me.id, JSON.stringify(prefs)); } catch {}
  const p = notifPrefs();
  idbSet('notif:' + state.me.id, { preview: showPreview(), dnd: p.dnd, from: p.from, to: p.to }).catch(() => {});
}
function openNotifSettings() {
  modalRender = null;
  const p = notifPrefs();
  const locked = !!lockCfg();
  const preview = h('input', { type: 'checkbox', id: 'notifPreview', checked: p.preview && !locked, disabled: locked });
  const dnd = h('input', { type: 'checkbox', id: 'notifDnd', checked: p.dnd });
  const from = h('input', { type: 'time', id: 'notifFrom', value: p.from, required: true });
  const to = h('input', { type: 'time', id: 'notifTo', value: p.to, required: true });
  const hours = h('div', { class: 'dnd-hours' + (p.dnd ? '' : ' off') }, _t('De '), from, ' à ', to);
  dnd.addEventListener('change', () => hours.classList.toggle('off', !dnd.checked));
  const save = h('button', { type: 'button', class: 'primary', id: 'notifSave', onclick: () => {
    if (dnd.checked && (!from.value || !to.value || from.value === to.value)) return toast(_t('Choisis une heure de début et une heure de fin différentes'));
    saveNotifPrefs({ preview: locked ? p.preview : preview.checked, dnd: dnd.checked, from: from.value || p.from, to: to.value || p.to });
    closeModal();
    toast(dnd.checked ? _tr`🔕 Ne pas déranger de ${from.value} à ${to.value}` : _t('Réglages des notifications enregistrés'));
  } }, _t('Enregistrer'));
  showModal(_t('🔔 Notifications'), [
    h('label', { class: 'notif-opt' }, preview, h('div', {},
      h('div', { class: 'name' }, _t('👀 Montrer le texte des messages')),
      h('div', { class: 'muted' }, locked
        ? _t('Baro est verrouillé par un code (🔐) : le texte reste caché (« 🔒 Nouveau message ») pour que personne ne le lise sur ton écran.')
        : _t('Le message est déchiffré sur ton téléphone : le serveur, lui, ne peut toujours pas le lire.')))),
    h('label', { class: 'notif-opt' }, dnd, h('div', {},
      h('div', { class: 'name' }, _t('🔕 Ne pas déranger')),
      h('div', { class: 'muted' }, _t('Pendant ces heures, les notifications arrivent sans son ni vibration : tu les vois en prenant ton téléphone.')))),
    hours,
    pushOn || !pushSupported ? null : h('p', { class: 'muted note' }, _t('⚠️ Les notifications ne sont pas activées sur ce téléphone : touche « 🔔 Activer » en haut de Baro.')),
    pushOn ? h('button', { type: 'button', id: 'notifTest', class: 'small-btn', style: 'margin-top:12px', onclick: testPush }, _t("📨 Tester : m'envoyer une notification")) : null,
  ], [h('button', { type: 'button', class: 'small-btn ghost', onclick: closeModal }, _t('Annuler')), save]);
}

// 📨 Le serveur envoie une notification dans quelques secondes : on ferme Baro et on vérifie qu'elle arrive
async function testPush() {
  try {
    const { wait } = await emit('push:test');
    modalRender = null;
    showModal(_t('📨 Notification de test'), [
      h('p', { id: 'notifTestInfo' }, _tr`Ferme Baro maintenant (bouton d'accueil du téléphone). Dans ${wait} secondes, la notification « ✅ Ça marche ! » doit arriver.`),
      h('p', { class: 'muted', style: 'font-size:13px' }, _t('Rien ne s\'affiche ? Sur le téléphone : Paramètres → Applications → Baro → Notifications : autorisées. Puis Batterie : « Sans restriction » (sinon Android endort Baro).'))],
    h('button', { type: 'button', class: 'primary', onclick: closeModal }, 'OK'));
  } catch (e) {
    toast(e.message);
  }
}

// Notification quand Baro est ouvert mais en arrière-plan.
// (Quand Baro est fermé, c'est le serveur qui envoie une notification push.)
async function notify(title, body, key) {
  if (!(_t('Notification') in window) || Notification.permission !== 'granted') return;
  // Notifications activées et serveur joignable : il sait que Baro est en arrière-plan et envoie
  // lui-même la notification (même si le téléphone endort Baro) → pas de doublon
  if (pushOn && socket?.connected) return;
  const options = { body, tag: key, data: { url: '/?c=' + key }, silent: quietHours() };
  const reg = await swReady;
  if (reg) reg.showNotification(title, options); // le clic est géré par le service worker
  else new Notification(title, options);
}

// Bouton d'envoi : ➤ s'il y a du texte (ou un enregistrement en cours), 🎤 sinon
$('#composer').onsubmit = async (e) => {
  e.preventDefault();
  if (rec) return finishRecording();
  const input = $('#msgInput');
  const text = input.value.trim();
  if (!state.active) return;
  if (!text) return startRecording();
  const c = state.active;
  input.value = '';
  setDraft(c.key, '');
  updateSendBtn();
  stopTyping();
  const reply = replyFor(c);
  try {
    await sendOrQueue(c, { text }, reply); // 📶 sans réseau : en attente 🕓
  } catch (err) {
    // Pas envoyé : le texte revient (dans le champ, ou en brouillon si on a changé de discussion)
    if (state.active?.key === c.key) {
      if (!input.value.trim()) { input.value = text; saveActiveDraft(); }
      updateSendBtn();
    } else if (!getDraft(c.key)) {
      setDraft(c.key, text);
      renderChats();
    }
    toast(err.message);
  }
};
function updateSendBtn() {
  const btn = $('#sendBtn');
  const voice = !rec && !$('#msgInput').value.trim();
  btn.textContent = voice ? '🎤' : '➤';
  btn.title = voice ? _t('Enregistrer un message vocal') : _t('Envoyer (appui long ou clic droit : programmer l\'envoi)');
  btn.classList.toggle('mic', voice);
}
$('#msgInput').addEventListener('input', updateSendBtn);
$('#msgInput').addEventListener('input', saveActiveDraft); // ✏️ gardé à chaque lettre

// ---------- Messages programmés ----------
// Écrits et chiffrés maintenant sur l'appareil, gardés par le serveur (qui ne peut pas les lire)
// et envoyés à l'heure choisie, même si cet appareil est éteint.
let scheduled = []; // messages programmés de la discussion ouverte
const schedText = new Map(); // id → promesse du texte déchiffré
function whenLabel(t) {
  const d = new Date(t);
  const now = new Date();
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / DAY_MS);
  const at = 'à ' + hhmm(t);
  if (days === 0) return _t("aujourd'hui ") + at;
  if (days === 1) return 'demain ' + at;
  return d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) }) + ' ' + at;
}
// Contenu déchiffré d'un message programmé : { text, image } (image : adresse blob: de la photo), ou null
function schedPlain(s) {
  if (!schedText.has(s.id)) {
    schedText.set(s.id, decryptMessage({ id: 's|' + s.id, from: state.me.id, enc: s.enc, image: s.image || null }, !s.image)
      .then((r) => (r.error ? null : { text: r.text || '', image: r.image || null }), () => null));
  }
  return schedText.get(s.id);
}
async function loadScheduled() {
  const c = state.active;
  if (!c) return;
  try {
    const d = await emit('scheduled:list', readTarget(c));
    if (state.active?.key !== c.key) return;
    scheduled = d.scheduled;
    renderSchedBar();
    if (modalRender === renderSchedList) renderSchedList();
  } catch {}
}
function renderSchedBar() {
  const bar = $('#schedBar');
  bar.classList.toggle('hidden', !scheduled.length);
  if (!scheduled.length) return bar.replaceChildren();
  const n = scheduled.length;
  bar.replaceChildren(h('button', { type: 'button', class: 'sched-open', onclick: openSchedList },
    h('span', {}, _tr`⏰ ${n} message${n > 1 ? 's' : ''} programmé${n > 1 ? 's' : ''}`),
    h('span', { class: 'sched-next' }, _t(' · prochain ') + whenLabel(scheduled[0].sendAt))));
}
function onScheduledChanged({ friendId, groupId, failed }) {
  if (failed) toast(_t("⚠️ Un message programmé n'a pas pu partir : vous n'êtes plus amis, ou tu n'es plus dans le groupe"));
  const c = state.active;
  if (c && (groupId ? isGroup(c) && c.id === groupId : !isGroup(c) && c.id === friendId)) loadScheduled();
}
function scheduleRow(c) {
  const n = state.active?.key === c.key ? scheduled.length : 0;
  return h('button', { type: 'button', class: 'sheet-action', onclick: () => (n ? openSchedList() : openSchedule(c)) },
    n ? _tr`⏰ Messages programmés (${n})` : _t('⏰ Programmer un message'));
}

const pad2 = (n) => String(n).padStart(2, '0');
const toLocalInput = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
function openSchedule(c, text = '') {
  modalRender = null;
  const fromComposer = !!text;
  const input = h('textarea', { class: 'edit-text', maxlength: 2000, rows: 3, placeholder: _t('Message à envoyer plus tard') });
  input.value = text;
  // Photo facultative (réduite comme une photo envoyée normalement)
  let photo = null;
  const photoBox = h('div', { class: 'sched-photo' });
  const picker = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const renderPhoto = () => {
    input.placeholder = photo ? _t('Légende (facultative)') : _t('Message à envoyer plus tard');
    photoBox.replaceChildren(photo
      ? h('div', { class: 'sched-photo-preview' }, h('img', { src: photo, alt: _t('Photo') }),
        h('button', { type: 'button', class: 'sched-photo-remove', title: _t('Retirer la photo'), onclick: () => { photo = null; renderPhoto(); } }, '✕'))
      : h('button', { type: 'button', class: 'poll-more sched-photo-add', onclick: () => { picker.value = ''; picker.click(); } }, _t('🖼️ Ajouter une photo')),
    picker);
  };
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    try {
      photo = await resizeImage(file);
      renderPhoto();
    } catch {
      toast(_t('Impossible de lire cette photo'));
    }
  };
  renderPhoto();
  const when = h('input', { type: 'datetime-local', class: 'sched-when', min: toLocalInput(new Date(Date.now() + 60 * 1000)) });
  const summary = h('p', { class: 'sched-summary' });
  const chosen = () => (when.value ? new Date(when.value).getTime() : NaN);
  const update = () => {
    const t = chosen();
    summary.textContent = !Number.isFinite(t) ? _t("Choisis le jour et l'heure d'envoi")
      : t < Date.now() + 30 * 1000 ? _t('Choisis une heure à venir') : _tr`Sera envoyé ${whenLabel(t)}`;
  };
  when.addEventListener('input', update);
  when.addEventListener('change', update);
  const now = new Date();
  const inHour = new Date(Date.now() + 3600 * 1000);
  const tonight = new Date(now); tonight.setHours(20, 0, 0, 0);
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1); tomorrow.setHours(9, 0, 0, 0);
  const quick = (label, d) => h('button', { type: 'button', class: 'live-btn', onclick: () => { when.value = toLocalInput(d); update(); } }, label);
  const save = h('button', { type: 'button', class: 'primary' }, _t('⏰ Programmer'));
  save.onclick = async () => {
    const body = input.value.trim();
    const t = chosen();
    if (!body && !photo) return toast(_t('Écris le message ou ajoute une photo'));
    if (!Number.isFinite(t)) return toast(_t("Choisis le jour et l'heure d'envoi"));
    if (t < Date.now() + 30 * 1000) return toast(_t('Choisis une heure à venir'));
    save.disabled = true;
    try {
      await E2E.ready;
      if (!E2E.device) throw new Error(_t('Clé de chiffrement indisponible : recharge la page'));
      const { enc, encImage, without } = await encryptMessage(isGroup(c) ? c.members.map((x) => x.id) : [c.id], body, photo ? fromB64(photo.split(',')[1]) : null);
      if (!isGroup(c) && without.length) throw new Error(_tr`${c.username} doit se reconnecter une fois à Baro pour activer le chiffrement`);
      const mentions = isGroup(c) ? [...new Set(findMentions(c, body).map((x) => x.user.id))] : [];
      const d = await emit('message:schedule', { ...sendTarget(c), enc, ...(encImage ? { encImage } : {}), sendAt: t, ...(mentions.length ? { mentions } : {}) }, 60 * 1000);
      schedText.set(d.scheduled.id, Promise.resolve({ text: body, image: photo })); // inutile de déchiffrer son propre message
      closeModal();
      toast(_tr`⏰ Message programmé : ${whenLabel(t)}`);
      if (fromComposer && state.active?.key === c.key && $('#msgInput').value.trim() === text) {
        $('#msgInput').value = '';
        setDraft(c.key, '');
        updateSendBtn();
        stopTyping();
      }
      if (state.active?.key === c.key) loadScheduled();
    } catch (e) {
      save.disabled = false;
      toast(e.message);
    }
  };
  update();
  showModal(_t('Programmer un message'), [
    photoBox,
    input,
    h('div', { class: 'sched-label' }, _t('Envoyer…')),
    h('div', { class: 'live-btns' }, quick(_t('Dans 1 heure'), inHour), tonight - now > 30 * 60 * 1000 ? quick(_t('Ce soir 20:00'), tonight) : null, quick(_t('Demain 9:00'), tomorrow)),
    h('div', { class: 'field sched-field' }, h('span', {}, _t('ou le')), when),
    summary,
    h('p', { class: 'note' }, _t(`Il partira tout seul à l'heure choisie, même si ton téléphone est éteint. Il est chiffré : le serveur connaît seulement l'heure d'envoi.`)),
  ], [h('button', { type: 'button', class: 'ghost', onclick: closeModal }, _t('Annuler')), save]);
  if (!fromComposer) setTimeout(() => input.focus(), 50);
}

function openSchedList() {
  modalRender = renderSchedList;
  renderSchedList();
}
function renderSchedList() {
  const c = state.active;
  if (!c || !scheduled.length) return closeModal();
  const action = async (event, s, done) => {
    try {
      await emit(event, { id: s.id });
      toast(done);
    } catch (e) {
      toast(e.message);
    }
    loadScheduled();
  };
  const items = scheduled.map((s) => {
    const text = h('div', { class: 'sched-text' }, s.image ? _t('📷 Photo…') : '…');
    const pic = h('div', { class: 'sched-pic' });
    schedPlain(s).then((v) => {
      text.textContent = !v ? _t('🔒 Illisible sur cet appareil') : v.text || (v.image ? _t('📷 Photo') : '');
      if (v?.image) pic.replaceChildren(h('img', { src: v.image, alt: _t('Photo') }));
    });
    return h('div', { class: 'sched-item' },
      h('div', { class: 'sched-time' }, '⏰ ' + whenLabel(s.sendAt)),
      pic,
      text,
      h('div', { class: 'sched-actions' },
        h('button', { type: 'button', class: 'sched-btn', onclick: () => action('scheduled:send-now', s, _t('Message envoyé')) }, _t('➤ Envoyer maintenant')),
        h('button', { type: 'button', class: 'sched-btn danger', onclick: () => action('scheduled:cancel', s, _t('Message programmé annulé')) }, _t('🗑️ Annuler'))));
  });
  showModal(_t('Messages programmés'), [
    ...items,
    h('p', { class: 'note' }, _t("Ils partiront tout seuls à l'heure prévue, même si ton téléphone est éteint.")),
  ], [h('button', { type: 'button', class: 'ghost', onclick: () => openSchedule(c) }, _t('➕ Programmer un autre message'))]);
}

// Appui long (ou clic droit) sur ➤ : programmer l'envoi du message écrit
(() => {
  const btn = $('#sendBtn');
  let timer = null;
  let fired = false;
  const open = () => {
    const text = $('#msgInput').value.trim();
    if (!state.active || !text || rec || !$('#modal').classList.contains('hidden')) return;
    fired = true;
    openSchedule(state.active, text);
  };
  btn.addEventListener('contextmenu', (e) => {
    if (!$('#msgInput').value.trim()) return;
    e.preventDefault();
    open();
  });
  btn.addEventListener('pointerdown', (e) => {
    fired = false;
    if (e.pointerType !== 'mouse') timer = setTimeout(open, 550);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, () => clearTimeout(timer));
  btn.addEventListener('click', (e) => {
    if (fired) { fired = false; e.preventDefault(); e.stopPropagation(); }
  }, true);
})();

// ---------- Messages vocaux ----------
const VOICE_MAX = 5 * 60; // secondes
const fmtDuration = (s) => {
  const t = Math.max(0, Math.round(s || 0));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};
let rec = null; // enregistrement en cours : { recorder, stream, chunks, start, timer, c, cancelled }

async function startRecording() {
  const c = state.active;
  if (!c || rec) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    return toast(window.isSecureContext
      ? _t("Ton navigateur ne permet pas d'enregistrer des messages vocaux")
      : _t('Les messages vocaux nécessitent https : ouvre Baro avec son adresse sécurisée'));
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    return toast(e.name === 'NotAllowedError'
      ? _t('Autorise le micro pour Baro afin de pouvoir enregistrer')
      : _t('Micro introuvable ou déjà utilisé'));
  }
  if (state.active !== c || rec) return stream.getTracks().forEach((t) => t.stop()); // conversation changée entre-temps
  const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']
    .find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32000 });
  const chunks = []; // le dernier morceau arrive après stop() : on garde une référence locale
  // acc : durée déjà enregistrée avant la pause ; seg : début du morceau en cours (null en pause)
  const r = { recorder, stream, chunks, acc: 0, seg: Date.now(), c, cancelled: false, paused: false };
  rec = r;
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); r.onData?.(); };
  recorder.start(1000);
  stopVoice();
  stopTyping();
  // « en train d'enregistrer un vocal… » chez les autres, rappelé toutes les 3 s (sinon ça s'efface après 5 s)
  rec.target = keyFromTarget(c.key);
  startRecPing();
  $('#composer').classList.add('recording');
  $('#composer').classList.remove('rec-paused');
  $('#recPause').hidden = typeof recorder.pause !== 'function'; // très vieux navigateurs : pas de pause
  setRecPauseBtn(false);
  $('#recTime').textContent = '0:00';
  rec.timer = setInterval(() => {
    if (!rec || rec.paused) return;
    const s = recElapsed(rec);
    $('#recTime').textContent = fmtDuration(s);
    if (s >= VOICE_MAX) finishRecording();
  }, 250);
  updateSendBtn();
}
const recElapsed = (r) => Math.min((r.acc + (r.seg ? Date.now() - r.seg : 0)) / 1000, VOICE_MAX);
function startRecPing() {
  const target = rec.target;
  const ping = () => socket?.emit('typing', { ...target, typing: true, kind: 'voice' });
  ping();
  rec.ping = setInterval(ping, 3000);
}
function setRecPauseBtn(paused) {
  const b = $('#recPause');
  b.textContent = paused ? '🎤' : '⏸';
  b.title = paused ? _t("Reprendre l'enregistrement") : _t('Mettre en pause');
  b.setAttribute('aria-label', b.title);
}

// 🎧 Pause : le micro s'arrête, on peut réécouter ce qui est déjà enregistré, puis reprendre ou envoyer
async function pauseRecording() {
  const r = rec;
  if (!r || r.paused || r.recorder.state !== 'recording') return;
  r.recorder.pause();
  r.paused = true;
  r.acc += Date.now() - r.seg;
  r.seg = null;
  clearInterval(r.ping);
  socket?.emit('typing', { ...r.target, typing: false }); // plus « en train d'enregistrer » pendant la pause
  $('#composer').classList.add('rec-paused');
  setRecPauseBtn(true);
  $('#recTime').textContent = fmtDuration(r.acc / 1000);
  $('#recProgress span').style.width = '0%';
  $('#recPlay').textContent = '▶';
  // On récupère le son déjà enregistré (dernier morceau compris) pour pouvoir le réécouter
  await new Promise((resolve) => {
    const t = setTimeout(resolve, 1500);
    r.onData = () => { clearTimeout(t); r.onData = null; resolve(); };
    try { r.recorder.requestData(); } catch { clearTimeout(t); resolve(); }
  });
  if (rec !== r || !r.paused) return; // envoyé, annulé ou repris entre-temps
  const url = URL.createObjectURL(new Blob(r.chunks, { type: (r.recorder.mimeType || 'audio/webm').split(';')[0] }));
  const a = new Audio(url);
  a.preservesPitch = true;
  a.defaultPlaybackRate = a.playbackRate = voiceSpeed;
  const d = r.acc / 1000;
  const sync = () => {
    if (rec !== r || r.preview !== a) return;
    const playing = !a.paused && !a.ended;
    $('#recPlay').textContent = playing ? '⏸' : '▶';
    $('#recPlay').title = playing ? _t('Pause') : _t("Réécouter avant d'envoyer");
    $('#recProgress span').style.width = `${d ? Math.min(100, (a.currentTime / d) * 100) : 0}%`;
    $('#recTime').textContent = fmtDuration(a.currentTime > 0 ? a.currentTime : d);
  };
  ['timeupdate', 'play', 'pause'].forEach((ev) => a.addEventListener(ev, sync));
  a.addEventListener('ended', () => { a.currentTime = 0; sync(); });
  a.addEventListener('error', () => toast(_t('Impossible de réécouter sur cet appareil (tu peux quand même envoyer)')));
  r.preview = a;
  r.previewUrl = url;
}
function dropRecPreview(r) {
  if (!r?.preview) return;
  r.preview.pause();
  r.preview = null;
  URL.revokeObjectURL(r.previewUrl);
}
function resumeRecording() {
  const r = rec;
  if (!r || !r.paused) return;
  if (r.acc / 1000 >= VOICE_MAX) return toast(_t('Durée maximale atteinte : envoie ton message vocal'));
  dropRecPreview(r);
  r.onData = null;
  r.recorder.resume();
  r.paused = false;
  r.seg = Date.now();
  startRecPing();
  stopVoice();
  $('#composer').classList.remove('rec-paused');
  setRecPauseBtn(false);
  $('#recTime').textContent = fmtDuration(recElapsed(r));
}
$('#recPause').onclick = () => (rec?.paused ? resumeRecording() : pauseRecording());
$('#recPlay').onclick = () => {
  const a = rec?.preview;
  if (!a) return;
  if (!a.paused) return a.pause();
  stopVoice();
  a.defaultPlaybackRate = a.playbackRate = voiceSpeed;
  a.play().catch(() => toast(_t('Impossible de réécouter sur cet appareil (tu peux quand même envoyer)')));
};

// Arrête le micro et rend { blob, d } (ou null si annulé)
function stopRecording() {
  const r = rec;
  if (!r) return Promise.resolve(null);
  rec = null;
  clearInterval(r.timer);
  clearInterval(r.ping);
  dropRecPreview(r);
  r.onData = null;
  socket?.emit('typing', { ...r.target, typing: false }); // fini (envoyé ou annulé)
  $('#composer').classList.remove('recording', 'rec-paused');
  updateSendBtn();
  const d = recElapsed(r);
  return new Promise((resolve) => {
    r.recorder.onstop = () => {
      r.stream.getTracks().forEach((t) => t.stop());
      resolve(r.cancelled ? null : { kind: 'voice', blob: new Blob(r.chunks, { type: (r.recorder.mimeType || 'audio/webm').split(';')[0] }), d, c: r.c });
    };
    if (r.recorder.state === 'inactive') r.recorder.onstop();
    else r.recorder.stop();
  });
}
function cancelRecording() {
  if (!rec) return;
  rec.cancelled = true;
  stopRecording();
}
async function finishRecording() {
  const v = await stopRecording();
  if (!v) return;
  if (v.d < 1 || !v.blob.size) return toast(_t('Message trop court : touche 🎤, parle, puis touche ➤'));
  if (socket?.connected) toast(_t('Chiffrement et envoi du message vocal…'));
  try {
    const reply = replyFor(v.c);
    // 📶 sans réseau : en attente 🕓, il partira tout seul
    if (await sendOrQueue(v.c, { voice: { blob: v.blob, d: v.d } }, reply, _t('ton message vocal partira tout seul'))) $('#toast').classList.add('hidden');
  } catch (err) {
    toast(err.message);
  }
}
$('#recCancel').onclick = cancelRecording;

// Lecteur : les objets Audio survivent aux réaffichages de la conversation
const voices = new Map(); // id de message -> HTMLAudioElement
let playingId = null;
// Vitesse de lecture ⏩ : 1×, 1,5× ou 2×, retenue sur cet appareil pour tous les messages vocaux
const VOICE_SPEEDS = [1, 1.5, 2];
let voiceSpeed = (() => {
  try { const s = Number(localStorage.getItem('baro-voice-speed')); return VOICE_SPEEDS.includes(s) ? s : 1; } catch { return 1; }
})();
const speedLabel = (s) => String(s).replace('.', ',') + '×';
function cycleVoiceSpeed() {
  voiceSpeed = VOICE_SPEEDS[(VOICE_SPEEDS.indexOf(voiceSpeed) + 1) % VOICE_SPEEDS.length];
  try { localStorage.setItem('baro-voice-speed', String(voiceSpeed)); } catch { /* stockage indisponible */ }
  for (const a of voices.values()) a.defaultPlaybackRate = a.playbackRate = voiceSpeed; // y compris celui en cours de lecture
  for (const b of document.querySelectorAll('.voice-speed')) {
    b.textContent = speedLabel(voiceSpeed);
    b.classList.toggle('on', voiceSpeed !== 1);
  }
}
function stopVoice() {
  if (playingId) voices.get(playingId)?.pause();
  playingId = null;
}
function voiceAudio(id, v) {
  let a = voices.get(id);
  if (!a) {
    a = new Audio(v.url);
    a.preload = 'metadata';
    a.preservesPitch = true; // voix accélérée mais pas aiguë
    const sync = () => updateVoiceUi(id, v);
    ['timeupdate', 'play', 'pause', 'ended'].forEach((ev) => a.addEventListener(ev, sync));
    a.addEventListener('ended', () => {
      a.currentTime = 0;
      const chain = playingId === id;
      if (chain) playingId = null;
      sync();
      if (chain) playNextVoice(id); // 🔊 le vocal suivant démarre tout seul
    });
    a.addEventListener('error', () => toast(_t('Impossible de lire ce message vocal sur cet appareil')));
    voices.set(id, a);
  }
  return a;
}
function updateVoiceUi(id, v) {
  const el = document.querySelector(`#messages .voice[data-id="${CSS.escape(id)}"]`);
  const a = voices.get(id);
  if (!el || !a) return;
  const playing = !a.paused && !a.ended;
  el.querySelector('.voice-play').textContent = playing ? '⏸' : '▶';
  el.querySelector('.voice-play').title = playing ? _t('Pause') : _t('Écouter');
  el.querySelector('.voice-bar span').style.width = `${v.d ? Math.min(100, (a.currentTime / v.d) * 100) : 0}%`;
  el.querySelector('.voice-time').textContent = a.currentTime > 0 ? fmtDuration(a.currentTime) : fmtDuration(v.d);
}
function playVoice(id, v) {
  const a = voiceAudio(id, v);
  if (playingId && playingId !== id) voices.get(playingId)?.pause();
  rec?.preview?.pause(); // la réécoute en cours s'arrête
  playingId = id;
  a.defaultPlaybackRate = a.playbackRate = voiceSpeed;
  a.play().catch(() => toast(_t('Impossible de lire ce message vocal sur cet appareil')));
}
// 🔊 Lecture enchaînée : quand un vocal se termine, le message juste après dans la discussion,
// si c'est aussi un vocal, démarre tout seul (comme pour plusieurs vocaux envoyés à la suite).
function playNextVoice(id) {
  const i = state.messages.findIndex((m) => m.id === id);
  if (i < 0) return;
  const now = Date.now();
  const next = state.messages.slice(i + 1).find((m) => !m.system && !(m.expiresAt && m.expiresAt <= now));
  if (!next || next.deleted || isBlocked(next.from)) return;
  const p = plain(next);
  if (!p.voice) return;
  playVoice(next.id, p.voice);
  document.querySelector(`#messages .voice[data-id="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function voicePlayer(id, v) {
  const toggle = () => {
    const a = voiceAudio(id, v);
    if (!a.paused) return a.pause();
    playVoice(id, v);
  };
  const seek = (e) => {
    const a = voiceAudio(id, v);
    const box = e.currentTarget.getBoundingClientRect();
    if (v.d) a.currentTime = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * v.d;
    updateVoiceUi(id, v);
  };
  const el = h('div', { class: 'voice', 'data-id': id },
    h('button', { type: 'button', class: 'voice-play', title: _t('Écouter'), onclick: toggle }, '▶'),
    h('div', { class: 'voice-bar', onclick: seek }, h('span', {})),
    h('span', { class: 'voice-time' }, fmtDuration(v.d)),
    h('button', { type: 'button', class: 'voice-speed' + (voiceSpeed !== 1 ? ' on' : ''), title: _t('Vitesse de lecture'), 'aria-label': _t('Vitesse de lecture'), onclick: cycleVoiceSpeed }, speedLabel(voiceSpeed)));
  if (voices.has(id)) requestAnimationFrame(() => updateVoiceUi(id, v));
  return el;
}

// Envoi de photo ou de vidéo
// 📎 : photo ou vidéo, ou position
$('#attachBtn').onclick = () => {
  if (!state.active) return;
  modalRender = null;
  showModal(_t('Envoyer'), [
    h('button', { type: 'button', class: 'sheet-action', onclick: () => { closeModal(); pickMedia(); } }, _t('🖼️ Photo ou vidéo')),
    h('button', { type: 'button', class: 'sheet-action', onclick: () => { closeModal(); pickDocument(); } }, _t('📄 Document')),
    isGroup(state.active) ? h('button', { type: 'button', class: 'sheet-action', onclick: () => openPollCreate(state.active) }, _t('📊 Sondage')) : null,
    h('button', { type: 'button', class: 'sheet-action', onclick: shareLocation }, _t('📍 Ma position')),
  ]);
};

// ---------- Partage de position ----------
// La position est chiffrée dans le message. Les fonds de carte viennent d'OpenStreetMap ;
// toucher la carte l'ouvre dans Google Maps (l'appli Maps sur téléphone).
const MAP_Z = 16;
const TILE = 256;
const fmtDist = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
const mapsUrl = (loc) => `https://www.google.com/maps/search/?api=1&query=${loc.lat},${loc.lon}`;
function mapView(loc, w, hgt) {
  const n = 2 ** MAP_Z;
  const latR = loc.lat * Math.PI / 180;
  const px = ((loc.lon + 180) / 360) * n * TILE;
  const py = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n * TILE;
  const left = px - w / 2;
  const top = py - hgt / 2;
  const tiles = [];
  for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + w - 1) / TILE); tx++) {
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + hgt - 1) / TILE); ty++) {
      if (ty < 0 || ty >= n) continue;
      const wx = ((tx % n) + n) % n;
      tiles.push(h('img', {
        class: 'map-tile', alt: '', draggable: 'false', loading: 'lazy', referrerpolicy: 'no-referrer',
        src: `https://tile.openstreetmap.org/${MAP_Z}/${wx}/${ty}.png`,
        style: `left:${Math.round(tx * TILE - left)}px;top:${Math.round(ty * TILE - top)}px`,
      }));
    }
  }
  const metersPerPx = (156543.03392 * Math.cos(latR)) / n;
  const r = Math.min(loc.acc / metersPerPx, w);
  return h('div', { class: 'map', style: `width:${w}px;height:${hgt}px` }, ...tiles,
    r > 8 ? h('div', { class: 'map-acc', style: `width:${2 * r}px;height:${2 * r}px;left:${w / 2 - r}px;top:${hgt / 2 - r}px` }) : null,
    h('div', { class: 'map-pin' }, '📍'),
    h('div', { class: 'map-attrib' }, '© OpenStreetMap'));
}
function locationBubble(loc, live, m) {
  const on = live && !live.stopped && Date.now() < live.until;
  if (live) liveEndTimer(m.id, live.until);
  const info = !live
    ? [h('b', {}, _t('📍 Position')), loc.acc ? _tr` · précision ± ${fmtDist(loc.acc)}` : '']
    : on
      ? [h('b', {}, _t('📡 Position en direct')), _tr` · jusqu'à ${hhmm(live.until)}`,
        h('div', { class: 'loc-sub' }, (live.at ? _tr`Mise à jour à ${hhmm(live.at)}` : _tr`Envoyée à ${hhmm(m.at)}`) + (loc.acc ? ` · ± ${fmtDist(loc.acc)}` : ''))]
      : [h('b', {}, _t('📍 Position en direct terminée')), h('div', { class: 'loc-sub' }, _tr`Dernière position à ${hhmm(live.at || m.at)}`)];
  return h('div', { class: 'loc-wrap' },
    h('a', { class: 'loc' + (on ? ' live' : live ? ' ended' : ''), href: mapsUrl(loc), target: '_blank', rel: 'noopener', title: _t('Ouvrir dans Maps') },
      mapView(loc, 260, 150),
      h('div', { class: 'loc-info' }, ...info)),
    on && m.from === state.me.id
      ? h('button', { type: 'button', class: 'loc-stop', onclick: (ev) => { ev.stopPropagation(); stopLiveShare(m.id); } }, _t('⏹️ Arrêter le partage'))
      : null);
}
// Réaffiche la bulle quand le partage en direct se termine
const liveEnds = new Map();
function liveEndTimer(id, until) {
  if (until <= Date.now() || liveEnds.get(id) === until) return;
  liveEnds.set(id, until);
  setTimeout(() => { if (liveEnds.get(id) === until) { liveEnds.delete(id); scheduleRender(); } }, Math.min(until - Date.now() + 500, 2 ** 31 - 1));
}

// ---------- Position en direct (sur l'appareil qui partage) ----------
// Le téléphone suit la position (watchPosition) et envoie la nouvelle, chiffrée, au plus toutes les 10 s
// (dès qu'on a bougé de 15 m, sinon une fois par minute). Ça marche tant que Baro reste ouvert :
// une page web ne peut pas suivre la position quand elle est fermée.
const LIVE_CHOICES = [[15 * 60 * 1000, _t('15 min')], [3600 * 1000, _t('1 heure')], [8 * 3600 * 1000, _t('8 heures')]];
const LIVE_MIN_GAP = 10 * 1000;
const LIVE_MAX_GAP = 60 * 1000;
const LIVE_MOVE = 15; // mètres
const liveShares = new Map(); // id du message → { key, until, watch, timer, later, next, last, sentAt, sending }
const liveStore = () => 'baro-live-' + state.me.id;
function saveLiveShares() {
  if (!state.me) return;
  const list = [...liveShares].map(([id, s]) => ({ id, key: s.key, until: s.until }));
  if (list.length) localStorage.setItem(liveStore(), JSON.stringify(list));
  else localStorage.removeItem(liveStore());
}
function distance(a, b) {
  const r = Math.PI / 180;
  const x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  return Math.hypot(x, (b.lat - a.lat) * r) * 6371000;
}
function startLiveWatch(id, key, until, last = null) {
  if (liveShares.has(id) || until <= Date.now() || !navigator.geolocation) return false;
  const s = { key, until, last, sentAt: last ? Date.now() : 0 };
  s.watch = navigator.geolocation.watchPosition((pos) => onLivePosition(id, pos), () => {}, { enableHighAccuracy: true, maximumAge: 5000 });
  s.timer = setTimeout(() => stopLiveWatch(id), Math.min(until - Date.now(), 2 ** 31 - 1));
  liveShares.set(id, s);
  saveLiveShares();
  return true;
}
function stopLiveWatch(id) {
  const s = liveShares.get(id);
  if (!s) return;
  navigator.geolocation?.clearWatch(s.watch);
  clearTimeout(s.timer);
  clearTimeout(s.later);
  liveShares.delete(id);
  saveLiveShares();
}
// À la déconnexion : on arrête le suivi sur cet appareil
function stopAllLiveWatches() {
  for (const id of [...liveShares.keys()]) stopLiveWatch(id);
}
// Après un rechargement ou une reconnexion : on reprend les partages lancés depuis cet appareil
function resumeLiveShares() {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(liveStore()) || '[]'); } catch {}
  const resumed = list.filter((x) => x && typeof x.id === 'string' && convByKey(x.key) && startLiveWatch(x.id, x.key, Number(x.until)));
  saveLiveShares();
  if (resumed.length) toast(_t('📡 Partage de ta position en direct repris'));
}
function onLivePosition(id, pos) {
  const s = liveShares.get(id);
  const loc = cleanLoc({ lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy });
  if (!s || !loc) return;
  const since = Date.now() - s.sentAt;
  if (s.last && since < LIVE_MAX_GAP && distance(s.last, loc) < LIVE_MOVE) return; // presque pas bougé
  s.next = loc;
  if (since >= LIVE_MIN_GAP) return flushLive(id);
  s.later ??= setTimeout(() => { s.later = null; flushLive(id); }, LIVE_MIN_GAP - since);
}
async function flushLive(id) {
  const s = liveShares.get(id);
  if (!s?.next || s.sending) return;
  const loc = s.next;
  s.next = null;
  s.sending = true;
  s.sentAt = Date.now();
  try {
    const c = convByKey(s.key);
    if (!c) throw new Error(_t('Discussion introuvable'));
    await E2E.ready;
    if (!E2E.device) throw new Error(_t('Clé de chiffrement indisponible'));
    const { enc } = await encryptMessage(isGroup(c) ? c.members.map((x) => x.id) : [c.id], '', null, null, null, { loc, ex: id });
    liveCache.set(id, { iv: enc.iv, v: loc, pr: Promise.resolve(loc) }); // inutile de déchiffrer sa propre position
    await emit('location:update', { id, enc });
    s.last = loc;
  } catch (e) {
    if (/terminé|introuvable/.test(e.message)) stopLiveWatch(id); // arrêté depuis un autre appareil, ou supprimé
  } finally {
    s.sending = false;
  }
}
async function stopLiveShare(id) {
  try {
    await emit('location:stop', { id });
    stopLiveWatch(id);
    toast(_t('Partage de position arrêté'));
  } catch (e) {
    toast(e.message);
  }
}
function onLiveUpdated(m) {
  if (m.live?.stopped || !m.live) stopLiveWatch(m.id); // arrêté depuis un autre de mes appareils
  onEdited(m);
}

async function shareLocation() {
  const c = state.active;
  if (!c) return;
  modalRender = null;
  if (!window.isSecureContext) return closeModal(), toast(_t('Le partage de position nécessite https : ouvre Baro avec son adresse https'));
  if (!navigator.geolocation) return closeModal(), toast(_t('Cet appareil ne permet pas de partager ta position'));
  showModal(_t('Ma position'), [h('p', { class: 'note' }, _t('📍 Recherche de ta position…'))]);
  let pos;
  try {
    pos = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 }));
  } catch (e) {
    closeModal();
    return toast(e.code === 1
      ? _t('Accès à la position refusé : autorise-le dans les réglages (de l\'appli ou du navigateur), puis réessaie')
      : _t('Position introuvable pour le moment : active la localisation (GPS) et réessaie'));
  }
  if (state.active !== c || $('#modal').classList.contains('hidden')) return; // annulé entre-temps
  const loc = cleanLoc({ lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy });
  const buttons = [];
  const send = async (live = 0) => {
    buttons.forEach((b) => (b.disabled = true));
    try {
      const reply = replyFor(c);
      const m = await sendEncrypted(c, '', null, { kind: 'location', loc, ...(live ? { live } : {}) }, reply);
      clearReply(reply);
      closeModal();
      onMessage(m);
      if (live) startLiveWatch(m.id, c.key, m.live.until, loc);
    } catch (e) {
      buttons.forEach((b) => (b.disabled = false));
      toast(e.message);
    }
  };
  const once = h('button', { type: 'button', class: 'primary', onclick: () => send() }, _t('Envoyer ma position'));
  const liveBtns = LIVE_CHOICES.map(([d, label]) => h('button', { type: 'button', class: 'live-btn', onclick: () => send(d) }, label));
  buttons.push(once, ...liveBtns);
  showModal(_t('Ma position'), [
    h('div', { class: 'loc-preview' }, mapView(loc, 300, 180)),
    h('p', { class: 'note' }, _tr`Précision : ± ${fmtDist(loc.acc)}. Ta position est chiffrée : seules les personnes de cette discussion la verront.`),
    h('div', { class: 'live-choice' },
      h('div', { class: 'live-title' }, _t('📡 Partager en direct pendant…')),
      h('div', { class: 'live-btns' }, ...liveBtns),
      h('p', { class: 'note' }, _t('La carte se met à jour toute seule pendant que tu te déplaces, tant que Baro reste ouvert sur cet appareil. Tu peux arrêter à tout moment.'))),
  ], [h('button', { type: 'button', class: 'ghost', onclick: closeModal }, _t('Annuler')), once]);
}
function pickMedia() {
  const c = state.active;
  if (!c) return;
  const input = $('#mediaInput');
  input.value = '';
  input.onchange = async () => {
    const file = input.files[0];
    if (!file || state.active !== c) return;
    if (file.type.startsWith('video/')) return openVideoSend(c, file);
    let image;
    try {
      image = await resizeImage(file);
    } catch {
      return toast(_t('Impossible de lire cette photo ou cette vidéo'));
    }
    if (socket?.connected) toast(_t('Chiffrement et envoi de la photo…'));
    try {
      const reply = replyFor(c);
      // 📶 sans réseau : en attente 🕓, elle partira toute seule
      if (await sendOrQueue(c, { image }, reply, _t('ta photo partira toute seule'))) $('#toast').classList.add('hidden');
    } catch (err) {
      toast(err.message);
    }
  };
  input.click();
};

// ---------- Documents ----------
// N'importe quel fichier (PDF, Word, tableur…), 16 Mo maximum, chiffré comme une photo.
// Le nom et le contenu sont chiffrés ; le serveur sait seulement que c'est un document.
const FILE_MAX_BYTES = 16 * 1024 * 1024; // comme sur le serveur
const FILE_ICONS = [
  [/\.pdf$/i, '📕'], [/\.(docx?|odt|rtf|txt|md)$/i, '📝'], [/\.(xlsx?|ods|csv)$/i, '📊'], [/\.(pptx?|odp|key)$/i, '📽️'],
  [/\.(zip|rar|7z|tar|gz)$/i, '🗜️'], [/\.(mp3|m4a|wav|ogg|flac|aac)$/i, '🎵'], [/\.(jpe?g|png|gif|webp|heic|svg)$/i, '🖼️'],
  [/\.(mp4|mov|avi|mkv|webm)$/i, '🎬'], [/\.apk$/i, '📦'],
];
const fileIcon = (name) => FILE_ICONS.find(([re]) => re.test(name))?.[1] || '📄';
const fileExt = (name) => (/\.([a-z0-9]{1,6})$/i.exec(name)?.[1] || '').toUpperCase();
function pickDocument() {
  const c = state.active;
  if (!c) return;
  const input = $('#docInput');
  input.value = '';
  input.onchange = () => {
    const file = input.files[0];
    if (!file || state.active !== c) return;
    if (!file.size) return toast(_t('Ce fichier est vide'));
    if (file.size > FILE_MAX_BYTES) return toast(_tr`Document trop lourd (${fmtSize(file.size)}) : 16 Mo maximum`);
    openDocumentSend(c, file);
  };
  input.click();
}
function openDocumentSend(c, file) {
  modalRender = null;
  const caption = h('input', { class: 'doc-caption', maxlength: 2000, placeholder: _t('Ajouter un message (facultatif)') });
  const send = h('button', { type: 'button', class: 'primary' }, _t('Envoyer'));
  send.onclick = async () => {
    send.disabled = true;
    send.textContent = _t('Envoi…');
    try {
      const reply = replyFor(c);
      const sent = await sendEncrypted(c, caption.value.trim(), null, { kind: 'file', blob: file, name: file.name }, reply);
      clearReply(reply);
      closeModal();
      onMessage(sent);
    } catch (e) {
      send.disabled = false;
      send.textContent = _t('Envoyer');
      toast(e.message);
    }
  };
  caption.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send.click(); } });
  const name = cleanFileMeta({ n: file.name }).n;
  showModal(_t('Envoyer un document'), [
    h('div', { class: 'doc-card doc-preview' },
      h('span', { class: 'doc-icon' }, fileIcon(name)),
      h('div', { class: 'doc-body' }, h('div', { class: 'doc-name' }, name), h('div', { class: 'doc-meta' }, [fmtSize(file.size), fileExt(name)].filter(Boolean).join(' · ')))),
    caption,
    h('p', { class: 'note' }, _t(`Le document est chiffré : seules les personnes de cette discussion pourront l'ouvrir.`)),
  ], [h('button', { type: 'button', class: 'ghost', onclick: closeModal }, _t('Annuler')), send]);
}
// Dans la conversation : nom, taille ; un appui le télécharge (puis l'enregistre sur l'appareil)
function fileBubble(info) {
  const btn = h('span', { class: 'doc-dl', 'aria-hidden': 'true' }, '⬇️');
  const card = h('button', { type: 'button', class: 'doc-card', title: _t('Télécharger ') + info.n },
    h('span', { class: 'doc-icon' }, fileIcon(info.n)),
    h('div', { class: 'doc-body' }, h('div', { class: 'doc-name' }, info.n), h('div', { class: 'doc-meta' }, [info.s ? fmtSize(info.s) : '', fileExt(info.n)].filter(Boolean).join(' · '))),
    btn);
  card.onclick = async (e) => {
    e.stopPropagation();
    if (card.disabled) return;
    card.disabled = true;
    btn.textContent = '⏳';
    try {
      const url = await info.load();
      const a = h('a', { href: url, download: info.n, hidden: true });
      document.body.append(a);
      a.click();
      a.remove();
      btn.textContent = '✅';
    } catch {
      btn.textContent = '⬇️';
      toast(_t('Impossible de télécharger ce document'));
    }
    card.disabled = false;
  };
  return card;
}

// ---------- Sondages (groupes) ----------
// La question et les réponses sont chiffrées dans le message. Chaque vote est chiffré à part
// ({ vote: [numéros des réponses], rx: id du sondage }) : le serveur sait qui a voté, pas pour quoi.
const voteCache = new Map(); // « sondage|personne|iv » -> [réponses], null (en cours) ou false (illisible)
function votesOf(m, poll) {
  const out = new Map(); // personne -> [numéros des réponses]
  for (const [userId, v] of Object.entries(m.votes || {})) {
    if (isBlocked(userId) || !v?.enc) continue;
    const key = `${m.id}|${userId}|${v.enc.iv}`;
    const got = voteCache.get(key);
    if (got === undefined) {
      voteCache.set(key, null);
      decryptMessage({ id: key, from: userId, enc: v.enc, image: null })
        .then((p) => {
          const ok = !p.error && p.rx === m.id && Array.isArray(p.vote);
          const list = ok ? [...new Set(p.vote.filter((i) => Number.isInteger(i) && i >= 0 && i < poll.o.length))] : [];
          voteCache.set(key, list.length && (poll.multi || list.length === 1) ? list : false);
        })
        .catch(() => voteCache.set(key, false))
        .finally(scheduleRender);
    } else if (got) out.set(userId, got);
  }
  return out;
}

async function vote(m, poll, choice) {
  const c = state.active;
  if (!c || m.pollClosed) return;
  const mine = votesOf(m, poll).get(state.me.id) || [];
  // Un seul choix : toucher sa réponse la retire ; plusieurs choix : on coche / décoche
  const next = poll.multi
    ? (mine.includes(choice) ? mine.filter((i) => i !== choice) : [...mine, choice].sort((a, b) => a - b))
    : (mine.includes(choice) ? [] : [choice]);
  try {
    let enc = null;
    if (next.length) {
      await E2E.ready;
      if (!E2E.device) throw new Error(_t('Clé de chiffrement indisponible : recharge la page'));
      ({ enc } = await encryptMessage(c.members.map((x) => x.id), '', null, null, null, { rx: m.id, vote: next }));
      voteCache.set(`${m.id}|${state.me.id}|${enc.iv}`, next); // inutile de déchiffrer son propre vote
    }
    await emit('poll:vote', { id: m.id, enc });
  } catch (e) {
    toast(e.message);
  }
}

function pollBubble(m, poll) {
  const votes = votesOf(m, poll);
  const mine = votes.get(state.me.id) || [];
  const counts = poll.o.map((_, i) => [...votes.values()].filter((v) => v.includes(i)).length);
  const max = Math.max(...counts);
  const voters = votes.size;
  const closed = !!m.pollClosed;
  return h('div', { class: 'poll' + (closed ? ' closed' : '') },
    h('div', { class: 'poll-q' }, poll.q),
    h('div', { class: 'poll-hint' }, closed ? _t('🔒 Sondage terminé') : poll.multi ? _t('Choisis une ou plusieurs réponses') : _t('Choisis une réponse')),
    ...poll.o.map((label, i) => {
      const chosen = mine.includes(i);
      const pct = voters ? Math.round((counts[i] / voters) * 100) : 0;
      return h('button', {
        type: 'button', class: 'poll-opt' + (chosen ? ' chosen' : '') + (closed && counts[i] && counts[i] === max ? ' winner' : ''),
        disabled: closed, title: closed ? '' : chosen ? _t('Retirer mon vote') : _t('Voter'),
        onclick: (e) => { e.stopPropagation(); vote(m, poll, i); },
      },
      h('span', { class: 'poll-check' + (poll.multi ? ' multi' : '') }, chosen ? '✓' : ''),
      h('span', { class: 'poll-body' },
        h('span', { class: 'poll-line' }, h('span', { class: 'poll-label' }, label), h('span', { class: 'poll-count' }, String(counts[i]))),
        h('span', { class: 'poll-bar' }, h('span', { class: 'poll-fill', style: `width:${pct}%` }))));
    }),
    h('button', { type: 'button', class: 'poll-votes', onclick: (e) => { e.stopPropagation(); openPollVotes(m.id); } },
      voters ? _tr`${voters} ${voters > 1 ? _t('personnes ont') : _t('personne a')} voté · Voir les votes` : _t('Aucun vote pour le moment')));
}

// Qui a voté pour quoi (mis à jour en direct) ; l'auteur ou un administrateur peut terminer le sondage
function openPollVotes(id) {
  modalRender = () => renderPollVotes(id);
  renderPollVotes(id);
}
function renderPollVotes(id) {
  const c = state.active;
  const m = state.messages.find((x) => x.id === id) || hist.older.find((x) => x.id === id);
  const poll = m && plain(m).poll;
  if (!c || !poll) return closeModal();
  const votes = votesOf(m, poll);
  const sections = poll.o.map((label, i) => {
    const who = [...votes.entries()].filter(([, v]) => v.includes(i)).map(([u]) => u);
    return h('div', { class: 'poll-section' },
      h('div', { class: 'poll-section-head' }, h('b', {}, label), h('span', { class: 'muted' }, _tr` · ${who.length} vote${who.length > 1 ? 's' : ''}`)),
      ...(who.length ? who.map((u) => h('div', { class: 'row' }, avatar(c.members?.find((x) => x.id === u) || { username: memberName(c, u) }, 32),
        h('div', { class: 'body' }, h('div', { class: 'name' }, u === state.me.id ? _t('Toi') : memberName(c, u)))))
        : [h('p', { class: 'placeholder' }, _t('Personne'))]));
  });
  const canClose = !m.pollClosed && (m.from === state.me.id || c.admins?.includes(state.me.id));
  showModal(_t('Votes'), [
    h('p', { class: 'msg-summary' }, '📊 ' + poll.q),
    ...sections,
    h('p', { class: 'note' }, m.pollClosed ? _t('Ce sondage est terminé : on ne peut plus voter.') : _t('Les votes sont chiffrés : le serveur sait qui a voté, mais pas pour quelle réponse.')),
  ], canClose ? [h('button', { type: 'button', class: 'ghost', onclick: () => closePoll(m) }, _t('🔒 Terminer le sondage'))] : null);
}
async function closePoll(m) {
  if (!confirm(_t('Terminer ce sondage ? Plus personne ne pourra voter.'))) return;
  try {
    await emit('poll:close', { id: m.id });
    toast(_t('Sondage terminé'));
  } catch (e) {
    toast(e.message);
  }
}

function openPollCreate(c) {
  modalRender = null;
  const question = h('input', { class: 'doc-caption', maxlength: 300, placeholder: _t('Pose ta question') });
  const list = h('div', { class: 'poll-inputs' });
  const addOption = (focus = false) => {
    if (list.children.length >= POLL_MAX_OPTIONS) return;
    const input = h('input', { class: 'doc-caption poll-input', maxlength: 100, placeholder: _tr`Réponse ${list.children.length + 1}` });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); if (input === list.lastChild) addOption(true); else input.nextSibling?.focus(); }
    });
    list.append(input);
    more.classList.toggle('hidden', list.children.length >= POLL_MAX_OPTIONS);
    if (focus) input.focus();
  };
  const more = h('button', { type: 'button', class: 'poll-more', onclick: () => addOption(true) }, _t('➕ Ajouter une réponse'));
  const multi = h('input', { type: 'checkbox' });
  addOption();
  addOption();
  const create = h('button', { type: 'button', class: 'primary' }, _t('Créer le sondage'));
  create.onclick = async () => {
    const poll = cleanPoll({ q: question.value, o: [...list.children].map((x) => x.value), multi: multi.checked });
    if (!question.value.trim()) return toast(_t('Écris ta question'));
    if (!poll) return toast(_t('Il faut au moins 2 réponses'));
    const o = poll.o.map((x) => x.toLowerCase());
    if (new Set(o).size !== o.length) return toast(_t('Deux réponses sont identiques'));
    create.disabled = true;
    try {
      const sent = await sendEncrypted(c, '', null, { kind: 'poll', poll });
      closeModal();
      onMessage(sent);
    } catch (e) {
      create.disabled = false;
      toast(e.message);
    }
  };
  showModal(_t('Nouveau sondage'), [
    question,
    h('div', { class: 'sched-label' }, _t('Réponses')),
    list, more,
    h('label', { class: 'poll-multi' }, multi, _t(' Autoriser plusieurs réponses')),
    h('p', { class: 'note' }, _t('Le sondage et les votes sont chiffrés : seuls les membres du groupe voient la question, les réponses et qui a voté quoi.')),
  ], [h('button', { type: 'button', class: 'ghost', onclick: closeModal }, _t('Annuler')), create]);
  setTimeout(() => question.focus(), 50);
}

// ---------- Vidéos ----------
const VIDEO_MAX_BYTES = 16 * 1024 * 1024; // comme sur le serveur
const VIDEO_MAX_SECONDS = 3 * 60;
const VIDEO_SIZE = 640; // côté le plus long après compression
const fmtSize = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo` : `${Math.ceil(n / 1024)} Ko`);

// Ouvre la vidéo dans un <video> caché et attend ses informations
function loadVideo(file) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.preload = 'auto';
    v.muted = true;
    v.playsInline = true;
    v.onloadeddata = async () => {
      // Certains fichiers WebM n'indiquent pas leur durée : on va à la fin pour la connaître
      if (!Number.isFinite(v.duration)) {
        await new Promise((ok) => {
          const t = setTimeout(ok, 5000);
          v.ondurationchange = () => Number.isFinite(v.duration) && (clearTimeout(t), ok());
          v.currentTime = 1e9;
        });
        v.ondurationchange = null;
        await seekTo(v, 0);
      }
      resolve(v);
    };
    v.onerror = () => reject(new Error(_t('Impossible de lire cette vidéo sur cet appareil')));
    v.src = URL.createObjectURL(file);
  });
}
const seekTo = (v, t) => new Promise((resolve) => {
  v.onseeked = () => resolve();
  v.currentTime = t;
  setTimeout(resolve, 1500); // certains formats ne signalent pas la fin du déplacement
});
// Miniature JPEG assez petite pour voyager dans le message chiffré
function videoThumb(v) {
  const s = Math.min(1, 320 / Math.max(v.videoWidth, v.videoHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(v.videoWidth * s));
  c.height = Math.max(1, Math.round(v.videoHeight * s));
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  for (const q of [0.6, 0.45, 0.3]) {
    const url = c.toDataURL('image/jpeg', q);
    if (url.length < 30000) return url;
  }
  return null;
}
const canCompress = () => !!(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream && (window.AudioContext || window.webkitAudioContext));

// Recompresse la vidéo en la rejouant (en temps réel) dans un canvas réduit. onProgress(0..1)
async function compressVideo(v, onProgress, signal) {
  const s = Math.min(1, VIDEO_SIZE / Math.max(v.videoWidth, v.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((v.videoWidth * s) / 2) * 2;
  canvas.height = Math.round((v.videoHeight * s) / 2) * 2;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(30);
  // Le son passe par Web Audio vers l'enregistreur uniquement (rien n'est joué dans les haut-parleurs)
  const actx = new (window.AudioContext || window.webkitAudioContext)();
  let audioOk = false;
  try {
    const src = actx.createMediaElementSource(v);
    const dest = actx.createMediaStreamDestination();
    src.connect(dest);
    dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    audioOk = true;
  } catch { /* vidéo sans son exploitable : on garde l'image */ }
  await actx.resume().catch(() => {});
  const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
    .find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 600000, audioBitsPerSecond: 48000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  let stopped = false;
  const done = new Promise((resolve, reject) => {
    rec.onstop = () => resolve();
    v.onended = () => !stopped && (stopped = true, rec.stop());
    v.onerror = () => reject(new Error(_t('Lecture de la vidéo interrompue')));
    signal.onabort = () => { stopped = true; v.pause(); rec.state !== 'inactive' && rec.stop(); reject(new Error(_t('Envoi annulé'))); };
  });
  const draw = () => {
    if (stopped) return;
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    onProgress(Math.min(1, v.currentTime / v.duration));
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(draw);
    else requestAnimationFrame(draw);
  };
  await seekTo(v, 0);
  v.muted = !audioOk; // non muet pour que le son arrive à Web Audio
  rec.start(1000);
  try {
    await v.play();
  } catch {
    rec.stop();
    throw new Error(_t('Impossible de préparer la vidéo : réessaie en gardant Baro ouvert'));
  }
  draw();
  try {
    await done;
  } finally {
    stream.getTracks().forEach((t) => t.stop());
    actx.close().catch(() => {});
  }
  return new Blob(chunks, { type: (rec.mimeType || 'video/webm').split(';')[0] });
}

// Fenêtre d'aperçu avant l'envoi, puis compression éventuelle et envoi
async function openVideoSend(c, file) {
  modalRender = null;
  let v;
  try {
    v = await loadVideo(file);
  } catch (e) {
    return toast(e.message);
  }
  const d = v.duration;
  const tooLong = !Number.isFinite(d) || d > VIDEO_MAX_SECONDS;
  const needCompress = file.size > VIDEO_MAX_BYTES;
  await seekTo(v, Math.min(0.5, (d || 0) / 2));
  const th = videoThumb(v);
  const info = h('p', { class: 'note' }, `${fmtDuration(d)} · ${fmtSize(file.size)}`);
  const status = h('p', { class: 'note' });
  const bar = h('div', { class: 'progress hidden' }, h('span', {}));
  const send = h('button', { type: 'button', class: 'primary' }, _t('Envoyer'));
  const preview = h('video', { class: 'video-preview', src: v.src, controls: true, playsinline: true });
  const abort = new AbortController();
  const close = () => { abort.abort(); preview.pause(); closeModal(); URL.revokeObjectURL(v.src); };

  if (tooLong) {
    status.textContent = _tr`⚠️ Vidéo trop longue : ${fmtDuration(VIDEO_MAX_SECONDS)} maximum.`;
    send.disabled = true;
  } else if (needCompress && !canCompress()) {
    status.textContent = _t(`⚠️ Vidéo trop lourde (16 Mo maximum) et ce navigateur ne peut pas la compresser.`);
    send.disabled = true;
  } else if (needCompress) {
    status.textContent = _t('Elle sera compressée avant l\'envoi (cela prend à peu près la durée de la vidéo). Garde Baro ouvert pendant ce temps.');
  }

  send.onclick = async () => {
    send.disabled = true;
    send.textContent = _t('Envoi…');
    preview.pause();
    let blob = file;
    let w = v.videoWidth;
    let hh = v.videoHeight;
    try {
      if (needCompress) {
        bar.classList.remove('hidden');
        status.textContent = _t('Compression de la vidéo… 0 %');
        blob = await compressVideo(v, (p) => {
          bar.firstChild.style.width = `${Math.round(p * 100)}%`;
          status.textContent = _tr`Compression de la vidéo… ${Math.round(p * 100)} %`;
        }, abort.signal);
        const s = Math.min(1, VIDEO_SIZE / Math.max(w, hh));
        w = Math.round(w * s);
        hh = Math.round(hh * s);
        if (blob.size > VIDEO_MAX_BYTES) throw new Error(_tr`Même compressée, la vidéo est trop lourde (${fmtSize(blob.size)}). Coupe-la et réessaie.`);
        if (!blob.size) throw new Error(_t("La compression n'a rien produit : réessaie en gardant Baro ouvert"));
      }
      bar.classList.add('hidden');
      status.textContent = _tr`Chiffrement et envoi (${fmtSize(blob.size)})… cela peut prendre un moment.`;
      const reply = replyFor(c);
      const m = await sendEncrypted(c, '', null, { kind: 'video', blob, d, w, h: hh, th }, reply);
      clearReply(reply);
      if (abort.signal.aborted) return;
      close();
      onMessage(m);
    } catch (e) {
      if (abort.signal.aborted) return;
      status.textContent = '⚠️ ' + e.message;
      bar.classList.add('hidden');
      send.disabled = false;
      send.textContent = _t('Envoyer');
    }
  };
  showModal(_t('Envoyer une vidéo'), [preview, info, bar, status],
    [h('button', { type: 'button', class: 'small-btn ghost', onclick: close }, _t('Annuler')), send]);
  // Fermer la fenêtre (✕, clic à côté, Échap) annule aussi la compression
  const obs = new MutationObserver(() => {
    if ($('#modal').classList.contains('hidden')) { obs.disconnect(); abort.abort(); URL.revokeObjectURL(v.src); }
  });
  obs.observe($('#modal'), { attributes: true, attributeFilter: ['class'] });
}

// Affichage dans la conversation : miniature, puis vrai lecteur après un appui
const videoEls = new Map(); // id de message -> <video> (conservé entre deux réaffichages)
function videoBubble(id, info) {
  const existing = videoEls.get(id);
  if (existing) return existing;
  const ratio = info.w && info.h ? `${info.w} / ${info.h}` : '16 / 9';
  const label = h('span', { class: 'video-badge' }, `🎬 ${fmtDuration(info.d)}`);
  const btn = h('button', { type: 'button', class: 'video-play', title: _t('Lire la vidéo') }, '▶');
  const box = h('div', { class: 'video-thumb', style: `aspect-ratio:${ratio}` },
    info.th ? h('img', { src: info.th, alt: '' }) : null, btn, label);
  btn.onclick = async () => {
    btn.disabled = true;
    btn.textContent = '';
    btn.classList.add('loading');
    try {
      const url = await info.load();
      const player = h('video', { class: 'video-msg', src: url, controls: true, playsinline: true, style: `aspect-ratio:${ratio}` });
      videoEls.set(id, player);
      box.replaceWith(player);
      player.play().catch(() => {});
    } catch {
      btn.disabled = false;
      btn.classList.remove('loading');
      btn.textContent = '▶';
      toast(_t('Impossible de télécharger cette vidéo'));
    }
  };
  return box;
}

// Indicateur « en train d'écrire »
let typingSentTo = null; // clé de conversation
let typingStop;
$('#msgInput').addEventListener('input', () => {
  if (!state.active || !socket) return;
  if (typingSentTo !== state.active.key) {
    stopTyping();
    typingSentTo = state.active.key;
    socket.emit('typing', { ...keyFromTarget(typingSentTo), typing: true });
  }
  clearTimeout(typingStop);
  typingStop = setTimeout(stopTyping, 2500);
});
function stopTyping() {
  clearTimeout(typingStop);
  if (typingSentTo && socket) socket.emit('typing', { ...keyFromTarget(typingSentTo), typing: false });
  typingSentTo = null;
}

// ---------- Onglet Amis ----------
const searchInput = $('#searchInput');
let searchTimer;
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 250);
});

async function runSearch() {
  const q = searchInput.value.trim();
  const box = $('#searchResults');
  if (!q) return box.replaceChildren();
  try {
    const { users } = await emit('search', { q });
    if (searchInput.value.trim() !== q) return;
    if (!users.length) return box.replaceChildren(h('p', { class: 'placeholder' }, _t('Aucun utilisateur trouvé.')));
    box.replaceChildren(h('h3', {}, _t('Résultats')), ...users.map((u) => {
      let action;
      if (u.relation === 'friend') action = h('button', { type: 'button', class: 'small-btn ghost', onclick: () => openChatFromFriends(u.id) }, _t('Discuter'));
      else if (u.relation === 'blocked') action = h('button', { type: 'button', class: 'small-btn ghost', onclick: () => unblock(u) }, _t('Débloquer'));
      else if (u.relation === 'sent') action = h('span', { class: 'muted' }, _t('Demande envoyée'));
      else if (u.relation === 'received') action = h('button', { type: 'button', class: 'small-btn', onclick: () => respond(u.requestId, true) }, _t('Accepter'));
      else action = h('button', { type: 'button', class: 'small-btn', onclick: () => sendRequest(u.id) }, _t('Ajouter'));
      return h('div', { class: 'row' }, avatar(u, 40), h('div', { class: 'body' }, h('div', { class: 'name' }, u.username)), h('div', { class: 'actions' }, action));
    }));
  } catch (e) {
    toast(e.message);
  }
}

async function sendRequest(userId) {
  try {
    await emit('friend:request', { userId });
    toast(_t("Demande d'ami envoyée"));
  } catch (e) {
    toast(e.message);
  }
}
async function respond(id, accept) {
  try {
    await emit('friend:respond', { id, accept });
  } catch (e) {
    toast(e.message);
  }
}
async function removeFriend(f) {
  if (!confirm(_tr`Retirer ${f.username} de tes amis ?`)) return;
  try {
    await emit('friend:remove', { userId: f.id });
  } catch (e) {
    toast(e.message);
  }
}
function openChatFromFriends(id) {
  document.querySelector('.tabs button[data-tab="chats"]').click();
  openChat('u:' + id);
}

function renderFriends() {
  const badge = $('#reqBadge');
  badge.textContent = state.incoming.length;
  badge.classList.toggle('hidden', !state.incoming.length);

  const nodes = [h('button', { type: 'button', class: 'invite-btn', id: 'inviteBtn', onclick: () => openInvite() },
    h('span', { class: 'invite-icon' }, '🔗'),
    h('span', {}, h('b', {}, _t('Inviter un ami avec un lien')), h('br'), h('small', {}, _t('Par QR code, SMS, WhatsApp… Vous serez amis directement.'))))];
  if (state.incoming.length) {
    nodes.push(h('h3', {}, _t('Demandes reçues')));
    state.incoming.forEach((r) => nodes.push(h('div', { class: 'row' }, zoomUser(r.user, 40),
      h('div', { class: 'body' }, h('div', { class: 'name' }, r.user.username)),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'small-btn', onclick: () => respond(r.id, true) }, _t('Accepter')),
        h('button', { type: 'button', class: 'small-btn ghost', onclick: () => respond(r.id, false) }, _t('Refuser'))))));
  }
  if (state.outgoing.length) {
    nodes.push(h('h3', {}, _t('Demandes envoyées')));
    state.outgoing.forEach((r) => nodes.push(h('div', { class: 'row' }, zoomUser(r.user, 40),
      h('div', { class: 'body' }, h('div', { class: 'name' }, r.user.username), h('div', { class: 'preview' }, _t('En attente de réponse'))),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'small-btn ghost', onclick: () => emit('friend:remove', { userId: r.user.id }).catch((e) => toast(e.message)) }, _t('Annuler'))))));
  }
  nodes.push(h('h3', {}, _tr`Mes amis (${state.friends.length})`));
  if (!state.friends.length) nodes.push(h('p', { class: 'placeholder' }, _t('Cherche un pseudo ci-dessus pour envoyer une demande.')));
  [...state.friends].sort(byName).forEach((f) => nodes.push(h('div', { class: 'row' },
    h('div', { class: f.online ? 'dot-online' : '' }, zoomUser(f, 40)),
    h('div', { class: 'body' }, h('div', { class: 'name' }, f.username),
      h('div', { class: 'preview' }, f.about ? h('span', { class: 'friend-about' }, f.about) : presenceLabel(f))),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'small-btn ghost', onclick: () => openChatFromFriends(f.id) }, _t('Discuter')),
      h('button', { type: 'button', class: 'small-btn ghost', title: _t('Plus d\'options'), onclick: () => openUserSheet(f) }, '⋯')))));
  if (state.blocked.length) {
    nodes.push(h('h3', {}, _tr`Bloqués (${state.blocked.length})`));
    [...state.blocked].sort(byName).forEach((u) => nodes.push(h('div', { class: 'row' }, avatar(u, 40),
      h('div', { class: 'body' }, h('div', { class: 'name' }, u.username), h('div', { class: 'preview' }, _t('Ne peut plus te contacter'))),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'small-btn ghost', onclick: () => unblock(u) }, _t('Débloquer'))))));
  }
  $('#friendLists').replaceChildren(...nodes);
}

// ---------- Statuts ----------
async function loadStatuses() {
  const { groups, hidden, muted } = await emit('statuses:get');
  state.statusGroups = groups;
  state.statusHidden = hidden || [];
  state.statusMuted = muted || [];
  renderStatuses();
  refreshMyStoryViews();
}

function renderStatuses() {
  const mine = state.statusGroups.find((g) => g.user.id === state.me.id);
  const all = state.statusGroups.filter((g) => g.user.id !== state.me.id);
  const others = all.filter((g) => !isStatusMuted(g.user.id));
  const mutedGroups = all.filter((g) => isStatusMuted(g.user.id));
  const unseen = others.filter((g) => g.items.some((i) => !i.seen));
  const seen = others.filter((g) => g.items.every((i) => i.seen));

  // Appui long (ou clic droit) : masquer / afficher ses statuts
  const statusRow = (g) => h('button', {
    type: 'button', class: 'row' + (isStatusMuted(g.user.id) ? ' status-muted' : ''), 'data-user': g.user.id,
    onclick: () => openStory(g.user.id),
    oncontextmenu: (e) => { e.preventDefault(); openStatusActions(g.user); },
  },
    h('div', { class: 'ring' + (g.items.every((i) => i.seen) ? ' seen' : '') }, avatar(g.user, 44)),
    h('div', { class: 'body' }, h('div', { class: 'name' }, g.user.username), h('div', { class: 'preview' }, ago(g.items[g.items.length - 1].at))));

  const nodes = [
    h('div', { class: 'row' },
      h('div', { class: mine ? 'ring seen' : '', style: 'cursor:pointer', onclick: () => (mine ? openStory(state.me.id) : openComposer()) }, avatar(state.me, 44)),
      h('div', { class: 'body clickable', style: 'cursor:pointer', onclick: () => (mine ? openStory(state.me.id) : openComposer()) },
        h('div', { class: 'name' }, _t('Mon statut')),
        h('div', { class: 'preview' }, mine ? `${mine.items.length} statut(s) · ${ago(mine.items[mine.items.length - 1].at)}` : _t('Partage un texte, une photo ou une vidéo pendant 24 h'))),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'small-btn', onclick: openComposer }, _t('+ Nouveau')))),
    h('button', { type: 'button', class: 'status-privacy', id: 'statusPrivacy', onclick: openStatusPrivacy },
      _t('🔒 Qui voit mes statuts : '), h('b', {}, statusPrivacyLabel()), ' ›'),
  ];
  if (unseen.length) nodes.push(h('h3', {}, _t('Récents')), ...unseen.map(statusRow));
  if (seen.length) nodes.push(h('h3', {}, _t('Déjà vus')), ...seen.map(statusRow));
  if (!others.length) nodes.push(h('p', { class: 'placeholder' }, mutedGroups.length ? _t('Pas de nouveau statut.') : _t('Les statuts de tes amis apparaîtront ici.')));
  if (mutedGroups.length) {
    nodes.push(h('button', { type: 'button', class: 'muted-toggle', id: 'mutedToggle', 'aria-expanded': String(!!state.showMutedStatuses), onclick: () => { state.showMutedStatuses = !state.showMutedStatuses; renderStatuses(); } },
      _tr`🔕 Masqués (${mutedGroups.length}) `, state.showMutedStatuses ? '▴' : '▾'));
    if (state.showMutedStatuses) nodes.push(...mutedGroups.map(statusRow));
  }
  if (all.length) nodes.push(h('p', { class: 'status-tip' }, _t('Astuce : appui long sur un statut pour masquer les statuts de cet ami.')));
  $('#tab-status').replaceChildren(...nodes);
  // 🔵 Pastille sur l'onglet « Statuts » : un ami a publié quelque chose que je n'ai pas encore vu
  $('#statusDot').classList.toggle('hidden', !unseen.length);
  $('#statusDot').title = unseen.length ? _tr`Nouveaux statuts : ${unseen.map((g) => g.user.username).join(', ')}` : '';
}

// ---- Masquer les statuts d'un ami (il n'en sait rien, on peut annuler) ----
const isStatusMuted = (id) => (state.statusMuted || []).includes(id);
async function setStatusMuted(user, muted) {
  try {
    const res = await emit('status:mute', { userId: user.id, muted });
    state.statusMuted = res.muted;
    renderStatuses();
    if (story.userId === user.id) {
      $('#storyMute').textContent = muted ? '🔔' : '🔕';
      $('#storyMute').title = muted ? _t('Afficher à nouveau ses statuts') : _t('Masquer ses statuts');
    }
    if (modalRender) modalRender();
    toast(muted ? _tr`Statuts de ${user.username} masqués` : _tr`Statuts de ${user.username} à nouveau affichés`);
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}
function statusMuteRow(user) {
  const muted = isStatusMuted(user.id);
  const b = h('button', { type: 'button', class: 'sheet-action', id: 'statusMuteRow' },
    muted ? _tr`🔔 Afficher à nouveau les statuts de ${user.username}` : _tr`🔕 Masquer les statuts de ${user.username}`);
  // (la fiche d'un ami n'a pas de modalRender : on remplace juste le bouton)
  b.onclick = async () => { if (await setStatusMuted(user, !muted) && b.isConnected) b.replaceWith(statusMuteRow(user)); };
  return b;
}
function openStatusActions(user) {
  modalRender = () => showModal(user.username, [
    h('div', { class: 'sheet-head' }, avatar(user, 64), h('div', { class: 'name' }, user.username)),
    statusMuteRow(user),
    h('button', { type: 'button', class: 'sheet-action', onclick: () => { closeModal(); openStory(user.id); } }, _t('👁 Voir ses statuts')),
    h('p', { class: 'muted sheet-note' }, _tr`${user.username} ne sera pas prévenu. Ses statuts restent dans « Masqués », en bas de l'onglet.`),
  ]);
  modalRender();
}

// ---- Qui voit mes statuts : tous mes amis, sauf ceux que je coche ----
// (seuls les amis actuels comptent : un ancien ami ne voit déjà plus rien)
const statusHiddenFriends = () => state.friends.filter((f) => (state.statusHidden || []).includes(f.id));
function statusPrivacyLabel() {
  const n = statusHiddenFriends().length;
  return n ? _tr`tous sauf ${n} ami${n > 1 ? 's' : ''}` : _t('tous mes amis');
}
function openStatusPrivacy() {
  if (!state.friends.length) return toast(_t("Tu n'as pas encore d'amis : personne ne voit tes statuts"));
  modalRender = null;
  const picker = friendPicker(state.friends, state.statusHidden || []);
  const count = h('p', { class: 'privacy-count' });
  const paint = () => {
    const n = picker.selected().length;
    count.textContent = n ? _tr`🚫 ${n} ami${n > 1 ? 's' : ''} ne ${n > 1 ? 'verront' : 'verra'} pas tes statuts` : _t('✅ Tous tes amis voient tes statuts');
  };
  picker.nodes.forEach((n) => n.querySelector('input').addEventListener('change', paint));
  paint();
  const saveBtn = h('button', { type: 'button', class: 'primary' }, _t('Enregistrer'));
  saveBtn.onclick = async () => {
    saveBtn.disabled = true;
    try {
      // On garde aussi les exclus qui ne sont plus amis (s'ils redeviennent amis, ils restent exclus)
      const others = (state.statusHidden || []).filter((id) => !state.friends.some((f) => f.id === id));
      const { hidden } = await emit('status:privacy', { hidden: [...others, ...picker.selected()] });
      state.statusHidden = hidden;
      closeModal();
      renderStatuses();
      const n = statusHiddenFriends().length;
      toast(n ? _tr`Enregistré : ${n} ami${n > 1 ? 's' : ''} ne ${n > 1 ? 'verront' : 'verra'} pas tes statuts` : _t('Enregistré : tous tes amis voient tes statuts'));
    } catch (e) {
      toast(e.message);
      saveBtn.disabled = false;
    }
  };
  showModal(_t('Qui voit mes statuts'), [
    h('p', { class: 'muted' }, _t('Tous tes amis voient tes statuts, sauf ceux que tu coches ici. Le changement compte tout de suite, même pour les statuts déjà publiés.')),
    count,
    ...picker.nodes,
  ], [h('button', { type: 'button', class: 'small-btn ghost', onclick: closeModal }, _t('Annuler')), saveBtn]);
}

// Lecteur de statuts
const STORY_DURATION = 5000;
const story = { userId: null, index: 0, start: 0, raf: null, media: null, muted: false };

// Statut vidéo ou vocal : on arrête le précédent (sinon le son continue)
function stopStoryVideo() {
  if (!story.media) return;
  story.media.pause();
  story.media.removeAttribute('src');
  story.media.load();
  story.media = null;
}
function renderStorySound() {
  $('#storySound').classList.toggle('hidden', !story.media);
  $('#storySound').textContent = story.muted ? '🔇' : '🔊';
  $('#storySound').title = story.muted ? _t('Activer le son') : _t('Couper le son');
}
$('#storySound').onclick = () => {
  story.muted = !story.muted;
  if (story.media) story.media.muted = story.muted;
  renderStorySound();
};
document.addEventListener('visibilitychange', () => {
  if (!story.media) return;
  if (document.visibilityState === 'hidden') story.media.pause();
  else if (!locked && !story.paused) story.media.play().catch(() => {});
});

function openStory(userId, index = null) {
  const g = state.statusGroups.find((x) => x.user.id === userId);
  if (!g) return;
  story.userId = userId;
  story.index = index ?? Math.max(0, g.items.findIndex((i) => !i.seen));
  $('#statusViewer').classList.remove('hidden');
  showStoryItem();
}

// ---- Répondre à un statut : la réponse part en message privé (chiffré) à son auteur ----
// Pendant qu'on écrit, le statut est en pause.
function pauseStory() {
  if (story.paused) return;
  story.paused = true;
  story.pausedAt = performance.now();
  story.media?.pause();
}
function resumeStory() {
  if (!story.paused) return;
  story.paused = false;
  story.start += performance.now() - story.pausedAt; // le temps passé en pause ne compte pas
  if (story.media && !locked) story.media.play().catch(() => {});
}
// Petite miniature JPEG d'une photo de statut, pour l'aperçu dans la réponse
function statusThumb(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 120 / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.width * s));
      cv.height = Math.max(1, Math.round(img.height * s));
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      for (const q of [0.7, 0.5, 0.3]) {
        const url = cv.toDataURL('image/jpeg', q);
        if (url.length <= 16000) return resolve(url);
      }
      resolve(null);
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
// Aperçu du statut joint à une réponse ou une réaction
async function statusRef(item) {
  return {
    id: item.id,
    k: item.video ? 'video' : item.audio ? 'voice' : item.image ? 'photo' : 'text',
    t: (item.text || '').slice(0, 120),
    th: await statusThumb(item.video ? item.poster : item.image),
    bg: item.image || item.video ? null : item.bg,
  };
}

// Réactions rapides ❤️ 😂 … : enregistrée sur le statut + petit message chiffré « a réagi ❤️ à ton statut »
function storyReactions(g, item) {
  const bar = h('div', { class: 'story-reacts', id: 'storyReacts' });
  const paint = () => bar.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.e === item.myReaction));
  let busy = false;
  for (const e of STATUS_REACTIONS) {
    const b = h('button', { type: 'button', 'data-e': e, title: _t('Réagir ') + e, 'aria-label': _t('Réagir ') + e }, e);
    b.onclick = async () => {
      if (busy) return;
      b.classList.remove('pop');
      void b.offsetWidth; // relance l'animation
      b.classList.add('pop');
      if (item.myReaction === e) return toast(_t('Réaction déjà envoyée'));
      const c = friend(g.user.id);
      if (!c) return toast(_t("Vous n'êtes plus amis : impossible de réagir"));
      busy = true;
      try {
        const res = await emit('status:react', { id: item.id, emoji: e });
        item.myReaction = e;
        item.seen = true;
        paint();
        if (!res?.same) {
          const m = await sendEncrypted(c, e, null, null, null, false, { ...(await statusRef(item)), r: 1 });
          onMessage(m);
        }
        toast(_tr`Réaction ${e} envoyée à ${g.user.username}`);
      } catch (err) {
        toast(err.message);
      } finally {
        busy = false;
      }
    };
    bar.append(b);
  }
  paint();
  return bar;
}

function storyReplyForm(g, item) {
  const input = h('input', { type: 'text', id: 'storyReplyInput', maxlength: '2000', placeholder: _t('Répondre…'), autocomplete: 'off', enterkeyhint: 'send' });
  const send = h('button', { type: 'submit', class: 'story-reply-send', title: _t('Envoyer'), 'aria-label': _t('Envoyer la réponse') }, '➤');
  input.addEventListener('pointerdown', pauseStory);
  input.addEventListener('focus', pauseStory);
  input.addEventListener('input', pauseStory);
  input.addEventListener('blur', () => setTimeout(() => {
    if (!input.value.trim() && document.activeElement !== input && !send.disabled) resumeStory();
  }, 150));
  const form = h('form', { class: 'story-reply', id: 'storyReply' }, input, send);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    const c = friend(g.user.id);
    if (!c) return toast(_t("Vous n'êtes plus amis : impossible de répondre"));
    send.disabled = true;
    input.disabled = true;
    try {
      const m = await sendEncrypted(c, text, null, null, null, false, await statusRef(item));
      onMessage(m);
      input.value = '';
      toast(_t('Réponse envoyée à ') + g.user.username);
      input.blur();
      resumeStory();
    } catch (err) {
      toast(err.message);
    } finally {
      send.disabled = false;
      input.disabled = false;
    }
  };
  return form;
}

// ---- Qui a vu mon statut : liste des amis avec l'heure de la vue ----
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
function viewedAt(t) {
  if (!t) return _t('Vu plus tôt');
  const day = sameDay(t, Date.now()) ? _t("Aujourd'hui") : sameDay(t, Date.now() - 864e5) ? _t('Hier') : dayLabel(t);
  return `${day} à ${hhmm(t)}`;
}
function storyViewsButton(item) {
  const n = item.views || 0;
  const b = h('button', { type: 'button', class: 'story-views', id: 'storyViews' },
    n ? _tr`👁 Vu par ${plural(n, 'ami')}  ˄` : _t("👁 Personne ne l'a encore vu"));
  b.disabled = !n;
  b.onclick = openViewers;
  return b;
}
// Le statut affiché, relu dans les données à jour (elles changent quand un ami le regarde)
function currentMyStory() {
  const g = state.statusGroups.find((x) => x.user.id === state.me.id);
  return g?.items.find((i) => i.id === story.itemId) || null;
}
function viewersList(item) {
  const list = item.viewers || [];
  return h('div', { class: 'viewers-list' }, ...list.map((v) => h('div', { class: 'row' },
    avatar(v.user, 40),
    h('div', { class: 'body' }, h('div', { class: 'name' }, v.user.username), h('div', { class: 'preview' }, viewedAt(v.at))),
    STATUS_REACTIONS.includes(v.r) ? h('span', { class: 'viewer-react', title: _t('A réagi ') + v.r }, v.r) : null)));
}
function openViewers() {
  const item = currentMyStory();
  if (!item?.views) return;
  pauseStory();
  const title = h('div', { class: 'viewers-title' }, _tr`👁 Vu par ${plural(item.views, 'ami')}`);
  const close = h('button', { type: 'button', class: 'icon-btn', title: _t('Fermer'), onclick: () => closeViewers() }, '✕');
  const sheet = h('div', { class: 'viewers-sheet', role: 'dialog', 'aria-label': _t('Vu par') },
    h('div', { class: 'viewers-head' }, title, close), viewersList(item));
  const back = h('div', { class: 'story-viewers', id: 'storyViewers' }, sheet);
  back.onclick = (e) => { if (e.target === back) closeViewers(); };
  $('#statusViewer').append(back);
}
function closeViewers(resume = true) {
  const el = $('#storyViewers');
  if (!el) return;
  el.remove();
  if (resume) resumeStory();
}
// Un ami vient de voir le statut : on met à jour le compteur et la liste ouverte
function refreshMyStoryViews() {
  if (!story.itemId || story.userId !== state.me.id) return;
  const item = currentMyStory();
  if (!item) return;
  const b = $('#storyViews');
  if (b) b.replaceWith(storyViewsButton(item));
  const el = $('#storyViewers');
  if (el) {
    el.querySelector('.viewers-title').textContent = _tr`👁 Vu par ${plural(item.views, 'ami')}`;
    el.querySelector('.viewers-list').replaceWith(viewersList(item));
  }
}

function showStoryItem() {
  const g = state.statusGroups.find((x) => x.user.id === story.userId);
  if (!g || !g.items[story.index]) return closeStory();
  const item = g.items[story.index];
  const isMine = g.user.id === state.me.id;

  $('#storyBars').replaceChildren(...g.items.map((_, i) => h('div', {}, h('span', { style: `width:${i < story.index ? 100 : 0}%` }))));
  $('#storyAuthor').replaceChildren(avatar(g.user, 40), h('div', {}, h('div', { class: 'name' }, isMine ? _t('Mon statut') : g.user.username), h('div', { class: 'sub' }, ago(item.at))));
  $('#storyDelete').classList.toggle('hidden', !isMine);
  $('#storyMute').classList.toggle('hidden', isMine);
  $('#storyMute').textContent = isStatusMuted(g.user.id) ? '🔔' : '🔕';
  $('#storyMute').title = isStatusMuted(g.user.id) ? _t('Afficher à nouveau ses statuts') : _t('Masquer ses statuts');
  $('#statusViewer').style.background = item.image || item.video ? '#111' : item.bg;
  cancelAnimationFrame(story.raf);
  stopStoryVideo();
  story.paused = false;
  const caption = item.text ? h('div', { class: 'caption' }, item.text) : null;
  let v = null;
  const isAudio = !!item.audio && !item.video;
  let listenBtn = null;
  if (item.video) {
    v = h('video', { src: item.video, playsinline: true, preload: 'auto' });
    if (item.poster) v.poster = item.poster;
    v.muted = story.muted;
    story.media = v;
    $('#storyContent').replaceChildren(h('div', {}, v, caption));
  } else if (isAudio) {
    // Statut vocal : le son, sur le fond de couleur choisi, avec une grosse icône 🎤
    v = h('audio', { src: item.audio, preload: 'auto' });
    v.muted = story.muted;
    story.media = v;
    listenBtn = h('button', { type: 'button', class: 'story-listen hidden' }, _t('▶ Appuie pour écouter'));
    listenBtn.onclick = () => { v.play().catch(() => {}); listenBtn.classList.add('hidden'); };
    $('#storyContent').replaceChildren(h('div', { class: 'story-voice' },
      h('div', { class: 'story-voice-icon' }, '🎤'),
      h('div', { class: 'story-voice-time' }, _tr`Statut vocal · ${fmtDuration(item.d)}`),
      listenBtn, caption, v));
    v.onplay = () => $('#storyContent .story-voice')?.classList.add('playing');
    v.onpause = () => $('#storyContent .story-voice')?.classList.remove('playing');
  } else {
    $('#storyContent').replaceChildren(item.image
      ? h('div', {}, h('img', { src: item.image, alt: '' }), caption)
      : h('div', { class: 'text' }, item.text));
  }
  renderStorySound();
  story.itemId = item.id;
  closeViewers(false);
  if (isMine) $('#storyFooter').replaceChildren(storyViewsButton(item));
  else $('#storyFooter').replaceChildren(storyReactions(g, item), storyReplyForm(g, item));

  if (!isMine && !item.seen) {
    item.seen = true;
    emit('status:view', { id: item.id }).catch(() => {});
  }

  const bar = $('#storyBars').children[story.index].firstChild;
  story.start = performance.now();
  let timed = !v; // photo / texte : 5 s ; vidéo / vocal : suit la lecture
  if (v) {
    const shown = story.index;
    v.onended = () => story.media === v && story.index === shown && nextStory();
    v.onerror = () => {
      if (story.media !== v) return;
      $('#storyContent').replaceChildren(h('div', { class: 'text' }, isAudio ? _t('⚠️ Son illisible sur cet appareil') : _t('⚠️ Vidéo illisible sur cet appareil')), caption || '');
      story.media = null;
      renderStorySound();
      story.start = performance.now();
      timed = true;
    };
    v.play().catch(() => {
      if (story.media !== v) return;
      // Un statut vocal sans son n'a pas de sens : on attend un appui
      if (isAudio) return listenBtn.classList.remove('hidden');
      // Le navigateur refuse le son sans geste de l'utilisateur : on lit la vidéo sans le son
      story.muted = true;
      v.muted = true;
      renderStorySound();
      v.play().catch(() => {});
    });
  }
  const tick = (now) => {
    if (story.paused) { story.raf = requestAnimationFrame(tick); return; } // on écrit une réponse
    let p;
    if (timed) p = Math.min(1, (now - story.start) / STORY_DURATION);
    else p = Math.min(1, v.currentTime / (Number.isFinite(v.duration) && v.duration > 0 ? v.duration : item.d || 1));
    bar.style.width = p * 100 + '%';
    if (!timed || p < 1) story.raf = requestAnimationFrame(tick);
    else nextStory();
  };
  story.raf = requestAnimationFrame(tick);
}

function nextStory() {
  const g = state.statusGroups.find((x) => x.user.id === story.userId);
  if (g && story.index < g.items.length - 1) {
    story.index++;
    return showStoryItem();
  }
  closeStory();
}
function prevStory() {
  if (story.index > 0) story.index--;
  showStoryItem();
}
function closeStory() {
  cancelAnimationFrame(story.raf);
  stopStoryVideo();
  closeViewers(false);
  story.paused = false;
  story.itemId = null;
  $('#storyContent').replaceChildren();
  $('#storyFooter').replaceChildren();
  renderStorySound();
  $('#statusViewer').classList.add('hidden');
  story.userId = null;
  renderStatuses();
}
$('#storyNext').onclick = nextStory;
$('#storyPrev').onclick = prevStory;
$('#storyClose').onclick = closeStory;
$('#storyMute').onclick = () => {
  const g = state.statusGroups.find((x) => x.user.id === story.userId);
  if (g) setStatusMuted(g.user, !isStatusMuted(g.user.id));
};
$('#storyDelete').onclick = async () => {
  const g = state.statusGroups.find((x) => x.user.id === story.userId);
  const item = g?.items[story.index];
  if (!item || !confirm(_t('Supprimer ce statut ?'))) return;
  try {
    await emit('status:delete', { id: item.id });
    closeStory();
  } catch (e) {
    toast(e.message);
  }
};

// Création de statut
const STATUS_COLORS = ['#4a5fd8', '#6a1b9a', '#c62828', '#ef6c00', '#2e7d32', '#1565c0', '#37474f'];
const STATUS_VIDEO_SECONDS = 60; // comme sur le serveur
const STATUS_VOICE_SECONDS = 60; // comme sur le serveur
const composer = { color: 0, image: null, video: null, audio: null, rec: null, busy: null };

// ---- Statut vocal : enregistrement au micro dans la fenêtre « nouveau statut » ----
function stopComposerRec(keep) {
  const r = composer.rec;
  if (!r) return Promise.resolve(null);
  composer.rec = null;
  clearInterval(r.timer);
  const d = Math.min((Date.now() - r.start) / 1000, STATUS_VOICE_SECONDS);
  return new Promise((resolve) => {
    r.recorder.onstop = () => {
      r.stream.getTracks().forEach((t) => t.stop());
      resolve(keep ? { blob: new Blob(r.chunks, { type: (r.recorder.mimeType || 'audio/webm').split(';')[0] }), d } : null);
    };
    if (r.recorder.state === 'inactive') r.recorder.onstop();
    else r.recorder.stop();
  });
}
function clearComposerAudio() {
  stopComposerRec(false);
  if (composer.audio) URL.revokeObjectURL(composer.audio.url);
  composer.audio = null;
  $('#composeVoice').querySelector('audio')?.pause();
  $('#composeVoice').replaceChildren();
  $('#composeVoice').classList.add('hidden');
}
function renderComposerVoice() {
  const box = $('#composeVoice');
  box.classList.remove('hidden');
  if (composer.rec) {
    const time = h('div', { class: 'svrec-time', id: 'composeRecTime' }, `0:00 / ${fmtDuration(STATUS_VOICE_SECONDS)}`);
    box.replaceChildren(time, h('p', { class: 'compose-note' }, _t('Parle maintenant…')),
      h('div', { class: 'row-btns' },
        h('button', { type: 'button', id: 'composeRecStop', onclick: finishComposerRec }, _t('⏹ Terminer')),
        h('button', { type: 'button', onclick: () => { clearComposerAudio(); composerVoiceDone(); } }, _t('✕ Annuler'))));
  } else if (composer.audio) {
    box.replaceChildren(h('div', {}, _tr`🎤 Statut vocal · ${fmtDuration(composer.audio.d)}`),
      h('audio', { src: composer.audio.url, controls: true, preload: 'auto' }),
      h('div', { class: 'row-btns' },
        h('button', { type: 'button', onclick: () => { clearComposerAudio(); startComposerRec(); } }, _t('🔄 Recommencer')),
        h('button', { type: 'button', onclick: () => { clearComposerAudio(); composerVoiceDone(); } }, _t('🗑 Supprimer'))));
  }
}
// Retour à un statut texte (fond coloré, grand texte)
function composerVoiceDone() {
  $('#composeBody').classList.remove('has-image');
  $('#composeText').placeholder = _t('Écris un statut…');
  $('#statusComposer').style.background = STATUS_COLORS[composer.color];
}
async function startComposerRec() {
  if (composer.rec || composer.busy) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    return toast(window.isSecureContext
      ? _t("Ton navigateur ne permet pas d'enregistrer")
      : _t("L'enregistrement nécessite https : ouvre Baro avec son adresse sécurisée"));
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    return toast(e.name === 'NotAllowedError' ? _t('Autorise le micro pour Baro afin de pouvoir enregistrer') : _t('Micro introuvable ou déjà utilisé'));
  }
  if ($('#statusComposer').classList.contains('hidden') || composer.rec) return stream.getTracks().forEach((t) => t.stop());
  stopVoice();
  clearComposerMedia();
  const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 48000 });
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  composer.rec = { recorder, stream, chunks, start: Date.now() };
  recorder.start(1000);
  $('#composeBody').classList.add('has-image');
  $('#composeText').placeholder = _t('Ajoute une légende…');
  $('#statusComposer').style.background = STATUS_COLORS[composer.color];
  renderComposerVoice();
  composer.rec.timer = setInterval(() => {
    if (!composer.rec) return;
    const s = (Date.now() - composer.rec.start) / 1000;
    const el = $('#composeRecTime');
    if (el) el.textContent = `${fmtDuration(s)} / ${fmtDuration(STATUS_VOICE_SECONDS)}`;
    if (s >= STATUS_VOICE_SECONDS) finishComposerRec();
  }, 250);
}
async function finishComposerRec() {
  const a = await stopComposerRec(true);
  if (!a) return;
  if (a.d < 1 || !a.blob.size) {
    clearComposerAudio();
    composerVoiceDone();
    return toast(_t('Trop court : touche 🎤, parle, puis touche ⏹ Terminer'));
  }
  composer.audio = { ...a, url: URL.createObjectURL(a.blob) };
  renderComposerVoice();
}
$('#composeMic').onclick = startComposerRec;
// Le type exact que le serveur accepte pour un statut vocal
function audioMime(blob) {
  const t = (blob.type || '').split(';')[0].toLowerCase();
  return { 'audio/webm': 'audio/webm', 'video/webm': 'audio/webm', 'audio/ogg': 'audio/ogg', 'audio/mp4': 'audio/mp4', 'audio/x-m4a': 'audio/mp4' }[t] || null;
}

function clearComposerMedia() {
  clearComposerAudio();
  composer.image = null;
  if (composer.video) URL.revokeObjectURL(composer.video.el.src);
  composer.video = null;
  const cv = $('#composeVideo');
  cv.pause();
  cv.removeAttribute('src');
  cv.load();
  cv.classList.add('hidden');
  $('#composeImg').classList.add('hidden');
  $('#composeNote').classList.add('hidden');
  $('#composeBody').classList.remove('has-image');
}
function composerNote(text) {
  $('#composeNote').textContent = text || '';
  $('#composeNote').classList.toggle('hidden', !text);
}
function closeComposer() {
  composer.busy?.abort();
  composer.busy = null;
  clearComposerMedia();
  $('#composePublish').disabled = false;
  $('#composePublish').textContent = _t('Publier (visible 24 h)');
  $('#statusComposer').classList.add('hidden');
}
function openComposer() {
  closeComposer();
  composer.color = 0;
  $('#composeText').value = '';
  $('#composeText').placeholder = _t('Écris un statut…');
  $('#statusComposer').style.background = STATUS_COLORS[0];
  $('#statusComposer').classList.remove('hidden');
  $('#composeText').focus();
}
$('#composeClose').onclick = closeComposer;
// 📷 En haut de l'écran : publier tout de suite une photo (ou une vidéo) en statut
$('#statusCamBtn').onclick = () => { openComposer(); $('#composePhoto').click(); };
$('#composeColor').onclick = () => {
  composer.color = (composer.color + 1) % STATUS_COLORS.length;
  if (!composer.image && !composer.video) $('#statusComposer').style.background = STATUS_COLORS[composer.color]; // texte ou vocal
};
// Choisir une photo OU une vidéo pour un statut
// (nom différent du pickMedia des discussions : deux fonctions du même nom, la dernière remplaçait l'autre)
function pickStatusMedia() {
  return new Promise((resolve) => {
    const input = $('#mediaInput');
    input.value = '';
    input.onchange = () => resolve(input.files[0] || null);
    input.click();
  });
}
$('#composePhoto').onclick = async () => {
  if (composer.busy || composer.rec) return;
  const file = await pickStatusMedia();
  if (!file) return;
  if (file.type.startsWith('video/')) return composeWithVideo(file);
  let img;
  try {
    img = await resizeImage(file);
  } catch {
    return toast(_t('Impossible de lire cette image'));
  }
  clearComposerMedia();
  composer.image = img;
  $('#composeImg').src = img;
  $('#composeImg').classList.remove('hidden');
  composerShowsMedia();
};
function composerShowsMedia() {
  $('#composeBody').classList.add('has-image');
  $('#composeText').placeholder = _t('Ajoute une légende…');
  $('#statusComposer').style.background = '#111';
}
async function composeWithVideo(file) {
  let v;
  try {
    v = await loadVideo(file);
  } catch (e) {
    return toast(e.message);
  }
  const d = v.duration;
  if (!Number.isFinite(d) || d > STATUS_VIDEO_SECONDS + 0.5) {
    URL.revokeObjectURL(v.src);
    return toast(_tr`Vidéo trop longue (${fmtDuration(d)}) : ${STATUS_VIDEO_SECONDS} secondes maximum pour un statut`);
  }
  const needCompress = file.size > VIDEO_MAX_BYTES;
  if (needCompress && !canCompress()) {
    URL.revokeObjectURL(v.src);
    return toast(_t('Vidéo trop lourde (16 Mo maximum) et ce navigateur ne peut pas la compresser'));
  }
  await seekTo(v, Math.min(0.5, d / 2));
  const poster = videoThumb(v);
  clearComposerMedia();
  composer.video = { file, el: v, d, poster, needCompress };
  const cv = $('#composeVideo');
  cv.src = v.src;
  cv.classList.remove('hidden');
  cv.play().catch(() => {});
  composerShowsMedia();
  composerNote(`🎬 ${fmtDuration(d)} · ${fmtSize(file.size)}` + (needCompress ? _t(' · elle sera compressée avant la publication') : ''));
}
// Le type exact que le serveur accepte (mp4, webm ou mov)
function videoMime(blob, name = '') {
  const t = (blob.type || '').split(';')[0].toLowerCase();
  if (['video/mp4', 'video/webm', 'video/quicktime'].includes(t)) return t;
  if (/\.(mp4|m4v)$/i.test(name)) return 'video/mp4';
  if (/\.webm$/i.test(name)) return 'video/webm';
  if (/\.mov$/i.test(name)) return 'video/quicktime';
  return null;
}
$('#composePublish').onclick = async () => {
  const text = $('#composeText').value.trim();
  if (composer.rec) return toast(_t("Termine d'abord l'enregistrement (⏹ Terminer)"));
  if (!text && !composer.image && !composer.video && !composer.audio) return toast(_t('Écris un texte ou ajoute une photo, une vidéo ou un vocal'));
  const btn = $('#composePublish');
  const cv = composer.video;
  const ca = composer.audio;
  const abort = new AbortController();
  composer.busy = abort;
  btn.disabled = true;
  try {
    const payload = { text, image: composer.image, bg: STATUS_COLORS[composer.color] };
    if (cv) {
      let blob = cv.file;
      if (cv.needCompress) {
        $('#composeVideo').pause();
        btn.textContent = _t('Compression… 0 %');
        composerNote(_t('Compression de la vidéo : garde Baro ouvert pendant ce temps.'));
        blob = await compressVideo(cv.el, (p) => { btn.textContent = _tr`Compression… ${Math.round(p * 100)} %`; }, abort.signal);
        if (!blob.size) throw new Error(_t("La compression n'a rien produit : réessaie en gardant Baro ouvert"));
        if (blob.size > VIDEO_MAX_BYTES) throw new Error(_tr`Même compressée, la vidéo est trop lourde (${fmtSize(blob.size)}). Coupe-la et réessaie.`);
      }
      const mime = videoMime(blob, cv.file.name);
      if (!mime) throw new Error(_t('Format de vidéo non pris en charge (MP4 ou WebM)'));
      btn.textContent = _t('Publication…');
      composerNote(_tr`Envoi de la vidéo (${fmtSize(blob.size)})… cela peut prendre un moment.`);
      const data = await blobToDataUrl(blob);
      payload.video = 'data:' + mime + data.slice(data.indexOf(';base64,'));
      payload.poster = cv.poster;
      payload.d = Math.round(cv.d * 10) / 10;
      payload.image = null;
    } else if (ca) {
      const mime = audioMime(ca.blob);
      if (!mime) throw new Error(_t("Format d'enregistrement non pris en charge par ce navigateur"));
      btn.textContent = _t('Publication…');
      const data = await blobToDataUrl(ca.blob);
      payload.audio = 'data:' + mime + data.slice(data.indexOf(';base64,'));
      payload.d = Math.round(ca.d * 10) / 10;
      payload.image = null;
    }
    if (abort.signal.aborted) return;
    await emit('status:post', payload, cv || ca ? 180000 : 15000);
    if (abort.signal.aborted) return;
    composer.busy = null;
    closeComposer();
    toast(_t('Statut publié pour 24 h'));
  } catch (e) {
    if (abort.signal.aborted) return;
    composer.busy = null;
    btn.disabled = false;
    btn.textContent = _t('Publier (visible 24 h)');
    if (cv) composerNote('⚠️ ' + e.message);
    toast(e.message);
  }
};

// ---------- Appels vidéo (WebRTC, entre deux amis) ----------
// Les vidéos passent directement d'un navigateur à l'autre ; le serveur ne relaie que la « signalisation ».
// Serveurs STUN/TURN : demandés au serveur à chaque appel (les identifiants TURN sont temporaires).
// Le TURN relaie la vidéo quand la connexion directe est impossible (4G, pare-feu stricts).
const FALLBACK_ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }], turn: false };
let lastIce = FALLBACK_ICE;
async function iceConfig() {
  try {
    const { ok, error, ...cfg } = await emit('ice:config');
    lastIce = cfg;
  } catch {
    lastIce = FALLBACK_ICE; // serveur injoignable : on tente quand même en direct
  }
  return lastIce;
}
const rtcOptions = (cfg) => ({ iceServers: cfg.iceServers, iceTransportPolicy: cfg.iceTransportPolicy || 'all' });
const failedMsg = () => (lastIce.turn
  ? _t('La connexion a échoué')
  : _t('La connexion a échoué : vos réseaux bloquent la connexion directe (un serveur TURN est nécessaire, voir « Tester les appels »)'));
// Diagnostic : on demande au navigateur ses « candidats » de connexion, sans appeler personne.
//  host  = adresse locale ; srflx = adresse publique trouvée grâce au STUN ; relay = relais TURN qui répond
const candType = (c) => c.type || / typ (\w+)/.exec(c.candidate)?.[1];
async function testCalls() {
  modalRender = null;
  const out = h('div', {}, h('p', { class: 'note' }, _t('Test en cours (10 secondes au maximum)…')));
  showModal(_t('Tester les appels'), [out]);
  if (typeof RTCPeerConnection === 'undefined') return out.replaceChildren(h('p', { class: 'note' }, _t('❌ Ce navigateur ne gère pas les appels vidéo.')));
  const cfg = await iceConfig();
  const found = { host: false, srflx: false, relay: new Set() };
  const errors = new Map();
  const pc = new RTCPeerConnection({ iceServers: cfg.iceServers });
  pc.createDataChannel('test');
  await new Promise((done) => {
    const timer = setTimeout(done, 10000);
    pc.onicecandidate = (e) => {
      if (!e.candidate) return clearTimeout(timer), done();
      const t = candType(e.candidate);
      if (t === 'host') found.host = true;
      if (t === 'srflx') found.srflx = true;
      if (t === 'relay') found.relay.add(e.candidate.relayProtocol || e.candidate.protocol || 'udp');
    };
    pc.onicecandidateerror = (e) => {
      if (!/^turns?:/.test(e.url || '')) return;
      const why = e.errorCode === 401 ? _t('identifiants refusés (vérifie TURN_SECRET ou le mot de passe)')
        : e.errorCode === 701 ? _t('serveur injoignable (adresse, port ou pare-feu)')
        : `${e.errorCode} ${e.errorText || ''}`;
      errors.set(e.url, why);
    };
    pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(() => { clearTimeout(timer); done(); });
  });
  pc.close();
  if (!out.isConnected) return; // fenêtre fermée pendant le test
  const line = (icon, title, text) => h('div', { class: 'row', style: 'align-items:flex-start' },
    h('div', { style: 'font-size:22px;width:32px' }, icon),
    h('div', { class: 'body' }, h('div', { class: 'name' }, title), h('div', { class: 'preview', style: 'white-space:normal' }, text)));
  out.replaceChildren(
    line(found.srflx ? '✅' : '⚠️', _t('Connexion directe (STUN)'), found.srflx
      ? _t('Ton adresse publique a été trouvée : les appels directs sont possibles.')
      : _t("Adresse publique introuvable : ton réseau bloque peut-être l'UDP. Les appels sur le même Wi-Fi peuvent quand même marcher.")),
    !cfg.turn
      ? line('⚪', _t('Relais (TURN)'), _t("Pas de serveur TURN configuré. Sans lui, un appel peut échouer entre deux réseaux différents (4G ↔ Wi-Fi, réseau d'entreprise). Voir la section « Serveur TURN » du fichier README."))
      : found.relay.size
        ? line('✅', _t('Relais (TURN)'), _tr`Le serveur TURN répond (${[...found.relay].join(', ').toUpperCase()}) : les appels passeront même sur les réseaux difficiles.`
          + (cfg.iceTransportPolicy === 'relay' ? _t(' Mode test : tous les appels passent par le relais.') : ''))
        : line('❌', _t('Relais (TURN)'), _t('Le serveur TURN ne répond pas. ') + ([...errors.values()][0] || _t('Vérifie son adresse, ses ports (3478 UDP/TCP, 5349 TCP) et le pare-feu.'))),
    h('p', { class: 'note' }, _t('Le test ne contacte personne et ne montre ton adresse à personne.')),
  );
}

// audio : 📞 appel audio seul (pas de caméra : bien plus léger en 4G)
const call = { peerId: null, pc: null, stream: null, pendingIce: [], incomingOffer: null, ringTimer: null, audio: false, clock: null };

function signal(type, payload) {
  socket.emit('call:signal', { to: call.peerId, type, payload });
}
// Une offre sans piste vidéo = appel audio (le type d'appel voyage dans l'offre elle-même)
const isAudioOffer = (d) => typeof d?.sdp === 'string' && !/^m=video /m.test(d.sdp);
const fmtCallDur = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const mediaRefused = () => (call.audio ? _t('Accès au micro refusé') : _t('Accès à la caméra refusé'));

function showCall(text, incoming = false) {
  const f = friend(call.peerId);
  $('#callOverlay').classList.remove('hidden');
  $('#callOverlay').classList.toggle('audio', call.audio);
  $('#callInfo').replaceChildren(f ? avatar(f, 96) : '', h('div', {}, f?.username || ''), h('div', { class: 'call-state', style: 'font-size:16px;opacity:.85' }, text));
  $('#callInfo').classList.remove('hidden');
  $('#acceptCall').classList.toggle('hidden', !incoming);
}
// 📞 Appel audio connecté : le chronomètre remplace « Connexion… »
function startCallClock() {
  if (call.clock) return;
  const t0 = Date.now();
  const tick = () => { const el = $('#callInfo .call-state'); if (el) el.textContent = '📞 ' + fmtCallDur(Math.floor((Date.now() - t0) / 1000)); };
  tick();
  call.clock = setInterval(tick, 1000);
}

// 📹 Caméra en 720×480 à 24 images/s au plus : net sur un téléphone, et bien plus léger que la HD 1280×720
// (moins de données à envoyer : la vidéo tient sur une connexion faible et le téléphone chauffe moins)
// 📊 Économie de données : 480×360 à 15 images/s
const camSize = () => (dataSaver()
  ? { width: { ideal: 480, max: 480 }, height: { ideal: 360, max: 360 }, frameRate: { ideal: 15, max: 15 } }
  : { width: { ideal: 720, max: 720 }, height: { ideal: 480, max: 480 }, frameRate: { ideal: 24, max: 30 } });
const camConstraints = (facingMode) => ({ facingMode, ...camSize() });

// ---------- 📊 Économie de données (« vidéo légère », réglage de ce téléphone) ----------
// Pour ceux qui ont peu de forfait : la vidéo des appels est limitée à 300 kbit/s (≈ 2 Mo par minute
// au lieu de ≈ 11 Mo), en 480×360 et 15 images/s. Le son ne change pas.
const SAVER_MAX = { maxBitrate: 300000, maxFramerate: 15 };
function dataSaver() {
  try { return localStorage.getItem('dataSaver') === '1'; } catch { return false; }
}
function setDataSaver(on) {
  try { on ? localStorage.setItem('dataSaver', '1') : localStorage.removeItem('dataSaver'); } catch { /* stockage indisponible */ }
  applyDataSaverNow();
}
// Pendant un appel : appliqué tout de suite (caméra et débit), sans raccrocher
async function applyDataSaverNow() {
  for (const stream of [call.stream, gc.stream]) {
    const t = stream?.getVideoTracks()[0];
    if (t) await t.applyConstraints(camSize()).catch(() => {});
  }
  if (call.pc) await applyVideoLevel(call.pc, call.vq?.v || 'good');
  for (const p of gc.peers?.values() || []) await applyVideoLevel(p.pc, p.vq?.v || 'good');
  if (call.pc && call.ready && !call.reconnect) updateCallQuality();
}
function openDataSaver() {
  modalRender = () => {
    const on = dataSaver();
    showModal(_t('📊 Économie de données'), [
      h('label', { class: 'notif-opt' },
        h('input', { type: 'checkbox', id: 'dataSaverToggle', checked: on, onchange: (e) => { setDataSaver(e.target.checked); toast(e.target.checked ? _t('📊 Vidéo légère activée') : _t('Vidéo normale')); modalRender(); } }),
        h('div', {}, h('div', { class: 'name' }, _t('Vidéo légère pendant les appels')),
          h('div', { class: 'muted' }, _t('Pour ceux qui ont peu de forfait. L\'image est un peu moins nette, le son ne change pas.')))),
      h('div', { class: 'saver-table' },
        h('div', { class: on ? '' : 'on' }, h('b', {}, _t('📹 Vidéo normale')), h('span', {}, _t('jusqu\'à ≈ 11 Mo par minute'))),
        h('div', { class: on ? 'on' : '' }, h('b', {}, _t('📊 Vidéo légère')), h('span', {}, _t('≈ 2 Mo par minute au plus'))),
        h('div', {}, h('b', {}, _t('📞 Appel audio')), h('span', {}, _t('≈ 0,5 Mo par minute')))),
      h('p', { class: 'muted', style: 'font-size:13px;margin-top:10px' }, _t('Réglage de ce téléphone seulement. Il compte pour l\'image que TU envoies : ton ami peut l\'activer aussi de son côté. Pendant un appel, le changement est immédiat.')),
    ]);
  };
  modalRender();
}
async function getMedia() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error(_tr`${call.audio ? _t('Le micro') : _t('La caméra')} n'est accessible qu'en https ou sur localhost`);
  call.stream = await navigator.mediaDevices.getUserMedia(call.audio ? { audio: true } : { video: camConstraints('user'), audio: true }); // caméra avant au départ
  $('#localVideo').srcObject = call.audio ? null : call.stream;
  $('#localVideo').classList.remove('rear');
  $('#toggleMic').classList.remove('off');
  $('#toggleCam').classList.remove('off');
  if (call.audio) $('#flipCam').classList.add('hidden');
  else showFlipIfTwoCams($('#flipCam'));
}

// ---------- 🔄 Caméra avant / arrière pendant un appel ----------
// La nouvelle caméra remplace l'ancienne dans la connexion (replaceTrack) : l'appel n'est pas coupé.
let camRear = false; // caméra arrière en cours (pour ne pas mettre l'image en miroir)
let camSwitching = false;
async function showFlipIfTwoCams(btn) {
  btn.classList.add('hidden');
  camRear = false;
  try {
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    btn.classList.toggle('hidden', cams.length < 2);
  } catch { /* liste indisponible : pas de bouton */ }
}
// stream : flux envoyé ; pcs : connexions à mettre à jour ; videos : mes aperçus (miroir seulement pour la caméra avant)
async function switchCamera(stream, pcs, videos) {
  const old = stream?.getVideoTracks()[0];
  if (!old || camSwitching) return;
  camSwitching = true;
  const wasOn = old.enabled;
  const want = camRear ? 'user' : 'environment';
  const oldId = old.getSettings().deviceId;
  const open = (video) => navigator.mediaDevices.getUserMedia({ video, audio: false }).then((s) => s.getVideoTracks()[0]);
  // L'autre caméra : d'abord « arrière / avant » ; sinon (ordinateur, webcams…) la suivante de la liste
  const other = async () => {
    try { return await open(camConstraints({ exact: want })); } catch (e) { if (e.name === 'NotReadableError') throw e; }
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    const next = cams[(cams.findIndex((c) => c.deviceId === oldId) + 1) % cams.length];
    return next && next.deviceId !== oldId ? open({ deviceId: { exact: next.deviceId } }) : null;
  };
  let track = null;
  try {
    track = await other(); // l'ancienne caméra continue tant que la nouvelle n'est pas prête : pas d'image noire
  } catch {
    // Beaucoup de téléphones ne peuvent pas ouvrir deux caméras en même temps : on libère l'ancienne, et on réessaie
    old.stop();
    track = await other().catch(() => null);
  }
  const switched = !!track;
  if (!track && old.readyState === 'ended') { // échec : on remet la caméra d'avant
    track = await open(oldId ? { deviceId: { exact: oldId } } : { facingMode: camRear ? 'environment' : 'user' }).catch(() => null);
  }
  camSwitching = false;
  if (!track) return toast(old.readyState === 'live' ? _t("Pas d'autre caméra disponible") : _t('Caméra indisponible'));
  track.enabled = wasOn;
  // La nouvelle caméra est branchée sur l'appel AVANT d'arrêter l'ancienne
  for (const pc of pcs) {
    const sender = pc.getSenders().find((s) => s.track === old) || pc.getSenders().find((s) => s.track?.kind === 'video');
    await sender?.replaceTrack(track).catch(() => {});
  }
  stream.removeTrack(old);
  stream.addTrack(track);
  old.stop();
  if (switched) {
    const facing = track.getSettings().facingMode;
    camRear = facing ? facing === 'environment' : !camRear;
  }
  for (const v of videos) { if (!v) continue; v.srcObject = stream; v.classList.toggle('rear', camRear); }
  if (!switched) toast(_t("Pas d'autre caméra disponible"));
  else toast(camRear ? _t('📷 Caméra arrière') : _t('🤳 Caméra avant'));
}

function createPeer(cfg) {
  const pc = new RTCPeerConnection(rtcOptions(cfg));
  pc.onicecandidate = (e) => e.candidate && signal('ice', e.candidate);
  pc.ontrack = (e) => {
    const v = $('#remoteVideo');
    if (v.srcObject !== e.streams[0]) v.srcObject = e.streams[0];
    applySpeaker(v); // 🔊 sortie du son choisie
    if (call.audio) {
      startCallClock(); // 📞 on garde la photo de l'ami à l'écran
      // 📹 Il vient d'allumer sa caméra pendant l'appel audio
      if (e.track.kind === 'video' && call.ready) {
        toast(_tr`📹 ${friend(call.peerId)?.username || _t('Ton ami')} a allumé sa caméra${call.stream?.getVideoTracks().length ? '' : _t(' · touche 📹 pour allumer la tienne')}`);
        e.track.onunmute = refreshCallLayout;
      }
      refreshCallLayout();
    } else $('#callInfo').classList.add('hidden');
  };
  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    if (call.pc !== pc) return;
    // 🔄 Connexion perdue PENDANT l'appel (tunnel, changement Wi-Fi ↔ 4G…) : on la rétablit au lieu de raccrocher
    if ((s === 'failed' || s === 'disconnected') && call.ready) return startReconnect(pc);
    if (s === 'failed') return endCall(true, failedMsg()); // (jamais connectés : vraiment impossible)
    if (s === 'connected' && call.reconnect) return reconnected();
    if (s === 'connected' && !call.ready) {
      call.ready = true;
      prioritizeAudio(pc); // 🎙 le son passe avant l'image quand la connexion est juste
      refreshCallLayout();
      showSpeakerBtn($('#speakerBtn'));
      $('#recBtn').classList.toggle('hidden', !canRecordCall()); // ⏺️
      clearInterval(call.qTimer);
      call.qTimer = setInterval(updateCallQuality, 2000); // 📶
      updateCallQuality();
      if (call.autoRec) { call.autoRec = false; startCallRec('call'); } // « Appel vidéo enregistré »
    }
  };
  // 📹 Renégociation (une caméra s'allume pendant l'appel) : la 1re offre, elle, est faite à la main
  pc.onnegotiationneeded = async () => {
    if (!call.ready || call.pc !== pc) return;
    try {
      call.makingOffer = true;
      await pc.setLocalDescription();
      signal('reoffer', pc.localDescription);
    } catch (e) {
      console.warn('Renégociation :', e);
    } finally {
      call.makingOffer = false;
    }
  };
  call.stream.getTracks().forEach((t) => pc.addTrack(t, call.stream));
  call.pc = pc;
  return pc;
}

// Écran d'un appel commencé en audio : photo de l'ami tant qu'aucune caméra n'est allumée,
// sa vidéo dès qu'il allume la sienne, mon aperçu dès que j'allume la mienne
function refreshCallLayout() {
  if (!call.audio) return;
  const mine = !!call.stream?.getVideoTracks().length;
  const theirs = !!$('#remoteVideo').srcObject?.getVideoTracks().some((t) => t.readyState === 'live');
  const o = $('#callOverlay');
  o.classList.toggle('audio', !mine && !theirs);
  o.classList.toggle('no-local-video', !mine);
  $('#callInfo').classList.toggle('hidden', theirs);
  $('#toVideoBtn').classList.toggle('hidden', mine || !call.ready);
}

// 📹 Passer de l'audio à la vidéo sans raccrocher : j'allume ma caméra et on renégocie la connexion
async function upgradeToVideo() {
  if (!call.pc || !call.ready || call.upgrading || call.stream.getVideoTracks().length) return;
  call.upgrading = true;
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: camConstraints('user') });
    const track = s.getVideoTracks()[0];
    if (!call.pc) { track.stop(); return; } // (raccroché entre-temps)
    call.stream.addTrack(track);
    call.pc.addTrack(track, call.stream); // → renégociation (onnegotiationneeded)
    $('#localVideo').srcObject = call.stream;
    $('#localVideo').classList.remove('rear');
    $('#toggleCam').classList.remove('off');
    showFlipIfTwoCams($('#flipCam'));
    refreshCallLayout();
    toast(_t('📹 Ta caméra est allumée'));
  } catch (e) {
    toast(e.name === 'NotAllowedError' ? _t('Accès à la caméra refusé') : _t('Caméra indisponible'));
  } finally {
    call.upgrading = false;
  }
}
$('#toVideoBtn').onclick = upgradeToVideo;

// ---------- 🔊 Sortie du son (haut-parleur, casque, Bluetooth…) ----------
// Une appli web ne peut pas choisir l'écouteur du téléphone : c'est Android qui décide.
// Quand le navigateur le permet (setSinkId) et qu'il y a plusieurs sorties, on peut choisir.
let speakerId = ''; // '' = sortie par défaut
const canPickSpeaker = () => typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
async function audioOutputs() {
  try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput'); } catch { return []; }
}
async function showSpeakerBtn(btn) {
  btn.classList.add('hidden');
  if (!canPickSpeaker()) return;
  btn.classList.toggle('hidden', (await audioOutputs()).length < 2);
}
function applySpeaker(el) {
  if (!el || !canPickSpeaker()) return Promise.resolve();
  return el.setSinkId(speakerId).catch(() => {});
}
const callMediaEls = () => [$('#remoteVideo'), ...$('#gcallGrid').querySelectorAll('.tile:not(.mine) video')];
async function openSpeakerPicker() {
  const outs = await audioOutputs();
  const label = (d, i) => (d.deviceId === 'default' || d.deviceId === '' ? _t('🔈 Par défaut') : d.deviceId === 'communications' ? _t('📞 Communications')
    : /bluetooth|airpods|buds/i.test(d.label) ? '🎧 ' + d.label : /casque|headset|headphone|écouteur/i.test(d.label) ? '🎧 ' + d.label
    : '🔊 ' + (d.label || _t('Sortie ') + (i + 1)));
  showModal(_t('🔊 Sortie du son'), [
    ...outs.map((d, i) => h('button', {
      type: 'button', class: 'sheet-action' + (d.deviceId === (speakerId || 'default') ? ' active' : ''), 'data-sink': d.deviceId,
      onclick: async () => {
        speakerId = d.deviceId === 'default' ? '' : d.deviceId;
        await Promise.all(callMediaEls().map(applySpeaker));
        closeModal();
        toast(label(d, i));
      },
    }, label(d, i) + (d.deviceId === (speakerId || 'default') ? '  ✓' : ''))),
    h('p', { class: 'note' }, _t("Le passage écouteur ↔ haut-parleur du téléphone est réglé par Android : une appli web ne peut pas le choisir. Ici, tu choisis parmi les sorties que le téléphone propose (haut-parleur, casque, Bluetooth…).")),
  ]);
}
$('#speakerBtn').onclick = openSpeakerPicker;
$('#gcSpeaker').onclick = openSpeakerPicker;

// Caméra ouverte pour un appel qui s'est terminé pendant l'attente : on l'éteint
function stopOrphanStream() {
  if (call.peerId) return;
  call.stream?.getTracks().forEach((t) => t.stop());
  call.stream = null;
  $('#localVideo').srcObject = null;
}

async function flushIce() {
  for (const c of call.pendingIce) await call.pc.addIceCandidate(c).catch(() => {});
  call.pendingIce = [];
}

$('#callBtn').onclick = () => {
  const c = state.active;
  if (!c) return;
  if (isGroup(c)) return joinGroupCall(c.id); // lance l'appel, ou rejoint celui en cours
  startCall(c.id, false);
};
$('#audioCallBtn').onclick = () => {
  const c = state.active;
  if (!c) return;
  if (isGroup(c)) return joinGroupCall(c.id, true); // 📞 appel audio de groupe (ou rejoint celui en cours)
  startCall(c.id, true);
};

// Appelle un ami : audio = 📞 sans caméra, sinon 📹 vidéo (depuis la discussion, l'historique ou « Rappeler »)
async function startCall(peerId, audio) {
  if (!friend(peerId)) return toast(_t("Tu ne peux appeler que tes amis"));
  if (inAnyCall()) return toast(_t("Termine d'abord ton appel en cours"));
  // (même hors ligne : si Baro est fermé chez lui, une notification fait sonner son téléphone)
  call.peerId = peerId;
  call.audio = !!audio;
  call.caller = true;
  showCall(_t('Appel en cours…'));
  try {
    const [cfg] = await Promise.all([iceConfig(), getMedia()]);
    if (call.peerId !== peerId) return stopOrphanStream(); // raccroché entre-temps
    const pc = createPeer(cfg);
    await pc.setLocalDescription(await pc.createOffer());
    signal('offer', pc.localDescription);
    call.ringTimer = setTimeout(() => endCall(true, _t('Pas de réponse')), 40000);
  } catch (e) {
    endCall(false, e.name === 'NotAllowedError' ? mediaRefused() : e.message);
  }
}

async function onSignal({ from, type, payload }) {
  if (type === 'offer') {
    if (inAnyCall()) return socket.emit('call:signal', { to: from, type: 'busy' });
    call.peerId = from;
    call.incomingOffer = payload;
    call.audio = isAudioOffer(payload);
    call.caller = false;
    const what = call.audio ? _t('📞 Appel audio entrant') : _t('📹 Appel vidéo entrant');
    showCall(what.slice(3) + '…', true);
    startRingtone(); // 🎵
    if (document.hidden) notify(friend(from)?.username || _t('Appel'), what, 'u:' + from);
    return;
  }
  if (from !== call.peerId) return;
  if (type === 'answer') {
    clearTimeout(call.ringTimer);
    await call.pc.setRemoteDescription(payload);
    await flushIce();
  } else if (type === 'reoffer' && call.pc) {
    // 📹 Il allume sa caméra : on accepte la nouvelle offre. Si nous en faisions une au même moment,
    // celui qui a appelé garde la sienne (l'autre s'efface) : jamais de blocage.
    const pc = call.pc;
    if ((call.makingOffer || pc.signalingState !== 'stable') && call.caller) return;
    try {
      await pc.setRemoteDescription(payload);
      await pc.setLocalDescription();
      signal('reanswer', pc.localDescription);
    } catch (e) { console.warn('Renégociation :', e); }
  } else if (type === 'reanswer' && call.pc) {
    await call.pc.setRemoteDescription(payload).catch((e) => console.warn('Renégociation :', e));
  } else if (type === 'dnd') { // 🗓️ Il est « Occupé » / « En réunion » : ça n'a pas sonné chez lui
    const f = friend(from);
    endCall(false);
    showBusyNotice(f, payload);
  } else if (type === 'rec') { // ⏺️ Il enregistre l'appel (ou vient d'arrêter)
    const on = !!payload?.on;
    if (on !== !!call.peerRec) toast(`${on ? '🔴' : '⏹️'} ${friend(from)?.username || _t('Ton ami')} ${on ? _t("enregistre l'appel") : _t("a arrêté d'enregistrer")}`);
    call.peerRec = on;
    renderRecBadges();
  } else if (type === 'vpause') { // 📵 Sa connexion est trop faible : son image est en pause, l'appel continue
    call.peerPaused = !!payload?.on;
    const name = friend(from)?.username || _t('Ton ami');
    $('#peerPaused').textContent = _tr`📵 Image de ${name} en pause : sa connexion est faible. L'appel continue en audio, l'image reviendra toute seule.`;
    $('#peerPaused').classList.toggle('hidden', !call.peerPaused);
    if (!call.peerPaused) toast(_tr`📹 L'image de ${name} reprend`);
  } else if (type === 'ice') {
    if (call.pc?.remoteDescription) await call.pc.addIceCandidate(payload).catch(() => {});
    else call.pendingIce.push(payload);
  } else if (type === 'end') endCall(false, _t('Appel terminé'));
  else if (type === 'reject') endCall(false, _t('Appel refusé'));
  else if (type === 'busy') endCall(false, _t('Ton ami est déjà en appel'));
  else if (type === 'unavailable') endCall(false, _tr`${friend(from)?.username || _t('Ton ami')} n'est pas joignable pour le moment`);
  else if (type === 'ringing') { // 📲 Baro fermé chez lui : une notification fait sonner son téléphone
    if (call.pc && !call.pc.remoteDescription) {
      showCall(_t('📲 Ça sonne sur son téléphone…'));
      clearTimeout(call.ringTimer);
      call.ringTimer = setTimeout(() => endCall(true, _t('Pas de réponse')), 60000); // (le temps qu'il ouvre Baro)
    }
  }
  else if (type === 'limited') endCall(false, _tr`Doucement ! Tu lances trop d'appels. Réessaie dans ${payload?.wait || _t('un moment')}.`);
}

// 📲 Baro vient de s'ouvrir (souvent en touchant la notification d'appel) : un appel attend-il au serveur ?
async function checkPendingCall() {
  if (inAnyCall()) return;
  const r = await emit('call:pending').catch(() => null);
  const p = r?.call;
  if (!p || inAnyCall()) return;
  await onSignal({ from: p.from, type: 'offer', payload: p.payload });
  for (const ice of p.ice || []) await onSignal({ from: p.from, type: 'ice', payload: ice });
}

$('#acceptCall').onclick = async () => {
  stopRingtone();
  $('#acceptCall').classList.add('hidden');
  showCall(_t('Connexion…'));
  try {
    const peer = call.peerId;
    const [cfg] = await Promise.all([iceConfig(), getMedia()]);
    if (call.peerId !== peer) return stopOrphanStream(); // l'appelant a raccroché entre-temps
    const pc = createPeer(cfg);
    await pc.setRemoteDescription(call.incomingOffer);
    await flushIce();
    await pc.setLocalDescription(await pc.createAnswer());
    signal('answer', pc.localDescription);
  } catch (e) {
    endCall(true, e.name === 'NotAllowedError' ? mediaRefused() : e.message);
  }
};

$('#hangupBtn').onclick = () => endCall(true, null, call.incomingOffer && !call.pc ? 'reject' : 'end');

function endCall(notifyPeer, message, type = 'end') {
  if (notifyPeer && call.peerId && socket) signal(type, null);
  if (crec?.kind === 'call') stopCallRec(false); // ⏺️ fin de l'appel = fin de l'enregistrement (fichier proposé)
  stopRingtone();
  clearTimeout(call.ringTimer);
  clearInterval(call.clock);
  clearInterval(call.qTimer);
  stopReconnect();
  call.pc?.close();
  call.stream?.getTracks().forEach((t) => t.stop());
  Object.assign(call, { peerId: null, pc: null, stream: null, pendingIce: [], incomingOffer: null, audio: false, clock: null,
    ready: false, caller: false, makingOffer: false, upgrading: false, autoRec: false, peerRec: false, qPrev: null, qPoor: 0, qWarned: false, vq: null,
    reconnect: null, peerPaused: false });
  $('#callQuality').classList.add('hidden');
  $('#peerPaused').classList.add('hidden');
  $('#recBtn').classList.add('hidden');
  renderRecBadges();
  $('#remoteVideo').srcObject = null;
  $('#localVideo').srcObject = null;
  $('#callOverlay').classList.add('hidden');
  $('#callOverlay').classList.remove('audio', 'no-local-video');
  $('#toVideoBtn').classList.add('hidden');
  $('#speakerBtn').classList.add('hidden');
  if (message) toast(message);
}

$('#toggleMic').onclick = () => {
  const t = call.stream?.getAudioTracks()[0];
  if (!t) return;
  t.enabled = !t.enabled;
  $('#toggleMic').classList.toggle('off', !t.enabled);
};
$('#toggleCam').onclick = () => {
  const t = call.stream?.getVideoTracks()[0];
  if (!t) return upgradeToVideo(); // (appel audio : allumer la caméra)
  t.enabled = !t.enabled;
  $('#toggleCam').classList.toggle('off', !t.enabled);
};
$('#flipCam').onclick = () => switchCamera(call.stream, call.pc ? [call.pc] : [], [$('#localVideo')]);

// ---------- 📶 Qualité de la connexion pendant un appel ----------
// Mesurée par le navigateur (getStats) : temps de réponse (aller-retour) et paquets perdus depuis la mesure d'avant
const QUALITY = {
  good: { icon: '🟢', label: _t('Bonne connexion') },
  fair: { icon: '🟡', label: _t('Connexion moyenne') },
  poor: { icon: '🔴', label: _t('Connexion faible') },
};
async function measureQuality(pc, prev) {
  const stats = await pc.getStats();
  let rtt = null, lost = 0, recv = 0;
  stats.forEach((r) => {
    if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated && typeof r.currentRoundTripTime === 'number') rtt = r.currentRoundTripTime;
    if (r.type === 'inbound-rtp') { lost += Math.max(0, r.packetsLost || 0); recv += r.packetsReceived || 0; }
  });
  const dl = lost - (prev?.lost || 0), dr = recv - (prev?.recv || 0);
  return { rtt, loss: dl + dr > 0 ? Math.max(0, dl) / (dl + dr) : 0, lost, recv };
}
// rtt en secondes, loss entre 0 et 1
const qualityLevel = ({ rtt, loss }) => (rtt == null ? null : rtt < 0.3 && loss < 0.03 ? 'good' : rtt < 0.7 && loss < 0.1 ? 'fair' : 'poor');
const qualityDetail = (m) => _tr`Temps de réponse : ${Math.round((m.rtt || 0) * 1000)} ms · pertes : ${Math.round(m.loss * 100)} %`;

// Appel à deux : pastille en bas de l'écran ; conseil si la connexion reste faible en vidéo
function showCallQuality(level, m) {
  const el = $('#callQuality');
  if (!level) return el.classList.add('hidden');
  el.className = 'call-quality q-' + level;
  const light = call.vq?.v && call.vq.v !== 'good' && hasVideoSender(call.pc); // 🔄 image allégée en ce moment
  el.textContent = `${QUALITY[level].icon} ${QUALITY[level].label}${call.vq?.paused ? _t(' · 📵 ta vidéo en pause') : light ? _t(' · 📉 image allégée')
    : dataSaver() && hasVideoSender(call.pc) ? _t(' · 📊 vidéo légère') : ''}`;
  el.title = m ? qualityDetail(m) : '';
  call.qPoor = level === 'poor' ? (call.qPoor || 0) + 1 : 0;
  const camOn = call.stream?.getVideoTracks().some((t) => t.enabled);
  if (call.qPoor >= 2 && camOn && !call.qWarned) {
    call.qWarned = true;
    toast(_t('📶 Connexion faible : coupe ta caméra (📷) pour garder un bon son'));
  }
}
// ---------- 🔄 Reconnexion automatique pendant un appel à deux ----------
// La connexion lâche (tunnel, Wi-Fi ↔ 4G, réseau saturé) : on cherche un nouveau chemin (« ICE restart »)
// au lieu de raccrocher. On abandonne seulement après 30 s sans retrouver l'autre.
const RECONNECT_WAIT = 30000;
function startReconnect(pc) {
  if (call.reconnect) {
    if (pc.connectionState === 'failed') scheduleIceRestart(pc, 0); // (plus d'espoir sur l'ancien chemin)
    return;
  }
  call.reconnect = { since: Date.now() };
  showReconnecting();
  // L'appelant relance tout de suite ; l'autre un peu plus tard, si rien n'est arrivé entre-temps
  scheduleIceRestart(pc, call.caller ? 1500 : 5000);
  call.reconnect.giveUp = setTimeout(() => {
    if (call.pc === pc) endCall(true, _t('📶 Connexion perdue : l\'appel a été coupé. Rappelle quand le réseau revient.'));
  }, RECONNECT_WAIT);
}
function scheduleIceRestart(pc, delay) {
  if (!call.reconnect) return;
  clearTimeout(call.reconnect.timer);
  call.reconnect.timer = setTimeout(() => {
    if (call.pc !== pc || !call.reconnect || pc.connectionState === 'connected') return;
    try { pc.restartIce(); } catch { /* ancien navigateur */ }
    call.reconnect.tries = (call.reconnect.tries || 0) + 1;
    scheduleIceRestart(pc, 6000); // et on réessaie tant qu'on n'a pas retrouvé l'autre
  }, delay);
}
function reconnected() {
  clearTimeout(call.reconnect.timer);
  clearTimeout(call.reconnect.giveUp);
  call.reconnect = null;
  call.qPrev = null;
  toast(_t('✅ Reconnecté : l\'appel continue'));
  updateCallQuality();
}
function stopReconnect() {
  if (!call.reconnect) return;
  clearTimeout(call.reconnect.timer);
  clearTimeout(call.reconnect.giveUp);
  call.reconnect = null;
}
function showReconnecting() {
  const el = $('#callQuality');
  el.className = 'call-quality q-reconnect';
  el.textContent = _t('🔄 Reconnexion…');
  el.title = _t('La connexion a lâché : Baro cherche un autre chemin, sans raccrocher');
}

// 🎙 Le son d'abord : quand la connexion est juste, le navigateur sert le micro avant la caméra
async function prioritizeAudio(pc) {
  for (const s of pc?.getSenders() || []) {
    if (s.track?.kind !== 'audio') continue;
    const p = s.getParameters();
    if (!p.encodings?.length) p.encodings = [{}];
    Object.assign(p.encodings[0], { priority: 'high', networkPriority: 'high' });
    await s.setParameters(p).catch(() => { /* pas pris en charge : sans importance */ });
  }
}

// ---------- 📵 Vidéo en pause quand la connexion est trop faible (l'appel continue en audio) ----------
// Image déjà au plus léger et connexion toujours faible pendant 6 s : on arrête d'envoyer l'image (le son
// passe alors sans coupure). Elle reprend toute seule quand la connexion va mieux ; si ça rechute,
// on attend plus longtemps avant de réessayer (10 s, puis 20 s, 40 s…).
const VPAUSE_AFTER = 3; // mesures « faible » de suite (toutes les 2 s), image déjà au plus léger
async function autoPauseVideo(level) {
  const st = call.vq;
  if (!level || !st || !call.pc) return;
  if (!st.paused) {
    const sender = call.pc.getSenders().find((s) => s.track?.kind === 'video');
    if (!sender || !sender.track.enabled) { st.badRun = 0; return; } // pas d'image envoyée (ou caméra coupée par moi)
    st.badRun = level === 'poor' && st.v === 'poor' ? (st.badRun || 0) + 1 : 0;
    if (st.badRun < VPAUSE_AFTER) return;
    st.badRun = 0;
    st.okRun = 0;
    st.paused = sender;
    await sender.replaceTrack(null).catch(() => {});
    signal('vpause', { on: true });
    toast(_t('📵 Connexion trop faible : ta vidéo est en pause, l\'appel continue en audio'));
  } else {
    st.okRun = level !== 'poor' ? (st.okRun || 0) + 1 : 0;
    st.resumeAfter ||= 5; // 10 s de connexion correcte
    if (st.okRun < st.resumeAfter) return;
    const sender = st.paused;
    st.paused = null;
    st.okRun = 0;
    st.resumeAfter = Math.min(st.resumeAfter * 2, 40); // (si ça rechute : on attendra plus longtemps)
    const track = call.stream?.getVideoTracks()[0];
    if (track && track.readyState === 'live') await sender.replaceTrack(track).catch(() => {});
    st.v = 'poor'; // on reprend au plus léger, puis ça remonte si la connexion tient
    await applyVideoLevel(call.pc, 'poor');
    signal('vpause', { on: false });
    toast(_t('📹 Connexion meilleure : ta vidéo reprend'));
  }
}

async function updateCallQuality() {
  if (!call.pc || !call.ready || call.reconnect) return;
  try {
    const m = await measureQuality(call.pc, call.qPrev);
    call.qPrev = m;
    await onCallQuality(qualityLevel(m), m);
  } catch { /* mesure impossible : on réessaie au tour suivant */ }
}
// 🔄 Nouvelle mesure : on ajuste l'image envoyée, puis on affiche la pastille
async function onCallQuality(level, m) {
  if (!call.pc) return;
  call.vq ||= {};
  const changed = adaptVideo(call.vq, level);
  if (call.vq.v && call.vq.v !== 'good') await applyVideoLevel(call.pc, call.vq.v); // (aussi pour une caméra allumée après)
  else if (changed || dataSaver()) await applyVideoLevel(call.pc, 'good'); // (📊 vidéo légère : plafond dès le début)
  if (changed && hasVideoSender(call.pc)) {
    toast(changed === 'good' ? _t('📈 Connexion meilleure : image de nouveau en bonne qualité')
      : changed === 'poor' ? _t('📉 Connexion faible : image très allégée pour éviter les coupures')
        : _t('📉 Image allégée pour éviter les coupures'));
  }
  await autoPauseVideo(level); // 📵
  if (!call.pc || call.reconnect) return;
  showCallQuality(level, m);
}

// ---------- 🔄 Qualité de l'image adaptée à la connexion ----------
// Ce que j'envoie : débit maximum, résolution divisée par…, images par seconde
const VIDEO_STEPS = {
  good: { maxBitrate: 1500000, scaleResolutionDownBy: 1, maxFramerate: 30 },
  fair: { maxBitrate: 500000, scaleResolutionDownBy: 1.5, maxFramerate: 24 },
  poor: { maxBitrate: 150000, scaleResolutionDownBy: 3, maxFramerate: 12 },
};
const Q_ORDER = { good: 0, fair: 1, poor: 2 };
// 📊 Économie de données : jamais plus de 300 kbit/s ni 15 images/s, même avec une bonne connexion
function videoStep(level) {
  const s = VIDEO_STEPS[level];
  return dataSaver() ? { ...s, maxBitrate: Math.min(s.maxBitrate, SAVER_MAX.maxBitrate), maxFramerate: Math.min(s.maxFramerate, SAVER_MAX.maxFramerate) } : s;
}
const hasVideoSender = (pc) => !!pc?.getSenders().some((s) => s.track?.kind === 'video');
// Décide sans changer sans arrêt : on baisse après 2 mesures moins bonnes, on remonte d'un cran après 3 meilleures.
// Renvoie le nouveau niveau, ou null si rien ne change.
function adaptVideo(st, level) {
  if (!level) return null;
  const cur = st.v || 'good';
  if (Q_ORDER[level] > Q_ORDER[cur]) {
    st.up = 0;
    st.down = (st.down || 0) + 1;
    if (st.down >= 2) { st.down = 0; st.v = level; return level; }
  } else if (Q_ORDER[level] < Q_ORDER[cur]) {
    st.down = 0;
    st.up = (st.up || 0) + 1;
    if (st.up >= 3) { st.up = 0; st.v = cur === 'poor' ? 'fair' : 'good'; return st.v; }
  } else {
    st.up = st.down = 0;
  }
  return null;
}
async function applyVideoLevel(pc, level) {
  for (const s of pc?.getSenders() || []) {
    if (s.track?.kind !== 'video') continue;
    const p = s.getParameters();
    if (!p.encodings?.length) p.encodings = [{}];
    Object.assign(p.encodings[0], videoStep(level));
    await s.setParameters(p).catch((e) => console.warn('Qualité vidéo :', e.message));
  }
}
// Appel de groupe : un rond de couleur devant le nom de chacun
async function updateGroupQuality() {
  if (!gc.groupId) return;
  for (const [id, p] of gc.peers) {
    try {
      const m = await measureQuality(p.pc, p.qPrev);
      p.qPrev = m;
      const level = qualityLevel(m);
      // 🔄 l'image que J'envoie à cette personne s'adapte à notre connexion à tous les deux
      p.vq ||= {};
      const changed = adaptVideo(p.vq, level);
      if (p.vq.v && p.vq.v !== 'good') await applyVideoLevel(p.pc, p.vq.v);
      else if (changed || dataSaver()) await applyVideoLevel(p.pc, 'good');
      const name = $('#gcallGrid').querySelector(`[data-id="${id}"] .tile-name`);
      if (!name) continue;
      let dot = name.querySelector('.tile-net');
      if (!level) { dot?.remove(); continue; }
      if (!dot) { dot = h('span', { class: 'tile-net' }); name.prepend(dot); }
      dot.textContent = QUALITY[level].icon + ' ';
      dot.dataset.q = level;
      dot.title = `${QUALITY[level].label} · ${qualityDetail(m)}`;
    } catch { /* (connexion fermée entre-temps) */ }
  }
}

// ---------- 📞 Liste « Appeler » (bouton du haut de la discussion) ----------
function openCallMenu() {
  const c = state.active;
  if (!c) return;
  const grp = isGroup(c);
  modalRender = null;
  const item = (id, label, action) => h('button', { type: 'button', id, onclick: () => { closeModal(); action(); } }, label);
  showModal(grp ? _t('📞 Appel de groupe') : _t('📞 Appeler ') + convName(c), [
    h('div', { class: 'settings-list' },
      item('menuVideoCall', grp ? _t('📹 Appel vidéo de groupe') : _t('📹 Appel vidéo'), () => $('#callBtn').click()),
      item('menuAudioCall', grp ? _t('📞 Appel audio de groupe') : _t('📞 Appel audio'), () => $('#audioCallBtn').click()),
      canRecordCall() ? item('menuRecCall', _t('⏺️ Appel vidéo enregistré'), () => startRecordedCall(c)) : null),
    h('p', { class: 'muted', style: 'font-size:13px;margin:10px 4px 0' },
      canRecordCall()
        ? _t("⏺️ L'enregistrement (image et son de tout le monde) est gardé sur ton appareil. Les autres voient « 🔴 enregistre l'appel » tant qu'il dure. Pendant n'importe quel appel, le bouton ⏺️ le lance ou l'arrête.")
        : _t("⏺️ Ce navigateur ne sait pas enregistrer les appels."))]);
}
$('#callMenuBtn').onclick = openCallMenu;

// Appel vidéo qui s'enregistre tout seul dès qu'il est connecté
async function startRecordedCall(c) {
  if (isGroup(c)) {
    await joinGroupCall(c.id);
    if (gc.groupId === c.id) startCallRec('gc');
  } else {
    startCall(c.id, false);
    if (call.peerId === c.id) call.autoRec = true; // (lancé à la connexion, voir createPeer)
  }
}

// ---------- ⏺️ Enregistrer un appel (sur cet appareil) ----------
// Le son de tout le monde est mélangé (WebAudio) ; l'image est redessinée dans un canevas :
// à deux, sa vidéo en grand et la mienne en petit ; en groupe, la mosaïque des participants.
let crec = null; // { kind: 'call'|'gc', mr, chunks, ctx, dest, linked, canvas, draw, t0, timer, video }
const canRecordCall = () => typeof MediaRecorder !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext);
const recMime = (video) => (video ? ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'] : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'])
  .find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
const crecBtn = (kind) => $(kind === 'gc' ? '#gcRec' : '#recBtn');

// Les flux de l'appel (le mien et ceux des autres)
function crecStreams(kind) {
  if (kind === 'gc') return [gc.stream, ...[...$('#gcallGrid').querySelectorAll('.tile:not(.mine) video')].map((v) => v.srcObject)].filter(Boolean);
  return [call.stream, $('#remoteVideo').srcObject].filter(Boolean);
}
// Branche sur le mélange le son des personnes arrivées depuis (appel de groupe)
function crecLinkAudio() {
  if (!crec) return;
  for (const s of crecStreams(crec.kind)) for (const t of s.getAudioTracks()) {
    if (crec.linked.has(t.id) || t.readyState !== 'live') continue;
    crec.linked.add(t.id);
    try { crec.ctx.createMediaStreamSource(new MediaStream([t])).connect(crec.dest); } catch (e) { console.warn('Enregistrement :', e); }
  }
}
// Dessine une vidéo dans un rectangle (recadrée pour le remplir)
function crecDrawVideo(g, v, x, y, w, hh, mirror) {
  if (!v || !v.videoWidth || v.readyState < 2) return false;
  const s = Math.max(w / v.videoWidth, hh / v.videoHeight);
  const sw = w / s, sh = hh / s;
  g.save();
  g.beginPath(); g.rect(x, y, w, hh); g.clip();
  if (mirror) { g.translate(x * 2 + w, 0); g.scale(-1, 1); }
  g.drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, x, y, w, hh);
  g.restore();
  return true;
}
function crecFrame() {
  if (!crec?.canvas) return;
  const { canvas } = crec, g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  g.fillStyle = '#0b141a';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#fff';
  g.font = _tr`600 ${Math.round(H / 30)}px sans-serif`;
  if (crec.kind === 'call') {
    if (!crecDrawVideo(g, $('#remoteVideo'), 0, 0, W, H)) {
      g.textAlign = 'center';
      g.fillText(friend(call.peerId)?.username || '', W / 2, H / 2);
    }
    const lw = Math.round(W * 0.28), lh = Math.round(lw * 4 / 3);
    if (call.stream?.getVideoTracks().some((t) => t.enabled)) crecDrawVideo(g, $('#localVideo'), W - lw - 16, 16, lw, lh, !camRear);
  } else {
    const tiles = [...$('#gcallGrid').querySelectorAll('.tile')];
    const cols = Math.ceil(Math.sqrt(tiles.length || 1)), rows = Math.ceil((tiles.length || 1) / cols);
    const cw = W / cols, ch = H / rows;
    tiles.forEach((t, i) => {
      const x = (i % cols) * cw, y = Math.floor(i / cols) * ch;
      const mine = t.classList.contains('mine');
      if (gc.audio || !crecDrawVideo(g, t.querySelector('video'), x + 2, y + 2, cw - 4, ch - 4, mine && !camRear)) {
        g.fillStyle = '#1f2c34'; g.fillRect(x + 2, y + 2, cw - 4, ch - 4); g.fillStyle = '#fff';
      }
      g.textAlign = 'left';
      g.fillText(t.querySelector('.tile-name')?.textContent || '', x + 14, y + ch - 16);
    });
  }
}

function renderRecBadges() {
  const tick = (el, lines) => { el.replaceChildren(...lines.map((l) => h('span', {}, l))); el.classList.toggle('hidden', !lines.length); };
  const mine = crec ? _tr`🔴 Enregistrement ${fmtCallDur(Math.floor((Date.now() - crec.t0) / 1000))}` : null;
  // À deux : l'autre enregistre-t-il ?
  tick($('#recBadge'), [crec?.kind === 'call' ? mine : null,
    call.peerRec ? _tr`🔴 ${friend(call.peerId)?.username || _t('Ton ami')} enregistre l'appel` : null].filter(Boolean));
  // En groupe : la liste vient du serveur (gcall:state)
  const g = group(gc.groupId);
  const others = (gc.recording || []).filter((id) => id !== state.me?.id).map((id) => memberName(g || {}, id));
  tick($('#gcRecBadge'), [crec?.kind === 'gc' ? mine : null,
    others.length ? _tr`🔴 ${others.join(', ')} ${others.length > 1 ? 'enregistrent' : 'enregistre'} l'appel` : null].filter(Boolean));
  for (const k of ['call', 'gc']) {
    const on = crec?.kind === k;
    crecBtn(k).classList.toggle('rec-on', on);
    crecBtn(k).textContent = on ? '⏹️' : '⏺️';
    crecBtn(k).title = on ? _t("Arrêter l'enregistrement") : _t("Enregistrer l'appel");
  }
}

function startCallRec(kind) {
  if (crec) return;
  if (!canRecordCall()) return toast(_t('Ce navigateur ne sait pas enregistrer les appels'));
  if (kind === 'call' && !call.ready) return toast(_t("Attends que l'appel soit connecté pour l'enregistrer"));
  if (kind === 'gc' && !gc.groupId) return;
  const streams = crecStreams(kind);
  const video = kind === 'gc' ? !gc.audio : streams.some((s) => s.getVideoTracks().length);
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    ctx.resume?.().catch(() => {});
    const dest = ctx.createMediaStreamDestination();
    crec = { kind, ctx, dest, linked: new Set(), chunks: [], t0: Date.now(), video,
      key: kind === 'call' ? 'u:' + call.peerId : 'g:' + gc.groupId }; // (avec qui : pour « 📂 Mes enregistrements »)
    crecLinkAudio();
    const tracks = [...dest.stream.getAudioTracks()];
    if (video) {
      const v = kind === 'call' ? $('#remoteVideo') : null;
      const portrait = v?.videoWidth ? v.videoHeight > v.videoWidth : kind === 'call' && matchMedia('(orientation: portrait)').matches;
      crec.canvas = h('canvas', { width: portrait ? 540 : 960, height: portrait ? 960 : 540 });
      crecFrame();
      tracks.push(...crec.canvas.captureStream(15).getVideoTracks());
      crec.draw = setInterval(crecFrame, 1000 / 15);
    }
    const mime = recMime(video);
    crec.mr = new MediaRecorder(new MediaStream(tracks), mime ? { mimeType: mime } : undefined);
    const mine = crec; // (le dernier morceau arrive après stop(), quand crec est déjà vidé)
    crec.mr.ondataavailable = (e) => e.data.size && mine.chunks.push(e.data);
    crec.mr.onstop = () => saveCallRecording(mine);
    crec.mr.start(1000);
  } catch (e) {
    console.warn('Enregistrement :', e);
    cleanupCallRec();
    return toast(_t("Impossible d'enregistrer cet appel sur cet appareil"));
  }
  crec.timer = setInterval(() => { crecLinkAudio(); renderRecBadges(); }, 1000);
  // Les autres sont toujours prévenus
  if (kind === 'call') signal('rec', { on: true });
  else emit('gcall:rec', { groupId: gc.groupId, on: true }).catch(() => {});
  renderRecBadges();
  toast(_t("⏺️ Enregistrement lancé : les autres sont prévenus"));
}

// notify : prévenir les autres (inutile quand l'appel se termine)
function stopCallRec(notify = true) {
  if (!crec) return;
  const { kind, mr } = crec;
  if (notify) {
    if (kind === 'call' && call.peerId) signal('rec', { on: false });
    if (kind === 'gc' && gc.groupId) emit('gcall:rec', { groupId: gc.groupId, on: false }).catch(() => {});
  }
  crec.dur = Math.floor((Date.now() - crec.t0) / 1000);
  clearInterval(crec.timer);
  clearInterval(crec.draw);
  try { mr.state !== 'inactive' ? mr.stop() : saveCallRecording(crec); } catch { saveCallRecording(crec); }
  crec = null;
  renderRecBadges();
}
function cleanupCallRec() {
  if (!crec) return;
  clearInterval(crec.timer);
  clearInterval(crec.draw);
  crec.ctx?.close().catch(() => {});
  crec = null;
  renderRecBadges();
}

// Fichier prêt : on propose de le garder sur le téléphone ou de le partager
function saveCallRecording(r) {
  r.ctx?.close().catch(() => {});
  if (!r.chunks.length) return toast(_t("L'enregistrement est vide"));
  const type = r.mr?.mimeType || (r.video ? 'video/webm' : 'audio/webm');
  const blob = new Blob(r.chunks, { type });
  const d = new Date(r.t0);
  const pad = (n) => String(n).padStart(2, '0');
  const name = _tr`Baro-appel-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}h${pad(d.getMinutes())}.${type.includes('mp4') ? 'mp4' : 'webm'}`;
  const meta = { id: newRecId(), key: r.key, at: r.t0, dur: r.dur || 0, video: !!r.video, type, name, size: blob.size };
  // 📂 Gardé aussi dans Baro, sur cet appareil (jamais envoyé au serveur)
  const kept = storeRecording(meta, blob);
  showRecording(meta, blob, kept);
}

// ---------- 📂 Mes enregistrements (sur cet appareil : IndexedDB, jamais sur le serveur) ----------
const recsKey = () => 'recs:' + state.me?.id; // liste (sans les fichiers)
const recDataKey = (id) => 'recdata:' + state.me?.id + ':' + id;
const newRecId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
async function listRecordings() {
  try { return (await idbGet(recsKey())) || []; } catch { return []; }
}
async function storeRecording(meta, blob) {
  try {
    await idbSet(recDataKey(meta.id), { type: meta.type, bytes: await blob.arrayBuffer() });
    await idbSet(recsKey(), [meta, ...(await listRecordings())]);
    return true;
  } catch (e) {
    console.warn('Enregistrement non gardé :', e);
    return false; // (plus de place sur l'appareil…)
  }
}
async function deleteRecording(id) {
  await idbDel(recDataKey(id)).catch(() => {});
  await idbSet(recsKey(), (await listRecordings()).filter((x) => x.id !== id)).catch(() => {});
}
const recWhen = (at) => new Date(at).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// Lecture d'un enregistrement : ▶️, 💾 Enregistrer (fichier), 📤 Partager, 🗑️ Supprimer
// kept : promesse « gardé dans Baro ? » (juste après l'appel) ; back : retour à la liste
function showRecording(meta, blob, kept = null, back = null) {
  const url = URL.createObjectURL(blob);
  const file = typeof File !== 'undefined' ? new File([blob], meta.name, { type: meta.type }) : null;
  const canShare = !!(file && navigator.canShare?.({ files: [file] }));
  const note = h('p', { class: 'muted', id: 'recKept', style: 'font-size:13px' });
  if (kept) kept.then((ok) => { note.textContent = ok
    ? _t('📂 Gardé dans Baro sur cet appareil : ⋮ → ➕ Plus → « 📂 Mes enregistrements ».')
    : _t("⚠️ Pas assez de place pour le garder dans Baro : enregistre-le avant de fermer."); });
  const c = convByKey(meta.key);
  modalRender = null;
  showModal(kept ? _t('⏺️ Appel enregistré') : `${meta.video ? '📹' : '📞'} ${c ? convName(c) : _t('Appel')}`, [
    meta.video ? h('video', { src: url, controls: true, playsinline: true, style: 'width:100%;max-height:50vh;border-radius:10px;background:#000' })
      : h('audio', { src: url, controls: true, style: 'width:100%' }),
    h('p', { class: 'muted', style: 'font-size:13px' }, `${meta.video ? _t('📹 Vidéo') : _t('📞 Audio')} · ${recWhen(meta.at)} · ${fmtCallDur(meta.dur)} · ${fmtSize(blob.size)}`),
    note],
  [back ? h('button', { type: 'button', id: 'recBack', class: 'small-btn ghost', onclick: back }, _t('← Retour')) : null,
    h('a', { id: 'recSave', class: 'primary', href: url, download: meta.name, style: 'text-decoration:none;text-align:center' }, _t('💾 Enregistrer')),
    canShare ? h('button', { type: 'button', id: 'recShare', class: 'small-btn', onclick: () => navigator.share({ files: [file], title: meta.name }).catch(() => {}) }, _t('📤 Partager')) : null,
    !kept ? h('button', { type: 'button', id: 'recDelete', class: 'small-btn ghost danger', onclick: async () => {
      if (!confirm(_t('Supprimer cet enregistrement de Baro ?'))) return;
      await deleteRecording(meta.id);
      toast(_t('🗑️ Enregistrement supprimé'));
      back ? back() : closeModal();
    } }, '🗑️') : null]);
}

// 📂 Les enregistrements d'appels avec une personne (ou un groupe)
async function openRecordings(key, back = null) {
  const c = convByKey(key);
  const who = c ? convName(c) : '';
  const list = (await listRecordings()).filter((x) => x.key === key);
  const again = () => openRecordings(key, back);
  modalRender = null;
  showModal(_tr`📂 Mes enregistrements${who ? ' · ' + who : ''}`, list.length
    ? [h('div', { class: 'settings-list', id: 'recList' }, list.map((m) => h('button', { type: 'button', class: 'rec-row', 'data-rec': m.id, onclick: async () => {
        const d = await idbGet(recDataKey(m.id)).catch(() => null);
        if (!d) { await deleteRecording(m.id); toast(_t('Cet enregistrement n\'existe plus sur cet appareil')); return again(); }
        showRecording(m, new Blob([d.bytes], { type: d.type }), null, again);
      } }, `${m.video ? '📹' : '📞'} ${recWhen(m.at)} · ${fmtCallDur(m.dur)} · ${fmtSize(m.size)}`))),
      h('p', { class: 'muted', style: 'font-size:13px;margin-top:10px' }, _t('📱 Gardés seulement sur cet appareil (pas sur tes autres appareils, ni sur le serveur Baro).'))]
    : [h('p', { class: 'placeholder', id: 'recEmpty' }, _tr`Aucun appel enregistré${who ? ' avec ' + who : ''} sur cet appareil. Pendant un appel, touche ⏺️ pour l'enregistrer.`)],
  back ? h('button', { type: 'button', id: 'recsBack', class: 'small-btn ghost', onclick: back }, _t('← Retour')) : null);
}

$('#recBtn').onclick = () => (crec ? stopCallRec() : startCallRec('call'));
$('#gcRec').onclick = () => (crec ? stopCallRec() : startCallRec('gc'));

// ---------- 📋 Historique des appels (onglet « Appels ») ----------
// Tenu par le serveur (il relaie déjà les appels) : reçus, manqués, passés, avec la durée.
let callLog = [];
const callsSeenKey = () => 'baroCallsSeen:' + state.me?.id;
const callsSeen = () => { try { return +localStorage.getItem(callsSeenKey()) || 0; } catch { return 0; } };
const isMissedCall = (c) => c.to === state.me?.id && c.status !== 'done';
function fmtCallLength(s) {
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min${s % 60 ? ' ' + (s % 60) + ' s' : ''}` : _tr`${Math.floor(m / 60)} h ${m % 60} min`;
}
async function loadCalls() {
  const r = await emit('calls:list').catch(() => null);
  if (!r) return;
  callLog = r.calls;
  renderCalls();
}
function renderCalls() {
  const open = activeTab() === 'calls' && !$('#app').classList.contains('hidden');
  if (open && callLog[0] && callLog[0].at > callsSeen()) try { localStorage.setItem(callsSeenKey(), String(callLog[0].at)); } catch {}
  // Pastille : appels manqués depuis la dernière visite de l'onglet
  const missed = callLog.filter((c) => isMissedCall(c) && c.at > callsSeen()).length;
  $('#callsBadge').textContent = missed;
  $('#callsBadge').classList.toggle('hidden', !missed);
  if (!callLog.length) {
    return $('#tab-calls').replaceChildren(h('p', { class: 'muted', style: 'padding:24px;text-align:center' },
      _t('Aucun appel pour le moment. Touche 📞 (audio) ou 📹 (vidéo) en haut d\'une discussion pour appeler un ami.')));
  }
  const rows = callLog.map((c) => {
    const out = c.from === state.me.id;
    const f = friend(c.peer.id);
    const who = f || c.peer;
    const missed = isMissedCall(c);
    const label = out
      ? (c.status === 'done' ? _t('Appel passé') : c.status === 'rejected' ? _t('Refusé') : _t('Sans réponse'))
      : (c.status === 'done' ? _t('Appel reçu') : c.status === 'rejected' ? _t('Refusé') : _t('Appel manqué'))
      + (c.dnd ? (out ? ` (${c.dnd === 'meeting' ? _t('en réunion') : _t('occupé')})` : ` (${c.dnd === 'meeting' ? _t('📅 pendant ta réunion') : _t('🔴 tu étais occupé')})`) : '');
    const when = `${sameDay(c.at, Date.now()) ? '' : dayLabel(c.at) + ', '}${hhmm(c.at)}`;
    const row = h('div', { class: 'row call-row' + (missed ? ' missed' : ''), 'data-id': c.id, title: f ? _t('Ouvrir la discussion') : '' },
      avatar(who, 44),
      h('div', { class: 'body' },
        h('div', { class: 'name' }, who.username),
        h('div', { class: 'preview' },
          h('span', { class: 'call-dir', title: out ? _t('Sortant') : _t('Entrant') }, out ? '↗' : '↙'),
          ` ${label} · ${when}${c.status === 'done' ? ' · ' + fmtCallLength(c.dur) : ''}`)),
      f ? h('button', {
        type: 'button', class: 'icon-btn call-again', title: c.audio ? _t('Rappeler (audio)') : _t('Rappeler (vidéo)'),
        onclick: (e) => { e.stopPropagation(); startCall(f.id, c.audio); },
      }, c.audio ? '📞' : '📹') : null);
    if (f) row.onclick = () => openChatFromFriends(f.id);
    return row;
  });
  $('#tab-calls').replaceChildren(...rows,
    h('div', { style: 'padding:14px;text-align:center' },
      h('button', { type: 'button', class: 'small-btn', id: 'clearCalls', onclick: clearCalls }, _t("🗑️ Effacer l'historique"))));
}
async function clearCalls() {
  if (!confirm(_t("Effacer tout ton historique d'appels ?\n\n(Il reste chez tes amis.)"))) return;
  try {
    await emit('calls:clear');
    callLog = [];
    renderCalls();
    toast(_t('Historique des appels effacé'));
  } catch (e) { toast(e.message); }
}

// ---------- 🎵 Sonnerie d'appel et son des messages (quand Baro est à l'écran) ----------
// Sons fabriqués par le navigateur (Web Audio) : rien à télécharger. Quand Baro est fermé ou en
// arrière-plan, c'est Android qui joue le son des notifications (réglable dans les paramètres du téléphone).
const RINGTONES = [['classique', _t('📞 Classique')], ['douce', _t('🌙 Douce')], ['marimba', _t('🎶 Marimba')], ['bip', _t('📟 Bip')], ['none', _t('🔕 Silencieuse (vibreur)')]];
const MSG_SOUNDS = [['pop', _t('💧 Pop')], ['ding', _t('🔔 Ding')], ['goutte', _t('🫧 Goutte')], ['none', _t('🔕 Aucun son')]];
// [fréquence, début (s), durée (s), forme, volume, fréquence d'arrivée (glissando)]
const TONE_NOTES = {
  classique: [[880, 0, 0.3, 'sine', 0.25], [660, 0.35, 0.3, 'sine', 0.25], [880, 0.9, 0.3, 'sine', 0.25], [660, 1.25, 0.3, 'sine', 0.25]],
  douce: [[523, 0, 0.7, 'triangle', 0.2], [659, 0.45, 0.7, 'triangle', 0.2], [784, 0.9, 1.1, 'triangle', 0.2]],
  marimba: [[784, 0, 0.2, 'sine', 0.3], [988, 0.2, 0.2, 'sine', 0.3], [1175, 0.4, 0.2, 'sine', 0.3], [988, 0.6, 0.2, 'sine', 0.3], [784, 0.8, 0.35, 'sine', 0.3]],
  bip: [[1000, 0, 0.12, 'square', 0.07], [1000, 0.22, 0.12, 'square', 0.07], [1000, 0.44, 0.12, 'square', 0.07]],
  pop: [[520, 0, 0.09, 'sine', 0.3, 900]],
  ding: [[1320, 0, 0.6, 'sine', 0.2], [2640, 0, 0.35, 'sine', 0.05]],
  goutte: [[1400, 0, 0.16, 'sine', 0.25, 500]],
};
const RING_PERIOD = { classique: 3000, douce: 3200, marimba: 2400, bip: 1600 };
const soundKey = () => 'baroSounds:' + state.me?.id;
function soundPrefs() {
  try { return { ring: 'classique', msg: 'pop', ...JSON.parse(localStorage.getItem(soundKey()) || '{}') }; } catch { return { ring: 'classique', msg: 'pop' }; }
}
let audioCtxObj = null;
const soundLog = []; // sons joués (sert aussi aux tests)
function playNotes(name) {
  const notes = TONE_NOTES[name];
  if (!notes) return;
  soundLog.push(name);
  try {
    audioCtxObj ||= new (window.AudioContext || window.webkitAudioContext)();
    const ctx = audioCtxObj;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const t0 = ctx.currentTime + 0.03;
    for (const [f, start, dur, type, vol, to] of notes) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f, t0 + start);
      if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + start + dur);
      g.gain.setValueAtTime(0.0001, t0 + start);
      g.gain.exponentialRampToValueAtTime(vol, t0 + start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t0 + start);
      o.stop(t0 + start + dur + 0.05);
    }
  } catch { /* pas de son sur cet appareil */ }
}
let ringLoop = null;
// Sonnerie d'un appel entrant, en boucle jusqu'à décrocher / raccrocher (rien la nuit en 🔕 Ne pas déranger)
function startRingtone() {
  stopRingtone();
  const name = soundPrefs().ring;
  if (quietHours()) return;
  const once = () => {
    if (document.hidden) return; // (en arrière-plan, la notification sonne déjà)
    if (name !== 'none') playNotes(name);
    navigator.vibrate?.([600, 300, 600]);
  };
  once();
  ringLoop = setInterval(once, RING_PERIOD[name] || 3000);
}
function stopRingtone() {
  if (!ringLoop) return;
  clearInterval(ringLoop);
  ringLoop = null;
  navigator.vibrate?.(0);
}
function playMessageSound() {
  const name = soundPrefs().msg;
  if (name !== 'none' && !quietHours()) playNotes(name);
}
function openSoundSettings() {
  modalRender = null;
  const p = soundPrefs();
  const pick = (kind, list) => list.map(([id, label]) => h('label', { class: 'notif-opt sound-opt' },
    h('input', { type: 'radio', name: 'snd-' + kind, value: id, checked: p[kind] === id || null, onchange: () => { if (id !== 'none') playNotes(id); } }),
    h('span', {}, label),
    id !== 'none' ? h('button', { type: 'button', class: 'icon-btn small', title: _t('Écouter'), 'data-try': id, onclick: (e) => { e.preventDefault(); playNotes(id); } }, '▶️') : null));
  showModal(_t('🎵 Sonneries et sons'), [
    h('h3', {}, _t("Sonnerie d'appel")), ...pick('ring', RINGTONES),
    h('h3', {}, _t('Son des messages')), ...pick('msg', MSG_SOUNDS),
    h('p', { class: 'note' }, _t("Ces sons sont joués quand Baro est à l'écran. Quand Baro est fermé ou en arrière-plan, c'est Android qui joue le son des notifications : pour le changer, va dans les paramètres du téléphone → Applis → Baro → Notifications.")),
    h('button', {
      type: 'button', class: 'primary', id: 'soundSave',
      onclick: () => {
        const val = (k) => document.querySelector(`#modal input[name="snd-${k}"]:checked`)?.value;
        try { localStorage.setItem(soundKey(), JSON.stringify({ ring: val('ring') || 'classique', msg: val('msg') || 'pop' })); } catch {}
        closeModal();
        toast(_t('🎵 Sons enregistrés'));
      },
    }, _t('Enregistrer')),
  ]);
}

// ---------- 🗓️ Disponibilité : « Occupé » ou « En réunion » ----------
// Mes amis le voient en haut de notre discussion ; s'ils m'appellent, ça ne sonne pas et ils sont prévenus.
const BUSY = { busy: _t('🔴 Occupé'), meeting: _t('📅 En réunion') };
const activeBusy = (u) => (u?.busy && (!u.busy.until || u.busy.until > Date.now()) ? u.busy : null);
function busyLabel(b) {
  if (!b) return '';
  if (!b.until) return BUSY[b.kind] || BUSY.busy;
  const when = sameDay(b.until, Date.now()) ? hhmm(b.until) : `${dayLabel(b.until).toLowerCase()} ${hhmm(b.until)}`;
  return _tr`${BUSY[b.kind] || BUSY.busy} jusqu'à ${when}`;
}
function openBusySettings() {
  modalRender = null;
  const cur = activeBusy(state.me);
  const kinds = [['', _t('✅ Disponible')], ['busy', BUSY.busy], ['meeting', BUSY.meeting]];
  const durations = [[30, _t('30 min')], [60, _t('1 heure')], [120, _t('2 heures')], [240, _t('4 heures')], [480, _t('8 heures')], [0, _t("Jusqu'à ce que je change")]];
  const dur = h('select', { id: 'busyFor' }, ...durations.map(([m, l]) => h('option', { value: m, selected: m === 60 || null }, l)));
  const durRow = h('div', { class: 'field busy-for' + (cur ? '' : ' off') }, h('span', {}, _t('Pendant :')), dur);
  showModal(_t('🗓️ Disponibilité'), [
    cur ? h('p', { class: 'muted', style: 'margin:0 0 8px' }, _t('En ce moment : ') + busyLabel(cur)) : null,
    ...kinds.map(([k, l]) => h('label', { class: 'notif-opt' },
      h('input', { type: 'radio', name: 'busyKind', value: k, checked: (cur?.kind || '') === k || null, onchange: () => durRow.classList.toggle('off', !k) }),
      h('span', {}, l))),
    durRow,
    h('p', { class: 'note' }, _t("Pendant ce temps, les appels ne sonnent pas : celui qui t'appelle est prévenu tout de suite que tu es occupé, et son appel apparaît dans ton historique. Les messages arrivent normalement.")),
    h('button', {
      type: 'button', class: 'primary', id: 'busySave',
      onclick: async () => {
        const kind = document.querySelector('#modal input[name="busyKind"]:checked')?.value || '';
        try {
          const r = await emit('profile:busy', { kind, minutes: Number(dur.value) });
          if (r.busy) state.me.busy = r.busy; else delete state.me.busy;
          renderMe();
          closeModal();
          toast(r.busy ? busyLabel(r.busy) : _t('✅ Tu es de nouveau disponible'));
        } catch (e) { toast(e.message); }
      },
    }, _t('Enregistrer')),
  ]);
}
// Mon appel n'a pas sonné chez lui : il est occupé
function showBusyNotice(f, b) {
  const name = f?.username || _t('Ton ami');
  showModal(`${(BUSY[b?.kind] || BUSY.busy).split(' ')[0]} ${name}`, [
    h('p', { id: 'busyNotice' }, _tr`${name} est ${b?.kind === 'meeting' ? _t('en réunion') : _t('occupé(e)')}${b?.until ? _tr` jusqu'à ${hhmm(b.until)}` : ''}. Son téléphone n'a pas sonné : ton appel apparaîtra dans son historique.`),
    f ? h('button', { type: 'button', class: 'primary', onclick: () => { closeModal(); openChatFromFriends(f.id); } }, _t('💬 Lui écrire un message')) : null,
    h('button', { type: 'button', class: 'small-btn ghost', onclick: closeModal }, 'OK'),
  ]);
}

// ---------- Appels vidéo de groupe (WebRTC « mesh ») ----------
// Chaque participant a une connexion directe avec chacun des autres.
// Le nouvel arrivant appelle tous ceux déjà présents ; ceux-ci ne font que répondre.
const gc = { groupId: null, stream: null, ice: null, peers: new Map(), ringing: null, ringTimer: null };
const inAnyCall = () => !!call.peerId || !!gc.groupId;

// audio : 📞 appel audio de groupe (si un appel est déjà en cours, on le rejoint tel qu'il est)
async function joinGroupCall(groupId, audio = false) {
  if (inAnyCall()) return toast(_t("Termine d'abord ton appel en cours"));
  const g = group(groupId);
  if (!g) return;
  hideRing();
  gc.groupId = groupId;
  gc.audio = g.call?.length ? !!g.callAudio : !!audio;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error(_tr`${gc.audio ? _t('Le micro') : _t('La caméra')} n'est accessible qu'en https ou sur localhost`);
    [gc.ice, gc.stream] = await Promise.all([iceConfig(),
      navigator.mediaDevices.getUserMedia(gc.audio ? { audio: true } : { video: camConstraints('user'), audio: true })]);
  } catch (e) {
    gc.groupId = null;
    return toast(e.name === 'NotAllowedError' ? (gc.audio ? _t('Accès au micro refusé') : _t('Accès à la caméra refusé')) : e.message);
  }
  $('#gcMic').classList.remove('off');
  $('#gcCam').classList.remove('off');
  $('#groupCall').classList.toggle('audio', gc.audio);
  if (gc.audio) $('#gcFlip').classList.add('hidden');
  else showFlipIfTwoCams($('#gcFlip'));
  showSpeakerBtn($('#gcSpeaker'));
  $('#gcRec').classList.toggle('hidden', !canRecordCall()); // ⏺️
  clearInterval(gc.qTimer);
  gc.qTimer = setInterval(updateGroupQuality, 2000); // 📶
  gc.recording = group(groupId)?.callRecording || [];
  gc.hands = group(groupId)?.callHands || [];
  gc.micOff = group(groupId)?.callMicOff || [];
  renderRecBadges();
  $('#groupCall').classList.remove('hidden');
  addTile(state.me.id, gc.stream, true);
  renderCallTitle();
  if (state.active) renderChatHead();
  try {
    const { participants } = await emit('gcall:join', { groupId, audio: gc.audio });
    for (const id of participants) {
      const pc = groupPeer(id);
      await pc.setLocalDescription(await pc.createOffer());
      groupSignal(id, 'offer', pc.localDescription);
    }
  } catch (e) {
    leaveGroupCall(false, e.message);
  }
}

function leaveGroupCall(notifyServer = true, message) {
  if (!gc.groupId) return;
  if (crec?.kind === 'gc') stopCallRec(false); // (le serveur retire ma pastille 🔴 en même temps que moi)
  if (notifyServer && socket?.connected) socket.emit('gcall:leave', { groupId: gc.groupId }, () => {});
  for (const id of [...gc.peers.keys()]) closePeer(id);
  gc.stream?.getTracks().forEach((t) => t.stop());
  gc.groupId = null;
  gc.stream = null;
  gc.ice = null;
  gc.audio = false;
  gc.recording = [];
  gc.hands = [];
  gc.micOff = [];
  clearInterval(gc.qTimer);
  $('#gcAdminBtn').classList.add('hidden');
  $('#gcReactBar').classList.add('hidden');
  $('#gcReact').classList.remove('hand-on');
  document.querySelectorAll('.react-float').forEach((x) => x.remove());
  $('#gcHand').classList.remove('hand-on');
  $('#gcRec').classList.add('hidden');
  renderRecBadges();
  $('#gcallGrid').replaceChildren();
  $('#groupCall').classList.add('hidden');
  $('#groupCall').classList.remove('audio');
  $('#gcSpeaker').classList.add('hidden');
  if (state.active) renderChatHead();
  if (message) toast(message);
}

const groupSignal = (to, type, payload) => socket.emit('gcall:signal', { groupId: gc.groupId, to, type, payload });

// Crée (ou retrouve) la connexion avec un participant
function groupPeer(id) {
  const existing = gc.peers.get(id);
  if (existing) return existing.pc;
  const pc = new RTCPeerConnection(rtcOptions(gc.ice || FALLBACK_ICE));
  gc.peers.set(id, { pc, pendingIce: [] });
  gc.stream.getTracks().forEach((t) => pc.addTrack(t, gc.stream));
  pc.onicecandidate = (e) => e.candidate && groupSignal(id, 'ice', e.candidate);
  pc.ontrack = (e) => addTile(id, e.streams[0]);
  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    if (s === 'connected') prioritizeAudio(pc); // 🎙 le son passe avant l'image
    setTileState(id, s === 'failed' ? (lastIce.turn ? _t('Connexion impossible') : _t('Connexion impossible (serveur TURN nécessaire)')) :s === 'disconnected' ? _t('Connexion instable…') : s === 'connected' ? '' : null);
  };
  addTile(id, null); // vignette « Connexion… » en attendant la vidéo
  return pc;
}

async function flushGroupIce(id) {
  const p = gc.peers.get(id);
  if (!p) return;
  for (const c of p.pendingIce) await p.pc.addIceCandidate(c).catch(() => {});
  p.pendingIce = [];
}

async function onGroupSignal({ groupId, from, type, payload }) {
  if (groupId !== gc.groupId) return;
  try {
    if (type === 'offer') {
      const pc = groupPeer(from);
      await pc.setRemoteDescription(payload);
      await flushGroupIce(from);
      await pc.setLocalDescription(await pc.createAnswer());
      groupSignal(from, 'answer', pc.localDescription);
    } else if (type === 'answer') {
      const p = gc.peers.get(from);
      if (!p) return;
      await p.pc.setRemoteDescription(payload);
      await flushGroupIce(from);
    } else if (type === 'ice') {
      const p = gc.peers.get(from);
      if (!p) return;
      if (p.pc.remoteDescription) await p.pc.addIceCandidate(payload).catch(() => {});
      else p.pendingIce.push(payload);
    }
  } catch (e) {
    console.warn('Appel de groupe :', e);
  }
}

function closePeer(id) {
  const p = gc.peers.get(id);
  if (p) p.pc.close();
  gc.peers.delete(id);
  $('#gcallGrid').querySelector(`[data-id="${id}"]`)?.remove();
  layoutGrid();
  renderCallTitle();
}

// Vignettes vidéo
function addTile(id, stream, mine = false) {
  let tile = $('#gcallGrid').querySelector(`[data-id="${id}"]`);
  if (!tile) {
    const name = mine ? _t('Toi') : memberName(group(gc.groupId) || {}, id);
    const who = mine ? state.me : group(gc.groupId)?.members.find((m) => m.id === id) || { username: name };
    tile = h('div', { class: 'tile' + (mine ? ' mine' : ''), 'data-id': id },
      h('video', { autoplay: true, playsinline: true }),
      h('div', { class: 'tile-avatar' }, avatar(who, 72)), // 📞 appel audio : la photo à la place de la vidéo
      h('div', { class: 'tile-name' }, name),
      h('div', { class: 'tile-state' }, _t('Connexion…')));
    $('#gcallGrid').append(tile);
  }
  if (stream) {
    const video = tile.querySelector('video');
    video.muted = mine; // on ne s'entend pas soi-même
    video.srcObject = stream;
    if (!mine) applySpeaker(video); // 🔊
    setTileState(id, '');
  }
  layoutGrid();
  renderCallTitle();
  renderHands(); // ✋ (vignette arrivée après la main levée)
}

function setTileState(id, text) {
  if (text === null) return;
  const el = $('#gcallGrid').querySelector(`[data-id="${id}"] .tile-state`);
  if (el) el.textContent = text;
}

function layoutGrid() {
  const n = $('#gcallGrid').children.length;
  const narrow = matchMedia('(max-width: 760px)').matches;
  const cols = narrow ? (n <= 2 ? 1 : 2) : n <= 1 ? 1 : n <= 4 ? 2 : n <= 6 ? 3 : 4;
  $('#gcallGrid').style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
}
window.addEventListener('resize', () => gc.groupId && layoutGrid());

function renderCallTitle() {
  const g = group(gc.groupId);
  if (!g) return;
  const n = $('#gcallGrid').children.length;
  $('#gcallTitle').textContent = _tr`${gc.audio ? '📞' : '📹'} ${g.name} · ${n} participant${n > 1 ? 's' : ''}`;
}

$('#gcLeave').onclick = () => leaveGroupCall(true);
// on : rallumer (true) ou couper (false) mon micro ; les autres voient 🔇 sur ma vignette
function setGcMic(on) {
  const t = gc.stream?.getAudioTracks()[0];
  if (!t) return;
  t.enabled = on;
  $('#gcMic').classList.toggle('off', !on);
  if (gc.groupId) emit('gcall:mic', { groupId: gc.groupId, on }).catch(() => {});
}
$('#gcMic').onclick = () => {
  const t = gc.stream?.getAudioTracks()[0];
  if (t) setGcMic(!t.enabled);
};

// 👑 Administrateur du groupe : actions sur un participant (bouton ⋯ de sa vignette)
const isGcAdmin = () => !!group(gc.groupId)?.admins.includes(state.me?.id);
function openTileAdmin(id) {
  const g = group(gc.groupId);
  if (!g || !isGcAdmin()) return;
  const name = memberName(g, id);
  const act = (ev, done) => async () => {
    try {
      await emit(ev, { groupId: gc.groupId, userId: id });
      closeModal();
      toast(done);
    } catch (e) {
      toast(e.message);
    }
  };
  const hand = (gc.hands || []).includes(id), muted = (gc.micOff || []).includes(id);
  const otherAdmin = g.admins.includes(id); // (on ne retire pas un autre administrateur)
  modalRender = null;
  showModal(`👑 ${name}`, [h('div', { class: 'settings-list' },
    hand ? h('button', { type: 'button', id: 'admLowerHand', onclick: act('gcall:lowerHand', _tr`✋ Main de ${name} baissée`) }, _t('✋ Baisser sa main')) : null,
    !muted ? h('button', { type: 'button', id: 'admMute', onclick: act('gcall:muteUser', _tr`🔇 Micro de ${name} coupé`) }, _t('🔇 Couper son micro')) : null,
    !otherAdmin ? h('button', { type: 'button', id: 'admKick', class: 'danger', onclick: () => confirm(_tr`Retirer ${name} de l'appel ?\n\n${name} reste dans le groupe, mais ne pourra pas revenir dans cet appel.`) && act('gcall:kick', _tr`🚪 ${name} a été retiré(e) de l'appel`)() }, _t("🚪 Retirer de l'appel")) : null),
  !hand && muted && otherAdmin ? h('p', { class: 'placeholder', id: 'admNothing' }, _t(`Sa main est baissée et son micro déjà coupé.`)) : null,
  h('p', { class: 'muted', style: 'font-size:13px;margin:10px 4px 0' }, _t('Cette personne est prévenue, et peut rallumer son micro quand elle veut.'))]);
}
// 👑 Menu de l'administrateur pour tout l'appel
function openGcAdminMenu() {
  if (!gc.groupId || !isGcAdmin()) return;
  modalRender = null;
  showModal(_t('👑 Appel de groupe'), [h('div', { class: 'settings-list' },
    h('button', { type: 'button', id: 'admMuteAll', onclick: async () => {
      try {
        const { count } = await emit('gcall:muteAll', { groupId: gc.groupId });
        closeModal();
        toast(count ? _tr`🔇 ${count} personne${count > 1 ? 's' : ''} en sourdine` : _t('Personne d\'autre dans l\'appel'));
      } catch (e) {
        toast(e.message);
      }
    } }, _t('🔇 Tout le monde en sourdine'))),
  h('p', { class: 'muted', style: 'font-size:13px;margin:10px 4px 0' },
    _t('Coupe le micro de tous les autres participants (pas le tien). Chacun est prévenu et peut rallumer son micro pour parler.')),
  h('p', { class: 'muted', style: 'font-size:13px;margin:6px 4px 0' }, _t("Pour une seule personne (micro, main levée, la retirer de l'appel) : bouton ⋯ sur sa vignette."))]);
}
$('#gcAdminBtn').onclick = openGcAdminMenu;
// Ce qu'un administrateur vient de faire sur moi
function onGcAdmin({ groupId, by, action, all }) {
  if (groupId !== gc.groupId) return;
  const who = memberName(group(groupId) || {}, by);
  if (action === 'kick') {
    leaveGroupCall(false, _tr`🚪 ${who} (admin) t'a retiré de l'appel`);
  } else if (action === 'mute') {
    setGcMic(false);
    toast(all ? _tr`🔇 ${who} (admin) a mis tout le monde en sourdine · touche 🎙 pour parler` : _tr`🔇 ${who} (admin) a coupé ton micro · touche 🎙 pour le rallumer`);
  } else if (action === 'hand') {
    toast(_tr`✋ ${who} (admin) a baissé ta main`);
  }
}
$('#gcCam').onclick = () => {
  const t = gc.stream?.getVideoTracks()[0];
  if (!t) return;
  t.enabled = !t.enabled;
  $('#gcCam').classList.toggle('off', !t.enabled);
};
// ✋ Lever la main : un ✋ (avec son rang) sur la vignette de chacun, dans l'ordre où les mains se sont levées
function renderHands() {
  const hands = gc.hands || [];
  for (const tile of $('#gcallGrid').querySelectorAll('.tile')) {
    const i = hands.indexOf(tile.dataset.id);
    tile.classList.toggle('hand-up', i >= 0);
    // 🔇 micro coupé, et 👑 bouton ⋯ des administrateurs sur les vignettes des autres
    const id = tile.dataset.id, mine = id === state.me?.id;
    const off = (gc.micOff || []).includes(id);
    let mic = tile.querySelector('.tile-mic');
    if (off && !mic) tile.append(h('div', { class: 'tile-mic', title: _t('Micro coupé') }, '🔇'));
    if (!off) mic?.remove();
    let adm = tile.querySelector('.tile-admin');
    if (!mine && isGcAdmin() && !adm) tile.append(h('button', { type: 'button', class: 'tile-admin', title: _t('Actions (administrateur)'), 'aria-label': _t('Actions (administrateur)'), onclick: () => openTileAdmin(id) }, '⋯'));
    if ((mine || !isGcAdmin()) && adm) adm.remove();
    let badge = tile.querySelector('.tile-hand');
    if (i < 0) { badge?.remove(); continue; }
    if (!badge) { badge = h('div', { class: 'tile-hand' }); tile.append(badge); }
    badge.textContent = hands.length > 1 ? `✋ ${i + 1}` : '✋';
  }
  $('#gcAdminBtn').classList.toggle('hidden', !gc.groupId || !isGcAdmin()); // 👑
  const mine = hands.includes(state.me?.id);
  $('#gcHand').classList.toggle('hand-on', mine);
  $('#gcHand').title = mine ? _t('Baisser la main') : _t('Lever la main');
  $('#gcHand').setAttribute('aria-label', mine ? _t('Baisser la main') : _t('Lever la main'));
}
function onHands(hands = []) {
  const before = gc.hands || [];
  const g = group(gc.groupId);
  for (const id of hands) if (id !== state.me.id && !before.includes(id)) {
    toast(_tr`✋ ${memberName(g || {}, id)} lève la main`);
    navigator.vibrate?.(80);
  }
  gc.hands = hands;
  renderHands();
}
// 😂 Réactions : un emoji qui s'envole depuis la vignette de celui qui réagit, chez tout le monde
const CALL_REACTIONS = ['👍', '❤️', '😂', '😮', '👏', '🎉'];
function showCallReaction(from, emoji) {
  if (!gc.groupId) return;
  const tile = $('#gcallGrid').querySelector(`[data-id="${from}"]`);
  const r = (tile || $('#gcallGrid')).getBoundingClientRect();
  const name = from === state.me.id ? _t('Toi') : memberName(group(gc.groupId) || {}, from);
  const x = r.left + r.width * (0.3 + Math.random() * 0.4); // (un peu au hasard : plusieurs réactions ne se cachent pas)
  const el = h('div', { class: 'react-float', 'data-from': from, style: `left:${Math.round(x)}px;top:${Math.round(r.top + r.height * 0.6)}px` }, emoji, h('small', {}, name));
  document.body.append(el);
  setTimeout(() => el.remove(), 2900);
}
function renderReactBar() {
  $('#gcReactBar').replaceChildren(...CALL_REACTIONS.map((e) => h('button', { type: 'button', 'data-react': e, title: _t('Réagir ') + e, onclick: () => sendCallReaction(e) }, e)));
}
async function sendCallReaction(emoji) {
  if (!gc.groupId) return;
  showCallReaction(state.me.id, emoji); // tout de suite chez moi
  try {
    await emit('gcall:react', { groupId: gc.groupId, emoji });
  } catch (e) {
    toast(e.message);
  }
}
$('#gcReact').onclick = () => {
  const bar = $('#gcReactBar');
  if (bar.classList.contains('hidden')) renderReactBar();
  bar.classList.toggle('hidden');
  $('#gcReact').classList.toggle('hand-on', !bar.classList.contains('hidden'));
};

$('#gcHand').onclick = async () => {
  if (!gc.groupId) return;
  const up = !(gc.hands || []).includes(state.me.id);
  try {
    await emit('gcall:hand', { groupId: gc.groupId, up });
  } catch (e) {
    toast(e.message);
  }
};

$('#gcFlip').onclick = () => switchCamera(gc.stream, [...gc.peers.values()].map((p) => p.pc),
  [$('#gcallGrid').querySelector(`[data-id="${state.me.id}"] video`)]);

// Sonnerie quand un membre lance un appel de groupe
function showRing(groupId, from, audio = false) {
  const g = group(groupId);
  if (!g) return;
  clearTimeout(gc.ringTimer);
  gc.ringing = groupId;
  const text = audio ? _tr`📞 ${memberName(g, from)} lance un appel audio` : _tr`📹 ${memberName(g, from)} lance un appel vidéo`;
  if (!isMutedConv(g)) startRingtone(); // 🎵
  $('#gcallRing').replaceChildren(
    convAvatar(g, 44),
    h('div', { class: 'body' }, h('div', { class: 'name' }, g.name), h('div', { class: 'preview' }, text)),
    h('button', { type: 'button', class: 'small-btn', onclick: () => joinGroupCall(groupId) }, _t('Rejoindre')),
    h('button', { type: 'button', class: 'small-btn ghost', onclick: hideRing }, _t('Ignorer')));
  $('#gcallRing').classList.remove('hidden');
  gc.ringTimer = setTimeout(hideRing, 30000);
  if (document.hidden && !isMutedConv(g)) notify(g.name, text, g.key);
}
function hideRing() {
  clearTimeout(gc.ringTimer);
  if (gc.ringing) stopRingtone();
  gc.ringing = null;
  $('#gcallRing').classList.add('hidden');
}

// ---------- 🔗 Lien d'appel d'un groupe ----------
// Réservé aux membres du groupe : ouvert (depuis un autre appli, un agenda…), il fait rejoindre l'appel
// en cours en une touche. Quelqu'un d'extérieur ne peut pas entrer. Un administrateur peut changer le lien.
function callLinkRow(g) {
  return h('button', { type: 'button', class: 'sheet-action', id: 'callLinkRow', onclick: () => openCallLink(g.id) }, _t("🔗 Lien d'appel à partager"));
}
async function openCallLink(groupId, reset = false) {
  modalRender = null;
  let r;
  try {
    r = await emit('gcall:link', { groupId, reset, origin: location.origin });
  } catch (e) { return toast(e.message); }
  const g = group(groupId);
  const link = r.link || `${location.origin}/?gc=${r.code}`;
  const message = _tr`Rejoins l'appel du groupe « ${g?.name || 'Baro'} » sur Baro 📞 : ${link}`;
  const btn = (label, onclick, cls = 'small-btn') => h('button', { type: 'button', class: cls, onclick }, label);
  const qrBox = r.qr ? h('button', { type: 'button', class: 'invite-qr', title: _t('Afficher en grand'), onclick: () => showQrFull(r.qr) },
    h('img', { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(r.qr), alt: _t("QR code du lien d'appel") })) : null;
  showModal(_t("🔗 Lien d'appel"), [
    h('p', {}, _tr`Envoie ce lien aux membres du groupe « ${g?.name || ''} » : en l'ouvrant, ils entrent directement dans l'appel en cours.`),
    qrBox ? h('div', { class: 'invite-qr-wrap' }, qrBox) : null,
    h('input', { class: 'invite-link', id: 'callLinkField', readonly: true, value: link, onclick: (e) => e.target.select() }),
    h('div', { class: 'invite-actions' },
      navigator.share ? btn(_t('📤 Partager'), () => navigator.share({ title: 'Baro', text: message }).catch(() => {}), 'primary') : null,
      btn(_t('📋 Copier'), async () => toast((await copyText(link)) ? _t('Lien copié') : _t('Copie impossible : sélectionne le lien'))),
      h('a', { class: 'small-btn', href: 'sms:?&body=' + encodeURIComponent(message) }, _t('💬 SMS')),
      h('a', { class: 'small-btn', href: 'https://wa.me/?text=' + encodeURIComponent(message), target: '_blank', rel: 'noopener' }, 'WhatsApp')),
    h('p', { class: 'muted invite-note' },
      _t("🔒 Seuls les membres du groupe peuvent entrer avec ce lien : pour quelqu'un d'autre, il ne marche pas. "),
      r.admin ? h('button', { type: 'button', class: 'link-btn', id: 'callLinkReset', onclick: () => {
        if (confirm(_t("Créer un nouveau lien d'appel ? L'ancien ne marchera plus."))) openCallLink(groupId, true).then(() => toast(_t("Nouveau lien d'appel créé")));
      } }, _t('Changer le lien')) : _t('Seul un administrateur peut changer le lien.')),
  ]);
}
$('#gcLink').onclick = () => gc.groupId && openCallLink(gc.groupId);

// Lien d'appel ouvert (/?gc=<code>) : on montre l'appel, puis « Rejoindre » (membres seulement)
async function openCallLinkPrompt(code) {
  modalRender = null;
  let r;
  try {
    r = await emit('gcall:linkInfo', { code });
  } catch (e) {
    return showModal(_t("🔗 Lien d'appel"), [h('p', { id: 'callLinkError' }, e.message)]);
  }
  const g = group(r.groupId);
  if (!r.ongoing || !g) {
    return showModal(`🔗 ${r.name}`, [
      h('p', { id: 'callLinkNone' }, _tr`Aucun appel en cours dans « ${r.name} » pour le moment.`),
      h('button', { type: 'button', class: 'primary', onclick: () => { closeModal(); openChat('g:' + r.groupId); } }, _t('Ouvrir le groupe')),
      h('button', { type: 'button', class: 'small-btn', onclick: () => openCallLinkPrompt(code) }, _t('🔁 Réessayer')),
    ]);
  }
  showModal(`🔗 ${r.name}`, [
    h('div', { class: 'sheet-head' }, convAvatar(g, 72), h('div', { class: 'name' }, r.name)),
    h('p', { id: 'callLinkInfo', style: 'text-align:center' }, _tr`${r.audio ? _t('📞 Appel audio') : _t('📹 Appel vidéo')} en cours · ${r.count} participant${r.count > 1 ? 's' : ''}`),
    h('button', {
      type: 'button', class: 'primary', id: 'callLinkJoin',
      onclick: () => { closeModal(); joinGroupCall(r.groupId); },
    }, _t("Rejoindre l'appel")),
    h('button', { type: 'button', class: 'small-btn ghost', onclick: closeModal }, _t('Annuler')),
  ]);
}

// ---------- Notifications push ----------
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && _t('Notification') in window;
const swReady = 'serviceWorker' in navigator
  ? navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).catch(() => null)
  : Promise.resolve(null);
let pushOn = false;

// Convertit la clé publique VAPID (base64 « url ») en octets, et inversement
function b64ToBytes(b64) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const bytesToB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function subscribePush() {
  const reg = await swReady;
  if (!reg) throw new Error(_t('Notifications indisponibles dans ce navigateur'));
  const { key } = await emit('push:key');
  let sub = await reg.pushManager.getSubscription();
  // Abonnement créé avec d'anciennes clés du serveur : on le refait
  if (sub && sub.options.applicationServerKey && bytesToB64(sub.options.applicationServerKey) !== key) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
  await E2E.ready; // 👀 la clé de cet appareil : le serveur y joint SA part du message chiffré
  await emit('push:subscribe', { subscription: sub.toJSON(), deviceId: E2E.device?.id });
  pushOn = true;
  saveNotifPrefs();
  renderPushUI();
}

// À chaque connexion : si l'utilisateur a déjà accepté, on (ré)enregistre l'abonnement sans rien lui demander
function syncPush() {
  renderPushUI();
  if (pushSupported && Notification.permission === 'granted' && !localStorage.getItem('push-off')) {
    subscribePush().catch((e) => console.warn('Push :', e.message));
  }
}

async function enablePush() {
  localStorage.removeItem('push-off');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    renderPushUI();
    return toast(permission === 'denied'
      ? _t('Notifications bloquées : autorise-les dans les réglages du site (icône à gauche de l\'adresse)')
      : _t('Notifications non activées'));
  }
  try {
    await subscribePush();
    toast(_t('Notifications activées 🔔'));
  } catch (e) {
    toast(_t("Impossible d'activer les notifications : ") + e.message);
  }
}

async function dropPushSubscription() {
  pushOn = false;
  const reg = await swReady;
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  if (!sub) return;
  await emit('push:unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

async function disablePush() {
  localStorage.setItem('push-off', '1');
  await dropPushSubscription();
  renderPushUI();
  toast(_t('Notifications désactivées'));
}

function renderPushUI() {
  const toggle = $('#pushToggle');
  const banner = $('#pushBanner');
  if (!pushSupported || !state.me) {
    toggle.classList.add('hidden');
    banner.classList.add('hidden');
    return;
  }
  const perm = Notification.permission;
  toggle.classList.remove('hidden');
  toggle.textContent = perm === 'denied' ? _t('🔕 Notifications bloquées') : pushOn ? _t('🔕 Désactiver les notifications') : _t('🔔 Activer les notifications');
  banner.classList.toggle('hidden', perm !== 'default' || !!localStorage.getItem('push-banner-closed') || !!localStorage.getItem('push-off'));
}

$('#pushToggle').onclick = () => {
  if (Notification.permission === 'denied') return toast(_t("Autorise les notifications dans les réglages du site (icône à gauche de l'adresse)"));
  if (pushOn) disablePush();
  else enablePush();
};
$('#pushBannerOn').onclick = enablePush;
$('#pushBannerClose').onclick = () => {
  localStorage.setItem('push-banner-closed', '1');
  renderPushUI();
};

// Ouvre la conversation (ou l'onglet) indiqué dans un lien de notification : /?c=u:<id>, /?c=g:<id>, /?tab=friends
function openFromUrl(url) {
  const params = new URL(url, location.origin).searchParams;
  const tab = params.get('tab');
  const key = params.get('c');
  // 🔗 Lien d'appel d'un groupe
  const callCode = params.get('gc');
  if (callCode) afterUnlock(() => openCallLinkPrompt(callCode));
  if (tab) document.querySelector(`.tabs button[data-tab="${tab}"]`)?.click();
  if (key && convByKey(key)) {
    document.querySelector('.tabs button[data-tab="chats"]').click();
    const opening = openChat(key);
    // « ↩️ Répondre » depuis la notification : clavier prêt dans la discussion
    if (params.get('reply')) Promise.resolve(opening).then(() => { if (state.active?.key === key) $('#msgInput').focus(); });
    // « 📞 Rappeler » depuis la notification d'appel manqué
    const how = params.get('call');
    if (how && key.startsWith('u:')) Promise.resolve(opening).then(() => afterUnlock(() => startCall(key.slice(2), how === 'audio')));
  }
}
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (e.data?.type === 'open' && state.me) openFromUrl(e.data.url);
});

// ---------- Lien d'invitation (?i=<code>) ----------
// Le code est gardé jusqu'à ce qu'on ait un compte : à l'inscription, ou juste après la connexion.
const INVITE_KEY = 'baroInvite';
const pendingInvite = () => { try { return localStorage.getItem(INVITE_KEY); } catch { return null; } };
const clearInvite = () => { try { localStorage.removeItem(INVITE_KEY); } catch {} };
let invitedBy = null; // ami obtenu à l'inscription, annoncé une fois connecté
{
  const code = new URLSearchParams(location.search).get('i');
  if (code && /^[A-Za-z0-9_-]{12,32}$/.test(code)) try { localStorage.setItem(INVITE_KEY, code); } catch {}
}
// Écran d'inscription : « lena t'invite sur Baro »
async function showInviteWelcome() {
  const code = pendingInvite();
  const box = $('#inviteWelcome');
  if (!code) return box.classList.add('hidden');
  try {
    const r = await fetch('/api/invite/' + encodeURIComponent(code));
    const d = await r.json();
    if (!r.ok) throw new Error(d.error ? _tx(d.error) : _t('Lien invalide'));
    box.replaceChildren(avatar(d.user, 48), h('div', {},
      h('b', {}, _tr`${d.user.username} t'invite sur Baro 👋`),
      h('div', {}, _t('Crée ton compte (ou connecte-toi) : vous serez amis directement.'))));
    box.classList.remove('invalid');
    document.querySelector('.seg button[data-mode="register"]')?.click();
  } catch (e) {
    clearInvite();
    box.replaceChildren(h('div', {}, _tr`⚠️ ${e.message}. Tu peux quand même créer un compte.`));
    box.classList.add('invalid');
  }
  box.classList.remove('hidden');
}
// Une fois connecté : on annonce le nouvel ami, ou on accepte le lien ouvert avec un compte existant
async function handlePendingInvite() {
  if (invitedBy) {
    const u = invitedBy;
    invitedBy = null;
    toast(_tr`🎉 Tu es maintenant ami avec ${u.username}`);
    if (friend(u.id)) openChat('u:' + u.id);
    return;
  }
  const code = pendingInvite();
  if (!code) return;
  try {
    const { user, already } = await emit('invite:accept', { code });
    clearInvite();
    await refresh();
    toast(already ? _tr`Tu es déjà ami avec ${user.username}` : _tr`🎉 Tu es maintenant ami avec ${user.username}`);
    if (friend(user.id)) openChat('u:' + user.id);
  } catch (e) {
    if (e.message === _t('Connexion au serveur perdue') || e.message === _t('Le serveur ne répond pas')) return; // on réessaiera
    clearInvite();
    toast(e.message);
  }
}

// Mon lien à partager
const inviteLink = (code) => `${location.origin}/?i=${code}`;
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const t = h('textarea', { style: 'position:fixed;opacity:0' }, text);
  document.body.append(t);
  t.select();
  const ok = document.execCommand('copy');
  t.remove();
  return ok;
}
// QR code en plein écran, sur fond blanc (plus facile à scanner) ; appui n'importe où pour fermer
function showQrFull(svg) {
  const el = h('div', { class: 'qr-full', id: 'qrFull', role: 'dialog', 'aria-label': _t('QR code en grand') },
    h('img', { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), alt: _t("QR code de ton lien d'invitation") }),
    h('p', {}, _tr`Scanne-moi pour devenir ami avec ${state.me.username} sur Baro`),
    h('small', {}, _t('Appuie pour fermer')));
  el.onclick = () => el.remove();
  document.body.append(el);
}
async function openInvite(reset = false) {
  modalRender = null;
  let code, link, qr;
  try {
    ({ code, link, qr } = await emit('invite:get', { reset, origin: location.origin }));
  } catch (e) {
    return toast(e.message);
  }
  link = link || inviteLink(code);
  // QR code : image SVG (noir sur blanc, même en mode sombre) ; appui = en grand
  const qrBox = qr ? h('button', { type: 'button', class: 'invite-qr', id: 'inviteQr', title: _t('Afficher en grand'), onclick: () => showQrFull(qr) },
    h('img', { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qr), alt: _t("QR code de ton lien d'invitation") })) : null;
  const message = _tr`Rejoins-moi sur Baro 💬 : ${link}`;
  const field = h('input', { class: 'invite-link', id: 'inviteLink', readonly: true, value: link, onclick: (e) => e.target.select() });
  const btn = (label, onclick, cls = 'small-btn') => h('button', { type: 'button', class: cls, onclick }, label);
  const actions = h('div', { class: 'invite-actions' },
    navigator.share ? btn(_t('📤 Partager'), () => navigator.share({ title: 'Baro', text: message }).catch(() => {}), 'primary') : null,
    btn(_t('📋 Copier'), async () => toast((await copyText(link)) ? _t('Lien copié') : _t('Copie impossible : sélectionne le lien'))),
    h('a', { class: 'small-btn', href: 'sms:?&body=' + encodeURIComponent(message) }, _t('💬 SMS')),
    h('a', { class: 'small-btn', href: 'https://wa.me/?text=' + encodeURIComponent(message), target: '_blank', rel: 'noopener' }, 'WhatsApp'));
  showModal(_t('Inviter un ami'), [
    qrBox ? h('div', { class: 'invite-qr-wrap' }, qrBox,
      h('p', { class: 'invite-qr-help' }, _t('📷 Vous êtes ensemble ? Ton ami scanne ce code avec l\'appareil photo de son téléphone.'))) : null,
    h('p', {}, qrBox ? _t('Ou envoie-lui ce lien :') : _t('Envoie ce lien à un ami. Quand il l\'ouvre et crée son compte, vous êtes amis directement.')),
    field, actions,
    h('p', { class: 'muted invite-note' }, _t('Toute personne qui a ce lien peut devenir ton amie. Tu l\'as envoyé à la mauvaise personne ? '),
      h('button', { type: 'button', class: 'link-btn', id: 'inviteReset', onclick: () => {
        if (confirm(_t("Créer un nouveau lien ? L'ancien ne marchera plus."))) openInvite(true).then(() => toast(_t('Nouveau lien créé')));
      } }, _t('Créer un nouveau lien'))),
  ]);
}

// ---------- ⬅️ Bouton « retour » du téléphone ----------
// Il ferme ce qui est ouvert (photo, fenêtre, statut, discussion, onglet…) au lieu de quitter Baro.
// Tant que quelque chose est ouvert, une entrée « garde » est ajoutée à l'historique : le retour la consomme
// (popstate) et on ferme la couche du dessus. Quand plus rien n'est ouvert, le retour quitte l'appli comme avant.
const visible = (id) => { const e = document.getElementById(id); return !!e && !e.classList.contains('hidden'); };
const activeTab = () => document.querySelector('.tabs button.active')?.dataset.tab || 'chats';
// Couches, de celle du dessus à celle du dessous : [ouverte ?, fermer]. Une couche qui ne se ferme pas
// (appel, vocal en cours…) reste ouverte : la garde est remise, et le retour ne quitte pas Baro.
const BACK_LAYERS = [
  [() => visible('callOverlay') || visible('groupCall'), () => { toast(_t('Pour quitter l\'appel, touche le bouton rouge')); return false; }],
  [() => !!$('#qrFull'), () => $('#qrFull').remove()],
  [() => !!$('#photoViewer'), closePhotoViewer],
  [() => visible('modal'), closeModal],
  [() => !!$('#storyViewers'), () => closeViewers()],
  [() => visible('statusViewer'), closeStory],
  [() => visible('statusComposer'), () => {
    if (composer.busy || composer.rec) { toast(composer.busy ? _t('Publication en cours…') : _t("Termine d'abord l'enregistrement (⏹ Terminer)")); return false; }
    const started = $('#composeText').value.trim() || composer.image || composer.video || composer.audio;
    if (started && !confirm(_t('Abandonner ce statut ?'))) return false;
    closeComposer();
  }],
  [() => visible('menu'), () => $('#menu').classList.add('hidden')],
  [() => !!rec, () => { toast(_t('Envoie (➤) ou supprime (🗑️) d\'abord ton message vocal')); return false; }], // ne jamais perdre un vocal
  [() => visible('msgSearchBar'), closeSearch],
  [() => document.body.classList.contains('in-chat'), closeChat],
  [() => archiveView, () => { archiveView = false; renderChats(); }],
  [() => activeTab() !== 'chats', () => document.querySelector('.tabs button[data-tab="chats"]').click()],
];
// Verrouillé (code) ou pas connecté : le retour quitte Baro, sans rien toucher derrière l'écran de verrouillage
const backLayer = () => (state.me && !$('#app').classList.contains('hidden') && !visible('lockScreen') ? BACK_LAYERS.find(([open]) => open()) : null);
let backGuard = false; // une entrée « garde » est en haut de l'historique
let backSkip = 0; // retours lancés par nous (pour retirer une garde devenue inutile)
let backSkipTimer = null;
function syncBackGuard() {
  // Un retour lancé par nous est en route (history.back() est asynchrone) : on attend qu'il soit fini.
  // Sinon, fermer puis rouvrir très vite (onglet puis photo…) mélangeait les entrées, et une fermeture
  // suivante pouvait reculer d'un cran de trop : Baro quittait sa propre page.
  if (backSkip) return;
  const open = !!backLayer();
  if (open && !backGuard) {
    history.pushState({ baroBack: 1 }, '');
    backGuard = true;
  } else if (!open && backGuard) {
    backGuard = false;
    backSkip++;
    history.back(); // plus rien d'ouvert : le prochain retour quittera Baro
    // (sécurité : si le navigateur ne signale jamais ce retour, on ne reste pas bloqué)
    clearTimeout(backSkipTimer);
    backSkipTimer = setTimeout(() => { if (backSkip) { backSkip = 0; syncBackGuard(); } }, 1500);
  }
}
window.addEventListener('popstate', () => {
  if (backSkip) {
    backSkip--;
    clearTimeout(backSkipTimer);
    syncBackGuard(); // quelque chose a pu s'ouvrir pendant ce retour : on remet la garde
    return;
  }
  backGuard = false; // la garde vient d'être consommée par le bouton retour
  const layer = backLayer();
  if (layer) layer[1]();
  syncBackGuard(); // encore quelque chose d'ouvert (ou « rester ») : nouvelle garde
});
// Toute ouverture ou fermeture (classes, éléments ajoutés) met la garde à jour, une fois par tâche
let backSyncQueued = false;
new MutationObserver(() => {
  if (backSyncQueued) return;
  backSyncQueued = true;
  setTimeout(() => { backSyncQueued = false; syncBackGuard(); }, 0);
}).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });

// ---------- Démarrage ----------
let pendingUrl = location.search ? location.href : null;
if (location.search) history.replaceState(null, '', '/');
if (state.token) {
  lockNow(); // avant d'afficher quoi que ce soit
  // Si le serveur dort (hébergement gratuit), on explique pourquoi ça tourne longtemps
  connectingTimer = setTimeout(() => $('#connectingHint')?.classList.remove('hidden'), 6000);
  connect();
} else {
  showAuth();
  showInviteWelcome();
}
