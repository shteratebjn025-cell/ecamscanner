/**
 * camera-mode.ts
 *
 * 'auto'   = realtime detection loop (overlay + auto-capture).
 * 'manual' = Mode Foto: no realtime loop. The shutter takes a sharp sensor photo,
 *            corners are detected on that photo, and the page is cropped
 *            automatically when the detection is confident.
 *
 * Default: Mode Foto on Android devices reporting ≤ 4 GB RAM, realtime elsewhere.
 * An explicit choice made in the camera is stored and always wins.
 */

const STORAGE_KEY = 'ecamscanner:camera-mode';

export type CameraMode = 'auto' | 'manual';

export function getCameraMode(): CameraMode {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'manual' || raw === 'auto') return raw;
  } catch { /* private mode */ }
  return isLikelyLowEndDevice() ? 'manual' : 'auto';
}

export function setCameraMode(mode: CameraMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch { /* ignore quota / private mode */ }
}

/**
 * Android with navigator.deviceMemory ≤ 4 GB. Only Chromium reports
 * deviceMemory; Safari/iOS never matches, so iPhones keep realtime detection.
 */
export function isLikelyLowEndDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (!/Android/i.test(navigator.userAgent)) return false;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return typeof mem === 'number' && mem <= 4;
}
