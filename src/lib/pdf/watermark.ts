import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFImage } from 'pdf-lib';
import { PdfToolError } from './errors';
import {
  getVisualFrame,
  rotateVector,
  visualToUser,
  visualToUserAngle,
  type VisualFrame,
} from './page-geometry';

export type WatermarkLayout = 'center' | 'grid';
export type WatermarkVertical = 'top' | 'middle' | 'bottom';
export type WatermarkHorizontal = 'left' | 'center' | 'right';

export interface WatermarkPosition {
  vertical: WatermarkVertical;
  horizontal: WatermarkHorizontal;
}

export interface TextWatermarkOptions {
  mode: 'text';
  text: string;
  /** "#rrggbb" */
  colorHex: string;
  fontSize: number;
  /** 0..1 */
  opacity: number;
  /** Counter-clockwise degrees as seen on screen. */
  rotation: number;
  layout: WatermarkLayout;
  /** 0-based pages, or null for all. */
  pageIndices: number[] | null;
}

export interface ImageWatermarkOptions {
  mode: 'image';
  image: { bytes: Uint8Array; type: 'png' | 'jpg' };
  /** Image width as a fraction (0..1) of the page width. */
  scale: number;
  /** 0..1 */
  opacity: number;
  position: WatermarkPosition;
  pageIndices: number[] | null;
}

export type WatermarkOptions = TextWatermarkOptions | ImageWatermarkOptions;

const EDGE_MARGIN = 24;
const MAX_GRID_TILES = 1500;

function parseHexColor(hex: string): ReturnType<typeof rgb> {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new PdfToolError('Warna watermark tidak valid.');
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/** Draw `text` centered on visual point (cx, cy), rotated `rotation` deg on screen. */
function drawCenteredText(
  page: ReturnType<PDFDocument['getPages']>[number],
  frame: VisualFrame,
  font: PDFFont,
  text: string,
  size: number,
  cx: number,
  cy: number,
  rotation: number,
  color: ReturnType<typeof rgb>,
  opacity: number,
): void {
  const width = font.widthOfTextAtSize(text, size);
  const capHeight = size * 0.72;
  // The baseline start sits at (-w/2, -capHeight/2) from the center, rotated with the text.
  const off = rotateVector(-width / 2, -capHeight / 2, rotation);
  const { x, y } = visualToUser(frame, cx + off.x, cy + off.y);
  page.drawText(text, {
    x,
    y,
    size,
    font,
    color,
    opacity,
    rotate: degrees(visualToUserAngle(frame, rotation)),
  });
}

function imagePosition(
  frame: VisualFrame,
  pos: WatermarkPosition,
  w: number,
  h: number,
): { vx: number; vy: number } {
  const vx =
    pos.horizontal === 'left' ? EDGE_MARGIN
    : pos.horizontal === 'right' ? frame.width - EDGE_MARGIN - w
    : (frame.width - w) / 2;
  const vy =
    pos.vertical === 'bottom' ? EDGE_MARGIN
    : pos.vertical === 'top' ? frame.height - EDGE_MARGIN - h
    : (frame.height - h) / 2;
  return { vx, vy };
}

export async function addWatermark(
  pdfBytes: Uint8Array,
  options: WatermarkOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  const opacity = clamp(options.opacity, 0, 1);

  const doc = await PDFDocument.load(pdfBytes);
  const pages = doc.getPages();
  const targets = options.pageIndices ?? pages.map((_, i) => i);
  if (targets.length === 0) throw new PdfToolError('Tidak ada halaman yang dipilih.');
  if (targets.some((i) => i < 0 || i >= pages.length)) {
    throw new PdfToolError(`Ada nomor halaman di luar jangkauan. PDF ini memiliki ${pages.length} halaman.`);
  }

  let font: PDFFont | null = null;
  let text = '';
  let color = rgb(0, 0, 0);
  let image: PDFImage | null = null;

  if (options.mode === 'text') {
    text = options.text.replace(/\s+/g, ' ').trim();
    if (!text) throw new PdfToolError('Masukkan teks watermark.');
    if (options.fontSize < 6 || options.fontSize > 400) {
      throw new PdfToolError('Ukuran font watermark harus antara 6 dan 400.');
    }
    color = parseHexColor(options.colorHex);
    font = await doc.embedFont(StandardFonts.HelveticaBold);
    try {
      font.widthOfTextAtSize(text, options.fontSize); // throws on glyphs outside WinAnsi
    } catch {
      throw new PdfToolError(
        'Teks mengandung karakter yang tidak didukung (misalnya emoji atau huruf non-Latin). Gunakan huruf Latin, angka, dan tanda baca umum.',
      );
    }
  } else {
    try {
      image = options.image.type === 'png'
        ? await doc.embedPng(options.image.bytes)
        : await doc.embedJpg(options.image.bytes);
    } catch {
      throw new PdfToolError('Gambar watermark tidak bisa dibaca. Gunakan berkas PNG atau JPG yang valid.');
    }
    if (options.scale <= 0 || options.scale > 1) {
      throw new PdfToolError('Skala gambar watermark harus antara 1% dan 100%.');
    }
  }

  targets.forEach((pageIndex, n) => {
    const page = pages[pageIndex];
    const frame = getVisualFrame(page);

    if (options.mode === 'text' && font) {
      const size = options.fontSize;
      if (options.layout === 'center') {
        drawCenteredText(page, frame, font, text, size, frame.width / 2, frame.height / 2,
          options.rotation, color, opacity);
      } else {
        const textW = font.widthOfTextAtSize(text, size);
        const cellW = textW + size * 2;
        const cellH = size * 4;
        const cols = Math.ceil(frame.width / cellW) + 1;
        const rows = Math.ceil(frame.height / cellH) + 1;
        if (cols * rows > MAX_GRID_TILES) {
          throw new PdfToolError('Teks terlalu kecil untuk mode grid. Perbesar ukuran font atau pakai mode Tengah.');
        }
        for (let r = 0; r < rows; r++) {
          const stagger = r % 2 === 0 ? 0 : cellW / 2;
          for (let c = -1; c < cols; c++) {
            drawCenteredText(page, frame, font, text, size,
              c * cellW + stagger + cellW / 2, r * cellH + cellH / 2,
              options.rotation, color, opacity);
          }
        }
      }
    } else if (options.mode === 'image' && image) {
      const aspect = image.height / image.width;
      let w = options.scale * frame.width;
      let h = w * aspect;
      const maxH = frame.height - EDGE_MARGIN * 2;
      if (h > maxH) { h = maxH; w = h / aspect; }
      const { vx, vy } = imagePosition(frame, options.position, w, h);
      const { x, y } = visualToUser(frame, vx, vy);
      page.drawImage(image, {
        x,
        y,
        width: w,
        height: h,
        opacity,
        rotate: degrees(visualToUserAngle(frame, 0)),
      });
    }
    onProgress?.(n + 1, targets.length);
  });

  return doc.save();
}
