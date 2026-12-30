'use client';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Eraser, Highlighter, Trash2, Type } from 'lucide-react';
import ToolWorkspace from './ToolWorkspace';
import PageStage from './PageStage';
import { Note } from './ConvertTools';
import { PdfStatus, SliderField } from './fields';
import { PDF_ACCEPT, baseName, usePdfPagePreview, useSinglePdfTool } from './hooks';
import type { ToolProps } from './types';
import { callPdfWorker, workerOptions } from '@/lib/pdf/worker/client';
import { PdfToolError } from '@/lib/pdf/errors';
import type { EditItem } from '@/lib/pdf/edit';
import { cn } from '@/lib/utils/cn';

type Mode = 'text' | 'highlight' | 'cover';
type Item = EditItem & { id: string };

const MODES: Array<{ id: Mode; label: string; icon: typeof Type }> = [
  { id: 'text', label: 'Teks', icon: Type },
  { id: 'highlight', label: 'Sorot', icon: Highlighter },
  { id: 'cover', label: 'Tutup', icon: Eraser },
];
const SWATCHES: Record<Mode, string[]> = {
  text: ['#000000', '#dc2626', '#2563eb', '#16a34a'],
  highlight: ['#facc15', '#4ade80', '#f472b6', '#38bdf8'],
  cover: ['#ffffff', '#000000', '#e5e7eb'],
};
const DEFAULT_COLOR: Record<Mode, string> = { text: '#000000', highlight: '#facc15', cover: '#ffffff' };
const DEFAULT_TEXT_SIZE = 0.03; // fraksi lebar halaman
const MIN_RECT = 0.01;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

interface Drag { id: string; startX: number; startY: number; rectW: number; rectH: number; ox: number; oy: number }
interface Draft { x0: number; y0: number; x1: number; y1: number }

export default function EditPdfTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [pageIndex, setPageIndex] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('text');
  const [draft, setDraft] = useState<Draft | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);

  // Berkas lain membatalkan semua perubahan.
  const [forFile, setForFile] = useState<File | undefined>(file);
  if (forFile !== file) {
    setForFile(file);
    setPageIndex(0);
    setItems([]);
    setSelectedId(null);
    setDraft(null);
  }

  const preview = usePdfPagePreview(src.bytes, pageIndex);
  const onPage = items.filter((i) => i.pageIndex === pageIndex);
  const selected = items.find((i) => i.id === selectedId) ?? null;

  function update(id: string, patch: Partial<Item>) {
    setItems((all) => all.map((i) => (i.id === id ? ({ ...i, ...patch } as Item) : i)));
    runner.reset();
  }
  function add(item: EditItem) {
    const withId = { ...item, id: crypto.randomUUID() } as Item;
    setItems((all) => [...all, withId]);
    setSelectedId(withId.id);
    runner.reset();
  }
  function remove(id: string) {
    setItems((all) => all.filter((i) => i.id !== id));
    setSelectedId((cur) => (cur === id ? null : cur));
    runner.reset();
  }
  function changeMode(m: Mode) {
    setMode(m);
    if (selected && selected.kind !== m) setSelectedId(null);
  }

  const pointFrom = (e: PointerEvent<HTMLElement>) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return { x: clamp((e.clientX - rect.left) / rect.width, 0, 1), y: clamp((e.clientY - rect.top) / rect.height, 0, 1) };
  };

  // ─── Halaman: tambah teks (klik) atau gambar area (seret) ───────────────────
  function onStageDown(e: PointerEvent<HTMLDivElement>) {
    const p = pointFrom(e);
    if (!p) return;
    setSelectedId(null);
    if (mode === 'text') {
      add({ kind: 'text', pageIndex, x: Math.min(p.x, 0.85), y: Math.min(p.y, 0.95), text: 'Teks', size: DEFAULT_TEXT_SIZE, colorHex: DEFAULT_COLOR.text });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraft({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
  }
  function onStageMove(e: PointerEvent<HTMLDivElement>) {
    if (!draft) return;
    const p = pointFrom(e);
    if (p) setDraft({ ...draft, x1: p.x, y1: p.y });
  }
  function onStageUp(e: PointerEvent<HTMLDivElement>) {
    if (!draft) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const x = Math.min(draft.x0, draft.x1);
    const y = Math.min(draft.y0, draft.y1);
    const w = Math.abs(draft.x1 - draft.x0);
    const h = Math.abs(draft.y1 - draft.y0);
    setDraft(null);
    if (w >= MIN_RECT && h >= MIN_RECT && mode !== 'text') {
      add({ kind: mode, pageIndex, x, y, w, h, colorHex: DEFAULT_COLOR[mode] });
    }
  }

  // ─── Pindahkan item ─────────────────────────────────────────────────────────
  function beginDrag(e: PointerEvent<HTMLElement>, item: Item) {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedId(item.id);
    setMode(item.kind);
    dragRef.current = { id: item.id, startX: e.clientX, startY: e.clientY, rectW: rect.width, rectH: rect.height, ox: item.x, oy: item.y };
  }
  function moveDrag(e: PointerEvent<HTMLElement>, item: Item) {
    const d = dragRef.current;
    if (!d || d.id !== item.id) return;
    const w = item.kind === 'text' ? 0.05 : item.w;
    const h = item.kind === 'text' ? 0.03 : item.h;
    update(item.id, {
      x: clamp(d.ox + (e.clientX - d.startX) / d.rectW, 0, 1 - w),
      y: clamp(d.oy + (e.clientY - d.startY) / d.rectH, 0, 1 - h),
    });
  }
  function endDrag(e: PointerEvent<HTMLElement>) {
    if (dragRef.current) {
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }
  function onItemKey(e: KeyboardEvent<HTMLElement>, item: Item) {
    if (e.key === 'Delete') { e.preventDefault(); remove(item.id); }
  }

  const counts = {
    text: items.filter((i) => i.kind === 'text').length,
    highlight: items.filter((i) => i.kind === 'highlight').length,
    cover: items.filter((i) => i.kind === 'cover').length,
  };

  return (
    <ToolWorkspace
      title="Edit PDF"
      description="Tambah teks, sorot, atau tutup area"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={src.bytes !== null && items.length > 0}
      runLabel={`Terapkan ${items.length} Perubahan`}
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new PdfToolError('PDF belum siap dibaca.');
        const payload: EditItem[] = items.map(({ id, ...rest }) => { void id; return rest as EditItem; });
        const bytes = await callPdfWorker('edit', { pdf: src.bytes, items: payload }, workerOptions(report, signal));
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_edit`, bytes }],
          message: `${counts.text} teks, ${counts.highlight} sorotan, dan ${counts.cover} penutup diterapkan.`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      {src.pageCount > 0 && (
        <>
          <div role="group" aria-label="Alat edit" className="grid grid-cols-3 gap-2">
            {MODES.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={mode === id}
                onClick={() => changeMode(id)}
                className={cn(
                  'flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-medium transition-colors',
                  mode === id ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-blue-300',
                )}
              >
                <Icon size={16} /> {label}
              </button>
            ))}
          </div>
          <p className="text-xs text-gray-500 -mt-1">
            {mode === 'text' ? 'Ketuk halaman untuk menaruh teks, lalu seret untuk memindahkan.' : 'Seret di atas halaman untuk menggambar area.'}
          </p>

          <PageStage
            preview={preview}
            pageIndex={pageIndex}
            pageCount={src.pageCount}
            onPageChange={(i) => { setPageIndex(i); setSelectedId(null); setDraft(null); }}
            stageRef={stageRef}
            stageProps={{
              onPointerDown: onStageDown,
              onPointerMove: onStageMove,
              onPointerUp: onStageUp,
              onPointerCancel: () => setDraft(null),
              className: mode === 'text' ? 'cursor-text' : 'cursor-crosshair',
              style: { containerType: 'inline-size', touchAction: 'none' },
            }}
            caption={onPage.length > 0 ? `${onPage.length} perubahan di halaman ini` : undefined}
          >
            {onPage.map((item) => {
              const isSel = item.id === selectedId;
              const common = {
                role: 'button' as const,
                tabIndex: 0,
                onPointerDown: (e: PointerEvent<HTMLElement>) => beginDrag(e, item),
                onPointerMove: (e: PointerEvent<HTMLElement>) => moveDrag(e, item),
                onPointerUp: endDrag,
                onPointerCancel: endDrag,
                onKeyDown: (e: KeyboardEvent<HTMLElement>) => onItemKey(e, item),
                onFocus: () => setSelectedId(item.id),
              };
              if (item.kind === 'text') {
                return (
                  <div
                    key={item.id}
                    {...common}
                    aria-label="Teks. Seret untuk memindahkan, Delete untuk menghapus."
                    className={cn('absolute cursor-move whitespace-pre outline-none touch-none', isSel ? 'ring-2 ring-blue-500 bg-blue-500/5' : 'hover:ring-1 hover:ring-blue-300')}
                    style={{
                      left: `${item.x * 100}%`, top: `${item.y * 100}%`,
                      color: item.colorHex, fontSize: `${item.size * 100}cqw`, lineHeight: 1.2,
                      fontFamily: 'Helvetica, Arial, sans-serif',
                    }}
                  >
                    {item.text || ' '}
                  </div>
                );
              }
              return (
                <div
                  key={item.id}
                  {...common}
                  aria-label={item.kind === 'highlight' ? 'Sorotan' : 'Penutup'}
                  className={cn('absolute cursor-move outline-none touch-none', isSel ? 'ring-2 ring-blue-500' : 'hover:ring-1 hover:ring-blue-300')}
                  style={{
                    left: `${item.x * 100}%`, top: `${item.y * 100}%`, width: `${item.w * 100}%`, height: `${item.h * 100}%`,
                    backgroundColor: item.colorHex,
                    opacity: item.kind === 'highlight' ? 0.4 : 1,
                    mixBlendMode: item.kind === 'highlight' ? 'multiply' : undefined,
                    border: item.kind === 'cover' && item.colorHex.toLowerCase() === '#ffffff' ? '1px dashed #cbd5e1' : undefined,
                  }}
                />
              );
            })}
            {draft && (
              <div
                className="absolute border-2 border-dashed border-blue-500 bg-blue-500/10 pointer-events-none"
                style={{
                  left: `${Math.min(draft.x0, draft.x1) * 100}%`, top: `${Math.min(draft.y0, draft.y1) * 100}%`,
                  width: `${Math.abs(draft.x1 - draft.x0) * 100}%`, height: `${Math.abs(draft.y1 - draft.y0) * 100}%`,
                }}
              />
            )}
          </PageStage>

          {selected ? (
            <div className="bg-white border border-gray-100 rounded-2xl p-3 space-y-3 shadow-sm">
              {selected.kind === 'text' && (
                <>
                  <label className="block">
                    <span className="text-sm font-medium text-gray-700 block mb-1">Isi teks</span>
                    <textarea
                      value={selected.text}
                      rows={2}
                      onChange={(e) => update(selected.id, { text: e.target.value })}
                      className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </label>
                  <SliderField
                    label="Ukuran"
                    value={Math.round(selected.size * 1000) / 10}
                    onChange={(v) => update(selected.id, { size: v / 100 })}
                    min={1.5} max={10} step={0.5} unit="%"
                    minLabel="Kecil" maxLabel="Besar"
                  />
                </>
              )}
              <div>
                <span className="text-sm font-medium text-gray-700 block mb-1.5">Warna</span>
                <div className="flex gap-2">
                  {SWATCHES[selected.kind].map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Warna ${c}`}
                      aria-pressed={selected.colorHex === c}
                      onClick={() => update(selected.id, { colorHex: c })}
                      className={cn('h-8 w-8 rounded-full border-2', selected.colorHex === c ? 'border-blue-600' : 'border-gray-200')}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => remove(selected.id)}
                className="flex items-center gap-1.5 text-sm text-red-600 hover:text-red-700"
              >
                <Trash2 size={15} /> Hapus
              </button>
            </div>
          ) : (
            items.length > 0 && <p className="text-xs text-gray-400">Ketuk sebuah perubahan di halaman untuk mengubah isi, ukuran, atau warnanya.</p>
          )}

          {counts.cover > 0 && (
            <Note>Alat Tutup hanya menimpa tampilan. Teks atau gambar di bawahnya tetap ada di berkas dan bisa disalin. Untuk data rahasia pakai tool Sensor Data.</Note>
          )}
        </>
      )}
    </ToolWorkspace>
  );
}
