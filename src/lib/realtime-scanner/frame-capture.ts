/**
 * frame-capture.ts
 *
 * Captures a full-resolution frame from an HTMLVideoElement and scales the
 * previously detected crop region from video coordinates to full-frame
 * coordinates.
 *
 * Rules:
 * - Always reads pixels from the VIDEO element, not from the proxy canvas.
 * - Never resizes the captured frame — that is the job of crop.ts / homography.ts.
 * - Validates that the captured dimensions match the video dimensions so we
 *   can be confident the crop coordinates are correct.
 */

import type { CropRegion } from '@/types';
import type { CaptureResult } from './realtime-scanner.types';
import { scaleCropRegion, validateQuadrilateral } from './quadrilateral-validator';

/**
 * Capture a full-resolution JPEG frame from the video element.
 *
 * @param video       The live HTMLVideoElement.
 * @param detectedRegion  Crop region in VIDEO pixel coordinates.
 * @param jpegQuality JPEG encoding quality (0–1). Default 0.97.
 *
 * @throws Error if the video is not ready or no valid region is provided.
 */
export function captureFullResolutionFrame(
  video: HTMLVideoElement,
  detectedRegion: CropRegion | null,
  jpegQuality = 0.97,
): CaptureResult {
  if (!video.videoWidth || !video.videoHeight || video.readyState < 2) {
    throw new Error('Video stream not ready for capture');
  }

  const vw = video.videoWidth;
  const vh = video.videoHeight;

  // Draw the full-resolution video frame to a canvas
  const canvas = document.createElement('canvas');
  canvas.width  = vw;
  canvas.height = vh;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(video, 0, 0, vw, vh);

  const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);

  // The detected region is already in video pixel coordinates because
  // document-detector.ts scales back using (origW / proxyW, origH / proxyH).
  // We only need to clamp the corners to the frame bounds.
  let cropRegion: CropRegion;
  if (detectedRegion && validateQuadrilateral(detectedRegion, vw, vh)) {
    cropRegion = clampRegion(detectedRegion, vw, vh);
  } else {
    // Fallback: 5% inset rectangle
    cropRegion = defaultRegion(vw, vh);
  }

  return { dataUrl, cropRegion, width: vw, height: vh };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function clampRegion(region: CropRegion, w: number, h: number): CropRegion {
  const c = (v: number, max: number) => Math.max(0, Math.min(max, v));
  return {
    topLeft:     { x: c(region.topLeft.x, w),     y: c(region.topLeft.y, h) },
    topRight:    { x: c(region.topRight.x, w),    y: c(region.topRight.y, h) },
    bottomRight: { x: c(region.bottomRight.x, w), y: c(region.bottomRight.y, h) },
    bottomLeft:  { x: c(region.bottomLeft.x, w),  y: c(region.bottomLeft.y, h) },
  };
}

function defaultRegion(w: number, h: number): CropRegion {
  const p = 0.05;
  return {
    topLeft:     { x: w * p,       y: h * p },
    topRight:    { x: w * (1 - p), y: h * p },
    bottomRight: { x: w * (1 - p), y: h * (1 - p) },
    bottomLeft:  { x: w * p,       y: h * (1 - p) },
  };
}

/**
 * Scale a crop region from video coordinates to full-capture coordinates.
 *
 * In practice these are the same (the video element reports native resolution),
 * but this utility is exposed for cases where the caller needs an explicit
 * scaling step (e.g. when the capture canvas was drawn at a different size).
 */
export { scaleCropRegion };

// ─── Still photo capture (ImageCapture API) ───────────────────────────────────

/** Longest side of the still photo we keep. 3264 ≈ 8 MP at 4:3. */
const STILL_MAX_DIM = 3264;
const STILL_TIMEOUT_MS = 4000;

interface ImageCaptureLike {
  takePhoto(settings?: { imageWidth?: number; imageHeight?: number }): Promise<Blob>;
  getPhotoCapabilities?(): Promise<{ imageWidth?: { max?: number } }>;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/**
 * Capture the best available frame.
 *
 * On browsers with the ImageCapture API (Chrome on Android) this takes a real
 * still photo from the camera sensor, which is usually 2–4× the pixel count of
 * the video stream and far sharper, like a native scanner app. The realtime
 * corners (video coordinates) are mapped onto the photo assuming the video is a
 * centred crop of the sensor image. useScanner re-detects corners at full
 * resolution afterwards, so a small mapping error is corrected there.
 *
 * Safari/iOS has no ImageCapture: this falls back to the video frame.
 */
export async function captureBestFrame(
  video: HTMLVideoElement,
  stream: MediaStream | null,
  detectedRegion: CropRegion | null,
): Promise<CaptureResult> {
  const fallback = () => captureFullResolutionFrame(video, detectedRegion);

  const track = stream?.getVideoTracks()[0];
  const IC = (typeof window !== 'undefined'
    ? (window as unknown as { ImageCapture?: new (t: MediaStreamTrack) => ImageCaptureLike }).ImageCapture
    : undefined);
  if (!track || track.readyState !== 'live' || !IC) return fallback();

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return fallback();

  try {
    const ic = new IC(track);
    let settings: { imageWidth?: number } | undefined;
    try {
      const caps: { imageWidth?: { max?: number } } =
        await withTimeout(ic.getPhotoCapabilities?.() ?? Promise.resolve({}), 1500);
      const maxW = caps?.imageWidth?.max;
      if (maxW) settings = { imageWidth: Math.min(maxW, 4032) };
    } catch { /* use default photo size */ }

    const blob = await withTimeout(ic.takePhoto(settings), STILL_TIMEOUT_MS);
    const bmp = await createImageBitmap(blob);
    let pw = bmp.width;
    let ph = bmp.height;

    // Orientation mismatch (e.g. sensor landscape vs portrait preview): the
    // mapping below would be wrong, so keep the video frame instead.
    if ((pw >= ph) !== (vw >= vh) || pw * ph <= vw * vh) {
      bmp.close();
      return fallback();
    }

    const down = Math.min(1, STILL_MAX_DIM / Math.max(pw, ph));
    pw = Math.round(pw * down);
    ph = Math.round(ph * down);

    const canvas = document.createElement('canvas');
    canvas.width = pw;
    canvas.height = ph;
    const ctx = canvas.getContext('2d');
    if (!ctx) { bmp.close(); return fallback(); }
    ctx.drawImage(bmp, 0, 0, pw, ph);
    bmp.close();
    const dataUrl = canvas.toDataURL('image/jpeg', 0.95);

    // Video = centred crop of the photo, scaled by s.
    const s = Math.min(pw / vw, ph / vh);
    const ox = (pw - vw * s) / 2;
    const oy = (ph - vh * s) / 2;
    const map = (p: { x: number; y: number }) => ({ x: p.x * s + ox, y: p.y * s + oy });

    let cropRegion: CropRegion;
    if (detectedRegion && validateQuadrilateral(detectedRegion, vw, vh)) {
      cropRegion = clampRegion({
        topLeft:     map(detectedRegion.topLeft),
        topRight:    map(detectedRegion.topRight),
        bottomRight: map(detectedRegion.bottomRight),
        bottomLeft:  map(detectedRegion.bottomLeft),
      }, pw, ph);
    } else {
      cropRegion = defaultRegion(pw, ph);
    }
    return { dataUrl, cropRegion, width: pw, height: ph };
  } catch (err) {
    console.warn('[frame-capture] still capture failed, using video frame:', err);
    return fallback();
  }
}
