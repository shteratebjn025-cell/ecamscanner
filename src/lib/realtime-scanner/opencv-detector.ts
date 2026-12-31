/**
 * opencv-detector.ts — v3.0
 *
 * CamScanner-grade OpenCV.js document & receipt detection pipeline for Web Workers.
 *
 * Key capabilities:
 * 1. Safari/Chrome module-worker-safe OpenCV loader (`new Function(scriptText).call(self)`
 *    guaranteeing `this === self` for Emscripten's UMD wrapper).
 * 2. Text-Erasing Grayscale Morphology (`MORPH_CLOSE` 11×11 on grayscale BEFORE Canny):
 *    Wipes out internal text paragraphs, dashed receipt dividers (`----`), and small
 *    background textures so internal text never slices a document contour in half
 *    and sensitive Canny thresholds can detect subtle paper-on-silver/white edges.
 * 3. Multi-channel Color-Opponent Preprocessing:
 *    Grayscale + CLAHE (2.0, 8×8) + HSV Saturation (S) + CIELAB (b*) for white paper
 *    on wood, cream, beige, silver aluminum, or dark surfaces.
 * 4. Dual Candidate Engines:
 *    - Engine A (`findContours` + `convexHull` + 5..7-vertex dog-ear corner recovery):
 *      Handles closed boundaries and reconstructs folded corners by intersecting the
 *      4 longest sides of high-solidity convex hulls.
 *    - Engine B (`HoughLinesP` Collinear Line-Quad Reconstruction + Paper Homogeneity):
 *      Reconstructs 4-corner quads even when part of a paper edge blends into a white
 *      or silver surface (broken contour loop!) or is occluded by fingers/folds.
 * 5. Leak-free WASM memory management (`try/finally` `.delete()` on every `cv.Mat`).
 */

/// <reference lib="webworker" />

import type { CropRegion, Point } from '@/types';
import type { RealtimeDetectionResult, DetectionStatus, DebugMask } from './realtime-scanner.types';
import {
  MIN_QUAD_AREA_RATIO,
  MAX_QUAD_ANGLE_COS,
  positionAdjustment,
} from './quadrilateral-validator';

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

  try {
    if (typeof obj['then'] === 'function') {
      delete obj['then'];
    }
  } catch {
    // Ignore non-configurable property
  }

  (self as unknown as Record<string, unknown>)['cv'] = obj;
  loadState = 'ready';
  return true;
}

/**
 * Load `/opencv.js` into the Web Worker safely in both `{ type: 'module' }`
 * and classic workers across iOS Safari, Android Chrome, and desktop browsers.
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

      // Strategy 1: async fetch + Function.call(self) so `this === self` in strict module workers
      if (typeof fetch === 'function') {
        try {
          const response = await fetch('/opencv.js', { credentials: 'same-origin' });
          if (response.ok) {
            const scriptText = await response.text();
            const runner = new Function(
              scriptText + '\n;return (typeof cv !== "undefined") ? cv : this.cv;',
            );
            const exportedCv = runner.call(self);
            if (exportedCv && !globalSelf['cv']) {
              globalSelf['cv'] = exportedCv;
            }
            scriptLoaded = Boolean(globalSelf['cv']);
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
            scriptLoaded = Boolean(globalSelf['cv']);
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function computeAdaptiveCannyThresholds(grayMat: any, sigma = 0.33): { low: number; high: number } {
  const data: Uint8Array = grayMat.data;
  const total = data.length;
  if (total === 0) return { low: 28, high: 84 };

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
    if (cum >= half) { median = v; break; }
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

  let wB = 0, sumB = 0, maxVar = -1, otsu = median;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const diff = sumB / wB - (sumAll - sumB) / wF;
    const betweenVar = wB * wF * diff * diff;
    if (betweenVar > maxVar) { maxVar = betweenVar; otsu = t; }
  }

  const medianHigh = (1 + sigma) * median;
  const otsuHigh   = Math.max(spread * 0.60, otsu * 0.80);
  const rawHigh    = spread < 45
    ? Math.min(medianHigh, Math.max(24, spread * 0.90))
    : 0.50 * medianHigh + 0.50 * otsuHigh;

  const high = Math.round(Math.max(26, Math.min(190, rawHigh)));
  const low  = Math.round(Math.max(10, Math.min(high * 0.42, (1 - sigma) * median * 0.65 + high * 0.18)));

  return { low, high };
}

// ─── Geometry & strict validation helpers ─────────────────────────────────────

function orderCorners(pts: Point[]): [Point, Point, Point, Point] {
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );
  let tlIdx = 0;
  let minSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const s = sorted[i].x + sorted[i].y;
    if (s < minSum) { minSum = s; tlIdx = i; }
  }
  const ordered: [Point, Point, Point, Point] = [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ];
  const cross =
    (ordered[1].x - ordered[0].x) * (ordered[3].y - ordered[0].y) -
    (ordered[1].y - ordered[0].y) * (ordered[3].x - ordered[0].x);
  if (cross < 0) {
    return [ordered[0], ordered[3], ordered[2], ordered[1]];
  }
  return ordered;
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
    const v1x = prev.x - curr.x, v1y = prev.y - curr.y;
    const v2x = next.x - curr.x, v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 1e-3 || len2 < 1e-3) return 1;
    const cos = Math.abs((v1x * v2x + v1y * v2y) / (len1 * len2));
    if (cos > maxCos) maxCos = cos;
  }
  return maxCos;
}

/**
 * Reconstruct 4 corners from a 5..8-vertex convex polygon (e.g. a receipt or
 * page with a dog-eared / folded corner) by intersecting its 4 longest sides.
 */
function reconstructFourCornersFromPolygon(poly: Point[]): Point[] | null {
  const n = poly.length;
  if (n < 5 || n > 8) return null;

  const edges = [];
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    edges.push({ idx: i, a, b, len });
  }

  // Pick the 4 longest edges, then restore cyclic order around the polygon
  const top4 = [...edges]
    .sort((x, y) => y.len - x.len)
    .slice(0, 4)
    .sort((x, y) => x.idx - y.idx);

  const corners: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const e1 = top4[i];
    const e2 = top4[(i + 1) % 4];
    const x1 = e1.a.x, y1 = e1.a.y, x2 = e1.b.x, y2 = e1.b.y;
    const x3 = e2.a.x, y3 = e2.a.y, x4 = e2.b.x, y4 = e2.b.y;
    const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
    if (Math.abs(denom) < 1e-3) return null;
    const px = ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / denom;
    const py = ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / denom;
    if (!isFinite(px) || !isFinite(py)) return null;
    corners.push({ x: px, y: py });
  }
  return corners;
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
  // Larger, centred document boundaries must outrank internal receipt text blocks
  const areaScore  = Math.min(1, areaRatio / 0.30) * 0.42;
  const edgeScore  = support * 0.34;
  const angleScore = Math.max(0, 1 - maxCos / 0.50) * 0.16;
  const arTargets  = [0.707, 1.414, 0.773, 1.294, 0.60, 1.586, 1.0, 0.42, 0.30, 2.2];
  const arScore    = Math.max(...arTargets.map(t => Math.max(0, 1 - Math.abs(ar - t) / 1.1))) * 0.08;
  return Math.min(1, areaScore + edgeScore + angleScore + arScore);
}

// ─── Engine A: Closed Contour + Convex Hull / minAreaRect Recovery ────────────

interface QuadCandidate {
  corners: [Point, Point, Point, Point];
  confidence: number;
}

/** Direct approxPolyDP epsilons (fraction of perimeter), tried small → large. */
const EPSILON_FACTORS      = [0.015, 0.02, 0.03, 0.04, 0.055, 0.07];
/** Looser epsilons for the convex hull of crumpled / curled paper. */
const HULL_EPSILON_FACTORS = [0.02, 0.03, 0.045, 0.06, 0.08];
const MAX_COS_ANGLE        = MAX_QUAD_ANGLE_COS;
/** Minimum contour/hull area ratio for hull-based recovery. */
const MIN_SOLIDITY         = 0.70;
/** Minimum hull/minAreaRect area ratio for the rotated-rect fallback. */
const MIN_RECT_FILL        = 0.78;
/** Only the N largest contours per edge map are evaluated (bounds per-frame cost). */
const MAX_CONTOURS_PER_MAP = 14;

function readPoints(mat: any): Point[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const pts: Point[] = [];
  for (let r = 0; r < mat.rows; r++) {
    pts.push({ x: mat.intAt(r, 0), y: mat.intAt(r, 1) });
  }
  return pts;
}

/** Corners of a `cv.minAreaRect` result, computed without relying on RotatedRect.points(). */
function rotatedRectCorners(rect: {
  center: { x: number; y: number };
  size: { width: number; height: number };
  angle: number;
}): Point[] {
  const rad = (rect.angle * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const hw = rect.size.width / 2;
  const hh = rect.size.height / 2;
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => ({
    x: rect.center.x + x * c - y * s,
    y: rect.center.y + x * s + y * c,
  }));
}

/**
 * Produce every plausible 4-corner interpretation of one contour:
 *  1. Direct `approxPolyDP` with 4 convex vertices.
 *  2. Convex hull → `approxPolyDP` with 4 vertices, or 5–8 vertices reduced to 4
 *     by intersecting the 4 longest sides (crumpled / dog-eared paper).
 *  3. `minAreaRect` of the hull when no direct quad exists and the hull fills the rect.
 */
function collectQuadPointSets(contour: any, cArea: number, frameArea: number): Point[][] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const out: Point[][] = [];

  const perimeter = cv.arcLength(contour, true);
  if (perimeter < 40) return out;

  for (const epsFactor of EPSILON_FACTORS) {
    const approx = new cv.Mat();
    try {
      cv.approxPolyDP(contour, approx, epsFactor * perimeter, true);
      if (approx.rows === 4 && cv.isContourConvex(approx)) {
        out.push(readPoints(approx));
        break;
      }
    } finally {
      approx.delete();
    }
  }
  const hasDirectQuad = out.length > 0;

  const hull = new cv.Mat();
  try {
    cv.convexHull(contour, hull, false, true);
    const hullArea = cv.contourArea(hull);
    if (hullArea <= 0 || hullArea > frameArea * 0.88) return out;
    if (cArea / hullArea < MIN_SOLIDITY) return out;

    const hullPeri = cv.arcLength(hull, true);
    for (const epsFactor of HULL_EPSILON_FACTORS) {
      const approx = new cv.Mat();
      try {
        cv.approxPolyDP(hull, approx, epsFactor * hullPeri, true);
        if (approx.rows === 4) {
          if (!hasDirectQuad) out.push(readPoints(approx));
          break;
        }
        if (approx.rows >= 5 && approx.rows <= 8) {
          const fitted = reconstructFourCornersFromPolygon(readPoints(approx));
          if (fitted && quadArea(fitted) <= hullArea * 1.5) {
            out.push(fitted);
            break;
          }
        }
      } finally {
        approx.delete();
      }
    }

    {
      // Always offer the hull's rotated rectangle too: it is the "outer" candidate that
      // Hull & Margin filtering can promote over inner text/illustration frames.
      const rect = cv.minAreaRect(hull);
      const rectArea = rect.size.width * rect.size.height;
      if (rectArea > 0 && hullArea / rectArea >= MIN_RECT_FILL) {
        out.push(rotatedRectCorners(rect));
      }
    }
  } finally {
    hull.delete();
  }

  return out;
}

function validateAndScoreQuadPoints(
  rawPts: Point[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supportMat: any,
  W: number,
  H: number,
): QuadCandidate | null {
  const frameArea = W * H;
  const margin    = Math.min(W, H) * 0.015;

  for (let a = 0; a < 4; a++) {
    for (let b = a + 1; b < 4; b++) {
      if (Math.hypot(rawPts[a].x - rawPts[b].x, rawPts[a].y - rawPts[b].y) < 12) {
        return null;
      }
    }
  }

  const corners = orderCorners(rawPts);
  if (!isStrictlyConvexQuad(corners)) return null;

  if (
    corners.some(
      p => p.x < margin || p.y < margin || p.x > W - margin || p.y > H - margin,
    )
  ) {
    return null;
  }

  const topW    = Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y);
  const bottomW = Math.hypot(corners[2].x - corners[3].x, corners[2].y - corners[3].y);
  const leftH   = Math.hypot(corners[3].x - corners[0].x, corners[3].y - corners[0].y);
  const rightH  = Math.hypot(corners[2].x - corners[1].x, corners[2].y - corners[1].y);

  const minSidePx = Math.min(W, H) * 0.07;
  if (topW < minSidePx || bottomW < minSidePx || leftH < minSidePx || rightH < minSidePx) {
    return null;
  }

  const widthRatio  = Math.max(topW, bottomW) / Math.max(1, Math.min(topW, bottomW));
  const heightRatio = Math.max(leftH, rightH) / Math.max(1, Math.min(leftH, rightH));
  if (widthRatio > 2.6 || heightRatio > 2.6) return null;

  const avgW = (topW + bottomW) / 2;
  const avgH = (leftH + rightH) / 2;
  const ar   = avgW / avgH;
  if (ar < 1 / 3.2 || ar > 3.2) return null;

  const maxCos = maxInteriorAngleCosine(corners);
  if (maxCos > MAX_COS_ANGLE) return null;

  const areaRatio = quadArea(corners) / frameArea;
  if (areaRatio < MIN_QUAD_AREA_RATIO || areaRatio > 0.88) return null;

  const { overall: support, minSide } = edgeSupportFromMat(supportMat, corners);
  if (minSide < 0.20) return null;

  const base = computeConfidence(areaRatio, support, ar, maxCos);
  const conf = Math.max(0, Math.min(1, base + positionAdjustment(corners, W, H)));
  return { corners, confidence: conf };
}

function extractQuadCandidatesFromBinaryMap(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  closedMat: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supportMat: any,
  W: number,
  H: number,
): QuadCandidate[] {
  const frameArea = W * H;
  const minContourArea = frameArea * MIN_QUAD_AREA_RATIO;

  const contours  = new cv.MatVector();
  const hierarchy = new cv.Mat();

  const found: QuadCandidate[] = [];

  try {
    cv.findContours(closedMat, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

    // First pass: contour areas only, so we can keep the largest N.
    const ranked: Array<{ idx: number; area: number }> = [];
    const count = contours.size();
    for (let i = 0; i < count; i++) {
      const c = contours.get(i);
      try {
        const area = cv.contourArea(c);
        if (area >= minContourArea) ranked.push({ idx: i, area });
      } finally {
        c.delete();
      }
    }
    ranked.sort((a, b) => b.area - a.area);

    for (const { idx, area } of ranked.slice(0, MAX_CONTOURS_PER_MAP)) {
      const contour = contours.get(idx);
      try {
        for (const rawPts of collectQuadPointSets(contour, area, frameArea)) {
          const cand = validateAndScoreQuadPoints(rawPts, supportMat, W, H);
          if (cand) found.push(cand);
        }
      } finally {
        contour.delete();
      }
    }
  } finally {
    contours.delete();
    hierarchy.delete();
  }

  return found;
}

// ─── Hull & Margin filtering ──────────────────────────────────────────────────

function pointInConvexQuad(p: Point, q: Point[], tol: number): boolean {
  // `q` is ordered (TL,TR,BR,BL); point must be on the inner side of every edge (allowing `tol` px outside).
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const cr = ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
    if (sign === 0) sign = cr >= 0 ? 1 : -1;
    if (cr * sign < -tol) return false;
  }
  return true;
}

/**
 * Reject quads that only wrap the inside of a larger document.
 *
 * Illustrated / text-heavy certificates produce strong inner frames (borders, title boxes,
 * text blocks). If another near-rectangular candidate fully surrounds the chosen one and sits at
 * a plausible margin (the inner quad covers 35–96 % of the outer), the outer quad wins.
 * Outer candidates must be near-rectangular, well supported on every side, and must not touch
 * the frame edge, which keeps table / background contours from being promoted.
 */
function promoteOuterQuad(best: QuadCandidate, all: QuadCandidate[], W: number, H: number): QuadCandidate {
  const tol = Math.min(W, H) * 0.02;
  const bestArea = quadArea(best.corners);
  let current = best;
  let currentArea = bestArea;

  for (let iter = 0; iter < 3; iter++) {
    let next: QuadCandidate | null = null;
    let nextArea = 0;
    for (const c of all) {
      if (c === current) continue;
      const area = quadArea(c.corners);
      const ratio = currentArea / area;
      if (ratio < 0.35 || ratio > 0.96) continue;
      if (area / (W * H) > 0.88) continue;
      if (maxInteriorAngleCosine(c.corners) > 0.36) continue;
      if (c.confidence < best.confidence * 0.55) continue;
      if (!current.corners.every(p => pointInConvexQuad(p, c.corners, tol))) continue;
      if (area > nextArea) { next = c; nextArea = area; }
    }
    if (!next) break;
    current = next;
    currentArea = nextArea;
  }

  // Keep the outer geometry but never report lower confidence than the quad it replaced.
  return current === best ? best : { corners: current.corners, confidence: Math.max(current.confidence, best.confidence * 0.95) };
}

// ─── Engine B: Collinear Hough Line-Quad + Paper Homogeneity Reconstruction ──

interface LineSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  len: number;
  nx: number;
  ny: number;
  rho: number;
  theta: number;
}

interface LineCluster {
  segs: LineSegment[];
  totalLen: number;
  nx: number;
  ny: number;
  rho: number;
  theta: number;
}

function intersectClusters(a: LineCluster, b: LineCluster): Point | null {
  const det = a.nx * b.ny - b.nx * a.ny;
  if (Math.abs(det) < 0.50) return null; // lines must meet at >= ~30°
  return {
    x: (a.rho * b.ny - b.rho * a.ny) / det,
    y: (a.nx * b.rho - b.nx * a.rho) / det,
  };
}

function clusterCoverageOnSide(cluster: LineCluster, A: Point, B: Point): number {
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const sideLen = Math.hypot(dx, dy);
  if (sideLen < 10) return 0;

  const ux = dx / sideLen;
  const uy = dy / sideLen;
  const intervals: Array<[number, number]> = [];

  for (const s of cluster.segs) {
    const t1 = (s.x1 - A.x) * ux + (s.y1 - A.y) * uy;
    const t2 = (s.x2 - A.x) * ux + (s.y2 - A.y) * uy;
    const lo = Math.max(0, Math.min(t1, t2));
    const hi = Math.min(sideLen, Math.max(t1, t2));
    if (hi > lo) intervals.push([lo, hi]);
  }

  if (intervals.length === 0) return 0;
  intervals.sort((p, q) => p[0] - q[0]);

  let covered = 0;
  let curLo = intervals[0][0];
  let curHi = intervals[0][1];
  for (let i = 1; i < intervals.length; i++) {
    if (intervals[i][0] <= curHi + 5) {
      curHi = Math.max(curHi, intervals[i][1]);
    } else {
      covered += curHi - curLo;
      curLo = intervals[i][0];
      curHi = intervals[i][1];
    }
  }
  covered += curHi - curLo;
  return Math.min(1, covered / sideLen);
}

/**
 * Reconstruct document/receipt quadrilateral from collinear boundary line segments
 * (`HoughLinesP`) scored by segment-on-side coverage, boundary step contrast,
 * 90° rectangularity, and text-erased interior paper homogeneity.
 *
 * Crucial when white paper sits on silver aluminum or light tables where 20–40%
 * of one border has near-zero contrast, breaking closed `findContours` loops.
 */
function extractBestQuadFromHoughLines(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  edgeMat: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  textFreeMat: any,
  W: number,
  H: number,
): QuadCandidate | null {
  if (typeof cv.HoughLinesP !== 'function') return null;

  const minDim = Math.min(W, H);
  const linesMat = new cv.Mat();
  const rawSegs: LineSegment[] = [];

  try {
    const minLineLen = Math.max(16, Math.round(minDim * 0.09));
    cv.HoughLinesP(edgeMat, linesMat, 1, Math.PI / 180, 14, minLineLen, 14);

    for (let i = 0; i < linesMat.rows; i++) {
      const x1 = linesMat.intAt(i, 0);
      const y1 = linesMat.intAt(i, 1);
      const x2 = linesMat.intAt(i, 2);
      const y2 = linesMat.intAt(i, 3);
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (len < 12) continue;

      const dx = (x2 - x1) / len;
      const dy = (y2 - y1) / len;
      let nx = -dy;
      let ny = dx;
      let rho = nx * x1 + ny * y1;
      let theta = Math.atan2(ny, nx);
      if (theta < 0) { theta += Math.PI; nx = -nx; ny = -ny; rho = -rho; }
      if (theta >= Math.PI) { theta -= Math.PI; nx = -nx; ny = -ny; rho = -rho; }

      rawSegs.push({ x1, y1, x2, y2, len, nx, ny, rho, theta });
    }
  } finally {
    linesMat.delete();
  }

  if (rawSegs.length < 4) return null;

  // Cluster collinear line segments (dTheta < 7°, |dRho| < 7px)
  const clusters: LineCluster[] = [];
  const angleTol = (7 * Math.PI) / 180;

  for (const seg of rawSegs) {
    let match: LineCluster | null = null;
    for (const c of clusters) {
      let dt = Math.abs(seg.theta - c.theta);
      let dr = Math.abs(seg.rho - c.rho);
      if (dt > Math.PI / 2) {
        dt = Math.PI - dt;
        dr = Math.abs(seg.rho + c.rho);
      }
      if (dt < angleTol && dr < 7) {
        match = c;
        break;
      }
    }

    if (!match) {
      clusters.push({
        segs: [seg],
        totalLen: seg.len,
        nx: seg.nx,
        ny: seg.ny,
        rho: seg.rho,
        theta: seg.theta,
      });
    } else {
      const sign = seg.nx * match.nx + seg.ny * match.ny >= 0 ? 1 : -1;
      const w1 = match.totalLen;
      const w2 = seg.len;
      const wt = w1 + w2;
      let nx = (match.nx * w1 + sign * seg.nx * w2) / wt;
      let ny = (match.ny * w1 + sign * seg.ny * w2) / wt;
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl;
      ny /= nl;
      let rho = (match.rho * w1 + sign * seg.rho * w2) / wt;
      let theta = Math.atan2(ny, nx);
      if (theta < 0) { theta += Math.PI; nx = -nx; ny = -ny; rho = -rho; }
      match.nx = nx;
      match.ny = ny;
      match.rho = rho;
      match.theta = theta;
      match.totalLen = wt;
      match.segs.push(seg);
    }
  }

  // Keep orientation-diverse top clusters (6 angular bins × up to 7 lines = max 42)
  // so repetitive background features (like laptop keyboard rows) cannot starve document edges.
  clusters.sort((a, b) => b.totalLen - a.totalLen);
  const binCounts = new Int32Array(6);
  const topClusters: LineCluster[] = [];
  const minClusterLen = minDim * 0.10;

  for (const c of clusters) {
    if (c.totalLen < minClusterLen) continue;
    const bin = Math.min(5, Math.floor((c.theta / Math.PI) * 6));
    if (binCounts[bin] < 7) {
      binCounts[bin]++;
      topClusters.push(c);
    }
  }

  if (topClusters.length < 4) return null;

  const tfData: Uint8Array = textFreeMat.data;
  const frameArea = W * H;
  const margin = minDim * 0.015;
  const minSidePx = minDim * 0.08;
  const maxOppAngle = (18 * Math.PI) / 180;
  const minPerpAngle = (64 * Math.PI) / 180;

  const sideStepContrast = (A: Point, B: Point, inX: number, inY: number): number => {
    let sumDiff = 0;
    let cnt = 0;
    for (let s = 1; s < 10; s++) {
      const t = s / 10;
      const bx = A.x + (B.x - A.x) * t;
      const by = A.y + (B.y - A.y) * t;
      const ix = Math.round(bx + inX * 5);
      const iy = Math.round(by + inY * 5);
      const ox = Math.round(bx - inX * 6);
      const oy = Math.round(by - inY * 6);
      if (ix >= 0 && ix < W && iy >= 0 && iy < H && ox >= 0 && ox < W && oy >= 0 && oy < H) {
        sumDiff += Math.abs(tfData[iy * W + ix] - tfData[oy * W + ox]);
        cnt++;
      }
    }
    return cnt > 0 ? sumDiff / cnt : 0;
  };

  let best: QuadCandidate | null = null;
  let bestScore = -1;

  for (let i = 0; i < topClusters.length; i++) {
    const c1 = topClusters[i];
    for (let j = i + 1; j < topClusters.length; j++) {
      const c2 = topClusters[j];
      let dt1 = Math.abs(c1.theta - c2.theta);
      if (dt1 > Math.PI / 2) dt1 = Math.PI - dt1;
      if (dt1 > maxOppAngle) continue;

      for (let k = 0; k < topClusters.length; k++) {
        if (k === i || k === j) continue;
        const c3 = topClusters[k];
        let dtk = Math.abs(c3.theta - c1.theta);
        if (dtk > Math.PI / 2) dtk = Math.PI - dtk;
        if (dtk < minPerpAngle) continue;

        for (let m = k + 1; m < topClusters.length; m++) {
          if (m === i || m === j) continue;
          const c4 = topClusters[m];
          let dt2 = Math.abs(c3.theta - c4.theta);
          if (dt2 > Math.PI / 2) dt2 = Math.PI - dt2;
          if (dt2 > maxOppAngle) continue;

          const p0 = intersectClusters(c1, c3);
          const p1 = intersectClusters(c1, c4);
          const p2 = intersectClusters(c2, c4);
          const p3 = intersectClusters(c2, c3);
          if (!p0 || !p1 || !p2 || !p3) continue;

          if (
            [p0, p1, p2, p3].some(
              p => p.x < margin || p.y < margin || p.x > W - margin || p.y > H - margin,
            )
          ) {
            continue;
          }

          // Segment-on-side overlap check
          const cov1 = clusterCoverageOnSide(c1, p0, p1);
          const cov2 = clusterCoverageOnSide(c4, p1, p2);
          const cov3 = clusterCoverageOnSide(c2, p2, p3);
          const cov4 = clusterCoverageOnSide(c3, p3, p0);
          const minCov = Math.min(cov1, cov2, cov3, cov4);
          const avgCov = (cov1 + cov2 + cov3 + cov4) / 4;
          if (minCov < 0.22 || avgCov < 0.40) continue;

          const corners = orderCorners([p0, p1, p2, p3]);
          if (!isStrictlyConvexQuad(corners)) continue;

          const topW    = Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y);
          const bottomW = Math.hypot(corners[2].x - corners[3].x, corners[2].y - corners[3].y);
          const leftH   = Math.hypot(corners[3].x - corners[0].x, corners[3].y - corners[0].y);
          const rightH  = Math.hypot(corners[2].x - corners[1].x, corners[2].y - corners[1].y);
          if (topW < minSidePx || bottomW < minSidePx || leftH < minSidePx || rightH < minSidePx) {
            continue;
          }

          const widthRatio  = Math.max(topW, bottomW) / Math.max(1, Math.min(topW, bottomW));
          const heightRatio = Math.max(leftH, rightH) / Math.max(1, Math.min(leftH, rightH));
          if (widthRatio > 2.5 || heightRatio > 2.5) continue;

          const ar = ((topW + bottomW) / 2) / ((leftH + rightH) / 2);
          if (ar < 1 / 3.2 || ar > 3.2) continue;

          const maxCos = maxInteriorAngleCosine(corners);
          if (maxCos > MAX_COS_ANGLE) continue;

          const areaRatio = quadArea(corners) / frameArea;
          if (areaRatio < MIN_QUAD_AREA_RATIO || areaRatio > 0.86) continue;

          // Boundary step contrast across all 4 edges (rejects imaginary internal lines)
          let minStep = Infinity;
          let sumStep = 0;
          for (let s = 0; s < 4; s++) {
            const A = corners[s];
            const B = corners[(s + 1) % 4];
            const len = Math.hypot(B.x - A.x, B.y - A.y);
            const step = sideStepContrast(A, B, -(B.y - A.y) / len, (B.x - A.x) / len);
            if (step < minStep) minStep = step;
            sumStep += step;
          }
          if (minStep < 4.0) continue;
          const avgStep = sumStep / 4;

          // Interior paper surface homogeneity (sampled across [0.05..0.95] including margins)
          const samples: number[] = [];
          for (let u = 0.05; u <= 0.951; u += 0.10) {
            for (let v = 0.05; v <= 0.951; v += 0.10) {
              const sx = Math.round(
                (1 - u) * (1 - v) * corners[0].x +
                u * (1 - v) * corners[1].x +
                u * v * corners[2].x +
                (1 - u) * v * corners[3].x,
              );
              const sy = Math.round(
                (1 - u) * (1 - v) * corners[0].y +
                u * (1 - v) * corners[1].y +
                u * v * corners[2].y +
                (1 - u) * v * corners[3].y,
              );
              if (sx >= 0 && sx < W && sy >= 0 && sy < H) {
                samples.push(tfData[sy * W + sx]);
              }
            }
          }
          if (samples.length < 25) continue;
          samples.sort((a, b) => a - b);
          const medVal = samples[samples.length >> 1];
          let outliers = 0;
          let sumV = 0;
          for (const val of samples) {
            sumV += val;
            if (Math.abs(val - medVal) > 36) outliers++;
          }
          const outlierRatio = outliers / samples.length;
          if (outlierRatio > 0.16) continue;

          const meanV = sumV / samples.length;
          let varSum = 0;
          for (const val of samples) {
            const d = val - meanV;
            varSum += d * d;
          }
          const stdV = Math.sqrt(varSum / samples.length);
          if (stdV > 34) continue;

          const homoScore  = Math.max(0, Math.min(1, (1 - outlierRatio * 4.5) * (1 - Math.max(0, stdV - 8) / 28)));
          const angleScore = Math.max(0, 1 - maxCos / MAX_COS_ANGLE);
          const stepScore  = Math.min(1, avgStep / 35);
          const areaScore  = Math.min(1, areaRatio / 0.28);

          const score =
            avgCov * 0.30 +
            homoScore * 0.28 +
            angleScore * 0.18 +
            stepScore * 0.12 +
            areaScore * 0.12 +
            positionAdjustment(corners, W, H);

          if (score > bestScore) {
            bestScore = score;
            best = {
              corners: corners.map(p => ({ x: Math.round(p.x), y: Math.round(p.y) })) as [Point, Point, Point, Point],
              confidence: Math.min(1, score),
            };
          }
        }
      }
    }
  }

  return best;
}

// ─── Main detection ───────────────────────────────────────────────────────────

const MIN_CONFIDENCE_SHOW  = 0.10;
const MIN_CONFIDENCE_FOUND = 0.17;

// ─── Debug overlay (temporary) ────────────────────────────────────────────────

let debugEnabled = false;

/** Enable/disable generation of the edge-map debug image returned with each result. */
export function setOpenCVDebug(enabled: boolean): void {
  debugEnabled = enabled;
}

/**
 * Pack the edge maps into one RGBA image:
 *   R = grayscale branch (text-free + CLAHE Canny)
 *   G = colour branch (HSV-S, LAB-L (CLAHE), LAB-b Canny)
 *   B = fused edge map after MORPH_CLOSE (the map `findContours` actually sees)
 */
function buildDebugMask(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  grayEdges: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  colorEdges: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  closedFused: any,
  W: number,
  H: number,
): DebugMask {
  const r: Uint8Array = grayEdges.data;
  const g: Uint8Array = colorEdges.data;
  const b: Uint8Array = closedFused.data;
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0, o = 0; i < W * H; i++, o += 4) {
    out[o]     = r[i];
    out[o + 1] = g[i];
    out[o + 2] = b[i] ? 140 : 0;
    out[o + 3] = 255;
  }
  return { width: W, height: H, data: out };
}

/**
 * Detection runs on a frame no wider than this.
 * 480px is wide enough to preserve document edges from a 720p camera,
 * while still being small enough for fast processing on low-end devices.
 */
const DETECT_MAX_WIDTH = 480;

export function detectWithOpenCV(
  imageData: ImageData,
  origW: number,
  origH: number,
): RealtimeDetectionResult {
  let W = imageData.width;
  let H = imageData.height;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const matsToDelete: any[] = [];
  const track = <T>(obj: T): T => {
    matsToDelete.push(obj);
    return obj;
  };

  let best: QuadCandidate | null = null;
  let debugMask: DebugMask | undefined;

  try {
    const srcFull = track(cv.matFromImageData(imageData));

    // ── 0. Downscale (INTER_AREA) so ornaments and text become sub-edge detail
    let src = srcFull;
    if (W > DETECT_MAX_WIDTH) {
      const scale = DETECT_MAX_WIDTH / W;
      src = track(new cv.Mat());
      cv.resize(srcFull, src, new cv.Size(DETECT_MAX_WIDTH, Math.max(1, Math.round(H * scale))), 0, 0, cv.INTER_AREA);
      W = src.cols;
      H = src.rows;
    }

    // ── 0b. Edge-preserving smoothing: bilateral flattens illustrations/text while keeping
    // the paper/table boundary; a median pass removes remaining speckle and thin strokes.
    const rgbRaw = track(new cv.Mat());
    cv.cvtColor(src, rgbRaw, cv.COLOR_RGBA2RGB);
    const rgbBilat = track(new cv.Mat());
    cv.bilateralFilter(rgbRaw, rgbBilat, 9, 60, 60, cv.BORDER_DEFAULT);
    const rgb = track(new cv.Mat());
    cv.medianBlur(rgbBilat, rgb, 5);

    // ── 1. (a) Grayscale: text-erasing close → Gaussian → dual-sensitivity Canny
    const gray = track(new cv.Mat());
    cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);

    const kernelText = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(11, 11)));
    const textFree   = track(new cv.Mat());
    cv.morphologyEx(gray, textFree, cv.MORPH_CLOSE, kernelText);

    // A 9×9 blur intentionally melts receipt text, ruled lines and keyboard keys.
    // The document boundary is much larger and survives for Canny/contour extraction.
    const blurredTextFree = track(new cv.Mat());
    cv.GaussianBlur(textFree, blurredTextFree, new cv.Size(9, 9), 0);

    // Low fixed thresholds catch white-on-silver borders; adaptive ones cover normal scenes.
    const edgesTextFreeLow   = track(new cv.Mat());
    const edgesTextFreeAdapt = track(new cv.Mat());
    const edgesTextFree      = track(new cv.Mat());
    const tfThresh = computeAdaptiveCannyThresholds(blurredTextFree, 0.33);
    cv.Canny(blurredTextFree, edgesTextFreeLow, 10, 28);
    cv.Canny(blurredTextFree, edgesTextFreeAdapt, tfThresh.low, tfThresh.high);
    cv.bitwise_or(edgesTextFreeLow, edgesTextFreeAdapt, edgesTextFree);

    // ── 1. (a) cont.: CLAHE + adaptive Canny
    const hasClahe = typeof cv.CLAHE === 'function';
    const clahe = hasClahe ? track(new cv.CLAHE(2.0, new cv.Size(8, 8))) : null;
    const applyClahe = (srcMat: any, dstMat: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      if (clahe) clahe.apply(srcMat, dstMat);
      else srcMat.copyTo(dstMat);
    };

    const claheGray = track(new cv.Mat());
    applyClahe(textFree, claheGray);

    const blurredClahe = track(new cv.Mat());
    cv.GaussianBlur(claheGray, blurredClahe, new cv.Size(7, 7), 0);
    const claheThresh = computeAdaptiveCannyThresholds(blurredClahe, 0.33);
    const edgesClahe  = track(new cv.Mat());
    cv.Canny(blurredClahe, edgesClahe, claheThresh.low, claheThresh.high);

    // ── 1. (b) Colour channels: HSV-S, LAB-L (CLAHE) and LAB-b
    const hsv         = track(new cv.Mat());
    const hsvChannels = track(new cv.MatVector());
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);
    cv.split(hsv, hsvChannels);
    const satChannel = track(hsvChannels.get(1));

    const blurredSat = track(new cv.Mat());
    cv.GaussianBlur(satChannel, blurredSat, new cv.Size(7, 7), 0);
    const satThresh = computeAdaptiveCannyThresholds(blurredSat, 0.33);
    const edgesSat  = track(new cv.Mat());
    cv.Canny(blurredSat, edgesSat, satThresh.low, satThresh.high);

    const lab         = track(new cv.Mat());
    const labChannels = track(new cv.MatVector());
    cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
    cv.split(lab, labChannels);

    const lChannel     = track(labChannels.get(0));
    const claheL       = track(new cv.Mat());
    const blurredLabL  = track(new cv.Mat());
    applyClahe(lChannel, claheL);
    cv.GaussianBlur(claheL, blurredLabL, new cv.Size(7, 7), 0);
    const labLThresh = computeAdaptiveCannyThresholds(blurredLabL, 0.33);
    const edgesLabL  = track(new cv.Mat());
    cv.Canny(blurredLabL, edgesLabL, labLThresh.low, labLThresh.high);

    const bChannel    = track(labChannels.get(2));
    const blurredLabB = track(new cv.Mat());
    cv.GaussianBlur(bChannel, blurredLabB, new cv.Size(7, 7), 0);
    const labBThresh = computeAdaptiveCannyThresholds(blurredLabB, 0.33);
    const edgesLabB  = track(new cv.Mat());
    cv.Canny(blurredLabB, edgesLabB, labBThresh.low, labBThresh.high);

    // ── 2. Fuse with bitwise_or, THEN MORPH_CLOSE, THEN findContours ─────────
    const edgesGray   = track(new cv.Mat());
    const edgesColor  = track(new cv.Mat());
    const edgesColorSL = track(new cv.Mat());
    const edgesFused  = track(new cv.Mat());
    cv.bitwise_or(edgesTextFree, edgesClahe, edgesGray);
    cv.bitwise_or(edgesSat, edgesLabL, edgesColorSL);
    cv.bitwise_or(edgesColorSL, edgesLabB, edgesColor);
    cv.bitwise_or(edgesGray, edgesColor, edgesFused);

    const kernel5 = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)));
    const kernel7 = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7, 7)));

    const closedTextFree = track(new cv.Mat());
    const closedClahe    = track(new cv.Mat());
    const closedColor    = track(new cv.Mat());
    const closedFused    = track(new cv.Mat());
    cv.morphologyEx(edgesTextFree, closedTextFree, cv.MORPH_CLOSE, kernel5);
    cv.morphologyEx(edgesClahe, closedClahe, cv.MORPH_CLOSE, kernel7);
    cv.morphologyEx(edgesColor, closedColor, cv.MORPH_CLOSE, kernel5);
    cv.morphologyEx(edgesFused, closedFused, cv.MORPH_CLOSE, kernel7);

    if (debugEnabled) {
      debugMask = buildDebugMask(edgesGray, edgesColor, closedFused, W, H);
    }

    // ── 3. Engine A (contours + hull / minAreaRect) & Engine B (Hough quad) ──
    const allCands: QuadCandidate[] = [
      ...extractQuadCandidatesFromBinaryMap(closedTextFree, edgesFused, W, H),
      ...extractQuadCandidatesFromBinaryMap(closedClahe, closedFused, W, H),
      ...extractQuadCandidatesFromBinaryMap(closedColor, closedFused, W, H),
      ...extractQuadCandidatesFromBinaryMap(closedFused, closedFused, W, H),
    ];
    const candHough = extractBestQuadFromHoughLines(edgesFused, textFree, W, H);
    if (candHough) allCands.push(candHough);

    for (const cand of allCands) {
      if (!best || cand.confidence > best.confidence) best = cand;
    }
    if (best) best = promoteOuterQuad(best, allCands, W, H);
  } finally {
    for (let i = matsToDelete.length - 1; i >= 0; i--) {
      try {
        matsToDelete[i].delete();
      } catch {
        // Already deleted
      }
    }
  }

  if (!best || best.confidence < MIN_CONFIDENCE_SHOW) {
    return { found: false, confidence: 0, corners: null, status: 'not-found', debugMask };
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
    debugMask,
  };
}
