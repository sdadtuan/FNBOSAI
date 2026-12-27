const CACHE_PREFIX = 'fnbosai-pos-shell';

function accountKey() {
  return `${CACHE_PREFIX}-account`;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(`${CACHE_PREFIX}-v1`).then((cache) => cache.addAll(['/pos', '/pos/pin'])),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'ACCOUNT') {
    event.waitUntil(caches.open(accountKey()).then((cache) => cache.put('/account', new Response(String(event.data.account || '')))));
  }
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/api/')) return;
  if (event.request.headers.get('authorization')) return;
  if (url.pathname.startsWith('/pos') || url.pathname.startsWith('/_next/static')) {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const copy = res.clone();
          const user = event.request.headers.get('x-fnb-account') || 'anon';
          caches.open(`${CACHE_PREFIX}-${user}`).then((cache) => cache.put(event.request, copy));
          return res;
        })
        .catch(() => caches.match(event.request).then((cached) => cached || caches.match('/pos'))),
    );
  }
});
