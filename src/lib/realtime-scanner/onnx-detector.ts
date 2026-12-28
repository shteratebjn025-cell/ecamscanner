/**
 * onnx-detector.ts
 *
 * Uniform `DocumentDetectorBackend` abstraction + primary `OnnxDetectorBackend`
 * powered by `onnxruntime-web` (WebGPU primary, automatic WASM fallback).
 *
 * Key guarantees:
 * 1. Never forces a model download when `/public/models/` has no active local
 *    model (`manifest.enabled === false`), producing ZERO 404 or console errors.
 * 2. Tries WebGPU execution provider first when available, falling back
 *    transparently to SIMD WASM.
 * 3. Monitors moving-average inference latency and trips an automatic circuit
 *    breaker (`state = 'fallback-slow'`) if the device is too slow, delegating
 *    seamlessly to `OpenCVDetectorBackend`.
 */

import type { RealtimeDetectionResult, DetectionStatus } from './realtime-scanner.types';
import type {
  ActiveDetectorBackend,
  AIModelState,
  LocalModelManifest,
} from './detection-settings';
import {
  checkWebGPUSupport,
  fetchLocalModelManifest,
  DEFAULT_MODEL_MANIFEST,
} from './detection-settings';
import {
  preprocessImageToTensor,
  postprocessModelOutputToCorners,
  type TensorLayout,
} from './onnx-tensor-utils';
import { ensureOpenCV, isOpenCVReady, detectWithOpenCV } from './opencv-detector';

// ─── Uniform Detector Backend Interface ───────────────────────────────────────

export interface DocumentDetectorBackend {
  readonly kind: 'onnx' | 'opencv';
  readonly activeId: ActiveDetectorBackend;
  isReady(): boolean;
  init(): Promise<boolean>;
  detect(
    imageData: ImageData,
    originalWidth: number,
    originalHeight: number,
  ): Promise<RealtimeDetectionResult> | RealtimeDetectionResult;
  dispose(): void;
}

// ─── Primary Backend: ONNX Runtime Web (WebGPU → WASM) ────────────────────────

type OrtModule = typeof import('onnxruntime-web');
type OrtSession = import('onnxruntime-web').InferenceSession;

const LOG_PREFIX = '[ONNX]';
/** Where the onnxruntime-web WASM binaries are served from (see `npm run sync:ort`). */
const ORT_WASM_BASE = '/workers/ort/';

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const MIN_CONFIDENCE_SHOW  = 0.20;
const MIN_CONFIDENCE_FOUND = 0.32;

export class OnnxDetectorBackend implements DocumentDetectorBackend {
  readonly kind = 'onnx' as const;

  private ort: OrtModule | null = null;
  private session: OrtSession | null = null;
  private provider: 'webgpu' | 'wasm' | 'none' = 'none';
  private state: AIModelState = 'idle';
  private reason = 'Belum diinisialisasi';
  private webgpuSupported = false;
  private manifest: LocalModelManifest = { ...DEFAULT_MODEL_MANIFEST };
  private initPromise: Promise<boolean> | null = null;

  private inputName = 'input';
  private inputLayout: TensorLayout = 'NCHW';
  private inputW = 256;
  private inputH = 256;

  private avgLatencyMs: number | null = null;
  private consecutiveSlowFrames = 0;

  get activeId(): ActiveDetectorBackend {
    return this.provider === 'webgpu' ? 'onnx-webgpu' : 'onnx-wasm';
  }

  get modelState(): AIModelState {
    return this.state;
  }

  get executionProvider(): 'webgpu' | 'wasm' | 'none' {
    return this.provider;
  }

  get isWebGPUSupported(): boolean {
    return this.webgpuSupported;
  }

  get modelPath(): string {
    return this.manifest.modelPath;
  }

  get averageInferenceMs(): number | null {
    return this.avgLatencyMs !== null ? Math.round(this.avgLatencyMs * 10) / 10 : null;
  }

  get statusReason(): string {
    return this.reason;
  }

  isReady(): boolean {
    return this.state === 'active' && this.session !== null && this.ort !== null;
  }

  async init(): Promise<boolean> {
    if (this.state === 'active' && this.session) return true;
    if (
      this.state === 'not-installed' ||
      this.state === 'fallback-error' ||
      this.state === 'fallback-slow'
    ) {
      return false;
    }
    if (this.initPromise) return this.initPromise;

    this.initPromise = this.performInit();
    return this.initPromise;
  }

  /** Record why the AI backend is unavailable and log it once with the model path searched. */
  private fail(state: AIModelState, reason: string, err?: unknown): false {
    this.state = state;
    this.provider = 'none';
    this.reason = err ? `${reason} (${errMsg(err)})` : reason;
    console.warn(`${LOG_PREFIX} Fallback ke OpenCV. state=${state} path=${this.manifest.modelPath} alasan=${this.reason}`);
    return false;
  }

  private async performInit(): Promise<boolean> {
    this.state = 'checking';

    const [webgpuOk, manifest] = await Promise.all([
      checkWebGPUSupport(),
      fetchLocalModelManifest(),
    ]);

    this.webgpuSupported = webgpuOk;
    this.manifest = manifest;
    this.inputW = manifest.inputWidth  ?? 256;
    this.inputH = manifest.inputHeight ?? 256;
    console.info(
      `${LOG_PREFIX} manifest=/models/manifest.json enabled=${manifest.enabled} path=${manifest.modelPath} ` +
      `input=${this.inputW}x${this.inputH} task=${manifest.task} norm=${manifest.normalization} webgpu=${webgpuOk}`,
    );

    // Requirement 4: Do NOT force-download or issue 404 fetches when local model
    // is not yet installed/enabled in /public/models/
    if (!manifest.enabled) {
      return this.fail(
        'not-installed',
        'manifest.json: "enabled" masih false (atau manifest tidak terbaca). Letakkan .onnx di /public/models/ lalu set enabled=true — menggunakan OpenCV.js.',
      );
    }

    // Only allow local `/models/...` paths (never external auto-downloads)
    if (!manifest.modelPath.startsWith('/')) {
      return this.fail('not-installed', 'modelPath harus diawali "/" (lokal di /public/models/) — menggunakan OpenCV.js.');
    }

    // Fetch local ONNX binary quietly
    this.state = 'loading';
    let modelBuffer: ArrayBuffer;
    try {
      const response = await fetch(manifest.modelPath, {
        method: 'GET',
        credentials: 'same-origin',
      });
      const ct = response.headers.get('content-type') ?? '';
      if (!response.ok || ct.includes('text/html')) {
        return this.fail(
          'not-installed',
          `File ${manifest.modelPath} tidak ditemukan (HTTP ${response.status}, ${ct || 'tanpa content-type'}) — menggunakan OpenCV.js.`,
        );
      }
      modelBuffer = await response.arrayBuffer();
      if (modelBuffer.byteLength < 64) {
        return this.fail('not-installed', `File model ${manifest.modelPath} kosong/tidak valid (${modelBuffer.byteLength} byte) — menggunakan OpenCV.js.`);
      }
    } catch (err) {
      return this.fail('not-installed', `Gagal mengambil ${manifest.modelPath} — menggunakan OpenCV.js.`, err);
    }

    // Dynamically load onnxruntime-web only after confirming a real local model exists
    try {
      const ort = (await import('onnxruntime-web/all')) as unknown as OrtModule;
      ort.env.logLevel = 'error';
      ort.env.wasm.wasmPaths = ORT_WASM_BASE;
      const isIsolated = typeof self !== 'undefined' && Boolean((self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated);
      const hwThreads = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 2) : 1;
      ort.env.wasm.numThreads = isIsolated ? Math.min(4, hwThreads) : 1;

      let session: OrtSession | null = null;
      let activeProvider: 'webgpu' | 'wasm' = 'wasm';

      // 1. Primary: WebGPU execution provider if supported
      if (webgpuOk) {
        try {
          session = await ort.InferenceSession.create(modelBuffer.slice(0), {
            executionProviders: ['webgpu'],
            graphOptimizationLevel: 'all',
          });
          activeProvider = 'webgpu';
        } catch (err) {
          console.warn(`${LOG_PREFIX} WebGPU gagal, mencoba WASM:`, errMsg(err));
          session = null;
        }
      }

      // 2. Fallback: SIMD WASM execution provider
      if (!session) {
        session = await ort.InferenceSession.create(modelBuffer, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all',
        });
        activeProvider = 'wasm';
      }

      this.ort = ort;
      this.session = session;
      this.provider = activeProvider;

      if (session.inputNames.length > 0) {
        this.inputName = session.inputNames[0];
      }

      // Inspect session input metadata if available to auto-adapt NCHW vs NHWC & dimensions
      const metaList = (session as unknown as { inputMetadata?: Array<{ shape?: Array<number | string>; dimensions?: Array<number | string> }> }).inputMetadata;
      const dims = metaList?.[0]?.shape ?? metaList?.[0]?.dimensions;
      if (Array.isArray(dims) && dims.length === 4) {
        if (dims[1] === 3) {
          this.inputLayout = 'NCHW';
          if (typeof dims[2] === 'number' && dims[2] > 0) this.inputH = dims[2];
          if (typeof dims[3] === 'number' && dims[3] > 0) this.inputW = dims[3];
        } else if (dims[3] === 3) {
          this.inputLayout = 'NHWC';
          if (typeof dims[1] === 'number' && dims[1] > 0) this.inputH = dims[1];
          if (typeof dims[2] === 'number' && dims[2] > 0) this.inputW = dims[2];
        }
      }

      console.info(
        `${LOG_PREFIX} Session: inputNames=[${session.inputNames.join(', ')}] ` +
        `inputMeta=${JSON.stringify(metaList?.map(m => m.shape ?? m.dimensions) ?? null)} outputNames=[${session.outputNames.join(', ')}]`,
      );
      console.info(
        `${LOG_PREFIX} Model dimuat: provider=${activeProvider} input=${this.inputName} layout=${this.inputLayout} ` +
        `${this.inputW}x${this.inputH} outputs=[${session.outputNames.join(', ')}] bytes=${modelBuffer.byteLength}`,
      );
      this.state = 'active';
      this.reason = activeProvider === 'webgpu'
        ? 'AI Hybrid aktif dengan akselerasi WebGPU.'
        : 'AI Hybrid aktif dengan backend WASM.';
      return true;
    } catch (err) {
      this.session = null;
      return this.fail(
        'fallback-error',
        `Gagal inisialisasi onnxruntime-web (cek file WASM di ${ORT_WASM_BASE} dan format model) — fallback ke OpenCV.js.`,
        err,
      );
    }
  }

  async detect(
    imageData: ImageData,
    originalWidth: number,
    originalHeight: number,
  ): Promise<RealtimeDetectionResult> {
    if (!this.isReady() || !this.ort || !this.session) {
      return { found: false, confidence: 0, corners: null, status: 'not-found' };
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const prep = preprocessImageToTensor(imageData, {
      inputWidth:    this.inputW,
      inputHeight:   this.inputH,
      normalization: this.manifest.normalization ?? 'zero-to-one',
      layout:        this.inputLayout,
      letterbox:     true,
    });

    const inputTensor = new this.ort.Tensor('float32', prep.data, prep.dims);
    let outputs: Record<string, import('onnxruntime-web').Tensor> | null = null;

    try {
      outputs = await this.session.run({ [this.inputName]: inputTensor });

      const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
      this.avgLatencyMs = this.avgLatencyMs === null
        ? elapsed
        : this.avgLatencyMs * 0.7 + elapsed * 0.3;

      const maxMs = this.manifest.maxInferenceMs ?? 240;
      if (elapsed > maxMs) {
        this.consecutiveSlowFrames++;
        if (this.consecutiveSlowFrames >= 3) {
          // Device too slow for real-time AI → switch cleanly to OpenCV fallback
          this.state = 'fallback-slow';
          this.reason = `Inferensi AI terlalu lambat (${Math.round(this.avgLatencyMs)}ms) — otomatis beralih ke OpenCV.js.`;
          console.warn(`${LOG_PREFIX} ${this.reason} path=${this.manifest.modelPath}`);
          this.releaseSessionOnly();
        }
      } else {
        this.consecutiveSlowFrames = 0;
      }

      const outName = this.session?.outputNames[0] ?? Object.keys(outputs)[0];
      const outTensor = outName ? outputs[outName] : undefined;
      if (!outTensor) {
        return { found: false, confidence: 0, corners: null, status: 'not-found' };
      }

      const rawOut = outTensor.data as ArrayLike<number>;
      const post = postprocessModelOutputToCorners(
        rawOut,
        outTensor.dims,
        prep.transform,
        originalWidth,
        originalHeight,
        { task: this.manifest.task ?? 'auto' },
      );

      if (!post.corners || post.confidence < MIN_CONFIDENCE_SHOW) {
        return { found: false, confidence: 0, corners: null, status: 'not-found' };
      }

      const status: DetectionStatus =
        post.confidence >= MIN_CONFIDENCE_FOUND ? 'detecting' : 'low-confidence';

      return {
        found:      post.confidence >= MIN_CONFIDENCE_FOUND,
        confidence: post.confidence,
        corners:    post.corners,
        status,
        backend:    this.activeId,
      };
    } finally {
      try {
        (inputTensor as unknown as { dispose?: () => void }).dispose?.();
      } catch { /* ignore */ }
      if (outputs) {
        for (const key of Object.keys(outputs)) {
          try {
            (outputs[key] as unknown as { dispose?: () => void }).dispose?.();
          } catch { /* ignore */ }
        }
      }
    }
  }

  /** Reset cached failure/not-installed state so a user retry from `/settings` re-checks `/models/`. */
  resetForRecheck(): void {
    this.releaseSessionOnly();
    this.state = 'idle';
    this.provider = 'none';
    this.initPromise = null;
    this.avgLatencyMs = null;
    this.consecutiveSlowFrames = 0;
  }

  private releaseSessionOnly(): void {
    if (this.session) {
      try {
        void (this.session as unknown as { release?: () => Promise<void> }).release?.();
      } catch { /* ignore */ }
      this.session = null;
    }
  }

  dispose(): void {
    this.releaseSessionOnly();
    this.state = 'idle';
    this.initPromise = null;
  }
}

// ─── Fallback Backend: OpenCV.js (+ Pure-JS Warmup Fallback) ──────────────────

export class OpenCVDetectorBackend implements DocumentDetectorBackend {
  readonly kind = 'opencv' as const;
  private fallbackFn: (
    imageData: ImageData,
    origW: number,
    origH: number,
  ) => RealtimeDetectionResult;

  constructor(
    fallbackFn: (imageData: ImageData, origW: number, origH: number) => RealtimeDetectionResult,
  ) {
    this.fallbackFn = fallbackFn;
  }

  get activeId(): ActiveDetectorBackend {
    return isOpenCVReady() ? 'opencv' : 'js-fallback';
  }

  isReady(): boolean {
    return isOpenCVReady();
  }

  async init(): Promise<boolean> {
    return ensureOpenCV();
  }

  detect(
    imageData: ImageData,
    originalWidth: number,
    originalHeight: number,
  ): RealtimeDetectionResult {
    if (isOpenCVReady()) {
      try {
        const res = detectWithOpenCV(imageData, originalWidth, originalHeight);
        return { ...res, backend: 'opencv' };
      } catch {
        // Fall back seamlessly to pure-JS detector on unexpected WASM error
      }
    }
    const res = this.fallbackFn(imageData, originalWidth, originalHeight);
    return { ...res, backend: 'js-fallback' };
  }

  dispose(): void {
    // OpenCV WASM runtime lives for the worker lifetime; per-frame Mats are deleted in detectWithOpenCV
  }
}
