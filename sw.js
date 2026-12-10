// İnternetsiz işləmək üçün. Proqramı yeniləyəndə VERSION-u artır.
const VERSION = 'defter-v6';
const FILES = ['./', 'index.html', 'app.js', 'sync.js', 'manifest.json', 'icon-192.png', 'icon-512.png'];

const SDK = 'https://www.gstatic.com/firebasejs/12.6.0/';
const SDK_FILES = ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'].map(f => SDK + f);

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(async c => {
    await c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })));
    await c.addAll(SDK_FILES).catch(() => {}); // alınmasa, proqram yenə quraşdırılır
  }));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('defter-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  // Bulud sorğularına toxunulmur, yalnız proqramın öz faylları saxlanılır.
  const url = e.request.url;
  if (e.request.method !== 'GET' || !(url.startsWith(self.location.origin) || url.startsWith(SDK))) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(res => {
    if (res.ok && url.startsWith(SDK)) {
      const copy = res.clone();
      caches.open(VERSION).then(c => c.put(e.request, copy));
    }
    return res;
  })));
});
