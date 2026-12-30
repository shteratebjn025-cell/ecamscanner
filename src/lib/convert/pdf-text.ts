/**
 * Ekstraksi teks berposisi dari PDF (pdf.js), dikelompokkan menjadi baris dan sel.
 * Dipakai oleh PDF ke Word dan PDF ke Excel. PDF hasil scan tanpa lapisan teks
 * tidak punya teks untuk diekstrak (jalankan tool OCR PDF dulu).
 */
import type { PDFDocumentProxy } from '@/lib/pdf/pdfjs';

export interface TextCell {
  x: number;
  end: number;
  text: string;
}

export interface TextLine {
  /** Koordinat PDF (y naik ke atas) dari garis dasar. */
  y: number;
  size: number;
  x: number;
  end: number;
  cells: TextCell[];
  text: string;
}

export interface PageText {
  width: number;
  height: number;
  lines: TextLine[];
}

interface RawItem {
  str: string;
  x: number;
  y: number;
  w: number;
  size: number;
}

/** Jarak antar-item (dalam kelipatan ukuran font) yang dianggap pindah sel/kolom. */
const CELL_GAP = 1.0;
const SPACE_GAP = 0.15;

export async function extractPageText(pdf: PDFDocumentProxy, pageNumber: number): Promise<PageText> {
  const page = await pdf.getPage(pageNumber);
  try {
    const view = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items: RawItem[] = [];
    for (const it of content.items) {
      // pdf.js menyisipkan item spasi selebar celah antar-teks; celah dihitung dari posisi saja.
      if (!('str' in it) || it.str.trim() === '') continue;
      const [a, b, , d, e, f] = it.transform as number[];
      const size = Math.hypot(a, b) || Math.abs(d) || it.height || 10;
      items.push({ str: it.str, x: e, y: f, w: it.width, size });
    }
    items.sort((p, q) => q.y - p.y || p.x - q.x);

    const groups: RawItem[][] = [];
    for (const item of items) {
      const last = groups[groups.length - 1];
      if (last && Math.abs(last[0].y - item.y) <= Math.max(2, item.size * 0.4)) last.push(item);
      else groups.push([item]);
    }

    const lines: TextLine[] = [];
    for (const g of groups) {
      g.sort((p, q) => p.x - q.x);
      const size = Math.max(...g.map((i) => i.size));
      const cells: TextCell[] = [];
      let cur: TextCell | null = null;
      for (const it of g) {
        if (!cur) {
          cur = { x: it.x, end: it.x + it.w, text: it.str };
          continue;
        }
        const gap = it.x - cur.end;
        if (gap > size * CELL_GAP) {
          cells.push(cur);
          cur = { x: it.x, end: it.x + it.w, text: it.str };
        } else {
          const needSpace = gap > size * SPACE_GAP && !cur.text.endsWith(' ') && !it.str.startsWith(' ');
          cur.text += (needSpace ? ' ' : '') + it.str;
          cur.end = it.x + it.w;
        }
      }
      if (cur) cells.push(cur);
      for (const c of cells) c.text = c.text.replace(/\s+/g, ' ').trim();
      const kept = cells.filter((c) => c.text !== '');
      if (!kept.length) continue;
      lines.push({
        y: g[0].y,
        size,
        x: kept[0].x,
        end: kept[kept.length - 1].end,
        cells: kept,
        text: kept.map((c) => c.text).join(' '),
      });
    }
    return { width: view.width, height: view.height, lines };
  } finally {
    page.cleanup();
  }
}

export function hasAnyText(pages: PageText[]): boolean {
  return pages.some((p) => p.lines.length > 0);
}
