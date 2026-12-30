'use client';

import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { PenLine, Trash2, X } from 'lucide-react';
import ToolWorkspace from './ToolWorkspace';
import PageStage from './PageStage';
import SignatureDialog, { type SignatureAsset } from './SignatureDialog';
import { PDF_ACCEPT, baseName, usePdfPagePreview, useSinglePdfTool } from './hooks';
import { PdfStatus } from './fields';
import Button from '@/components/ui/Button';
import type { ToolProps } from './types';
import { PdfToolError } from '@/lib/pdf/errors';
import { placementHeightFraction, type SignaturePlacement } from '@/lib/pdf/sign';
import { callPdfWorker, workerOptions } from '@/lib/pdf/worker/client';
import { dataUrlToBytes } from '@/lib/pdf/signature-image';

interface Placement {
  id: string;
  pageIndex: number;
  asset: SignatureAsset;
  /** Top-left corner and width, as fractions of the displayed page. */
  x: number;
  y: number;
  w: number;
}

type DragMode = 'move' | 'resize';
interface DragState {
  id: string;
  mode: DragMode;
  startX: number;
  startY: number;
  rectW: number;
  rectH: number;
  orig: { x: number; y: number; w: number };
}

const DEFAULT_WIDTH = 0.32;
const MIN_WIDTH = 0.06;
const KEY_STEP = 0.01;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export default function SignPdfTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [pageIndex, setPageIndex] = useState(0);
  const [placements, setPlacements] = useState<Placement[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);

  // A different file invalidates positions and page.
  const [forFile, setForFile] = useState<File | undefined>(file);
  if (forFile !== file) {
    setForFile(file);
    setPageIndex(0);
    setPlacements([]);
    setSelectedId(null);
  }

  const preview = usePdfPagePreview(src.bytes, pageIndex);
  const pageAspect = preview.aspect;
  const onPage = placements.filter((p) => p.pageIndex === pageIndex);

  const heightOf = (p: { w: number; asset: SignatureAsset }) =>
    placementHeightFraction(p.w, pageAspect, p.asset.width / p.asset.height);

  function update(id: string, patch: Partial<Placement>) {
    setPlacements((all) => all.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    runner.reset();
  }

  function addSignature(asset: SignatureAsset) {
    const w = DEFAULT_WIDTH;
    const h = placementHeightFraction(w, pageAspect, asset.width / asset.height);
    const placement: Placement = {
      id: crypto.randomUUID(),
      pageIndex,
      asset,
      w,
      x: (1 - w) / 2,
      y: clamp((1 - h) / 2, 0, Math.max(0, 1 - h)),
    };
    setPlacements((all) => [...all, placement]);
    setSelectedId(placement.id);
    runner.reset();
  }

  function remove(id: string) {
    setPlacements((all) => all.filter((p) => p.id !== id));
    setSelectedId((cur) => (cur === id ? null : cur));
    runner.reset();
  }

  // ─── Drag & resize (Pointer Events: finger, pen, mouse) ────────────────────

  function beginDrag(e: PointerEvent<HTMLElement>, p: Placement, mode: DragMode) {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedId(p.id);
    dragRef.current = {
      id: p.id, mode,
      startX: e.clientX, startY: e.clientY,
      rectW: rect.width, rectH: rect.height,
      orig: { x: p.x, y: p.y, w: p.w },
    };
  }

  function moveDrag(e: PointerEvent<HTMLElement>, p: Placement) {
    const d = dragRef.current;
    if (!d || d.id !== p.id) return;
    const dx = (e.clientX - d.startX) / d.rectW;
    const dy = (e.clientY - d.startY) / d.rectH;
    const aspect = p.asset.width / p.asset.height;
    if (d.mode === 'move') {
      const h = placementHeightFraction(p.w, pageAspect, aspect);
      update(p.id, {
        x: clamp(d.orig.x + dx, 0, Math.max(0, 1 - p.w)),
        y: clamp(d.orig.y + dy, 0, Math.max(0, 1 - h)),
      });
    } else {
      // Keep the top-left corner fixed; the signature never grows past the page edge.
      const maxW = Math.min(1 - d.orig.x, ((1 - d.orig.y) * aspect) / pageAspect);
      update(p.id, { w: clamp(d.orig.w + dx, MIN_WIDTH, Math.max(MIN_WIDTH, maxW)) });
    }
  }

  function endDrag(e: PointerEvent<HTMLElement>) {
    if (dragRef.current) {
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLElement>, p: Placement) {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove(p.id);
      return;
    }
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-KEY_STEP, 0], ArrowRight: [KEY_STEP, 0], ArrowUp: [0, -KEY_STEP], ArrowDown: [0, KEY_STEP],
    };
    const step = delta[e.key];
    if (!step) return;
    e.preventDefault();
    const h = heightOf(p);
    update(p.id, {
      x: clamp(p.x + step[0], 0, Math.max(0, 1 - p.w)),
      y: clamp(p.y + step[1], 0, Math.max(0, 1 - h)),
    });
  }

  const pagesWithSignature = new Set(placements.map((p) => p.pageIndex)).size;

  return (
    <ToolWorkspace
      title="Tanda Tangan PDF"
      description="Tempel tanda tangan di halaman PDF"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={src.bytes !== null && placements.length > 0}
      runLabel={`Terapkan ${placements.length} Tanda Tangan`}
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new PdfToolError('PDF belum siap dibaca.');
        report(undefined, 'Menyiapkan tanda tangan…');
        const payload: SignaturePlacement[] = await Promise.all(
          placements.map(async (p) => ({
            pageIndex: p.pageIndex,
            imageKey: p.asset.id,
            imageBytes: await dataUrlToBytes(p.asset.dataUrl),
            x: p.x,
            y: p.y,
            width: p.w,
          })),
        );
        const bytes = await callPdfWorker('sign', { pdf: src.bytes, placements: payload }, workerOptions(report, signal));
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_ttd`, bytes }],
          message: `${placements.length} tanda tangan ditempel di ${pagesWithSignature} halaman.`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />

      {src.pageCount > 0 && (
        <>
          <Button variant="outline" size="md" className="w-full" onClick={() => setDialogOpen(true)}>
            <PenLine size={16} /> {placements.length === 0 ? 'Buat / Pilih Tanda Tangan' : 'Tambah Tanda Tangan'}
          </Button>

          <PageStage
            preview={preview}
            pageIndex={pageIndex}
            pageCount={src.pageCount}
            onPageChange={(i) => { setPageIndex(i); setSelectedId(null); }}
            stageRef={stageRef}
            stageProps={{ onPointerDown: () => setSelectedId(null) }}
            caption={onPage.length > 0 ? `${onPage.length} tanda tangan di halaman ini` : undefined}
          >
            {onPage.map((p) => {
              const selected = p.id === selectedId;
              return (
                <div
                  key={p.id}
                  role="button"
                  tabIndex={0}
                  aria-label="Tanda tangan. Seret untuk memindahkan, tombol panah untuk menggeser, Delete untuk menghapus."
                  onPointerDown={(e) => beginDrag(e, p, 'move')}
                  onPointerMove={(e) => moveDrag(e, p)}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onKeyDown={(e) => onKeyDown(e, p)}
                  onFocus={() => setSelectedId(p.id)}
                  className={`absolute touch-none cursor-move outline-none ${
                    selected ? 'ring-2 ring-blue-500 ring-offset-0 bg-blue-500/5' : 'ring-1 ring-transparent hover:ring-blue-300'
                  }`}
                  style={{
                    left: `${p.x * 100}%`,
                    top: `${p.y * 100}%`,
                    width: `${p.w * 100}%`,
                    aspectRatio: `${p.asset.width} / ${p.asset.height}`,
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.asset.dataUrl} alt="" draggable={false} className="w-full h-full pointer-events-none select-none" />
                  {selected && (
                    <>
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => remove(p.id)}
                        aria-label="Hapus tanda tangan ini"
                        className="absolute -top-4 -right-4 h-8 w-8 rounded-full bg-red-600 text-white flex items-center justify-center shadow"
                      >
                        <X size={16} />
                      </button>
                      <span
                        role="slider"
                        aria-label="Ubah ukuran tanda tangan"
                        aria-valuemin={Math.round(MIN_WIDTH * 100)}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(p.w * 100)}
                        onPointerDown={(e) => beginDrag(e, p, 'resize')}
                        onPointerMove={(e) => moveDrag(e, p)}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                        className="absolute -bottom-4 -right-4 h-8 w-8 rounded-full bg-blue-600 border-2 border-white shadow cursor-nwse-resize touch-none"
                      />
                    </>
                  )}
                </div>
              );
            })}
          </PageStage>

          {placements.length === 0 ? (
            <p className="text-xs text-gray-500">
              Pilih halaman, lalu tekan tombol di atas untuk menempelkan tanda tangan. Setelah muncul, seret untuk
              memindahkan dan tarik titik biru di pojok kanan bawah untuk mengubah ukuran.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {placements.map((p, i) => (
                <li
                  key={p.id}
                  className={`flex items-center gap-3 rounded-xl border px-3 py-2 text-sm ${
                    p.id === selectedId ? 'border-blue-400 bg-blue-50' : 'border-gray-100 bg-white'
                  }`}
                >
                  <button
                    type="button"
                    className="flex-1 flex items-center gap-3 text-left min-w-0"
                    onClick={() => { setPageIndex(p.pageIndex); setSelectedId(p.id); }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.asset.dataUrl} alt="" className="h-8 w-14 object-contain bg-gray-50 rounded" />
                    <span className="text-gray-700 truncate">Tanda tangan {i + 1} · halaman {p.pageIndex + 1}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(p.id)}
                    className="text-gray-400 hover:text-red-500 p-1"
                    aria-label={`Hapus tanda tangan ${i + 1}`}
                  >
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <p className="text-xs text-gray-400">
            Ini tanda tangan visual (gambar yang ditempel), bukan tanda tangan digital bersertifikat.
          </p>
        </>
      )}

      <SignatureDialog open={dialogOpen} onClose={() => setDialogOpen(false)} onSelect={addSignature} />
    </ToolWorkspace>
  );
}
