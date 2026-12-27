// Keeps a copy of the app's own files, so the app opens without a connection.
// Music, covers and every Dropbox call go straight to Dropbox and never pass through here.
const SHELL = 'shell';
const FILES = ['./', 'index.html', 'app.css', 'manifest.webmanifest', 'icons/180.png', 'icons/192.png', 'icons/512.png',
  ...['art', 'auth', 'config', 'dom', 'dropbox', 'library', 'lists', 'log', 'main', 'match', 'mixes', 'names', 'player', 'saved', 'standin', 'stops', 'store', 'ui-lists', 'ui'].map((n) => `js/${n}.js`)];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => Promise.all(FILES.map(async (f) => { const r = await fetch(f, { cache: 'reload' }); if (!r.ok) throw new Error(f); await c.put(f, r); }))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// The newest copy when there is a connection, so updates arrive by themselves; the kept copy when there is not.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(SHELL), stop = new AbortController(), slow = setTimeout(() => stop.abort(), 4000);
    try {
      const r = await fetch(e.request, { cache: 'no-cache', signal: stop.signal }); clearTimeout(slow);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    } catch {
      clearTimeout(slow);
      return (await c.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' && await c.match('index.html')) || Response.error();
    }
  })());
});
