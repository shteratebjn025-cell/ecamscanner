/**
 * PDF ke Excel (.xlsx) di browser. Teks yang dipisahkan jarak lebar dianggap kolom berbeda,
 * lalu kolom diselaraskan berdasarkan posisi horizontalnya. Ini tebakan: tabel tanpa garis
 * atau dengan sel bergabung bisa meleset.
 */
import { PdfToolError } from '@/lib/pdf/errors';
import { closePdfDocument, openPdfDocument } from '@/lib/pdf/pdfjs';
import { extractPageText, hasAnyText, type PageText } from './pdf-text';
import { NO_TEXT_MESSAGE } from './pdf-to-docx';

export type XlsxLayout = 'per-page' | 'single';

type CellValue = string | number;

/** Angka polos atau berformat Indonesia (1.250.000 / 12,5) menjadi number; lainnya tetap teks. */
export function parseNumber(text: string): CellValue {
  const t = text.trim();
  if (/^-?(0|[1-9]\d{0,9})$/.test(t)) return Number(t);
  if (/^-?(0|[1-9]\d{0,9})\.\d{1,6}$/.test(t)) return Number(t);
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.'));
  if (/^-?\d{1,9},\d{1,6}$/.test(t)) return Number(t.replace(',', '.'));
  return text;
}

/** Kelompokkan posisi x awal sel menjadi kolom; kembalikan batas kiri tiap kolom. */
function columnStarts(page: PageText): number[] {
  const xs = page.lines.flatMap((l) => l.cells.map((c) => c.x)).sort((a, b) => a - b);
  const starts: number[] = [];
  const tol = 10;
  for (const x of xs) {
    const last = starts[starts.length - 1];
    if (last === undefined || x - last > tol) starts.push(x);
  }
  return starts;
}

function pageToRows(page: PageText): CellValue[][] {
  const starts = columnStarts(page);
  const rows: CellValue[][] = [];
  for (const line of page.lines) {
    const row: CellValue[] = new Array(starts.length).fill('');
    for (const cell of line.cells) {
      let col = 0;
      for (let i = 0; i < starts.length; i++) if (cell.x >= starts[i] - 10) col = i;
      row[col] = row[col] === '' ? parseNumber(cell.text) : `${row[col]} ${cell.text}`;
    }
    rows.push(row);
  }
  // Buang kolom yang seluruhnya kosong.
  const used = starts.map((_, c) => rows.some((r) => r[c] !== ''));
  return rows.map((r) => r.filter((_, c) => used[c]));
}

export async function pdfToXlsx(
  bytes: Uint8Array,
  layout: XlsxLayout,
  report?: (fraction: number, label: string) => void,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; pages: number }> {
  const pdf = await openPdfDocument(bytes);
  try {
    const pages: PageText[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      signal?.throwIfAborted();
      report?.(0.05 + 0.75 * (n / pdf.numPages), `Membaca halaman ${n} dari ${pdf.numPages}…`);
      pages.push(await extractPageText(pdf, n));
    }
    if (!hasAnyText(pages)) throw new PdfToolError(NO_TEXT_MESSAGE);

    const pageRows = pages.map(pageToRows);
    const sheetsData: Array<{ sheet: string; rows: CellValue[][] }> = layout === 'single'
      ? [{ sheet: 'Data', rows: pageRows.flat() }]
      : pageRows
        .map((rows, i) => ({ sheet: `Halaman ${i + 1}`, rows }))
        .filter((s) => s.rows.length > 0);

    report?.(0.9, 'Menyimpan file Excel…');
    const { default: writeExcelFile } = await import('write-excel-file/browser');
    const sheets = sheetsData.map(({ sheet, rows }) => {
      const cols = Math.max(1, ...rows.map((r) => r.length));
      const columns = Array.from({ length: cols }, (_, c) => {
        const longest = Math.max(6, ...rows.map((r) => String(r[c] ?? '').length));
        return { width: Math.min(60, longest + 2) };
      });
      const data = rows.map((r) => Array.from({ length: cols }, (_, c) => {
        const v = r[c];
        return v === undefined || v === '' ? null : v;
      }));
      return { sheet, data, columns };
    });
    const buf = await writeExcelFile(sheets as never).toArrayBuffer();
    return { bytes: new Uint8Array(buf), pages: pdf.numPages };
  } finally {
    closePdfDocument(pdf);
  }
}
