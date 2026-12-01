/* eslint-disable no-restricted-globals */
/**
 * Eclipvion Trade — Service Worker for Closed-Tab VAPID Web Push Notifications
 * Fires push notifications sent by the local Tier-0 Backend Gateway (/api/v1/alerts).
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch (err) {
      try {
        payload = { body: event.data.text() };
      } catch (textErr) {
        payload = {};
      }
    }
  }

  const title = payload.title || 'Eclipvion Trade Alert';
  const body =
    payload.body ||
    payload.message ||
    'A configured market alert condition has triggered.';
  const tag = payload.tag || payload.alertId || 'eclipvion-market-alert';
  const data = payload.data || {
    url: payload.url || '/',
    symbol: payload.symbol || '',
    alertId: payload.alertId || null,
  };

  const options = {
    body,
    icon: '/favicon.ico',
    badge: '/favicon.ico',
    tag,
    renotify: true,
    data,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = data.url || '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        for (let i = 0; i < windowClients.length; i += 1) {
          const client = windowClients[i];
          if ('focus' in client) {
            client.postMessage({
              type: 'ECLIPVION_PUSH_CLICK',
              data,
            });
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return null;
      })
  );
});
