/**
 * Image Filter Presets — v2.2
 *
 * Core algorithm improvement: document background whitening via
 * illumination-aware normalization. This is the key that makes
 * document scanners produce clean white backgrounds.
 *
 * Filters: original, auto (OmnisFix), magic-color, shadow-reduction,
 *          text-erase, lighten, sharpen, economy, grayscale, black-white, invert
 */

import type { FilterId, EnhancementSettings } from '@/types';
import {
  applyEnhancement,
  divisionIlluminationNormalize,
  separableMaxDilate,
  gaussianApproxGray,
} from './enhancement';
import { FILTER_THUMB_DIM } from '@/constants';

// ─── Public API ───────────────────────────────────────────────────────────────

export async function applyFilter(
  imageDataUrl: string,
  filter: FilterId | string,
  settings?: Partial<EnhancementSettings>,
  maxDim?: number,
): Promise<string> {
  const normalizedFilter = normalizeLegacyFilter(filter);

  let src = imageDataUrl;
  if (maxDim) {
    src = await resizeForProcessing(imageDataUrl, maxDim);
  }

  const filtered = await applyPreset(src, normalizedFilter, settings);

  const enhSettings: EnhancementSettings = {
    brightness:         settings?.brightness         ?? 0,
    contrast:           settings?.contrast           ?? 0,
    saturation:         settings?.saturation         ?? 0,
    sharpness:          settings?.sharpness          ?? 0,
    denoise:            settings?.denoise            ?? 0,
    shadowReduction:    settings?.shadowReduction    ?? 0,
    thresholdBlockSize: settings?.thresholdBlockSize ?? 15,
    thresholdC:         settings?.thresholdC         ?? 10,
    autoDeskew:         settings?.autoDeskew         ?? false,
  };
  const hasEnhancement =
    enhSettings.autoDeskew === true ||
    enhSettings.brightness !== 0 ||
    enhSettings.contrast   !== 0 ||
    enhSettings.saturation !== 0 ||
    enhSettings.sharpness  > 0   ||
    enhSettings.denoise    > 0   ||
    enhSettings.shadowReduction > 0;

  if (hasEnhancement) {
    return applyEnhancement(filtered, enhSettings);
  }
  return filtered;
}

export async function generateFilterThumbnail(
  imageDataUrl: string,
  filter: FilterId | string,
): Promise<string> {
  const thumb = await resizeForProcessing(imageDataUrl, FILTER_THUMB_DIM);
  return applyFilter(thumb, filter);
}

// ─── Preset dispatcher ────────────────────────────────────────────────────────

async function applyPreset(
  imageDataUrl: string,
  filter: FilterId,
  settings?: Partial<EnhancementSettings>,
): Promise<string> {
  if (filter === 'original') return imageDataUrl;

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const { naturalWidth: w, naturalHeight: h } = img;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        let imageData = ctx.getImageData(0, 0, w, h);

        switch (filter) {
          case 'auto':             imageData = presetOmnisFix(imageData, w, h); break;
          case 'magic-color':      imageData = presetMagicColor(imageData, w, h); break;
          case 'shadow-reduction': imageData = presetShadowReduction(imageData, w, h); break;
          case 'text-erase':       imageData = presetTextErase(imageData, w, h); break;
          case 'lighten':          imageData = presetLighten(imageData, w, h); break;
          case 'sharpen':          imageData = presetSharpen(imageData, w, h); break;
          case 'economy':          imageData = presetEconomy(imageData, w, h); break;
          case 'grayscale':        imageData = presetGrayscale(imageData); break;
          case 'black-white':      imageData = presetBlackWhite(imageData, w, h, settings); break;
          case 'invert':           imageData = presetInvert(imageData); break;
        }

        ctx.putImageData(imageData, 0, 0);
        resolve(canvas.toDataURL('image/jpeg', 0.95));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Filter: image load failed'));
    img.src = imageDataUrl;
  });
}

// ─── OmnisFix (Auto) & Document — Division Illumination Normalization ─────────
//
// CamScanner-grade clean document whitening:
//   1. Division Illumination Normalization (`divisionIlluminationNormalize`):
//      Morphological dilation erases dark ink strokes from the illumination model,
//      followed by median + large-kernel Gaussian blur, then `src / bg * 255`.
//      Eliminates hand/phone shadows and yellow indoor casts WITHOUT glowing text halos.
//   2. Document tonal curve: snaps paper background cleanly to pure white while
//      deepening ink blackness and preserving smooth anti-aliased glyph strokes.
//   3. Edge-aware unsharp mask for razor-sharp text legibility.

function presetOmnisFix(src: ImageData, w: number, h: number): ImageData {
  // 1. Halo-free Division Illumination Normalization
  let imageData = divisionIlluminationNormalize(src, {
    strength:    1.0,
    whiteKnee:   226,
    kernelScale: 1.0,
    maxGain:     3.8,
  });

  // 2. Gentle percentile auto-levels to anchor deepest ink black & pure paper white
  imageData = autoLevels(imageData, 0.004);

  // 3. Asymmetric document ink-contrast curve (deepens dark text while keeping >=238 pure white)
  imageData = applyDocumentToneCurve(imageData, 36, 238);

  // 4. Crisp edge-preserving unsharp mask
  imageData = unsharpMask(imageData, w, h, 1.35, 1.0);

  return imageData;
}

// ─── Magic Color — Division Normalization + Selective Chroma & Paper Clean ───
//
// CamScanner-style Magic Color:
//   1. Division Illumination Normalization removes shadows and color casts.
//   2. Background paper neutralization: high-luminance, low-saturation pixels
//      (paper grain) are desaturated cleanly toward pure white so chromatic noise
//      never turns into rainbow speckles.
//   3. Foreground ink/stamp vibrance: colored stamps, signatures, highlights, and
//      diagrams receive selective chroma & contrast amplification.
//   4. Edge-preserving sharpening keeps colored & black text razor sharp.

function presetMagicColor(src: ImageData, w: number, h: number): ImageData {
  // 1. Lighting + white balance correction that keeps printed colours.
  //    The previous per-channel division treated large coloured areas (sky,
  //    medals, borders) as "background" and divided them out to white.
  let imageData = colorPreservingNormalize(src, w, h);

  // 2. Black point only, same LUT for every channel (per-channel levels shift hue).
  imageData = luminanceBlackPoint(imageData, 0.003);
  imageData = applyDocumentToneCurve(imageData, 18, 244);

  // 3. Paper → clean white, coloured content → moderate vibrance
  const data = new Uint8ClampedArray(imageData.data);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const sat = mx === 0 ? 0 : (mx - mn) / mx;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    if (lum >= 226 && sat < 0.09) {
      const whitePull = Math.min(1, (lum - 226) / 20);
      const neutral = lum + (255 - lum) * whitePull * 0.8;
      data[i    ] = clamp255(Math.round(r + (neutral - r) * 0.85));
      data[i + 1] = clamp255(Math.round(g + (neutral - g) * 0.85));
      data[i + 2] = clamp255(Math.round(b + (neutral - b) * 0.85));
    } else if (sat >= 0.06) {
      const vibranceGain = 0.32 * (1 - sat * 0.6);
      data[i    ] = clamp255(Math.round(lum + (1 + vibranceGain) * (r - lum)));
      data[i + 1] = clamp255(Math.round(lum + (1 + vibranceGain) * (g - lum)));
      data[i + 2] = clamp255(Math.round(lum + (1 + vibranceGain) * (b - lum)));
    }
  }

  return unsharpMask(mkImageData(data, w, h), w, h, 1.1, 1.0);
}

/**
 * Lighting correction for colourful pages.
 *
 * - Shading map from luminance only, using a wide max filter (~6% of the page)
 *   so the estimate follows the nearest paper, not a large coloured area.
 * - One global white-balance gain per channel, measured on paper pixels, so a
 *   warm/cool cast is removed without changing the colours of the print.
 */
function colorPreservingNormalize(src: ImageData, w: number, h: number): ImageData {
  const data = src.data;

  // Max-pooled luminance proxy (~256 px) — erases ink and thin lines
  const step = Math.max(1, Math.floor(Math.max(w, h) / 256));
  const sw = Math.max(4, Math.ceil(w / step));
  const sh = Math.max(4, Math.ceil(h / step));
  const small = new Float32Array(sw * sh);
  for (let sy = 0; sy < sh; sy++) {
    const y1 = Math.min(h, (sy + 1) * step);
    for (let sx = 0; sx < sw; sx++) {
      const x1 = Math.min(w, (sx + 1) * step);
      let mx = 0;
      for (let y = sy * step; y < y1; y++) {
        for (let x = sx * step; x < x1; x++) {
          const k = (y * w + x) * 4;
          const l = 0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2];
          if (l > mx) mx = l;
        }
      }
      small[sy * sw + sx] = mx;
    }
  }
  // Wide radius: lighting changes slowly across a page, but printed colour areas
  // can be large. A small radius mistakes a big coloured area for dim paper.
  const minS = Math.min(sw, sh);
  const dil = separableMaxDilate(small, sw, sh, Math.max(3, Math.round(minS * 0.2)));
  const bg = gaussianApproxGray(dil, sw, sh, Math.max(3, Math.round(minS * 0.12)));

  const bgAt = (x: number, y: number): number => {
    const gx = Math.min(sw - 1, x / step);
    const gy = Math.min(sh - 1, y / step);
    const x0 = Math.floor(gx), y0 = Math.floor(gy);
    const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
    const fx = gx - x0, fy = gy - y0;
    return (bg[y0 * sw + x0] * (1 - fx) + bg[y0 * sw + x1] * fx) * (1 - fy)
         + (bg[y1 * sw + x0] * (1 - fx) + bg[y1 * sw + x1] * fx) * fy;
  };

  // Global white balance from paper-like pixels (bright relative to local bg, low chroma)
  let sr = 0, sg = 0, sb = 0, n = 0, samples = 0;
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      samples++;
      const k = (y * w + x) * 4;
      const r = data[k], g = data[k + 1], b = data[k + 2];
      // Paper under warm/cool light can reach ~0.25 saturation, so the chroma gate
      // is loose; brightness relative to the local background does the real filtering.
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx === 0 || (mx - mn) / mx > 0.3) continue;
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      if (l < 0.92 * bgAt(x, y)) continue;
      sr += r; sg += g; sb += b; n++;
    }
  }
  let wbR = 1, wbG = 1, wbB = 1;
  if (n > samples * 0.02) {
    const ar = sr / n, ag = sg / n, ab = sb / n;
    const al = 0.299 * ar + 0.587 * ag + 0.114 * ab;
    const c = (v: number) => Math.max(0.78, Math.min(1.3, al / Math.max(1, v)));
    wbR = c(ar); wbG = c(ag); wbB = c(ab);
  }

  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4;
      const gain = Math.min(2.2, 248 / Math.max(48, bgAt(x, y)));
      out[k    ] = clamp255(Math.round(data[k    ] * wbR * gain));
      out[k + 1] = clamp255(Math.round(data[k + 1] * wbG * gain));
      out[k + 2] = clamp255(Math.round(data[k + 2] * wbB * gain));
      out[k + 3] = data[k + 3];
    }
  }
  return mkImageData(out, w, h);
}

/** Stretch the darkest `clipFraction` of luminance to black; one LUT for all channels. */
function luminanceBlackPoint(src: ImageData, clipFraction: number): ImageData {
  const d = src.data;
  const hist = new Int32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    hist[Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])]++;
  }
  const clip = Math.floor((d.length / 4) * clipFraction);
  let lo = 0;
  for (let v = 0, c = 0; v < 256; v++) { c += hist[v]; if (c > clip) { lo = v; break; } }
  lo = Math.min(lo, 60);
  if (lo <= 0) return src;
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) lut[v] = clamp255(Math.round(((v - lo) / (255 - lo)) * 255));
  const out = new Uint8ClampedArray(d.length);
  for (let i = 0; i < d.length; i += 4) {
    out[i] = lut[d[i]]; out[i + 1] = lut[d[i + 1]]; out[i + 2] = lut[d[i + 2]]; out[i + 3] = d[i + 3];
  }
  return mkImageData(out, src.width, src.height);
}

// ─── Grayscale ────────────────────────────────────────────────────────────────

function presetGrayscale(src: ImageData): ImageData {
  // First apply background normalization for clean result
  const w = src.width, h = src.height;
  const normalized = presetOmnisFix(src, w, h);
  const data = new Uint8ClampedArray(normalized.data);

  // Convert to grayscale
  for (let i = 0; i < data.length; i += 4) {
    const g = Math.round(0.299*data[i] + 0.587*data[i+1] + 0.114*data[i+2]);
    data[i] = data[i+1] = data[i+2] = g;
  }
  return applyContrastLUT(mkImageData(data, w, h), 15);
}

// ─── Black & White ────────────────────────────────────────────────────────────
//
// Adaptive local threshold — handles uneven illumination correctly.
// Uses integral image for O(1) per-pixel local mean computation.

function presetBlackWhite(
  src: ImageData,
  w: number,
  h: number,
  settings?: Partial<EnhancementSettings>,
): ImageData {
  const rawBlock = settings?.thresholdBlockSize ?? 25;
  const blockSize = rawBlock % 2 === 0 ? rawBlock + 1 : rawBlock;
  // Higher C = more aggressive (pushes near-white pixels to white, near-black to black)
  const C = settings?.thresholdC ?? 12;

  // First normalize — critical for consistent B&W under any lighting
  const normalized = presetOmnisFix(src, w, h);
  const data = normalized.data;

  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    gray[i] = 0.299*data[i*4] + 0.587*data[i*4+1] + 0.114*data[i*4+2];
  }

  const mean = localMean(gray, w, h, Math.floor(blockSize / 2));

  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = gray[i] < (mean[i] - C) ? 0 : 255;
    out[i*4] = out[i*4+1] = out[i*4+2] = v;
    out[i*4+3] = 255;
  }
  return mkImageData(out, w, h);
}

/** Integral-image based local mean — O(1) per pixel */
function localMean(gray: Float32Array, w: number, h: number, r: number): Float32Array {
  const integ = new Float64Array((w+1) * (h+1));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      integ[(y+1)*(w+1)+(x+1)] =
        gray[y*w+x] +
        integ[y*(w+1)+(x+1)] +
        integ[(y+1)*(w+1)+x] -
        integ[y*(w+1)+x];
    }
  }
  const result = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const x1 = Math.max(0, x-r), y1 = Math.max(0, y-r);
      const x2 = Math.min(w-1, x+r), y2 = Math.min(h-1, y+r);
      const count = (x2-x1+1) * (y2-y1+1);
      result[y*w+x] = (
        integ[(y2+1)*(w+1)+(x2+1)] -
        integ[y1*(w+1)+(x2+1)] -
        integ[(y2+1)*(w+1)+x1] +
        integ[y1*(w+1)+x1]
      ) / count;
    }
  }
  return result;
}

// ─── Lighten ──────────────────────────────────────────────────────────────────
//
// Gentler than OmnisFix — lifts shadows without over-whitening.
// Good for documents where you want to see paper texture.

function presetLighten(src: ImageData, w: number, h: number): ImageData {
  const data = new Uint8ClampedArray(src.data);

  const R = new Float32Array(w * h);
  const G = new Float32Array(w * h);
  const B = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    R[i] = data[i*4]; G[i] = data[i*4+1]; B[i] = data[i*4+2];
  }

  // Moderate radius — less aggressive than OmnisFix
  const radius = Math.max(15, Math.round(Math.min(w, h) * 0.10));
  const bgR = fastBoxBlurGray(R, w, h, radius);
  const bgG = fastBoxBlurGray(G, w, h, radius);
  const bgB = fastBoxBlurGray(B, w, h, radius);

  // Target 220 (less than OmnisFix's 245) — gentler lift
  const target = 220;
  for (let i = 0; i < w * h; i++) {
    data[i*4  ] = clamp255(Math.round((R[i] / Math.max(1, bgR[i])) * target));
    data[i*4+1] = clamp255(Math.round((G[i] / Math.max(1, bgG[i])) * target));
    data[i*4+2] = clamp255(Math.round((B[i] / Math.max(1, bgB[i])) * target));
  }

  return autoLevels(mkImageData(data, w, h), 0.01);
}

// ─── Shadow Reduction / Document ("Tanpa Bayang" / legacy "document") ────────
//
// Dedicated clean Document / Shadow-Removal preset:
// Uses wider-kernel Division Illumination Normalization (`dilate` + median +
// large Gaussian blur) to remove heavy phone/hand shadows and book-spine
// falloff while keeping text crisp and paper pure white.

function presetShadowReduction(src: ImageData, w: number, h: number): ImageData {
  let result = divisionIlluminationNormalize(src, {
    strength:    1.0,
    whiteKnee:   222,
    kernelScale: 1.2,
    maxGain:     4.0,
  });

  result = autoLevels(result, 0.004);
  result = applyDocumentToneCurve(result, 38, 236);
  result = unsharpMask(result, w, h, 1.35, 1.0);
  return result;
}

// ─── Sharpen ──────────────────────────────────────────────────────────────────
//
// Strong unsharp mask applied on top of OmnisFix base.
// Makes text very crisp — equivalent to CamScanner's "Mempertajam".

function presetSharpen(src: ImageData, w: number, h: number): ImageData {
  let result = presetOmnisFix(src, w, h);
  // Three passes: wide+strong, medium, fine
  result = unsharpMask(result, w, h, 2.0, 2.0);
  result = unsharpMask(result, w, h, 1.2, 1.0);
  result = unsharpMask(result, w, h, 0.6, 0.5);
  return result;
}

// ─── Text Erase ───────────────────────────────────────────────────────────────
//
// Removes dark ink/text from the image, leaving only the paper background.
// Useful for reusing pre-printed forms or revealing hidden watermarks.
// Algorithm: aggressive background normalization with high target white,
// then threshold anything below 200 to white.

function presetTextErase(src: ImageData, w: number, h: number): ImageData {
  const data = new Uint8ClampedArray(src.data);

  const R = new Float32Array(w * h);
  const G = new Float32Array(w * h);
  const B = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    R[i] = data[i*4]; G[i] = data[i*4+1]; B[i] = data[i*4+2];
  }

  // Large radius to capture wide shadow gradients and text ink areas
  const radius = Math.max(30, Math.round(Math.min(w, h) * 0.18));
  const bgR = fastBoxBlurGray(R, w, h, radius);
  const bgG = fastBoxBlurGray(G, w, h, radius);
  const bgB = fastBoxBlurGray(B, w, h, radius);

  // Divide by background, push very hard toward white
  const target = 255;
  for (let i = 0; i < w * h; i++) {
    const nr = Math.round((R[i] / Math.max(1, bgR[i])) * target);
    const ng = Math.round((G[i] / Math.max(1, bgG[i])) * target);
    const nb = Math.round((B[i] / Math.max(1, bgB[i])) * target);
    // Soft threshold: pixels below 215 (likely ink) get pushed to 240+
    const lum = 0.299*nr + 0.587*ng + 0.114*nb;
    if (lum < 215) {
      // Fade ink toward white
      const fade = lum / 215;
      data[i*4  ] = clamp255(Math.round(255 - (255 - clamp255(nr)) * fade * 0.3));
      data[i*4+1] = clamp255(Math.round(255 - (255 - clamp255(ng)) * fade * 0.3));
      data[i*4+2] = clamp255(Math.round(255 - (255 - clamp255(nb)) * fade * 0.3));
    } else {
      data[i*4  ] = clamp255(nr);
      data[i*4+1] = clamp255(ng);
      data[i*4+2] = clamp255(nb);
    }
  }

  return autoLevels(mkImageData(data, w, h), 0.001);
}

// ─── Economy ──────────────────────────────────────────────────────────────────
//
// Low-ink mode: clean white background + light gray text instead of deep black.
// Reduces toner/ink usage when printed. CamScanner calls this "Hemat".
// Algorithm: OmnisFix base, then reduce contrast so blacks become mid-grays.

function presetEconomy(src: ImageData, w: number, h: number): ImageData {
  // Start clean
  const result = presetOmnisFix(src, w, h);

  // Reduce contrast: bring blacks up toward mid-gray (saves ink)
  // LUT: 0 → 60, 255 → 255 (linear remap)
  const data = new Uint8ClampedArray(result.data);
  const lut  = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    // Map [0..255] → [60..255]
    lut[i] = clamp255(Math.round(60 + (i / 255) * 195));
  }
  for (let i = 0; i < data.length; i += 4) {
    data[i  ] = lut[data[i  ]];
    data[i+1] = lut[data[i+1]];
    data[i+2] = lut[data[i+2]];
  }

  return mkImageData(data, result.width, result.height);
}

// ─── Invert ───────────────────────────────────────────────────────────────────
//
// Invert all colors — dark background + light text.
// CamScanner calls this "Balik".

function presetInvert(src: ImageData): ImageData {
  const data = new Uint8ClampedArray(src.data);
  for (let i = 0; i < data.length; i += 4) {
    data[i  ] = 255 - data[i  ];
    data[i+1] = 255 - data[i+1];
    data[i+2] = 255 - data[i+2];
  }
  return mkImageData(data, src.width, src.height);
}

// ─── Core image processing helpers ───────────────────────────────────────────

/**
 * Per-channel auto levels with percentile clip.
 * clipFraction: fraction of pixels to clip at each end (e.g. 0.005 = 0.5%)
 */
function autoLevels(src: ImageData, clipFraction: number): ImageData {
  const data = src.data;
  const len  = data.length;
  const hists = [new Int32Array(256), new Int32Array(256), new Int32Array(256)];
  for (let i = 0; i < len; i += 4) {
    hists[0][data[i  ]]++;
    hists[1][data[i+1]]++;
    hists[2][data[i+2]]++;
  }
  const pixels = len / 4;
  const clip   = Math.floor(pixels * clipFraction);
  const luts   = [new Uint8Array(256), new Uint8Array(256), new Uint8Array(256)];
  for (let c = 0; c < 3; c++) {
    let lo = 0, hi = 255, count = 0;
    for (let v = 0; v < 256; v++) { count += hists[c][v]; if (count > clip) { lo = v; break; } }
    count = 0;
    for (let v = 255; v >= 0; v--) { count += hists[c][v]; if (count > clip) { hi = v; break; } }
    const range = Math.max(1, hi - lo);
    for (let v = 0; v < 256; v++) luts[c][v] = clamp255(Math.round(((v - lo) / range) * 255));
  }
  const out = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i += 4) {
    out[i  ] = luts[0][data[i  ]];
    out[i+1] = luts[1][data[i+1]];
    out[i+2] = luts[2][data[i+2]];
    out[i+3] = data[i+3];
  }
  return mkImageData(out, src.width, src.height);
}

function applyContrastLUT(src: ImageData, amount: number): ImageData {
  const factor = (259 * (amount + 255)) / (255 * (259 - amount));
  const lut    = new Uint8Array(256);
  for (let i = 0; i < 256; i++) lut[i] = clamp255(Math.round(factor * (i - 128) + 128));
  const data = new Uint8ClampedArray(src.data);
  for (let i = 0; i < data.length; i += 4) {
    data[i  ] = lut[data[i  ]];
    data[i+1] = lut[data[i+1]];
    data[i+2] = lut[data[i+2]];
  }
  return mkImageData(data, src.width, src.height);
}

/**
 * Document-tuned tonal LUT:
 * - Deepens ink blacks/dark grays (`contrastAmount`) for crisp legibility
 * - Smoothly maps near-white paper pixels (`>= whiteFloor`) to clean 255
 *   without binary aliasing on glyph edges.
 */
function applyDocumentToneCurve(
  src: ImageData,
  contrastAmount: number,
  whiteFloor: number,
): ImageData {
  const factor = (259 * (contrastAmount + 255)) / (255 * (259 - contrastAmount));
  const lut    = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let v = factor * (i - 134) + 134;
    if (i >= whiteFloor) {
      const t = (i - whiteFloor) / Math.max(1, 255 - whiteFloor);
      v = v + (255 - v) * (t * t);
    }
    lut[i] = clamp255(Math.round(v));
  }
  const data = new Uint8ClampedArray(src.data);
  for (let i = 0; i < data.length; i += 4) {
    data[i    ] = lut[data[i    ]];
    data[i + 1] = lut[data[i + 1]];
    data[i + 2] = lut[data[i + 2]];
  }
  return mkImageData(data, src.width, src.height);
}

/**
 * Unsharp mask for text sharpening.
 * strength: how much to boost edges (1.0 = moderate, 2.0 = strong)
 * radius: blur radius for detecting edges
 */
function unsharpMask(src: ImageData, w: number, h: number, strength: number, radius: number): ImageData {
  // Blur the grayscale luminance
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    gray[i] = 0.299*src.data[i*4] + 0.587*src.data[i*4+1] + 0.114*src.data[i*4+2];
  }
  const blurred = fastBoxBlurGray(gray, w, h, Math.max(1, Math.round(radius)));

  const data = new Uint8ClampedArray(src.data);
  for (let i = 0; i < w * h; i++) {
    const diff = gray[i] - blurred[i];
    // Only sharpen where there's a meaningful edge (threshold prevents noise boost)
    if (Math.abs(diff) < 3) continue;
    for (let c = 0; c < 3; c++) {
      data[i*4+c] = clamp255(Math.round(data[i*4+c] + strength * diff));
    }
  }
  return mkImageData(data, w, h);
}

/**
 * Fast box blur on a single-channel float array.
 * Uses separable passes for O(n) complexity regardless of radius.
 */
function fastBoxBlurGray(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const dst = new Float32Array(w * h);
  const tmp = new Float32Array(w * h);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    let sum = 0, cnt = 0;
    for (let x = 0; x < w + r; x++) {
      // Add right edge
      if (x < w) { sum += src[y*w+x]; cnt++; }
      // Remove left edge
      const rem = x - r * 2 - 1;
      if (rem >= 0 && rem < w) { sum -= src[y*w+rem]; cnt--; }
      // Write
      const wx = x - r;
      if (wx >= 0 && wx < w) tmp[y*w+wx] = sum / cnt;
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x++) {
    let sum = 0, cnt = 0;
    for (let y = 0; y < h + r; y++) {
      if (y < h) { sum += tmp[y*w+x]; cnt++; }
      const rem = y - r * 2 - 1;
      if (rem >= 0 && rem < h) { sum -= tmp[rem*w+x]; cnt--; }
      const wy = y - r;
      if (wy >= 0 && wy < h) dst[wy*w+x] = sum / cnt;
    }
  }

  return dst;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function mkImageData(data: Uint8ClampedArray, w: number, h: number): ImageData {
  const buf   = new ArrayBuffer(data.byteLength);
  const clean = new Uint8ClampedArray(buf);
  clean.set(data);
  return new ImageData(clean, w, h);
}

function resizeForProcessing(dataUrl: string, maxDim: number): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const { naturalWidth: w, naturalHeight: h } = img;
      const scale = Math.min(1, maxDim / Math.max(w, h));
      if (scale >= 1) { resolve(dataUrl); return; }
      const dw = Math.round(w * scale), dh = Math.round(h * scale);
      const c = document.createElement('canvas');
      c.width = dw; c.height = dh;
      const ctx = c.getContext('2d')!;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, dw, dh);
      resolve(c.toDataURL('image/jpeg', 0.92));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function normalizeLegacyFilter(filter: string): FilterId {
  switch (filter) {
    case 'document':   return 'shadow-reduction';
    case 'blackwhite': return 'black-white';
    case 'magiccolor': return 'magic-color';
    case 'color':      return 'original';
    case 'lighten':    return 'lighten';
    case 'sharpen':    return 'sharpen';
    case 'economy':    return 'economy';
    case 'invert':     return 'invert';
    case 'text-erase': return 'text-erase';
    default:           return (filter as FilterId) || 'auto';
  }
}
