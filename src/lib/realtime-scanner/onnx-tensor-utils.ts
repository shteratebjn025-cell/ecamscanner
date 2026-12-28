/**
 * onnx-tensor-utils.ts
 *
 * Pure TypeScript tensor preprocessing & mask/heatmap postprocessing service
 * for browser-side ONNX document detection models.
 *
 * Features:
 * 1. `preprocessImageToTensor`:
 *    - Bilinear resize (with optional aspect-preserving letterbox) from arbitrary
 *      `ImageData` to `[inputWidth, inputHeight]`.
 *    - RGB normalization (`zero-to-one`, `imagenet`, `minus-one-to-one`).
 *    - Supports both `NCHW` (`[1, 3, H, W]`) and `NHWC` (`[1, H, W, 3]`) layouts.
 * 2. `postprocessModelOutputToCorners`:
 *    - Converts segmentation masks (`[1, 1, H, W]`, `[1, H, W]`, `[1, 2, H, W]`),
 *      4-corner keypoint heatmaps (`[1, 4, H, W]`, `[1, H, W, 4]`), or direct
 *      8-coordinate predictions (`[1, 8]`, `[1, 4, 2]`) into 4 canonically ordered
 *      document corners: `[topLeft, topRight, bottomRight, bottomLeft]` (`CropRegion`).
 */

import type { CropRegion, Point } from '@/types';
import type { ModelTaskType, TensorNormalization } from './detection-settings';

// ─── Types ────────────────────────────────────────────────────────────────────

export type TensorLayout = 'NCHW' | 'NHWC';

export interface PreprocessOptions {
  inputWidth: number;
  inputHeight: number;
  normalization?: TensorNormalization;
  layout?: TensorLayout;
  /** Preserve aspect ratio with neutral padding (default: true). */
  letterbox?: boolean;
}

export interface PreprocessTransform {
  inputWidth: number;
  inputHeight: number;
  scaleX: number;
  scaleY: number;
  padX: number;
  padY: number;
  srcWidth: number;
  srcHeight: number;
}

export interface PreprocessedTensorData {
  data: Float32Array;
  dims: [number, number, number, number];
  transform: PreprocessTransform;
}

export interface PostprocessOptions {
  task?: ModelTaskType;
  maskThreshold?: number;
}

export interface PostprocessedQuadResult {
  corners: CropRegion | null;
  orderedPoints: [Point, Point, Point, Point] | null;
  confidence: number;
}

const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD  = [0.229, 0.224, 0.225] as const;

// ─── 1. Input Tensor Preprocessing ────────────────────────────────────────────

/**
 * Resize an RGBA `ImageData` frame to model input dimensions and normalize RGB
 * channels into a contiguous `Float32Array` ready for `new ort.Tensor('float32', data, dims)`.
 */
export function preprocessImageToTensor(
  imageData: ImageData,
  options: PreprocessOptions,
): PreprocessedTensorData {
  const srcW = imageData.width;
  const srcH = imageData.height;
  const dstW = Math.max(16, Math.round(options.inputWidth));
  const dstH = Math.max(16, Math.round(options.inputHeight));
  const norm = options.normalization ?? 'zero-to-one';
  const layout = options.layout ?? 'NCHW';
  const useLetterbox = options.letterbox ?? true;

  let scaleX: number;
  let scaleY: number;
  let padX = 0;
  let padY = 0;
  let contentW = dstW;
  let contentH = dstH;

  if (useLetterbox) {
    const scale = Math.min(dstW / srcW, dstH / srcH);
    contentW = Math.max(1, Math.round(srcW * scale));
    contentH = Math.max(1, Math.round(srcH * scale));
    padX = Math.floor((dstW - contentW) / 2);
    padY = Math.floor((dstH - contentH) / 2);
    scaleX = contentW / srcW;
    scaleY = contentH / srcH;
  } else {
    scaleX = dstW / srcW;
    scaleY = dstH / srcH;
  }

  const pixelCount = dstW * dstH;
  const tensorData = new Float32Array(3 * pixelCount);
  const src = imageData.data;

  const normalizeChannel = (val255: number, c: 0 | 1 | 2): number => {
    if (norm === 'imagenet') {
      return (val255 / 255 - IMAGENET_MEAN[c]) / IMAGENET_STD[c];
    }
    if (norm === 'minus-one-to-one') {
      return val255 / 127.5 - 1;
    }
    return val255 / 255;
  };

  // Precompute neutral pad normalized values (mid-gray 114, standard vision pad)
  const padNorm: [number, number, number] = [
    normalizeChannel(114, 0),
    normalizeChannel(114, 1),
    normalizeChannel(114, 2),
  ];

  const planeG = pixelCount;
  const planeB = pixelCount * 2;

  for (let dy = 0; dy < dstH; dy++) {
    const inY = dy >= padY && dy < padY + contentH;
    const sy  = inY ? Math.min(srcH - 1, Math.max(0, (dy - padY + 0.5) / scaleY - 0.5)) : 0;
    const y0  = Math.floor(sy);
    const y1  = Math.min(srcH - 1, y0 + 1);
    const fy  = sy - y0;
    const wy0 = 1 - fy;

    for (let dx = 0; dx < dstW; dx++) {
      const dstIdx = dy * dstW + dx;
      const inX = dx >= padX && dx < padX + contentW;

      let rNorm: number;
      let gNorm: number;
      let bNorm: number;

      if (!inX || !inY) {
        rNorm = padNorm[0];
        gNorm = padNorm[1];
        bNorm = padNorm[2];
      } else {
        const sx  = Math.min(srcW - 1, Math.max(0, (dx - padX + 0.5) / scaleX - 0.5));
        const x0  = Math.floor(sx);
        const x1  = Math.min(srcW - 1, x0 + 1);
        const fx  = sx - x0;
        const wx0 = 1 - fx;

        const i00 = (y0 * srcW + x0) * 4;
        const i10 = (y0 * srcW + x1) * 4;
        const i01 = (y1 * srcW + x0) * 4;
        const i11 = (y1 * srcW + x1) * 4;

        const w00 = wx0 * wy0;
        const w10 = fx  * wy0;
        const w01 = wx0 * fy;
        const w11 = fx  * fy;

        const r = src[i00]     * w00 + src[i10]     * w10 + src[i01]     * w01 + src[i11]     * w11;
        const g = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
        const b = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;

        rNorm = normalizeChannel(r, 0);
        gNorm = normalizeChannel(g, 1);
        bNorm = normalizeChannel(b, 2);
      }

      if (layout === 'NCHW') {
        tensorData[dstIdx]          = rNorm;
        tensorData[planeG + dstIdx] = gNorm;
        tensorData[planeB + dstIdx] = bNorm;
      } else {
        const base = dstIdx * 3;
        tensorData[base]     = rNorm;
        tensorData[base + 1] = gNorm;
        tensorData[base + 2] = bNorm;
      }
    }
  }

  const dims: [number, number, number, number] =
    layout === 'NCHW' ? [1, 3, dstH, dstW] : [1, dstH, dstW, 3];

  return {
    data: tensorData,
    dims,
    transform: {
      inputWidth:  dstW,
      inputHeight: dstH,
      scaleX,
      scaleY,
      padX,
      padY,
      srcWidth:    srcW,
      srcHeight:   srcH,
    },
  };
}

// ─── 2. Output Mask / Heatmap Postprocessing ──────────────────────────────────

/**
 * Convert ONNX output tensor (`Float32Array | Uint8Array | number[]` + `dims`)
 * into 4 ordered document corners (`topLeft`, `topRight`, `bottomRight`, `bottomLeft`)
 * mapped to `(originalWidth, originalHeight)`.
 */
export function postprocessModelOutputToCorners(
  rawData: ArrayLike<number>,
  dims: readonly number[],
  transform: PreprocessTransform,
  originalWidth: number,
  originalHeight: number,
  options: PostprocessOptions = {},
): PostprocessedQuadResult {
  const task = options.task ?? 'auto';
  const maskThreshold = options.maskThreshold ?? 0.5;

  // Un-letterbox from model input space `[0..inputW, 0..inputH]` → `(originalWidth, originalHeight)`
  const mapInputToOriginal = (pt: Point): Point => {
    const unpaddedX = (pt.x - transform.padX) / (transform.scaleX || 1);
    const unpaddedY = (pt.y - transform.padY) / (transform.scaleY || 1);
    const outX = (unpaddedX / (transform.srcWidth  || 1)) * originalWidth;
    const outY = (unpaddedY / (transform.srcHeight || 1)) * originalHeight;
    return {
      x: Math.max(0, Math.min(originalWidth,  outX)),
      y: Math.max(0, Math.min(originalHeight, outY)),
    };
  };

  // ── Case A: Direct 8-coordinate output ([1, 8], [8], [1, 4, 2], [1, 9]) ────
  const totalLen = rawData.length;
  if (
    totalLen === 8 ||
    totalLen === 9 ||
    (dims.length === 3 && dims[1] === 4 && dims[2] === 2)
  ) {
    return decodeDirectCoordinates(rawData, transform, originalWidth, originalHeight, mapInputToOriginal);
  }

  // ── Case B: 4-channel Keypoint Heatmap ([1, 4, H, W] or [1, H, W, 4]) ──────
  const isNchwKeypoints = dims.length === 4 && dims[1] === 4 && dims[2] >= 8 && dims[3] >= 8;
  const isNhwcKeypoints = dims.length === 4 && dims[3] === 4 && dims[1] >= 8 && dims[2] >= 8;
  if (task === 'keypoints' || (task === 'auto' && (isNchwKeypoints || isNhwcKeypoints))) {
    if (isNchwKeypoints || isNhwcKeypoints) {
      return decodeKeypointHeatmaps(
        rawData,
        dims,
        isNchwKeypoints ? 'NCHW' : 'NHWC',
        transform,
        originalWidth,
        originalHeight,
        mapInputToOriginal,
      );
    }
  }

  // ── Case C: Segmentation Mask ([1, 1, H, W], [1, H, W], [H, W], [1, 2, H, W], [1, H, W, 1/2])
  return decodeSegmentationMask(
    rawData,
    dims,
    maskThreshold,
    transform,
    originalWidth,
    originalHeight,
    mapInputToOriginal,
  );
}

// ─── Decoders ─────────────────────────────────────────────────────────────────

function decodeDirectCoordinates(
  rawData: ArrayLike<number>,
  transform: PreprocessTransform,
  origW: number,
  origH: number,
  mapInputToOriginal: (pt: Point) => Point,
): PostprocessedQuadResult {
  // Determine if coordinates are normalized [0..1] or in model pixel space [0..inputW]
  let maxCoord = 0;
  for (let i = 0; i < 8; i++) {
    const v = Math.abs(Number(rawData[i]));
    if (v > maxCoord) maxCoord = v;
  }
  const isNormalized = maxCoord <= 1.5;

  const rawPts: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const rx = Number(rawData[i * 2]);
    const ry = Number(rawData[i * 2 + 1]);
    if (!isFinite(rx) || !isFinite(ry)) return emptyQuad();
    const inPt: Point = isNormalized
      ? { x: rx * transform.inputWidth, y: ry * transform.inputHeight }
      : { x: rx, y: ry };
    rawPts.push(mapInputToOriginal(inPt));
  }

  const ordered = orderQuadCorners(rawPts);
  if (!isValidConvexDocumentQuad(ordered, origW, origH)) return emptyQuad();

  let conf = 0.82;
  if (rawData.length === 9) {
    const rawScore = Number(rawData[8]);
    conf = rawScore >= 0 && rawScore <= 1 ? rawScore : sigmoid(rawScore);
  }

  return buildQuadResult(ordered, conf);
}

function decodeKeypointHeatmaps(
  rawData: ArrayLike<number>,
  dims: readonly number[],
  layout: TensorLayout,
  transform: PreprocessTransform,
  origW: number,
  origH: number,
  mapInputToOriginal: (pt: Point) => Point,
): PostprocessedQuadResult {
  const hmH = layout === 'NCHW' ? dims[2] : dims[1];
  const hmW = layout === 'NCHW' ? dims[3] : dims[2];
  const planeSize = hmW * hmH;

  // Detect whether values are raw logits (outside [0, 1]) or probabilities
  let needsSigmoid = false;
  for (let i = 0; i < Math.min(rawData.length, 128); i++) {
    const v = Number(rawData[i]);
    if (v < -0.01 || v > 1.01) {
      needsSigmoid = true;
      break;
    }
  }

  const getVal = (ch: number, y: number, x: number): number => {
    const idx = layout === 'NCHW'
      ? ch * planeSize + y * hmW + x
      : (y * hmW + x) * 4 + ch;
    const raw = Number(rawData[idx]);
    return needsSigmoid ? sigmoid(raw) : Math.max(0, Math.min(1, raw));
  };

  const rawCorners: Point[] = [];
  let sumPeakConf = 0;

  for (let ch = 0; ch < 4; ch++) {
    let bestVal = -1;
    let bestX = 0;
    let bestY = 0;

    for (let y = 0; y < hmH; y++) {
      for (let x = 0; x < hmW; x++) {
        const v = getVal(ch, y, x);
        if (v > bestVal) {
          bestVal = v;
          bestX = x;
          bestY = y;
        }
      }
    }

    if (bestVal < 0.15) return emptyQuad();

    // 3×3 sub-pixel weighted centroid refinement around peak
    let wSum = 0;
    let cx = 0;
    let cy = 0;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = bestY + dy;
      if (ny < 0 || ny >= hmH) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = bestX + dx;
        if (nx < 0 || nx >= hmW) continue;
        const w = Math.pow(Math.max(0, getVal(ch, ny, nx)), 2);
        wSum += w;
        cx += nx * w;
        cy += ny * w;
      }
    }

    const subX = wSum > 1e-6 ? cx / wSum : bestX;
    const subY = wSum > 1e-6 ? cy / wSum : bestY;

    // Scale from heatmap grid `[0..hmW, 0..hmH]` → model input space → original space
    const inX = ((subX + 0.5) / hmW) * transform.inputWidth;
    const inY = ((subY + 0.5) / hmH) * transform.inputHeight;
    rawCorners.push(mapInputToOriginal({ x: inX, y: inY }));
    sumPeakConf += bestVal;
  }

  const ordered = orderQuadCorners(rawCorners);
  if (!isValidConvexDocumentQuad(ordered, origW, origH)) return emptyQuad();

  const confidence = Math.max(0, Math.min(1, sumPeakConf / 4));
  return buildQuadResult(ordered, confidence);
}

function decodeSegmentationMask(
  rawData: ArrayLike<number>,
  dims: readonly number[],
  threshold: number,
  transform: PreprocessTransform,
  origW: number,
  origH: number,
  mapInputToOriginal: (pt: Point) => Point,
): PostprocessedQuadResult {
  // Resolve mask spatial shape (hmH, hmW) and channel format
  let hmH = 0;
  let hmW = 0;
  let channels = 1;
  let layout: TensorLayout = 'NCHW';

  if (dims.length === 4) {
    if (dims[1] === 1 || dims[1] === 2) {
      channels = dims[1];
      hmH = dims[2];
      hmW = dims[3];
      layout = 'NCHW';
    } else if (dims[3] === 1 || dims[3] === 2) {
      channels = dims[3];
      hmH = dims[1];
      hmW = dims[2];
      layout = 'NHWC';
    }
  } else if (dims.length === 3) {
    if (dims[0] === 1 || dims[0] === 2) {
      channels = dims[0];
      hmH = dims[1];
      hmW = dims[2];
      layout = 'NCHW';
    } else if (dims[2] === 1 || dims[2] === 2) {
      channels = dims[2];
      hmH = dims[0];
      hmW = dims[1];
      layout = 'NHWC';
    }
  } else if (dims.length === 2) {
    hmH = dims[0];
    hmW = dims[1];
    channels = 1;
  }

  if (hmH < 8 || hmW < 8) return emptyQuad();
  const planeSize = hmH * hmW;

  // Build foreground probability map in [0, 1]
  const prob = new Float32Array(planeSize);
  if (channels === 2) {
    for (let i = 0; i < planeSize; i++) {
      const bg = Number(layout === 'NCHW' ? rawData[i] : rawData[i * 2]);
      const fg = Number(layout === 'NCHW' ? rawData[planeSize + i] : rawData[i * 2 + 1]);
      // Numerically stable 2-class softmax
      const mx = Math.max(bg, fg);
      const eBg = Math.exp(bg - mx);
      const eFg = Math.exp(fg - mx);
      prob[i] = eFg / (eBg + eFg);
    }
  } else {
    let needsSigmoid = false;
    for (let i = 0; i < Math.min(planeSize, 256); i++) {
      const v = Number(rawData[i]);
      if (v < -0.01 || v > 1.01) {
        needsSigmoid = true;
        break;
      }
    }
    for (let i = 0; i < planeSize; i++) {
      const v = Number(rawData[i]);
      prob[i] = needsSigmoid ? sigmoid(v) : Math.max(0, Math.min(1, v));
    }
  }

  // Binarize + 3×3 morphological closing to heal tiny mask pinholes
  const rawMask = new Uint8Array(planeSize);
  for (let i = 0; i < planeSize; i++) {
    rawMask[i] = prob[i] >= threshold ? 1 : 0;
  }
  const closedMask = binaryClose3x3(rawMask, hmW, hmH);

  // Extract largest 4-connected foreground component (ignores small background blobs)
  const largest = extractLargestComponent(closedMask, hmW, hmH);
  if (!largest || largest.area < planeSize * 0.04) return emptyQuad();

  const { mask: compMask, area: compArea } = largest;

  // Collect boundary pixels of largest component
  const boundaryPts: Point[] = [];
  let probSum = 0;
  for (let y = 0; y < hmH; y++) {
    const row = y * hmW;
    for (let x = 0; x < hmW; x++) {
      const idx = row + x;
      if (!compMask[idx]) continue;
      probSum += prob[idx];
      const isBorder =
        x === 0 || x === hmW - 1 || y === 0 || y === hmH - 1 ||
        !compMask[idx - 1] || !compMask[idx + 1] ||
        !compMask[idx - hmW] || !compMask[idx + hmW];
      if (isBorder) {
        boundaryPts.push({ x, y });
      }
    }
  }

  if (boundaryPts.length < 12) return emptyQuad();

  // Compute convex hull of boundary points (Monotone Chain, O(N log N))
  const hull = convexHull(boundaryPts);
  if (hull.length < 4) return emptyQuad();

  // Simplify convex hull / select optimal maximum-area 4-corner inscribed quadrilateral
  const maskCorners = fitBestFourCornersFromHull(hull);
  if (!maskCorners) return emptyQuad();

  // Check rectangularity: quad area vs component mask area IoU similarity
  const hullQuadArea = polygonArea(maskCorners);
  const fillRatio = Math.min(compArea, hullQuadArea) / Math.max(1, Math.max(compArea, hullQuadArea));
  if (fillRatio < 0.62) return emptyQuad();

  // Map mask grid coordinates → input tensor space → original frame coordinates
  const scaledPts = maskCorners.map(pt =>
    mapInputToOriginal({
      x: ((pt.x + 0.5) / hmW) * transform.inputWidth,
      y: ((pt.y + 0.5) / hmH) * transform.inputHeight,
    }),
  );

  const ordered = orderQuadCorners(scaledPts);
  if (!isValidConvexDocumentQuad(ordered, origW, origH)) return emptyQuad();

  const meanInteriorProb = probSum / compArea;
  const confidence = Math.max(0, Math.min(1, meanInteriorProb * 0.65 + fillRatio * 0.35));

  return buildQuadResult(ordered, confidence);
}

// ─── Geometry & Mask Helpers ──────────────────────────────────────────────────

/**
 * Canonically order 4 quadrilateral points as `[topLeft, topRight, bottomRight, bottomLeft]`.
 * Sorts around centroid first to guarantee a non-self-intersecting cycle, then rotates
 * the cycle so index 0 is `topLeft` (minimum `x + y`).
 */
export function orderQuadCorners(pts: Point[]): [Point, Point, Point, Point] {
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;

  // Sort clockwise in image coordinates (y downwards: atan2 increases clockwise)
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );

  // Find top-left (smallest x + y)
  let tlIdx = 0;
  let minSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const s = sorted[i].x + sorted[i].y;
    if (s < minSum) {
      minSum = s;
      tlIdx = i;
    }
  }

  const ordered: [Point, Point, Point, Point] = [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ];

  // Ensure clockwise orientation: TL -> TR -> BR -> BL (so ordered[1] is topRight, not bottomLeft)
  const cross =
    (ordered[1].x - ordered[0].x) * (ordered[3].y - ordered[0].y) -
    (ordered[1].y - ordered[0].y) * (ordered[3].x - ordered[0].x);
  if (cross < 0) {
    return [ordered[0], ordered[3], ordered[2], ordered[1]];
  }
  return ordered;
}

function isValidConvexDocumentQuad(
  pts: [Point, Point, Point, Point],
  W: number,
  H: number,
): boolean {
  const frameArea = W * H;
  if (frameArea <= 0) return false;

  const area = polygonArea(pts);
  if (area < frameArea * 0.04 || area > frameArea * 0.96) return false;

  // Strict convexity & interior angle check (~45°..135°)
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const prev = pts[(i + 3) % 4];
    const curr = pts[i];
    const next = pts[(i + 1) % 4];

    const v1x = prev.x - curr.x, v1y = prev.y - curr.y;
    const v2x = next.x - curr.x, v2y = next.y - curr.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 8 || l2 < 8) return false;

    const cross = (curr.x - prev.x) * (next.y - curr.y) - (curr.y - prev.y) * (next.x - curr.x);
    if (Math.abs(cross) < 1e-3) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;

    const cos = Math.abs((v1x * v2x + v1y * v2y) / (l1 * l2));
    if (cos > 0.72) return false;
  }

  return true;
}

function polygonArea(pts: Point[]): number {
  let area = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
  }
  return Math.abs(area) / 2;
}

function convexHull(points: Point[]): Point[] {
  const pts = [...points].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  if (pts.length <= 3) return pts;

  const cross = (o: Point, a: Point, b: Point) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

/**
 * Find the maximum-area 4-vertex quadrilateral from a convex hull.
 * Downsamples dense hulls to ≤36 vertices first so maximum-area search is fast (<0.2ms)
 * and immune to rounded segmentation corners.
 */
function fitBestFourCornersFromHull(hull: Point[]): [Point, Point, Point, Point] | null {
  if (hull.length < 4) return null;
  if (hull.length === 4) return [hull[0], hull[1], hull[2], hull[3]];

  let ring = hull;
  if (ring.length > 32) {
    const step = ring.length / 32;
    const sampled: Point[] = [];
    for (let i = 0; i < 32; i++) {
      sampled.push(ring[Math.floor(i * step)]);
    }
    ring = sampled;
  }

  const n = ring.length;
  let bestArea = -1;
  let bestQuad: [Point, Point, Point, Point] | null = null;

  for (let a = 0; a < n - 3; a++) {
    for (let b = a + 1; b < n - 2; b++) {
      for (let c = b + 1; c < n - 1; c++) {
        for (let d = c + 1; d < n; d++) {
          const quad: [Point, Point, Point, Point] = [ring[a], ring[b], ring[c], ring[d]];
          const area = polygonArea(quad);
          if (area > bestArea) {
            bestArea = area;
            bestQuad = quad;
          }
        }
      }
    }
  }

  return bestQuad;
}

function binaryClose3x3(mask: Uint8Array, w: number, h: number): Uint8Array {
  const dil = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let dy = -1; dy <= 1 && !v; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx >= 0 && nx < w && mask[ny * w + nx]) { v = 1; break; }
        }
      }
      dil[y * w + x] = v;
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 1;
      for (let dy = -1; dy <= 1 && v; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx >= 0 && nx < w && !dil[ny * w + nx]) { v = 0; break; }
        }
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

function extractLargestComponent(
  mask: Uint8Array,
  w: number,
  h: number,
): { mask: Uint8Array; area: number } | null {
  const len = w * h;
  const labels = new Int32Array(len);
  const queue  = new Int32Array(len);
  let currentLabel = 0;
  let bestLabel = 0;
  let bestArea  = 0;

  for (let i = 0; i < len; i++) {
    if (!mask[i] || labels[i] !== 0) continue;
    currentLabel++;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    labels[i] = currentLabel;
    let area = 0;

    while (head < tail) {
      const curr = queue[head++];
      area++;
      const x = curr % w;
      const y = (curr - x) / w;

      if (x > 0     && mask[curr - 1] && labels[curr - 1] === 0) { labels[curr - 1] = currentLabel; queue[tail++] = curr - 1; }
      if (x < w - 1 && mask[curr + 1] && labels[curr + 1] === 0) { labels[curr + 1] = currentLabel; queue[tail++] = curr + 1; }
      if (y > 0     && mask[curr - w] && labels[curr - w] === 0) { labels[curr - w] = currentLabel; queue[tail++] = curr - w; }
      if (y < h - 1 && mask[curr + w] && labels[curr + w] === 0) { labels[curr + w] = currentLabel; queue[tail++] = curr + w; }
    }

    if (area > bestArea) {
      bestArea  = area;
      bestLabel = currentLabel;
    }
  }

  if (bestLabel === 0) return null;

  const comp = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    if (labels[i] === bestLabel) comp[i] = 1;
  }
  return { mask: comp, area: bestArea };
}

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

function emptyQuad(): PostprocessedQuadResult {
  return { corners: null, orderedPoints: null, confidence: 0 };
}

function buildQuadResult(
  ordered: [Point, Point, Point, Point],
  confidence: number,
): PostprocessedQuadResult {
  return {
    orderedPoints: ordered,
    corners: {
      topLeft:     ordered[0],
      topRight:    ordered[1],
      bottomRight: ordered[2],
      bottomLeft:  ordered[3],
    },
    confidence,
  };
}
