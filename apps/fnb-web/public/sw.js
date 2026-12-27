const CACHE_PREFIX = 'fnbosai-pos-shell';

function cacheName(account) {
  return `${CACHE_PREFIX}-${account || 'anon'}`;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(cacheName('anon')).then((cache) => cache.addAll(['/pos', '/pos/pin'])),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'ACCOUNT') {
    const account = String(event.data.account || 'anon');
    event.waitUntil(
      caches.open(`${CACHE_PREFIX}-account`).then((cache) => cache.put('/account', new Response(account))),
    );
  }
  if (event.data?.type === 'CLEAR' || event.data?.type === 'LOGOUT') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX)).map((key) => caches.delete(key)))),
    );
  }
});

async function currentAccount() {
  const cache = await caches.open(`${CACHE_PREFIX}-account`);
  const stored = await cache.match('/account');
  return stored ? stored.text() : 'anon';
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/api/')) return;
  if (event.request.headers.get('authorization')) return;
  if (url.pathname.startsWith('/pos') || url.pathname.startsWith('/_next/static')) {
    event.respondWith(
      currentAccount().then((account) =>
        fetch(event.request)
          .then((res) => {
            const copy = res.clone();
            caches.open(cacheName(account)).then((cache) => cache.put(event.request, copy));
            return res;
          })
          .catch(() =>
            caches.open(cacheName(account)).then((cache) =>
              cache.match(event.request).then((cached) => cached || cache.match('/pos') || caches.match('/pos')),
            ),
          ),
      ),
    );
  }
});
