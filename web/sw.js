const CACHE_NAME = 'pharm-review-v1';

const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/icons/icon.svg',
  './assets/css/tokens.css',
  './assets/css/layout.css',
  './assets/css/components.css',
  './assets/css/reader.css',
  './assets/css/floating.css',
  './assets/js/app.js',
  './assets/js/data.js',
  './assets/js/store.js',
  './assets/js/richtext.js',
  './assets/js/matcher.js',
  './assets/js/components/floating-kp.js',
  './assets/js/components/search-modal.js',
  './assets/js/components/settings-drawer.js',
  './assets/js/views/home.js',
  './assets/js/views/chapters.js',
  './assets/js/views/quiz.js',
  './assets/js/views/compendiums.js',
  './assets/js/views/notebook.js'
];

const DATA_ASSETS = [
  './data/manifest.json',
  './data/guides.json',
  './data/questions.json',
  './data/knowledge_points.json',
  './data/compendiums.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const urls = [...SHELL_ASSETS, ...DATA_ASSETS];
      await Promise.allSettled(
        urls.map(async (url) => {
          try {
            const req = new Request(url, { cache: 'reload' });
            const res = await fetch(req);
            if (res && res.ok) {
              await cache.put(url, res);
            }
          } catch (_) {
            // Gracefully skip unavailable assets during incremental setup
          }
        })
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Data JSON files: Stale-While-Revalidate
  if (url.pathname.includes('/data/') && url.pathname.endsWith('.json')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((res) => {
            if (res && res.ok) {
              cache.put(request, res.clone());
            }
            return res;
          })
          .catch(() => cached);

        return cached || networkPromise;
      })
    );
    return;
  }

  // Navigation requests: Cache-First with index.html offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      caches.match('./index.html').then((cached) => {
        return fetch(request)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
            }
            return res;
          })
          .catch(() => cached || caches.match('./'));
      })
    );
    return;
  }

  // Static shell assets: Cache-First with background network fallback
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return res;
      });
    })
  );
});
