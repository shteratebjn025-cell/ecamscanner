/**
 * PDF ke Markdown di browser. Judul dikenali dari ukuran font, daftar dari penanda di awal baris,
 * dan tabel dari baris berurutan yang punya beberapa sel. PDF hasil scan tanpa teks perlu OCR dulu.
 */
import { PdfToolError } from '@/lib/pdf/errors';
import { closePdfDocument, openPdfDocument } from '@/lib/pdf/pdfjs';
import { extractPageText, hasAnyText, type PageText, type TextLine } from './pdf-text';
import { buildParagraphs, median, NO_TEXT_MESSAGE, type Para } from './pdf-to-docx';

const LIST_MARKER = /^([•▪●◦‣\-–*]|\d{1,3}[.)])\s+/;

type Segment = { kind: 'text'; lines: TextLine[] } | { kind: 'table'; lines: TextLine[] };

/** Pisahkan baris menjadi blok teks dan blok tabel (>= 2 baris berurutan dengan >= 2 sel). */
function segment(lines: TextLine[]): Segment[] {
  const out: Segment[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].cells.length >= 2) {
      let j = i;
      while (j < lines.length && lines[j].cells.length >= 2) j++;
      if (j - i >= 2) {
        out.push({ kind: 'table', lines: lines.slice(i, j) });
        i = j;
        continue;
      }
    }
    const last = out[out.length - 1];
    if (last && last.kind === 'text') last.lines.push(lines[i]);
    else out.push({ kind: 'text', lines: [lines[i]] });
    i++;
  }
  return out;
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|');
}

function tableToMarkdown(lines: TextLine[]): string {
  // Kelompokkan posisi x awal sel menjadi kolom (toleransi 10 pt).
  const xs = lines.flatMap((l) => l.cells.map((c) => c.x)).sort((a, b) => a - b);
  const starts: number[] = [];
  for (const x of xs) {
    if (!starts.length || x - starts[starts.length - 1] > 10) starts.push(x);
  }
  const rows = lines.map((line) => {
    const row = new Array<string>(starts.length).fill('');
    for (const cell of line.cells) {
      let col = 0;
      for (let k = 0; k < starts.length; k++) if (cell.x >= starts[k] - 10) col = k;
      row[col] = row[col] ? `${row[col]} ${cell.text}` : cell.text;
    }
    return row;
  });
  const header = rows[0];
  const sep = header.map(() => '---');
  return [header, sep, ...rows.slice(1)].map((r) => `| ${r.map(escapeCell).join(' | ')} |`).join('\n');
}

function paraToMarkdown(p: Para, bodySize: number): string {
  const text = p.text.trim();
  if (!text) return '';
  if (p.heading) {
    const ratio = p.size / bodySize;
    const level = ratio >= 1.8 ? '#' : ratio >= 1.4 ? '##' : '###';
    return `${level} ${text}`;
  }
  const m = LIST_MARKER.exec(text);
  if (m) {
    const numbered = /^\d/.test(m[1]);
    return `${numbered ? m[1].replace(/[)]$/, '.') : '-'} ${text.slice(m[0].length)}`;
  }
  return text.replace(/^(#{1,6}\s)/, '\\$1');
}

export async function pdfToMarkdown(
  bytes: Uint8Array,
  options: { pageMarkers: boolean },
  report?: (fraction: number, label: string) => void,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; pages: number; chars: number }> {
  const pdf = await openPdfDocument(bytes);
  try {
    const pages: PageText[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      signal?.throwIfAborted();
      report?.(0.05 + 0.85 * (n / pdf.numPages), `Membaca halaman ${n} dari ${pdf.numPages}…`);
      pages.push(await extractPageText(pdf, n));
    }
    if (!hasAnyText(pages)) throw new PdfToolError(NO_TEXT_MESSAGE);

    const bodySize = median(pages.flatMap((p) => p.lines.map((l) => Math.round(l.size))));
    const parts: string[] = [];
    pages.forEach((page, idx) => {
      const blocks: string[] = [];
      for (const seg of segment(page.lines)) {
        if (seg.kind === 'table') {
          blocks.push(tableToMarkdown(seg.lines));
        } else {
          for (const p of buildParagraphs({ ...page, lines: seg.lines }, bodySize)) {
            const md = paraToMarkdown(p, bodySize);
            if (md) blocks.push(md);
          }
        }
      }
      if (!blocks.length) return;
      if (options.pageMarkers) blocks.unshift(`<!-- Halaman ${idx + 1} -->`);
      parts.push(blocks.join('\n\n'));
    });

    const text = `${parts.join('\n\n')}\n`;
    return { bytes: new TextEncoder().encode(text), pages: pdf.numPages, chars: text.length };
  } finally {
    closePdfDocument(pdf);
  }
}
