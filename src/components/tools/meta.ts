import type { ElementType } from 'react';
import {
  ArrowDownUp, Crop, FileImage, FileOutput, Hash, Image as ImageIcon, Merge, Minimize2,
  PenLine, RotateCcw, ScanText, Scissors, ShieldOff, Stamp, Trash2,
} from 'lucide-react';

/** Lightweight tool metadata (no tool components) so the landing page can list tools cheaply. */
export type ToolCategory = 'organize' | 'optimize' | 'convert' | 'edit' | 'security';
export type CategoryFilter = 'all' | ToolCategory;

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
  label: string;
  /** 3–5 kata untuk kartu ringkas di dashboard. */
  short: string;
  desc: string;
  icon: ElementType;
  color: string;
  /** A tool can appear under more than one tab. */
  categories: ToolCategory[];
  isNew?: boolean;
}

export const TOOL_META: ToolMeta[] = [
  { id: 'merge',        label: 'Gabung PDF', short: 'Gabung beberapa PDF',        desc: 'Gabungkan beberapa PDF menjadi satu',        icon: Merge,      color: 'bg-purple-50 text-purple-600', categories: ['organize'] },
  { id: 'split',        label: 'Pisah PDF', short: 'Pisah per halaman',         desc: 'Pisahkan halaman PDF menjadi file terpisah', icon: Scissors,   color: 'bg-orange-50 text-orange-600', categories: ['organize'] },
  { id: 'extract',      label: 'Ekstrak Halaman', short: 'Ambil halaman pilihan',   desc: 'Ambil halaman pilihan menjadi PDF baru',     icon: FileOutput, color: 'bg-indigo-50 text-indigo-600', categories: ['organize'] },
  { id: 'rotate',       label: 'Putar Halaman', short: 'Putar halaman PDF',     desc: 'Putar halaman PDF tertentu',                 icon: RotateCcw,  color: 'bg-green-50 text-green-600',   categories: ['organize'] },
  { id: 'delete-pages', label: 'Hapus Halaman', short: 'Hapus halaman tertentu',     desc: 'Hapus halaman tertentu dari PDF',            icon: Trash2,     color: 'bg-red-50 text-red-600',       categories: ['organize'] },
  { id: 'reorder',      label: 'Susun Ulang', short: 'Ubah urutan halaman',       desc: 'Ubah urutan halaman PDF',                    icon: ArrowDownUp, color: 'bg-teal-50 text-teal-600',    categories: ['organize'] },
  { id: 'compress',     label: 'Kompres PDF', short: 'Perkecil ukuran file',       desc: 'Kurangi ukuran file PDF',                    icon: Minimize2,  color: 'bg-blue-50 text-blue-600',     categories: ['optimize'] },
  { id: 'ocr',           label: 'OCR PDF', short: 'PDF bisa dicari teksnya',           desc: 'Jadikan PDF scan bisa dicari (Ctrl+F)',      icon: ScanText,   color: 'bg-violet-50 text-violet-600', categories: ['optimize'], isNew: true },
  { id: 'image-to-pdf', label: 'Gambar ke PDF', short: 'JPG/PNG jadi PDF',     desc: 'JPG, PNG, atau WEBP menjadi satu PDF',       icon: ImageIcon,  color: 'bg-pink-50 text-pink-600',     categories: ['convert'] },
  { id: 'pdf-to-images', label: 'PDF ke Gambar', short: 'PDF jadi gambar JPG',    desc: 'Konversi halaman PDF ke JPG',                icon: FileImage,  color: 'bg-yellow-50 text-yellow-600', categories: ['convert'] },
  { id: 'page-numbers', label: 'Nomor Halaman', short: 'Beri nomor halaman',     desc: 'Tambahkan nomor di setiap halaman',          icon: Hash,       color: 'bg-cyan-50 text-cyan-600',     categories: ['edit'] },
  { id: 'watermark',    label: 'Watermark PDF', short: 'Tambah watermark',     desc: 'Tambahkan watermark teks atau gambar',       icon: Stamp,      color: 'bg-sky-50 text-sky-600',       categories: ['edit'] },
  { id: 'crop',         label: 'Potong PDF', short: 'Pangkas tepi halaman',        desc: 'Pangkas tepi halaman dengan pratinjau',      icon: Crop,       color: 'bg-lime-50 text-lime-700',     categories: ['edit'] },
  { id: 'sign',          label: 'Tanda Tangan PDF', short: 'Tanda tangan digital',  desc: 'Gambar, ketik, atau unggah tanda tangan', icon: PenLine,    color: 'bg-emerald-50 text-emerald-600', categories: ['edit', 'security'] },
  { id: 'redact',       label: 'Sensor Data', short: 'Sensor data pribadi',       desc: 'Tutup NIK, rekening, dll. secara permanen', icon: ShieldOff,  color: 'bg-rose-50 text-rose-600',      categories: ['security'], isNew: true },
];
