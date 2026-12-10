/* 水準測量電卓 — オフライン用サービスワーカー
 * ファイルを更新したら VERSION の数字を上げてください（端末側のキャッシュが入れ替わります）。 */
const VERSION = 'v2.1.0';
const CACHE = 'suijun-calc-' + VERSION;
const FILES = [
  './',
  './index.html',
  './css/style.css',
  './js/db.js',
  './js/calc.js',
  './js/sima.js',
  './js/excel.js',
  './js/app.js',
  './lib/xlsx.mini.min.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('suijun-calc-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// 電波が弱い現場でもすぐ開けるよう、まず端末内のキャッシュを返し、
// 裏でサーバーの最新版を取りにいく（次回起動時に反映）
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(e.request, { ignoreSearch: true });
      const network = fetch(e.request)
        .then((res) => {
          if (res.ok) cache.put(e.request, res.clone());
          return res;
        })
        .catch(() => null);
      if (cached) {
        e.waitUntil(network);
        return cached;
      }
      const res = await network;
      return res || (await cache.match('./index.html')) || Response.error();
    })
  );
});
