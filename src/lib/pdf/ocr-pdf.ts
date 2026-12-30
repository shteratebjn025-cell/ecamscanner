/**
 * OCR a scanned PDF into a searchable PDF, entirely in the browser.
 *
 * Each page is rendered with pdf.js, recognized with Tesseract, and the words
 * are added back onto the ORIGINAL page as an invisible text layer. The page
 * itself is not re-encoded, so image quality and file size are preserved.
 */
import { PDFDocument } from 'pdf-lib';
import { MAX_OUTPUT_PIXELS } from '@/constants';
import type { OcrLayer } from '@/types';
import { OcrError, createOcrEngine, type OcrEngine } from '@/lib/ocr/adapter';
import { PdfToolError } from './errors';
import { getVisualFrame } from './page-geometry';
import { drawOcrLayer, embedOcrFont, placementForVisualFrame } from './ocr-layer';
import {
  closePdfDocument, openPdfDocument, renderPageToCanvas,
  type PDFDocumentProxy,
} from './pdfjs';

export interface OcrPdfOptions {
  /** Tesseract language string: 'ind+eng' | 'ind' | 'eng'. */
  lang: string;
  /** Resolution pages are rendered at for recognition. Higher = more accurate but slower. */
  dpi: number;
  /** Leave pages that already contain selectable text untouched. */
  skipPagesWithText: boolean;
}

export interface OcrPdfProgress {
  /** 0..1 over the whole document. */
  fraction: number;
  label: string;
}

export interface OcrPdfResult {
  bytes: Uint8Array;
  /** 0-based pages that received a text layer. */
  pagesOcred: number[];
  /** Pages skipped because they already had text. */
  pagesSkipped: number[];
  /** Pages where no text was recognized (blank or picture only). */
  pagesBlank: number[];
  pagesFailed: Array<{ pageIndex: number; message: string }>;
  wordCount: number;
  /** Characters a PDF reader can now extract from the OCR'd pages (verified on the output file). */
  extractableChars: number;
}

/** A page with at least this many non-space characters already counts as "has text". */
const MIN_EXISTING_TEXT_CHARS = 20;

async function countPageChars(pdf: PDFDocumentProxy, pageIndex: number): Promise<number> {
  const page = await pdf.getPage(pageIndex + 1);
  try {
    const content = await page.getTextContent();
    let n = 0;
    for (const item of content.items) {
      if ('str' in item) n += item.str.replace(/\s+/g, '').length;
    }
    return n;
  } finally {
    page.cleanup();
  }
}

/** Promise yang ditolak dengan AbortError saat `signal` dibatalkan. */
function abortRejection(signal: AbortSignal): Promise<never> {
  return new Promise<never>((_, reject) => {
    if (signal.aborted) reject(new DOMException('Dibatalkan', 'AbortError'));
    else signal.addEventListener('abort', () => reject(new DOMException('Dibatalkan', 'AbortError')), { once: true });
  });
}

export async function ocrPdf(
  pdfBytes: Uint8Array,
  options: OcrPdfOptions,
  onProgress?: (p: OcrPdfProgress) => void,
  signal?: AbortSignal,
): Promise<OcrPdfResult> {
  if (!(options.dpi >= 72 && options.dpi <= 600)) throw new PdfToolError('Resolusi OCR tidak valid.');

  const pagesSkipped: number[] = [];
  const pagesBlank: number[] = [];
  const pagesFailed: Array<{ pageIndex: number; message: string }> = [];
  const layers = new Map<number, OcrLayer>();

  const pdf = await openPdfDocument(pdfBytes);
  let engine: OcrEngine | null = null;
  // Membatalkan di tengah pengenalan satu halaman: matikan worker agar recognize() segera berhenti.
  const onAbort = () => { void engine?.terminate(); };
  signal?.addEventListener('abort', onAbort);
  try {
    const total = pdf.numPages;
    const report = (fraction: number, label: string) => onProgress?.({ fraction, label });

    for (let i = 0; i < total; i++) {
      signal?.throwIfAborted();
      const where = `Halaman ${i + 1} dari ${total}`;
      report(i / total, `${where}: memeriksa…`);

      if (options.skipPagesWithText && (await countPageChars(pdf, i)) >= MIN_EXISTING_TEXT_CHARS) {
        pagesSkipped.push(i);
        continue;
      }

      // Created on first use, so a document whose pages all have text never downloads the OCR engine.
      if (!engine) {
        const creating = createOcrEngine(options.lang, (p) =>
          report(i / total, `${where}: memuat mesin OCR ${Math.round(p.progress * 100)}%…`));
        try {
          // Batal saat mesin masih dimuat: berhenti menunggu, dan matikan mesin begitu siap.
          engine = signal ? await Promise.race([creating, abortRejection(signal)]) : await creating;
        } catch (err) {
          if (signal?.aborted) {
            void creating.then((e) => e.terminate()).catch(() => undefined);
            throw err;
          }
          throw new PdfToolError(err instanceof OcrError ? err.message : 'Mesin OCR gagal dimuat.');
        }
      }

      report(i / total, `${where}: merender halaman…`);
      const page = await pdf.getPage(i + 1);
      const base = page.getViewport({ scale: 1 });
      page.cleanup();
      const scale = Math.min(options.dpi / 72, Math.sqrt(MAX_OUTPUT_PIXELS / (base.width * base.height)));

      const canvas = await renderPageToCanvas(pdf, i + 1, scale);
      try {
        const recognizing = engine.recognize(canvas, {
          geometryKey: `pdf-page-${i}`,
          onProgress: (p) => report((i + p.progress) / total, `${where}: ${p.status} ${Math.round(p.progress * 100)}%`),
        });
        // Worker yang dimatikan saat batal tidak menyelesaikan promise ini, jadi jangan menunggunya.
        const result = signal ? await Promise.race([recognizing, abortRejection(signal)]) : await recognizing;
        if (result.error) pagesFailed.push({ pageIndex: i, message: result.error });
        else if (!result.layer) pagesBlank.push(i);
        else layers.set(i, result.layer);
      } finally {
        canvas.width = 0; // release the backing store promptly (iOS Safari)
        canvas.height = 0;
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await engine?.terminate();
    closePdfDocument(pdf);
  }

  if (layers.size === 0) {
    if (pagesFailed.length > 0) {
      throw new PdfToolError(
        `OCR gagal di ${pagesFailed.length} halaman. ${pagesFailed[0].message.replace(/^OCR gagal:\s*/, '')}`,
      );
    }
    if (pagesSkipped.length > 0 && pagesBlank.length === 0) {
      throw new PdfToolError(
        'Semua halaman sudah memiliki teks yang bisa dicari. Matikan opsi "Lewati halaman yang sudah punya teks" jika tetap ingin menjalankan OCR.',
      );
    }
    throw new PdfToolError('Tidak ada teks yang dikenali. Coba pilih bahasa lain atau gunakan resolusi yang lebih tinggi.');
  }

  signal?.throwIfAborted();
  // Add the invisible text to the original pages.
  const doc = await PDFDocument.load(pdfBytes);
  const font = await embedOcrFont(doc);
  let wordCount = 0;
  for (const [pageIndex, layer] of layers) {
    const page = doc.getPage(pageIndex);
    wordCount += drawOcrLayer(page, font, layer, placementForVisualFrame(getVisualFrame(page), layer));
  }
  const bytes = await doc.save();

  // Verify on the saved file that a PDF reader really sees the text.
  const check = await openPdfDocument(bytes);
  let extractableChars = 0;
  try {
    for (const pageIndex of layers.keys()) extractableChars += await countPageChars(check, pageIndex);
  } finally {
    closePdfDocument(check);
  }
  if (extractableChars === 0) {
    throw new PdfToolError('Verifikasi gagal: teks hasil OCR tidak terbaca oleh pembaca PDF. Berkas tidak dibuat.');
  }

  return {
    bytes,
    pagesOcred: [...layers.keys()].sort((a, b) => a - b),
    pagesSkipped,
    pagesBlank,
    pagesFailed,
    wordCount,
    extractableChars,
  };
}
