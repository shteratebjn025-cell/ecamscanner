/**
 * Sumber kebenaran tunggal untuk semua tool PDF.
 * Dashboard, landing, pencarian, dan halaman /tools membaca dari sini.
 *
 * File ini hanya berisi metadata dan `load()` (dynamic import). Kode tool baru diunduh saat
 * pengguna membukanya, jadi aman diimpor dari halaman mana pun tanpa menggemukkan bundle.
 */
import type { ComponentType, ElementType } from 'react';
import {
  ArrowDownUp, Code2, FileCode, GitCompareArrows, Lock, LockOpen, SquarePen, TextCursorInput, Wrench, Crop, FileImage, FileOutput, FileSpreadsheet, FileType, Hash, Image as ImageIcon, Merge, Minimize2,
  PenLine, RotateCcw, ScanText, Scissors, ShieldOff, Stamp, Trash2,
} from 'lucide-react';
import type { ToolProps } from '@/components/tools/types';

export type ToolCategory = 'organize' | 'optimize' | 'convert' | 'edit' | 'security';
export type CategoryFilter = 'all' | ToolCategory;

/**
 * Tempat pemrosesan berlangsung:
 * - `local`: 100% di perangkat (JS biasa),
 * - `wasm`: di perangkat, memuat modul WebAssembly saat tool dibuka,
 * - `cloud`: mengirim berkas ke server (belum ada; disiapkan agar badge tetap jujur).
 */
export type ToolMode = 'local' | 'wasm' | 'cloud';

export const MODE_BADGE: Record<ToolMode, { label: string; hint: string; className: string }> = {
  local: { label: 'Lokal', hint: 'Diproses 100% di perangkat Anda. Berkas tidak dikirim ke server.', className: 'bg-green-50 text-green-700 border-green-200' },
  wasm:  { label: 'Lokal · WASM', hint: 'Diproses di perangkat Anda dengan modul WebAssembly yang diunduh sekali.', className: 'bg-teal-50 text-teal-700 border-teal-200' },
  cloud: { label: 'Cloud', hint: 'Berkas dikirim ke server untuk diproses.', className: 'bg-amber-50 text-amber-800 border-amber-200' },
};

/** Jenis berkas masukan. Dipakai untuk menawarkan tool lanjutan (chaining) yang cocok. */
export type ToolInput = 'pdf' | 'image' | 'docx' | 'xlsx' | 'html';

export const CATEGORY_TABS: ReadonlyArray<{ id: CategoryFilter; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'organize', label: 'Atur PDF' },
  { id: 'optimize', label: 'Optimasi' },
  { id: 'convert', label: 'Konversi' },
  { id: 'edit', label: 'Edit & TTD' },
  { id: 'security', label: 'Keamanan' },
];

export interface ToolMeta {
  id: string;
  /** Alias URL masa depan (/tools/<slug>). Saat ini sama dengan id; route aktif tetap /tools?tool=<id>. */
  slug: string;
  label: string;
  /** 3–5 kata untuk kartu ringkas di dashboard. */
  short: string;
  desc: string;
  icon: ElementType;
  color: string;
  /** A tool can appear under more than one tab. */
  categories: ToolCategory[];
  mode: ToolMode;
  input: ToolInput;
  isNew?: boolean;
}

export const TOOL_META: ToolMeta[] = [
  { id: 'merge', slug: 'merge', mode: 'local', input: 'pdf',        label: 'Gabung PDF', short: 'Gabung beberapa PDF',        desc: 'Gabungkan beberapa PDF menjadi satu',        icon: Merge,      color: 'bg-purple-50 text-purple-600', categories: ['organize'] },
  { id: 'split', slug: 'split', mode: 'local', input: 'pdf',        label: 'Pisah PDF', short: 'Pisah per halaman',         desc: 'Pisahkan halaman PDF menjadi file terpisah', icon: Scissors,   color: 'bg-orange-50 text-orange-600', categories: ['organize'] },
  { id: 'extract', slug: 'extract', mode: 'local', input: 'pdf',      label: 'Ekstrak Halaman', short: 'Ambil halaman pilihan',   desc: 'Ambil halaman pilihan menjadi PDF baru',     icon: FileOutput, color: 'bg-indigo-50 text-indigo-600', categories: ['organize'] },
  { id: 'rotate', slug: 'rotate', mode: 'local', input: 'pdf',       label: 'Putar Halaman', short: 'Putar halaman PDF',     desc: 'Putar halaman PDF tertentu',                 icon: RotateCcw,  color: 'bg-green-50 text-green-600',   categories: ['organize'] },
  { id: 'delete-pages', slug: 'delete-pages', mode: 'local', input: 'pdf', label: 'Hapus Halaman', short: 'Hapus halaman tertentu',     desc: 'Hapus halaman tertentu dari PDF',            icon: Trash2,     color: 'bg-red-50 text-red-600',       categories: ['organize'] },
  { id: 'reorder', slug: 'reorder', mode: 'local', input: 'pdf',      label: 'Susun Ulang', short: 'Ubah urutan halaman',       desc: 'Ubah urutan halaman PDF',                    icon: ArrowDownUp, color: 'bg-teal-50 text-teal-600',    categories: ['organize'] },
  { id: 'compress', slug: 'compress', mode: 'local', input: 'pdf',     label: 'Kompres PDF', short: 'Perkecil ukuran file',       desc: 'Kurangi ukuran file PDF',                    icon: Minimize2,  color: 'bg-blue-50 text-blue-600',     categories: ['optimize'] },
  { id: 'ocr', slug: 'ocr', mode: 'local', input: 'pdf',           label: 'OCR PDF', short: 'PDF bisa dicari teksnya',           desc: 'Jadikan PDF scan bisa dicari (Ctrl+F)',      icon: ScanText,   color: 'bg-violet-50 text-violet-600', categories: ['optimize'], isNew: true },
  { id: 'image-to-pdf', slug: 'image-to-pdf', mode: 'local', input: 'image', label: 'Gambar ke PDF', short: 'JPG/PNG jadi PDF',     desc: 'JPG, PNG, atau WEBP menjadi satu PDF',       icon: ImageIcon,  color: 'bg-pink-50 text-pink-600',     categories: ['convert'] },
  { id: 'pdf-to-images', slug: 'pdf-to-images', mode: 'local', input: 'pdf', label: 'PDF ke Gambar', short: 'PDF jadi gambar JPG',    desc: 'Konversi halaman PDF ke JPG',                icon: FileImage,  color: 'bg-yellow-50 text-yellow-600', categories: ['convert'] },
  { id: 'word-to-pdf', slug: 'word-to-pdf', mode: 'local', input: 'docx',   label: 'Word ke PDF', short: 'Dokumen .docx jadi PDF',     desc: 'Ubah dokumen Word (.docx) menjadi PDF',       icon: FileType,        color: 'bg-blue-50 text-blue-700',     categories: ['convert'], isNew: true },
  { id: 'pdf-to-word', slug: 'pdf-to-word', mode: 'local', input: 'pdf',   label: 'PDF ke Word', short: 'Ambil teks jadi .docx',     desc: 'Ambil teks PDF menjadi file Word (.docx)',    icon: FileType,        color: 'bg-indigo-50 text-indigo-700', categories: ['convert'], isNew: true },
  { id: 'excel-to-pdf', slug: 'excel-to-pdf', mode: 'local', input: 'xlsx',  label: 'Excel ke PDF', short: 'File .xlsx jadi PDF',      desc: 'Cetak sheet Excel (.xlsx) menjadi PDF',       icon: FileSpreadsheet, color: 'bg-green-50 text-green-700',   categories: ['convert'], isNew: true },
  { id: 'pdf-to-excel', slug: 'pdf-to-excel', mode: 'local', input: 'pdf',  label: 'PDF ke Excel', short: 'Ambil tabel jadi .xlsx',   desc: 'Ambil tabel dari PDF menjadi file Excel',     icon: FileSpreadsheet, color: 'bg-emerald-50 text-emerald-700', categories: ['convert'], isNew: true },
  { id: 'pdf-to-markdown', slug: 'pdf-to-markdown', mode: 'local', input: 'pdf', label: 'PDF ke Markdown', short: 'Teks PDF jadi .md', desc: 'Ambil teks, judul, daftar, dan tabel PDF menjadi Markdown', icon: FileCode, color: 'bg-slate-100 text-slate-700', categories: ['convert'], isNew: true },
  { id: 'html-to-pdf', slug: 'html-to-pdf', mode: 'local', input: 'html', label: 'HTML ke PDF', short: 'Berkas .html jadi PDF', desc: 'Ubah berkas HTML menjadi PDF (tanpa CSS)', icon: Code2, color: 'bg-orange-50 text-orange-700', categories: ['convert'], isNew: true },
  { id: 'protect', slug: 'protect', mode: 'local', input: 'pdf', label: 'Lindungi PDF', short: 'Kunci dengan kata sandi', desc: 'Enkripsi PDF dengan kata sandi AES-256', icon: Lock, color: 'bg-gray-100 text-gray-700', categories: ['security'], isNew: true },
  { id: 'unlock', slug: 'unlock', mode: 'local', input: 'pdf', label: 'Buka Kunci PDF', short: 'Hapus kata sandi PDF', desc: 'Hapus enkripsi dari PDF yang ber-kata sandi', icon: LockOpen, color: 'bg-gray-50 text-gray-600', categories: ['security'], isNew: true },
  { id: 'repair', slug: 'repair', mode: 'local', input: 'pdf', label: 'Perbaiki PDF', short: 'Pulihkan PDF rusak', desc: 'Pulihkan halaman dari PDF yang rusak atau tidak bisa dibuka', icon: Wrench, color: 'bg-stone-100 text-stone-700', categories: ['optimize'], isNew: true },
  { id: 'compare', slug: 'compare', mode: 'local', input: 'pdf', label: 'Bandingkan PDF', short: 'Cari beda dua PDF', desc: 'Bandingkan teks dan tampilan dua PDF, hasilnya laporan PDF', icon: GitCompareArrows, color: 'bg-fuchsia-50 text-fuchsia-700', categories: ['security'], isNew: true },
  { id: 'forms', slug: 'forms', mode: 'local', input: 'pdf', label: 'Isi Formulir PDF', short: 'Isi kolom formulir', desc: 'Isi kolom formulir PDF (teks, centang, pilihan)', icon: TextCursorInput, color: 'bg-emerald-50 text-emerald-700', categories: ['edit'], isNew: true },
  { id: 'edit-pdf', slug: 'edit-pdf', mode: 'local', input: 'pdf', label: 'Edit PDF', short: 'Teks, sorot, tutup', desc: 'Tambah teks, sorot, atau tutup area di halaman PDF', icon: SquarePen, color: 'bg-indigo-50 text-indigo-700', categories: ['edit'], isNew: true },
  { id: 'page-numbers', slug: 'page-numbers', mode: 'local', input: 'pdf', label: 'Nomor Halaman', short: 'Beri nomor halaman',     desc: 'Tambahkan nomor di setiap halaman',          icon: Hash,       color: 'bg-cyan-50 text-cyan-600',     categories: ['edit'] },
  { id: 'watermark', slug: 'watermark', mode: 'local', input: 'pdf',    label: 'Watermark PDF', short: 'Tambah watermark',     desc: 'Tambahkan watermark teks atau gambar',       icon: Stamp,      color: 'bg-sky-50 text-sky-600',       categories: ['edit'] },
  { id: 'crop', slug: 'crop', mode: 'local', input: 'pdf',         label: 'Potong PDF', short: 'Pangkas tepi halaman',        desc: 'Pangkas tepi halaman dengan pratinjau',      icon: Crop,       color: 'bg-lime-50 text-lime-700',     categories: ['edit'] },
  { id: 'sign', slug: 'sign', mode: 'local', input: 'pdf',          label: 'Tanda Tangan PDF', short: 'Tanda tangan digital',  desc: 'Gambar, ketik, atau unggah tanda tangan', icon: PenLine,    color: 'bg-emerald-50 text-emerald-600', categories: ['edit', 'security'] },
  { id: 'redact', slug: 'redact', mode: 'local', input: 'pdf',       label: 'Sensor Data', short: 'Sensor data pribadi',       desc: 'Tutup NIK, rekening, dll. secara permanen', icon: ShieldOff,  color: 'bg-rose-50 text-rose-600',      categories: ['security'], isNew: true },
];

type ToolComponent = ComponentType<ToolProps>;

const LOADERS: Record<string, () => Promise<ToolComponent>> = {
  'merge': () => import('@/components/tools/LegacyTools').then((m) => m.MergeTool),
  'split': () => import('@/components/tools/LegacyTools').then((m) => m.SplitTool),
  'extract': () => import('@/components/tools/ExtractPagesTool').then((m) => m.default),
  'rotate': () => import('@/components/tools/LegacyTools').then((m) => m.RotateTool),
  'delete-pages': () => import('@/components/tools/LegacyTools').then((m) => m.DeletePagesTool),
  'reorder': () => import('@/components/tools/LegacyTools').then((m) => m.ReorderTool),
  'compress': () => import('@/components/tools/LegacyTools').then((m) => m.CompressTool),
  'ocr': () => import('@/components/tools/OcrPdfTool').then((m) => m.default),
  'image-to-pdf': () => import('@/components/tools/ImageToPdfTool').then((m) => m.default),
  'pdf-to-images': () => import('@/components/tools/LegacyTools').then((m) => m.PdfToImagesTool),
  'word-to-pdf': () => import('@/components/tools/ConvertTools').then((m) => m.WordToPdfTool),
  'pdf-to-word': () => import('@/components/tools/ConvertTools').then((m) => m.PdfToWordTool),
  'excel-to-pdf': () => import('@/components/tools/ConvertTools').then((m) => m.ExcelToPdfTool),
  'pdf-to-excel': () => import('@/components/tools/ConvertTools').then((m) => m.PdfToExcelTool),
  'pdf-to-markdown': () => import('@/components/tools/ExtraTools').then((m) => m.PdfToMarkdownTool),
  'html-to-pdf': () => import('@/components/tools/ExtraTools').then((m) => m.HtmlToPdfTool),
  'protect': () => import('@/components/tools/SecurityTools').then((m) => m.ProtectPdfTool),
  'unlock': () => import('@/components/tools/SecurityTools').then((m) => m.UnlockPdfTool),
  'repair': () => import('@/components/tools/ExtraTools').then((m) => m.RepairPdfTool),
  'compare': () => import('@/components/tools/ExtraTools').then((m) => m.CompareTool),
  'forms': () => import('@/components/tools/FormsTool').then((m) => m.default),
  'edit-pdf': () => import('@/components/tools/EditPdfTool').then((m) => m.default),
  'page-numbers': () => import('@/components/tools/PageNumbersTool').then((m) => m.default),
  'watermark': () => import('@/components/tools/WatermarkTool').then((m) => m.default),
  'crop': () => import('@/components/tools/CropPdfTool').then((m) => m.default),
  'sign': () => import('@/components/tools/SignPdfTool').then((m) => m.default),
  'redact': () => import('@/components/tools/RedactPdfTool').then((m) => m.default),
};

export interface ToolDefinition extends ToolMeta {
  load: () => Promise<ToolComponent>;
}

export const TOOLS: ToolDefinition[] = TOOL_META.map((m) => ({ ...m, load: LOADERS[m.id] }));

export function getToolMeta(id: string): ToolMeta | undefined {
  return TOOL_META.find((t) => t.id === id);
}

/** Tool yang bisa menerima PDF hasil tool `fromId` (untuk tombol "Lanjut ke tool lain"). */
export function chainTargets(fromId: string): ToolMeta[] {
  return TOOL_META.filter((t) => t.input === 'pdf' && t.id !== fromId);
}
