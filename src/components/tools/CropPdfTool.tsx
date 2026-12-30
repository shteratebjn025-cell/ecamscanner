'use client';

import { useRef, useState } from 'react';
import ToolWorkspace from './ToolWorkspace';
import PageStage from './PageStage';
import { PDF_ACCEPT, baseName, usePdfPagePreview, useSinglePdfTool } from './hooks';
import { PdfStatus, Segmented, SliderField } from './fields';
import type { ToolProps } from './types';
import { validateCropMargins, type CropMargins } from '@/lib/pdf/crop';
import { callPdfWorker, workerOptions } from '@/lib/pdf/worker/client';
import { PdfToolError, toFriendlyMessage } from '@/lib/pdf/errors';

const MAX_MARGIN = 45;

export default function CropPdfTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [margins, setMargins] = useState<CropMargins>({ top: 5, bottom: 5, left: 5, right: 5 });
  const [scope, setScope] = useState<'current' | 'all'>('all');
  const [pageIndex, setPageIndex] = useState(0);

  // New file: back to the first page.
  const [forFile, setForFile] = useState<File | undefined>(file);
  if (forFile !== file) {
    setForFile(file);
    setPageIndex(0);
  }

  const stageRef = useRef<HTMLDivElement>(null);
  const preview = usePdfPagePreview(src.bytes, pageIndex);

  let marginError: string | null = null;
  try {
    validateCropMargins(margins);
  } catch (err) {
    marginError = toFriendlyMessage(err);
  }

  function setMargin(key: keyof CropMargins, value: number) {
    setMargins((m) => ({ ...m, [key]: value }));
    runner.reset();
  }

  return (
    <ToolWorkspace
      title="Potong PDF"
      description="Pangkas tepi halaman dengan pratinjau"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={src.bytes !== null && marginError === null}
      runLabel={scope === 'all' ? 'Potong Semua Halaman' : `Potong Halaman ${pageIndex + 1}`}
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new PdfToolError('PDF belum siap dibaca.');
        const bytes = await callPdfWorker(
          'crop',
          { pdf: src.bytes, options: { margins, scope, currentPageIndex: pageIndex } },
          workerOptions(report, signal),
        );
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_potong`, bytes }],
          message: scope === 'all'
            ? `Semua ${src.pageCount} halaman berhasil dipotong.`
            : `Halaman ${pageIndex + 1} berhasil dipotong.`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />

      {src.pageCount > 0 && (
        <>
          <PageStage
            preview={preview}
            pageIndex={pageIndex}
            pageCount={src.pageCount}
            onPageChange={setPageIndex}
            stageRef={stageRef}
          >
            {/* Dimmed areas that will be removed */}
            <div className="absolute inset-x-0 top-0 bg-black/45 pointer-events-none" style={{ height: `${margins.top}%` }} />
            <div className="absolute inset-x-0 bottom-0 bg-black/45 pointer-events-none" style={{ height: `${margins.bottom}%` }} />
            <div
              className="absolute bg-black/45 pointer-events-none"
              style={{ top: `${margins.top}%`, bottom: `${margins.bottom}%`, left: 0, width: `${margins.left}%` }}
            />
            <div
              className="absolute bg-black/45 pointer-events-none"
              style={{ top: `${margins.top}%`, bottom: `${margins.bottom}%`, right: 0, width: `${margins.right}%` }}
            />
            <div
              className="absolute border-2 border-dashed border-blue-500 pointer-events-none"
              style={{
                top: `${margins.top}%`, bottom: `${margins.bottom}%`,
                left: `${margins.left}%`, right: `${margins.right}%`,
              }}
            />
          </PageStage>

          <div className="grid grid-cols-2 gap-x-4 gap-y-3">
            <SliderField label="Atas" value={margins.top} onChange={(v) => setMargin('top', v)} min={0} max={MAX_MARGIN} step={0.5} unit="%" />
            <SliderField label="Bawah" value={margins.bottom} onChange={(v) => setMargin('bottom', v)} min={0} max={MAX_MARGIN} step={0.5} unit="%" />
            <SliderField label="Kiri" value={margins.left} onChange={(v) => setMargin('left', v)} min={0} max={MAX_MARGIN} step={0.5} unit="%" />
            <SliderField label="Kanan" value={margins.right} onChange={(v) => setMargin('right', v)} min={0} max={MAX_MARGIN} step={0.5} unit="%" />
          </div>
          {marginError && <p role="alert" className="text-xs text-red-600">{marginError}</p>}

          <Segmented
            label="Terapkan ke"
            value={scope}
            onChange={(s) => { setScope(s); runner.reset(); }}
            options={[
              { value: 'current', label: 'Halaman ini saja' },
              { value: 'all', label: 'Semua halaman' },
            ]}
          />
          <p className="text-xs text-gray-400">
            Margin dihitung dalam persen dari ukuran tiap halaman. Pemotongan hanya menyembunyikan area di luar
            bingkai; kontennya masih ada di dalam berkas.
          </p>
        </>
      )}
    </ToolWorkspace>
  );
}
