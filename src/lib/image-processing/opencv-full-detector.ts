/**
 * opencv-full-detector.ts — v2.0
 *
 * Full-resolution post-capture & gallery document detection using OpenCV.js.
 *
 * Upgrades:
 * 1. Safe main-thread OpenCV.js initialization (eliminates Emscripten `cv.then`
 *    infinite thenable chain).
 * 2. Multi-channel preprocessing:
 *    - Grayscale + CLAHE (2.0, 8×8) + GaussianBlur 5×5
 *    - HSV Saturation (S) + CIELAB (b*) channels for white paper on wood,
 *      beige, cream, or bright colored tables.
 * 3. Adaptive Canny thresholds computed dynamically from frame intensity median
 *    and Otsu bimodal separation instead of static (40, 120).
 * 4. Morphological closing (`MORPH_CLOSE` 5×5 & 7×7) after Canny to bridge gaps
 *    caused by shadows, fingers, folds, or text near margins.
 * 5. Strict contour validation: minimum/maximum area, convexity, reasonable
 *    aspect ratio, opposite-side perspective ratio, interior angles ~90°,
 *    and per-side edge support.
 * 6. Leak-free WASM memory management: every `cv.Mat`, `cv.MatVector`, and
 *    `cv.CLAHE` object is deleted inside `try/finally`.
 */

import type { Point, DetectionResult, DetectionCandidate } from '@/types';
import { DETECTION_MAX_DIM } from '@/constants';

// ─── OpenCV.js loader (main thread) ──────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare let cv: any;

type MainLoadState = 'idle' | 'loading' | 'ready' | 'failed';
let mainLoadState: MainLoadState = 'idle';
let mainLoadPromise: Promise<boolean> | null = null;

function finalizeMainCv(candidate: unknown): boolean {
  if (typeof candidate !== 'object' || candidate === null) return false;
  const obj = candidate as Record<string, unknown>;
  if (!('Mat' in obj)) return false;

  // Remove self-referential `.then` on Emscripten cv module to avoid promise loops
  try {
    if (typeof obj['then'] === 'function') {
      delete obj['then'];
    }
  } catch {
    // Ignore if non-configurable
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).cv = obj;
  mainLoadState = 'ready';
  return true;
}

export function loadOpenCVMainThread(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (mainLoadState === 'ready')  return Promise.resolve(true);
  if (mainLoadState === 'failed') return Promise.resolve(false);
  if (mainLoadPromise) return mainLoadPromise;

  // Check if already loaded on window
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if ((window as any).cv && finalizeMainCv((window as any).cv)) {
    return Promise.resolve(true);
  }

  mainLoadState = 'loading';

  mainLoadPromise = new Promise<boolean>((resolve) => {
    if (document.querySelector('script[data-opencv]')) {
      waitForCv(resolve);
      return;
    }

    const script = document.createElement('script');
    script.src = '/opencv.js';
    script.async = true;
    script.setAttribute('data-opencv', '1');

    script.onload = () => waitForCv(resolve);
    script.onerror = () => {
      mainLoadState = 'failed';
      resolve(false);
    };

    document.head.appendChild(script);
  });

  return mainLoadPromise;
}

function waitForCv(resolve: (v: boolean) => void, attempts = 0) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const maybeCv = (window as any).cv;
  if (!maybeCv) {
    if (attempts > 120) {
      mainLoadState = 'failed';
      resolve(false);
      return;
    }
    setTimeout(() => waitForCv(resolve, attempts + 1), 100);
    return;
  }

  if (finalizeMainCv(maybeCv)) {
    resolve(true);
    return;
  }

  let settled = false;
  const finish = (ok: boolean) => {
    if (settled) return;
    settled = true;
    if (!ok) mainLoadState = 'failed';
    resolve(ok);
  };

  const timer = setTimeout(() => {
    if (mainLoadState !== 'ready') finish(false);
  }, 15_000);

  if (typeof maybeCv.then === 'function') {
    try {
      maybeCv.then(
        (readyVal: unknown) => {
          clearTimeout(timer);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          finish(finalizeMainCv(readyVal ?? (window as any).cv ?? maybeCv));
        },
        () => {
          clearTimeout(timer);
          finish(false);
        },
      );
      return;
    } catch {
      // Fall through to onRuntimeInitialized
    }
  }

  const prevInit = maybeCv.onRuntimeInitialized;
  maybeCv.onRuntimeInitialized = () => {
    if (typeof prevInit === 'function') {
      try { prevInit(); } catch { /* ignore */ }
    }
    clearTimeout(timer);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    finish(finalizeMainCv((window as any).cv ?? maybeCv));
  };
}

// ─── Adaptive Canny (Median + Otsu) ───────────────────────────────────────────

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
  const sides: number[] = [];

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
    sides.push(total > 0 ? hits / total : 0);
  }

  return { overall: sides.reduce((s, v) => s + v, 0) / n, minSide: Math.min(...sides) };
}

function computeConfidence(
  areaRatio: number,
  support: number,
  ar: number,
  maxCos: number,
): number {
  const areaScore  = Math.min(1, areaRatio / 0.42) * 0.34;
  const edgeScore  = support * 0.40;
  const angleScore = Math.max(0, 1 - maxCos / 0.65) * 0.14;
  const arTargets  = [0.707, 1.414, 0.773, 1.294, 0.63, 1.586, 1.0, 0.5, 2.0];
  const arScore    = Math.max(...arTargets.map(t => Math.max(0, 1 - Math.abs(ar - t) / 1.1))) * 0.12;
  return Math.min(1, areaScore + edgeScore + angleScore + arScore);
}

function areQuadsSimilar(
  a: [Point, Point, Point, Point],
  b: [Point, Point, Point, Point],
  thresholdPx: number,
): boolean {
  for (let i = 0; i < 4; i++) {
    if (Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y) > thresholdPx) return false;
  }
  return true;
}

// ─── Main detection ───────────────────────────────────────────────────────────

const EPSILON_FACTORS = [0.02, 0.03, 0.04, 0.015];
const MAX_COS_ANGLE   = 0.64; // ~50°..130° interior angles

/**
 * Detect document corners in a full-resolution image using OpenCV.js.
 *
 * Returns a DetectionResult compatible with detectEdgesFull.
 * Falls back gracefully (returns null) if OpenCV.js is unavailable.
 */
export async function detectDocumentOpenCV(imageDataUrl: string): Promise<DetectionResult | null> {
  const ready = await loadOpenCVMainThread();
  if (!ready) return null;

  return new Promise<DetectionResult | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        resolve(runOpenCVDetection(img));
      } catch (err) {
        console.warn('[OpenCVFullDetector] detection failed:', err);
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = imageDataUrl;
  });
}

function collectCandidatesFromMap(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  closedMat: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supportMat: any,
  W: number,
  H: number,
  sx: number,
  sy: number,
  outCandidates: DetectionCandidate[],
): void {
  const frameArea = W * H;
  const minArea   = frameArea * 0.05;
  const margin    = Math.min(W, H) * 0.015;
  const dedupDist = Math.hypot(W * sx, H * sy) * 0.03;

  const contours  = new cv.MatVector();
  const hierarchy = new cv.Mat();

  try {
    cv.findContours(closedMat, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

    for (let i = 0; i < contours.size(); i++) {
      const contour = contours.get(i);
      try {
        const area = cv.contourArea(contour);
        if (area < minArea) continue;

        const perimeter = cv.arcLength(contour, true);
        if (perimeter < 40) continue;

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

        if (
          corners.some(
            p => p.x < margin || p.y < margin || p.x > W - margin || p.y > H - margin,
          )
        ) {
          continue;
        }

        const topW    = Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y);
        const bottomW = Math.hypot(corners[2].x - corners[3].x, corners[2].y - corners[3].y);
        const leftH   = Math.hypot(corners[3].x - corners[0].x, corners[3].y - corners[0].y);
        const rightH  = Math.hypot(corners[2].x - corners[1].x, corners[2].y - corners[1].y);

        const minSidePx = Math.min(W, H) * 0.12;
        if (topW < minSidePx || bottomW < minSidePx || leftH < minSidePx || rightH < minSidePx) {
          continue;
        }

        const widthRatio  = Math.max(topW, bottomW) / Math.max(1, Math.min(topW, bottomW));
        const heightRatio = Math.max(leftH, rightH) / Math.max(1, Math.min(leftH, rightH));
        if (widthRatio > 2.6 || heightRatio > 2.6) continue;

        const avgW = (topW + bottomW) / 2;
        const avgH = (leftH + rightH) / 2;
        const ar   = avgW / avgH;
        if (ar < 0.25 || ar > 4.0) continue;

        const maxCos = maxInteriorAngleCosine(corners);
        if (maxCos > MAX_COS_ANGLE) continue;

        const areaRatio = quadArea(corners) / frameArea;
        if (areaRatio < 0.05 || areaRatio > 0.88) continue;

        const { overall: support, minSide } = edgeSupportFromMat(supportMat, corners);
        if (minSide < 0.25) continue;

        const confidence = computeConfidence(areaRatio, support, ar, maxCos);
        if (confidence <= 0.12) continue;

        const scaledCorners: [Point, Point, Point, Point] = [
          { x: corners[0].x * sx, y: corners[0].y * sy },
          { x: corners[1].x * sx, y: corners[1].y * sy },
          { x: corners[2].x * sx, y: corners[2].y * sy },
          { x: corners[3].x * sx, y: corners[3].y * sy },
        ];

        // Deduplicate near-identical candidates across luminance/color passes
        const existingIdx = outCandidates.findIndex(c =>
          areQuadsSimilar(c.corners, scaledCorners, dedupDist),
        );
        if (existingIdx >= 0) {
          if (confidence > outCandidates[existingIdx].confidence) {
            outCandidates[existingIdx] = {
              corners: scaledCorners,
              confidence,
              areaRatio,
              source: 'contour',
            };
          }
        } else {
          outCandidates.push({
            corners: scaledCorners,
            confidence,
            areaRatio,
            source: 'contour',
          });
        }
      } finally {
        contour.delete();
      }
    }
  } finally {
    contours.delete();
    hierarchy.delete();
  }
}

function runOpenCVDetection(img: HTMLImageElement): DetectionResult {
  const maxDim = Math.max(DETECTION_MAX_DIM, 560);
  const scale  = Math.min(maxDim / img.naturalWidth, maxDim / img.naturalHeight, 1);
  const W = Math.max(32, Math.round(img.naturalWidth  * scale));
  const H = Math.max(32, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, W, H);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const matsToDelete: any[] = [];
  const track = <T>(obj: T): T => {
    matsToDelete.push(obj);
    return obj;
  };

  const candidates: DetectionCandidate[] = [];

  try {
    const src = track(cv.imread(canvas));

    // 1. Luminance + CLAHE + GaussianBlur + Adaptive Canny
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

    // 2. Color-opponent channels: HSV Saturation (S) + CIELAB (b*)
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

    // 3. Morphological Closing (5×5 & 7×7)
    const kernel5 = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)));
    const kernel7 = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7, 7)));

    const closedGray = track(new cv.Mat());
    cv.morphologyEx(edgesGray, closedGray, cv.MORPH_CLOSE, kernel7);

    const edgesColor    = track(new cv.Mat());
    const edgesCombined = track(new cv.Mat());
    cv.bitwise_or(edgesSat, edgesLabB, edgesColor);
    cv.bitwise_or(edgesGray, edgesColor, edgesCombined);

    const closedColor    = track(new cv.Mat());
    const closedCombined = track(new cv.Mat());
    cv.morphologyEx(edgesColor, closedColor, cv.MORPH_CLOSE, kernel5);
    cv.morphologyEx(edgesCombined, closedCombined, cv.MORPH_CLOSE, kernel7);

    // 4. Collect & score candidates across all 3 closed maps
    const sx = img.naturalWidth  / W;
    const sy = img.naturalHeight / H;
    collectCandidatesFromMap(closedGray, closedCombined, W, H, sx, sy, candidates);
    collectCandidatesFromMap(closedCombined, closedCombined, W, H, sx, sy, candidates);
    collectCandidatesFromMap(closedColor, closedCombined, W, H, sx, sy, candidates);
  } finally {
    for (let i = matsToDelete.length - 1; i >= 0; i--) {
      try {
        matsToDelete[i].delete();
      } catch {
        // Already deleted
      }
    }
  }

  if (candidates.length === 0) {
    return { candidates: [], status: 'not-found', warnings: ['No quadrilateral found by OpenCV'] };
  }

  candidates.sort((a, b) => b.confidence - a.confidence);
  const best   = candidates[0];
  const status = best.confidence > 0.48 ? 'found' : best.confidence > 0.22 ? 'ambiguous' : 'not-found';

  return {
    candidates: candidates.slice(0, 3),
    selected:   status !== 'not-found' ? best : undefined,
    status,
    warnings:   best.confidence < 0.48 ? [`Confidence: ${best.confidence.toFixed(2)}`] : [],
  };
}

/**
 * Returns true if OpenCV.js is loaded and ready on the main thread.
 */
export function isOpenCVReadyMainThread(): boolean {
  if (mainLoadState === 'ready') return true;
  if (typeof window !== 'undefined') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const maybeCv = (window as any).cv;
    if (maybeCv && typeof maybeCv === 'object' && 'Mat' in maybeCv) {
      return finalizeMainCv(maybeCv);
    }
  }
  return false;
}

/**
 * Kick off OpenCV.js loading in the background (call on scanner open).
 * Does not block — returns immediately.
 */
export function preloadOpenCV(): void {
  if (mainLoadState === 'idle') {
    loadOpenCVMainThread().catch(() => {/* silent */});
  }
}
