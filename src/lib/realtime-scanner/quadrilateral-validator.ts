/**
 * quadrilateral-validator.ts
 *
 * Additional geometry validation applied to a detected quadrilateral before
 * it is accepted as a valid document boundary.
 *
 * These checks run AFTER the detection pipeline and are designed to filter
 * false positives that the core algorithm can still produce.
 */

import type { CropRegion, Point } from '@/types';

// ─── Shared thresholds ────────────────────────────────────────────────────────

/** Minimum quad area as a fraction of the frame. Small receipts must pass. */
export const MIN_QUAD_AREA_RATIO = 0.03;
/** Maximum |cos| of any interior angle (0.50 = 60°..120°); crumpled paper is not a perfect rectangle. */
export const MAX_QUAD_ANGLE_COS = 0.50;

// ─── Cross product sign ───────────────────────────────────────────────────────

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Full validation suite for a detected quadrilateral.
 *
 * @param region   The detected CropRegion in full-video pixel coordinates.
 * @param videoW   Video stream width in pixels.
 * @param videoH   Video stream height in pixels.
 * @returns        `true` if the region passes all validation checks.
 */
export function validateQuadrilateral(
  region: CropRegion,
  videoW: number,
  videoH: number,
): boolean {
  const pts: Point[] = [
    region.topLeft,
    region.topRight,
    region.bottomRight,
    region.bottomLeft,
  ];

  // 1. All four corners must be finite numbers
  for (const p of pts) {
    if (!isFinite(p.x) || !isFinite(p.y)) return false;
  }

  // 2. No two corners collapse to the same position (degenerate quad)
  for (let i = 0; i < 4; i++) {
    for (let j = i + 1; j < 4; j++) {
      if (Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) < 5) return false;
    }
  }

  // 3. The polygon must be convex (no crossing edges)
  if (!isConvex(pts)) return false;

  // 4. No side has zero or near-zero length
  for (let i = 0; i < 4; i++) {
    const a = pts[i], b = pts[(i + 1) % 4];
    if (Math.hypot(b.x - a.x, b.y - a.y) < 10) return false;
  }

  // 5. Area must be between MIN_QUAD_AREA_RATIO and 90% of the frame (allows small receipts & ID cards)
  const area = quadArea(pts);
  const frameArea = videoW * videoH;
  if (area < frameArea * MIN_QUAD_AREA_RATIO || area > frameArea * 0.90) return false;

  // 6. Aspect ratio & opposite-side perspective foreshortening must be sane
  const topW    = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  const bottomW = Math.hypot(pts[2].x - pts[3].x, pts[2].y - pts[3].y);
  const leftH   = Math.hypot(pts[3].x - pts[0].x, pts[3].y - pts[0].y);
  const rightH  = Math.hypot(pts[2].x - pts[1].x, pts[2].y - pts[1].y);

  const widthRatio  = Math.max(topW, bottomW) / Math.max(1, Math.min(topW, bottomW));
  const heightRatio = Math.max(leftH, rightH) / Math.max(1, Math.min(leftH, rightH));
  if (widthRatio > 2.8 || heightRatio > 2.8) return false;

  const avgW    = (topW + bottomW) / 2;
  const avgH    = (leftH + rightH) / 2;
  const ar = avgW / avgH;
  if (ar < 1 / 3.2 || ar > 3.2) return false;

  // 7. Interior angles must be reasonably close to 90° (within 60°..120°)
  if (maxInteriorAngleCosine(pts) > MAX_QUAD_ANGLE_COS) return false;

  // 8. No corner is glued to the frame boundary (not the camera viewport edge itself)
  const margin = Math.min(videoW, videoH) * 0.01;
  for (const p of pts) {
    if (p.x < margin || p.y < margin || p.x > videoW - margin || p.y > videoH - margin) {
      return false;
    }
  }

  return true;
}

/**
 * Additive confidence adjustment based on where a quad sits in the frame.
 *
 * - Bonus (up to +0.08) when the centroid is near the frame centre.
 * - Penalty (up to -0.30) when the centroid lies in the top or bottom 25% of
 *   the frame. This is where laptop keyboard rows and other background clutter
 *   appear, while a document the user is aiming at sits near the centre.
 * - Small penalty (up to -0.06) when the bounding box hugs the top or bottom edge.
 *   This stays small so a large document that fills the frame is not rejected.
 *
 * @returns A value in roughly [-0.36, +0.08] to add to the base confidence.
 */
export function positionAdjustment(pts: Point[], frameW: number, frameH: number): number {
  if (pts.length === 0 || frameW <= 0 || frameH <= 0) return 0;

  let cx = 0, cy = 0, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    cx += p.x;
    cy += p.y;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  cx /= pts.length;
  cy /= pts.length;

  const dx = (cx - frameW / 2) / (frameW / 2);
  const dy = (cy - frameH / 2) / (frameH / 2);
  const dist = Math.min(1, Math.hypot(dx, dy) / Math.SQRT2);
  const centerBonus = 0.08 * (1 - dist);

  const ZONE = 0.25;
  const cyN = cy / frameH;
  let centroidPenalty = 0;
  if (cyN < ZONE) centroidPenalty = 0.30 * ((ZONE - cyN) / ZONE);
  else if (cyN > 1 - ZONE) centroidPenalty = 0.30 * ((cyN - (1 - ZONE)) / ZONE);

  const HUG = 0.08;
  const topHug    = Math.max(0, (HUG - minY / frameH) / HUG);
  const bottomHug = Math.max(0, (HUG - (1 - maxY / frameH)) / HUG);
  const hugPenalty = 0.06 * Math.max(topHug, bottomHug);

  return centerBonus - centroidPenalty - hugPenalty;
}

/**
 * Maximum |cos(theta)| across the 4 interior angles of a quadrilateral.
 * Returns 0 for a perfect rectangle (all angles 90°).
 */
export function maxInteriorAngleCosine(pts: Point[]): number {
  let maxCos = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i + n - 1) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-3 || l2 < 1e-3) return 1;
    const cos = Math.abs((v1x * v2x + v1y * v2y) / (l1 * l2));
    if (cos > maxCos) maxCos = cos;
  }
  return maxCos;
}

/**
 * Compute signed area of an arbitrary polygon via shoelace formula.
 */
function quadArea(pts: Point[]): number {
  let area = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
  }
  return Math.abs(area) / 2;
}

/**
 * Returns true if the polygon is strictly convex.
 * Uses cross-product sign consistency.
 */
function isConvex(pts: Point[]): boolean {
  const n = pts.length;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n], c = pts[(i + 2) % n];
    const c2 = cross(a, b, c);
    if (Math.abs(c2) < 1e-6) continue; // collinear — allow
    const s = c2 > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

/**
 * Scale a CropRegion from one coordinate space to another.
 *
 * @param region   Source region in `fromW × fromH` coordinate space.
 * @param fromW    Source width.
 * @param fromH    Source height.
 * @param toW      Destination width.
 * @param toH      Destination height.
 */
export function scaleCropRegion(
  region: CropRegion,
  fromW: number,
  fromH: number,
  toW: number,
  toH: number,
): CropRegion {
  const sx = toW / fromW;
  const sy = toH / fromH;
  return {
    topLeft:     { x: region.topLeft.x     * sx, y: region.topLeft.y     * sy },
    topRight:    { x: region.topRight.x    * sx, y: region.topRight.y    * sy },
    bottomRight: { x: region.bottomRight.x * sx, y: region.bottomRight.y * sy },
    bottomLeft:  { x: region.bottomLeft.x  * sx, y: region.bottomLeft.y  * sy },
  };
}

/**
 * Compute the centroid of a CropRegion.
 */
export function quadCentroid(region: CropRegion): Point {
  const pts = [region.topLeft, region.topRight, region.bottomRight, region.bottomLeft];
  return {
    x: pts.reduce((s, p) => s + p.x, 0) / 4,
    y: pts.reduce((s, p) => s + p.y, 0) / 4,
  };
}

/**
 * Compute the area of a CropRegion.
 */
export function cropRegionArea(region: CropRegion): number {
  return quadArea([region.topLeft, region.topRight, region.bottomRight, region.bottomLeft]);
}
