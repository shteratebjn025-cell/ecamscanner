/**
 * Bandingkan dua PDF: selisih teks per kata dan selisih visual per piksel, hasilnya berupa
 * laporan PDF. Semua dikerjakan di perangkat, dan tool ini cocok dijalankan di Web Worker.
 */
import { PdfWriter, type Run } from '@/lib/convert/pdf-writer';
import { extractPageText } from '@/lib/convert/pdf-text';
import { PdfToolError } from './errors';
import {
  canvasToBlob, closePdfDocument, createCanvas, openPdfDocument, releaseCanvas, renderPageToAnyCanvas,
  type AnyCanvas, type PDFDocumentProxy,
} from './pdfjs';

export type PageStatus = 'same' | 'changed' | 'only-a' | 'only-b';

export interface CompareResult {
  bytes: Uint8Array;
  pagesA: number;
  pagesB: number;
  /** 1-based halaman yang berbeda (termasuk yang hanya ada di salah satu berkas). */
  changedPages: number[];
  wordsAdded: number;
  wordsRemoved: number;
  identical: boolean;
}

interface DiffOp { t: '=' | '+' | '-'; w: string }

const MAX_LCS_CELLS = 4_000_000;
const PIXEL_THRESHOLD = 48;
const CHANGED_PIXEL_RATIO = 0.0003;
const MAX_PIXELS_LONG_SIDE = 1400;
const MAX_COMPARE_PAGES = 150;

/** Selisih kata (LCS). Awalan/akhiran yang sama dipangkas dulu; bagian tengah yang terlalu besar dianggap berubah total. */
export function diffWords(a: string[], b: string[]): DiffOp[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }

  const ops: DiffOp[] = a.slice(0, start).map((w) => ({ t: '=', w }));
  const A = a.slice(start, endA);
  const B = b.slice(start, endB);

  if (A.length * B.length > MAX_LCS_CELLS) {
    ops.push(...A.map((w): DiffOp => ({ t: '-', w })), ...B.map((w): DiffOp => ({ t: '+', w })));
  } else if (A.length === 0 || B.length === 0) {
    ops.push(...A.map((w): DiffOp => ({ t: '-', w })), ...B.map((w): DiffOp => ({ t: '+', w })));
  } else {
    const cols = B.length + 1;
    const lcs = new Int32Array((A.length + 1) * cols);
    for (let i = A.length - 1; i >= 0; i--) {
      for (let j = B.length - 1; j >= 0; j--) {
        lcs[i * cols + j] = A[i] === B[j]
          ? lcs[(i + 1) * cols + j + 1] + 1
          : Math.max(lcs[(i + 1) * cols + j], lcs[i * cols + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < A.length && j < B.length) {
      if (A[i] === B[j]) { ops.push({ t: '=', w: A[i] }); i++; j++; }
      else if (lcs[(i + 1) * cols + j] >= lcs[i * cols + j + 1]) ops.push({ t: '-', w: A[i++] });
      else ops.push({ t: '+', w: B[j++] });
    }
    while (i < A.length) ops.push({ t: '-', w: A[i++] });
    while (j < B.length) ops.push({ t: '+', w: B[j++] });
  }
  ops.push(...a.slice(endA).map((w): DiffOp => ({ t: '=', w })));
  return ops;
}

interface Chunk { context: string; removed: string; added: string }

function toChunks(ops: DiffOp[]): Chunk[] {
  const chunks: Chunk[] = [];
  let i = 0;
  while (i < ops.length) {
    if (ops[i].t === '=') { i++; continue; }
    const context = ops.slice(Math.max(0, i - 4), i).filter((o) => o.t === '=').map((o) => o.w).join(' ');
    const removed: string[] = [];
    const added: string[] = [];
    while (i < ops.length && ops[i].t !== '=') {
      (ops[i].t === '-' ? removed : added).push(ops[i].w);
      i++;
    }
    chunks.push({ context, removed: removed.join(' '), added: added.join(' ') });
  }
  return chunks;
}

const clip = (s: string, n = 260) => (s.length > n ? `${s.slice(0, n)}…` : s);

async function pageWords(pdf: PDFDocumentProxy, n: number): Promise<string[]> {
  const page = await extractPageText(pdf, n);
  return page.lines.map((l) => l.text).join(' ').split(/\s+/).filter(Boolean);
}

function getImageData(canvas: AnyCanvas): ImageData {
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Bandingkan piksel halaman A dan B (B diskalakan ke ukuran A). Mengembalikan overlay JPEG bila berbeda. */
async function visualDiff(
  pdfA: PDFDocumentProxy, pdfB: PDFDocumentProxy, n: number,
): Promise<{ ratio: number; overlay: Uint8Array | null; sizeMismatch: boolean }> {
  const pageA = await pdfA.getPage(n);
  const baseA = pageA.getViewport({ scale: 1 });
  pageA.cleanup();
  const pageB = await pdfB.getPage(n);
  const baseB = pageB.getViewport({ scale: 1 });
  pageB.cleanup();

  const scale = Math.min(1.5, MAX_PIXELS_LONG_SIDE / Math.max(baseA.width, baseA.height));
  const canvasA = await renderPageToAnyCanvas(pdfA, n, scale);
  const canvasB = await renderPageToAnyCanvas(pdfB, n, scale * (baseA.width / baseB.width));
  const w = canvasA.width;
  const h = canvasA.height;
  const sizeMismatch = Math.abs(baseA.width / baseA.height - baseB.width / baseB.height) > 0.01;
  try {
    // Samakan ukuran B ke A sebelum membandingkan.
    const scaledB = createCanvas(w, h);
    const sctx = scaledB.getContext('2d') as CanvasRenderingContext2D;
    sctx.fillStyle = '#ffffff';
    sctx.fillRect(0, 0, w, h);
    sctx.drawImage(canvasB as CanvasImageSource, 0, 0, w, h);
    const a = getImageData(canvasA).data;
    const bImg = getImageData(scaledB);
    const b = bImg.data;
    releaseCanvas(scaledB);

    const mask = new Uint8Array(w * h);
    let diff = 0;
    for (let p = 0, o = 0; p < mask.length; p++, o += 4) {
      const d = Math.max(Math.abs(a[o] - b[o]), Math.abs(a[o + 1] - b[o + 1]), Math.abs(a[o + 2] - b[o + 2]));
      if (d > PIXEL_THRESHOLD) { mask[p] = 1; diff++; }
    }
    const ratio = diff / mask.length;
    if (ratio <= CHANGED_PIXEL_RATIO && !sizeMismatch) return { ratio, overlay: null, sizeMismatch };

    // Overlay: halaman B dipudarkan, area berbeda diberi warna merah (dilebarkan 1 piksel agar terlihat).
    const out = new ImageData(w, h);
    const o = out.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        const q = p * 4;
        let hit = mask[p] === 1;
        if (!hit && x > 0 && y > 0 && x < w - 1 && y < h - 1) {
          hit = mask[p - 1] === 1 || mask[p + 1] === 1 || mask[p - w] === 1 || mask[p + w] === 1;
        }
        if (hit) { o[q] = 225; o[q + 1] = 35; o[q + 2] = 35; }
        else { o[q] = 255 - (255 - b[q]) * 0.35; o[q + 1] = 255 - (255 - b[q + 1]) * 0.35; o[q + 2] = 255 - (255 - b[q + 2]) * 0.35; }
        o[q + 3] = 255;
      }
    }
    const overlayCanvas = createCanvas(w, h);
    (overlayCanvas.getContext('2d') as CanvasRenderingContext2D).putImageData(out, 0, 0);
    const blob = await canvasToBlob(overlayCanvas, 'image/jpeg', 0.8);
    releaseCanvas(overlayCanvas);
    return { ratio, overlay: new Uint8Array(await blob.arrayBuffer()), sizeMismatch };
  } finally {
    releaseCanvas(canvasA);
    releaseCanvas(canvasB);
  }
}

const STATUS_LABEL: Record<PageStatus, string> = {
  same: 'Sama',
  changed: 'Berbeda',
  'only-a': 'Hanya di berkas asli',
  'only-b': 'Hanya di berkas revisi',
};

export async function comparePdfs(
  bytesA: Uint8Array,
  bytesB: Uint8Array,
  names: { a: string; b: string },
  report: (fraction: number, label: string) => void,
): Promise<CompareResult> {
  const pdfA = await openPdfDocument(bytesA);
  let pdfB: PDFDocumentProxy | null = null;
  try {
    pdfB = await openPdfDocument(bytesB);
    const pagesA = pdfA.numPages;
    const pagesB = pdfB.numPages;
    const total = Math.max(pagesA, pagesB);
    if (total > MAX_COMPARE_PAGES) {
      throw new PdfToolError(`Perbandingan dibatasi ${MAX_COMPARE_PAGES} halaman agar tidak membebani perangkat. Berkas ini punya ${total} halaman.`);
    }

    interface PageResult { status: PageStatus; added: number; removed: number; chunks: Chunk[]; overlay: Uint8Array | null; sizeMismatch: boolean; ratio: number }
    const results: PageResult[] = [];
    for (let n = 1; n <= total; n++) {
      report(0.05 + 0.8 * ((n - 1) / total), `Membandingkan halaman ${n} dari ${total}…`);
      if (n > pagesA || n > pagesB) {
        results.push({ status: n > pagesA ? 'only-b' : 'only-a', added: 0, removed: 0, chunks: [], overlay: null, sizeMismatch: false, ratio: 0 });
        continue;
      }
      const ops = diffWords(await pageWords(pdfA, n), await pageWords(pdfB, n));
      const added = ops.filter((o) => o.t === '+').length;
      const removed = ops.filter((o) => o.t === '-').length;
      const visual = await visualDiff(pdfA, pdfB, n);
      const changed = added + removed > 0 || visual.overlay !== null;
      results.push({
        status: changed ? 'changed' : 'same',
        added, removed,
        chunks: toChunks(ops),
        overlay: visual.overlay,
        sizeMismatch: visual.sizeMismatch,
        ratio: visual.ratio,
      });
    }

    report(0.9, 'Menyusun laporan…');
    const changedPages = results.flatMap((r, i) => (r.status === 'same' ? [] : [i + 1]));
    const wordsAdded = results.reduce((s, r) => s + r.added, 0);
    const wordsRemoved = results.reduce((s, r) => s + r.removed, 0);
    const identical = changedPages.length === 0 && pagesA === pagesB;

    const w = await PdfWriter.create({ margin: 48 });
    w.paragraph([{ text: 'Laporan Perbandingan PDF', bold: true }], { size: 18, spaceAfter: 8 });
    w.paragraph([{ text: `Asli: ${names.a} (${pagesA} halaman)` }], { size: 10, spaceAfter: 2 });
    w.paragraph([{ text: `Revisi: ${names.b} (${pagesB} halaman)` }], { size: 10, spaceAfter: 8 });
    w.paragraph(
      [{ text: identical
        ? 'Tidak ada perbedaan teks maupun tampilan.'
        : `${changedPages.length} dari ${total} halaman berbeda. Teks: ${wordsAdded} kata ditambah, ${wordsRemoved} kata dihapus.`, bold: true }],
      { size: 11, spaceAfter: 10 },
    );

    const rows: Run[][][] = [[[{ text: 'Halaman' }], [{ text: 'Status' }], [{ text: 'Teks' }]]];
    results.forEach((r, i) => {
      rows.push([
        [{ text: String(i + 1) }],
        [{ text: STATUS_LABEL[r.status] }],
        [{ text: r.status === 'changed' || r.status === 'same' ? `+${r.added} / -${r.removed} kata` : '-' }],
      ]);
    });
    w.table(rows, { colWidths: [60, 200, w.contentWidth - 260], header: true, size: 9.5 });

    results.forEach((r, i) => {
      if (r.status !== 'changed') return;
      w.paragraph([{ text: `Halaman ${i + 1}`, bold: true }], { size: 13, spaceBefore: 10, spaceAfter: 4 });
      if (r.sizeMismatch) w.paragraph([{ text: 'Ukuran halaman berbeda: halaman revisi disesuaikan ke ukuran asli.', italic: true }], { size: 9, spaceAfter: 3 });
      r.chunks.slice(0, 30).forEach((c) => {
        if (c.context) w.paragraph([{ text: `…${c.context}`, italic: true }], { size: 8.5, spaceAfter: 0 });
        if (c.removed) w.paragraph([{ text: `Dihapus: ${clip(c.removed)}`, bold: true }], { size: 9.5, spaceAfter: 0 });
        if (c.added) w.paragraph([{ text: `Ditambah: ${clip(c.added)}`, bold: true }], { size: 9.5, spaceAfter: 0 });
        w.paragraph([{ text: ' ' }], { size: 4, spaceAfter: 2 });
      });
      if (r.chunks.length > 30) w.paragraph([{ text: `…dan ${r.chunks.length - 30} perubahan teks lain.`, italic: true }], { size: 9, spaceAfter: 4 });
      if (r.overlay) {
        w.paragraph([{ text: 'Perbedaan tampilan (merah = berbeda, halaman revisi):', italic: true }], { size: 9, spaceAfter: 3 });
        void w.image(r.overlay, 'image/jpeg', 420);
      }
    });

    const out = await w.save();
    return { bytes: out, pagesA, pagesB, changedPages, wordsAdded, wordsRemoved, identical };
  } finally {
    closePdfDocument(pdfA);
    if (pdfB) closePdfDocument(pdfB);
  }
}
