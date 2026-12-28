/**
 * Builds signature images (transparent PNG) from three sources: freehand
 * strokes, a typed name in a script font, or an uploaded picture.
 * Browser-only (uses canvas).
 */
import { PdfToolError } from './errors';

export interface SignatureImage {
  /** PNG data URL, transparent background, tightly trimmed. */
  dataUrl: string;
  width: number;
  height: number;
}

export type InkColor = 'black' | 'blue';

export const INK_COLORS: Record<InkColor, { label: string; hex: string }> = {
  black: { label: 'Hitam', hex: '#111111' },
  blue: { label: 'Biru', hex: '#1d3fbf' },
};

export interface StrokePoint { x: number; y: number }
export type Stroke = StrokePoint[];

/** Largest dimension kept for stored signatures; plenty for print, small on disk. */
const MAX_SIGNATURE_WIDTH = 1200;
const TRIM_PADDING = 6;
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

function createCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new PdfToolError('Browser tidak mendukung canvas yang dibutuhkan untuk membuat tanda tangan.');
  return { canvas, ctx };
}

// ─── Freehand strokes ────────────────────────────────────────────────────────

/** Draw smoothed strokes (quadratic curves through segment midpoints). */
export function drawStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: Stroke[],
  color: string,
  lineWidth: number,
): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;

  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    if (stroke.length < 3) {
      // Tap or very short stroke: draw a dot / straight segment.
      if (stroke.length === 1) {
        ctx.beginPath();
        ctx.arc(stroke[0].x, stroke[0].y, lineWidth / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(stroke[0].x, stroke[0].y);
        ctx.lineTo(stroke[1].x, stroke[1].y);
        ctx.stroke();
      }
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(stroke[0].x, stroke[0].y);
    for (let i = 1; i < stroke.length - 1; i++) {
      const mx = (stroke[i].x + stroke[i + 1].x) / 2;
      const my = (stroke[i].y + stroke[i + 1].y) / 2;
      ctx.quadraticCurveTo(stroke[i].x, stroke[i].y, mx, my);
    }
    const last = stroke[stroke.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }
}

/** Render strokes (CSS-pixel coordinates) to a trimmed transparent PNG. Returns null if empty. */
export function strokesToSignature(
  strokes: Stroke[],
  cssWidth: number,
  cssHeight: number,
  color: string,
  lineWidth: number,
): SignatureImage | null {
  if (strokes.every((s) => s.length === 0)) return null;
  const scale = 3; // crisp when scaled up on the page
  const { canvas, ctx } = createCanvas(cssWidth * scale, cssHeight * scale);
  ctx.scale(scale, scale);
  drawStrokes(ctx, strokes, color, lineWidth);
  return trimToSignature(canvas, scale * 2);
}

// ─── Trim ────────────────────────────────────────────────────────────────────

/** Crop transparent margins and export as PNG; null when nothing visible remains. */
function trimToSignature(source: HTMLCanvasElement, padding = TRIM_PADDING): SignatureImage | null {
  const ctx = source.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const { width, height } = source;
  const data = ctx.getImageData(0, 0, width, height).data;

  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;

  const x0 = Math.max(0, minX - padding);
  const y0 = Math.max(0, minY - padding);
  const x1 = Math.min(width, maxX + 1 + padding);
  const y1 = Math.min(height, maxY + 1 + padding);
  const w = x1 - x0;
  const h = y1 - y0;

  // Downscale very large results so stored signatures stay small.
  const ratio = Math.min(1, MAX_SIGNATURE_WIDTH / w);
  const { canvas: out, ctx: octx } = createCanvas(w * ratio, h * ratio);
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(source, x0, y0, w, h, 0, 0, out.width, out.height);
  return { dataUrl: out.toDataURL('image/png'), width: out.width, height: out.height };
}

// ─── Typed name ──────────────────────────────────────────────────────────────

export interface ScriptFont {
  id: string;
  label: string;
  /** CSS font-family stack: system script fonts first, generic "cursive" last. */
  family: string;
}

/**
 * No web fonts are bundled (the app works offline and loads nothing from a
 * CDN), so these use the script fonts that ship with each OS.
 */
export const SCRIPT_FONTS: ScriptFont[] = [
  { id: 'classic', label: 'Klasik', family: '"Snell Roundhand", "Segoe Script", "Apple Chancery", "URW Chancery L", cursive' },
  { id: 'brush', label: 'Kuas', family: '"Brush Script MT", "Brush Script Std", "Segoe Script", cursive' },
  { id: 'hand', label: 'Tulisan tangan', family: '"Bradley Hand", "Segoe Print", "Chalkboard SE", "Comic Sans MS", cursive' },
  { id: 'chancery', label: 'Elegan', family: '"Apple Chancery", "Lucida Calligraphy", "Lucida Handwriting", "URW Chancery L", cursive' },
];

export const MAX_TYPED_LENGTH = 40;

export async function typedNameToSignature(name: string, font: ScriptFont, color: string): Promise<SignatureImage> {
  const text = name.replace(/\s+/g, ' ').trim();
  if (!text) throw new PdfToolError('Ketik nama Anda terlebih dahulu.');
  if (text.length > MAX_TYPED_LENGTH) {
    throw new PdfToolError(`Nama terlalu panjang (maksimal ${MAX_TYPED_LENGTH} karakter).`);
  }

  const size = 140;
  const fontSpec = `${size}px ${font.family}`;
  try {
    await document.fonts.load(fontSpec, text);
  } catch {
    /* font loading is best-effort: system fonts resolve synchronously anyway */
  }

  const probe = createCanvas(10, 10).ctx;
  probe.font = fontSpec;
  const metrics = probe.measureText(text);
  const pad = size * 0.4;
  const { canvas, ctx } = createCanvas(metrics.width + pad * 2, size * 2);
  ctx.font = fontSpec;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, pad, canvas.height / 2);

  const result = trimToSignature(canvas);
  if (!result) throw new PdfToolError('Nama tidak bisa dirender. Coba gaya tulisan lain.');
  return result;
}

// ─── Uploaded image ──────────────────────────────────────────────────────────

/** Make near-white pixels transparent (soft edge) so a scanned signature has no white box. */
function removeWhiteBackground(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const img = ctx.getImageData(0, 0, width, height);
  const d = img.data;
  const LOW = 170;   // darker than this: fully kept
  const HIGH = 235;  // lighter than this: fully transparent
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (lum >= HIGH) d[i + 3] = 0;
    else if (lum > LOW) d[i + 3] = Math.round(d[i + 3] * ((HIGH - lum) / (HIGH - LOW)));
  }
  ctx.putImageData(img, 0, 0);
}

export async function imageFileToSignature(file: File, removeWhite: boolean): Promise<SignatureImage> {
  const name = file.name.toLowerCase();
  const isPng = file.type === 'image/png' || name.endsWith('.png');
  const isJpg = file.type === 'image/jpeg' || /\.jpe?g$/.test(name);
  if (!isPng && !isJpg) throw new PdfToolError('Gambar tanda tangan harus berformat PNG atau JPG.');
  if (file.size === 0) throw new PdfToolError('Berkas gambar kosong.');
  if (file.size > MAX_UPLOAD_BYTES) throw new PdfToolError('Gambar terlalu besar (maksimal 8 MB).');

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file); // applies EXIF orientation for JPEG
  } catch {
    throw new PdfToolError('Gambar tidak bisa dibaca. Berkas mungkin rusak.');
  }
  try {
    const ratio = Math.min(1, MAX_SIGNATURE_WIDTH / bitmap.width);
    const { canvas, ctx } = createCanvas(bitmap.width * ratio, bitmap.height * ratio);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (removeWhite) removeWhiteBackground(ctx, canvas.width, canvas.height);
    const result = trimToSignature(canvas);
    if (!result) {
      throw new PdfToolError(
        removeWhite
          ? 'Tidak ada goresan yang terdeteksi setelah latar putih dihapus. Matikan opsi "Hapus latar putih" atau pakai foto yang lebih kontras.'
          : 'Gambar tampak kosong (seluruhnya transparan).',
      );
    }
    return result;
  } finally {
    bitmap.close();
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export async function dataUrlToBytes(dataUrl: string): Promise<Uint8Array> {
  const res = await fetch(dataUrl);
  return new Uint8Array(await res.arrayBuffer());
}
