'use client';

import { useState } from 'react';
import { Info } from 'lucide-react';
import ToolWorkspace from './ToolWorkspace';
import { PDF_ACCEPT, baseName, useSinglePdfTool } from './hooks';
import { PdfStatus, Segmented } from './fields';
import type { ToolProps } from './types';
import { OCR_LANGUAGES } from '@/lib/ocr/adapter';
import { PdfToolError } from '@/lib/pdf/errors';
import { ocrPdf } from '@/lib/pdf/ocr-pdf';
import { formatPageRanges } from '@/lib/pdf/page-ranges';

const QUALITY_OPTIONS = [
  { value: 150, label: 'Cepat' },
  { value: 200, label: 'Standar' },
  { value: 300, label: 'Teliti' },
] as const;

type Dpi = (typeof QUALITY_OPTIONS)[number]['value'];

const pageList = (indices: number[]) => formatPageRanges(indices);

export default function OcrPdfTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [lang, setLang] = useState<string>('ind+eng');
  const [dpi, setDpi] = useState<Dpi>(200);
  const [skipPagesWithText, setSkipPagesWithText] = useState(true);

  return (
    <ToolWorkspace
      title="OCR PDF"
      description="Ubah PDF hasil scan menjadi PDF yang bisa dicari"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={src.bytes !== null}
      runLabel="Jalankan OCR"
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new PdfToolError('PDF belum siap dibaca.');
        const result = await ocrPdf(
          src.bytes,
          { lang, dpi, skipPagesWithText },
          (p) => report(p.fraction, p.label),
          signal,
        );

        const parts = [
          `${result.pagesOcred.length} halaman diproses OCR (hal. ${pageList(result.pagesOcred)}), ` +
            `${result.wordCount} kata dikenali.`,
        ];
        if (result.pagesSkipped.length > 0) {
          parts.push(`${result.pagesSkipped.length} halaman dilewati karena sudah memiliki teks (hal. ${pageList(result.pagesSkipped)}).`);
        }
        if (result.pagesBlank.length > 0) {
          parts.push(`Tidak ada teks terdeteksi di hal. ${pageList(result.pagesBlank)}.`);
        }
        if (result.pagesFailed.length > 0) {
          parts.push(`OCR gagal di hal. ${pageList(result.pagesFailed.map((f) => f.pageIndex))}; halaman itu tidak diubah.`);
        }
        parts.push('Coba Ctrl+F di PDF hasil untuk mencari kata.');

        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_ocr`, bytes: result.bytes }],
          message: parts.join(' '),
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />

      <Segmented
        label="Bahasa dokumen"
        value={lang}
        onChange={setLang}
        options={OCR_LANGUAGES.map((l) => ({ value: l.value as string, label: l.label }))}
      />

      <div>
        <Segmented
          label="Kualitas pengenalan"
          value={dpi}
          onChange={setDpi}
          options={QUALITY_OPTIONS.map((q) => ({ value: q.value as Dpi, label: `${q.label} · ${q.value} dpi` }))}
        />
        <p className="text-xs text-gray-400 mt-1">
          Makin tinggi makin akurat, tetapi lebih lambat dan memakai lebih banyak memori.
        </p>
      </div>

      <label className="flex items-start gap-2 text-sm text-gray-700">
        <input
          type="checkbox"
          checked={skipPagesWithText}
          onChange={(e) => setSkipPagesWithText(e.target.checked)}
          className="h-4 w-4 mt-0.5 accent-blue-600"
        />
        <span>
          Lewati halaman yang sudah punya teks
          <span className="block text-xs text-gray-400">Halaman itu dibiarkan apa adanya.</span>
        </span>
      </label>

      <div role="note" className="flex items-start gap-2 rounded-xl p-3 text-xs bg-blue-50 text-blue-800 border border-blue-200">
        <Info size={16} className="flex-shrink-0 mt-0.5" />
        <span>
          Halaman PDF tidak diubah: teks hasil OCR ditambahkan sebagai lapisan tak terlihat di atasnya. Berkas Anda
          tidak diunggah. Saat pertama kali dipakai, mesin OCR dan data bahasa diunduh dari internet.
        </span>
      </div>
    </ToolWorkspace>
  );
}
