// Baro : service worker
// Il tourne en arrière-plan dans le navigateur, même quand l'onglet Baro est fermé,
// et affiche les notifications push envoyées par le serveur.

// Il garde aussi une copie de « l'enveloppe » de Baro (page, style, scripts) : si le serveur
// dort (hébergement gratuit), l'appli s'ouvre quand même tout de suite sur l'écran « Connexion... »
// au lieu d'une page blanche, puis se connecte dès que le serveur est réveillé.
// On essaie TOUJOURS le réseau d'abord : la copie ne sert que si le réseau est lent ou absent.
const SHELL_CACHE = 'baro-shell-v1';
const SHELL = ['/', '/style.css', '/app.js', '/theme.js', '/socket.io/socket.io.js', '/manifest.webmanifest', '/icon.svg'];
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

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Baro', {
      body: data.body || '',
      tag: data.tag, // une seule notification par conversation, remplacée à chaque nouveau message
      renotify: !!data.tag,
      icon: data.icon || undefined,
      data: { url: data.url || '/', read: data.read },
      // Message : deux boutons sous la notification
      actions: data.msg ? [{ action: 'reply', title: '↩️ Répondre' }, ...(data.read ? [{ action: 'read', title: '✅ Marquer comme lu' }] : [])] : [],
    }),
  );
});

// Clic sur une notification : ouvre Baro (ou le remet au premier plan) sur la bonne conversation.
// « ↩️ Répondre » : pareil, avec le clavier prêt. « ✅ Marquer comme lu » : sans ouvrir Baro.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'read' && event.notification.data?.read) {
    event.waitUntil(fetch('/api/notif-read', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: event.notification.data.read }),
    }).catch(() => {}));
    return;
  }
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  if (event.action === 'reply') target.searchParams.set('reply', '1');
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
