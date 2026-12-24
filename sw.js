// Offline support: serve the app shell from cache; a new CACHE name installs the next version whole.
// Only same-origin files are cached; the daily price list, navs.json, always comes from the network.
const CACHE = 'wealth-os-v19'; // bump on every release so phones pick up new files
const INBOX = 'wealth-os-inbox'; // files shared to the app, kept only until the page reads them
const OCR = 'wealth-os-ocr-1'; // the text-recognition engine (7 MB): fetched the first time a picture PDF is read, then kept
const SHELL = [
  './', 'index.html', 'css/styles.css', 'manifest.webmanifest',
  'js/app.js', 'js/finance.js', 'js/store.js', 'js/insights.js', 'js/lessons.js', 'js/importers.js', 'js/caspdf.js', 'js/tasks.js', 'js/statements.js', 'js/ledger.js', 'js/passwords.js', 'js/money.js', 'js/audit.js', 'js/navs.js', 'js/layout.js', 'js/folio.js', 'js/ocr.js', 'js/grid.js', 'js/vault.js', 'js/lock.js', 'js/icons.js',
  'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs',
  'fonts/hanken-grotesk-latin-wght-normal.woff2', 'fonts/hanken-grotesk-latin-ext-wght-normal.woff2',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-180.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => ![CACHE, INBOX, OCR].includes(k));
    await Promise.all(old.map((k) => caches.delete(k)));
    await self.clients.claim();
    // Pages from v7 and earlier don't reload themselves when a new version takes over, so do it for them.
    if (old.some((k) => /^wealth-os-v[1-7]$/.test(k))) for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.href === new URL('share', self.registration.scope).href) { e.respondWith(receive(e.request)); return; }
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.includes('/vendor/tesseract/')) {
    e.respondWith(caches.open(OCR).then(async (c) => { const hit = await c.match(e.request); if (hit) return hit; const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()).catch(() => {}); return r; }));
    return;
  }
  // Serve one complete version: files are never refreshed piecemeal, which could mix old and new code.
  e.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(e.request, { ignoreSearch: true })) || fetch(e.request)));
});

/** Android's Share button posts files here. They never leave the phone: stored for the page, then the app opens. */
async function receive(request) {
  try {
    const form = await request.formData(), box = await caches.open(INBOX);
    const files = form.getAll('files').filter((f) => f && f.size), at = Date.now();
    await Promise.all(files.map((f, i) => box.put(`inbox/${at}-${i}`, new Response(f, { headers: { 'x-name': encodeURIComponent(f.name || 'statement.pdf'), 'content-type': f.type || 'application/octet-stream' } }))));
    const text = form.get('text');
    if (!files.length && text) await box.put(`inbox/${at}-text`, new Response(text));
  } catch (err) { console.warn('Share failed', err); }
  return Response.redirect(new URL('./#add', self.registration.scope).href, 303);
}
