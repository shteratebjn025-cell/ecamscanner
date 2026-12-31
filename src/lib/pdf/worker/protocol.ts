/**
 * Kontrak pesan antara main thread dan pdf.worker.
 * Setiap pekerjaan berjalan di worker sendiri yang dimatikan saat selesai atau dibatalkan,
 * jadi "Batal" benar-benar menghentikan pemrosesan, dan memori worker langsung dilepas.
 */
import type { CompressLevel, CompressResult } from '../compress';
import type { ImageFormat, PageImage } from '../pdf-to-images';
import type { CropOptions } from '../crop';
import type { PageNumberOptions } from '../page-numbers';
import type { WatermarkOptions } from '../watermark';
import type { SignaturePlacement } from '../sign';
import type { RedactBox, RedactOptions, RedactResult } from '../redact';
import type { ProtectOptions } from '../protect';
import type { RepairResult } from '../repair';
import type { CompareResult } from '../compare';
import type { EditItem } from '../edit';
import type { FormFieldInfo, FormValues } from '../forms';
import type { ImageToPdfOptions } from '../image-to-pdf';
import type { XlsxLayout } from '@/lib/convert/pdf-to-xlsx';

/** Berkas masukan boleh `File` (tanpa salinan, dibaca di worker) atau bytes. */
export type PdfInput = File | Uint8Array;

export interface PdfOps {
  merge:       { in: { pdfs: PdfInput[] };                                   out: Uint8Array };
  split:       { in: { pdf: PdfInput; ranges: Array<[number, number]> };     out: Uint8Array[] };
  extract:     { in: { pdf: PdfInput; pageIndices: number[] };               out: Uint8Array };
  rotate:      { in: { pdf: PdfInput; pageIndices: number[]; degrees: 90 | 180 | 270 }; out: Uint8Array };
  delete:      { in: { pdf: PdfInput; pageIndices: number[] };               out: Uint8Array };
  reorder:     { in: { pdf: PdfInput; order: number[] };                     out: Uint8Array };
  pageNumbers: { in: { pdf: PdfInput; options: PageNumberOptions };          out: Uint8Array };
  watermark:   { in: { pdf: PdfInput; options: WatermarkOptions };           out: Uint8Array };
  crop:        { in: { pdf: PdfInput; options: CropOptions };                out: Uint8Array };
  sign:        { in: { pdf: PdfInput; placements: SignaturePlacement[] };    out: Uint8Array };
  compress:    { in: { pdf: PdfInput; level: CompressLevel };                out: CompressResult };
  redact:      { in: { pdf: PdfInput; boxes: RedactBox[]; options: RedactOptions }; out: RedactResult };
  pdfToImages: { in: { pdf: PdfInput; dpi: number; format: ImageFormat; baseName: string };
                 out: { images: PageImage[]; downscaledPages: number[]; zip: Uint8Array } };
  protect:     { in: { pdf: PdfInput; options: ProtectOptions };             out: Uint8Array };
  unlock:      { in: { pdf: PdfInput; password: string };                   out: Uint8Array };
  pdfToMarkdown: { in: { pdf: PdfInput; pageMarkers: boolean };              out: { bytes: Uint8Array; pages: number; chars: number } };
  repair:      { in: { pdf: PdfInput };                                      out: RepairResult };
  compare:     { in: { a: PdfInput; b: PdfInput; nameA: string; nameB: string }; out: CompareResult };
  formRead:    { in: { pdf: PdfInput };                                      out: FormFieldInfo[] };
  formFill:    { in: { pdf: PdfInput; values: FormValues; flatten: boolean }; out: Uint8Array };
  edit:        { in: { pdf: PdfInput; items: EditItem[] };                   out: Uint8Array };
  imageToPdf:  { in: { files: File[]; options: ImageToPdfOptions };         out: Uint8Array };
  pdfToDocx:   { in: { pdf: PdfInput };                                      out: { bytes: Uint8Array; pages: number } };
  pdfToXlsx:   { in: { pdf: PdfInput; layout: XlsxLayout };                  out: { bytes: Uint8Array; pages: number } };
}

export type PdfOpName = keyof PdfOps;

export interface WorkerRequest {
  id: number;
  op: PdfOpName;
  input: unknown;
}

export type WorkerMessage =
  | { id: number; type: 'progress'; fraction: number | null; label?: string }
  | { id: number; type: 'result'; value: unknown }
  | { id: number; type: 'error'; name: string; message: string };
