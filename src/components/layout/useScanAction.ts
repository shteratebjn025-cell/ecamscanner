'use client';
import { useCallback } from 'react';
import { usePathname, useRouter } from 'next/navigation';

export const SCAN_EVENT = 'ecam:scan';

/**
 * Aksi cepat "Scan": di /app langsung membuka kamera lewat event, dari halaman lain
 * pindah ke /app?aksi=kamera (dibaca ScannerApp saat dimuat).
 */
export function useScanAction() {
  const pathname = usePathname();
  const router = useRouter();
  return useCallback(() => {
    if (pathname === '/app') window.dispatchEvent(new Event(SCAN_EVENT));
    else router.push('/app?aksi=kamera');
  }, [pathname, router]);
}
