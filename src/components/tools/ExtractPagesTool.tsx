'use client';

import { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import ToolWorkspace from './ToolWorkspace';
import { PDF_ACCEPT, baseName, usePdfThumbnails, useSinglePdfTool } from './hooks';
import { PdfStatus, TextField } from './fields';
import type { ToolProps } from './types';
import { callPdfWorker, workerOptions } from '@/lib/pdf/worker/client';
import { PdfToolError, toFriendlyMessage } from '@/lib/pdf/errors';
import { formatPageRanges, parsePageRanges } from '@/lib/pdf/page-ranges';
import { cn } from '@/lib/utils/cn';

export default function ExtractPagesTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const { thumbs } = usePdfThumbnails(src.bytes);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [rangeText, setRangeText] = useState('');
  const [rangeError, setRangeError] = useState<string | null>(null);

  // A new file invalidates the previous selection.
  const [forFile, setForFile] = useState<File | undefined>(file);
  if (forFile !== file) {
    setForFile(file);
    setSelected(new Set());
    setRangeText('');
    setRangeError(null);
  }

  function applySelection(next: Set<number>) {
    setSelected(next);
    setRangeText(formatPageRanges(next));
    setRangeError(null);
    runner.reset();
  }

  function toggle(index: number) {
    const next = new Set(selected);
    if (next.has(index)) next.delete(index); else next.add(index);
    applySelection(next);
  }

  function onRangeTextChange(text: string) {
    setRangeText(text);
    runner.reset();
    if (!text.trim()) {
      setSelected(new Set());
      setRangeError(null);
      return;
    }
    try {
      setSelected(new Set(parsePageRanges(text, src.pageCount)));
      setRangeError(null);
    } catch (err) {
      setRangeError(toFriendlyMessage(err));
    }
  }

  const indices = useMemo(() => [...selected].sort((a, b) => a - b), [selected]);
  const canRun = src.bytes !== null && indices.length > 0 && rangeError === null;

  return (
    <ToolWorkspace
      title="Ekstrak Halaman"
      description="Ambil halaman tertentu menjadi PDF baru"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={canRun}
      runLabel={`Ekstrak ${indices.length} halaman`}
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new PdfToolError('PDF belum siap dibaca.');
        const bytes = await callPdfWorker('extract', { pdf: src.bytes, pageIndices: indices }, workerOptions(report, signal));
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_ekstrak`, bytes }],
          message: `${indices.length} halaman berhasil diekstrak.`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />

      {src.pageCount > 0 && (
        <>
          <TextField
            label="Pilih dengan rentang"
            hint="Contoh: 1, 3, 5-7. Hasil selalu berurutan sesuai nomor halaman."
            value={rangeText}
            onChange={onRangeTextChange}
            placeholder="1, 3, 5-7"
            error={rangeError}
          />
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-gray-700">
              Pilih dengan klik <span className="text-gray-400 font-normal">({indices.length} dipilih)</span>
            </p>
            <div className="flex gap-3 text-xs font-medium text-blue-600">
              <button type="button" onClick={() => applySelection(new Set(Array.from({ length: src.pageCount }, (_, i) => i)))}>
                Pilih semua
              </button>
              <button type="button" onClick={() => applySelection(new Set())}>Kosongkan</button>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {Array.from({ length: src.pageCount }, (_, i) => {
              const isOn = selected.has(i);
              return (
                <button
                  key={i}
                  type="button"
                  role="checkbox"
                  aria-checked={isOn}
                  aria-label={`Halaman ${i + 1}`}
                  onClick={() => toggle(i)}
                  className={cn(
                    'relative rounded-xl border-2 overflow-hidden bg-white text-left transition-colors',
                    isOn ? 'border-blue-600' : 'border-gray-200 hover:border-blue-300',
                  )}
                >
                  <div className="aspect-[3/4] bg-gray-100 flex items-center justify-center">
                    {thumbs[i] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={thumbs[i]} alt="" className="w-full h-full object-contain" />
                    ) : (
                      <span className="text-xs text-gray-300">…</span>
                    )}
                  </div>
                  <span className="absolute bottom-1 left-1 bg-black/60 text-white text-[10px] rounded px-1.5 py-0.5">
                    {i + 1}
                  </span>
                  <span
                    className={cn(
                      'absolute top-1 right-1 h-5 w-5 rounded-md border flex items-center justify-center',
                      isOn ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white/90 border-gray-300',
                    )}
                  >
                    {isOn && <Check size={13} />}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </ToolWorkspace>
  );
}
