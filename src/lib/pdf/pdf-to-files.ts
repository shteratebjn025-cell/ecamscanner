import { closePdfDocument, openPdfDocument, renderPageToDataUrl } from './pdfjs';

/** Render setiap halaman PDF menjadi File JPEG agar bisa masuk alur scan gambar. */
export async function pdfFileToImageFiles(file: File, maxPages: number, targetWidth = 1600): Promise<File[]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pdf = await openPdfDocument(bytes);
  try {
    const total = Math.min(pdf.numPages, maxPages);
    const base = file.name.replace(/\.pdf$/i, '') || 'dokumen';
    const files: File[] = [];
    for (let i = 1; i <= total; i++) {
      const { dataUrl } = await renderPageToDataUrl(pdf, i, targetWidth, 0.9);
      const blob = await (await fetch(dataUrl)).blob();
      files.push(new File([blob], `${base}-hal-${i}.jpg`, { type: 'image/jpeg' }));
    }
    return files;
  } finally {
    closePdfDocument(pdf);
  }
}
