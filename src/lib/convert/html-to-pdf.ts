/**
 * HTML ke PDF di browser. HTML dibaca dengan DOMParser (skrip tidak pernah dijalankan), lalu
 * isinya ditata ulang oleh PdfWriter. CSS tidak diterapkan, dan gambar hanya yang tertanam
 * sebagai data-URI (alamat web tidak diunduh agar berkas tetap lokal).
 */
import { PdfToolError } from '@/lib/pdf/errors';
import { PdfWriter } from './pdf-writer';
import { hasRenderableContent, renderBody, type RenderStats } from './html-render';

const MAX_HTML_BYTES = 10 * 1024 * 1024;

export async function htmlToPdf(
  file: File,
  report?: (fraction: number, label: string) => void,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; pages: number; replacedChars: number; skippedImages: number; title: string | null }> {
  if (file.size > MAX_HTML_BYTES) throw new PdfToolError('Berkas HTML terlalu besar (maksimal 10 MB).');
  report?.(0.05, 'Membaca berkas HTML…');
  const html = await file.text();
  const dom = new DOMParser().parseFromString(html, 'text/html');
  const title = dom.title.trim() || null;
  if (!hasRenderableContent(dom.body)) throw new PdfToolError('Berkas HTML ini tidak punya isi yang bisa ditampilkan.');

  report?.(0.3, 'Menyusun halaman PDF…');
  const writer = await PdfWriter.create();
  const stats: RenderStats = { skippedImages: 0 };
  const firstH1 = dom.body.querySelector('h1')?.textContent?.trim();
  if (title && firstH1 !== title) writer.paragraph([{ text: title, bold: true }], { size: 20, spaceAfter: 8 });
  await renderBody(writer, dom.body, stats, signal, (f) => report?.(0.3 + 0.6 * f, 'Menyusun halaman PDF…'));
  report?.(0.95, 'Menyimpan PDF…');
  const bytes = await writer.save();
  return { bytes, pages: writer.pages, replacedChars: writer.replacedChars, skippedImages: stats.skippedImages, title };
}
