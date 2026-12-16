// Budgetier's service worker, for the web app (not the phone apps). It makes
// the installed web app open like a phone app: straight from the copy kept on
// the device, with no wait on the network. Each build lists every file it
// needs (filled in by the build, see tools/serviceWorker.ts). A new build is
// downloaded in the background while the current one keeps running, and is
// used the next time the app opens. The build before it is kept too, so a
// page that is still open can load the rest of its own files. The Gmail
// helper (/api/) is never kept.
const BUILD = 'dev'; // @build
const FILES = []; // @files

const PREFIX = 'budgetier-';
const CACHE = PREFIX + BUILD;
const META = 'budgetier-meta';
const KEEP = 2;

const scope = () => (self.registration && self.registration.scope) || self.location.href.replace(/[^/]*$/, '');
const at = file => new URL(file, scope()).href;
const hashed = file => /[-.][A-Za-z0-9_-]{8,}\.[a-z0-9]+$/.test(file) && !file.endsWith('index.html');

async function keptElsewhere(url) {
  for (const name of await caches.keys()) {
    if (name === CACHE || name === META || !name.startsWith(PREFIX)) continue;
    const found = await (await caches.open(name)).match(url);
    if (found) return found;
  }
  return null;
}

async function precache() {
  const cache = await caches.open(CACHE);
  const files = FILES.length ? FILES : ['index.html'];
  const queue = files.slice();
  const worker = async () => {
    for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
      const url = at(file);
      if (await cache.match(url)) continue;
      // A file whose name carries its content hash is the same file in every
      // build, so it never needs downloading again.
      const old = hashed(file) ? await keptElsewhere(url) : null;
      if (old) {
        await cache.put(url, old);
        continue;
      }
      const response = await fetch(new Request(url, { cache: hashed(file) ? 'default' : 'no-cache' }));
      if (!response.ok) throw new Error(`${file}: ${response.status}`);
      await cache.put(url, response);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}

async function tidy() {
  const meta = await caches.open(META);
  const saved = await meta.match('order');
  const order = (saved ? await saved.json() : []).filter(name => name !== CACHE);
  order.push(CACHE);
  const keep = order.slice(-KEEP);
  await meta.put('order', new Response(JSON.stringify(keep)));
  for (const name of await caches.keys()) {
    if (name.startsWith(PREFIX) && name !== META && !keep.includes(name)) await caches.delete(name);
  }
}

self.addEventListener('install', event => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(tidy().then(() => self.clients.claim()));
});

async function respond(request) {
  if (request.mode === 'navigate') {
    // The app's pages are all index.html. Open the current build's copy at
    // once; the network is only needed when nothing is kept yet.
    const shell = await (await caches.open(CACHE)).match(at('index.html'));
    if (shell) return shell;
    return fetch(request);
  }
  const kept = await caches.match(request);
  if (kept) return kept;
  const fresh = await fetch(request);
  if (fresh.ok && !new URL(request.url).pathname.endsWith('.map')) {
    const copy = fresh.clone();
    caches
      .open(CACHE)
      .then(cache => cache.put(request, copy))
      .catch(() => undefined);
  }
  return fresh;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.endsWith('/sw.js')) return;
  event.respondWith(respond(request));
});
