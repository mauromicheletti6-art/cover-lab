// Fa funzionare l'app senza rete e riceve i file dal menu "Condividi".
const CACHE = 'cover-lab-app-3';
const CORE = ['./', 'cerca.html', 'trascrivi.html', 'style.css', 'manifest.webmanifest', 'icons/icon.svg', 'js/player.js', 'js/cerca.js',
  'vendor/alphatab/alphaTab.min.js', 'vendor/alphatab/font/Bravura.woff2', 'vendor/alphatab/soundfont/sonivox.sf3'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('cover-lab-app-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

async function shared(request) {
  const file = (await request.formData()).get('file');
  if (!file) return Response.redirect('./', 303);
  const cache = await caches.open('cover-lab-condivisi');
  await cache.put('ultimo', new Response(file, { headers: { 'x-nome': encodeURIComponent(file.name) } }));
  return Response.redirect('./?condiviso=1', 303);
}

// Prima la rete, poi la copia salvata. Le librerie non cambiano: prima la copia.
async function answer(request) {
  const cache = await caches.open(CACHE), fixed = /\/vendor\//.test(request.url);
  const saved = await cache.match(request, { ignoreSearch: true });
  if (fixed && saved) return saved;
  try {
    const res = await fetch(request);
    if (res.status === 200) cache.put(request, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    if (saved) return saved;
    throw e;
  }
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (e.request.method === 'POST' && url.pathname.endsWith('/condividi')) e.respondWith(shared(e.request));
  else if (e.request.method === 'GET') e.respondWith(answer(e.request));
});
