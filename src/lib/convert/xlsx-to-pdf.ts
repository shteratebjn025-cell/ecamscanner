/**
 * Excel (.xlsx) ke PDF di browser. Tiap sheet dicetak sebagai tabel; sheet yang terlalu
 * lebar dibagi ke beberapa kelompok kolom. Format sel, rumus, dan grafik tidak ikut.
 */
import { PdfToolError } from '@/lib/pdf/errors';
import { PdfWriter, type Run } from './pdf-writer';

const MIN_COL = 28;
const MAX_COL = 200;
const FONT_SIZE = 9;
const PAD = 3;

function formatCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const d = v.getUTCDate().toString().padStart(2, '0');
    const m = (v.getUTCMonth() + 1).toString().padStart(2, '0');
    return `${d}/${m}/${v.getUTCFullYear()}`;
  }
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}

export async function xlsxToPdf(
  file: File,
  report?: (fraction: number, label: string) => void,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; pages: number; sheets: number; replacedChars: number }> {
  report?.(0.05, 'Membaca file Excel…');
  const { default: readExcelFile } = await import('read-excel-file/browser');
  let sheets: Array<{ sheet: string; data: unknown[][] }>;
  try {
    sheets = (await readExcelFile(file)) as Array<{ sheet: string; data: unknown[][] }>;
  } catch {
    throw new PdfToolError('Berkas tidak bisa dibaca. Pastikan formatnya .xlsx (bukan .xls lama) dan tidak diberi password.');
  }
  const filled = sheets.filter((s) => s.data.some((r) => r.some((c) => formatCell(c) !== '')));
  if (!filled.length) throw new PdfToolError('File Excel ini tidak berisi data.');

  // Landscape bila ada sheet dengan banyak kolom.
  const maxCols = Math.max(...filled.map((s) => Math.max(...s.data.map((r) => r.length))));
  const landscape = maxCols > 6;
  const writer = await PdfWriter.create(
    landscape
      ? { pageWidth: 841.89, pageHeight: 595.28, margin: 36 }
      : { margin: 40 },
  );

  for (let s = 0; s < filled.length; s++) {
    signal?.throwIfAborted();
    const { sheet, data } = filled[s];
    report?.(0.1 + 0.8 * (s / filled.length), `Menyusun sheet "${sheet}"…`);
    if (s > 0) writer.newPage();
    writer.paragraph([{ text: sheet, bold: true }], { size: 12, spaceAfter: 6 });

    const cols = Math.max(...data.map((r) => r.length));
    const text = data.map((r) => Array.from({ length: cols }, (_, c) => formatCell(r[c])));

    // Lebar alami tiap kolom dari sel terpanjang (maks 200pt, sisanya dibungkus).
    const natural = Array.from({ length: cols }, (_, c) => {
      let w = MIN_COL;
      for (const row of text) {
        const cellW = writer.widthOf(row[c], FONT_SIZE) + PAD * 2 + 2;
        if (cellW > w) w = cellW;
      }
      return Math.min(MAX_COL, w);
    });

    // Kelompokkan kolom agar tiap kelompok muat selebar halaman.
    const avail = writer.contentWidth;
    const groups: number[][] = [];
    let cur: number[] = [];
    let used = 0;
    natural.forEach((w, c) => {
      if (cur.length && used + w > avail) { groups.push(cur); cur = []; used = 0; }
      cur.push(c);
      used += w;
    });
    if (cur.length) groups.push(cur);

    groups.forEach((group, gi) => {
      if (gi > 0) writer.newPage();
      if (groups.length > 1) {
        writer.paragraph(
          [{ text: `Kolom ${group[0] + 1}-${group[group.length - 1] + 1}`, italic: true }],
          { size: 8, spaceAfter: 4 },
        );
      }
      const rows: Run[][][] = text.map((row) => group.map((c) => (row[c] ? [{ text: row[c] }] : [])));
      writer.table(rows, {
        size: FONT_SIZE,
        colWidths: group.map((c) => Math.min(natural[c], avail)),
        header: true,
        cellPadding: PAD,
      });
    });
  }

  report?.(0.95, 'Menyimpan PDF…');
  const bytes = await writer.save();
  return { bytes, pages: writer.pages, sheets: filled.length, replacedChars: writer.replacedChars };
}
