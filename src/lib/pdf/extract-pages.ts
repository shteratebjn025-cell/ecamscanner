import { PDFDocument } from 'pdf-lib';
import { PdfToolError } from './errors';

/** Build a new PDF containing the given 0-based pages (in the given order). */
export async function extractPages(pdfBytes: Uint8Array, pageIndices: number[]): Promise<Uint8Array> {
  if (pageIndices.length === 0) throw new PdfToolError('Pilih minimal satu halaman untuk diekstrak.');
  const src = await PDFDocument.load(pdfBytes);
  const total = src.getPageCount();
  if (pageIndices.some((i) => i < 0 || i >= total)) {
    throw new PdfToolError(`Ada nomor halaman di luar jangkauan. PDF ini memiliki ${total} halaman.`);
  }
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, pageIndices);
  pages.forEach((p) => out.addPage(p));
  return out.save();
}
