const CACHE_NAME = 'agy-acp-shell-v5';
const SHELL_ASSETS = ['/', '/manifest.webmanifest', '/icon.svg', '/icon.png', '/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // addAll() rejects as a whole if any URL 404s, so add them one by one.
      Promise.all(
        SHELL_ASSETS.map((url) =>
          cache.add(url).catch(() => {
            /* a missing shell asset must not abort the install */
          }),
        ),
      ),
    ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api') || url.pathname.startsWith('/ws')) {
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then(async (response) => {
        // Never cache or fall back on upstream auth redirects (e.g. Cloudflare Access).
        if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
          return response;
        }
        // The cached shell is only a fallback for offline use, so it has to
        // follow the deployed build. Without this refresh the cache keeps the
        // HTML from the day the service worker installed, and every offline
        // hiccup drops the user back into that old UI.
        if (response.ok && url.pathname === '/') {
          const cache = await caches.open(CACHE_NAME);
          await cache.put('/', response.clone());
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        if (event.request.mode === 'navigate') {
          const indexCached = await caches.match('/');
          if (indexCached) return indexCached;
        }
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      }),
  );
});
