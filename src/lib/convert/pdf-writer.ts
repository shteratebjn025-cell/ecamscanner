/**
 * Penata letak PDF sederhana di atas pdf-lib: paragraf berformat, daftar, tabel, dan gambar.
 * Dipakai oleh Word ke PDF dan Excel ke PDF. Hanya font standar (WinAnsi), jadi karakter
 * di luar set itu diganti dengan padanan terdekat atau "?".
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
}

interface Segment {
  text: string;
  font: PDFFont;
  width: number;
}
type Line = Segment[];

export interface WriterOptions {
  pageWidth?: number;
  pageHeight?: number;
  margin?: number;
}

export interface ParagraphOptions {
  size?: number;
  indent?: number;
  /** Teks penanda di sebelah kiri baris pertama (mis. "•" atau "1."). */
  marker?: string;
  spaceBefore?: number;
  spaceAfter?: number;
}

export interface TableOptions {
  size?: number;
  /** Lebar tiap kolom dalam pt. Total harus <= lebar konten. */
  colWidths: number[];
  /** Baris pertama dicetak tebal dan diulang di tiap halaman. */
  header?: boolean;
  cellPadding?: number;
}

const REPLACEMENTS: Record<string, string> = {
  '\u2018': "'", '\u2019': "'", '\u201A': ',', '\u201C': '"', '\u201D': '"',
  '\u2013': '-', '\u2014': '-', '\u2212': '-', '\u2026': '...', '\u00A0': ' ',
  '\u2022': '\u2022', '\u2192': '->', '\u2190': '<-', '\u2713': 'v', '\u2714': 'v',
  '\u200B': '', '\uFEFF': '', '\t': '    ',
};

const SIZE_BASE = 11;
const LINE_FACTOR = 1.3;

export class PdfWriter {
  private constructor(
    readonly doc: PDFDocument,
    private readonly fonts: Record<'r' | 'b' | 'i' | 'bi', PDFFont>,
    private readonly encodable: Set<number>,
    readonly pageWidth: number,
    readonly pageHeight: number,
    readonly margin: number,
  ) {
    this.newPage();
  }

  private page!: PDFPage;
  private y = 0;
  private pageCount = 0;
  /** Jumlah karakter yang tidak didukung font standar dan diganti "?" saat menata teks. */
  replacedChars = 0;

  static async create(opts: WriterOptions = {}): Promise<PdfWriter> {
    const doc = await PDFDocument.create();
    const [r, b, i, bi] = await Promise.all([
      doc.embedFont(StandardFonts.Helvetica),
      doc.embedFont(StandardFonts.HelveticaBold),
      doc.embedFont(StandardFonts.HelveticaOblique),
      doc.embedFont(StandardFonts.HelveticaBoldOblique),
    ]);
    const encodable = new Set<number>(r.getCharacterSet());
    return new PdfWriter(
      doc, { r, b, i, bi }, encodable,
      opts.pageWidth ?? 595.28, opts.pageHeight ?? 841.89, opts.margin ?? 56,
    );
  }

  get contentWidth(): number {
    return this.pageWidth - this.margin * 2;
  }

  get pages(): number {
    return this.pageCount;
  }

  private get bottom(): number {
    return this.margin;
  }

  newPage(): void {
    this.page = this.doc.addPage([this.pageWidth, this.pageHeight]);
    this.pageCount++;
    this.y = this.pageHeight - this.margin;
  }

  private ensure(height: number): void {
    if (this.y - height < this.bottom) this.newPage();
  }

  /** Ganti karakter yang tidak bisa dikodekan font standar. */
  clean(text: string, count = false): string {
    let out = '';
    for (const ch of text.normalize('NFC')) {
      const mapped = REPLACEMENTS[ch];
      if (mapped !== undefined) { out += mapped; continue; }
      if (ch === '\n') { out += ch; continue; }
      const cp = ch.codePointAt(0) ?? 0;
      if (cp < 32) continue;
      if (this.encodable.has(cp)) out += ch;
      else {
        out += '?';
        if (count) this.replacedChars++;
      }
    }
    return out;
  }

  private fontFor(run: Run, forceBold = false): PDFFont {
    const bold = forceBold || run.bold;
    if (bold && run.italic) return this.fonts.bi;
    if (bold) return this.fonts.b;
    if (run.italic) return this.fonts.i;
    return this.fonts.r;
  }

  widthOf(text: string, size: number, bold = false): number {
    return (bold ? this.fonts.b : this.fonts.r).widthOfTextAtSize(this.clean(text).replace(/\n/g, ' '), size);
  }

  /** Pecah run menjadi baris-baris yang muat dalam `width`. */
  layout(runs: Run[], width: number, size: number, forceBold = false): Line[] {
    const lines: Line[] = [];
    let line: Line = [];
    let used = 0;

    const flush = () => {
      // Buang spasi di ujung baris.
      while (line.length && line[line.length - 1].text.trim() === '') line.pop();
      lines.push(line);
      line = [];
      used = 0;
    };
    const push = (text: string, font: PDFFont, w: number) => {
      line.push({ text, font, width: w });
      used += w;
    };

    for (const run of runs) {
      const font = this.fontFor(run, forceBold);
      const parts = this.clean(run.text, true).split(/(\n|[ ]+)/).filter((p) => p !== '');
      for (const part of parts) {
        if (part === '\n') { flush(); continue; }
        const isSpace = part.trim() === '';
        if (isSpace) {
          if (used === 0) continue;
          const w = font.widthOfTextAtSize(' ', size);
          if (used + w <= width) push(' ', font, w);
          continue;
        }
        let word = part;
        let w = font.widthOfTextAtSize(word, size);
        if (used + w > width && used > 0) flush();
        // Kata lebih lebar dari kolom: potong per karakter.
        while (w > width && word.length > 1) {
          let n = word.length - 1;
          while (n > 1 && font.widthOfTextAtSize(word.slice(0, n), size) > width) n--;
          const head = word.slice(0, n);
          push(head, font, font.widthOfTextAtSize(head, size));
          flush();
          word = word.slice(n);
          w = font.widthOfTextAtSize(word, size);
        }
        push(word, font, w);
      }
    }
    if (line.length || lines.length === 0) flush();
    return lines;
  }

  private drawLine(line: Line, x: number, top: number, size: number): void {
    let cx = x;
    const baseline = top - size;
    for (const seg of line) {
      if (seg.text.trim() !== '') {
        this.page.drawText(seg.text, { x: cx, y: baseline, size, font: seg.font, color: rgb(0, 0, 0) });
      }
      cx += seg.width;
    }
  }

  paragraph(runs: Run[], opts: ParagraphOptions & { bold?: boolean } = {}): void {
    const size = opts.size ?? SIZE_BASE;
    const lh = size * LINE_FACTOR;
    const indent = opts.indent ?? 0;
    const markerGap = opts.marker ? 16 : 0;
    const x = this.margin + indent + markerGap;
    const width = Math.max(40, this.contentWidth - indent - markerGap);
    const lines = this.layout(runs, width, size, opts.bold);

    this.y -= opts.spaceBefore ?? 0;
    lines.forEach((line, idx) => {
      this.ensure(lh);
      if (idx === 0 && opts.marker) {
        const m = this.clean(opts.marker);
        this.page.drawText(m, {
          x: this.margin + indent, y: this.y - size, size, font: this.fonts.r, color: rgb(0, 0, 0),
        });
      }
      this.drawLine(line, x, this.y, size);
      this.y -= lh;
    });
    this.y -= opts.spaceAfter ?? size * 0.5;
  }

  /** Gambar JPEG/PNG. Mengembalikan false jika format tidak didukung. */
  async image(bytes: Uint8Array, mime: string, maxHeight = 360): Promise<boolean> {
    let img;
    try {
      if (/png/i.test(mime)) img = await this.doc.embedPng(bytes);
      else if (/jpe?g/i.test(mime)) img = await this.doc.embedJpg(bytes);
      else return false;
    } catch {
      return false;
    }
    const maxW = this.contentWidth;
    const scale = Math.min(1, maxW / img.width, maxHeight / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    this.ensure(h);
    this.page.drawImage(img, { x: this.margin, y: this.y - h, width: w, height: h });
    this.y -= h + 8;
    return true;
  }

  table(rows: Run[][][], opts: TableOptions): void {
    const size = opts.size ?? 9;
    const pad = opts.cellPadding ?? 3;
    const lh = size * LINE_FACTOR;
    const widths = opts.colWidths;
    const maxRowHeight = this.pageHeight - this.margin * 2 - 4;
    const border = rgb(0.7, 0.7, 0.7);

    const measure = (row: Run[][], bold: boolean) =>
      widths.map((w, c) => this.layout(row[c] ?? [], Math.max(10, w - pad * 2), size, bold));

    const drawRow = (cells: Line[][], shade: boolean) => {
      const lineCount = Math.max(1, ...cells.map((c) => c.length));
      const h = Math.min(maxRowHeight, lineCount * lh + pad * 2);
      this.ensure(h);
      let x = this.margin;
      const top = this.y;
      widths.forEach((w, c) => {
        this.page.drawRectangle({
          x, y: top - h, width: w, height: h,
          borderColor: border, borderWidth: 0.5,
          color: shade ? rgb(0.94, 0.95, 0.97) : undefined,
        });
        const maxLines = Math.floor((h - pad * 2) / lh);
        (cells[c] ?? []).slice(0, Math.max(1, maxLines)).forEach((line, li) => {
          this.drawLine(line, x + pad, top - pad - li * lh, size);
        });
        x += w;
      });
      this.y -= h;
    };

    const headerCells = opts.header && rows.length ? measure(rows[0], true) : null;
    rows.forEach((row, idx) => {
      const isHeader = Boolean(opts.header) && idx === 0;
      const cells = isHeader && headerCells ? headerCells : measure(row, false);
      const lineCount = Math.max(1, ...cells.map((c) => c.length));
      const h = Math.min(maxRowHeight, lineCount * lh + pad * 2);
      if (this.y - h < this.bottom) {
        this.newPage();
        if (headerCells && !isHeader) drawRow(headerCells, true);
      }
      drawRow(cells, isHeader);
    });
    this.y -= 10;
  }

  save(): Promise<Uint8Array> {
    return this.doc.save();
  }
}
