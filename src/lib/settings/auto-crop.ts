/**
 * auto-crop setting — "Potong Otomatis" toggle (default ON).
 *
 * Persisted in localStorage so camera captures and gallery uploads share the
 * same preference, and mirrored through a window event so /settings updates
 * take effect in an already-mounted ScannerApp without a reload.
 *
 * This toggle only decides *how* a detected quad is applied (automatically vs
 * via the manual CropEditor). It never changes the detection engines
 * themselves (ONNX / OpenCV / pure-JS stay untouched).
 */

const STORAGE_KEY = 'ecamscanner:auto-crop-enabled';

export const AUTO_CROP_SETTINGS_EVENT = 'ecamscanner:auto-crop-changed';

export function isAutoCropEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    // Absent key => default ON ("1"). Explicit "0" turns it off.
    return raw !== '0';
  } catch {
    return true;
  }
}

export function setAutoCropEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
    window.dispatchEvent(new CustomEvent(AUTO_CROP_SETTINGS_EVENT, { detail: { enabled } }));
  } catch {
    // Ignore storage quota / private mode errors
  }
}
