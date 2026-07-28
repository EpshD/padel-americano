/* Офлайн-режим: на корте связь бывает хуже, чем подача.
   Стратегия network-first с коротким таймаутом: пока сеть есть — открывается
   свежая версия (важно после деплоя на GitHub Pages), пропала связь или сеть
   тупит дольше 3 секунд — мгновенно отдаём копию из кэша. */
var CACHE = 'padel-americano-v4';
var TIMEOUT = 3000;
var ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/util.js',
  './js/storage.js',
  './js/schedule.js',
  './js/stats.js',
  './js/timing.js',
  './js/share.js',
  './js/live-config.js',
  './js/live.js',
  './js/app.js',
  './manifest.webmanifest',
  './icon.svg'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE)
      .then(function (c) { return c.addAll(ASSETS); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { return k === CACHE ? null : caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;

  e.respondWith(
    new Promise(function (resolve) {
      var settled = false;
      var fallback = setTimeout(function () {
        caches.match(req).then(function (cached) {
          if (cached && !settled) { settled = true; resolve(cached); }
        });
      }, TIMEOUT);

      fetch(req).then(function (res) {
        clearTimeout(fallback);
        if (res && res.status === 200) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        if (!settled) { settled = true; resolve(res); }
      }).catch(function () {
        clearTimeout(fallback);
        caches.match(req).then(function (cached) {
          if (settled) return;
          settled = true;
          resolve(cached || new Response('Офлайн', { status: 503, statusText: 'Offline' }));
        });
      });
    })
  );
});
