/**
 * PDF ke Word (.docx) di browser. Mengambil teks dari PDF, menyusun baris menjadi paragraf,
 * dan mengenali judul dari ukuran font. Gambar, tabel, dan tata letak asli tidak ikut.
 */
import type { Paragraph } from 'docx';
import { PdfToolError } from '@/lib/pdf/errors';
import { closePdfDocument, openPdfDocument } from '@/lib/pdf/pdfjs';
import { extractPageText, hasAnyText, type PageText, type TextLine } from './pdf-text';

export const NO_TEXT_MESSAGE =
  'PDF ini tidak punya teks yang bisa diambil (kemungkinan hasil scan). Jalankan tool "OCR PDF" dulu, lalu konversi hasilnya.';

export function median(values: number[]): number {
  if (!values.length) return 11;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

export interface Para {
  text: string;
  size: number;
  indentPt: number;
  heading: boolean;
}

export function buildParagraphs(page: PageText, bodySize: number): Para[] {
  const lines = page.lines;
  if (!lines.length) return [];
  const left = Math.min(...lines.map((l) => l.x));
  const right = Math.max(...lines.map((l) => l.end));
  const span = Math.max(1, right - left);

  const paras: Para[] = [];
  let prev: TextLine | null = null;
  for (const line of lines) {
    const heading = line.size >= bodySize * 1.25;
    const startNew = (() => {
      if (!prev || !paras.length) return true;
      const last = paras[paras.length - 1];
      if (heading || last.heading) return true;
      const gap = prev.y - line.y;
      if (gap > Math.max(prev.size, line.size) * 1.6) return true;
      if (Math.abs(line.size - prev.size) > 1) return true;
      // Baris sebelumnya pendek: paragraf berakhir di situ.
      if (prev.end - left < span * 0.75) return true;
      // Baris ini menjorok: paragraf baru.
      if (line.x - left > line.size * 1.5 && prev.x - left < line.size) return true;
      return false;
    })();
    if (startNew) {
      paras.push({ text: line.text, size: line.size, indentPt: Math.max(0, line.x - left), heading });
    } else {
      const last = paras[paras.length - 1];
      last.text += (last.text.endsWith('-') ? '' : ' ') + line.text;
    }
    prev = line;
  }
  return paras;
}

export async function pdfToDocx(
  bytes: Uint8Array,
  report?: (fraction: number, label: string) => void,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; pages: number }> {
  const pdf = await openPdfDocument(bytes);
  try {
    const pages: PageText[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      signal?.throwIfAborted();
      report?.(0.05 + 0.8 * (n / pdf.numPages), `Membaca teks halaman ${n} dari ${pdf.numPages}…`);
      pages.push(await extractPageText(pdf, n));
    }
    if (!hasAnyText(pages)) throw new PdfToolError(NO_TEXT_MESSAGE);

    const allSizes = pages.flatMap((p) => p.lines.map((l) => Math.round(l.size)));
    const bodySize = median(allSizes);

    // `docx` cukup besar (~340 KB), jadi baru dimuat saat konversi benar-benar dijalankan.
    const { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } = await import('docx');
    const children: Paragraph[] = [];
    pages.forEach((page, pi) => {
      const paras = buildParagraphs(page, bodySize);
      paras.forEach((p, idx) => {
        const sizePt = Math.min(36, Math.max(8, Math.round(p.size)));
        children.push(new Paragraph({
          pageBreakBefore: pi > 0 && idx === 0,
          heading: p.heading ? HeadingLevel.HEADING_2 : undefined,
          alignment: AlignmentType.LEFT,
          indent: p.indentPt > 6 ? { left: Math.round(Math.min(p.indentPt, 200) * 20) } : undefined,
          spacing: { after: 120 },
          children: [new TextRun({ text: p.text, size: sizePt * 2, bold: p.heading })],
        }));
      });
      if (!paras.length && pi > 0) children.push(new Paragraph({ pageBreakBefore: true, children: [] }));
    });

    const first = pages[0];
    const doc = new Document({
      creator: 'ECamScanner',
      sections: [{
        properties: {
          page: {
            size: { width: Math.round(first.width * 20), height: Math.round(first.height * 20) },
            margin: { top: 1000, bottom: 1000, left: 1000, right: 1000 },
          },
        },
        children,
      }],
    });
    report?.(0.95, 'Menyimpan file Word…');
    const buf = await Packer.toArrayBuffer(doc);
    return { bytes: new Uint8Array(buf), pages: pdf.numPages };
  } finally {
    closePdfDocument(pdf);
  }
}
