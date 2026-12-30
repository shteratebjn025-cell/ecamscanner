/**
 * Kompres PDF dengan mengompres ulang gambar tertanam. Teks, font, dan struktur halaman
 * tidak disentuh, jadi teks tetap bisa dicari dan dipilih (berbeda dengan merasterisasi halaman).
 *
 * Per gambar: diperkecil bila sisi terpanjangnya melebihi batas preset, di-encode ulang
 * sebagai JPEG, dan hanya dipakai bila hasilnya jelas lebih kecil. Gambar yang tidak aman
 * diubah dilewati apa adanya: bertransparansi (SMask/Mask), image mask, CMYK, Indexed,
 * ber-/Decode, bukan 8 bit, atau berformat selain JPEG dan Flate polos.
 */
import {
  PDFArray, PDFBool, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef,
  decodePDFRawStream,
} from 'pdf-lib';

export type CompressLevel = 'light' | 'medium' | 'strong';

export const COMPRESS_PRESETS: Record<CompressLevel, { maxSide: number; quality: number; label: string; hint: string }> = {
  light:  { maxSide: 2400, quality: 0.85, label: 'Ringan', hint: 'Kualitas hampir sama, ukuran turun sedikit' },
  medium: { maxSide: 1600, quality: 0.7,  label: 'Sedang', hint: 'Seimbang, cocok untuk dikirim lewat email' },
  strong: { maxSide: 1100, quality: 0.5,  label: 'Kuat',   hint: 'Ukuran terkecil, gambar tampak lebih buram' },
};

export interface CompressResult {
  bytes: Uint8Array;
  before: number;
  after: number;
  imagesTotal: number;
  imagesRecompressed: number;
  /** false bila hasil tidak lebih kecil dan file asli dikembalikan apa adanya. */
  improved: boolean;
}

/** Gambar lebih kecil dari ini tidak sepadan dengan biaya encode ulang. */
const MIN_IMAGE_BYTES = 20 * 1024;
/** Pakai hasil baru hanya bila minimal 10% lebih kecil. */
const MIN_GAIN = 0.9;

type Canvas2D = OffscreenCanvas | HTMLCanvasElement;

function makeCanvas(w: number, h: number): Canvas2D {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

async function canvasToJpeg(canvas: Canvas2D, quality: number): Promise<Uint8Array> {
  const blob: Blob | null = 'convertToBlob' in canvas
    ? await canvas.convertToBlob({ type: 'image/jpeg', quality })
    : await new Promise((res) => (canvas as HTMLCanvasElement).toBlob(res, 'image/jpeg', quality));
  if (!blob) throw new Error('Encode JPEG gagal');
  return new Uint8Array(await blob.arrayBuffer());
}

function releaseCanvas(canvas: Canvas2D): void {
  canvas.width = 0;
  canvas.height = 0;
}

function num(dict: PDFDict, key: string): number | undefined {
  const v = dict.lookup(PDFName.of(key));
  return v instanceof PDFNumber ? v.asNumber() : undefined;
}

/** Nama filter tunggal, atau null bila ada rantai filter / tidak ada filter. */
function singleFilter(dict: PDFDict): string | null {
  const f = dict.lookup(PDFName.of('Filter'));
  if (f instanceof PDFName) return f.decodeText();
  if (f instanceof PDFArray && f.size() === 1) {
    const only = f.lookup(0);
    return only instanceof PDFName ? only.decodeText() : null;
  }
  return null;
}

/** Jumlah komponen untuk ruang warna yang aman (Gray=1, RGB=3), selain itu 0. */
function safeComponents(dict: PDFDict): number {
  const cs = dict.lookup(PDFName.of('ColorSpace'));
  if (cs instanceof PDFName) {
    const n = cs.decodeText();
    if (n === 'DeviceRGB') return 3;
    if (n === 'DeviceGray') return 1;
    return 0;
  }
  if (cs instanceof PDFArray && cs.size() >= 2 && cs.lookup(0) instanceof PDFName) {
    if ((cs.lookup(0) as PDFName).decodeText() !== 'ICCBased') return 0;
    const profile = cs.lookup(1);
    const stream = profile instanceof PDFRawStream ? profile : null;
    const n = stream ? num(stream.dict, 'N') : undefined;
    return n === 1 || n === 3 ? n : 0;
  }
  return 0;
}

function isEligible(stream: PDFRawStream): boolean {
  const d = stream.dict;
  if (d.lookup(PDFName.of('Subtype')) !== PDFName.of('Image')) return false;
  const mask = d.lookup(PDFName.of('ImageMask'));
  if (mask instanceof PDFBool && mask.asBoolean()) return false;
  if (d.has(PDFName.of('SMask')) || d.has(PDFName.of('Mask')) || d.has(PDFName.of('Decode'))) return false;
  if ((num(d, 'BitsPerComponent') ?? 8) !== 8) return false;
  if (stream.contents.length < MIN_IMAGE_BYTES) return false;
  const filter = singleFilter(d);
  if (filter !== 'DCTDecode' && filter !== 'FlateDecode') return false;
  return safeComponents(d) > 0;
}

async function decodeToBitmap(stream: PDFRawStream): Promise<ImageBitmap | null> {
  const d = stream.dict;
  const filter = singleFilter(d);
  const width = num(d, 'Width') ?? 0;
  const height = num(d, 'Height') ?? 0;
  if (!width || !height) return null;

  if (filter === 'DCTDecode') {
    const blob = new Blob([stream.contents as BlobPart], { type: 'image/jpeg' });
    return createImageBitmap(blob);
  }

  const comps = safeComponents(d);
  const raw = decodePDFRawStream(stream).decode();
  if (raw.length !== width * height * comps) return null; // predictor / padding tak terduga: lewati
  const rgba = new Uint8ClampedArray(width * height * 4);
  if (comps === 3) {
    for (let i = 0, o = 0; i < raw.length; i += 3, o += 4) {
      rgba[o] = raw[i]; rgba[o + 1] = raw[i + 1]; rgba[o + 2] = raw[i + 2]; rgba[o + 3] = 255;
    }
  } else {
    for (let i = 0, o = 0; i < raw.length; i++, o += 4) {
      rgba[o] = rgba[o + 1] = rgba[o + 2] = raw[i]; rgba[o + 3] = 255;
    }
  }
  return createImageBitmap(new ImageData(rgba, width, height));
}

async function recompress(
  stream: PDFRawStream,
  maxSide: number,
  quality: number,
): Promise<{ jpeg: Uint8Array; width: number; height: number } | null> {
  const bitmap = await decodeToBitmap(stream);
  if (!bitmap) return null;
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = makeCanvas(w, h);
    try {
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff'; // JPEG tak punya alpha
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(bitmap, 0, 0, w, h);
      const jpeg = await canvasToJpeg(canvas, quality);
      return { jpeg, width: w, height: h };
    } finally {
      releaseCanvas(canvas);
    }
  } finally {
    bitmap.close();
  }
}

export async function compressPdf(
  pdfBytes: Uint8Array,
  level: CompressLevel,
  onProgress?: (fraction: number, label: string) => void,
  signal?: AbortSignal,
): Promise<CompressResult> {
  const { maxSide, quality } = COMPRESS_PRESETS[level];
  const doc = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  const context = doc.context;

  const candidates: Array<[PDFRef, PDFRawStream]> = [];
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && isEligible(obj)) candidates.push([ref, obj]);
  }

  let replaced = 0;
  for (let i = 0; i < candidates.length; i++) {
    signal?.throwIfAborted();
    onProgress?.(i / Math.max(1, candidates.length), `Mengompres gambar ${i + 1} dari ${candidates.length}…`);
    const [ref, stream] = candidates[i];
    try {
      const out = await recompress(stream, maxSide, quality);
      if (!out || out.jpeg.length >= stream.contents.length * MIN_GAIN) continue;
      const dict = context.obj({
        Type: 'XObject',
        Subtype: 'Image',
        Width: out.width,
        Height: out.height,
        ColorSpace: 'DeviceRGB',
        BitsPerComponent: 8,
        Filter: 'DCTDecode',
        Length: out.jpeg.length,
      });
      context.assign(ref, PDFRawStream.of(dict, out.jpeg));
      replaced++;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      // Satu gambar bermasalah tidak boleh menggagalkan seluruh dokumen: biarkan apa adanya.
      console.warn('[compress] gambar dilewati', err);
    }
  }

  signal?.throwIfAborted();
  onProgress?.(0.95, 'Menyimpan PDF…');
  const bytes = await doc.save({ useObjectStreams: true });
  const improved = bytes.length < pdfBytes.length;
  return {
    bytes: improved ? bytes : pdfBytes,
    before: pdfBytes.length,
    after: improved ? bytes.length : pdfBytes.length,
    imagesTotal: candidates.length,
    imagesRecompressed: replaced,
    improved,
  };
}
