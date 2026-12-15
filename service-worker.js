const CACHE_PREFIX = 'gestao-iii-shell-';
const CACHE_NAME = `${CACHE_PREFIX}v12`;

const CACHEABLE_EXTENSIONS = /\.(?:css|html|ico|js|png|svg|webmanifest|woff2?)$/i;
const VENDOR_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'unpkg.com',
  'www.gstatic.com'
]);

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/css/style.css',
  './assets/icons/gestao-v-mark.svg',
  './assets/icons/gestao-v-brand.svg',
  './assets/css/theme-additions.css',
  './assets/js/app.js',
  './assets/js/services/auth.js',
  './assets/js/services/db.js',
  './assets/js/services/sales-return-math.js',
  './assets/js/services/product-search.js',
  './assets/js/services/firebase-config.js',
  './assets/js/services/utils.js',
  './assets/js/modules/accounts.js',
  './assets/js/modules/warranties.js',
  './assets/js/modules/service-orders.js',
  './assets/js/modules/audit.js',
  './assets/js/modules/backup.js',
  './assets/js/modules/cashier.js',
  './assets/js/modules/clients-tab.js',
  './assets/js/modules/clients.js',
  './assets/js/modules/coupons.js',
  './assets/js/modules/dashboard.js',
  './assets/js/modules/deliveries.js',
  './assets/js/modules/excel.js',
  './assets/js/modules/export.js',
  './assets/js/modules/inventory.js',
  './assets/js/modules/notifications.js',
  './assets/js/modules/payables.js',
  './assets/js/modules/print.js',
  './assets/js/modules/products.js',
  './assets/js/modules/purchases.js',
  './assets/js/modules/pwa.js',
  './assets/js/modules/receivables-alerts.js',
  './assets/js/modules/reports.js',
  './assets/js/modules/report-metrics.js',
  './assets/js/modules/sales.js',
  './assets/js/modules/settings.js',
  './assets/js/modules/suppliers.js',
  './assets/js/modules/theme.js',
  './assets/js/modules/ui.js',
  './assets/js/modules/users.js',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys
        .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET' || !isCacheableAsset(request)) return;

  event.respondWith(handleCacheableRequest(request));
});

function isCacheableAsset(request) {
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    return request.mode === 'navigate' || CACHEABLE_EXTENSIONS.test(url.pathname);
  }

  return VENDOR_HOSTS.has(url.hostname) && /\.(?:css|m?js)$/i.test(url.pathname);
}

async function handleCacheableRequest(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok && (response.type === 'basic' || response.type === 'cors')) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    if (request.mode === 'navigate') {
      const fallback = await cache.match('./index.html');
      if (fallback) return fallback;
    }

    throw error;
  }
}
