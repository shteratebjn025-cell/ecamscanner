/**
 * Implementasi tiap operasi. Dipakai oleh pdf.worker (jalur utama) dan oleh jalur cadangan
 * di main thread bila browser tidak mendukung Worker/OffscreenCanvas. Tidak boleh memakai DOM.
 */
import { addPageNumbers } from '../page-numbers';
import { addWatermark } from '../watermark';
import { cropPdf } from '../crop';
import { signPdf } from '../sign';
import { extractPages } from '../extract-pages';
import { compressPdf } from '../compress';
import { pdfToImages, zipImages } from '../pdf-to-images';
import { redactPdf } from '../redact';
import { deletePdfPages, mergePdfs, reorderPdfPages, rotatePdfPages, splitPdf } from '../generator';
import { protectPdf, unlockPdf } from '../protect';
import { pdfToMarkdown } from '@/lib/convert/pdf-to-markdown';
import { repairPdf } from '../repair';
import { comparePdfs } from '../compare';
import { applyEdits } from '../edit';
import { fillForm, readFormFields } from '../forms';
import { imagesToPdf } from '../image-to-pdf';
import { pdfToDocx } from '@/lib/convert/pdf-to-docx';
import { pdfToXlsx } from '@/lib/convert/pdf-to-xlsx';
import type { PdfInput, PdfOpName, PdfOps } from './protocol';

export type Report = (fraction: number | null, label?: string) => void;

type Impl<K extends PdfOpName> = (input: PdfOps[K]['in'], report: Report) => Promise<PdfOps[K]['out']>;

async function bytesOf(input: PdfInput): Promise<Uint8Array> {
  return input instanceof File ? new Uint8Array(await input.arrayBuffer()) : input;
}

const frac = (report: Report, label: (d: number, t: number) => string) => (done: number, total: number) =>
  report(done / total, label(done, total));

export const IMPLS: { [K in PdfOpName]: Impl<K> } = {
  merge: async ({ pdfs }, report) => {
    const all: Uint8Array[] = [];
    for (let i = 0; i < pdfs.length; i++) {
      report(0.3 * (i / pdfs.length), `Membaca berkas ${i + 1} dari ${pdfs.length}…`);
      all.push(await bytesOf(pdfs[i]));
    }
    return mergePdfs(all, (d, t) => report(0.3 + 0.65 * (d / t), `Menggabungkan berkas ${d} dari ${t}…`));
  },
  split: async ({ pdf, ranges }, report) =>
    splitPdf(await bytesOf(pdf), ranges, frac(report, (d, t) => `Membuat bagian ${d} dari ${t}…`)),
  extract: async ({ pdf, pageIndices }) => extractPages(await bytesOf(pdf), pageIndices),
  rotate: async ({ pdf, pageIndices, degrees }) => rotatePdfPages(await bytesOf(pdf), pageIndices, degrees),
  delete: async ({ pdf, pageIndices }) => deletePdfPages(await bytesOf(pdf), pageIndices),
  reorder: async ({ pdf, order }) => reorderPdfPages(await bytesOf(pdf), order),
  pageNumbers: async ({ pdf, options }, report) =>
    addPageNumbers(await bytesOf(pdf), options, frac(report, (d, t) => `Memberi nomor halaman ${d} dari ${t}…`)),
  watermark: async ({ pdf, options }, report) =>
    addWatermark(await bytesOf(pdf), options, frac(report, (d, t) => `Memberi watermark halaman ${d} dari ${t}…`)),
  crop: async ({ pdf, options }) => cropPdf(await bytesOf(pdf), options),
  sign: async ({ pdf, placements }, report) =>
    signPdf(await bytesOf(pdf), placements, frac(report, (d, t) => `Menempel tanda tangan ${d} dari ${t}…`)),
  compress: async ({ pdf, level }, report) =>
    compressPdf(await bytesOf(pdf), level, (f, l) => report(f, l)),
  redact: async ({ pdf, boxes, options }, report) =>
    redactPdf(await bytesOf(pdf), boxes, options, frac(report, (d, t) => `Meratakan halaman ${d} dari ${t}…`)),
  pdfToImages: async ({ pdf, dpi, format, baseName }, report) => {
    const { images, downscaledPages } = await pdfToImages(
      await bytesOf(pdf), { dpi, format, baseName }, (f, l) => report(f * 0.92, l),
    );
    report(0.95, 'Membuat ZIP…');
    return { images, downscaledPages, zip: await zipImages(images) };
  },
  protect: async ({ pdf, options }) => protectPdf(await bytesOf(pdf), options),
  unlock: async ({ pdf, password }) => unlockPdf(await bytesOf(pdf), password),
  pdfToMarkdown: async ({ pdf, pageMarkers }, report) =>
    pdfToMarkdown(await bytesOf(pdf), { pageMarkers }, (f, l) => report(f, l)),
  repair: async ({ pdf }, report) => repairPdf(await bytesOf(pdf), (f, l) => report(f, l)),
  compare: async ({ a, b, nameA, nameB }, report) =>
    comparePdfs(await bytesOf(a), await bytesOf(b), { a: nameA, b: nameB }, (f, l) => report(f, l)),
  formRead: async ({ pdf }) => readFormFields(await bytesOf(pdf)),
  formFill: async ({ pdf, values, flatten }) => fillForm(await bytesOf(pdf), values, flatten),
  edit: async ({ pdf, items }, report) =>
    applyEdits(await bytesOf(pdf), items, frac(report, (d, t) => `Menerapkan perubahan ${d} dari ${t}…`)),
  imageToPdf: async ({ files, options }, report) =>
    imagesToPdf(files, options, frac(report, (d, t) => `Memproses gambar ${d} dari ${t}…`)),
  pdfToDocx: async ({ pdf }, report) => pdfToDocx(await bytesOf(pdf), (f, l) => report(f, l)),
  pdfToXlsx: async ({ pdf, layout }, report) => pdfToXlsx(await bytesOf(pdf), layout, (f, l) => report(f, l)),
};
