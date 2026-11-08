/**
 * The shop's service worker.
 *
 * It does one honest thing: keep the last build of the app itself so opening the shop on a weak connection
 * still paints. It never caches an API answer — a price, a stock level or an order status that is minutes old
 * is worse than a spinner — and it hands every /api/ request straight to the network.
 */
const SHELL = 'ros-shell-v3';

/** Only the right kind of file is kept under a name: the page under '/', never a web page under a script's name. */
const fits = (path, r) => r.ok && (path === '/') === /text\/html/.test(r.headers.get('content-type') || '');

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/icons/icon.svg'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;                       // never serve stale data
  if (url.pathname.startsWith('/download')) return;                  // the installer page and file: straight from the server
  if (url.pathname.startsWith('/media/')) {                           // photos are content-addressed: safe forever
    e.respondWith(caches.open(SHELL).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  // the app shell: try the network so a deploy is picked up, fall back to the last copy when offline.
  // Every app route is served by the same index.html, so a till opened cold at /pos with no line still
  // paints from the copy of '/' — which is the whole point of keeping it.
  e.respondWith(fetch(e.request).then((r) => {
    if ((url.pathname === '/' || url.pathname.startsWith('/assets/')) && fits(url.pathname, r)) caches.open(SHELL).then((c) => c.put(e.request, r.clone()));
    return r;
  }).catch(() => caches.match(e.request).then((hit) => hit || caches.match('/'))));
});
