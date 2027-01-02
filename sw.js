// Service worker for The Bibliotecher (installable web app).
// Everything on this site is fetched network-first and revalidated, so updated images, pages and scripts
// show up on the next load without clearing site data. The cache is only a fallback for offline use.
const CACHE_VERSION = 'em-site-v60';
const APP_SHELL = [
  '/', '/tech/', '/app/', '/suite/', '/audiobooker/', '/converter/', '/dictator/', '/musicker/',
  '/narrator/', '/reader/', '/scanner/', '/translator/', '/typesetter/',
  '/resources/css/site.css', '/resources/js/site.js', '/resources/js/tracker.js', '/resources/css/embed.css', '/resources/js/embed.js', '/resources/js/sync.js', '/manifest.json',
  '/images/Icon192.webp', '/images/Icon512.webp'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) =>
      Promise.all(APP_SHELL.map((url) => cache.add(url).catch(() => {})))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION && k !== 'em-share-tmp').map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.origin === location.origin && url.pathname === '/dictator/' && url.searchParams.get('shared') === '1') {
    event.respondWith((async () => {
      try {
        const fd = await req.formData();
        const cache = await caches.open('em-share-tmp');
        await cache.delete('/__shared_media__');
        await cache.delete('/__shared_meta__');
        const file = fd.get('media');
        const meta = {
          title: String(fd.get('title') || ''),
          text: String(fd.get('text') || ''),
          url: String(fd.get('url') || ''),
          hasFile: false,
          fileName: '',
          fileType: ''
        };
        if (file && typeof file.arrayBuffer === 'function' && file.size > 0) {
          meta.hasFile = true;
          meta.fileName = file.name || 'shared-audio';
          meta.fileType = file.type || 'audio/mpeg';
          await cache.put('/__shared_media__', new Response(file, {
            headers: { 'Content-Type': meta.fileType }
          }));
        }
        await cache.put('/__shared_meta__', new Response(JSON.stringify(meta), {
          headers: { 'Content-Type': 'application/json' }
        }));
      } catch (e) {}
      return Response.redirect('/dictator/?shared=1', 303);
    })());
    return;
  }
  if (req.method !== 'GET') return;
  if (req.headers.has('range')) return;            // audio/video seeking: let the browser handle it
  if (url.origin !== location.origin) return;      // never touch cross-origin requests

  const isPage = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');
  // 'no-cache' = always revalidate with the server (cheap 304 when unchanged), so edits appear immediately
  const netReq = isPage ? req : new Request(req, { cache: 'no-cache' });

  event.respondWith(
    fetch(netReq).then((res) => {
      if (res && res.status === 200 && res.type === 'basic') {
        const clone = res.clone();
        caches.open(CACHE_VERSION).then((c) => c.put(req, clone)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req).then((r) => r || (isPage ? caches.match('/app/') : Response.error())))
  );
});
