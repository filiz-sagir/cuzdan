// Çevrimdışı çalışma: uygulama dosyaları telefonda önbelleğe alınır.
// Fiş okuma dosyaları (vendor/tesseract) büyük olduğu için ilk kullanımda önbelleğe alınır.
// Yeni sürüm yüklediğinde uygulama bir sonraki açılışta güncellenir.
const CACHE = 'cuzdan-v24';
const ASSETS = ['./', 'index.html', 'style.css', 'js/db.js', 'js/app.js', 'js/photos.js', 'js/receipt.js', 'js/import.js', 'js/budget.js', 'js/cards.js',
  'vendor/xlsx.full.min.js',
  'vendor/pdfjs/pdf.min.js', 'vendor/pdfjs/pdf.worker.min.js', 'manifest.json', 'icons/icon-180.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Önce önbellekten aç (hızlı + çevrimdışı), arkada güncel sürümü indir.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(e.request, { ignoreSearch: true });
    const network = fetch(e.request).then(res => { if (res.ok) cache.put(e.request, res.clone()); return res; }).catch(() => cached);
    return cached || network;
  }));
});
