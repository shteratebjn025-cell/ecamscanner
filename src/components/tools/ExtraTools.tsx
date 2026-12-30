'use client';
import { useState } from 'react';
import ToolWorkspace from './ToolWorkspace';
import { Note, replaceWarning } from './ConvertTools';
import { PdfStatus, Segmented } from './fields';
import { PDF_ACCEPT, baseName, useFileList, useSinglePdfTool, useToolRunner } from './hooks';
import type { ToolProps } from './types';
import { callPdfWorker, workerOptions } from '@/lib/pdf/worker/client';
import { htmlToPdf } from '@/lib/convert/html-to-pdf';

export function PdfToMarkdownTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [markers, setMarkers] = useState<'yes' | 'no'>('yes');
  return (
    <ToolWorkspace
      title="PDF ke Markdown"
      description="Ambil teks PDF menjadi file .md"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={src.bytes !== null}
      runLabel="Konversi ke Markdown"
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new Error('PDF belum siap');
        const { bytes, pages, chars } = await callPdfWorker(
          'pdfToMarkdown', { pdf: src.bytes, pageMarkers: markers === 'yes' }, workerOptions(report, signal),
        );
        return {
          kind: 'files',
          files: [{ name: `${baseName(file)}.md`, bytes, mime: 'text/markdown' }],
          message: `Teks dari ${pages} halaman menjadi ${chars.toLocaleString('id-ID')} karakter Markdown.`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      <Segmented
        label="Penanda halaman"
        value={markers}
        onChange={setMarkers}
        options={[
          { value: 'yes', label: 'Beri penanda' },
          { value: 'no', label: 'Tanpa penanda' },
        ]}
      />
      <Note>Judul dikenali dari ukuran font, tabel dari baris berkolom. Gambar tidak ikut. PDF hasil scan perlu dijalankan lewat OCR PDF dulu. Diproses di perangkat Anda, tanpa unggah.</Note>
    </ToolWorkspace>
  );
}

export function RepairPdfTool({ onBack }: ToolProps) {
  const runner = useToolRunner();
  const list = useFileList(false, runner.reset);
  const file = list.files[0] as File | undefined;
  return (
    <ToolWorkspace
      title="Perbaiki PDF"
      description="Pulihkan halaman dari PDF yang rusak"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={file !== undefined}
      runLabel="Perbaiki PDF"
      onRun={() => runner.run(async (report, signal) => {
        if (!file) throw new Error('Berkas belum dipilih');
        // File dikirim apa adanya: PDF rusak tidak bisa divalidasi lebih dulu di main thread.
        const r = await callPdfWorker('repair', { pdf: file }, workerOptions(report, signal));
        const parts = [`${r.pagesRecovered} dari ${r.pagesTotal} halaman berhasil dipulihkan.`];
        if (r.method === 'rebuild') {
          parts.push('Halaman dirender ulang sebagai gambar, jadi teks tidak bisa dipilih. Jalankan OCR PDF bila perlu.');
        } else if (r.pagesLost.length === 0) {
          parts.push('Teks dan gambar tetap utuh.');
        }
        if (r.pagesLost.length > 0) parts.push(`Halaman yang tidak bisa dipulihkan: ${r.pagesLost.join(', ')}.`);
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_perbaikan`, bytes: r.bytes }],
          message: parts.join(' '),
          noSizeComparison: true,
        };
      })}
    >
      <Note>Perbaikan dasar: halaman yang masih terbaca disalin ke PDF baru. Kerusakan parah (struktur atau data korup) mungkin tidak bisa dipulihkan. Diproses di perangkat Anda, tanpa unggah.</Note>
    </ToolWorkspace>
  );
}

export function CompareTool({ onBack }: ToolProps) {
  const runner = useToolRunner();
  const list = useFileList(true, runner.reset);
  const [a, b] = list.files;
  const ready = list.files.length === 2;
  return (
    <ToolWorkspace
      title="Bandingkan PDF"
      description="Cari perbedaan teks dan tampilan dua PDF"
      onBack={onBack}
      accept={PDF_ACCEPT}
      multiple
      dropzoneTitle="Pilih atau tarik 2 PDF ke sini"
      dropzoneHint="Berkas pertama = asli, kedua = revisi"
      fileList={list}
      runner={runner}
      canRun={ready}
      runLabel={ready ? 'Bandingkan PDF' : list.files.length > 2 ? 'Hapus sampai tersisa 2 PDF' : 'Tambahkan 2 PDF'}
      onRun={() => runner.run(async (report, signal) => {
        const r = await callPdfWorker(
          'compare', { a, b, nameA: a.name, nameB: b.name }, workerOptions(report, signal),
        );
        return {
          kind: 'pdf',
          files: [{ name: 'laporan_perbandingan', bytes: r.bytes }],
          noSizeComparison: true,
          message: r.identical
            ? 'Kedua PDF identik: tidak ada perbedaan teks maupun tampilan.'
            : `${r.changedPages.length} halaman berbeda (hal. ${r.changedPages.slice(0, 12).join(', ')}${r.changedPages.length > 12 ? ', …' : ''}). ` +
              `Teks: ${r.wordsAdded} kata ditambah, ${r.wordsRemoved} kata dihapus.`,
        };
      })}
    >
      <Note>Laporan PDF memuat daftar perubahan teks per halaman dan gambar perbedaan tampilan (merah). Maksimal 150 halaman. Diproses di perangkat Anda, tanpa unggah.</Note>
    </ToolWorkspace>
  );
}

export function HtmlToPdfTool({ onBack }: ToolProps) {
  const runner = useToolRunner();
  const list = useFileList(false, runner.reset);
  const file = list.files[0] as File | undefined;
  return (
    <ToolWorkspace
      title="HTML ke PDF"
      description="Ubah berkas .html menjadi PDF"
      onBack={onBack}
      accept={['text/html', '.html', '.htm']}
      dropzoneHint="Format .html atau .htm"
      fileList={list}
      runner={runner}
      canRun={file !== undefined}
      runLabel="Konversi ke PDF"
      onRun={() => runner.run(async (report, signal) => {
        if (!file) throw new Error('Berkas belum dipilih');
        const r = await htmlToPdf(file, (f, l) => report(f, l), signal);
        const skipped = r.skippedImages > 0
          ? ` ${r.skippedImages} gambar dilewati (alamat web atau format tidak didukung).`
          : '';
        return {
          kind: 'pdf',
          files: [{ name: baseName(file, 'halaman'), bytes: r.bytes }],
          message: `PDF ${r.pages} halaman berhasil dibuat.${skipped}${replaceWarning(r.replacedChars)}`,
          noSizeComparison: true,
        };
      })}
    >
      <Note>Hasil dasar: teks, judul, daftar, tabel, dan gambar yang tertanam (data-URI). CSS dan skrip tidak dijalankan, dan gambar dari alamat web tidak diunduh. Diproses di perangkat Anda, tanpa unggah.</Note>
    </ToolWorkspace>
  );
}
