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
export async function openPdfDocument(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const pdfjs = await import('pdfjs-dist');
  if (pdfjs.GlobalWorkerOptions.workerSrc !== WORKER_SRC) {
    pdfjs.GlobalWorkerOptions.workerSrc = WORKER_SRC;
  }
  return pdfjs.getDocument({ data: bytes.slice() }).promise;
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
