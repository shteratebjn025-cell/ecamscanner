'use client';

import { useMemo, useState } from 'react';
import ToolWorkspace from './ToolWorkspace';
import {
  PDF_ACCEPT, baseName, readBytes, useFileList, useSinglePdfTool, useToolRunner,
} from './hooks';
import { PdfStatus, Segmented, SliderField, TextField } from './fields';
import type { ToolProps } from './types';
import {
  compressPdf, deletePdfPages, mergePdfs, pdfToImages, reorderPdfPages, rotatePdfPages, splitPdf,
} from '@/lib/pdf/generator';
import { PdfToolError, toFriendlyMessage } from '@/lib/pdf/errors';
import { parsePageRangeGroups, parsePageRanges } from '@/lib/pdf/page-ranges';

/** Validates a text input against the page count; returns null when OK or still empty. */
function useRangeError(text: string, validate: (text: string) => void): string | null {
  return useMemo(() => {
    if (!text.trim()) return null;
    try {
      validate(text);
      return null;
    } catch (err) {
      return toFriendlyMessage(err);
    }
  }, [text, validate]);
}

function requireBytes(bytes: Uint8Array | null): Uint8Array {
  if (!bytes) throw new PdfToolError('PDF belum siap dibaca. Tunggu sebentar lalu coba lagi.');
  return bytes;
}

// ─── Gabung PDF ──────────────────────────────────────────────────────────────

export function MergeTool({ onBack }: ToolProps) {
  const runner = useToolRunner();
  const list = useFileList(true, runner.reset);

  return (
    <ToolWorkspace
      title="Gabung PDF"
      description="Gabungkan beberapa PDF menjadi satu"
      onBack={onBack}
      accept={PDF_ACCEPT}
      multiple
      dropzoneTitle="Pilih atau tarik beberapa PDF ke sini"
      dropzoneHint="Urutan daftar = urutan di PDF hasil"
      fileList={list}
      runner={runner}
      canRun={list.files.length >= 2}
      runLabel={list.files.length < 2 ? 'Tambahkan minimal 2 PDF' : 'Gabungkan PDF'}
      onRun={() => runner.run(async () => {
        const all = await Promise.all(list.files.map(readBytes));
        const merged = await mergePdfs(all);
        return {
          kind: 'pdf',
          files: [{ name: 'dokumen_gabungan', bytes: merged }],
          message: `Berhasil menggabungkan ${all.length} file PDF.`,
        };
      })}
    />
  );
}

// ─── Pisah PDF ───────────────────────────────────────────────────────────────

export function SplitTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [ranges, setRanges] = useState('');
  const validate = useMemo(() => (t: string) => { parsePageRangeGroups(t, src.pageCount); }, [src.pageCount]);
  const error = useRangeError(ranges, validate);
  const valid = src.bytes !== null && ranges.trim() !== '' && error === null;

  return (
    <ToolWorkspace
      title="Pisah PDF"
      description="Pisahkan halaman PDF menjadi beberapa file"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={valid}
      runLabel="Pisahkan PDF"
      onRun={() => runner.run(async () => {
        const groups = parsePageRangeGroups(ranges, src.pageCount);
        const parts = await splitPdf(requireBytes(src.bytes), groups);
        const base = baseName(file);
        return {
          kind: 'pdf',
          files: parts.map((bytes, i) => ({ name: `${base}_bagian${i + 1}`, bytes })),
          message: `Berhasil membagi PDF menjadi ${parts.length} bagian.`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      <TextField
        label="Rentang halaman (pisahkan dengan koma)"
        hint='Tiap rentang jadi 1 file. Contoh: "1-3, 4-6" menghasilkan 2 file.'
        value={ranges}
        onChange={setRanges}
        placeholder="1-3, 4-6"
        error={error}
      />
    </ToolWorkspace>
  );
}

// ─── Kompres PDF ─────────────────────────────────────────────────────────────

export function CompressTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [quality, setQuality] = useState(70);

  return (
    <ToolWorkspace
      title="Kompres PDF"
      description="Kurangi ukuran file PDF"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={src.bytes !== null}
      runLabel="Kompres PDF"
      onRun={() => runner.run(async (report) => {
        report(undefined, 'Merender ulang halaman…');
        const original = requireBytes(src.bytes);
        const compressed = await compressPdf(original, quality / 100);
        const saved = (1 - compressed.length / original.length) * 100;
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_kompres`, bytes: compressed }],
          message: saved > 0
            ? `Kompres selesai. Ukuran berkurang ${saved.toFixed(1)}%.`
            : 'Kompres selesai, tetapi ukuran tidak berkurang. PDF ini mungkin sudah kecil atau berisi teks. Pakai berkas asli.',
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      <SliderField
        label="Kualitas gambar"
        value={quality}
        onChange={setQuality}
        min={30}
        max={90}
        step={5}
        unit="%"
        minLabel="File lebih kecil"
        maxLabel="Kualitas lebih baik"
      />
      <p className="text-xs text-gray-400">
        Setiap halaman dirender ulang sebagai gambar (lossy), sehingga teks tidak lagi bisa diseleksi.
      </p>
    </ToolWorkspace>
  );
}

// ─── Putar Halaman ───────────────────────────────────────────────────────────

export function RotateTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [pages, setPages] = useState('');
  const [degrees, setDegrees] = useState<90 | 180 | 270>(90);
  const validate = useMemo(() => (t: string) => { parsePageRanges(t, src.pageCount); }, [src.pageCount]);
  const error = useRangeError(pages, validate);
  const valid = src.bytes !== null && pages.trim() !== '' && error === null;

  return (
    <ToolWorkspace
      title="Putar Halaman"
      description="Putar halaman PDF tertentu"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={valid}
      runLabel="Putar Halaman"
      onRun={() => runner.run(async () => {
        const indices = parsePageRanges(pages, src.pageCount);
        const rotated = await rotatePdfPages(requireBytes(src.bytes), indices, degrees);
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_putar`, bytes: rotated }],
          message: `${indices.length} halaman berhasil diputar ${degrees}°.`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      <TextField
        label="Nomor halaman yang diputar"
        hint='Contoh: "1, 3, 5-7"'
        value={pages}
        onChange={setPages}
        placeholder="1, 3, 5-7"
        error={error}
      />
      <Segmented
        label="Sudut rotasi (searah jarum jam)"
        value={degrees}
        onChange={setDegrees}
        options={[
          { value: 90, label: '90°' },
          { value: 180, label: '180°' },
          { value: 270, label: '270°' },
        ]}
      />
    </ToolWorkspace>
  );
}

// ─── Hapus Halaman ───────────────────────────────────────────────────────────

export function DeletePagesTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [pages, setPages] = useState('');
  const validate = useMemo(() => (t: string) => {
    const idx = parsePageRanges(t, src.pageCount);
    if (idx.length >= src.pageCount) {
      throw new PdfToolError('Tidak bisa menghapus semua halaman. Sisakan minimal satu halaman.');
    }
  }, [src.pageCount]);
  const error = useRangeError(pages, validate);
  const valid = src.bytes !== null && pages.trim() !== '' && error === null;

  return (
    <ToolWorkspace
      title="Hapus Halaman"
      description="Hapus halaman tertentu dari PDF"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={valid}
      runLabel="Hapus Halaman"
      onRun={() => runner.run(async () => {
        const indices = parsePageRanges(pages, src.pageCount);
        validate(pages);
        const result = await deletePdfPages(requireBytes(src.bytes), indices);
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_edit`, bytes: result }],
          message: `${indices.length} halaman berhasil dihapus.`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      <TextField
        label="Nomor halaman yang dihapus"
        hint='Contoh: "1, 3" menghapus halaman 1 dan 3'
        value={pages}
        onChange={setPages}
        placeholder="1, 3"
        error={error}
      />
    </ToolWorkspace>
  );
}

// ─── Susun Ulang ─────────────────────────────────────────────────────────────

export function ReorderTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [order, setOrder] = useState('');
  const validate = useMemo(() => (t: string) => {
    const idx = parsePageRanges(t, src.pageCount);
    if (idx.length !== src.pageCount) {
      throw new PdfToolError(
        `Urutan harus memuat semua ${src.pageCount} halaman, masing-masing satu kali. Saat ini baru ${idx.length}.`,
      );
    }
  }, [src.pageCount]);
  const error = useRangeError(order, validate);
  const valid = src.bytes !== null && order.trim() !== '' && error === null;

  return (
    <ToolWorkspace
      title="Susun Ulang"
      description="Ubah urutan halaman PDF"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={valid}
      runLabel="Susun Ulang"
      onRun={() => runner.run(async () => {
        validate(order);
        const indices = parsePageRanges(order, src.pageCount);
        const result = await reorderPdfPages(requireBytes(src.bytes), indices);
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_urut`, bytes: result }],
          message: 'Halaman berhasil disusun ulang.',
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      <TextField
        label="Urutan halaman baru"
        hint='Contoh untuk 3 halaman: "3, 1, 2" menjadikan halaman 3 yang pertama.'
        value={order}
        onChange={setOrder}
        placeholder="3, 1, 2"
        error={error}
      />
    </ToolWorkspace>
  );
}

// ─── PDF ke Gambar ───────────────────────────────────────────────────────────

export function PdfToImagesTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();

  return (
    <ToolWorkspace
      title="PDF ke Gambar"
      description="Konversi halaman PDF ke JPG"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={src.bytes !== null}
      runLabel="Konversi ke Gambar"
      onRun={() => runner.run(async (report) => {
        report(undefined, 'Merender halaman…');
        const images = await pdfToImages(requireBytes(src.bytes), 2.0);
        const base = baseName(file);
        return {
          kind: 'images',
          images: images.map((dataUrl, i) => ({ name: `${base}_hal${i + 1}`, dataUrl })),
          message: `${images.length} halaman berhasil dikonversi.`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
    </ToolWorkspace>
  );
}
