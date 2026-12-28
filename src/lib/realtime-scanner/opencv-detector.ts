/**
 * opencv-detector.ts — v2.0
 *
 * CamScanner-grade OpenCV.js document detection pipeline for Web Workers.
 *
 * Key upgrades:
 * 1. Module-worker-safe async OpenCV loader (fetch + indirect eval fallback when
 *    importScripts is disallowed in `{ type: 'module' }` workers) + safe handling
 *    of Emscripten's self-referential `cv.then` promise.
 * 2. Multi-channel preprocessing:
 *    - Luminance branch: Grayscale + CLAHE (2.0, 8×8) + GaussianBlur 5×5
 *    - Color-opponent branch: HSV Saturation (S) + CIELAB (b*) + GaussianBlur 5×5
 *      so white paper on wood, cream, beige, or bright colored desks still yields
 *      strong boundary edges.
 * 3. Adaptive Canny thresholds computed dynamically from each channel's intensity
 *    median blended with Otsu's bimodal threshold — accurate in both dim rooms
 *    and harsh bright lighting.
 * 4. Morphological closing (`MORPH_CLOSE` 5×5 & 7×7) to bridge edge gaps caused
 *    by fingers, shadows, creases, or margin text.
 * 5. Strict contour validation: minimum/maximum area, convexity, reasonable aspect
 *    ratio, opposite-side perspective ratio, interior angles ~90° (cosine check),
 *    and per-side edge support.
 * 6. Leak-free WASM memory management: every `cv.Mat`, `cv.MatVector`, and
 *    `cv.CLAHE` instance is guaranteed to be `.delete()`d inside `try/finally`.
 */

/// <reference lib="webworker" />

import type { CropRegion, Point } from '@/types';
import type { RealtimeDetectionResult, DetectionStatus } from './realtime-scanner.types';

// ─── OpenCV.js WASM global ────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare let cv: any;

// ─── Load state ───────────────────────────────────────────────────────────────

type LoadState = 'idle' | 'loading' | 'ready' | 'failed';
let loadState: LoadState = 'idle';
let loadPromise: Promise<boolean> | null = null;

function finalizeCvObject(candidate: unknown): boolean {
  if (typeof candidate !== 'object' || candidate === null) return false;
  const obj = candidate as Record<string, unknown>;
  if (!('Mat' in obj)) return false;

  // Prevent infinite thenable loops in Emscripten builds where resolved `cv`
  // retains a `.then` method on itself.
  try {
    if (typeof obj['then'] === 'function') {
      delete obj['then'];
    }
  } catch {
    // Ignore read-only property errors
  }

  (self as unknown as Record<string, unknown>)['cv'] = obj;
  loadState = 'ready';
  return true;
}

/**
 * Load `/opencv.js` into the Web Worker.
 * Uses async `fetch()` + indirect eval first so `{ type: 'module' }` workers
 * do not throw on `importScripts()` and incoming DETECT messages are not blocked
 * while downloading the script. Falls back to `importScripts` for classic workers.
 */
export async function ensureOpenCV(): Promise<boolean> {
  if (loadState === 'ready') return true;
  if (loadState === 'failed') return false;
  if (loadPromise) return loadPromise;

  loadState = 'loading';
  loadPromise = (async (): Promise<boolean> => {
    const globalSelf = self as unknown as Record<string, unknown>;

    if (!globalSelf['cv']) {
      let scriptLoaded = false;

      // Strategy 1: async fetch + indirect evaluation (works in module workers)
      if (typeof fetch === 'function') {
        try {
          const response = await fetch('/opencv.js');
          if (response.ok) {
            const scriptText = await response.text();
            // Indirect eval executes in global worker scope (`this === self`)
            (0, eval)(scriptText);
            scriptLoaded = true;
          }
        } catch {
          // Fall through to importScripts fallback
        }
      }

      // Strategy 2: classic worker importScripts fallback
      if (!scriptLoaded) {
        try {
          const workerSelf = self as unknown as { importScripts?: (...urls: string[]) => void };
          if (typeof workerSelf.importScripts === 'function') {
            workerSelf.importScripts('/opencv.js');
            scriptLoaded = true;
          }
        } catch (err) {
          console.warn('[OpenCVDetector] Failed to load /opencv.js in worker:', err);
        }
      }

      if (!scriptLoaded) {
        loadState = 'failed';
        return false;
      }
    }

    const maybeCv = globalSelf['cv'];
    if (!maybeCv) {
      loadState = 'failed';
      return false;
    }

    if (finalizeCvObject(maybeCv)) {
      return true;
    }

    return new Promise<boolean>((resolve) => {
      const rawCv = maybeCv as Record<string, unknown>;
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (!ok) loadState = 'failed';
        resolve(ok);
      };

      const timeout = setTimeout(() => {
        if (loadState !== 'ready') finish(false);
      }, 15_000);

      if (typeof rawCv['then'] === 'function') {
        try {
          (rawCv['then'] as (onFulfilled: (val: unknown) => void, onRejected: () => void) => void)(
            (readyVal: unknown) => {
              clearTimeout(timeout);
              const target = readyVal ?? globalSelf['cv'] ?? rawCv;
              finish(finalizeCvObject(target));
            },
            () => {
              clearTimeout(timeout);
              finish(false);
            },
          );
          return;
        } catch {
          // Fall back to onRuntimeInitialized
        }
      }

      const prevInit = rawCv['onRuntimeInitialized'];
      rawCv['onRuntimeInitialized'] = () => {
        if (typeof prevInit === 'function') {
          try { prevInit(); } catch { /* ignore */ }
        }
        clearTimeout(timeout);
        const target = globalSelf['cv'] ?? rawCv;
        finish(finalizeCvObject(target));
      };
    });
  })();

  return loadPromise;
}

export function isOpenCVReady(): boolean {
  return loadState === 'ready';
}

// ─── Adaptive Canny (Median + Otsu) ───────────────────────────────────────────

/**
 * Compute adaptive Canny `(low, high)` thresholds from a single-channel `CV_8UC1` Mat.
 *
 * Combines:
 * - Median intensity threshold (`(1 - sigma) * median`, `(1 + sigma) * median`)
 * - Otsu's inter-class variance threshold (catches bimodal paper-vs-desk contrast
 *   even when one class dominates >75% of the frame, shifting the median).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function computeAdaptiveCannyThresholds(grayMat: any, sigma = 0.33): { low: number; high: number } {
  const data: Uint8Array = grayMat.data;
  const total = data.length;
  if (total === 0) return { low: 35, high: 105 };

  const hist = new Int32Array(256);
  let sumAll = 0;
  for (let i = 0; i < total; i++) {
    const v = data[i];
    hist[v]++;
    sumAll += v;
  }

  // 1. Exact median intensity
  const half = total >> 1;
  let cum = 0;
  let median = 128;
  for (let v = 0; v < 256; v++) {
    cum += hist[v];
    if (cum >= half) {
      median = v;
      break;
    }
  }

  // 2. Otsu bimodal threshold + dynamic range spread (10th to 90th percentile)
  let p10 = 0, p90 = 255;
  const t10 = Math.floor(total * 0.10);
  const t90 = Math.floor(total * 0.90);
  let c2 = 0;
  for (let v = 0; v < 256; v++) {
    c2 += hist[v];
    if (c2 >= t10) { p10 = v; break; }
  }
  c2 = 0;
  for (let v = 0; v < 256; v++) {
    c2 += hist[v];
    if (c2 >= t90) { p90 = v; break; }
  }
  const spread = Math.max(1, p90 - p10);

  let wB = 0;
  let sumB = 0;
  let maxVar = -1;
  let otsu = median;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const diff = mB - mF;
    const betweenVar = wB * wF * diff * diff;
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      otsu = t;
    }
  }

  // Blend median reference with Otsu & local contrast spread so:
  // - Dark rooms (low median) get proportionally lower thresholds
  // - Low-contrast bimodal channels (e.g. white paper on light wood in HSV-S / Lab-b)
  //   use spread-scaled thresholds instead of over-thresholding away faint edges.
  const medianHigh = (1 + sigma) * median;
  const otsuHigh   = Math.max(spread * 0.65, otsu * 0.85);
  const rawHigh    = spread < 45
    ? Math.min(medianHigh, Math.max(28, spread * 0.95))
    : 0.55 * medianHigh + 0.45 * otsuHigh;

  const high = Math.round(Math.max(32, Math.min(210, rawHigh)));
  const low  = Math.round(Math.max(12, Math.min(high * 0.45, (1 - sigma) * median * 0.7 + high * 0.2)));

  return { low, high };
}

// ─── Geometry & strict validation helpers ─────────────────────────────────────

function orderCorners(pts: Point[]): [Point, Point, Point, Point] {
  const sums  = pts.map(p => p.x + p.y);
  const diffs = pts.map(p => p.x - p.y);
  const tl = pts[sums.indexOf(Math.min(...sums))];
  const br = pts[sums.indexOf(Math.max(...sums))];
  const tr = pts[diffs.indexOf(Math.max(...diffs))];
  const bl = pts[diffs.indexOf(Math.min(...diffs))];
  return [tl, tr, br, bl];
}

function quadArea(pts: Point[]): number {
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    area += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
  }
  return Math.abs(area) / 2;
}

function isStrictlyConvexQuad(pts: Point[]): boolean {
  if (pts.length !== 4) return false;
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const c = pts[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-3) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

/**
 * Compute maximum |cos(theta)| across the 4 interior angles of an ordered quad.
 * For a perfect 90° rectangle, maxCos === 0.
 * Under realistic camera perspective, all 4 interior angles stay within ~[50°, 130°],
 * i.e. |cos(theta)| <= 0.64.
 */
function maxInteriorAngleCosine(pts: [Point, Point, Point, Point]): number {
  let maxCos = 0;
  for (let i = 0; i < 4; i++) {
    const prev = pts[(i + 3) % 4];
    const curr = pts[i];
    const next = pts[(i + 1) % 4];
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 1e-3 || len2 < 1e-3) return 1;
    const cos = Math.abs((v1x * v2x + v1y * v2y) / (len1 * len2));
    if (cos > maxCos) maxCos = cos;
  }
  return maxCos;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function edgeSupportFromMat(edgeMat: any, pts: Point[]): { overall: number; minSide: number } {
  const W = edgeMat.cols;
  const H = edgeMat.rows;
  const data: Uint8Array = edgeMat.data;
  const n = pts.length;
  const sideSupports: number[] = [];

  for (let i = 0; i < n; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % n];
    const steps = Math.max(1, Math.round(Math.hypot(p1.x - p0.x, p1.y - p0.y)));
    let total = 0;
    let hits = 0;
    for (let t = 0; t <= steps; t++) {
      const x = Math.round(p0.x + ((p1.x - p0.x) * t) / steps);
      const y = Math.round(p0.y + ((p1.y - p0.y) * t) / steps);
      if (x < 0 || x >= W || y < 0 || y >= H) continue;
      total++;
      let found = false;
      for (let dy = -2; dy <= 2 && !found; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= H) continue;
        const rowOffset = ny * W;
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          if (nx >= 0 && nx < W && data[rowOffset + nx] > 0) {
            found = true;
            break;
          }
        }
      }
      if (found) hits++;
    }
    sideSupports.push(total > 0 ? hits / total : 0);
  }

  const overall = sideSupports.reduce((s, v) => s + v, 0) / n;
  const minSide = Math.min(...sideSupports);
  return { overall, minSide };
}

function computeConfidence(
  areaRatio: number,
  support: number,
  ar: number,
  maxCos: number,
): number {
  const areaScore  = Math.min(1, areaRatio / 0.42) * 0.34;
  const edgeScore  = support * 0.40;
  // Angle score: maxCos=0 (all 90°) -> 1.0; maxCos=0.64 (~50°/130°) -> 0.0
  const angleScore = Math.max(0, 1 - maxCos / 0.65) * 0.14;
  // Common document aspect ratios (portrait & landscape: A4, Letter, Legal, ID card, receipt)
  const arTargets  = [0.707, 1.414, 0.773, 1.294, 0.63, 1.586, 1.0, 0.5, 2.0];
  const arScore    = Math.max(...arTargets.map(t => Math.max(0, 1 - Math.abs(ar - t) / 1.1))) * 0.12;
  return Math.min(1, areaScore + edgeScore + angleScore + arScore);
}

// ─── Contour evaluation helper ────────────────────────────────────────────────

interface QuadCandidate {
  corners: [Point, Point, Point, Point];
  confidence: number;
}

const EPSILON_FACTORS = [0.02, 0.03, 0.04, 0.015];
const MAX_COS_ANGLE   = 0.64; // Rejects interior angles < ~50° or > ~130°

function extractBestQuadFromBinaryMap(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  closedMat: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supportMat: any,
  W: number,
  H: number,
): QuadCandidate | null {
  const frameArea = W * H;
  const minContourArea = frameArea * 0.05; // Strict 5% minimum area
  const maxAreaRatio   = 0.88;             // Reject full-frame borders
  const margin         = Math.min(W, H) * 0.015;

  const contours  = new cv.MatVector();
  const hierarchy = new cv.Mat();

  let best: QuadCandidate | null = null;
  let bestConf = -1;

  try {
    // RETR_LIST evaluates both outer and nested closed boundaries so a textured
    // desk edge outside the paper cannot mask the paper contour inside it.
    cv.findContours(closedMat, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

    const count = contours.size();
    for (let i = 0; i < count; i++) {
      const contour = contours.get(i);
      try {
        const cArea = cv.contourArea(contour);
        if (cArea < minContourArea) continue;

        const perimeter = cv.arcLength(contour, true);
        if (perimeter < 40) continue;

        // Try adaptive polygon simplification tolerances to handle rounded or
        // finger-occluded corners cleanly.
        let rawPts: Point[] | null = null;
        for (const epsFactor of EPSILON_FACTORS) {
          const approx = new cv.Mat();
          try {
            cv.approxPolyDP(contour, approx, epsFactor * perimeter, true);
            if (approx.rows === 4 && cv.isContourConvex(approx)) {
              const pts: Point[] = [];
              for (let r = 0; r < 4; r++) {
                pts.push({ x: approx.intAt(r, 0), y: approx.intAt(r, 1) });
              }
              rawPts = pts;
              break;
            }
          } finally {
            approx.delete();
          }
        }

        if (!rawPts) continue;

        // Ensure unique non-collapsed vertices
        let collapsed = false;
        for (let a = 0; a < 4 && !collapsed; a++) {
          for (let b = a + 1; b < 4; b++) {
            if (Math.hypot(rawPts[a].x - rawPts[b].x, rawPts[a].y - rawPts[b].y) < 12) {
              collapsed = true;
              break;
            }
          }
        }
        if (collapsed) continue;

        const corners = orderCorners(rawPts);
        if (!isStrictlyConvexQuad(corners)) continue;

        // Frame-border margin guard (avoid locking onto the camera viewport border)
        if (
          corners.some(
            p => p.x < margin || p.y < margin || p.x > W - margin || p.y > H - margin,
          )
        ) {
          continue;
        }

        // Side lengths & perspective foreshortening sanity
        const topW    = Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y);
        const bottomW = Math.hypot(corners[2].x - corners[3].x, corners[2].y - corners[3].y);
        const leftH   = Math.hypot(corners[3].x - corners[0].x, corners[3].y - corners[0].y);
        const rightH  = Math.hypot(corners[2].x - corners[1].x, corners[2].y - corners[1].y);

        const minSidePx = Math.min(W, H) * 0.12;
        if (topW < minSidePx || bottomW < minSidePx || leftH < minSidePx || rightH < minSidePx) {
          continue;
        }

        // Reject wildly skewed trapezoids (opposite sides differing by > 2.6×)
        const widthRatio  = Math.max(topW, bottomW) / Math.max(1, Math.min(topW, bottomW));
        const heightRatio = Math.max(leftH, rightH) / Math.max(1, Math.min(leftH, rightH));
        if (widthRatio > 2.6 || heightRatio > 2.6) continue;

        // Reasonable document aspect ratio (0.25 .. 4.0)
        const avgW = (topW + bottomW) / 2;
        const avgH = (leftH + rightH) / 2;
        const ar   = avgW / avgH;
        if (ar < 0.25 || ar > 4.0) continue;

        // Interior angle check (~90° within perspective tolerance)
        const maxCos = maxInteriorAngleCosine(corners);
        if (maxCos > MAX_COS_ANGLE) continue;

        // Area ratio validation
        const areaRatio = quadArea(corners) / frameArea;
        if (areaRatio < 0.05 || areaRatio > maxAreaRatio) continue;

        // Edge support check
        const { overall: support, minSide } = edgeSupportFromMat(supportMat, corners);
        if (minSide < 0.25) continue;

        const conf = computeConfidence(areaRatio, support, ar, maxCos);
        if (conf > bestConf) {
          bestConf = conf;
          best = { corners, confidence: conf };
        }
      } finally {
        contour.delete();
      }
    }
  } finally {
    contours.delete();
    hierarchy.delete();
  }

  return best;
}

// ─── Main detection ───────────────────────────────────────────────────────────

const MIN_CONFIDENCE_SHOW  = 0.18;
const MIN_CONFIDENCE_FOUND = 0.26;

/**
 * Detect a document quadrilateral using OpenCV.js with:
 * - Grayscale + CLAHE + CIELAB (b*) + HSV (S) preprocessing
 * - Adaptive Canny (Median + Otsu)
 * - Morphological closing (5×5 and 7×7)
 * - Strict geometric & angular contour validation
 *
 * Every allocated OpenCV object is deterministically freed in `try/finally`.
 */
export function detectWithOpenCV(
  imageData: ImageData,
  origW: number,
  origH: number,
): RealtimeDetectionResult {
  const W = imageData.width;
  const H = imageData.height;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const matsToDelete: any[] = [];
  const track = <T>(obj: T): T => {
    matsToDelete.push(obj);
    return obj;
  };

  let best: QuadCandidate | null = null;

  try {
    const src = track(cv.matFromImageData(imageData));

    // ── 1. Luminance branch: Grayscale + CLAHE (2.0, 8×8) + GaussianBlur ────
    const gray = track(new cv.Mat());
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);

    const claheGray = track(new cv.Mat());
    if (typeof cv.CLAHE === 'function') {
      const clahe = track(new cv.CLAHE(2.0, new cv.Size(8, 8)));
      clahe.apply(gray, claheGray);
    } else {
      gray.copyTo(claheGray);
    }

    const blurredGray = track(new cv.Mat());
    cv.GaussianBlur(claheGray, blurredGray, new cv.Size(5, 5), 0);

    const grayThresh = computeAdaptiveCannyThresholds(blurredGray, 0.33);
    const edgesGray  = track(new cv.Mat());
    cv.Canny(blurredGray, edgesGray, grayThresh.low, grayThresh.high);

    // ── 2. Color-opponent branch: HSV Saturation (S) + CIELAB (b*) ──────────
    // Crucial for white paper on wood, beige, cream, or pastel surfaces where
    // luminance contrast is tiny but saturation / yellow-blue shift is clear.
    const rgb = track(new cv.Mat());
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);

    const hsv         = track(new cv.Mat());
    const hsvChannels = track(new cv.MatVector());
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);
    cv.split(hsv, hsvChannels);
    const satChannel = track(hsvChannels.get(1));

    const blurredSat = track(new cv.Mat());
    cv.GaussianBlur(satChannel, blurredSat, new cv.Size(5, 5), 0);
    const satThresh = computeAdaptiveCannyThresholds(blurredSat, 0.33);
    const edgesSat  = track(new cv.Mat());
    cv.Canny(blurredSat, edgesSat, satThresh.low, satThresh.high);

    const lab         = track(new cv.Mat());
    const labChannels = track(new cv.MatVector());
    cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
    cv.split(lab, labChannels);
    const bChannel = track(labChannels.get(2));

    const blurredLabB = track(new cv.Mat());
    cv.GaussianBlur(bChannel, blurredLabB, new cv.Size(5, 5), 0);
    const labBThresh = computeAdaptiveCannyThresholds(blurredLabB, 0.33);
    const edgesLabB  = track(new cv.Mat());
    cv.Canny(blurredLabB, edgesLabB, labBThresh.low, labBThresh.high);

    // ── 3. Morphological Closing (5×5 on luminance, 7×7 on multi-channel) ───
    const kernel5 = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)));
    const kernel7 = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7, 7)));

    // Pass A: Pure CLAHE-luminance closed map (cleanest when luminance contrast exists)
    const closedGray = track(new cv.Mat());
    cv.morphologyEx(edgesGray, closedGray, cv.MORPH_CLOSE, kernel7);

    // Pass B: Combined luminance + HSV-S + CIELAB-b* closed map (catches white-on-wood/light desk)
    const edgesColor    = track(new cv.Mat());
    const edgesCombined = track(new cv.Mat());
    cv.bitwise_or(edgesSat, edgesLabB, edgesColor);
    cv.bitwise_or(edgesGray, edgesColor, edgesCombined);

    const closedColor    = track(new cv.Mat());
    const closedCombined = track(new cv.Mat());
    cv.morphologyEx(edgesColor, closedColor, cv.MORPH_CLOSE, kernel5);
    cv.morphologyEx(edgesCombined, closedCombined, cv.MORPH_CLOSE, kernel7);

    // ── 4. Evaluate candidates across maps & pick highest confidence ─────────
    const candGray     = extractBestQuadFromBinaryMap(closedGray, closedCombined, W, H);
    const candCombined = extractBestQuadFromBinaryMap(closedCombined, closedCombined, W, H);
    const candColor    = extractBestQuadFromBinaryMap(closedColor, closedCombined, W, H);

    for (const cand of [candGray, candCombined, candColor]) {
      if (cand && (!best || cand.confidence > best.confidence)) {
        best = cand;
      }
    }
  } finally {
    // Delete in reverse allocation order so views/children clean up cleanly
    for (let i = matsToDelete.length - 1; i >= 0; i--) {
      try {
        matsToDelete[i].delete();
      } catch {
        // Already deleted or non-deletable
      }
    }
  }

  if (!best || best.confidence < MIN_CONFIDENCE_SHOW) {
    return { found: false, confidence: 0, corners: null, status: 'not-found' };
  }

  // Scale corners from proxy coords → original video coords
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
