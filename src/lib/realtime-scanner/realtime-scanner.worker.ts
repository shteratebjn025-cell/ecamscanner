/**
 * realtime-scanner.worker.ts — v6.0 (Hybrid AI + OpenCV.js)
 *
 * Web Worker implementing the uniform Hybrid Document Detection architecture:
 * - Primary backend (`OnnxDetectorBackend`): `onnxruntime-web` with WebGPU
 *   execution provider (automatic fallback to SIMD WASM) loading local INT8/FP
 *   segmentation or corner-keypoint models from `/public/models/`.
 * - Fallback backend (`OpenCVDetectorBackend`): multi-channel CLAHE + HSV-S +
 *   CIELAB-b* Adaptive Canny + `MORPH_CLOSE` OpenCV.js pipeline (with pure-JS
 *   warmup fallback during the first second).
 * - Temporal smoothing (`CornerSmoother`): 3–5 frame EMA applied uniformly to
 *   corners from whichever backend is active.
 *
 * Never auto-downloads external models when `/public/models/` has no enabled
 * local model, ensuring zero 404 or console errors.
 */

/// <reference lib="webworker" />

import type {
  ScanWorkerIncoming,
  ScanWorkerOutgoing,
  RealtimeDetectionResult,
  DetectionStatus,
} from './realtime-scanner.types';
import type { CropRegion, Point } from '@/types';
import type {
  DetectionMode,
  HybridDetectorStatus,
  ActiveDetectorBackend,
} from './detection-settings';
import {
  OnnxDetectorBackend,
  OpenCVDetectorBackend,
  type DocumentDetectorBackend,
} from './onnx-detector';
import { CornerSmoother } from './stability-detector';
import { setOpenCVDebug } from './opencv-detector';

// ─── Hybrid Detector Coordinator ──────────────────────────────────────────────

class HybridDocumentDetector {
  private mode: DetectionMode = 'hybrid';
  private readonly onnxBackend: OnnxDetectorBackend;
  private readonly opencvBackend: OpenCVDetectorBackend;
  private lastActiveBackend: ActiveDetectorBackend = 'js-fallback';
  private frameCounter = 0;
  private onStatusUpdate: (status: HybridDetectorStatus) => void;

  constructor(
    pureJsFallback: (imageData: ImageData, origW: number, origH: number) => RealtimeDetectionResult,
    onStatusUpdate: (status: HybridDetectorStatus) => void,
  ) {
    this.onnxBackend = new OnnxDetectorBackend();
    this.opencvBackend = new OpenCVDetectorBackend(pureJsFallback);
    this.onStatusUpdate = onStatusUpdate;
  }

  /** Warm up OpenCV fallback and (when in hybrid mode) check local ONNX model. */
  warmup(): void {
    this.opencvBackend.init().then(() => {
      this.emitStatus();
    }).catch(() => {
      this.emitStatus();
    });

    if (this.mode === 'hybrid') {
      this.onnxBackend.init().then(() => {
        this.emitStatus();
      }).catch(() => {
        this.emitStatus();
      });
    }
  }

  setMode(nextMode: DetectionMode): void {
    const changed = this.mode !== nextMode;
    this.mode = nextMode;

    if (nextMode === 'hybrid') {
      if (changed) {
        this.onnxBackend.resetForRecheck();
      }
      this.onnxBackend.init().then(() => {
        this.emitStatus();
      }).catch(() => {
        this.emitStatus();
      });
    }

    this.emitStatus();
  }

  async detect(
    imageData: ImageData,
    origW: number,
    origH: number,
  ): Promise<RealtimeDetectionResult> {
    this.frameCounter++;

    // Select uniform DocumentDetectorBackend according to mode & readiness
    const primary: DocumentDetectorBackend | null =
      this.mode === 'hybrid' && this.onnxBackend.isReady()
        ? this.onnxBackend
        : null;

    if (primary) {
      try {
        const aiResult = await primary.detect(imageData, origW, origH);

        // If slow-device circuit breaker tripped during this frame, notify main thread
        if (!this.onnxBackend.isReady()) {
          this.emitStatus();
        } else if (this.frameCounter % 15 === 0 || this.lastActiveBackend !== primary.activeId) {
          this.lastActiveBackend = primary.activeId;
          this.emitStatus();
        }

        // If AI found a valid document, return it; if AI returned not-found with 0
        // confidence while warming or uncertain, allow OpenCV to verify if needed
        if (aiResult.corners) {
          return aiResult;
        }
      } catch {
        // Any runtime inference fault seamlessly falls through to OpenCV
        this.emitStatus();
      }
    }

    // Fallback (or explicit 'opencv' mode): OpenCV.js pipeline
    const fallbackResult = await this.opencvBackend.detect(imageData, origW, origH);
    const activeId = fallbackResult.backend ?? this.opencvBackend.activeId;
    if (this.lastActiveBackend !== activeId) {
      this.lastActiveBackend = activeId;
      this.emitStatus();
    }
    return fallbackResult;
  }

  buildStatus(): HybridDetectorStatus {
    const usingOnnx = this.mode === 'hybrid' && this.onnxBackend.isReady();
    const activeBackend: ActiveDetectorBackend = usingOnnx
      ? this.onnxBackend.activeId
      : this.opencvBackend.activeId;

    return {
      mode:              this.mode,
      activeBackend,
      modelState:        this.mode === 'opencv' ? 'disabled' : this.onnxBackend.modelState,
      executionProvider: usingOnnx ? this.onnxBackend.executionProvider : 'none',
      webgpuSupported:   this.onnxBackend.isWebGPUSupported,
      modelPath:         this.onnxBackend.modelPath,
      avgInferenceMs:    this.onnxBackend.averageInferenceMs,
      reason:            this.mode === 'opencv'
        ? 'Mode Klasik (OpenCV.js) dipilih pengguna.'
        : this.onnxBackend.statusReason,
      updatedAt:         Date.now(),
    };
  }

  emitStatus(): void {
    this.onStatusUpdate(this.buildStatus());
  }

  dispose(): void {
    this.onnxBackend.dispose();
    this.opencvBackend.dispose();
  }
}

// ─── Worker State & Temporal EMA Smoother ─────────────────────────────────────

const cornerSmoother = new CornerSmoother({
  windowFrames:     4,
  maxMissedFrames:  3,
  maxJumpRatio:     0.12,
  maxAreaJumpRatio: 0.40,
});

let lastHeldConfidence = 0;
let lastHeldStatus: DetectionStatus = 'not-found';
let lastHeldBackend: ActiveDetectorBackend = 'opencv';

const hybridDetector = new HybridDocumentDetector(
  runFallbackDetection,
  (status) => {
    const msg: ScanWorkerOutgoing = { type: 'STATUS', jobId: '', status };
    self.postMessage(msg);
  },
);

// Signal ready immediately without blocking on OpenCV or ONNX warmup
const readyMsg: ScanWorkerOutgoing = { type: 'READY', jobId: '' };
self.postMessage(readyMsg);

// Warm up backends asynchronously
hybridDetector.warmup();

// ─── Message Handler ──────────────────────────────────────────────────────────

self.addEventListener('message', async (event: MessageEvent<ScanWorkerIncoming>) => {
  const msg = event.data;

  if (msg.type === 'DISPOSE') {
    cornerSmoother.reset();
    hybridDetector.dispose();
    self.close();
    return;
  }

  if (msg.type === 'SET_MODE') {
    if (msg.mode === 'hybrid' || msg.mode === 'opencv') {
      cornerSmoother.reset();
      lastHeldConfidence = 0;
      lastHeldStatus = 'not-found';
      hybridDetector.setMode(msg.mode);
    }
    return;
  }

  if (msg.type === 'SET_DEBUG') {
    setOpenCVDebug(!!msg.debug);
    return;
  }
  if (msg.type === 'RESET') {
    cornerSmoother.reset();
    lastHeldConfidence = 0;
    lastHeldStatus = 'not-found';
    return;
  }

  if (msg.type === 'CANCEL') return;

  if (msg.type === 'DETECT') {
    try {
      if (!msg.imageData || !msg.originalWidth || !msg.originalHeight) {
        throw new Error('Missing imageData or dimensions');
      }

      const origW = msg.originalWidth;
      const origH = msg.originalHeight;

      const rawResult = await hybridDetector.detect(msg.imageData, origW, origH);

      // Apply 3–5 frame EMA temporal smoothing & missed-frame / jump reset
      const smoothed = cornerSmoother.update(rawResult.corners, origW, origH);

      let finalResult: RealtimeDetectionResult;
      if (rawResult.corners && smoothed.corners) {
        lastHeldConfidence = rawResult.confidence;
        lastHeldStatus     = rawResult.status;
        lastHeldBackend    = rawResult.backend ?? 'opencv';
        finalResult = {
          ...rawResult,
          corners:     smoothed.corners,
          isHeldFrame: false,
          backend:     lastHeldBackend,
          debugMask:   rawResult.debugMask,
        };
      } else if (smoothed.isHeld && smoothed.corners) {
        const decayedConf = lastHeldConfidence * 0.85;
        finalResult = {
          found:       lastHeldStatus === 'detecting',
          confidence:  decayedConf,
          corners:     smoothed.corners,
          status:      lastHeldStatus,
          isHeldFrame: true,
          backend:     lastHeldBackend,
          debugMask:   rawResult.debugMask,
        };
      } else {
        lastHeldConfidence = 0;
        lastHeldStatus     = 'not-found';
        finalResult = {
          found:       false,
          confidence:  0,
          corners:     null,
          status:      'not-found',
          isHeldFrame: false,
          backend:     rawResult.backend,
          debugMask:   rawResult.debugMask,
        };
      }

      const out: ScanWorkerOutgoing = { type: 'RESULT', jobId: msg.jobId, result: finalResult };
      self.postMessage(out);
    } catch (err) {
      const out: ScanWorkerOutgoing = {
        type:  'ERROR',
        jobId: msg.jobId,
        error: err instanceof Error ? err.message : String(err),
      };
      self.postMessage(out);
    }
  }
});

// ─── Pure-JS Warmup Fallback Pipeline ─────────────────────────────────────────

const MIN_CONFIDENCE_SHOW  = 0.16;
const MIN_CONFIDENCE_FOUND = 0.24;

function runFallbackDetection(
  imageData: ImageData,
  origW: number,
  origH: number,
): RealtimeDetectionResult {
  const W = imageData.width;
  const H = imageData.height;
  const data = imageData.data;
  const len = W * H;

  const gray = new Float32Array(len);
  const sat  = new Float32Array(len);
  const hist = new Int32Array(256);

  for (let i = 0; i < len; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = lum;
    hist[Math.min(255, Math.max(0, Math.round(lum)))]++;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    sat[i] = mx > 0 ? ((mx - mn) / mx) * 255 : 0;
  }

  let cum = 0;
  let median = 128;
  const half = len >> 1;
  for (let v = 0; v < 256; v++) {
    cum += hist[v];
    if (cum >= half) { median = v; break; }
  }
  const normMedian = Math.max(0.15, Math.min(0.85, median / 255));
  const hiThresh = Math.max(0.09, Math.min(0.24, normMedian * 0.28));
  const loThresh = hiThresh * 0.38;

  const blurredGray = gaussianBlur5(gray, W, H);
  const blurredSat  = gaussianBlur5(sat, W, H);

  const gradGray = sobelGradient(blurredGray, W, H);
  const gradSat  = sobelGradient(blurredSat, W, H);

  const fusedMag = new Float32Array(len);
  const fusedDir = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    if (gradSat.mag[i] * 0.85 > gradGray.mag[i]) {
      fusedMag[i] = gradSat.mag[i] * 0.85;
      fusedDir[i] = gradSat.dir[i];
    } else {
      fusedMag[i] = gradGray.mag[i];
      fusedDir[i] = gradGray.dir[i];
    }
  }

  const suppressed = nonMaxSuppression(fusedMag, fusedDir, W, H);
  const edges      = hysteresis(suppressed, W, H, loThresh, hiThresh);
  const closed     = morphClose5(edges, W, H);
  const best       = findBestQuad(closed, W, H);

  if (!best || best.confidence < MIN_CONFIDENCE_SHOW) {
    return { found: false, confidence: 0, corners: null, status: 'not-found' };
  }

  const sx = origW / W;
  const sy = origH / H;
  const [tl, tr, br, bl] = best.corners;
  const corners: CropRegion = {
    topLeft:     { x: tl.x * sx, y: tl.y * sy },
    topRight:    { x: tr.x * sx, y: tr.y * sy },
    bottomRight: { x: br.x * sx, y: br.y * sy },
    bottomLeft:  { x: bl.x * sx, y: bl.y * sy },
  };

  const status: DetectionStatus =
    best.confidence >= MIN_CONFIDENCE_FOUND ? 'detecting' : 'low-confidence';

  return {
    found:      best.confidence >= MIN_CONFIDENCE_FOUND,
    confidence: best.confidence,
    corners,
    status,
  };
}

function gaussianBlur5(src: Float32Array, W: number, H: number): Float32Array {
  const k = [1, 4, 6, 4, 1];
  const tmp = new Float32Array(W * H);
  const dst = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let sum = 0, weight = 0;
      for (let d = -2; d <= 2; d++) {
        const nx = Math.max(0, Math.min(W - 1, x + d));
        const w = k[d + 2];
        sum += src[y * W + nx] * w;
        weight += w;
      }
      tmp[y * W + x] = sum / weight;
    }
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let sum = 0, weight = 0;
      for (let d = -2; d <= 2; d++) {
        const ny = Math.max(0, Math.min(H - 1, y + d));
        const w = k[d + 2];
        sum += tmp[ny * W + x] * w;
        weight += w;
      }
      dst[y * W + x] = sum / weight;
    }
  }
  return dst;
}

function sobelGradient(gray: Float32Array, W: number, H: number) {
  const mag = new Float32Array(W * H);
  const dir = new Float32Array(W * H);
  let maxMag = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const gx =
        -gray[(y - 1) * W + (x - 1)] - 2 * gray[y * W + (x - 1)] - gray[(y + 1) * W + (x - 1)]
        + gray[(y - 1) * W + (x + 1)] + 2 * gray[y * W + (x + 1)] + gray[(y + 1) * W + (x + 1)];
      const gy =
        -gray[(y - 1) * W + (x - 1)] - 2 * gray[(y - 1) * W + x] - gray[(y - 1) * W + (x + 1)]
        + gray[(y + 1) * W + (x - 1)] + 2 * gray[(y + 1) * W + x] + gray[(y + 1) * W + (x + 1)];
      const m = Math.sqrt(gx * gx + gy * gy);
      mag[y * W + x] = m;
      dir[y * W + x] = Math.atan2(gy, gx);
      if (m > maxMag) maxMag = m;
    }
  }
  if (maxMag > 0) for (let i = 0; i < mag.length; i++) mag[i] /= maxMag;
  return { mag, dir };
}

function nonMaxSuppression(mag: Float32Array, dir: Float32Array, W: number, H: number): Float32Array {
  const out = new Float32Array(W * H);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x, m = mag[i];
      const angle = (dir[i] * 180) / Math.PI;
      let n1: number, n2: number;
      if ((angle >= -22.5 && angle < 22.5) || angle >= 157.5 || angle < -157.5) {
        n1 = mag[i - 1]; n2 = mag[i + 1];
      } else if ((angle >= 22.5 && angle < 67.5) || (angle < -112.5 && angle >= -157.5)) {
        n1 = mag[(y - 1) * W + (x + 1)]; n2 = mag[(y + 1) * W + (x - 1)];
      } else if ((angle >= 67.5 && angle < 112.5) || (angle < -67.5 && angle >= -112.5)) {
        n1 = mag[(y - 1) * W + x]; n2 = mag[(y + 1) * W + x];
      } else {
        n1 = mag[(y - 1) * W + (x - 1)]; n2 = mag[(y + 1) * W + (x + 1)];
      }
      out[i] = m >= n1 && m >= n2 ? m : 0;
    }
  }
  return out;
}

function hysteresis(mag: Float32Array, W: number, H: number, lo: number, hi: number): Uint8Array {
  const edges = new Uint8Array(W * H);
  const mark  = new Uint8Array(W * H);
  const STRONG = 2, WEAK = 1;
  for (let i = 0; i < mag.length; i++) {
    if (mag[i] >= hi) mark[i] = STRONG;
    else if (mag[i] >= lo) mark[i] = WEAK;
  }
  const queue: number[] = [];
  for (let i = 0; i < mark.length; i++) {
    if (mark[i] === STRONG) { edges[i] = 1; queue.push(i); }
  }
  const dxs = [-1, 0, 1, -1, 1, -1, 0, 1], dys = [-1, -1, -1, 0, 0, 1, 1, 1];
  let qi = 0;
  while (qi < queue.length) {
    const idx = queue[qi++], y = Math.floor(idx / W), x = idx % W;
    for (let d = 0; d < 8; d++) {
      const nx = x + dxs[d], ny = y + dys[d];
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const ni = ny * W + nx;
      if (mark[ni] === WEAK && !edges[ni]) { edges[ni] = 1; queue.push(ni); }
    }
  }
  return edges;
}

function morphClose5(edges: Uint8Array, W: number, H: number): Uint8Array {
  const r = 2;
  const dilH = new Uint8Array(W * H);
  const dil  = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = 0;
      for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx;
        if (nx >= 0 && nx < W && edges[y * W + nx]) { v = 1; break; }
      }
      dilH[y * W + x] = v;
    }
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = 0;
      for (let dy = -r; dy <= r; dy++) {
        const ny = y + dy;
        if (ny >= 0 && ny < H && dilH[ny * W + x]) { v = 1; break; }
      }
      dil[y * W + x] = v;
    }
  }

  const eroH = new Uint8Array(W * H);
  const out  = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = 1;
      for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= W || !dil[y * W + nx]) { v = 0; break; }
      }
      eroH[y * W + x] = v;
    }
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = 1;
      for (let dy = -r; dy <= r; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= H || !eroH[ny * W + x]) { v = 0; break; }
      }
      out[y * W + x] = v;
    }
  }
  return out;
}

function isConvex(pts: Point[]): boolean {
  const n = pts.length;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n], c = pts[(i + 2) % n];
    const cr = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (cr !== 0) {
      const s = cr > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (sign !== s) return false;
    }
  }
  return true;
}

function maxCosine(pts: Point[]): number {
  let maxC = 0;
  for (let i = 0; i < 4; i++) {
    const prev = pts[(i + 3) % 4], curr = pts[i], next = pts[(i + 1) % 4];
    const v1x = prev.x - curr.x, v1y = prev.y - curr.y;
    const v2x = next.x - curr.x, v2y = next.y - curr.y;
    const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-3 || l2 < 1e-3) return 1;
    const c = Math.abs((v1x * v2x + v1y * v2y) / (l1 * l2));
    if (c > maxC) maxC = c;
  }
  return maxC;
}

function quadArea(pts: Point[]): number {
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    area += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
  }
  return Math.abs(area) / 2;
}

function edgeSupport(edges: Uint8Array, W: number, H: number, pts: Point[]): number {
  const n = pts.length;
  let total = 0, hits = 0;
  for (let i = 0; i < n; i++) {
    const p0 = pts[i], p1 = pts[(i + 1) % n];
    const steps = Math.max(1, Math.round(Math.hypot(p1.x - p0.x, p1.y - p0.y)));
    for (let t = 0; t <= steps; t++) {
      const x = Math.round(p0.x + ((p1.x - p0.x) * t) / steps);
      const y = Math.round(p0.y + ((p1.y - p0.y) * t) / steps);
      if (x < 0 || x >= W || y < 0 || y >= H) continue;
      total++;
      let found = false;
      for (let dy2 = -2; dy2 <= 2 && !found; dy2++) {
        for (let dx2 = -2; dx2 <= 2 && !found; dx2++) {
          const nx = x + dx2, ny = y + dy2;
          if (nx >= 0 && nx < W && ny >= 0 && ny < H && edges[ny * W + nx]) found = true;
        }
      }
      if (found) hits++;
    }
  }
  return total > 0 ? hits / total : 0;
}

function computeConfidence(areaRatio: number, support: number, ar: number, maxCos: number): number {
  const areaScore  = Math.min(1, areaRatio / 0.45) * 0.35;
  const edgeScore  = support * 0.40;
  const angleScore = Math.max(0, 1 - maxCos / 0.65) * 0.13;
  const arTargets  = [0.707, 1.414, 0.773, 1.294, 0.63, 1.586, 1.0, 2.0];
  const arScore    = Math.max(...arTargets.map(t => Math.max(0, 1 - Math.abs(ar - t) / 1.2))) * 0.12;
  return Math.min(1, areaScore + edgeScore + angleScore + arScore);
}

function clusterCorner(pts: Array<{ x: number; y: number; score: number }>, maxN: number): Point {
  if (pts.length === 0) return { x: 0, y: 0 };
  const top = pts.slice(0, maxN), seed = top[0];
  const cluster = top.filter(p => Math.hypot(p.x - seed.x, p.y - seed.y) <= 20);
  const cx = cluster.reduce((s, p) => s + p.x, 0) / cluster.length;
  const cy = cluster.reduce((s, p) => s + p.y, 0) / cluster.length;
  return { x: Math.round(cx), y: Math.round(cy) };
}

function findBestQuad(
  edges: Uint8Array,
  W: number,
  H: number,
): { corners: [Point, Point, Point, Point]; confidence: number } | null {
  const cx = W / 2, cy = H / 2, margin = Math.min(W, H) * 0.03;
  const dirX = [-1, 1, 1, -1], dirY = [-1, -1, 1, 1];
  const qpts: Array<{ x: number; y: number; score: number }>[] = [[], [], [], []];

  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      if (!edges[y * W + x]) continue;
      if (x < margin || y < margin || x > W - margin || y > H - margin) continue;
      const qi = (x >= cx ? 1 : 0) + (y >= cy ? 2 : 0);
      qpts[qi].push({ x, y, score: dirX[qi] * (x - cx) + dirY[qi] * (y - cy) });
    }
  }
  if (qpts.reduce((s, q) => s + q.length, 0) < W * H * 0.0015) return null;
  for (const pts of qpts) pts.sort((a, b) => b.score - a.score);
  if (qpts.some(q => q.length === 0)) return null;

  const cands: Point[][] = qpts.map(pts => {
    const r: Point[] = [clusterCorner(pts, 30)];
    for (let off = 10; off <= 30 && off < pts.length; off += 10) {
      r.push(clusterCorner(pts.slice(off), 20));
    }
    return r.slice(0, 4);
  });

  let bestConf = -1;
  let bestCorners: [Point, Point, Point, Point] | null = null;

  for (const tl of cands[0]) {
    for (const tr of cands[1]) {
      for (const br of cands[2]) {
        for (const bl of cands[3]) {
          const pts = [tl, tr, br, bl];
          const topW    = Math.hypot(tr.x - tl.x, tr.y - tl.y);
          const bottomW = Math.hypot(br.x - bl.x, br.y - bl.y);
          const leftH   = Math.hypot(bl.x - tl.x, bl.y - tl.y);
          const rightH  = Math.hypot(br.x - tr.x, br.y - tr.y);
          if (topW < 20 || bottomW < 20 || leftH < 20 || rightH < 20) continue;

          const ar = (topW + bottomW) / (leftH + rightH);
          if (ar < 0.25 || ar > 4.0) continue;

          const areaRatio = quadArea(pts) / (W * H);
          if (areaRatio < 0.06 || areaRatio > 0.85) continue;
          if (!isConvex(pts)) continue;

          const maxCos = maxCosine(pts);
          if (maxCos > 0.64) continue;

          if (pts.some(p => p.x < 0 || p.y < 0 || p.x >= W || p.y >= H)) continue;
          const support = edgeSupport(edges, W, H, pts);
          const conf    = computeConfidence(areaRatio, support, ar, maxCos);
          if (conf > bestConf) {
            bestConf = conf;
            bestCorners = [tl, tr, br, bl];
          }
        }
      }
    }
  }

  if (!bestCorners || bestConf < 0.12) return null;
  return { corners: bestCorners, confidence: bestConf };
}
