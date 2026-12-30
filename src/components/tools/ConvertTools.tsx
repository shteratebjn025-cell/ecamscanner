'use client';
import { useState } from 'react';
import ToolWorkspace from './ToolWorkspace';
import { PdfStatus, Segmented } from './fields';
import { PDF_ACCEPT, baseName, useFileList, useSinglePdfTool, useToolRunner } from './hooks';
import type { ToolProps } from './types';
import { docxToPdf } from '@/lib/convert/docx-to-pdf';
import { xlsxToPdf } from '@/lib/convert/xlsx-to-pdf';
import { callPdfWorker, workerOptions } from '@/lib/pdf/worker/client';
import type { XlsxLayout } from '@/lib/convert/pdf-to-xlsx';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function replaceWarning(n: number): string {
  return n > 0
    ? ` Perhatian: ${n} karakter (huruf non-Latin, emoji, atau simbol khusus) tidak didukung font PDF dan diganti dengan "?".`
    : '';
}

export function Note({ children }: { children: string }) {
  return (
    <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
      {children}
    </p>
  );
}

export function WordToPdfTool({ onBack }: ToolProps) {
  const runner = useToolRunner();
  const list = useFileList(false, runner.reset);
  const file = list.files[0];
  return (
    <ToolWorkspace
      title="Word ke PDF"
      description="Ubah dokumen .docx menjadi PDF"
      onBack={onBack}
      accept={[DOCX_MIME, '.docx']}
      dropzoneHint="Format .docx"
      fileList={list}
      runner={runner}
      runLabel="Konversi ke PDF"
      onRun={() => runner.run(async (report, signal) => {
        const { bytes, pages, replacedChars } = await docxToPdf(file, (f, l) => report(f, l), signal);
        return {
          kind: 'pdf',
          files: [{ name: baseName(file, 'dokumen'), bytes }],
          message: `PDF ${pages} halaman berhasil dibuat.${replaceWarning(replacedChars)}`,
        };
      })}
    >
      <Note>Hasil dasar: teks, judul, daftar, tabel, dan gambar. Header, footer, kolom, dan font khusus tidak ikut. Diproses di perangkat Anda, tanpa unggah.</Note>
    </ToolWorkspace>
  );
}

export function ExcelToPdfTool({ onBack }: ToolProps) {
  const runner = useToolRunner();
  const list = useFileList(false, runner.reset);
  const file = list.files[0];
  return (
    <ToolWorkspace
      title="Excel ke PDF"
      description="Ubah file .xlsx menjadi PDF"
      onBack={onBack}
      accept={[XLSX_MIME, '.xlsx']}
      dropzoneHint="Format .xlsx"
      fileList={list}
      runner={runner}
      runLabel="Konversi ke PDF"
      onRun={() => runner.run(async (report, signal) => {
        const { bytes, pages, sheets, replacedChars } = await xlsxToPdf(file, (f, l) => report(f, l), signal);
        return {
          kind: 'pdf',
          files: [{ name: baseName(file, 'tabel'), bytes }],
          message: `${sheets} sheet menjadi PDF ${pages} halaman.${replaceWarning(replacedChars)}`,
        };
      })}
    >
      <Note>Hasil dasar: isi sel dicetak sebagai tabel. Warna, format angka, rumus, dan grafik tidak ikut. Baris pertama dianggap judul kolom. Diproses di perangkat Anda, tanpa unggah.</Note>
    </ToolWorkspace>
  );
}

export function PdfToWordTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  return (
    <ToolWorkspace
      title="PDF ke Word"
      description="Ambil teks PDF menjadi file .docx"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={src.bytes !== null}
      runLabel="Konversi ke Word"
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new Error('PDF belum siap');
        const { bytes, pages } = await callPdfWorker('pdfToDocx', { pdf: src.bytes }, workerOptions(report, signal));
        return {
          kind: 'files',
          files: [{ name: `${baseName(file)}.docx`, bytes, mime: DOCX_MIME }],
          message: `Teks dari ${pages} halaman berhasil dikonversi.`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      <Note>Hasil dasar: hanya teks dan judul. Gambar, tabel, dan tata letak asli tidak ikut. PDF hasil scan perlu dijalankan lewat OCR PDF dulu. Diproses di perangkat Anda, tanpa unggah.</Note>
    </ToolWorkspace>
  );
}

export function PdfToExcelTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [layout, setLayout] = useState<XlsxLayout>('per-page');
  return (
    <ToolWorkspace
      title="PDF ke Excel"
      description="Ambil tabel dari PDF menjadi file .xlsx"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={src.bytes !== null}
      runLabel="Konversi ke Excel"
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new Error('PDF belum siap');
        const { bytes, pages } = await callPdfWorker('pdfToXlsx', { pdf: src.bytes, layout }, workerOptions(report, signal));
        return {
          kind: 'files',
          files: [{ name: `${baseName(file)}.xlsx`, bytes, mime: XLSX_MIME }],
          message: `Data dari ${pages} halaman berhasil dikonversi.`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      <Segmented
        label="Susunan sheet"
        value={layout}
        onChange={setLayout}
        options={[
          { value: 'per-page', label: 'Satu sheet per halaman' },
          { value: 'single', label: 'Semua dalam satu sheet' },
        ]}
      />
      <Note>Hasil dasar: kolom ditebak dari jarak teks, jadi tabel tanpa garis atau dengan sel gabungan bisa meleset. PDF hasil scan perlu dijalankan lewat OCR PDF dulu. Diproses di perangkat Anda, tanpa unggah.</Note>
    </ToolWorkspace>
  );
}
