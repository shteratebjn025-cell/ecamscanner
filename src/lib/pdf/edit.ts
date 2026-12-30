/**
 * Edit PDF (lapisan): tambah teks, sorot, dan tutup area. Semua koordinat relatif terhadap halaman
 * seperti yang DITAMPILKAN (0..1, titik asal kiri-atas), jadi benar juga pada halaman terputar.
 *
 * Catatan: "Tutup" hanya menimpa tampilan. Isi di bawahnya tetap ada di berkas. Untuk data rahasia
 * pakai tool Sensor, yang meratakan halaman.
 */
import { BlendMode, PDFDocument, StandardFonts, degrees, rgb, type PDFPage } from 'pdf-lib';
import { PdfToolError } from './errors';
import { getVisualFrame, visualToUser, visualToUserAngle } from './page-geometry';

export type EditItem =
  | { kind: 'text'; pageIndex: number; x: number; y: number; text: string; /** fraksi lebar halaman */ size: number; colorHex: string }
  | { kind: 'highlight' | 'cover'; pageIndex: number; x: number; y: number; w: number; h: number; colorHex: string };

const HEX = /^#[0-9a-f]{6}$/i;
const LINE_HEIGHT = 1.2;
const ASCENT = 0.95; // garis dasar dari tepi atas kotak teks (dalam kali ukuran font); sama dengan tata letak pratinjau di browser

function color(hex: string) {
  if (!HEX.test(hex)) throw new PdfToolError('Warna tidak valid.');
  return rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);
}

function drawRect(page: PDFPage, item: Extract<EditItem, { kind: 'highlight' | 'cover' }>): void {
  const frame = getVisualFrame(page);
  const wPts = item.w * frame.width;
  const hPts = item.h * frame.height;
  const { x, y } = visualToUser(frame, item.x * frame.width, frame.height - (item.y + item.h) * frame.height);
  page.drawRectangle({
    x, y, width: wPts, height: hPts,
    rotate: degrees(visualToUserAngle(frame, 0)),
    color: color(item.colorHex),
    opacity: item.kind === 'highlight' ? 0.4 : 1,
    // Sorot memakai Multiply agar teks di bawahnya tetap terbaca.
    blendMode: item.kind === 'highlight' ? BlendMode.Multiply : undefined,
  });
}

export async function applyEdits(
  pdfBytes: Uint8Array,
  items: EditItem[],
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  if (items.length === 0) throw new PdfToolError('Tambahkan minimal satu teks, sorotan, atau penutup.');
  const doc = await PDFDocument.load(pdfBytes);
  const pages = doc.getPages();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (let n = 0; n < items.length; n++) {
    const item = items[n];
    const page = pages[item.pageIndex];
    if (!page) throw new PdfToolError(`Halaman ${item.pageIndex + 1} tidak ada. PDF ini memiliki ${pages.length} halaman.`);
    const nums = item.kind === 'text' ? [item.x, item.y, item.size] : [item.x, item.y, item.w, item.h];
    if (!nums.every(Number.isFinite)) throw new PdfToolError('Ada posisi atau ukuran yang tidak valid. Hapus lalu tambahkan lagi.');

    if (item.kind === 'text') {
      if (!item.text.trim()) throw new PdfToolError(`Teks di halaman ${item.pageIndex + 1} masih kosong.`);
      const frame = getVisualFrame(page);
      const size = Math.min(200, Math.max(4, item.size * frame.width));
      const rotate = degrees(visualToUserAngle(frame, 0));
      const lines = item.text.split('\n');
      const textColor = color(item.colorHex);
      lines.forEach((line, i) => {
        if (!line) return;
        try {
          font.widthOfTextAtSize(line, size); // melempar bila ada karakter di luar WinAnsi
        } catch {
          throw new PdfToolError('Teks mengandung karakter yang tidak didukung (misalnya emoji atau huruf non-Latin). Gunakan huruf Latin, angka, dan tanda baca umum.');
        }
        const baselineV = frame.height - item.y * frame.height - size * ASCENT - i * size * LINE_HEIGHT;
        const { x, y } = visualToUser(frame, item.x * frame.width, baselineV);
        page.drawText(line, { x, y, size, font, color: textColor, rotate });
      });
    } else {
      drawRect(page, item);
    }
    onProgress?.(n + 1, items.length);
  }
  return doc.save();
}
