// OscarSpa service worker — ağ öncelikli (her zaman güncel; çevrimdışında önbellek)
const CACHE = 'oscarspa-v2'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  // Eski sürüm önbelleklerini TEMİZLE (takılı kalan cihazlar güncel sürüme geçsin)
  const keys = await caches.keys()
  await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
  await self.clients.claim()
})()))

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  // API/veri isteklerini ASLA önbellekleme — her zaman canlı sunucudan
  if (/api\.php|\/menu\/|wa\.config|\.config\.json/.test(req.url)) return
  e.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone()
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {})
        return res
      })
      .catch(() => caches.match(req).then((m) => m || caches.match('./index.html')))
  )
})
