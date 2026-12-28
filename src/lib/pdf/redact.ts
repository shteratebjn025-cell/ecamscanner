/**
 * Permanent redaction by flattening.
 *
 * A black rectangle drawn over a page only hides content visually: the text and
 * images underneath stay in the file and can be copied out. So every page that
 * has a redaction box is rendered to pixels, the boxes are painted INTO those
 * pixels, and the page is replaced by that picture in a brand-new PDF. The
 * original page objects never reach the output file.
 */
import { PDFDocument } from 'pdf-lib';
import { MAX_OUTPUT_PIXELS } from '@/constants';
import { PdfToolError } from './errors';
import { closePdfDocument, openPdfDocument } from './pdfjs';

/** A box in page-relative coordinates (0..1), origin at the TOP-LEFT of the displayed page. */
export interface RedactBox {
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RedactOptions {
  /** Solid fill, "#rrggbb". */
  colorHex: string;
  /** Render scale relative to 72 dpi points. Default 2.0 (144 dpi). */
  scale?: number;
}

export interface RedactResult {
  bytes: Uint8Array;
  /** 0-based pages that were flattened. */
  redactedPages: number[];
}

export interface FlattenedPage {
  jpeg: Uint8Array;
  /** Page size in PDF points (as displayed). */
  widthPt: number;
  heightPt: number;
}

const DEFAULT_SCALE = 2.0;
const JPEG_QUALITY = 0.92;
const HEX = /^#[0-9a-f]{6}$/i;

export function validateRedactBoxes(boxes: RedactBox[], pageCount: number): void {
  if (boxes.length === 0) throw new PdfToolError('Gambar minimal satu kotak sensor di atas halaman.');
  for (const b of boxes) {
    if (b.pageIndex < 0 || b.pageIndex >= pageCount) {
      throw new PdfToolError(`Halaman ${b.pageIndex + 1} tidak ada. PDF ini memiliki ${pageCount} halaman.`);
    }
    const ok = [b.x, b.y, b.width, b.height].every(Number.isFinite)
      && b.width > 0 && b.height > 0
      && b.x >= -1e-6 && b.y >= -1e-6
      && b.x + b.width <= 1 + 1e-6 && b.y + b.height <= 1 + 1e-6;
    if (!ok) throw new PdfToolError('Ada kotak sensor yang posisinya tidak valid. Hapus lalu gambar ulang.');
  }
}

/**
 * Assemble the output: untouched pages are copied from the source, redacted
 * pages are replaced by their flattened image. Built in a NEW document on
 * purpose. Editing the source in place would leave the removed pages' objects
 * orphaned inside the saved file. Document metadata is deliberately not carried over.
 */
export async function buildRedactedPdf(
  sourceBytes: Uint8Array,
  flattened: Map<number, FlattenedPage>,
): Promise<Uint8Array> {
  const src = await PDFDocument.load(sourceBytes);
  const out = await PDFDocument.create();
  const total = src.getPageCount();

  const keep = Array.from({ length: total }, (_, i) => i).filter((i) => !flattened.has(i));
  // One copyPages call so shared resources (fonts, images) are copied once.
  const copied = keep.length > 0 ? await out.copyPages(src, keep) : [];
  const copiedByIndex = new Map(keep.map((pageIndex, k) => [pageIndex, copied[k]]));

  for (let i = 0; i < total; i++) {
    const flat = flattened.get(i);
    if (flat) {
      const image = await out.embedJpg(flat.jpeg);
      const page = out.addPage([flat.widthPt, flat.heightPt]);
      page.drawImage(image, { x: 0, y: 0, width: flat.widthPt, height: flat.heightPt });
    } else {
      const page = copiedByIndex.get(i);
      if (page) out.addPage(page);
    }
  }
  return out.save();
}

function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new PdfToolError('Halaman terlalu besar untuk diproses di perangkat ini. Coba berkas dengan halaman lebih kecil.'));
          return;
        }
        resolve(new Uint8Array(await blob.arrayBuffer()));
      },
      'image/jpeg',
      JPEG_QUALITY,
    );
  });
}

/**
 * Confirm that the flattened pages carry no selectable text any more.
 * (A page that is just a picture has an empty text layer.)
 */
export async function pagesHaveNoText(pdfBytes: Uint8Array, pageIndices: number[]): Promise<boolean> {
  const pdf = await openPdfDocument(pdfBytes);
  try {
    for (const i of pageIndices) {
      const page = await pdf.getPage(i + 1);
      const text = await page.getTextContent();
      page.cleanup();
      if (text.items.length > 0) return false;
    }
    return true;
  } finally {
    closePdfDocument(pdf);
  }
}

export async function redactPdf(
  pdfBytes: Uint8Array,
  boxes: RedactBox[],
  options: RedactOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<RedactResult> {
  if (!HEX.test(options.colorHex)) throw new PdfToolError('Warna kotak sensor tidak valid.');
  const requestedScale = options.scale ?? DEFAULT_SCALE;
  if (!(requestedScale > 0 && requestedScale <= 4)) throw new PdfToolError('Skala render tidak valid.');

  const byPage = new Map<number, RedactBox[]>();
  for (const b of boxes) {
    const list = byPage.get(b.pageIndex) ?? [];
    list.push(b);
    byPage.set(b.pageIndex, list);
  }

  const pdf = await openPdfDocument(pdfBytes);
  const flattened = new Map<number, FlattenedPage>();
  try {
    validateRedactBoxes(boxes, pdf.numPages);
    const pageIndices = [...byPage.keys()].sort((a, b) => a - b);

    for (let n = 0; n < pageIndices.length; n++) {
      const pageIndex = pageIndices[n];
      const page = await pdf.getPage(pageIndex + 1);
      try {
        const base = page.getViewport({ scale: 1 });
        // Respect the global pixel cap so very large pages do not exhaust memory.
        const scale = Math.min(requestedScale, Math.sqrt(MAX_OUTPUT_PIXELS / (base.width * base.height)));
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new PdfToolError('Browser tidak mendukung canvas yang dibutuhkan untuk menyensor.');

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;

        // Paint the boxes into the pixels. Snap outward so no partial edge pixel of the text survives.
        ctx.fillStyle = options.colorHex;
        for (const b of byPage.get(pageIndex) ?? []) {
          const x0 = Math.max(0, Math.floor(b.x * canvas.width));
          const y0 = Math.max(0, Math.floor(b.y * canvas.height));
          const x1 = Math.min(canvas.width, Math.ceil((b.x + b.width) * canvas.width));
          const y1 = Math.min(canvas.height, Math.ceil((b.y + b.height) * canvas.height));
          ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        }

        const jpeg = await canvasToJpeg(canvas);
        canvas.width = 0; // free the backing store promptly (iOS Safari)
        canvas.height = 0;
        flattened.set(pageIndex, { jpeg, widthPt: base.width, heightPt: base.height });
      } finally {
        page.cleanup();
      }
      onProgress?.(n + 1, pageIndices.length);
    }
  } finally {
    closePdfDocument(pdf);
  }

  const bytes = await buildRedactedPdf(pdfBytes, flattened);
  const redactedPages = [...flattened.keys()].sort((a, b) => a - b);

  // Last line of defence: refuse to hand over a file that still exposes text on a "redacted" page.
  if (!(await pagesHaveNoText(bytes, redactedPages))) {
    throw new PdfToolError('Verifikasi gagal: masih ada teks yang bisa dipilih di halaman yang disensor. Berkas tidak dibuat demi keamanan.');
  }
  return { bytes, redactedPages };
}
