/**
 * detection-settings.ts
 *
 * Shared configuration, capability inspection, and status persistence for the
 * Hybrid Document Detection engine (ONNX Runtime Web WebGPU/WASM + OpenCV.js).
 *
 * Guarantees:
 * - Never auto-downloads external models.
 * - Reads `/models/manifest.json` cleanly (HTTP 200) so missing `.onnx` files
 *   never trigger noisy 404 console errors.
 */

export type DetectionMode = 'hybrid' | 'opencv';

export type ActiveDetectorBackend =
  | 'onnx-webgpu'
  | 'onnx-wasm'
  | 'opencv'
  | 'js-fallback';

export type AIModelState =
  | 'idle'
  | 'checking'
  | 'not-installed'
  | 'disabled'
  | 'loading'
  | 'active'
  | 'fallback-slow'
  | 'fallback-error';

export type TensorNormalization = 'zero-to-one' | 'imagenet' | 'minus-one-to-one';
export type ModelTaskType = 'auto' | 'segmentation' | 'keypoints';

export interface LocalModelManifest {
  enabled: boolean;
  modelPath: string;
  task?: ModelTaskType;
  inputWidth?: number;
  inputHeight?: number;
  normalization?: TensorNormalization;
  maxInferenceMs?: number;
}

export interface HybridDetectorStatus {
  mode: DetectionMode;
  activeBackend: ActiveDetectorBackend;
  modelState: AIModelState;
  executionProvider: 'webgpu' | 'wasm' | 'none';
  webgpuSupported: boolean;
  modelPath: string;
  avgInferenceMs: number | null;
  reason: string;
  updatedAt: number;
}

const STORAGE_KEY_MODE   = 'ecamscanner:detection-mode';
const STORAGE_KEY_STATUS = 'ecamscanner:detector-status';
export const DETECTION_SETTINGS_EVENT = 'ecamscanner:detection-settings-changed';

export const DEFAULT_MODEL_MANIFEST: LocalModelManifest = {
  enabled:        false,
  modelPath:      '/models/document-detector.onnx',
  task:           'auto',
  inputWidth:     256,
  inputHeight:    256,
  normalization:  'zero-to-one',
  maxInferenceMs: 400,  // raised: low-end Android WASM can be 300-380ms; keep AI active longer
};

// ─── Mode persistence ─────────────────────────────────────────────────────────

export function getDetectionMode(): DetectionMode {
  if (typeof window === 'undefined') return 'hybrid';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_MODE);
    return raw === 'opencv' ? 'opencv' : 'hybrid';
  } catch {
    return 'hybrid';
  }
}

export function setDetectionMode(mode: DetectionMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY_MODE, mode);
    window.dispatchEvent(new CustomEvent(DETECTION_SETTINGS_EVENT, { detail: { mode } }));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

// ─── Runtime status persistence (shared between scanner & /settings) ──────────

export function getSavedDetectorStatus(): HybridDetectorStatus | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_STATUS);
    if (!raw) return null;
    return JSON.parse(raw) as HybridDetectorStatus;
  } catch {
    return null;
  }
}

export function saveDetectorStatus(status: HybridDetectorStatus): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY_STATUS, JSON.stringify(status));
    window.dispatchEvent(new CustomEvent(DETECTION_SETTINGS_EVENT, { detail: { status } }));
  } catch {
    // Ignore storage errors
  }
}

// ─── Environment & Local Manifest Inspection ──────────────────────────────────

/**
 * Safely check whether WebGPU is supported and an adapter can be acquired
 * in the current browser/worker context. Never throws or logs errors.
 */
export async function checkWebGPUSupport(): Promise<boolean> {
  try {
    const nav = typeof navigator !== 'undefined' ? (navigator as unknown as { gpu?: { requestAdapter?: () => Promise<unknown> } }) : undefined;
    if (!nav?.gpu || typeof nav.gpu.requestAdapter !== 'function') {
      return false;
    }
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

/**
 * Read `/models/manifest.json` from `/public/models/manifest.json`.
 * Returns `DEFAULT_MODEL_MANIFEST` silently if unavailable.
 */
export async function fetchLocalModelManifest(): Promise<LocalModelManifest> {
  if (typeof fetch !== 'function') return { ...DEFAULT_MODEL_MANIFEST };
  try {
    const res = await fetch('/models/manifest.json', {
      method: 'GET',
      cache: 'no-cache',
      credentials: 'same-origin',
    });
    if (!res.ok) return { ...DEFAULT_MODEL_MANIFEST };
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('json')) return { ...DEFAULT_MODEL_MANIFEST };
    const parsed = (await res.json()) as Partial<LocalModelManifest>;
    return {
      enabled:        Boolean(parsed.enabled),
      modelPath:      typeof parsed.modelPath === 'string' && parsed.modelPath.startsWith('/')
        ? parsed.modelPath
        : DEFAULT_MODEL_MANIFEST.modelPath,
      task:           parsed.task ?? DEFAULT_MODEL_MANIFEST.task,
      inputWidth:     parsed.inputWidth  ?? DEFAULT_MODEL_MANIFEST.inputWidth,
      inputHeight:    parsed.inputHeight ?? DEFAULT_MODEL_MANIFEST.inputHeight,
      normalization:  parsed.normalization ?? DEFAULT_MODEL_MANIFEST.normalization,
      maxInferenceMs: parsed.maxInferenceMs ?? DEFAULT_MODEL_MANIFEST.maxInferenceMs,
    };
  } catch {
    return { ...DEFAULT_MODEL_MANIFEST };
  }
}

/**
 * Inspect current hardware + local model readiness for `/settings` UI display
 * without downloading any external model or emitting console 404s.
 */
export async function inspectHybridCapabilities(): Promise<HybridDetectorStatus> {
  const mode = getDetectionMode();
  const [webgpuSupported, manifest] = await Promise.all([
    checkWebGPUSupport(),
    fetchLocalModelManifest(),
  ]);

  const saved = getSavedDetectorStatus();

  if (mode === 'opencv') {
    const status: HybridDetectorStatus = {
      mode,
      activeBackend:     'opencv',
      modelState:        'disabled',
      executionProvider: 'none',
      webgpuSupported,
      modelPath:         manifest.modelPath,
      avgInferenceMs:    null,
      reason:            'Mode Klasik (OpenCV.js) dipilih — AI dinonaktifkan.',
      updatedAt:         Date.now(),
    };
    saveDetectorStatus(status);
    return status;
  }

  if (!manifest.enabled) {
    const status: HybridDetectorStatus = {
      mode,
      activeBackend:     'opencv',
      modelState:        'not-installed',
      executionProvider: 'none',
      webgpuSupported,
      modelPath:         manifest.modelPath,
      avgInferenceMs:    null,
      reason:            'Model AI lokal belum diaktifkan di /public/models/ — fallback ke OpenCV.js aktif.',
      updatedAt:         Date.now(),
    };
    saveDetectorStatus(status);
    return status;
  }

  // Manifest is enabled — verify local binary exists via lightweight HEAD request
  let modelExists = false;
  try {
    const head = await fetch(manifest.modelPath, {
      method: 'HEAD',
      cache: 'no-cache',
      credentials: 'same-origin',
    });
    const ct = head.headers.get('content-type') ?? '';
    modelExists = head.ok && !ct.includes('text/html');
  } catch {
    modelExists = false;
  }

  if (!modelExists) {
    const status: HybridDetectorStatus = {
      mode,
      activeBackend:     'opencv',
      modelState:        'not-installed',
      executionProvider: 'none',
      webgpuSupported,
      modelPath:         manifest.modelPath,
      avgInferenceMs:    null,
      reason:            `File ${manifest.modelPath} belum ditemukan — fallback ke OpenCV.js aktif.`,
      updatedAt:         Date.now(),
    };
    saveDetectorStatus(status);
    return status;
  }

  // If a recent worker session already reported active runtime telemetry, keep its latency/provider
  if (saved && saved.mode === 'hybrid' && saved.modelState === 'active') {
    return {
      ...saved,
      webgpuSupported,
      modelPath: manifest.modelPath,
    };
  }

  const preferredProvider = webgpuSupported ? 'webgpu' : 'wasm';
  const status: HybridDetectorStatus = {
    mode,
    activeBackend:     webgpuSupported ? 'onnx-webgpu' : 'onnx-wasm',
    modelState:        'active',
    executionProvider: preferredProvider,
    webgpuSupported,
    modelPath:         manifest.modelPath,
    avgInferenceMs:    saved?.avgInferenceMs ?? null,
    reason:            webgpuSupported
      ? 'Model AI lokal siap dijalankan dengan akselerasi WebGPU.'
      : 'Model AI lokal siap dijalankan dengan backend WASM.',
    updatedAt:         Date.now(),
  };
  saveDetectorStatus(status);
  return status;
}
