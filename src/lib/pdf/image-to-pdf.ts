/**
 * Images (JPG / PNG / WEBP) -> a single PDF, 100% in the browser.
 *
 * JPEG and PNG are embedded as-is (no re-encoding, so no quality loss) with two
 * exceptions that are routed through a canvas:
 *  - JPEG with an EXIF orientation tag: pdf-lib ignores EXIF, so the photo would
 *    appear rotated. The browser decodes it upright, so we re-encode it.
 *  - WEBP (pdf-lib cannot embed it) and images pdf-lib fails to parse.
 */
import { PDFDocument, type PDFImage } from 'pdf-lib';
import type { Orientation } from '@/types';
import { PAGE_SIZES } from '@/constants';
import { getExifOrientation } from '@/lib/image-processing/exif';
import { PdfToolError } from './errors';
import { canvasToBlob, createCanvas, releaseCanvas } from './pdfjs';

export type ImagePageSize = 'a4' | 'letter' | 'fit';
export type ImageMargin = 'none' | 'small' | 'large';

export interface ImageToPdfOptions {
  pageSize: ImagePageSize;
  /** Ignored when pageSize is "fit". */
  orientation: Orientation;
  margin: ImageMargin;
}

export const IMAGE_MARGIN_POINTS: Record<ImageMargin, number> = {
  none: 0,
  small: 18, // 0.25 in
  large: 36, // 0.5 in
};

/** "Fit to image" assumes 150 dpi, so an A4 scan at 150 dpi becomes an A4 page. */
const FIT_POINTS_PER_PIXEL = 72 / 150;

export const IMAGE_ACCEPT = ['image/jpeg', 'image/png', 'image/webp', '.jpg', '.jpeg', '.png', '.webp'];

type EmbedKind = 'jpg' | 'png';
interface PreparedImage {
  kind: EmbedKind;
  bytes: Uint8Array;
}

function detectMime(file: File): 'image/jpeg' | 'image/png' | 'image/webp' {
  const t = file.type.toLowerCase();
  if (t === 'image/jpeg' || t === 'image/jpg') return 'image/jpeg';
  if (t === 'image/png') return 'image/png';
  if (t === 'image/webp') return 'image/webp';
  const n = file.name.toLowerCase();
  if (n.endsWith('.jpg') || n.endsWith('.jpeg')) return 'image/jpeg';
  if (n.endsWith('.png')) return 'image/png';
  if (n.endsWith('.webp')) return 'image/webp';
  throw new PdfToolError(`Format "${file.name}" tidak didukung. Gunakan JPG, PNG, atau WEBP.`);
}

/** Decode with the browser (applies EXIF orientation) and re-encode as JPEG on white. */
async function reencodeAsJpeg(file: File): Promise<PreparedImage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new PdfToolError(`Gambar "${file.name}" tidak bisa dibaca. Berkas mungkin rusak.`);
  }
  try {
    const canvas = createCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
    if (!ctx) throw new PdfToolError('Browser tidak mendukung canvas yang dibutuhkan untuk konversi gambar.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    try {
      const blob = await canvasToBlob(canvas, 'image/jpeg', 0.92);
      return { kind: 'jpg', bytes: new Uint8Array(await blob.arrayBuffer()) };
    } catch {
      throw new PdfToolError(`Gambar "${file.name}" terlalu besar untuk dikonversi di perangkat ini.`);
    } finally {
      releaseCanvas(canvas);
    }
  } finally {
    bitmap.close();
  }
}

async function prepareImage(file: File): Promise<PreparedImage> {
  const mime = detectMime(file);
  if (mime === 'image/webp') return reencodeAsJpeg(file);

  const buffer = await file.arrayBuffer();
  if (mime === 'image/jpeg') {
    let orientation = 1;
    try {
      orientation = getExifOrientation(buffer);
    } catch {
      /* malformed EXIF: treat as upright */
    }
    if (orientation !== 1) return reencodeAsJpeg(file);
    return { kind: 'jpg', bytes: new Uint8Array(buffer) };
  }
  return { kind: 'png', bytes: new Uint8Array(buffer) };
}

async function embed(doc: PDFDocument, file: File, img: PreparedImage): Promise<PDFImage> {
  try {
    return img.kind === 'jpg' ? await doc.embedJpg(img.bytes) : await doc.embedPng(img.bytes);
  } catch {
    // Unsupported variant (e.g. CMYK JPEG, interlaced PNG): let the browser decode it.
    const fallback = await reencodeAsJpeg(file);
    return doc.embedJpg(fallback.bytes);
  }
}

export async function imagesToPdf(
  files: File[],
  options: ImageToPdfOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  if (files.length === 0) throw new PdfToolError('Tambahkan minimal satu gambar.');

  const doc = await PDFDocument.create();
  const margin = IMAGE_MARGIN_POINTS[options.margin];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const prepared = await prepareImage(file);
    const image = await embed(doc, file, prepared);

    let pageW: number;
    let pageH: number;
    let drawW: number;
    let drawH: number;

    if (options.pageSize === 'fit') {
      drawW = image.width * FIT_POINTS_PER_PIXEL;
      drawH = image.height * FIT_POINTS_PER_PIXEL;
      pageW = drawW + margin * 2;
      pageH = drawH + margin * 2;
    } else {
      const base = PAGE_SIZES[options.pageSize];
      const landscape = options.orientation === 'landscape';
      pageW = landscape ? base.height : base.width;
      pageH = landscape ? base.width : base.height;
      const scale = Math.min((pageW - margin * 2) / image.width, (pageH - margin * 2) / image.height);
      drawW = image.width * scale;
      drawH = image.height * scale;
    }

    const page = doc.addPage([pageW, pageH]);
    page.drawImage(image, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
    onProgress?.(i + 1, files.length);
  }

  return doc.save();
}
