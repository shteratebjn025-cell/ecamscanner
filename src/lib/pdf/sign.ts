import { PDFDocument, degrees, type PDFImage } from 'pdf-lib';
import { PdfToolError } from './errors';
import { getVisualFrame, visualToUser, visualToUserAngle } from './page-geometry';

/**
 * A signature placed on a page, in coordinates relative to the page as it is
 * DISPLAYED (after /Rotate and CropBox), origin at the TOP-LEFT:
 *   x, y  = top-left corner of the image, as a fraction (0..1) of page width / height
 *   width = image width as a fraction of page width
 * The height follows from the image's own aspect ratio.
 */
export interface SignaturePlacement {
  pageIndex: number;
  /** Placements sharing a key reuse one embedded image. */
  imageKey: string;
  /** PNG bytes. */
  imageBytes: Uint8Array;
  x: number;
  y: number;
  width: number;
}

/** Height fraction of a placement: fw * pageAspect / imageAspect (aspects are width / height). */
export function placementHeightFraction(widthFraction: number, pageAspect: number, imageAspect: number): number {
  return (widthFraction * pageAspect) / imageAspect;
}

const TOLERANCE = 0.02;

export async function signPdf(
  pdfBytes: Uint8Array,
  placements: SignaturePlacement[],
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  if (placements.length === 0) throw new PdfToolError('Tempelkan minimal satu tanda tangan ke halaman.');

  const doc = await PDFDocument.load(pdfBytes);
  const pages = doc.getPages();
  const embedded = new Map<string, PDFImage>();

  for (let n = 0; n < placements.length; n++) {
    const p = placements[n];
    if (p.pageIndex < 0 || p.pageIndex >= pages.length) {
      throw new PdfToolError(`Halaman ${p.pageIndex + 1} tidak ada. PDF ini memiliki ${pages.length} halaman.`);
    }
    if (![p.x, p.y, p.width].every(Number.isFinite) || p.width <= 0 || p.width > 1) {
      throw new PdfToolError('Ukuran atau posisi tanda tangan tidak valid.');
    }

    let image = embedded.get(p.imageKey);
    if (!image) {
      try {
        image = await doc.embedPng(p.imageBytes);
      } catch {
        throw new PdfToolError('Gambar tanda tangan tidak bisa dibaca. Buat ulang tanda tangannya.');
      }
      embedded.set(p.imageKey, image);
    }

    const frame = getVisualFrame(pages[p.pageIndex]);
    const wPts = p.width * frame.width;
    const hPts = wPts * (image.height / image.width);

    if (
      p.x < -TOLERANCE || p.y < -TOLERANCE ||
      p.x * frame.width + wPts > frame.width * (1 + TOLERANCE) ||
      p.y * frame.height + hPts > frame.height * (1 + TOLERANCE)
    ) {
      throw new PdfToolError(`Tanda tangan di halaman ${p.pageIndex + 1} keluar dari batas halaman. Geser ke dalam halaman.`);
    }

    // Screen (top-left origin) -> visual bottom-left origin -> user space (rotation / CropBox aware).
    const vx = p.x * frame.width;
    const vyBottom = frame.height - p.y * frame.height - hPts;
    const { x, y } = visualToUser(frame, vx, vyBottom);

    pages[p.pageIndex].drawImage(image, {
      x,
      y,
      width: wPts,
      height: hPts,
      rotate: degrees(visualToUserAngle(frame, 0)),
    });
    onProgress?.(n + 1, placements.length);
  }

  return doc.save();
}
