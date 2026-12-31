/**
 * pdfjs-dist helpers shared by the PDF tools (previews, thumbnails, history).
 * Loaded lazily so pdf.js is only downloaded when a tool needs it.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PdfToolError } from './errors';

const WORKER_SRC = '/workers/pdf.worker.min.mjs';

export type { PDFDocumentProxy };

/**
 * Open a PDF with pdf.js. The bytes are copied because pdf.js transfers the
 * buffer to its worker, which would otherwise detach the caller's array.
 */
export async function openPdfDocument(bytes: Uint8Array, password?: string): Promise<PDFDocumentProxy> {
  const pdfjs = await import('pdfjs-dist');
  // URL absolut: di dalam Web Worker, path relatif akan dihitung dari lokasi skrip worker.
  const workerSrc = new URL(WORKER_SRC, self.location.href).href;
  if (pdfjs.GlobalWorkerOptions.workerSrc !== workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  }
  // Di Web Worker tidak ada `document`: pdf.js butuh pabrik canvas sendiri untuk canvas sementara
  // (mis. saat mengecilkan gambar besar). Tanpa ini render gagal dengan "reading 'createElement'".
  const params: Parameters<typeof pdfjs.getDocument>[0] = { data: bytes.slice(), ...(password ? { password } : {}) };
  if (typeof document === 'undefined') (params as Record<string, unknown>).CanvasFactory = OffscreenCanvasFactory;
  return pdfjs.getDocument(params).promise;
}

/** Pabrik canvas pdf.js untuk Web Worker (kontrak sama dengan BaseCanvasFactory bawaan pdf.js). */
class OffscreenCanvasFactory {
  create(width: number, height: number) {
    if (width <= 0 || height <= 0) throw new Error('Invalid canvas size');
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, context: canvas.getContext('2d', { willReadFrequently: true }) };
  }
  reset(cc: { canvas: OffscreenCanvas | null }, width: number, height: number) {
    if (!cc.canvas) throw new Error('Canvas is not specified');
    if (width <= 0 || height <= 0) throw new Error('Invalid canvas size');
    cc.canvas.width = width;
    cc.canvas.height = height;
  }
  destroy(cc: { canvas: OffscreenCanvas | null; context: unknown }) {
    if (!cc.canvas) throw new Error('Canvas is not specified');
    cc.canvas.width = cc.canvas.height = 0;
    cc.canvas = null;
    cc.context = null;
  }
  getNoAlphaContext(canvas: OffscreenCanvas) {
    return canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  }
}

export interface RenderedPage {
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Render a 1-based page to a JPEG data URL, scaled so its width equals
 * `targetWidth` px. The page /Rotate and CropBox are honored by pdf.js.
 */
export async function renderPageToDataUrl(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  targetWidth: number,
  quality = 0.8,
): Promise<RenderedPage> {
  const page = await pdf.getPage(pageNumber);
  try {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: targetWidth / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new PdfToolError('Browser tidak mendukung canvas yang dibutuhkan untuk pratinjau.');
    // JPEG has no alpha; paint white so transparent PDF areas don't turn black.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const out = { dataUrl, width: canvas.width, height: canvas.height };
    canvas.width = 0; // release backing store promptly (matters on iOS Safari)
    canvas.height = 0;
    return out;
  } finally {
    page.cleanup();
  }
}

/** Release the worker and memory held by a document opened with `openPdfDocument`. */
export function closePdfDocument(pdf: PDFDocumentProxy): void {
  void pdf.loadingTask.destroy().catch(() => undefined);
}

/**
 * Render a 1-based page to a canvas at `scale` (relative to 72 dpi points).
 * The caller owns the canvas and should set its width/height to 0 when done.
 */
export async function renderPageToCanvas(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  scale: number,
): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(pageNumber);
  try {
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new PdfToolError('Browser tidak mendukung canvas yang dibutuhkan untuk merender halaman.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    return canvas;
  } finally {
    page.cleanup();
  }
}

/** Canvas di main thread (HTMLCanvasElement) atau di Web Worker (OffscreenCanvas). */
export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

export function createCanvas(width: number, height: number): AnyCanvas {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}

export function releaseCanvas(canvas: AnyCanvas): void {
  canvas.width = 0; // lepas backing store segera (penting di iOS Safari)
  canvas.height = 0;
}

/** Canvas -> Blob untuk kedua jenis canvas. */
export async function canvasToBlob(canvas: AnyCanvas, mime: string, quality?: number): Promise<Blob> {
  const blob: Blob | null = 'convertToBlob' in canvas
    ? await canvas.convertToBlob({ type: mime, quality })
    : await new Promise<Blob | null>((res) => canvas.toBlob(res, mime, quality));
  if (!blob) {
    throw new PdfToolError('Halaman terlalu besar untuk diproses di perangkat ini. Coba resolusi yang lebih rendah.');
  }
  return blob;
}

/** Seperti `renderPageToCanvas`, tetapi juga jalan di Web Worker. Pemanggil wajib `releaseCanvas`. */
export async function renderPageToAnyCanvas(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  scale: number,
): Promise<AnyCanvas> {
  const page = await pdf.getPage(pageNumber);
  try {
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(viewport.width, viewport.height);
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) throw new PdfToolError('Browser tidak mendukung canvas yang dibutuhkan untuk merender halaman.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas: canvas as HTMLCanvasElement, canvasContext: ctx as CanvasRenderingContext2D, viewport }).promise;
    return canvas;
  } finally {
    page.cleanup();
  }
}
