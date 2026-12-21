// Baro : service worker
// Il tourne en arrière-plan dans le navigateur, même quand l'onglet Baro est fermé,
// et affiche les notifications push envoyées par le serveur.

// Il garde aussi une copie de « l'enveloppe » de Baro (page, style, scripts) : si le serveur
// dort (hébergement gratuit), l'appli s'ouvre quand même tout de suite sur l'écran « Connexion... »
// au lieu d'une page blanche, puis se connecte dès que le serveur est réveillé.
// On essaie TOUJOURS le réseau d'abord : la copie ne sert que si le réseau est lent ou absent.
const SHELL_CACHE = 'baro-shell-v1';
const SHELL = ['/', '/style.css', '/app.js', '/theme.js', '/i18n.js', '/socket.io/socket.io.js', '/manifest.webmanifest', '/icon.svg'];
// 🌍 Traductions (_t, _tr, _tx) ; le dictionnaire de la langue choisie est chargé au moment de la notification
importScripts('/i18n.js');
const NETWORK_WAIT = 4000; // au-delà, on affiche la copie (le réseau continue en fond pour la mettre à jour)

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.all(SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => {})));
    } catch { /* pas grave : la copie se fera aux prochaines visites */ }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('baro-shell-') && key !== SHELL_CACHE) await caches.delete(key);
  await self.clients.claim();
})()));

function shellKey(request) {
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || request.method !== 'GET') return null;
  if (request.mode === 'navigate') return url.pathname === '/' || url.pathname === '/index.html' ? '/' : null;
  if (/^\/i18n\/[a-z]{2}\.js$/.test(url.pathname)) return url.pathname; // 🌍 dictionnaire de la langue choisie
  return SHELL.includes(url.pathname) && url.pathname !== '/' ? url.pathname : null;
}

self.addEventListener('fetch', (event) => {
  const key = shellKey(event.request);
  if (!key) return; // API, fichiers envoyés, appels… : jamais mis en cache
  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const network = fetch(event.request).then((res) => {
      if (res.ok && res.type === 'basic') cache.put(key, res.clone()).catch(() => {});
      return res;
    });
    network.catch(() => {});
    const cached = await cache.match(key);
    if (!cached) return network;
    let timer;
    const slow = new Promise((resolve) => { timer = setTimeout(() => resolve(cached), NETWORK_WAIT); });
    try {
      return await Promise.race([network.then((r) => (r.ok ? r : cached), () => cached), slow]);
    } finally {
      clearTimeout(timer);
      event.waitUntil(network.catch(() => {}));
    }
  })());
});

// ---- Réglages et clé de l'appareil, rangés par Baro dans IndexedDB (même base que l'appli) ----
function idbGet(key) {
  return new Promise((resolve) => {
    const open = indexedDB.open('papote', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => resolve(null);
    open.onsuccess = () => {
      try {
        const req = open.result.transaction('keys', 'readonly').objectStore('keys').get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      } catch { resolve(null); }
    };
  });
}
// 🔕 Ne pas déranger : de « from » à « to » (heure du téléphone), la notification arrive sans son ni vibration
function quietNow(p, now = new Date()) {
  if (!p?.dnd) return false;
  const min = (t) => { const [h, m] = String(t || '').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  const a = min(p.from), b = min(p.to), n = now.getHours() * 60 + now.getMinutes();
  if (a === b) return false;
  return a < b ? n >= a && n < b : n >= a || n < b; // (22:00 → 07:00 passe minuit)
}

// 👀 Vrai texte du message, déchiffré ici avec la clé privée de ce téléphone (le serveur ne peut pas le lire)
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const enc8 = new TextEncoder();
async function decryptPush(data) {
  const e = data.e;
  if (!e || !data.to) return null;
  const rec = await idbGet('device:' + data.to);
  if (!rec?.priv) return null;
  const pub = await crypto.subtle.importKey('raw', b64(e.spk), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, rec.priv, 256);
  const hkdf = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  const shared = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc8.encode('papote-e2e-v1') },
    hkdf, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(e.k.iv), additionalData: enc8.encode(e.sd + '>' + e.d) }, shared, b64(e.k.wk));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const body = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(e.iv), additionalData: enc8.encode(e.sd) }, key, b64(e.ct))));
  if (body.rx || body.ex) return null; // (réaction, modification : on garde le texte neutre)
  let t = typeof body.t === 'string' ? body.t.replace(/\s+/g, ' ').trim() : '';
  const name = typeof body.a?.n === 'string' ? body.a.n.replace(/[\u0000-\u001f]/g, '').slice(0, 80) : '';
  if (body.a?.k === 'file') t = `📄 ${name || _t('Document')}${t ? ' — ' + t : ''}`;
  else if (body.a?.k === 'video') t = t ? '🎬 ' + t : '';
  else if (data.ph) t = '📷 ' + (t || _t('Photo'));
  if (!t) return null; // vocal, position, sondage… : l'aperçu du serveur suffit (🎤, 📍, 📊)
  t = t.slice(0, 300);
  return data.who ? `${data.mention ? '📣 ' : ''}${data.who} : ${t}` : t;
}

// 🔴 Nombre sur l'icône de l'appli (là où le téléphone le permet ; sinon Android montre un point ou le nombre de notifications)
async function setBadge(n) {
  if (typeof n !== 'number') return;
  try {
    if (n > 0) await self.navigator.setAppBadge?.(n);
    else await self.navigator.clearAppBadge?.();
  } catch { /* pas pris en charge */ }
}

// 🌍 Langue choisie dans l'appli (rangée par Baro dans IndexedDB) et son dictionnaire (copie gardée pour hors connexion)
async function loadLang() {
  const lang = (await idbGet('lang')) || 'fr';
  if (lang === BARO_LANG && (lang === 'fr' || Object.keys(I18N).length)) return;
  BARO_LANG = lang;
  I18N = {};
  _txPatterns = null;
  if (lang === 'fr' || !/^[a-z]{2}$/.test(lang)) return;
  const url = `/i18n/${lang}.js`;
  try {
    const cache = await caches.open(SHELL_CACHE);
    let res = await fetch(url).catch(() => null);
    if (res?.ok) cache.put(url, res.clone()).catch(() => {});
    else res = await cache.match(url);
    if (!res) return;
    const txt = await res.text();
    I18N = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1));
  } catch { I18N = {}; /* pas de dictionnaire : notifications en français */ }
}

self.addEventListener('push', (event) => {  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil((async () => {
    await loadLang();
    const prefs = data.to ? await idbGet('notif:' + data.to) : null;
    let body = _tx(data.body || ''); // (texte du serveur, en français : traduit)
    if (data.e && prefs?.preview !== false) {
      try { body = (await decryptPush(data)) || body; } catch { /* pas pu déchiffrer : texte neutre */ }
    }
    const quiet = quietNow(prefs);
    await setBadge(data.n); // 🔴 nombre de messages non lus sur l'icône de Baro
    // Plusieurs messages non lus dans la même discussion : « omar (3 messages) »
    const title = _tx(data.title || 'Baro') + (data.msg && data.cn > 1 ? _tr` (${data.cn > 999 ? '999+' : data.cn} messages)` : '');
    return self.registration.showNotification(title, {
      body,
      tag: data.tag, // une seule notification par conversation, remplacée à chaque nouveau message
      renotify: !!data.tag && !quiet,
      silent: quiet, // 🔕 Ne pas déranger : visible, mais sans son ni vibration
      // 📲 Appel entrant : la notification reste affichée et vibre longtemps, comme une sonnerie
      ...(data.call && !quiet ? { requireInteraction: true, vibrate: [800, 400, 800, 400, 800, 400, 800] } : {}),
      icon: data.icon || undefined,
      data: { url: data.url || '/', read: data.read, cb: data.cb, key: data.tag, n: data.n, cn: data.cn },
      // Message : deux boutons sous la notification ; appel manqué : « 📞 Rappeler » et « 💬 Message »
      actions: data.msg ? [{ action: 'reply', title: _t('↩️ Répondre') }, ...(data.read ? [{ action: 'read', title: _t('✅ Marquer comme lu') }] : [])]
        : data.cb ? [{ action: 'callback', title: _t('📞 Rappeler') }, { action: 'reply', title: _t('💬 Message') }] : [],
    });
  })());
});

// Clic sur une notification : ouvre Baro (ou le remet au premier plan) sur la bonne conversation.
// « ↩️ Répondre » : pareil, avec le clavier prêt. « ✅ Marquer comme lu » : sans ouvrir Baro.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'read' && event.notification.data?.read) {
    const d = event.notification.data;
    if (typeof d.n === 'number') setBadge(Math.max(0, d.n - (d.cn || 1))); // (ces messages sont lus)
    event.waitUntil(fetch('/api/notif-read', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: event.notification.data.read }),
    }).catch(() => {}));
    return;
  }
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  if (event.action === 'reply') target.searchParams.set('reply', '1');
  // 📞 Rappeler : Baro s'ouvre et appelle tout de suite (audio ou vidéo, comme l'appel manqué)
  if (event.action === 'callback') target.searchParams.set('call', event.notification.data?.cb === 'audio' ? 'audio' : 'video');
  const url = target.href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = windows.find((w) => new URL(w.url).origin === self.location.origin);
    if (win) {
      win.postMessage({ type: 'open', url });
      return win.focus();
    }
    return self.clients.openWindow(url);
  })());
});
