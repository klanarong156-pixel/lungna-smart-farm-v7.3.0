const CACHE = 'lungna-shell-v35';
const OWNED_CACHE_PREFIX = 'lungna-shell-';
const SHELL = [
  './', './index.html', './css/app.css', './css/reference-layout.css?v=2.5.0', './css/operations-dashboard.css?v=1.0.0', './css/auth.css?v=1.0.0', './js/auth-gate.js?v=1.0.0', './js/auth-policy.mjs', './js/firebase-config.mjs', './js/config.js?v=3.0.0', './js/state.js?v=2.1.0',
  './js/mqtt.js?v=3.0.0', './js/command-flow.js?v=2.0.0', './js/sensor-alerts.js?v=2.0.0', './js/app.js?v=3.0.0', './manifest.json',
  './assets/icons/suanlungna-pwa-192.png', './assets/icons/suanlungna-pwa-512.png',
  './assets/logo/suanlungna-farm-logo.webp', './assets/icons/favicon.svg', './assets/icons/favicon-64.png',
  './assets/logo/suanlungna-icon.svg', './assets/logo/suanlungna-primary.svg', './assets/logo/suanlungna-compact.svg',
  './assets/illustrations/farm-landscape.webp',
  './assets/v2/hero-farmer-garden.jpg', './assets/v2/water-pump-illustration.jpg'
];
self.addEventListener('install', event => event.waitUntil(
  caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting())
));
self.addEventListener('activate', event => event.waitUntil(
  caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(OWNED_CACHE_PREFIX) && key !== CACHE)
      .map(key => caches.delete(key))
  )).then(() => self.clients.claim())
));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok) caches.open(CACHE).then(cache => cache.put(event.request, response.clone()));
    return response;
  }).catch(() => caches.open(CACHE).then(async cache => {
    const response = await cache.match(event.request);
    return response || (event.request.mode === 'navigate' ? cache.match('./index.html') : undefined);
  })));
});
