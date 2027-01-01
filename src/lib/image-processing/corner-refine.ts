/**
 * corner-refine.ts
 *
 * Sub-pixel edge refinement for a detected document quad.
 *
 * Detectors work on a ~560 px proxy, so every corner carries a few proxy pixels
 * of error multiplied by the up-scale factor (5–6× for an 8 MP photo). This step
 * re-measures each side on a higher-resolution copy:
 *
 *   1. Sample points along each side (away from the corners).
 *   2. At each point, scan a short profile along the side's normal and take the
 *      position of the strongest brightness step.
 *   3. Fit a straight line to those points (total least squares, outlier pass).
 *   4. New corners = intersections of adjacent fitted lines.
 *
 * The search band is small (±2.5 % of the diagonal), so refinement only moves an
 * edge onto the nearest real step; it never jumps to a different edge. Any side
 * whose fit is weak or rotated too far keeps its original line, and any corner
 * that would move outside the band keeps its original position.
 *
 * Pure JS, no OpenCV needed.
 */

import type { CropRegion, Point } from '@/types';

/** Long side of the working copy. Fine enough for ~1 px accuracy at 8 MP / 5. */
const WORK_MAX_DIM = 1600;
const SAMPLES_PER_SIDE = 48;

interface Line { px: number; py: number; dx: number; dy: number } // point + unit direction

function toGray(img: ImageData): Float32Array {
  const { data, width: w, height: h } = img;
  const g = new Float32Array(w * h);
  for (let i = 0, p = 0; p < g.length; i += 4, p++) g[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  // 3×3 box smoothing so sensor noise does not win the gradient search
  const out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const k = y * w + x;
      out[k] = (g[k - w - 1] + g[k - w] + g[k - w + 1] + g[k - 1] + g[k] + g[k + 1] + g[k + w - 1] + g[k + w] + g[k + w + 1]) / 9;
    }
  }
  return out;
}

function sample(g: Float32Array, w: number, h: number, x: number, y: number): number {
  if (x < 1 || y < 1 || x >= w - 2 || y >= h - 2) return NaN;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, k = y0 * w + x0;
  return (g[k] * (1 - fx) + g[k + 1] * fx) * (1 - fy) + (g[k + w] * (1 - fx) + g[k + w + 1] * fx) * fy;
}

function fitLine(pts: Array<{ x: number; y: number; w: number }>): Line | null {
  let sw = 0, mx = 0, my = 0;
  for (const p of pts) { sw += p.w; mx += p.x * p.w; my += p.y * p.w; }
  if (sw <= 0) return null;
  mx /= sw; my /= sw;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) { const dx = p.x - mx, dy = p.y - my; sxx += p.w * dx * dx; syy += p.w * dy * dy; sxy += p.w * dx * dy; }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy); // principal direction
  return { px: mx, py: my, dx: Math.cos(theta), dy: Math.sin(theta) };
}

const distToLine = (l: Line, x: number, y: number) => Math.abs((x - l.px) * l.dy - (y - l.py) * l.dx);

function intersect(a: Line, b: Line): Point | null {
  const den = a.dx * b.dy - a.dy * b.dx;
  if (Math.abs(den) < 1e-6) return null;
  const t = ((b.px - a.px) * b.dy - (b.py - a.py) * b.dx) / den;
  return { x: a.px + a.dx * t, y: a.py + a.dy * t };
}

/**
 * Refine `crop` (in `img` pixel coordinates). Returns a new CropRegion in the
 * same coordinate space; returns the input unchanged if nothing could be improved.
 */
export function refineQuadOnImageData(img: ImageData, crop: CropRegion, scale = 1): CropRegion {
  const w = img.width, h = img.height;
  const g = toGray(img);
  const corners = [crop.topLeft, crop.topRight, crop.bottomRight, crop.bottomLeft].map((p) => ({ x: p.x * scale, y: p.y * scale }));
  const cx = corners.reduce((s, p) => s + p.x, 0) / 4;
  const cy = corners.reduce((s, p) => s + p.y, 0) / 4;
  const band = Math.max(6, Math.hypot(w, h) * 0.025);

  const lines: Array<Line> = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const orig: Line = { px: a.x, py: a.y, dx: (b.x - a.x) / (len || 1), dy: (b.y - a.y) / (len || 1) };
    if (len < 20) { lines.push(orig); continue; }
    // Outward normal
    let nx = -orig.dy, ny = orig.dx;
    const mxs = (a.x + b.x) / 2, mys = (a.y + b.y) / 2;
    if ((mxs - cx) * nx + (mys - cy) * ny < 0) { nx = -nx; ny = -ny; }

    const found: Array<{ x: number; y: number; w: number; s: number }> = [];
    for (let j = 0; j < SAMPLES_PER_SIDE; j++) {
      const t = 0.1 + 0.8 * (j / (SAMPLES_PER_SIDE - 1));
      const sx = a.x + (b.x - a.x) * t, sy = a.y + (b.y - a.y) * t;
      // Step response: mean of 4 px inside minus mean of 4 px outside. Averaging
      // suppresses thin texture lines (wood grain) that a 2-point difference picks up.
      const prof: Array<{ d: number; grad: number }> = [];
      let maxAbs = 0;
      for (let d = -band; d <= band; d += 1) {
        let inS = 0, outS = 0, ok = true;
        for (let k = 1; k <= 4 && ok; k++) {
          const vi = sample(g, w, h, sx + nx * (d - k), sy + ny * (d - k));
          const vo = sample(g, w, h, sx + nx * (d + k), sy + ny * (d + k));
          if (Number.isNaN(vi) || Number.isNaN(vo)) ok = false; else { inS += vi; outS += vo; }
        }
        if (!ok) continue;
        const grad = (inS - outS) / 4;
        prof.push({ d, grad });
        if (Math.abs(grad) > maxAbs) maxAbs = Math.abs(grad);
      }
      if (maxAbs < 8) continue;
      // Outermost strong local maximum: the paper boundary lies outside printed
      // borders/bands, which also produce strong steps just inside the edge.
      let pick: { d: number; grad: number } | null = null;
      for (let q = 1; q < prof.length - 1; q++) {
        const a0 = Math.abs(prof[q].grad);
        if (a0 < maxAbs * 0.6 || a0 < Math.abs(prof[q - 1].grad) || a0 < Math.abs(prof[q + 1].grad)) continue;
        if (!pick || prof[q].d > pick.d) pick = prof[q];
      }
      if (pick) found.push({ x: sx + nx * pick.d, y: sy + ny * pick.d, w: Math.abs(pick.grad), s: Math.sign(pick.grad) });
    }
    // Keep the dominant polarity (paper brighter or darker than the background)
    const pos = found.filter((p) => p.s > 0), neg = found.filter((p) => p.s < 0);
    let pts = pos.length >= neg.length ? pos : neg;
    if (pts.length < SAMPLES_PER_SIDE * 0.4) { lines.push(orig); continue; }

    let line = fitLine(pts);
    for (let pass = 0; pass < 2 && line; pass++) {
      const tol = Math.max(1.5, band * 0.15);
      const l: Line = line;
      const inl = pts.filter((p) => distToLine(l, p.x, p.y) <= tol * (pass === 0 ? 2 : 1));
      if (inl.length < SAMPLES_PER_SIDE * 0.35) { line = null; break; }
      pts = inl;
      line = fitLine(pts);
    }
    if (!line) { lines.push(orig); continue; }
    // Reject a fit rotated more than ~6° from the detected side
    const cos = Math.abs(line.dx * orig.dx + line.dy * orig.dy);
    lines.push(cos < Math.cos((6 * Math.PI) / 180) ? orig : line);
  }

  const out: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const p = intersect(lines[(i + 3) % 4], lines[i]);
    const o = corners[i];
    out.push(p && Math.hypot(p.x - o.x, p.y - o.y) <= band * 1.5 ? p : o);
  }
  const back = (p: Point) => ({ x: Math.min(w / scale, Math.max(0, p.x / scale)), y: Math.min(h / scale, Math.max(0, p.y / scale)) });
  return { topLeft: back(out[0]), topRight: back(out[1]), bottomRight: back(out[2]), bottomLeft: back(out[3]) };
}

/** Load `dataUrl`, downscale to ≤1600 px, refine `crop` (original image coordinates). */
export async function refineCropRegion(dataUrl: string, crop: CropRegion): Promise<CropRegion> {
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('load')); img.src = dataUrl; });
    const scale = Math.min(1, WORK_MAX_DIM / Math.max(img.naturalWidth, img.naturalHeight));
    const cw = Math.round(img.naturalWidth * scale), ch = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = cw; canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return crop;
    ctx.drawImage(img, 0, 0, cw, ch);
    const data = ctx.getImageData(0, 0, cw, ch);
    // Second pass starts from corners that are already closer, so edges that were
    // outside the first search band can be reached.
    return refineQuadOnImageData(data, refineQuadOnImageData(data, crop, scale), scale);
  } catch {
    return crop;
  }
}
