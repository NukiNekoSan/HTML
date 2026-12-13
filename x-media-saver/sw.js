'use strict';
// アプリ本体だけをキャッシュする。投稿APIや動画は保存しない。
const CACHE = 'x-mp4-saver-v1.7';
const PATHS = ['index.html','manifest.webmanifest','assets/css/style.css','assets/js/platform.js','assets/js/utils.js','assets/js/api.js','assets/js/download.js','assets/js/compat.js','assets/js/ui.js','assets/js/main.js','assets/icons/apple.png','assets/icons/icon-192.png','assets/icons/icon-512.png'];
const urls = new Set(PATHS.map(path => new URL(path, self.registration.scope).href));
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(cache => cache.addAll([...urls]))));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('x-mp4-saver-') && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const home = e.request.mode === 'navigate' && e.request.url === self.registration.scope;
  if (!home && !urls.has(e.request.url)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = home ? new URL('index.html', self.registration.scope).href : e.request.url;
    return (await cache.match(key)) || fetch(e.request);
  })());
});
