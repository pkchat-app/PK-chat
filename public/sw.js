/* PK Chat Service Worker — Static/Offline Caching, Auto-Update & Push Notification Handling */
const PKCHAT_CACHE_NAME = 'pkchat-static-v5';
const PKCHAT_SW_VERSION = '2026.12.12-sw5';
const IS_DEV_PREVIEW_ORIGIN = (() => {
  try {
    const host = (self.location && self.location.hostname ? self.location.hostname : '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host.startsWith('ais-dev-');
  } catch {
    return false;
  }
})();
const PRECACHE_URLS = [
  './',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './favicon-32x32.png',
];

self.addEventListener('install', (event) => {
  if (IS_DEV_PREVIEW_ORIGIN) {
    self.skipWaiting().catch(() => undefined);
    return;
  }
  event.waitUntil(
    caches
      .open(PKCHAT_CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
          )
        )
      )
      .catch(() => undefined)
  );
});

self.addEventListener('activate', (event) => {
  if (IS_DEV_PREVIEW_ORIGIN) {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key).catch(() => false))))
        .then(() => self.registration.unregister().catch(() => false))
        .catch(() => undefined)
    );
    return;
  }
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== PKCHAT_CACHE_NAME)
            .map((key) => caches.delete(key).catch(() => false))
        )
      )
      .then(() => self.clients.claim())
      .then(() =>
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
          clients.forEach((client) => {
            try {
              client.postMessage({
                type: 'PKCHAT_SW_UPDATED',
                cacheVersion: PKCHAT_CACHE_NAME,
                swVersion: PKCHAT_SW_VERSION,
              });
            } catch {
              // Ignore disconnected window clients
            }
          });
        })
      )
      .catch(() => undefined)
  );
});

self.addEventListener('message', (event) => {
  const msgType = event && event.data && event.data.type;
  if (msgType === 'SKIP_WAITING') {
    self.skipWaiting().catch(() => undefined);
  } else if (msgType === 'PKCHAT_SW_VERSION' && event.source && 'postMessage' in event.source) {
    try {
      event.source.postMessage({
        type: 'PKCHAT_SW_VERSION_REPLY',
        cacheVersion: PKCHAT_CACHE_NAME,
        swVersion: PKCHAT_SW_VERSION,
      });
    } catch {
      // Ignore postMessage error
    }
  }
});

self.addEventListener('fetch', (event) => {
  if (IS_DEV_PREVIEW_ORIGIN) return;
  const req = event.request;
  if (!req || req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Only handle same-origin HTTP(S) requests
  if (url.origin !== self.location.origin) return;

  // Never cache API, legal web pages, Vite dev endpoints, or WebSocket upgrades
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/privacy' ||
    url.pathname === '/delete-account' ||
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/')
  ) {
    return;
  }

  // Navigation requests: network-first with cached shell fallback for offline usability
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches
              .open(PKCHAT_CACHE_NAME)
              .then((cache) => cache.put(req, copy))
              .catch(() => undefined);
          }
          return response;
        })
        .catch(() =>
          caches
            .match(req)
            .then((cached) => cached || caches.match('/'))
            .then(
              (fallback) =>
                fallback ||
                new Response('PK Chat is offline. Reconnect to sync messages.', {
                  status: 503,
                  headers: { 'Content-Type': 'text/plain; charset=utf-8' },
                })
            )
        )
    );
    return;
  }

  // Static assets: stale-while-revalidate
  const cacheableDestinations = new Set(['style', 'script', 'image', 'font', 'manifest']);
  if (cacheableDestinations.has(req.destination)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((response) => {
            if (response && response.ok && response.type === 'basic') {
              const copy = response.clone();
              caches
                .open(PKCHAT_CACHE_NAME)
                .then((cache) => cache.put(req, copy))
                .catch(() => undefined);
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
  }
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'PK Chat',
    body: 'You have a new message or call alert.',
    tag: 'pkchat-notification',
    url: '/',
  };

  if (event && event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : payload.title,
          body: typeof parsed.body === 'string' && parsed.body.trim() ? parsed.body.trim() : payload.body,
          tag: typeof parsed.tag === 'string' && parsed.tag.trim() ? parsed.tag.trim() : payload.tag,
          url: typeof parsed.url === 'string' && parsed.url.startsWith('/') ? parsed.url : '/',
        };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text && text.trim()) {
          payload.body = text.trim().slice(0, 240);
        }
      } catch {
        // Keep safe defaults
      }
    }
  }

  event.waitUntil(
    self.registration
      .showNotification(payload.title, {
        body: payload.body,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag: payload.tag,
        renotify: true,
        vibrate: [180, 90, 180],
        data: { url: payload.url },
      })
      .catch(() => undefined)
  );
});

self.addEventListener('notificationclick', (event) => {
  if (event && event.notification) {
    event.notification.close();
  }
  const targetUrl =
    (event && event.notification && event.notification.data && typeof event.notification.data.url === 'string'
      ? event.notification.data.url
      : '/') || '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
      .catch(() => undefined)
  );
});
