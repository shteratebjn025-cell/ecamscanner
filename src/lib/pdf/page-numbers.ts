import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { PdfToolError } from './errors';
import { getVisualFrame, visualToUser, visualToUserAngle } from './page-geometry';
import { degrees } from 'pdf-lib';

export type PageNumberFormat = 'plain' | 'of-total' | 'full';
export type PageNumberVertical = 'top' | 'bottom';
export type PageNumberHorizontal = 'left' | 'center' | 'right';

export interface PageNumberOptions {
  vertical: PageNumberVertical;
  horizontal: PageNumberHorizontal;
  format: PageNumberFormat;
  fontSize: number;
  /** Distance from the page edge, in points. */
  margin: number;
  /** Number printed on the first numbered page. */
  startNumber: number;
  /** 0-based pages to number, or null for all pages. */
  pageIndices: number[] | null;
}

export const PAGE_NUMBER_FORMAT_LABELS: Record<PageNumberFormat, string> = {
  plain: '1',
  'of-total': '1 / N',
  full: 'Halaman 1 dari N',
};

/**
 * `n` is the number to print and `last` the last number in the sequence
 * (the "N" in "1 / N").
 */
export function formatPageLabel(format: PageNumberFormat, n: number, last: number): string {
  switch (format) {
    case 'of-total': return `${n} / ${last}`;
    case 'full':     return `Halaman ${n} dari ${last}`;
    default:         return `${n}`;
  }
}

export async function addPageNumbers(
  pdfBytes: Uint8Array,
  options: PageNumberOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  if (!Number.isInteger(options.startNumber) || options.startNumber < 0) {
    throw new PdfToolError('Nomor mulai harus berupa bilangan bulat 0 atau lebih.');
  }
  if (options.fontSize < 4 || options.fontSize > 72) {
    throw new PdfToolError('Ukuran font harus antara 4 dan 72.');
  }

  const doc = await PDFDocument.load(pdfBytes);
  const pages = doc.getPages();
  const targets = options.pageIndices ?? pages.map((_, i) => i);
  if (targets.length === 0) throw new PdfToolError('Tidak ada halaman yang dipilih.');
  if (targets.some((i) => i < 0 || i >= pages.length)) {
    throw new PdfToolError(`Ada nomor halaman di luar jangkauan. PDF ini memiliki ${pages.length} halaman.`);
  }

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const last = options.startNumber + targets.length - 1;
  const color = rgb(0.1, 0.1, 0.1);
  const capHeight = options.fontSize * 0.72;

  targets.forEach((pageIndex, position) => {
    const page = pages[pageIndex];
    const frame = getVisualFrame(page);
    const label = formatPageLabel(options.format, options.startNumber + position, last);
    const textWidth = font.widthOfTextAtSize(label, options.fontSize);

    let vx: number;
    switch (options.horizontal) {
      case 'left':  vx = options.margin; break;
      case 'right': vx = frame.width - options.margin - textWidth; break;
      default:      vx = (frame.width - textWidth) / 2;
    }
    const vy = options.vertical === 'bottom'
      ? options.margin
      : frame.height - options.margin - capHeight;

    const { x, y } = visualToUser(frame, vx, vy);
    page.drawText(label, {
      x,
      y,
      size: options.fontSize,
      font,
      color,
      rotate: degrees(visualToUserAngle(frame, 0)),
    });
    onProgress?.(position + 1, targets.length);
  });

  return doc.save();
}
