// Offline support: serve the app shell from cache; a new CACHE name installs the next version whole.
// Only same-origin files are cached; NAV requests to mfapi.in always go to the network.
const CACHE = 'wealth-os-v9'; // bump on every release so phones pick up new files
const SHELL = [
  './', 'index.html', 'css/styles.css', 'manifest.webmanifest',
  'js/app.js', 'js/finance.js', 'js/store.js', 'js/insights.js', 'js/lessons.js', 'js/importers.js', 'js/caspdf.js', 'js/tasks.js', 'js/statements.js', 'js/ledger.js', 'js/passwords.js', 'js/money.js', 'js/audit.js',
  'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-180.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => k !== CACHE);
    await Promise.all(old.map((k) => caches.delete(k)));
    await self.clients.claim();
    // Pages from v7 and earlier don't reload themselves when a new version takes over, so do it for them.
    if (old.some((k) => /^wealth-os-v[1-7]$/.test(k))) for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Serve one complete version: files are never refreshed piecemeal, which could mix old and new code.
  e.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(e.request, { ignoreSearch: true })) || fetch(e.request)));
});
