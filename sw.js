// Çevrimdışı çalışma: uygulama dosyaları telefonda önbelleğe alınır.
// Fiş okuma dosyaları (vendor/tesseract) büyük olduğu için ilk kullanımda önbelleğe alınır.
// Uygulama dosyaları önce ağdan alınır (yeni sürüm hemen gelir), ağ yoksa önbellekten.
const CACHE = 'cuzdan-v36';
const ASSETS = ['./', 'index.html', 'style.css', 'js/db.js', 'js/app.js', 'js/photos.js', 'js/receipt.js', 'js/import.js', 'js/import-account.js', 'js/budget.js', 'js/cards.js', 'js/recur.js',
  'vendor/xlsx.full.min.js',
  'vendor/pdfjs/pdf.min.js', 'vendor/pdfjs/pdf.worker.min.js', 'manifest.json', 'icons/icon-180.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Uygulama dosyaları: önce ağ, çevrimdışıysa önbellek. Büyük kütüphaneler (vendor): önce önbellek.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  const vendor = url.pathname.includes('/vendor/');
  e.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(e.request, { ignoreSearch: true });
    const network = fetch(e.request, vendor ? {} : { cache: 'no-cache' })
      .then(res => { if (res.ok) cache.put(e.request, res.clone()); return res; });
    if (vendor) return cached || network;
    return network.catch(() => cached || Response.error());
  }));
});
