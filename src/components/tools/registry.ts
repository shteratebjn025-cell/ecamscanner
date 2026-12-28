import type { ComponentType, ElementType } from 'react';
import {
  ArrowDownUp, Crop, FileImage, FileOutput, Hash, Image as ImageIcon, Merge, Minimize2,
  PenLine, RotateCcw, ScanText, Scissors, ShieldOff, Stamp, Trash2,
} from 'lucide-react';
import type { ToolProps } from './types';
import {
  CompressTool, DeletePagesTool, MergeTool, PdfToImagesTool, ReorderTool, RotateTool, SplitTool,
} from './LegacyTools';
import ImageToPdfTool from './ImageToPdfTool';
import ExtractPagesTool from './ExtractPagesTool';
import PageNumbersTool from './PageNumbersTool';
import WatermarkTool from './WatermarkTool';
import CropPdfTool from './CropPdfTool';
import SignPdfTool from './SignPdfTool';
import RedactPdfTool from './RedactPdfTool';
import OcrPdfTool from './OcrPdfTool';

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

export interface ToolDefinition {
  id: string;
  label: string;
  desc: string;
  icon: ElementType;
  color: string;
  /** A tool can appear under more than one tab. */
  categories: ToolCategory[];
  Component: ComponentType<ToolProps>;
  isNew?: boolean;
}

export const TOOLS: ToolDefinition[] = [
  { id: 'merge',        label: 'Gabung PDF',        desc: 'Gabungkan beberapa PDF menjadi satu',        icon: Merge,      color: 'bg-purple-50 text-purple-600', categories: ['organize'], Component: MergeTool },
  { id: 'split',        label: 'Pisah PDF',         desc: 'Pisahkan halaman PDF menjadi file terpisah', icon: Scissors,   color: 'bg-orange-50 text-orange-600', categories: ['organize'], Component: SplitTool },
  { id: 'extract',      label: 'Ekstrak Halaman',   desc: 'Ambil halaman pilihan menjadi PDF baru',     icon: FileOutput, color: 'bg-indigo-50 text-indigo-600', categories: ['organize'], Component: ExtractPagesTool, isNew: true },
  { id: 'rotate',       label: 'Putar Halaman',     desc: 'Putar halaman PDF tertentu',                 icon: RotateCcw,  color: 'bg-green-50 text-green-600',   categories: ['organize'], Component: RotateTool },
  { id: 'delete-pages', label: 'Hapus Halaman',     desc: 'Hapus halaman tertentu dari PDF',            icon: Trash2,     color: 'bg-red-50 text-red-600',       categories: ['organize'], Component: DeletePagesTool },
  { id: 'reorder',      label: 'Susun Ulang',       desc: 'Ubah urutan halaman PDF',                    icon: ArrowDownUp, color: 'bg-teal-50 text-teal-600',    categories: ['organize'], Component: ReorderTool },
  { id: 'compress',     label: 'Kompres PDF',       desc: 'Kurangi ukuran file PDF',                    icon: Minimize2,  color: 'bg-blue-50 text-blue-600',     categories: ['optimize'], Component: CompressTool },
  { id: 'ocr',           label: 'OCR PDF',           desc: 'Jadikan PDF scan bisa dicari (Ctrl+F)',      icon: ScanText,   color: 'bg-violet-50 text-violet-600', categories: ['optimize'], Component: OcrPdfTool, isNew: true },
  { id: 'image-to-pdf', label: 'Gambar ke PDF',     desc: 'JPG, PNG, atau WEBP menjadi satu PDF',       icon: ImageIcon,  color: 'bg-pink-50 text-pink-600',     categories: ['convert'],  Component: ImageToPdfTool, isNew: true },
  { id: 'pdf-to-images', label: 'PDF ke Gambar',    desc: 'Konversi halaman PDF ke JPG',                icon: FileImage,  color: 'bg-yellow-50 text-yellow-600', categories: ['convert'],  Component: PdfToImagesTool },
  { id: 'page-numbers', label: 'Nomor Halaman',     desc: 'Tambahkan nomor di setiap halaman',          icon: Hash,       color: 'bg-cyan-50 text-cyan-600',     categories: ['edit'],     Component: PageNumbersTool, isNew: true },
  { id: 'watermark',    label: 'Watermark PDF',     desc: 'Tambahkan watermark teks atau gambar',       icon: Stamp,      color: 'bg-sky-50 text-sky-600',       categories: ['edit'],     Component: WatermarkTool, isNew: true },
  { id: 'crop',         label: 'Potong PDF',        desc: 'Pangkas tepi halaman dengan pratinjau',      icon: Crop,       color: 'bg-lime-50 text-lime-700',     categories: ['edit'],     Component: CropPdfTool, isNew: true },
  { id: 'sign',          label: 'Tanda Tangan PDF',  desc: 'Gambar, ketik, atau unggah tanda tangan', icon: PenLine,    color: 'bg-emerald-50 text-emerald-600', categories: ['edit', 'security'], Component: SignPdfTool, isNew: true },
  { id: 'redact',       label: 'Sensor Data',       desc: 'Tutup NIK, rekening, dll. secara permanen', icon: ShieldOff,  color: 'bg-rose-50 text-rose-600',      categories: ['security'],         Component: RedactPdfTool, isNew: true },
];
