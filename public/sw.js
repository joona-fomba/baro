// Baro : service worker
// Il tourne en arrière-plan dans le navigateur, même quand l'onglet Baro est fermé,
// et affiche les notifications push envoyées par le serveur.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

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
      data: { url: data.url || '/' },
    }),
  );
});

// Clic sur une notification : ouvre Baro (ou le remet au premier plan) sur la bonne conversation
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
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
