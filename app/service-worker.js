const prefix = 'aibo-pwa-workflow:' + new URL(self.registration.scope).pathname + ':';
const screenVersion = "file-progress-columns-20261212";
const cacheName = prefix + screenVersion;
const assets = ["./quote-joinery.png","./release-notes-data.js","./release-notes.js","./release-notes.css","./index.html","./operations.js","./workspace.css","./workspace.js","./sales-workflow.js","./sales-month.js","./workspace-bird.png","./remembered-device.js","./configuration.js","./manifest.json","./icon-192.png","./icon-512.png","./personal-updates.js","./work-notebook.js","./view-notebook.js","./personal-updates.css"];
const shell = new Set(assets.map(file => new URL(file, self.registration.scope).href));

self.addEventListener('install', event => {
  // 新しい版の資材をそろえるため、ブラウザのHTTPキャッシュを経由せず取得する。
  const requests = Array.from(shell, url => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(requests)));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(prefix) && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('message', event => {
  if (event.data === 'activate') self.skipWaiting();
  if (event.data === 'aibo-screen-version') event.ports[0]?.postMessage(screenVersion);
});
self.addEventListener('notificationclick', event => {
  if (event.notification.tag !== 'aibo-personal-updates') return;
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then(clients => {
    const client = clients.find(item => item.url.startsWith(self.registration.scope));
    return client ? client.focus() : self.clients.openWindow(self.registration.scope);
  }));
});
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  const href = new URL(request.url);
  const atRoot = href.href === self.registration.scope;
  if (!atRoot && !shell.has(href.href)) return;
  event.respondWith(caches.open(cacheName).then(async cache => {
    // 版がそろった画面資材だけを使う。ログインや業務APIの応答は保存しない。
    const cached = await cache.match(atRoot ? './index.html' : request);
    return cached || fetch(request);
  }));
});
