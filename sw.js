const CACHE_NAME = 'nomina-psp-v2';
const urlsToCache = [
  '/Auto-nomina/',
  '/Auto-nomina/index.html',
  '/Auto-nomina/css/styles.css',
  '/Auto-nomina/docs/manifest.json'
];

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(urlsToCache)));
});

// Borra las cachés anteriores, que podían guardar PDFs sin cifrar
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(nombres => Promise.all(nombres.filter(n => n !== CACHE_NAME).map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

// Primero la red, para ver siempre lo último; la caché solo sirve sin conexión
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  event.respondWith(fetch(event.request).catch(async () =>
    (await caches.match(event.request)) || Response.error()));
});
