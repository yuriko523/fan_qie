// Bump this together with APP_VERSION in js/data.js whenever you publish changes.
const VERSION = '0.1.0';
const CACHE_PREFIX = 'fanqie-xiaowo-';
const CACHE_NAME = `${CACHE_PREFIX}shell-${VERSION}`;
const IMAGE_CACHE_NAME = `${CACHE_PREFIX}images-${VERSION}`;

const BASE = new URL('./', self.location.href);
const INDEX_URL = new URL('./index.html', BASE).href;
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/app.js',
  './js/data.js',
  './js/timer.js',
  './js/dialogue.js',
  './js/stats.js',
  './js/backup.js',
  './js/utils.js',
  './assets/avatar-default.svg',
  './icons/favicon-32.png',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
].map((path) => new URL(path, BASE).href);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith(CACHE_PREFIX) &&
                key !== CACHE_NAME &&
                key !== IMAGE_CACHE_NAME,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Pages: network first, keeping a fresh copy of the app shell for offline use.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response && response.ok) {
            const cache = await caches.open(CACHE_NAME);
            cache.put(INDEX_URL, response.clone()).catch(() => {});
          }
          return response;
        } catch {
          const cache = await caches.open(CACHE_NAME);
          return (
            (await cache.match(INDEX_URL)) ||
            (await cache.match(BASE.href)) ||
            Response.error()
          );
        }
      })(),
    );
    return;
  }

  // Same-origin assets: answer from cache quickly, refresh in the background.
  if (url.origin === BASE.origin) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              cache.put(request, response.clone()).catch(() => {});
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(network.catch(() => null));
          return cached;
        }
        const response = await network;
        return response || Response.error();
      })(),
    );
    return;
  }

  // Remote avatar images: cache them after the first load so offline mode still has a face.
  if (request.destination === 'image') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(IMAGE_CACHE_NAME);
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (response && (response.ok || response.type === 'opaque')) {
            cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        } catch {
          return Response.error();
        }
      })(),
    );
  }
});
