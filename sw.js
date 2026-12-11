// Keeps the app's own files on the phone, so the pages open without a signal.
// Online, the newest files are always fetched first; offline, the saved copies are used.
// Data from Supabase is never cached here: the Facilitator page saves what it needs itself.
const CACHE = 'csuet-v3';
const FILES = [
  './', 'index.html', 'facilitator.html', 'coordinator.html', 'manifest.webmanifest',
  'assets/css/app.css', 'assets/img/csu-seal.png', 'assets/img/csu-seal-192.png', 'assets/fonts/Orbitron.ttf',
  'assets/vendor/qrcode.js', 'assets/vendor/jsQR.js',
  'js/config.js', 'js/sb.js', 'js/util.js', 'js/idcard.js', 'js/design.js', 'js/shell.js', 'js/staffauth.js',
  'js/participant.js', 'js/facilitator.js', 'js/coordinator.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    try {
      // always ask the server whether the file changed (GitHub Pages lets browsers reuse files for 10 minutes)
      const res = await fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' });
      if (res.ok) { const c = await caches.open(CACHE); c.put(e.request, res.clone()); }
      return res;
    } catch {
      const hit = await caches.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      if (e.request.mode === 'navigate') return caches.match('facilitator.html');
      throw new Error('offline');
    }
  })());
});
