// Budgetier's service worker, for the web app (not the phone apps): it lets
// the app open without a connection. Built files with a content hash in
// their name are kept until they change; everything else is fetched fresh
// and the kept copy is only used when the network is down. The Gmail helper
// (/api/) is never kept.
const CACHE = 'budgetier-v1';

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(['./', './manifest.webmanifest', './icon-192.png'])));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const hashed = path => /[-.][A-Za-z0-9_-]{8,}\.[a-z0-9]+$/.test(path) && !path.endsWith('index.html');

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (hashed(url.pathname)) {
    event.respondWith(
      caches.open(CACHE).then(async cache => {
        const kept = await cache.match(request);
        if (kept) return kept;
        const fresh = await fetch(request);
        if (fresh.ok) cache.put(request, fresh.clone());
        return fresh;
      }),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const fresh = await fetch(request);
        if (fresh.ok) cache.put(request.mode === 'navigate' ? './' : request, fresh.clone());
        return fresh;
      } catch (e) {
        const kept = await cache.match(request.mode === 'navigate' ? './' : request);
        if (kept) return kept;
        throw e;
      }
    })(),
  );
});
