import { PDFDocument } from 'pdf-lib';
import { PdfToolError } from './errors';
import { getVisualFrame, visualToUser } from './page-geometry';

/** Margins to remove, as a percentage (0..100) of the displayed page size. */
export interface CropMargins {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface CropOptions {
  margins: CropMargins;
  scope: 'current' | 'all';
  /** 0-based page used when scope is "current". */
  currentPageIndex: number;
}

/** Keep at least this much of the page visible. */
const MIN_REMAINING_PERCENT = 10;

export function validateCropMargins(m: CropMargins): void {
  const values = [m.top, m.bottom, m.left, m.right];
  if (values.some((v) => !Number.isFinite(v) || v < 0)) {
    throw new PdfToolError('Margin potong tidak boleh negatif.');
  }
  if (m.left + m.right > 100 - MIN_REMAINING_PERCENT || m.top + m.bottom > 100 - MIN_REMAINING_PERCENT) {
    throw new PdfToolError('Area potong terlalu besar. Sisakan minimal 10% lebar dan tinggi halaman.');
  }
}

/**
 * Crop by setting each page's CropBox (non-destructive: the content outside the
 * box is hidden by viewers but still exists in the file).
 *
 * Margins are given in what the user sees; they are converted to user space so
 * rotated pages and pages that already have a CropBox are handled correctly.
 * PDF's Y axis starts at the bottom, which `visualToUser` accounts for.
 */
export async function cropPdf(pdfBytes: Uint8Array, options: CropOptions): Promise<Uint8Array> {
  validateCropMargins(options.margins);
  const doc = await PDFDocument.load(pdfBytes);
  const pages = doc.getPages();

  let targets: number[];
  if (options.scope === 'all') {
    targets = pages.map((_, i) => i);
  } else {
    if (options.currentPageIndex < 0 || options.currentPageIndex >= pages.length) {
      throw new PdfToolError('Halaman yang dipilih tidak ditemukan.');
    }
    targets = [options.currentPageIndex];
  }

  const { top, bottom, left, right } = options.margins;
  for (const i of targets) {
    const page = pages[i];
    const frame = getVisualFrame(page);

    // Visible rectangle in visual coordinates (origin bottom-left).
    const vx0 = (left / 100) * frame.width;
    const vx1 = frame.width - (right / 100) * frame.width;
    const vy0 = (bottom / 100) * frame.height;
    const vy1 = frame.height - (top / 100) * frame.height;

    const a = visualToUser(frame, vx0, vy0);
    const b = visualToUser(frame, vx1, vy1);
    page.setCropBox(
      Math.min(a.x, b.x),
      Math.min(a.y, b.y),
      Math.abs(b.x - a.x),
      Math.abs(b.y - a.y),
    );
  }
  return doc.save();
}
