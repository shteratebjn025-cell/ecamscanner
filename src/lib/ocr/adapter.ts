/**
 * OCR Adapter — v2.1
 *
 * Abstracts the OCR engine so it can be swapped without changing callers.
 * Uses Tesseract.js (browser WASM), loaded lazily.
 *
 * Two ways to use it:
 *  - `runOCR(image)`            one-off, creates and disposes a worker.
 *  - `createOcrEngine(lang)`    reuse one worker for many pages (much faster:
 *                               the language data is loaded once). Always call
 *                               `terminate()` when finished.
 *
 * Besides the plain text, each result carries an `OcrLayer`: every word with
 * its bounding box, used to build searchable PDFs.
 */
import type { OcrLayer } from '@/types';
import { buildOcrLayer } from './layer';

export interface OcrOptions {
  /** Tesseract language string, e.g. 'ind+eng', 'eng', 'ind' */
  lang?: string;
  /** If true, skip OCR and return empty (for preview/test) */
  dryRun?: boolean;
  /** Recorded in the layer so a later export can tell if the page changed (see `ocrGeometryKey`). */
  geometryKey?: string;
}

export interface OcrResult {
  text: string;
  confidence: number; // 0..100 (Tesseract's mean confidence)
  /** Word boxes; absent when OCR failed or found nothing. */
  layer?: OcrLayer;
  error?: string;
}

export interface OcrProgress {
  status: string;
  progress: number; // 0..1
}

export const OCR_LANGUAGES = [
  { value: 'ind+eng', label: 'Indonesia + English' },
  { value: 'ind',     label: 'Indonesia' },
  { value: 'eng',     label: 'English' },
] as const;

export type OcrImage = string | HTMLCanvasElement;

/** Failure with a message that is already safe to show the user. */
export class OcrError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OcrError';
  }
}

export interface OcrEngine {
  recognize(
    image: OcrImage,
    options?: { geometryKey?: string; onProgress?: (p: OcrProgress) => void },
  ): Promise<OcrResult>;
  terminate(): Promise<void>;
}

async function imageSize(image: OcrImage): Promise<{ width: number; height: number }> {
  if (typeof image !== 'string') return { width: image.width, height: image.height };
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new OcrError('Gambar tidak bisa dibaca untuk OCR.'));
    img.src = image;
  });
}

// ─── Engine (one worker, many pages) ──────────────────────────────────────────

export async function createOcrEngine(
  lang = 'ind+eng',
  onStatus?: (p: OcrProgress) => void,
): Promise<OcrEngine> {
  // Lazy import: Tesseract.js is only downloaded when OCR is actually used.
  const Tesseract = await import('tesseract.js');

  // Progress is routed to whichever page is currently being recognized.
  let pageProgress: ((p: OcrProgress) => void) | undefined = onStatus;
  const logger = (m: { status: string; progress: number }) => {
    if (m.status === 'recognizing text') {
      pageProgress?.({ status: 'Mengenali teks...', progress: m.progress });
    } else if (m.status.startsWith('loading') || m.status.startsWith('initializ')) {
      pageProgress?.({ status: 'Memuat mesin OCR...', progress: m.progress });
    }
  };

  let worker: Awaited<ReturnType<typeof Tesseract.createWorker>>;
  try {
    // Semua aset dilayani dari origin sendiri (lihat `npm run sync:tesseract` dan public/tesseract/lang),
    // sehingga OCR tidak bergantung pada CDN. Data bahasa disimpan Tesseract di IndexedDB setelah
    // dimuat pertama kali, dan service worker men-cache /tesseract/*.
    const base = `${location.origin}/tesseract`;
    worker = await Tesseract.createWorker(lang, 1, {
      logger,
      workerPath: `${base}/worker.min.js`,
      corePath: `${base}/core`,
      langPath: `${base}/lang`,
    });
  } catch (err) {
    console.error('[ocr] createWorker failed', err);
    throw new OcrError(
      'Mesin OCR atau data bahasa gagal dimuat. Muat ulang halaman lalu coba lagi. Jika masalah berlanjut, hapus data situs (cache) aplikasi.',
    );
  }

  return {
    async recognize(image, options = {}) {
      pageProgress = options.onProgress;
      try {
        const { width, height } = await imageSize(image);
        const result = await worker.recognize(
          image,
          {},
          { text: true, blocks: true, hocr: false, tsv: false },
        );
        const layer = buildOcrLayer(result.data.blocks, width, height, options.geometryKey ?? '');
        return {
          text: result.data.text.trim(),
          confidence: result.data.confidence,
          layer: layer.words.length > 0 ? layer : undefined,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { text: '', confidence: 0, error: `OCR gagal: ${message}` };
      } finally {
        pageProgress = onStatus;
      }
    },
    async terminate() {
      try {
        await worker.terminate();
      } catch {
        /* already gone */
      }
    },
  };
}

// ─── One-off OCR (kept for existing callers) ──────────────────────────────────

/**
 * Run OCR on an image data URL.
 * Never throws: failures come back in `result.error`.
 */
export async function runOCR(
  imageDataUrl: string,
  options: OcrOptions = {},
  onProgress?: (p: OcrProgress) => void,
): Promise<OcrResult> {
  const { lang = 'ind+eng', dryRun = false } = options;
  if (dryRun) return { text: '', confidence: 0 };

  let engine: OcrEngine | null = null;
  try {
    engine = await createOcrEngine(lang, onProgress);
    const result = await engine.recognize(imageDataUrl, { geometryKey: options.geometryKey, onProgress });
    onProgress?.({ status: 'Selesai', progress: 1 });
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { text: '', confidence: 0, error: err instanceof OcrError ? message : `OCR gagal: ${message}` };
  } finally {
    await engine?.terminate();
  }
}

/**
 * Run OCR on multiple pages sequentially, reusing one worker.
 * onPageProgress: called after each page with page index and partial result.
 */
export async function runOCRMultiPage(
  pages: Array<{ id: string; imageDataUrl: string; geometryKey?: string }>,
  options: OcrOptions = {},
  onPageProgress?: (pageIndex: number, result: OcrResult) => void,
): Promise<OcrResult[]> {
  const results: OcrResult[] = [];
  let engine: OcrEngine;
  try {
    engine = await createOcrEngine(options.lang ?? 'ind+eng');
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return pages.map(() => ({ text: '', confidence: 0, error }));
  }
  try {
    for (let i = 0; i < pages.length; i++) {
      const result = await engine.recognize(pages[i].imageDataUrl, { geometryKey: pages[i].geometryKey });
      results.push(result);
      onPageProgress?.(i, result);
    }
  } finally {
    await engine.terminate();
  }
  return results;
}

/**
 * Check if Tesseract.js is available (can be imported).
 * Returns false if the package is not installed.
 */
export async function isOCRAvailable(): Promise<boolean> {
  try {
    await import('tesseract.js');
    return true;
  } catch {
    return false;
  }
}
