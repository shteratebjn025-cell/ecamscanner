/**
 * Image Enhancement Engine — v3.0
 *
 * Provides:
 * - Background Illumination Normalization (Division Normalization):
 *   Estimates local paper illumination via morphological dilation (to suppress
 *   foreground text strokes and prevent halos) + median/large-kernel Gaussian blur,
 *   then divides the original image by the illumination map so phone/hand shadows
 *   disappear and paper becomes clean white while preserving crisp text edges.
 *   Uses OpenCV.js WASM (with strict `try/finally` `.delete()`) when ready,
 *   with an identical O(N) pure-JS separable max-dilate + Gaussian fallback.
 * - Lightweight Auto-Deskew:
 *   Detects small residual text-line tilt (±0.3°..±7°) after perspective/homography
 *   correction via Hough baselines + horizontal projection profile variance, and
 *   rotates cleanly with replicated paper borders.
 * - Brightness, Contrast, Saturation, Sharpness (Unsharp Mask), Denoise, CLAHE.
 */

import type { EnhancementSettings } from '@/types';
import { isOpenCVReadyMainThread } from './opencv-full-detector';

// ─── Public entry point ───────────────────────────────────────────────────────

/**
 * Apply all enhancement settings to an image data URL.
 * Returns a new data URL.
 */
export function applyEnhancement(
  imageDataUrl: string,
  settings: EnhancementSettings,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const { naturalWidth: w, naturalHeight: h } = img;
        const canvas = document.createElement('canvas');
        canvas.width  = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0);

        let imageData = ctx.getImageData(0, 0, w, h);

        // Optional lightweight Auto-Deskew before tonal adjustments
        if (settings.autoDeskew) {
          imageData = autoDeskewImageData(imageData, 7).imageData;
        }

        // Apply in order: shadow (division normalization) → brightness → contrast → saturation → denoise → sharpen
        if (settings.shadowReduction > 0) imageData = applyShadowReduction(imageData, settings.shadowReduction);
        if (settings.brightness !== 0)    imageData = applyBrightness(imageData, settings.brightness);
        if (settings.contrast   !== 0)    imageData = applyContrast(imageData, settings.contrast);
        if (settings.saturation !== 0)    imageData = applySaturation(imageData, settings.saturation);
        if (settings.denoise    > 0)      imageData = applyDenoise(imageData, settings.denoise);
        if (settings.sharpness  > 0)      imageData = applySharpness(imageData, w, h, settings.sharpness);

        ctx.putImageData(imageData, 0, 0);
        resolve(canvas.toDataURL('image/jpeg', 0.93));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Enhancement: image load failed'));
    img.src = imageDataUrl;
  });
}

// ─── Background Illumination Normalization (Division Normalization) ───────────

export interface DivisionNormalizeOptions {
  /** Blend factor in [0, 1]. 1.0 = full background whitening, <1 = partial blend. */
  strength?: number;
  /**
   * Normalized values above `whiteKnee` (e.g. 228..236) smoothly snap toward 255
   * so residual paper grain/shadow texture becomes pure clean white without
   * clipping anti-aliased text edges. Set to 255 to disable soft knee.
   */
  whiteKnee?: number;
  /**
   * Relative scale multiplier for the large Gaussian illumination kernel.
   * Default 1.0 (~18% of min image dimension).
   */
  kernelScale?: number;
  /**
   * Maximum per-pixel division gain to avoid amplifying sensor noise inside
   * dark photos or thick black fills. Default 3.8.
   */
  maxGain?: number;
}

/**
 * CamScanner-style Division Illumination Normalization:
 * 1. Morphological dilation (`max` filter) removes dark ink/text strokes from
 *    the background model so dense paragraphs do not create bright halos.
 * 2. Median filter + large-kernel Gaussian blur estimates smooth illumination
 *    and shadow gradients across the page (also neutralizing warm/cool color casts).
 * 3. Per-channel division `norm = (src / bg) * 255` flattens uneven lighting
 *    and removes phone/hand shadows while keeping text strokes sharp.
 */
export function divisionIlluminationNormalize(
  src: ImageData,
  options: DivisionNormalizeOptions = {},
): ImageData {
  const w = src.width;
  const h = src.height;
  const strength    = Math.max(0, Math.min(1, options.strength ?? 1.0));
  const whiteKnee   = options.whiteKnee   ?? 230;
  const kernelScale = options.kernelScale ?? 1.0;
  const maxGain     = options.maxGain     ?? 3.8;

  if (strength <= 0 || w < 4 || h < 4) {
    return mkImageData(new Uint8ClampedArray(src.data), w, h);
  }

  // Estimate 3-channel RGB background illumination map (length = w * h * 3)
  let bgRGB: Uint8Array | null = null;
  if (isOpenCVReadyMainThread()) {
    bgRGB = estimateIlluminationOpenCV(src, kernelScale);
  }
  if (!bgRGB) {
    bgRGB = estimateIlluminationPureJS(src, kernelScale);
  }

  const srcData = src.data;
  const out     = new Uint8ClampedArray(srcData.length);
  const kneeSpan = Math.max(1, 255 - whiteKnee);

  for (let i = 0, p = 0; i < srcData.length; i += 4, p += 3) {
    for (let c = 0; c < 3; c++) {
      const orig = srcData[i + c];
      // Floor background at 24 and cap division gain at maxGain to protect dark areas
      const bg   = Math.max(24, bgRGB[p + c]);
      const gain = Math.min(maxGain, 255 / bg);
      let norm   = orig * gain;

      // Smooth paper-white knee: lifts faint normalized paper grain [whiteKnee..255] -> 255
      if (norm > whiteKnee && whiteKnee < 255) {
        const t = Math.min(1, (norm - whiteKnee) / kneeSpan);
        // Smoothstep curve towards pure white (255)
        const smooth = t * t * (3 - 2 * t);
        norm = norm + (255 - norm) * smooth * 0.85;
      }

      const blended = orig + (norm - orig) * strength;
      out[i + c] = clamp255(Math.round(blended));
    }
    out[i + 3] = srcData[i + 3];
  }

  return mkImageData(out, w, h);
}

/**
 * OpenCV.js WASM illumination estimator:
 * `RGBA->RGB` → `dilate` (erases dark ink) → downsample (`INTER_AREA`) →
 * `medianBlur(5)` + large `GaussianBlur` → upsample (`INTER_LINEAR`).
 * All `cv.Mat` instances are deterministically freed in `try/finally`.
 */
function estimateIlluminationOpenCV(
  src: ImageData,
  kernelScale: number,
): Uint8Array | null {
  if (typeof window === 'undefined') return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cvLib = (window as any).cv;
  if (!cvLib || !cvLib.Mat) return null;

  const w = src.width;
  const h = src.height;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mats: any[] = [];
  const track = <T>(m: T): T => {
    mats.push(m);
    return m;
  };

  try {
    const srcMat = track(cvLib.matFromImageData(src));
    const rgb    = track(new cvLib.Mat());
    cvLib.cvtColor(srcMat, rgb, cvLib.COLOR_RGBA2RGB);

    // 1. Morphological dilation erases dark text strokes before blurring
    const minDim  = Math.min(w, h);
    let dilateK   = Math.max(7, Math.min(23, Math.round(minDim * 0.014)));
    if (dilateK % 2 === 0) dilateK++;
    const kernel  = track(cvLib.getStructuringElement(cvLib.MORPH_RECT, new cvLib.Size(dilateK, dilateK)));
    const dilated = track(new cvLib.Mat());
    cvLib.dilate(rgb, dilated, kernel);

    // 2. Downsample to ~256px proxy so median + large Gaussian blur runs in <5ms on mobile
    const proxyMax = 256;
    const scale    = Math.min(1, proxyMax / Math.max(w, h));
    const sw       = Math.max(16, Math.round(w * scale));
    const sh       = Math.max(16, Math.round(h * scale));

    const small = track(new cvLib.Mat());
    cvLib.resize(dilated, small, new cvLib.Size(sw, sh), 0, 0, cvLib.INTER_AREA);

    // 3. Median blur suppresses any remaining thick stamps/lines
    const med = track(new cvLib.Mat());
    cvLib.medianBlur(small, med, 5);

    // 4. Large-kernel Gaussian blur models smooth background lighting & shadow gradient
    let gaussK = Math.max(15, Math.round(Math.min(sw, sh) * 0.24 * kernelScale));
    if (gaussK % 2 === 0) gaussK++;
    const blurredSmall = track(new cvLib.Mat());
    cvLib.GaussianBlur(med, blurredSmall, new cvLib.Size(gaussK, gaussK), 0);

    // 5. Smooth bilinear upsample back to full image dimensions
    const bgFull = track(new cvLib.Mat());
    cvLib.resize(blurredSmall, bgFull, new cvLib.Size(w, h), 0, 0, cvLib.INTER_LINEAR);

    // Copy WASM heap view into standalone JS Uint8Array before deleting cv.Mat
    const out = new Uint8Array(w * h * 3);
    out.set(bgFull.data);
    return out;
  } catch (err) {
    console.warn('[Enhancement] OpenCV illumination estimation failed, falling back:', err);
    return null;
  } finally {
    for (let i = mats.length - 1; i >= 0; i--) {
      try { mats[i].delete(); } catch { /* ignore */ }
    }
  }
}

/**
 * Pure-JS equivalent illumination estimator:
 * Downsamples with local max-pooling (morphological dilation to erase ink) →
 * separable max-dilate → 3-pass separable box blur (Gaussian approximation) →
 * bilinear upsample to `(w, h)`.
 */
function estimateIlluminationPureJS(
  src: ImageData,
  kernelScale: number,
): Uint8Array {
  const w = src.width;
  const h = src.height;
  const data = src.data;

  // Build downsampled max-pooled grid (~220px max dimension) — acts as fast initial dilation
  const proxyMax = 220;
  const step     = Math.max(1, Math.floor(Math.max(w, h) / proxyMax));
  const sw       = Math.max(4, Math.ceil(w / step));
  const sh       = Math.max(4, Math.ceil(h / step));

  const chR = new Float32Array(sw * sh);
  const chG = new Float32Array(sw * sh);
  const chB = new Float32Array(sw * sh);

  for (let sy = 0; sy < sh; sy++) {
    const y0 = sy * step;
    const y1 = Math.min(h, y0 + step);
    for (let sx = 0; sx < sw; sx++) {
      const x0 = sx * step;
      const x1 = Math.min(w, x0 + step);
      let maxLum = -1;
      let bestR = 255, bestG = 255, bestB = 255;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = (y * w + x) * 4;
          const r = data[idx], g = data[idx + 1], b = data[idx + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum > maxLum) {
            maxLum = lum;
            bestR = r; bestG = g; bestB = b;
          }
        }
      }
      const si = sy * sw + sx;
      chR[si] = bestR;
      chG[si] = bestG;
      chB[si] = bestB;
    }
  }

  // Additional separable max-dilation on proxy to bridge wider ink strokes
  const dilRadius = Math.max(1, Math.round(Math.min(sw, sh) * 0.018));
  const dilR = separableMaxDilate(chR, sw, sh, dilRadius);
  const dilG = separableMaxDilate(chG, sw, sh, dilRadius);
  const dilB = separableMaxDilate(chB, sw, sh, dilRadius);

  // 3-pass separable box blur ≈ true large-kernel Gaussian blur
  const blurRadius = Math.max(5, Math.round(Math.min(sw, sh) * 0.10 * kernelScale));
  const bgSmallR = gaussianApproxGray(dilR, sw, sh, blurRadius);
  const bgSmallG = gaussianApproxGray(dilG, sw, sh, blurRadius);
  const bgSmallB = gaussianApproxGray(dilB, sw, sh, blurRadius);

  // Bilinear upsample back to (w, h)
  const out = new Uint8Array(w * h * 3);
  const xRatio = sw > 1 ? (sw - 1) / Math.max(1, w - 1) : 0;
  const yRatio = sh > 1 ? (sh - 1) / Math.max(1, h - 1) : 0;

  for (let y = 0; y < h; y++) {
    const gy = y * yRatio;
    const y0 = Math.floor(gy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = gy - y0;
    const wy0 = 1 - fy;

    for (let x = 0; x < w; x++) {
      const gx = x * xRatio;
      const x0 = Math.floor(gx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = gx - x0;
      const wx0 = 1 - fx;

      const i00 = y0 * sw + x0;
      const i10 = y0 * sw + x1;
      const i01 = y1 * sw + x0;
      const i11 = y1 * sw + x1;

      const w00 = wx0 * wy0;
      const w10 = fx  * wy0;
      const w01 = wx0 * fy;
      const w11 = fx  * fy;

      const dstIdx = (y * w + x) * 3;
      out[dstIdx    ] = clamp255(Math.round(bgSmallR[i00] * w00 + bgSmallR[i10] * w10 + bgSmallR[i01] * w01 + bgSmallR[i11] * w11));
      out[dstIdx + 1] = clamp255(Math.round(bgSmallG[i00] * w00 + bgSmallG[i10] * w10 + bgSmallG[i01] * w01 + bgSmallG[i11] * w11));
      out[dstIdx + 2] = clamp255(Math.round(bgSmallB[i00] * w00 + bgSmallB[i10] * w10 + bgSmallB[i01] * w01 + bgSmallB[i11] * w11));
    }
  }

  return out;
}

export function separableMaxDilate(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let mx = src[row + x];
      const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
      for (let nx = x0; nx <= x1; nx++) {
        if (src[row + nx] > mx) mx = src[row + nx];
      }
      tmp[row + x] = mx;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let mx = tmp[y * w + x];
      const y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
      for (let ny = y0; ny <= y1; ny++) {
        if (tmp[ny * w + x] > mx) mx = tmp[ny * w + x];
      }
      dst[y * w + x] = mx;
    }
  }
  return dst;
}

export function gaussianApproxGray(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const pass1 = fastBoxBlurGray(src,   w, h, r);
  const pass2 = fastBoxBlurGray(pass1, w, h, r);
  return fastBoxBlurGray(pass2, w, h, r);
}

// ─── Lightweight Auto-Deskew (Post-Homography Residual Tilt Correction) ──────

/**
 * Estimate residual text-line skew angle in degrees (`[-maxAngleDeg, +maxAngleDeg]`).
 * Returns `0` if the document is already level (`|angle| < 0.30°`) or lacks
 * clear horizontal text-line structure (so photos/drawings are never rotated falsely).
 */
export function estimateDocumentSkewAngle(
  src: ImageData,
  maxAngleDeg = 7,
): number {
  const w = src.width;
  const h = src.height;
  if (w < 64 || h < 64) return 0;

  // Try OpenCV HoughLinesP + Projection cross-check when OpenCV is loaded
  let houghAngle: number | null = null;
  if (isOpenCVReadyMainThread()) {
    houghAngle = estimateSkewOpenCV(src, maxAngleDeg);
  }

  // Fast vertical-gradient Horizontal Projection Profile Variance maximization
  const projResult = estimateSkewProjectionProfile(src, maxAngleDeg);

  if (houghAngle !== null && projResult.confident) {
    // If both agree closely, blend; otherwise trust projection profile on text blocks
    if (Math.abs(houghAngle - projResult.angleDeg) <= 1.2) {
      const avg = 0.5 * houghAngle + 0.5 * projResult.angleDeg;
      return Math.abs(avg) >= 0.30 ? avg : 0;
    }
    return Math.abs(projResult.angleDeg) >= 0.30 ? projResult.angleDeg : 0;
  }

  if (projResult.confident && Math.abs(projResult.angleDeg) >= 0.30) {
    return projResult.angleDeg;
  }

  if (houghAngle !== null && Math.abs(houghAngle) >= 0.35) {
    return houghAngle;
  }

  return 0;
}

function estimateSkewOpenCV(src: ImageData, maxAngleDeg: number): number | null {
  if (typeof window === 'undefined') return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cvLib = (window as any).cv;
  if (!cvLib || !cvLib.Mat || typeof cvLib.HoughLinesP !== 'function') return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mats: any[] = [];
  const track = <T>(m: T): T => {
    mats.push(m);
    return m;
  };

  try {
    const full = track(cvLib.matFromImageData(src));
    // Inset 10% border so outer page crop edges do not bias text-line skew
    const mx = Math.floor(src.width * 0.10);
    const my = Math.floor(src.height * 0.10);
    const rw = src.width - mx * 2;
    const rh = src.height - my * 2;
    if (rw < 48 || rh < 48) return null;

    const roi = track(full.roi(new cvLib.Rect(mx, my, rw, rh)));
    const scale = Math.min(1, 560 / Math.max(rw, rh));
    const pw = Math.max(48, Math.round(rw * scale));
    const ph = Math.max(48, Math.round(rh * scale));

    const small = track(new cvLib.Mat());
    cvLib.resize(roi, small, new cvLib.Size(pw, ph), 0, 0, cvLib.INTER_AREA);

    const gray = track(new cvLib.Mat());
    cvLib.cvtColor(small, gray, cvLib.COLOR_RGBA2GRAY);

    const blurred = track(new cvLib.Mat());
    cvLib.GaussianBlur(gray, blurred, new cvLib.Size(3, 3), 0);

    const edges = track(new cvLib.Mat());
    cvLib.Canny(blurred, edges, 50, 150);

    // Connect characters along horizontal baselines slightly to aid line detection
    const horizKernel = track(cvLib.getStructuringElement(cvLib.MORPH_RECT, new cvLib.Size(9, 1)));
    const closedEdges = track(new cvLib.Mat());
    cvLib.morphologyEx(edges, closedEdges, cvLib.MORPH_CLOSE, horizKernel);

    const lines = track(new cvLib.Mat());
    const minLineLen = Math.max(24, Math.round(pw * 0.14));
    const maxLineGap = Math.max(8, Math.round(pw * 0.04));
    cvLib.HoughLinesP(closedEdges, lines, 1, Math.PI / 720, 40, minLineLen, maxLineGap);

    const samples: Array<{ angle: number; weight: number }> = [];
    let totalWeight = 0;

    for (let i = 0; i < lines.rows; i++) {
      const x1 = lines.intAt(i, 0);
      const y1 = lines.intAt(i, 1);
      const x2 = lines.intAt(i, 2);
      const y2 = lines.intAt(i, 3);
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      if (len < minLineLen) continue;

      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (Math.abs(angle) <= maxAngleDeg) {
        samples.push({ angle, weight: len });
        totalWeight += len;
      }
    }

    if (samples.length < 6 || totalWeight < pw * 1.2) return null;

    // Length-weighted median angle (robust to diagonal signature/stamp outliers)
    samples.sort((a, b) => a.angle - b.angle);
    let acc = 0;
    let medianAngle = 0;
    for (const s of samples) {
      acc += s.weight;
      if (acc >= totalWeight * 0.5) {
        medianAngle = s.angle;
        break;
      }
    }

    // Check angular concentration (weighted MAD <= 1.8°)
    let madSum = 0;
    for (const s of samples) {
      madSum += Math.abs(s.angle - medianAngle) * s.weight;
    }
    const weightedMad = madSum / totalWeight;
    if (weightedMad > 1.8) return null;

    return medianAngle;
  } catch {
    return null;
  } finally {
    for (let i = mats.length - 1; i >= 0; i--) {
      try { mats[i].delete(); } catch { /* ignore */ }
    }
  }
}

function estimateSkewProjectionProfile(
  src: ImageData,
  maxAngleDeg: number,
): { angleDeg: number; confident: boolean } {
  const w = src.width;
  const h = src.height;
  const data = src.data;

  // Inner 80% region downsampled to ~340px max side
  const mx = Math.floor(w * 0.10);
  const my = Math.floor(h * 0.10);
  const rw = w - mx * 2;
  const rh = h - my * 2;
  const step = Math.max(1, Math.floor(Math.max(rw, rh) / 340));
  const pw = Math.floor(rw / step);
  const ph = Math.floor(rh / step);
  if (pw < 40 || ph < 40) return { angleDeg: 0, confident: false };

  const gray = new Float32Array(pw * ph);
  for (let y = 0; y < ph; y++) {
    const sy = my + y * step;
    for (let x = 0; x < pw; x++) {
      const sx = mx + x * step;
      const idx = (sy * w + sx) * 4;
      gray[y * pw + x] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    }
  }

  // Vertical gradient emphasizes horizontal text baselines and line spacing
  const gradY = new Float32Array(pw * ph);
  let activeEdges = 0;
  for (let y = 1; y < ph - 1; y++) {
    for (let x = 1; x < pw - 1; x++) {
      const g = Math.abs(gray[(y + 1) * pw + x] - gray[(y - 1) * pw + x]);
      if (g > 18) {
        gradY[y * pw + x] = g;
        activeEdges++;
      }
    }
  }

  // Reject nearly blank pages
  if (activeEdges < pw * ph * 0.008) {
    return { angleDeg: 0, confident: false };
  }

  const cx = pw * 0.5;
  const profile = new Float64Array(ph);

  const scoreAngle = (deg: number): number => {
    profile.fill(0);
    const tan = Math.tan((deg * Math.PI) / 180);
    for (let y = 1; y < ph - 1; y++) {
      const rowOff = y * pw;
      for (let x = 1; x < pw - 1; x++) {
        const v = gradY[rowOff + x];
        if (v === 0) continue;
        // Project along candidate baseline slope dy/dx = tan(deg)
        const projY = Math.round(y - (x - cx) * tan);
        if (projY >= 0 && projY < ph) {
          profile[projY] += v;
        }
      }
    }
    let mean = 0;
    for (let y = 0; y < ph; y++) mean += profile[y];
    mean /= ph;
    let variance = 0;
    for (let y = 0; y < ph; y++) {
      const d = profile[y] - mean;
      variance += d * d;
    }
    return variance / ph;
  };

  const zeroScore = scoreAngle(0);
  if (zeroScore <= 1e-3) return { angleDeg: 0, confident: false };

  // Coarse search at 0.5° step
  let bestAngle = 0;
  let bestScore = zeroScore;
  for (let a = -maxAngleDeg; a <= maxAngleDeg; a += 0.5) {
    const s = scoreAngle(a);
    if (s > bestScore) {
      bestScore = s;
      bestAngle = a;
    }
  }

  // Fine search around coarse peak at 0.1° step
  const fineStart = Math.max(-maxAngleDeg, bestAngle - 0.5);
  const fineEnd   = Math.min(maxAngleDeg,  bestAngle + 0.5);
  for (let a = fineStart; a <= fineEnd + 1e-6; a += 0.1) {
    const rounded = Math.round(a * 10) / 10;
    const s = scoreAngle(rounded);
    if (s > bestScore) {
      bestScore = s;
      bestAngle = rounded;
    }
  }

  // Require meaningful peak sharpness over 0° (>6% higher projection variance)
  const confident = bestScore > zeroScore * 1.06;
  return { angleDeg: confident ? bestAngle : 0, confident };
}

/**
 * Rotate `ImageData` by `-skewAngleDeg` to level tilted text lines, filling
 * micro-borders seamlessly via OpenCV `BORDER_REPLICATE` (or edge-paper fill
 * in Canvas 2D fallback).
 */
export function deskewImageData(src: ImageData, skewAngleDeg: number): ImageData {
  if (Math.abs(skewAngleDeg) < 0.30) return src;

  const w = src.width;
  const h = src.height;

  // Path 1: OpenCV.js warpAffine with BORDER_REPLICATE (no corner triangles)
  if (isOpenCVReadyMainThread() && typeof window !== 'undefined') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cvLib = (window as any).cv;
    if (cvLib && cvLib.Mat && typeof cvLib.getRotationMatrix2D === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mats: any[] = [];
      const track = <T>(m: T): T => {
        mats.push(m);
        return m;
      };
      try {
        const srcMat = track(cvLib.matFromImageData(src));
        const dstMat = track(new cvLib.Mat());
        // Note: In image coordinates (y down), lines tilted by +skewAngleDeg
        // (downward left-to-right) are leveled by rotating counter-clockwise (+skewAngleDeg
        // in OpenCV's getRotationMatrix2D convention where positive angle = CCW!).
        const center = new cvLib.Point(w / 2, h / 2);
        const M = track(cvLib.getRotationMatrix2D(center, skewAngleDeg, 1.0));
        cvLib.warpAffine(
          srcMat,
          dstMat,
          M,
          new cvLib.Size(w, h),
          cvLib.INTER_LINEAR,
          cvLib.BORDER_REPLICATE,
          new cvLib.Scalar(),
        );
        const out = new Uint8ClampedArray(w * h * 4);
        out.set(dstMat.data);
        return mkImageData(out, w, h);
      } catch (err) {
        console.warn('[AutoDeskew] OpenCV warpAffine failed, falling back to Canvas:', err);
      } finally {
        for (let i = mats.length - 1; i >= 0; i--) {
          try { mats[i].delete(); } catch { /* ignore */ }
        }
      }
    }
  }

  // Path 2: Pure Canvas 2D fallback with paper-background fill + slight zoom
  if (typeof document === 'undefined') return src;
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = w;
  srcCanvas.height = h;
  srcCanvas.getContext('2d')!.putImageData(src, 0, 0);

  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = w;
  dstCanvas.height = h;
  const ctx = dstCanvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const rad = (-skewAngleDeg * Math.PI) / 180;
  // Slight scale factor (<= ~1.03 for small angles) avoids corner triangles cleanly
  const absSin = Math.abs(Math.sin(rad));
  const absCos = Math.abs(Math.cos(rad));
  const zoom = Math.min(1.04, Math.max((w * absCos + h * absSin) / w, (w * absSin + h * absCos) / h));

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(rad);
  ctx.scale(zoom, zoom);
  ctx.drawImage(srcCanvas, -w / 2, -h / 2);
  ctx.restore();

  return ctx.getImageData(0, 0, w, h);
}

/**
 * Automatically estimate and correct minor residual text tilt (`±0.3°..±maxAngleDeg`)
 * on an `ImageData` buffer.
 */
export function autoDeskewImageData(
  src: ImageData,
  maxAngleDeg = 7,
): { imageData: ImageData; angleDeg: number } {
  const angleDeg = estimateDocumentSkewAngle(src, maxAngleDeg);
  if (Math.abs(angleDeg) < 0.30) {
    return { imageData: src, angleDeg: 0 };
  }
  return {
    imageData: deskewImageData(src, angleDeg),
    angleDeg,
  };
}

/**
 * Automatically estimate and correct minor residual text tilt on a data URL image
 * (called right after perspective/homography warp when Auto-Deskew is enabled).
 */
export function autoDeskewDataUrl(
  imageDataUrl: string,
  maxAngleDeg = 7,
): Promise<{ dataUrl: string; angleDeg: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0);

        const srcData = ctx.getImageData(0, 0, w, h);
        const { imageData, angleDeg } = autoDeskewImageData(srcData, maxAngleDeg);
        if (angleDeg === 0) {
          resolve({ dataUrl: imageDataUrl, angleDeg: 0 });
          return;
        }

        ctx.putImageData(imageData, 0, 0);
        resolve({
          dataUrl: canvas.toDataURL('image/jpeg', 0.94),
          angleDeg,
        });
      } catch {
        resolve({ dataUrl: imageDataUrl, angleDeg: 0 });
      }
    };
    img.onerror = () => resolve({ dataUrl: imageDataUrl, angleDeg: 0 });
    img.src = imageDataUrl;
  });
}

// ─── Brightness ───────────────────────────────────────────────────────────────

function applyBrightness(src: ImageData, amount: number): ImageData {
  const delta = Math.round((amount / 100) * 128);
  const data  = new Uint8ClampedArray(src.data.buffer.slice(0));
  for (let i = 0; i < data.length; i += 4) {
    data[i  ] = clamp255(data[i  ] + delta);
    data[i+1] = clamp255(data[i+1] + delta);
    data[i+2] = clamp255(data[i+2] + delta);
  }
  return mkImageData(data, src.width, src.height);
}

// ─── Contrast ─────────────────────────────────────────────────────────────────

function applyContrast(src: ImageData, amount: number): ImageData {
  const factor = (259 * (amount + 255)) / (255 * (259 - amount));
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    lut[i] = clamp255(Math.round(factor * (i - 128) + 128));
  }
  const data = new Uint8ClampedArray(src.data);
  for (let i = 0; i < data.length; i += 4) {
    data[i  ] = lut[data[i  ]];
    data[i+1] = lut[data[i+1]];
    data[i+2] = lut[data[i+2]];
  }
  return mkImageData(data, src.width, src.height);
}

// ─── Saturation ───────────────────────────────────────────────────────────────

function applySaturation(src: ImageData, amount: number): ImageData {
  const factor = 1 + amount / 100;
  const data   = new Uint8ClampedArray(src.data);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i+1], b = data[i+2];
    const gray = 0.299*r + 0.587*g + 0.114*b;
    data[i  ] = clamp255(Math.round(gray + factor*(r - gray)));
    data[i+1] = clamp255(Math.round(gray + factor*(g - gray)));
    data[i+2] = clamp255(Math.round(gray + factor*(b - gray)));
  }
  return mkImageData(data, src.width, src.height);
}

// ─── Denoise (box-blur based fast path) ──────────────────────────────────────

function applyDenoise(src: ImageData, amount: number): ImageData {
  const radius = Math.max(1, Math.min(3, Math.round((amount / 100) * 3)));
  const data   = boxBlurRGB(src.data, src.width, src.height, radius);
  return mkImageData(data, src.width, src.height);
}

function boxBlurRGB(
  src: Uint8ClampedArray,
  w: number, h: number,
  r: number,
): Uint8ClampedArray {
  const tmp = new Float32Array(w * h * 3);
  const out = new Uint8ClampedArray(src.length);

  for (let i = 0; i < w * h; i++) {
    tmp[i*3  ] = src[i*4  ];
    tmp[i*3+1] = src[i*4+1];
    tmp[i*3+2] = src[i*4+2];
  }

  const hbuf = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0, count = 0;
      for (let x = -r; x < w; x++) {
        if (x + r < w) { sum += tmp[(y*w + x+r)*3+c]; count++; }
        if (x - r - 1 >= 0) { sum -= tmp[(y*w + x-r-1)*3+c]; count--; }
        if (x >= 0) hbuf[(y*w+x)*3+c] = sum / count;
      }
    }
  }

  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0, count = 0;
      for (let y = -r; y < h; y++) {
        if (y + r < h) { sum += hbuf[((y+r)*w+x)*3+c]; count++; }
        if (y - r - 1 >= 0) { sum -= hbuf[((y-r-1)*w+x)*3+c]; count--; }
        if (y >= 0) {
          const idx = (y*w+x)*4;
          out[idx+c] = Math.round(sum / count);
        }
      }
    }
  }

  for (let i = 0; i < w * h; i++) out[i*4+3] = src[i*4+3];
  return out;
}

// ─── Sharpness (Unsharp Mask) ─────────────────────────────────────────────────

function applySharpness(
  src: ImageData,
  w: number,
  h: number,
  amount: number,
): ImageData {
  const strength = (amount / 100) * 1.5;
  const radius   = 1;

  const blurred = boxBlurRGB(src.data, w, h, radius);
  const data    = new Uint8ClampedArray(src.data);

  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const orig = data[i+c];
      const blur = blurred[i+c];
      const diff = orig - blur;
      if (Math.abs(diff) > 2) {
        data[i+c] = clamp255(Math.round(orig + strength * diff));
      }
    }
  }
  return mkImageData(data, w, h);
}

// ─── Shadow Reduction (Division Illumination Normalization) ───────────────────

function applyShadowReduction(
  src: ImageData,
  amount: number,
): ImageData {
  const intensity = Math.max(0, Math.min(1, amount / 100));
  return divisionIlluminationNormalize(src, {
    strength:    intensity,
    whiteKnee:   232,
    kernelScale: 1.1,
    maxGain:     3.8,
  });
}

/** Fast single-channel box blur */
function fastBoxBlurGray(
  src: Float32Array,
  w: number,
  h: number,
  r: number,
): Float32Array {
  const dst = new Float32Array(w * h);
  const tmp = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    let sum = 0, cnt = 0;
    for (let x = 0; x < w + r; x++) {
      if (x < w) { sum += src[y * w + x]; cnt++; }
      const rem = x - r * 2 - 1;
      if (rem >= 0 && rem < w) { sum -= src[y * w + rem]; cnt--; }
      const wx = x - r;
      if (wx >= 0 && wx < w) tmp[y * w + wx] = sum / cnt;
    }
  }

  for (let x = 0; x < w; x++) {
    let sum = 0, cnt = 0;
    for (let y = 0; y < h + r; y++) {
      if (y < h) { sum += tmp[y * w + x]; cnt++; }
      const rem = y - r * 2 - 1;
      if (rem >= 0 && rem < h) { sum -= tmp[rem * w + x]; cnt--; }
      const wy = y - r;
      if (wy >= 0 && wy < h) dst[wy * w + x] = sum / cnt;
    }
  }

  return dst;
}

// ─── CLAHE-lite: Local contrast enhancement ───────────────────────────────────

export function applyCLAHE(
  src: ImageData,
  clipLimit = 2.0,
  tileRows = 8,
  tileCols = 8,
): ImageData {
  const w = src.width, h = src.height;
  const data = new Uint8ClampedArray(src.data);

  const tileW = Math.ceil(w / tileCols);
  const tileH = Math.ceil(h / tileRows);

  const luts: Uint8Array[][] = Array.from({ length: tileRows }, () =>
    Array.from({ length: tileCols }, () => new Uint8Array(256)),
  );

  for (let tr = 0; tr < tileRows; tr++) {
    for (let tc = 0; tc < tileCols; tc++) {
      const x0 = tc * tileW, y0 = tr * tileH;
      const x1 = Math.min(x0 + tileW, w);
      const y1 = Math.min(y0 + tileH, h);
      const hist = new Float32Array(256);
      let count = 0;

      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y*w+x)*4;
          const lum = Math.round(0.299*data[i] + 0.587*data[i+1] + 0.114*data[i+2]);
          hist[lum]++;
          count++;
        }
      }

      const clip = (clipLimit * count) / 256;
      let excess = 0;
      for (let i = 0; i < 256; i++) {
        if (hist[i] > clip) { excess += hist[i] - clip; hist[i] = clip; }
      }
      const redistribute = excess / 256;
      for (let i = 0; i < 256; i++) hist[i] += redistribute;

      let cdf = 0;
      for (let i = 0; i < 256; i++) {
        cdf += hist[i];
        luts[tr][tc][i] = Math.round((cdf / count) * 255);
      }
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y*w+x)*4;
      const lum = Math.round(0.299*data[i] + 0.587*data[i+1] + 0.114*data[i+2]);

      const tcf = (x / w) * tileCols - 0.5;
      const trf = (y / h) * tileRows - 0.5;
      const tc0 = Math.max(0, Math.floor(tcf));
      const tr0 = Math.max(0, Math.floor(trf));
      const tc1 = Math.min(tileCols-1, tc0+1);
      const tr1 = Math.min(tileRows-1, tr0+1);
      const wx  = tcf - tc0, wy = trf - tr0;

      const v00 = luts[tr0][tc0][lum];
      const v10 = luts[tr0][tc1][lum];
      const v01 = luts[tr1][tc0][lum];
      const v11 = luts[tr1][tc1][lum];
      const newLum = Math.round(
        v00*(1-wx)*(1-wy) + v10*wx*(1-wy) + v01*(1-wx)*wy + v11*wx*wy,
      );

      if (lum > 0) {
        const ratio = newLum / lum;
        data[i  ] = clamp255(Math.round(data[i  ] * ratio));
        data[i+1] = clamp255(Math.round(data[i+1] * ratio));
        data[i+2] = clamp255(Math.round(data[i+2] * ratio));
      }
    }
  }

  return mkImageData(data, w, h);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function mkImageData(data: Uint8ClampedArray, w: number, h: number): ImageData {
  const buf   = new ArrayBuffer(data.byteLength);
  const clean = new Uint8ClampedArray(buf);
  clean.set(data);
  return new ImageData(clean, w, h);
}
