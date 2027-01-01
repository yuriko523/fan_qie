// Bump this together with APP_VERSION in js/data.js whenever you publish changes.
const VERSION = '0.3.0';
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
  './js/importer.js',
  './js/forest.js',
  './js/backup.js',
  './js/utils.js',
  './assets/avatar-default.svg',
  './assets/forest/grass-block.png',
  './assets/forest/tree-15.png',
  './assets/forest/tree-25.png',
  './assets/forest/tree-60.png',
  './assets/forest/tree-120.png',
  './assets/forest/tree-120plus.png',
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

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'GET_VERSION') {
    const port = event.ports && event.ports[0];
    if (port) port.postMessage({ version: VERSION });
  }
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
          // Ask the browser to revalidate HTTP cache so a fresh GitHub Pages
          // deployment is picked up immediately while online.
          const response = await fetch(request, { cache: 'no-cache' });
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

  // Same-origin assets: network first, falling back to the cached shell offline.
  // Cache-first here caused the old JS/CSS to survive a deployment until the
  // site's browser data was cleared, so this intentionally prefers the network.
  if (url.origin === BASE.origin) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const response = await fetch(request, { cache: 'no-cache' });
          if (response && response.ok) {
            cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        } catch {
          const cached = await cache.match(request);
          return cached || Response.error();
        }
      })(),
    );
    return;
  }

  // Remote avatar images: fetch fresh when online, keep a copy for offline mode.
  if (request.destination === 'image') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(IMAGE_CACHE_NAME);
        const cached = await cache.match(request);
        try {
          const response = await fetch(request);
          if (response && (response.ok || response.type === 'opaque')) {
            cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        } catch {
          return cached || Response.error();
        }
      })(),
    );
  }
});
