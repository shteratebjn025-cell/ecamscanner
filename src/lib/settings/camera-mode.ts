/**
 * camera-mode.ts
 *
 * Setting mode kamera: 'auto' (default, realtime detection loop) vs 'manual'
 * (tanpa detection loop — user tap shutter, lalu corner adjustment di CropEditor).
 *
 * Mode manual dirancang untuk device low-end yang tidak mampu menjalankan
 * realtime detection + OpenCV WASM secara bersamaan tanpa lag.
 *
 * Auto-detection: jika device low-end terdeteksi saat pertama kali buka kamera,
 * mode disarankan ke 'manual' via banner — bukan dipaksakan.
 */

const STORAGE_KEY = 'ecamscanner:camera-mode';
const STORAGE_KEY_DISMISSED = 'ecamscanner:lowend-banner-dismissed';

export type CameraMode = 'auto' | 'manual';

export const CAMERA_MODE_EVENT = 'ecamscanner:camera-mode-changed';

export function getCameraMode(): CameraMode {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === 'manual' ? 'manual' : 'auto';
  } catch {
    return 'auto';
  }
}

export function setCameraMode(mode: CameraMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
    window.dispatchEvent(new CustomEvent(CAMERA_MODE_EVENT, { detail: { mode } }));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function isLowEndBannerDismissed(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(STORAGE_KEY_DISMISSED) === '1';
  } catch {
    return true;
  }
}

export function dismissLowEndBanner(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY_DISMISSED, '1');
  } catch {
    // Ignore
  }
}

// ─── Device capability heuristic ──────────────────────────────────────────────

/**
 * Deteksi heuristik device low-end berdasarkan:
 * - navigator.hardwareConcurrency (CPU core count)
 * - navigator.deviceMemory (RAM dalam GB, bila tersedia)
 * - Koneksi tipe 2G / slow-2g
 *
 * Tidak dijamin akurat — hanya sinyal untuk saran mode manual.
 */
export function isLikelyLowEndDevice(): boolean {
  if (typeof navigator === 'undefined') return false;

  // navigator.deviceMemory hanya ada di browser Chromium (Android). Safari/iOS tidak
  // melaporkannya dan bisa membatasi hardwareConcurrency, sehingga iPhone high-end
  // salah terdeteksi low-end. Tanpa deviceMemory, jangan menebak.
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (typeof mem !== 'number') return false;

  // RAM di bawah 3 GB (deviceMemory adalah 0.25, 0.5, 1, 2, 4, 8 dst)
  if (mem < 3) return true;

  // Kurang dari 4 logical cores → low-end
  const cores = navigator.hardwareConcurrency ?? 4;
  return cores < 4;
}

/**
 * Rekomendasi interval deteksi berdasarkan kapabilitas device.
 * - High-end (≥8 cores, ≥4GB RAM): 150ms — most responsive
 * - Mid-range (4-7 cores): 200ms — default
 * - Low-end (< 4 cores, < 3GB): 350ms — reduced load
 */
export function recommendedDetectionInterval(): number {
  if (typeof navigator === 'undefined') return 200;

  const cores = navigator.hardwareConcurrency ?? 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;

  // High-end
  if (cores >= 8 && (typeof mem !== 'number' || mem >= 4)) return 150;
  // Low-end
  if (cores < 4 || (typeof mem === 'number' && mem < 3)) return 350;
  // Mid-range default
  return 200;
}

/**
 * Cek apakah mode manual sudah pernah dipilih secara eksplisit atau
 * banner saran sudah ditampilkan sebelumnya.
 */
export function shouldSuggestManualMode(): boolean {
  if (typeof window === 'undefined') return false;
  if (isLowEndBannerDismissed()) return false;
  if (getCameraMode() === 'manual') return false;
  return isLikelyLowEndDevice();
}
