'use client';

import { useMemo, useState } from 'react';
import ToolWorkspace from './ToolWorkspace';
import {
  PDF_ACCEPT, baseName, useFileList, useSinglePdfTool, useToolRunner,
} from './hooks';
import { PdfStatus, Segmented, TextField } from './fields';
import type { ToolProps } from './types';
import { callPdfWorker, workerOptions } from '@/lib/pdf/worker/client';
import { COMPRESS_PRESETS, type CompressLevel } from '@/lib/pdf/compress';
import type { ImageFormat } from '@/lib/pdf/pdf-to-images';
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
      onRun={() => runner.run(async (report, signal) => {
        // File dikirim apa adanya; isinya dibaca di worker, bukan di main thread.
        const merged = await callPdfWorker('merge', { pdfs: list.files }, workerOptions(report, signal));
        return {
          kind: 'pdf',
          files: [{ name: 'dokumen_gabungan', bytes: merged }],
          message: `Berhasil menggabungkan ${list.files.length} file PDF.`,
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
      onRun={() => runner.run(async (report, signal) => {
        const groups = parsePageRangeGroups(ranges, src.pageCount);
        const parts = await callPdfWorker('split', { pdf: requireBytes(src.bytes), ranges: groups }, workerOptions(report, signal));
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
  const [level, setLevel] = useState<CompressLevel>('medium');

  return (
    <ToolWorkspace
      title="Kompres PDF"
      description="Kecilkan ukuran file, teks tetap bisa dicari"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={src.bytes !== null}
      runLabel="Kompres PDF"
      onRun={() => runner.run(async (report, signal) => {
        const original = requireBytes(src.bytes);
        const r = await callPdfWorker('compress', { pdf: original, level }, workerOptions(report, signal));
        let message: string;
        if (!r.improved) {
          message = r.imagesTotal === 0
            ? 'Tidak ada gambar besar untuk dikompres di PDF ini. Berkas asli dikembalikan tanpa perubahan.'
            : 'Hasil kompres tidak lebih kecil dari aslinya, jadi berkas asli dikembalikan tanpa perubahan. Coba tingkat "Kuat".';
        } else {
          message = `${r.imagesRecompressed} dari ${r.imagesTotal} gambar dikompres ulang. Teks tetap bisa dicari.`;
        }
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_kompres`, bytes: r.bytes }],
          message,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      <Segmented
        label="Tingkat kompresi"
        value={level}
        onChange={setLevel}
        options={(Object.keys(COMPRESS_PRESETS) as CompressLevel[]).map((k) => ({ value: k, label: COMPRESS_PRESETS[k].label }))}
      />
      <p className="text-xs text-gray-400 -mt-2">{COMPRESS_PRESETS[level].hint}.</p>
      <p className="text-xs text-gray-400">
        Hanya gambar di dalam PDF yang dikompres ulang. Teks dan font tidak diubah, jadi teks tetap bisa dicari dan dipilih.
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
      onRun={() => runner.run(async (report, signal) => {
        const indices = parsePageRanges(pages, src.pageCount);
        const rotated = await callPdfWorker('rotate', { pdf: requireBytes(src.bytes), pageIndices: indices, degrees }, workerOptions(report, signal));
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
      onRun={() => runner.run(async (report, signal) => {
        const indices = parsePageRanges(pages, src.pageCount);
        validate(pages);
        const result = await callPdfWorker('delete', { pdf: requireBytes(src.bytes), pageIndices: indices }, workerOptions(report, signal));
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
      onRun={() => runner.run(async (report, signal) => {
        validate(order);
        const indices = parsePageRanges(order, src.pageCount);
        const result = await callPdfWorker('reorder', { pdf: requireBytes(src.bytes), order: indices }, workerOptions(report, signal));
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

const DPI_OPTIONS = [72, 150, 200, 300] as const;

export function PdfToImagesTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [dpi, setDpi] = useState<number>(150);
  const [format, setFormat] = useState<ImageFormat>('jpg');

  return (
    <ToolWorkspace
      title="PDF ke Gambar"
      description="Konversi halaman PDF ke JPG atau PNG"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={src.bytes !== null}
      runLabel="Konversi ke Gambar"
      onRun={() => runner.run(async (report, signal) => {
        const base = baseName(file);
        const { images, downscaledPages, zip } = await callPdfWorker(
          'pdfToImages',
          { pdf: requireBytes(src.bytes), dpi, format, baseName: base },
          workerOptions(report, signal),
        );
        const note = downscaledPages.length
          ? ` Halaman ${downscaledPages.join(', ')} diturunkan resolusinya agar tidak melebihi batas memori.`
          : '';
        return {
          kind: 'files',
          files: [
            { name: `${base}_gambar.zip`, bytes: zip, mime: 'application/zip' },
            ...images.map((img) => ({ name: img.name, bytes: img.bytes, mime: img.mime, previewUrl: img.previewUrl })),
          ],
          message: `${images.length} halaman dikonversi pada ${dpi} DPI.${note}`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      <Segmented
        label="Format"
        value={format}
        onChange={setFormat}
        options={[
          { value: 'jpg', label: 'JPG' },
          { value: 'png', label: 'PNG' },
        ]}
      />
      <Segmented
        label="Resolusi"
        value={String(dpi)}
        onChange={(v) => setDpi(Number(v))}
        options={DPI_OPTIONS.map((d) => ({ value: String(d), label: `${d} DPI` }))}
      />
      <p className="text-xs text-gray-400 -mt-2">
        150 DPI cukup untuk layar dan dokumen biasa. 300 DPI untuk cetak, tetapi file lebih besar dan lebih lama.
        PNG tanpa kehilangan kualitas, JPG lebih kecil.
      </p>
    </ToolWorkspace>
  );
}
