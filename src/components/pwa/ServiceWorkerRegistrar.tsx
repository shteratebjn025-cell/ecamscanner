'use client';

import { useEffect } from 'react';

/**
 * Registers the Offline-First Service Worker (`/sw.js`) and proactively warms
 * all currently loaded `/_next/static/*` JS/CSS chunks + `/opencv.js` + PDF worker
 * so offline scanning works even right after the user's very first visit.
 */
export default function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    let cancelled = false;

    const warmLoadedAssets = (worker: ServiceWorker | null | undefined) => {
      if (!worker || cancelled) return;

      const urls = new Set<string>([
        '/opencv.js',
        '/workers/pdf.worker.min.mjs',
        '/manifest.json',
      ]);

      document.querySelectorAll<HTMLScriptElement>('script[src]').forEach((el) => {
        if (el.src.startsWith(window.location.origin)) urls.add(el.src);
      });
      document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]').forEach((el) => {
        if (el.href.startsWith(window.location.origin)) urls.add(el.href);
      });

      worker.postMessage({
        type: 'WARM_CURRENT_ASSETS',
        urls: Array.from(urls),
      });
    };

    const registerSw = async () => {
      try {
        const registration = await navigator.serviceWorker.register('/sw.js', {
          scope: '/',
        });

        const scheduleWarm = () => {
          const active =
            registration.active ??
            navigator.serviceWorker.controller ??
            registration.waiting ??
            registration.installing;
          warmLoadedAssets(active);
        };

        if (registration.active) {
          scheduleWarm();
        } else {
          navigator.serviceWorker.ready
            .then((reg) => warmLoadedAssets(reg.active))
            .catch(() => {});
        }
      } catch (err) {
        console.warn('[PWA] Service Worker registration skipped:', err);
      }
    };

    if (document.readyState === 'complete') {
      void registerSw();
    } else {
      window.addEventListener('load', registerSw, { once: true });
    }

    return () => {
      cancelled = true;
      window.removeEventListener('load', registerSw);
    };
  }, []);

  return null;
}
