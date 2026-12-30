'use client';

import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, X } from 'lucide-react';
import ToolWorkspace from './ToolWorkspace';
import { baseName, formatBytes, useFileList, useToolRunner } from './hooks';
import { Segmented } from './fields';
import type { ToolProps } from './types';
import {
  IMAGE_ACCEPT,
  type ImageMargin, type ImagePageSize,
} from '@/lib/pdf/image-to-pdf';
import { callPdfWorker, workerOptions } from '@/lib/pdf/worker/client';
import type { Orientation } from '@/types';

const MAX_IMAGES = 100;

function useObjectUrls(files: File[]): string[] {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const created = files.map((f) => URL.createObjectURL(f));
    // Object URLs are an external resource that must be created and revoked together.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrls(created);
    return () => created.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);
  return urls;
}

export default function ImageToPdfTool({ onBack }: ToolProps) {
  const runner = useToolRunner();
  const list = useFileList(true, runner.reset);
  const [pageSize, setPageSize] = useState<ImagePageSize>('a4');
  const [orientation, setOrientation] = useState<Orientation>('portrait');
  const [margin, setMargin] = useState<ImageMargin>('small');
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  const { files } = list;
  const urls = useObjectUrls(files);
  const tooMany = files.length > MAX_IMAGES;

  return (
    <ToolWorkspace
      title="JPG/PNG/WEBP ke PDF"
      description="Gabungkan gambar menjadi satu PDF"
      onBack={onBack}
      accept={IMAGE_ACCEPT}
      multiple
      maxFileSizeMb={30}
      dropzoneTitle="Pilih atau tarik gambar ke sini"
      dropzoneHint="JPG, PNG, atau WEBP. Bisa banyak sekaligus"
      fileList={list}
      hideFileList
      runner={runner}
      canRun={files.length > 0 && !tooMany}
      runLabel={`Buat PDF (${files.length} gambar)`}
      onRun={() => runner.run(async (report, signal) => {
        const bytes = await callPdfWorker(
          'imageToPdf',
          { files, options: { pageSize, orientation, margin } },
          workerOptions(report, signal),
        );
        return {
          kind: 'pdf',
          files: [{
            name: files.length === 1 ? baseName(files[0], 'gambar') : 'gambar_gabungan',
            bytes,
          }],
          message: `PDF dengan ${files.length} halaman berhasil dibuat.`,
        };
      })}
    >
      {tooMany && (
        <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
          Maksimal {MAX_IMAGES} gambar sekaligus. Hapus {files.length - MAX_IMAGES} gambar.
        </p>
      )}

      <div>
        <p className="text-sm font-medium text-gray-700 mb-1.5">
          Urutan halaman <span className="text-gray-400 font-normal">(tarik atau pakai tombol panah)</span>
        </p>
        <ul className="space-y-2">
          {files.map((f, i) => (
            <li
              key={`${f.name}-${f.size}-${f.lastModified}-${i}`}
              draggable={runner.status !== 'running'}
              onDragStart={() => setDragFrom(i)}
              onDragOver={(e) => { e.preventDefault(); setDragOver(i); }}
              onDragEnd={() => { setDragFrom(null); setDragOver(null); }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragFrom !== null) list.move(dragFrom, i);
                setDragFrom(null);
                setDragOver(null);
              }}
              className={`flex items-center gap-2 bg-white border rounded-xl px-2 py-2 shadow-sm ${
                dragOver === i && dragFrom !== null && dragFrom !== i ? 'border-blue-500' : 'border-gray-100'
              } ${dragFrom === i ? 'opacity-50' : ''}`}
            >
              <GripVertical size={16} className="text-gray-300 flex-shrink-0 cursor-grab" aria-hidden />
              <span className="text-xs text-gray-400 w-5 text-center tabular-nums">{i + 1}</span>
              {urls[i] && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={urls[i]} alt="" className="h-12 w-12 object-cover rounded-lg bg-gray-100 flex-shrink-0" />
              )}
              <div className="flex-1 min-w-0">
                <p className="text-sm text-gray-700 truncate">{f.name}</p>
                <p className="text-xs text-gray-400">{formatBytes(f.size)}</p>
              </div>
              <button
                type="button"
                onClick={() => list.move(i, i - 1)}
                disabled={i === 0}
                className="p-1.5 text-gray-500 disabled:opacity-25"
                aria-label={`Naikkan ${f.name}`}
              >
                <ArrowUp size={16} />
              </button>
              <button
                type="button"
                onClick={() => list.move(i, i + 1)}
                disabled={i === files.length - 1}
                className="p-1.5 text-gray-500 disabled:opacity-25"
                aria-label={`Turunkan ${f.name}`}
              >
                <ArrowDown size={16} />
              </button>
              <button
                type="button"
                onClick={() => list.removeAt(i)}
                className="p-1.5 text-gray-400 hover:text-red-500"
                aria-label={`Hapus ${f.name}`}
              >
                <X size={16} />
              </button>
            </li>
          ))}
        </ul>
      </div>

      <Segmented
        label="Ukuran halaman"
        value={pageSize}
        onChange={setPageSize}
        options={[
          { value: 'a4', label: 'A4' },
          { value: 'letter', label: 'Letter' },
          { value: 'fit', label: 'Sesuai Gambar' },
        ]}
      />
      <Segmented
        label="Orientasi"
        value={orientation}
        onChange={setOrientation}
        disabled={pageSize === 'fit'}
        options={[
          { value: 'portrait', label: 'Portrait' },
          { value: 'landscape', label: 'Landscape' },
        ]}
      />
      {pageSize === 'fit' && (
        <p className="text-xs text-gray-400 -mt-2">Orientasi mengikuti masing-masing gambar.</p>
      )}
      <Segmented
        label="Margin"
        value={margin}
        onChange={setMargin}
        options={[
          { value: 'none', label: 'Tanpa' },
          { value: 'small', label: 'Kecil' },
          { value: 'large', label: 'Besar' },
        ]}
      />
    </ToolWorkspace>
  );
}
