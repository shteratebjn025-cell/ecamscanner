/**
 * Word (.docx) ke PDF, seluruhnya di browser.
 * mammoth mengubah .docx menjadi HTML semantik, lalu PdfWriter menata ulang HTML itu ke PDF.
 * Hasilnya dasar: teks (tebal/miring), judul, daftar, tabel, dan gambar. Header, footer,
 * kolom, dan font khusus tidak ikut.
 */
import { PdfToolError } from '@/lib/pdf/errors';
import { PdfWriter } from './pdf-writer';
import { hasRenderableContent, renderBody, type RenderStats } from './html-render';

export async function docxToPdf(
  file: File,
  report?: (fraction: number, label: string) => void,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; pages: number; replacedChars: number; skippedImages: number }> {
  report?.(0.05, 'Membaca dokumen Word…');
  const buf = await file.arrayBuffer();
  const mammoth = (await import('mammoth/mammoth.browser.min')).default;

  let html: string;
  try {
    const res = await mammoth.convertToHtml(
      { arrayBuffer: buf },
      {
        convertImage: mammoth.images.imgElement(async (image) => ({
          src: `data:${image.contentType};base64,${await image.read('base64')}`,
        })),
      },
    );
    html = res.value;
  } catch {
    throw new PdfToolError('Berkas tidak bisa dibaca. Pastikan formatnya .docx (bukan .doc lama) dan tidak diberi password.');
  }

  const dom = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  if (!hasRenderableContent(dom.body)) {
    throw new PdfToolError('Dokumen Word ini kosong.');
  }
  report?.(0.4, 'Menyusun halaman PDF…');
  const writer = await PdfWriter.create();
  const stats: RenderStats = { skippedImages: 0 };
  await renderBody(writer, dom.body, stats, signal, (f) => report?.(0.4 + 0.5 * f, 'Menyusun halaman PDF…'));
  report?.(0.95, 'Menyimpan PDF…');
  const bytes = await writer.save();
  return { bytes, pages: writer.pages, replacedChars: writer.replacedChars, skippedImages: stats.skippedImages };
}
