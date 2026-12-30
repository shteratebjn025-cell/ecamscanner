'use client';

import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { AlertTriangle, Eraser, Trash2, Undo2, X } from 'lucide-react';
import ToolWorkspace from './ToolWorkspace';
import PageStage from './PageStage';
import { PDF_ACCEPT, baseName, usePdfPagePreview, useSinglePdfTool } from './hooks';
import { PdfStatus } from './fields';
import Button from '@/components/ui/Button';
import { cn } from '@/lib/utils/cn';
import type { ToolProps } from './types';
import { PdfToolError } from '@/lib/pdf/errors';
import type { RedactBox } from '@/lib/pdf/redact';
import { callPdfWorker, workerOptions } from '@/lib/pdf/worker/client';

interface Box extends RedactBox {
  id: string;
}

interface Draft { x: number; y: number; width: number; height: number }

const COLOR_PRESETS = [
  { hex: '#000000', label: 'Hitam' },
  { hex: '#ffffff', label: 'Putih' },
  { hex: '#1f2937', label: 'Abu tua' },
  { hex: '#1d3fbf', label: 'Biru' },
];

/** Ignore accidental taps: a box must be at least this big (fraction of the page). */
const MIN_BOX_W = 0.01;
const MIN_BOX_H = 0.006;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export default function RedactPdfTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [pageIndex, setPageIndex] = useState(0);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [color, setColor] = useState('#000000');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const drawRef = useRef<{ pointerId: number; startX: number; startY: number; latest: Draft } | null>(null);

  const [forFile, setForFile] = useState<File | undefined>(file);
  if (forFile !== file) {
    setForFile(file);
    setPageIndex(0);
    setBoxes([]);
    setSelectedId(null);
    setDraft(null);
  }

  const preview = usePdfPagePreview(src.bytes, pageIndex);
  const onPage = useMemo(() => boxes.filter((b) => b.pageIndex === pageIndex), [boxes, pageIndex]);
  const pagesWithBoxes = useMemo(() => new Set(boxes.map((b) => b.pageIndex)).size, [boxes]);

  function removeBox(id: string) {
    setBoxes((all) => all.filter((b) => b.id !== id));
    setSelectedId((cur) => (cur === id ? null : cur));
    runner.reset();
  }

  function pointInStage(e: { clientX: number; clientY: number }) {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return { x: clamp01((e.clientX - rect.left) / rect.width), y: clamp01((e.clientY - rect.top) / rect.height) };
  }

  function onStagePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (drawRef.current) return; // already drawing with another pointer
    const p = pointInStage(e);
    if (!p) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const first: Draft = { x: p.x, y: p.y, width: 0, height: 0 };
    drawRef.current = { pointerId: e.pointerId, startX: p.x, startY: p.y, latest: first };
    setSelectedId(null);
    setDraft(first);
  }

  function onStagePointerMove(e: PointerEvent<HTMLDivElement>) {
    const d = drawRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const p = pointInStage(e);
    if (!p) return;
    const next: Draft = {
      x: Math.min(d.startX, p.x),
      y: Math.min(d.startY, p.y),
      width: Math.abs(p.x - d.startX),
      height: Math.abs(p.y - d.startY),
    };
    d.latest = next;
    setDraft(next);
  }

  function finishDraw(e: PointerEvent<HTMLDivElement>, commit: boolean) {
    const d = drawRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drawRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const final = d.latest;
    setDraft(null);
    if (commit && final && final.width >= MIN_BOX_W && final.height >= MIN_BOX_H) {
      const box: Box = { id: crypto.randomUUID(), pageIndex, ...final };
      setBoxes((all) => [...all, box]);
      setSelectedId(box.id);
      runner.reset();
    }
  }

  return (
    <ToolWorkspace
      title="Sensor Data (Redact)"
      description="Tutup data sensitif secara permanen"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={src.bytes !== null && boxes.length > 0}
      runLabel={`Sensor ${boxes.length} Kotak di ${pagesWithBoxes} Halaman`}
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new PdfToolError('PDF belum siap dibaca.');
        const { bytes, redactedPages } = await callPdfWorker('redact', {
          pdf: src.bytes,
          boxes: boxes.map(({ pageIndex: p, x, y, width, height }) => ({ pageIndex: p, x, y, width, height })),
          options: { colorHex: color, scale: 2 },
        }, workerOptions(report, signal));
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_sensor`, bytes }],
          message:
            `${boxes.length} kotak disensor di ${redactedPages.length} halaman ` +
            `(hal. ${redactedPages.map((i) => i + 1).join(', ')}). ` +
            'Terverifikasi: halaman tersebut tidak lagi memiliki teks yang bisa dipilih.',
        };
      })}
    >
      <div role="note" className="flex items-start gap-2 rounded-xl p-3 text-xs bg-amber-50 text-amber-800 border border-amber-200">
        <AlertTriangle size={16} className="flex-shrink-0 mt-0.5" />
        <span>
          Halaman yang disensor akan diratakan (flatten) menjadi gambar agar data di bawahnya tidak bisa dipulihkan.
          Teks di halaman tersebut tidak bisa dipilih lagi.
        </span>
      </div>

      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />

      {src.pageCount > 0 && (
        <>
          <PageStage
            preview={preview}
            pageIndex={pageIndex}
            pageCount={src.pageCount}
            onPageChange={(i) => { setPageIndex(i); setSelectedId(null); }}
            stageRef={stageRef}
            caption={onPage.length > 0 ? `${onPage.length} kotak di halaman ini` : undefined}
            stageProps={{
              onPointerDown: onStagePointerDown,
              onPointerMove: onStagePointerMove,
              onPointerUp: (e) => finishDraw(e, true),
              onPointerCancel: (e) => finishDraw(e, false),
              className: 'touch-none cursor-crosshair',
            }}
          >
            {onPage.map((b) => {
              const selected = b.id === selectedId;
              return (
                <div
                  key={b.id}
                  onPointerDown={(e) => { e.stopPropagation(); setSelectedId(b.id); }}
                  className={cn('absolute cursor-pointer', selected ? 'ring-2 ring-blue-500' : 'ring-1 ring-black/20')}
                  style={{
                    left: `${b.x * 100}%`,
                    top: `${b.y * 100}%`,
                    width: `${b.width * 100}%`,
                    height: `${b.height * 100}%`,
                    // Slightly see-through while editing so you can check what is covered; export is fully solid.
                    backgroundColor: `${color}c7`,
                  }}
                >
                  {selected && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => removeBox(b.id)}
                      aria-label="Hapus kotak sensor ini"
                      className="absolute -top-4 -right-4 h-8 w-8 rounded-full bg-red-600 text-white flex items-center justify-center shadow"
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
              );
            })}
            {draft && (
              <div
                className="absolute border-2 border-dashed border-blue-500 bg-blue-500/20 pointer-events-none"
                style={{
                  left: `${draft.x * 100}%`,
                  top: `${draft.y * 100}%`,
                  width: `${draft.width * 100}%`,
                  height: `${draft.height * 100}%`,
                }}
              />
            )}
          </PageStage>

          <p className="text-xs text-gray-500">
            Geser jari atau mouse di atas halaman untuk menggambar kotak sensor. Ketuk kotak untuk memilih atau menghapusnya.
          </p>

          <div>
            <p className="text-sm font-medium text-gray-700 mb-1.5">Warna kotak</p>
            <div className="flex items-center gap-2 flex-wrap" role="radiogroup" aria-label="Warna kotak sensor">
              {COLOR_PRESETS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  role="radio"
                  aria-checked={color === c.hex}
                  aria-label={c.label}
                  onClick={() => setColor(c.hex)}
                  className={cn(
                    'h-9 w-9 rounded-full border-2',
                    color === c.hex ? 'border-blue-600 ring-2 ring-blue-200' : 'border-gray-300',
                  )}
                  style={{ backgroundColor: c.hex }}
                />
              ))}
              <label className="flex items-center gap-2 text-xs text-gray-500 ml-1">
                Lainnya
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  aria-label="Pilih warna sendiri"
                  className="h-9 w-12 rounded-lg border border-gray-300 bg-white p-0.5 cursor-pointer"
                />
              </label>
            </div>
          </div>

          <div className="flex gap-2 flex-wrap">
            <Button
              variant="outline" size="sm"
              disabled={boxes.length === 0}
              onClick={() => { setBoxes((all) => all.slice(0, -1)); setSelectedId(null); runner.reset(); }}
            >
              <Undo2 size={14} /> Urungkan kotak terakhir
            </Button>
            <Button
              variant="outline" size="sm"
              disabled={onPage.length === 0}
              onClick={() => { setBoxes((all) => all.filter((b) => b.pageIndex !== pageIndex)); setSelectedId(null); runner.reset(); }}
            >
              <Eraser size={14} /> Kosongkan halaman ini
            </Button>
          </div>

          {onPage.length > 0 && (
            <ul className="space-y-1.5">
              {onPage.map((b, i) => (
                <li
                  key={b.id}
                  className={cn(
                    'flex items-center gap-3 rounded-xl border px-3 py-2 text-sm',
                    b.id === selectedId ? 'border-blue-400 bg-blue-50' : 'border-gray-100 bg-white',
                  )}
                >
                  <span className="h-4 w-4 rounded border border-gray-300 flex-shrink-0" style={{ backgroundColor: color }} />
                  <button type="button" className="flex-1 text-left text-gray-700" onClick={() => setSelectedId(b.id)}>
                    Kotak {i + 1} · {Math.round(b.width * 100)}% × {Math.round(b.height * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => removeBox(b.id)}
                    className="text-gray-400 hover:text-red-500 p-1"
                    aria-label={`Hapus kotak ${i + 1}`}
                  >
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </ToolWorkspace>
  );
}
