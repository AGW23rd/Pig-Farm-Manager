// Online: always the newest version. Offline: the last one that loaded. Farm records are not handled here.
const CACHE = 'farm-book'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok) {
          const copy = r.clone()
          e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy)))
        }
        return r
      })
      .catch(
        async () =>
          (await caches.match(e.request)) ??
          (e.request.mode === 'navigate' ? ((await caches.match('./')) ?? Response.error()) : Response.error()),
      ),
  )
})
