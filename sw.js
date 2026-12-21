// Service worker: maakt de app installeerbaar en offline bruikbaar.
// Alleen de app-bestanden zelf worden bewaard, nooit jullie data (die staat in het
// versleutelde bestand en komt niet via het netwerk). Netwerk eerst, zodat een nieuwe
// versie op GitHub direct wordt gebruikt; zonder netwerk valt hij terug op de cache.
const CACHE = 'hhb-v3';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/app.js', 'js/ui.js', 'js/util.js', 'js/crypto.js', 'js/storage.js', 'js/csv.js', 'js/model.js',
  'js/finance.js', 'js/recurring.js', 'js/forecast.js', 'js/budget.js', 'js/goals.js', 'js/networth.js',
  'js/insights.js', 'js/ai.js', 'js/demo.js',
  'js/views/budget.js', 'js/views/forecast.js', 'js/views/goals.js', 'js/views/networth.js',
  'js/views/close.js', 'js/views/insights.js', 'js/views/ai.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Alleen eigen bestanden; de Claude-API en al het andere gaan ongemoeid langs.
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))),
  );
});
