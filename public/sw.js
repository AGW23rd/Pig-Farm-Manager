// Opens the app without a signal, and shows the morning notification. Farm records are not handled here.
const CACHE = 'farm-book-4'
const HOME = new URL('./', self.registration.scope).href

/** Keeps the page and every file it names, so the first visit is enough to work offline. */
async function keepPage(page) {
  const cache = await caches.open(CACHE),
    html = await page.clone().text()
  const files = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map((m) => new URL(m[1], HOME).href)
  if (!files.length) return
  for (const f of ['mark.svg', 'logo.svg', 'logo.png', 'icon-192.png', 'badge.png']) files.push(new URL(f, HOME).href)
  await Promise.all(files.map(async (f) => (await cache.match(f)) || cache.add(f)))
  await cache.put(HOME, page)
  for (const old of await cache.keys()) if (old.url !== HOME && !files.includes(old.url)) await cache.delete(old)
}
self.addEventListener('install', (e) => {
  self.skipWaiting()
  e.waitUntil(fetch(HOME, { cache: 'no-cache' }).then(keepPage))
})
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  ),
)
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return
  if (e.request.mode === 'navigate') {
    // A weak signal must not leave a blank page: after three seconds, open the copy on the phone.
    const online = fetch(e.request).then((r) => {
      if (r.ok) e.waitUntil(keepPage(r.clone()).catch(() => undefined))
      return r
    })
    const saved = () => caches.match(HOME)
    e.respondWith(
      Promise.race([online, new Promise((yes) => setTimeout(yes, 3000))])
        .then(async (r) => r || (await saved()) || online)
        .catch(async () => (await saved()) || Response.error()),
    )
    e.waitUntil(online.catch(() => undefined))
  } else e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)))
})
self.addEventListener('push', (e) => {
  let said = {}
  try {
    said = e.data.json()
  } catch {
    /* an empty message still has to show something */
  }
  e.waitUntil(
    self.registration.showNotification(said.title || 'Farm work today', {
      body: said.body || 'Open the app to see it.',
      icon: './icon-192.png',
      badge: './badge.png',
      tag: 'farm-day',
    }),
  )
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((open) => (open[0] ? open[0].focus() : self.clients.openWindow(HOME))),
  )
})
