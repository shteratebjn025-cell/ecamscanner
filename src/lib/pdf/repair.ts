/**
 * Perbaikan PDF dasar, 100% di perangkat. Dua strategi:
 * 1. Struktural: baca dokumen dengan toleran lalu salin tiap halaman ke dokumen baru. Teks dan
 *    gambar tetap utuh. Halaman yang rusak dilewati.
 * 2. Render ulang (cadangan): bila struktur tak terbaca, pdf.js (lebih toleran) merender halaman
 *    yang masih bisa dibuka menjadi gambar. Teks tidak bisa dipilih lagi (jalankan OCR PDF).
 * Perbaikan setingkat qpdf (xref rusak parah, stream korup) belum tersedia.
 */
import { PDFDocument } from 'pdf-lib';
import { MAX_OUTPUT_PIXELS } from '@/constants';
import { PdfToolError } from './errors';
import {
  canvasToBlob, closePdfDocument, openPdfDocument, releaseCanvas, renderPageToAnyCanvas,
} from './pdfjs';

export type RepairMethod = 'structural' | 'rebuild';

export interface RepairResult {
  bytes: Uint8Array;
  method: RepairMethod;
  pagesTotal: number;
  pagesRecovered: number;
  /** 1-based nomor halaman yang tidak bisa dipulihkan. */
  pagesLost: number[];
}

const REBUILD_DPI = 150;

function isEncryptedError(err: unknown): boolean {
  const text = `${err instanceof Error ? `${err.name} ${err.message}` : String(err)}`.toLowerCase();
  return text.includes('encrypted') || text.includes('password');
}

async function structural(bytes: Uint8Array, report: (f: number, l: string) => void): Promise<RepairResult | null> {
  let src: PDFDocument;
  try {
    src = await PDFDocument.load(bytes, { throwOnInvalidObject: false, updateMetadata: false });
  } catch (err) {
    if (isEncryptedError(err)) throw err;
    return null;
  }
  const total = src.getPageCount();
  if (total === 0) return null;
  const out = await PDFDocument.create();
  const lost: number[] = [];
  for (let i = 0; i < total; i++) {
    report(0.1 + 0.8 * (i / total), `Memulihkan halaman ${i + 1} dari ${total}…`);
    try {
      const [page] = await out.copyPages(src, [i]);
      out.addPage(page);
    } catch {
      lost.push(i + 1);
    }
  }
  if (out.getPageCount() === 0) return null;
  const saved = await out.save();
  return { bytes: saved, method: 'structural', pagesTotal: total, pagesRecovered: out.getPageCount(), pagesLost: lost };
}

async function rebuild(bytes: Uint8Array, report: (f: number, l: string) => void): Promise<RepairResult | null> {
  let pdf;
  try {
    pdf = await openPdfDocument(bytes);
  } catch (err) {
    if (isEncryptedError(err)) throw err;
    return null;
  }
  try {
    const total = pdf.numPages;
    const out = await PDFDocument.create();
    const lost: number[] = [];
    for (let n = 1; n <= total; n++) {
      report(0.1 + 0.8 * (n / total), `Merender ulang halaman ${n} dari ${total}…`);
      try {
        const page = await pdf.getPage(n);
        const base = page.getViewport({ scale: 1 });
        page.cleanup();
        const scale = Math.min(REBUILD_DPI / 72, Math.sqrt(MAX_OUTPUT_PIXELS / (base.width * base.height)));
        const canvas = await renderPageToAnyCanvas(pdf, n, scale);
        try {
          const jpeg = new Uint8Array(await (await canvasToBlob(canvas, 'image/jpeg', 0.9)).arrayBuffer());
          const image = await out.embedJpg(jpeg);
          out.addPage([base.width, base.height]).drawImage(image, { x: 0, y: 0, width: base.width, height: base.height });
        } finally {
          releaseCanvas(canvas);
        }
      } catch {
        lost.push(n);
      }
    }
    if (out.getPageCount() === 0) return null;
    return { bytes: await out.save(), method: 'rebuild', pagesTotal: total, pagesRecovered: out.getPageCount(), pagesLost: lost };
  } finally {
    closePdfDocument(pdf);
  }
}

export async function repairPdf(
  bytes: Uint8Array,
  report: (fraction: number, label: string) => void,
): Promise<RepairResult> {
  report(0.05, 'Memeriksa struktur PDF…');
  const first = await structural(bytes, report);
  // Strukturnya terbaca dan semua halaman selamat: selesai.
  if (first && first.pagesLost.length === 0) return first;

  report(0.5, 'Mencoba cara cadangan…');
  const second = await rebuild(bytes, report);
  // Pilih hasil yang menyelamatkan lebih banyak halaman; seri: pertahankan yang struktural (teks utuh).
  const best = [first, second]
    .filter((r): r is RepairResult => r !== null)
    .sort((a, b) => b.pagesRecovered - a.pagesRecovered || (a.method === 'structural' ? -1 : 1))[0];
  if (!best) {
    throw new PdfToolError(
      'PDF ini tidak bisa dipulihkan. Kerusakannya terlalu parah untuk perbaikan di perangkat. Coba unduh ulang berkas aslinya.',
    );
  }
  return best;
}
