'use client';

import { useState } from 'react';
import ToolWorkspace from './ToolWorkspace';
import { callPdfWorker, workerOptions } from '@/lib/pdf/worker/client';
import { PDF_ACCEPT, baseName, useSinglePdfTool } from './hooks';
import {
  DEFAULT_PAGE_SCOPE, NumberField, PageScopeField, PdfStatus, PositionPicker, Segmented, SliderField,
  pageScopeIsValid, resolvePageScope, type PageScope,
} from './fields';
import type { ToolProps } from './types';
import {
  PAGE_NUMBER_FORMAT_LABELS, formatPageLabel,
  type PageNumberFormat, type PageNumberHorizontal, type PageNumberVertical,
} from '@/lib/pdf/page-numbers';
import { PdfToolError } from '@/lib/pdf/errors';

const FORMATS: PageNumberFormat[] = ['plain', 'of-total', 'full'];

export default function PageNumbersTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [position, setPosition] = useState<{ vertical: PageNumberVertical; horizontal: PageNumberHorizontal }>({
    vertical: 'bottom',
    horizontal: 'center',
  });
  const [format, setFormat] = useState<PageNumberFormat>('plain');
  const [fontSize, setFontSize] = useState(12);
  const [margin, setMargin] = useState(28);
  const [startNumber, setStartNumber] = useState(1);
  const [scope, setScope] = useState<PageScope>(DEFAULT_PAGE_SCOPE);

  const startValid = Number.isInteger(startNumber) && startNumber >= 0;
  const canRun = src.bytes !== null && startValid && pageScopeIsValid(scope, src.pageCount)
    && (scope.mode === 'all' || scope.text.trim() !== '');
  const sampleLast = Math.max(src.pageCount, 1) + (startValid ? startNumber : 1) - 1;

  return (
    <ToolWorkspace
      title="Nomor Halaman"
      description="Tambahkan nomor di setiap halaman"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={canRun}
      runLabel="Tambahkan Nomor Halaman"
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new PdfToolError('PDF belum siap dibaca.');
        const pageIndices = resolvePageScope(scope, src.pageCount);
        const bytes = await callPdfWorker(
          'pageNumbers',
          { pdf: src.bytes, options: { ...position, format, fontSize, margin, startNumber, pageIndices } },
          workerOptions(report, signal),
        );
        const count = pageIndices ? pageIndices.length : src.pageCount;
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_nomor`, bytes }],
          message: `Nomor ditambahkan ke ${count} halaman.`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />

      <PositionPicker
        label="Posisi"
        verticals={[
          { value: 'top', label: 'Atas' },
          { value: 'bottom', label: 'Bawah' },
        ]}
        value={position}
        onChange={setPosition}
      />

      <div>
        <Segmented
          label="Format"
          value={format}
          onChange={setFormat}
          options={FORMATS.map((f) => ({ value: f, label: PAGE_NUMBER_FORMAT_LABELS[f] }))}
        />
        <p className="text-xs text-gray-400 mt-1">
          Contoh: <span className="font-medium text-gray-600">{formatPageLabel(format, startValid ? startNumber : 1, sampleLast)}</span>
        </p>
      </div>

      <SliderField label="Ukuran font" value={fontSize} onChange={setFontSize} min={6} max={36} unit=" pt" />
      <SliderField label="Jarak dari tepi" value={margin} onChange={setMargin} min={8} max={100} unit=" pt" />

      <NumberField
        label="Nomor mulai"
        hint="Nomor yang dicetak pada halaman pertama yang dipilih."
        value={startNumber}
        onChange={setStartNumber}
        min={0}
      />

      <PageScopeField value={scope} onChange={setScope} totalPages={src.pageCount} label="Beri nomor pada" />
    </ToolWorkspace>
  );
}
