const BASE_URL = new URL(self.registration.scope);
const CACHE_PREFIX = `dayorder-shell:${encodeURIComponent(BASE_URL.pathname)}:`;
const CACHE_NAME = `${CACHE_PREFIX}70f29b7a5f0e`;
const SHELL_PATHS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './date-control.js',
  './reminder-fields.js',
  './reminders.mjs',
  './task-repeat.mjs',
  './skips.mjs',
  './plans.css',
  './plans.js',
  './plan-order.js',
  './plan-records.mjs',
  './notes.css',
  './notes.js',
  './habits.mjs',
  './habit-view.js',
  './habits.css',
  './dashboard-metrics.mjs',
  './dashboard-view.js',
  './dashboard.css',
  './manifest.webmanifest',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable.png',
];
const SHELL_URLS = SHELL_PATHS.map((path) => new URL(path, BASE_URL).href);
const STATIC_PATHS = new Set(SHELL_URLS.map((url) => new URL(url).pathname));

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL_URLS.map((url) => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    const oldCaches = names.filter((name) => (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      || (BASE_URL.pathname === '/' && name === 'dayorder-shell-1'));
    await Promise.all(oldCaches.map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function fetchPage(request, isNavigation) {
  try {
    const response = await fetch(isNavigation ? new Request(request, { cache: 'no-cache' }) : request);
    if (response.ok) {
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      } catch {
        // The online response is usable even if device storage is full.
      }
    }
    return response;
  } catch {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) return cached;
    const url = new URL(request.url);
    if (!isNavigation && url.search && STATIC_PATHS.has(url.pathname)) {
      url.search = '';
      const staticAsset = await cache.match(url);
      if (staticAsset) return staticAsset;
    }
    if (isNavigation) return (await cache.match(BASE_URL.href)) || Response.error();
    return Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== BASE_URL.origin || !url.pathname.startsWith(BASE_URL.pathname)) return;
  const relativePath = url.pathname.slice(BASE_URL.pathname.length);
  if (relativePath === 'api' || relativePath.startsWith('api/')) return;
  const isNavigation = request.mode === 'navigate';
  const isFont = relativePath.startsWith('fonts/');
  if (isNavigation || STATIC_PATHS.has(url.pathname) || isFont) {
    event.respondWith(fetchPage(request, isNavigation));
  }
});

function notificationUrl(value) {
  if (typeof value === 'string') {
    try {
      const url = new URL(value, BASE_URL);
      if (url.origin === BASE_URL.origin && url.pathname.startsWith(BASE_URL.pathname)) return url.href;
    } catch {
      // Open the app if a notification contains an invalid address.
    }
  }
  return new URL('./#reminders', BASE_URL).href;
}

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json() || {};
    } catch {
      payload = { body: event.data.text() };
    }
  }
  event.waitUntil(self.registration.showNotification(payload.title || '日序提醒', {
    body: payload.body || '打开日序查看今天的安排。',
    tag: payload.tag,
    icon: new URL('./icons/icon-192.png', BASE_URL).href,
    data: { url: notificationUrl(payload.url) },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destination = notificationUrl(event.notification.data?.url);
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const matching = clients.find((client) => client.url === destination);
    if (matching) return matching.focus();

    const app = clients.find((client) => client.url.startsWith(BASE_URL.href));
    if (app) {
      try {
        const navigated = await app.navigate(destination);
        if (navigated) return navigated.focus();
      } catch {
        // Open a new window if the current app window can no longer navigate.
      }
    }
    return self.clients.openWindow(destination);
  })());
});
