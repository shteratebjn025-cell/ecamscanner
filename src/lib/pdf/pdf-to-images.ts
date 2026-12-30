/**
 * PDF ke gambar (JPG/PNG) dengan DPI yang bisa dipilih, plus ZIP.
 * Halaman dirender satu per satu dan langsung di-encode ke bytes, jadi memori tidak
 * menumpuk data-URL besar. Canvas dilepas dan dokumen pdf.js ditutup setelah selesai.
 */
import { MAX_OUTPUT_PIXELS } from '@/constants';
import {
  canvasToBlob, closePdfDocument, createCanvas, openPdfDocument, releaseCanvas, renderPageToAnyCanvas,
} from './pdfjs';

export type ImageFormat = 'jpg' | 'png';

export interface PageImage {
  name: string;
  bytes: Uint8Array;
  mime: string;
  /** Thumbnail kecil untuk pratinjau di daftar hasil. */
  previewUrl: string;
}

export interface PdfToImagesResult {
  images: PageImage[];
  /** Halaman yang dpi-nya diturunkan agar tidak melebihi batas piksel. */
  downscaledPages: number[];
}

const THUMB_WIDTH = 96;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function pdfToImages(
  pdfBytes: Uint8Array,
  options: { dpi: number; format: ImageFormat; baseName: string; quality?: number },
  onProgress?: (fraction: number, label: string) => void,
  signal?: AbortSignal,
): Promise<PdfToImagesResult> {
  const { dpi, format, baseName } = options;
  const quality = options.quality ?? 0.92;
  const mime = format === 'png' ? 'image/png' : 'image/jpeg';
  const pdf = await openPdfDocument(pdfBytes);
  const images: PageImage[] = [];
  const downscaledPages: number[] = [];
  try {
    const total = pdf.numPages;
    for (let n = 1; n <= total; n++) {
      signal?.throwIfAborted();
      onProgress?.((n - 1) / total, `Merender halaman ${n} dari ${total}…`);

      const page = await pdf.getPage(n);
      const base = page.getViewport({ scale: 1 });
      page.cleanup();
      let scale = dpi / 72;
      const pixels = base.width * scale * base.height * scale;
      if (pixels > MAX_OUTPUT_PIXELS) {
        scale *= Math.sqrt(MAX_OUTPUT_PIXELS / pixels);
        downscaledPages.push(n);
      }

      const canvas = await renderPageToAnyCanvas(pdf, n, scale);
      let blob: Blob;
      let previewUrl: string;
      try {
        blob = await canvasToBlob(canvas, mime, format === 'jpg' ? quality : undefined);
        const thumb = createCanvas(THUMB_WIDTH, (canvas.height / canvas.width) * THUMB_WIDTH);
        (thumb.getContext('2d') as CanvasRenderingContext2D | null)?.drawImage(
          canvas as CanvasImageSource, 0, 0, thumb.width, thumb.height,
        );
        previewUrl = await blobToDataUrl(await canvasToBlob(thumb, 'image/jpeg', 0.6));
        releaseCanvas(thumb);
      } finally {
        releaseCanvas(canvas);
      }

      images.push({
        name: `${baseName}_hal${n}.${format}`,
        bytes: new Uint8Array(await blob.arrayBuffer()),
        mime,
        previewUrl,
      });
    }
  } finally {
    closePdfDocument(pdf);
  }
  return { images, downscaledPages };
}

/** ZIP tanpa kompresi ulang (JPG/PNG sudah terkompresi). fflate dimuat saat dibutuhkan. */
export async function zipImages(images: PageImage[]): Promise<Uint8Array> {
  const { zipSync } = await import('fflate');
  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (const img of images) entries[img.name] = [img.bytes, { level: 0 }];
  return zipSync(entries);
}
