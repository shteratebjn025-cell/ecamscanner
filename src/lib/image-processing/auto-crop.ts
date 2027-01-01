/**
 * auto-crop.ts
 *
 * Deteksi sudut dokumen otomatis untuk gambar hasil upload (satu atau banyak file).
 * Urutan: model ONNX (DocAligner) -> OpenCV.js -> deteksi tepi JS -> area penuh.
 */
import type { CropRegion } from '@/types';
import { OnnxDetectorBackend } from '@/lib/realtime-scanner/onnx-detector';
import { detectDocumentOpenCV } from './opencv-full-detector';
import { detectEdgesFull, defaultCropRegion } from './edge-detection';
import { refineCropRegion } from './corner-refine';

/** Sisi terpanjang gambar yang dikirim ke model. Model sendiri me-resize ke 256px. */
const ONNX_PROXY_LONG_SIDE = 640;
const MIN_ONNX_CONFIDENCE = 0.32;
const MIN_OPENCV_CONFIDENCE = 0.35;

/** Hasil deteksi beserta confidence-nya, untuk alur Potong Otomatis. */
export interface AutoCropDetection {
  crop: CropRegion;
  /** 0..1 — confidence deteksi; 0 berarti fallback area penuh (tidak yakin). */
  confidence: number;
  source: 'onnx' | 'opencv' | 'js-edges' | 'default';
}

let onnxBackend: OnnxDetectorBackend | null = null;

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = dataUrl;
  });
}

async function detectWithOnnx(img: HTMLImageElement): Promise<CropRegion | null> {
  if (typeof document === 'undefined') return null;
  try {
    if (!onnxBackend) onnxBackend = new OnnxDetectorBackend();
    if (!(await onnxBackend.init())) return null;

    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const scale = Math.min(1, ONNX_PROXY_LONG_SIDE / Math.max(w, h));
    const pw = Math.max(1, Math.round(w * scale));
    const ph = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = pw;
    canvas.height = ph;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, pw, ph);

    // Sudut dikembalikan dalam koordinat gambar asli (w x h).
    const res = await onnxBackend.detect(ctx.getImageData(0, 0, pw, ph), w, h);
    if (res.corners && res.confidence >= MIN_ONNX_CONFIDENCE) return res.corners;
  } catch (err) {
    console.warn('[AutoCrop] ONNX gagal, lanjut ke OpenCV:', err);
  }
  return null;
}

/**
 * Rantai deteksi yang sama dengan sebelumnya (ONNX → OpenCV → tepi JS → area
 * penuh), tetapi mengembalikan confidence agar pemanggil bisa memutuskan auto
 * vs manual. Logika tiap engine tidak diubah.
 */
export async function autoDetectCropDetailed(dataUrl: string): Promise<AutoCropDetection> {
  const img = await loadImage(dataUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;

  const onnx = await detectWithOnnx(img);
  if (onnx) return { crop: await refineCropRegion(dataUrl, onnx), confidence: 1, source: 'onnx' };

  const ocv = await detectDocumentOpenCV(dataUrl);
  if (ocv && ocv.status !== 'not-found' && ocv.selected && ocv.selected.confidence >= MIN_OPENCV_CONFIDENCE) {
    const [topLeft, topRight, bottomRight, bottomLeft] = ocv.selected.corners;
    return { crop: await refineCropRegion(dataUrl, { topLeft, topRight, bottomRight, bottomLeft }), confidence: ocv.selected.confidence, source: 'opencv' };
  }

  const full = await detectEdgesFull(dataUrl);
  if (full.status !== 'not-found' && full.selected) {
    const [topLeft, topRight, bottomRight, bottomLeft] = full.selected.corners;
    return {
      crop:       await refineCropRegion(dataUrl, { topLeft, topRight, bottomRight, bottomLeft }),
      confidence: full.selected.confidence,
      source:     'js-edges',
    };
  }

  return { crop: defaultCropRegion(w, h), confidence: 0, source: 'default' };
}

/** Mengembalikan sudut crop terbaik untuk gambar. Tidak pernah null. */
export async function autoDetectCrop(dataUrl: string): Promise<CropRegion> {
  return (await autoDetectCropDetailed(dataUrl)).crop;
}
