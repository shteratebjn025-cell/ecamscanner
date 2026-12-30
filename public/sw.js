/**
 * ECamScanner Offline-First Service Worker (Next.js 16 App Router & Turbopack compatible)
 *
 * Caching architecture:
 * 1. PRECACHE (`ecamscanner-shell-v1`):
 *    App shell routes (`/`, `/app`, `/documents`, `/tools`, `/settings`), `/manifest.json`,
 *    PWA icons, `/opencv.js`, `/workers/pdf.worker.min.mjs`, and `/models/manifest.json`.
 * 2. RUNTIME STATIC & WORKER CACHE (`ecamscanner-assets-v1` — Cache-First):
 *    `/_next/static/*` (JS bundles, Web Worker bundles, CSS, fonts, WASM binaries),
 *    `/opencv.js`, `/workers/*`, `/models/*`, and local icons/images.
 * 3. NAVIGATION & RSC CACHE (`ecamscanner-pages-v1` — Network-First + App-Shell Fallback):
 *    HTML navigations and Next.js App Router RSC flights fall back to cached pages
 *    (or `/` shell) when offline.
 * 4. SECURITY BOUNDARY:
 *    Never caches cross-origin requests (e.g. `*.supabase.co` private Signed URLs or
 *    Auth endpoints) or non-GET requests.
 */

const VERSION = 'v4';
const SHELL_CACHE  = `ecamscanner-shell-${VERSION}`;
const ASSET_CACHE  = `ecamscanner-assets-${VERSION}`;
const PAGE_CACHE   = `ecamscanner-pages-${VERSION}`;
const VALID_CACHES = new Set([SHELL_CACHE, ASSET_CACHE, PAGE_CACHE]);

const PRECACHE_URLS = [
  '/',
  '/app',
  '/documents',
  '/tools',
  '/settings',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
  '/icon.svg',
  '/opencv.js',
  '/workers/pdf.worker.min.mjs',
  '/models/manifest.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // Cache each asset resiliently so one slow/missing route never aborts installation
      await Promise.allSettled(
        PRECACHE_URLS.map(async (url) => {
          const res = await fetch(url, { credentials: 'same-origin' });
          if (res.ok) {
            await cache.put(url, res);
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.map((key) => (!VALID_CACHES.has(key) ? caches.delete(key) : Promise.resolve())),
      );
      await self.clients.claim();
    })(),
  );
});

// Warm active `/_next/static/*` scripts/styles loaded on the very first page visit
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'WARM_CURRENT_ASSETS' && Array.isArray(data.urls)) {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(ASSET_CACHE);
        await Promise.allSettled(
          data.urls.map(async (rawUrl) => {
            if (typeof rawUrl !== 'string') return;
            const parsed = new URL(rawUrl, self.location.origin);
            if (parsed.origin !== self.location.origin) return;
            const existing = await cache.match(parsed.href);
            if (existing) return;
            const res = await fetch(parsed.href, { credentials: 'same-origin' });
            if (res.ok) {
              await cache.put(parsed.href, res);
            }
          }),
        );
      })(),
    );
  }
});

function isCacheFirstAsset(pathname) {
  return (
    pathname === '/opencv.js' ||
    pathname.startsWith('/_next/static/') ||
    pathname.startsWith('/workers/') ||
    pathname.startsWith('/tesseract/') ||
    pathname.startsWith('/models/') ||
    pathname.endsWith('.wasm') ||
    pathname.endsWith('.onnx') ||
    pathname.endsWith('.mjs') ||
    pathname.endsWith('.png') ||
    pathname.endsWith('.svg') ||
    pathname.endsWith('.ico') ||
    pathname.endsWith('.webp') ||
    pathname.endsWith('.woff2')
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept cross-origin requests (e.g. Supabase Auth & private Storage Signed URLs)
  if (url.origin !== self.location.origin) return;

  // Skip Next.js HMR / dev internal endpoints
  if (url.pathname.startsWith('/_next/webpack-hmr') || url.pathname.startsWith('/__nextjs')) {
    return;
  }

  // 0. Model manifest: Network-First so enabling/changing the ONNX model is never masked by a stale cache
  if (url.pathname === '/models/manifest.json') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request, { cache: 'no-cache' });
          if (response.ok) {
            const cache = await caches.open(ASSET_CACHE);
            cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        } catch {
          return (await caches.match(request)) || (await caches.match(url.pathname)) || Response.error();
        }
      })(),
    );
    return;
  }
  // 1. Heavy static bundles, OpenCV.js, PDF/Scanner workers, WASM, and icons: Cache-First
  if (isCacheFirstAsset(url.pathname)) {
    event.respondWith(
      (async () => {
        const cached =
          (await caches.match(request)) ||
          (await caches.match(url.pathname));
        if (cached) return cached;

        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(ASSET_CACHE);
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      })(),
    );
    return;
  }

  // 2. HTML Document Navigations: Network-First with Offline Cache & App Shell Fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetch(request);
          if (networkResponse.ok) {
            const cache = await caches.open(PAGE_CACHE);
            cache.put(url.pathname, networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch {
          const cachedPage =
            (await caches.match(url.pathname)) ||
            (await caches.match(request)) ||
            (await caches.match('/app')) ||
            (await caches.match('/'));
          if (cachedPage) return cachedPage;
          return new Response('Offline — buka aplikasi sekali saat online untuk menyiapkan cache.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }
      })(),
    );
    return;
  }

  // 3. Same-origin RSC payloads, manifest.json, and other GET requests: Network-First -> Cache
  event.respondWith(
    (async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(PAGE_CACHE);
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch {
        const cached =
          (await caches.match(request)) ||
          (await caches.match(url.pathname));
        if (cached) return cached;
        throw new Error('Network unavailable and resource not cached');
      }
    })(),
  );
});
