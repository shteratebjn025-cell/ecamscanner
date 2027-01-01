'use client';
import { useState } from 'react';
import {
  Plus, Trash2, Edit2, Download, FileText, ChevronLeft,
  Copy, CheckSquare, Square, Layers, GripVertical,
} from 'lucide-react';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  rectSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { ScannedPage, FilterId, EnhancementSettings } from '@/types';
import { defaultEnhancementSettings } from '@/types';
import Button from '@/components/ui/Button';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { cn } from '@/lib/utils/cn';
import { FILTER_LABELS } from '@/constants';

interface PageManagerProps {
  pages: ScannedPage[];
  onAddPage: () => void;
  onAddPageDirect?: () => void;  // skips scan-source, goes directly to camera
  onDeletePage: (index: number) => void;
  onDuplicatePage: (index: number) => void;
  onEditPage: (index: number) => void;
  onReorderPage: (from: number, to: number) => void;
  onBatchApplyFilter: (filter: FilterId, settings: EnhancementSettings, indices: number[]) => void;
  onFinish: () => void;
  onBack: () => void;
}

// ─── Sortable page card ───────────────────────────────────────────────────────

interface SortablePageCardProps {
  page: ScannedPage;
  index: number;
  batchMode: boolean;
  selected: Set<number>;
  onToggleSelect: (idx: number) => void;
  onEdit: (idx: number) => void;
  onDuplicate: (idx: number) => void;
  onRequestDelete: (idx: number) => void;
}

function SortablePageCard({
  page, index, batchMode, selected,
  onToggleSelect, onEdit, onDuplicate, onRequestDelete,
}: SortablePageCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: page.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        'bg-white rounded-xl border-2 overflow-hidden shadow-sm transition-all touch-auto',
        isDragging ? 'opacity-50 scale-95 shadow-lg z-50' : '',
        batchMode && selected.has(index) ? 'border-teal-400 shadow-teal-100' : 'border-gray-100',
      )}
    >
      {/* Thumbnail */}
      <div
        className="relative aspect-[3/4] bg-gray-100"
        onClick={batchMode ? () => onToggleSelect(index) : undefined}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={page.processedDataUrl}
          alt={`Halaman ${index + 1}`}
          className="w-full h-full object-cover"
          draggable={false}
        />

        {/* Page number badge */}
        <div className="absolute top-2 left-2 bg-black/60 text-white text-xs font-medium px-1.5 py-0.5 rounded-md">
          {index + 1}
        </div>

        {/* Auto-crop low-confidence review badge */}
        {page.needsCropReview && (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 bg-amber-500/90 text-white text-[9px] font-semibold px-1.5 py-0.5 rounded shadow">
            Cek Potongan
          </div>
        )}

        {/* Filter badge */}
        <div className="absolute bottom-2 left-2 bg-black/50 text-white/80 text-[9px] px-1.5 py-0.5 rounded">
          {FILTER_LABELS[page.filter] ?? page.filter}
        </div>

        {/* OCR badge */}
        {page.ocrStatus === 'done' && (
          <div className="absolute bottom-2 right-2 bg-green-500/80 text-white text-[9px] px-1.5 py-0.5 rounded">
            OCR ✓
          </div>
        )}

        {/* Drag handle (aktif di luar mode batch) atau indikator pilihan */}
        <div className="absolute top-2 right-2">
          {batchMode ? (
            selected.has(index)
              ? <CheckSquare size={18} className="text-teal-400 drop-shadow" />
              : <Square size={18} className="text-white/70 drop-shadow" />
          ) : (
            <button
              ref={setActivatorNodeRef}
              {...attributes}
              {...listeners}
              type="button"
              aria-label={`Pindahkan halaman ${index + 1}`}
              title="Seret untuk mengurutkan ulang"
              className="flex h-7 w-7 items-center justify-center rounded-lg bg-black/50 text-white/80 backdrop-blur-sm active:bg-black/70"
              style={{ touchAction: 'none' }}
            >
              <GripVertical size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Actions — hidden in batch mode */}
      {!batchMode && (
        <div className="flex items-center justify-between p-1.5 gap-1">
          <button
            onClick={() => onEdit(index)}
            className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg text-xs text-blue-600 hover:bg-blue-50 transition-colors font-medium"
          >
            <Edit2 size={12} />
            Edit
          </button>
          <button
            onClick={() => onDuplicate(index)}
            className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg text-xs text-gray-500 hover:bg-gray-100 transition-colors"
            title="Duplikat"
          >
            <Copy size={12} />
          </button>
          <button
            onClick={() => onRequestDelete(index)}
            className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg text-xs text-red-500 hover:bg-red-50 transition-colors"
            title="Hapus"
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function PageManager({
  pages,
  onAddPage,
  onAddPageDirect,
  onDeletePage,
  onDuplicatePage,
  onEditPage,
  onReorderPage,
  onBatchApplyFilter,
  onFinish,
  onBack,
}: PageManagerProps) {
  const [selected, setSelected]         = useState<Set<number>>(new Set());
  const [batchMode, setBatchMode]       = useState(false);
  const [showBatchMenu, setShowBatchMenu] = useState(false);
  const [pendingDeleteIdx, setPendingDeleteIdx] = useState<number | null>(null);

  // dnd-kit sensors: PointerSensor covers mouse + touch on modern browsers.
  // TouchSensor is added explicitly with a small delay to distinguish tap from scroll.
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 8 },
    }),
  );

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const fromIdx = pages.findIndex((p) => p.id === active.id);
    const toIdx   = pages.findIndex((p) => p.id === over.id);
    if (fromIdx !== -1 && toIdx !== -1) onReorderPage(fromIdx, toIdx);
  }

  function toggleSelect(idx: number) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx); else next.add(idx);
      return next;
    });
  }

  function selectAll() {
    setSelected(new Set(pages.map((_, i) => i)));
  }

  function clearSelection() {
    setSelected(new Set());
    setBatchMode(false);
    setShowBatchMenu(false);
  }

  function handleBatchFilter(filter: FilterId) {
    const indices = selected.size > 0 ? [...selected] : pages.map((_, i) => i);
    onBatchApplyFilter(filter, defaultEnhancementSettings(), indices);
    setShowBatchMenu(false);
    clearSelection();
  }

  function confirmDelete() {
    if (pendingDeleteIdx !== null) onDeletePage(pendingDeleteIdx);
    setPendingDeleteIdx(null);
  }

  const pageIds = pages.map((p) => p.id);

  return (
    <div className="fixed inset-0 bg-gray-50 z-50 flex flex-col">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-4 py-3 safe-area-pt flex-shrink-0">
        <div className="flex items-center justify-between">
          <Button variant="ghost" onClick={onBack} className="text-gray-600">
            <ChevronLeft size={20} /> Kembali
          </Button>
          <div className="text-center">
            <h1 className="font-semibold text-gray-900 text-sm">Kelola Halaman</h1>
            <p className="text-xs text-gray-500">{pages.length} halaman</p>
          </div>
          <Button variant="primary" size="sm" onClick={onFinish} disabled={pages.length === 0}>
            Selesai
          </Button>
        </div>

        {/* Batch mode toolbar */}
        <div className="flex items-center gap-2 mt-2">
          <button
            onClick={() => { setBatchMode(v => !v); clearSelection(); }}
            className={cn(
              'flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full font-medium transition-colors',
              batchMode ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200',
            )}
          >
            <CheckSquare size={13} />
            Pilih
          </button>

          {batchMode && (
            <>
              <button
                onClick={selectAll}
                className="text-xs px-3 py-1.5 rounded-full bg-gray-100 text-gray-600 hover:bg-gray-200 font-medium"
              >
                Semua
              </button>
              <button
                onClick={() => setShowBatchMenu(v => !v)}
                disabled={selected.size === 0}
                className={cn(
                  'flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full font-medium transition-colors',
                  selected.size > 0
                    ? 'bg-teal-600 text-white hover:bg-teal-700'
                    : 'bg-gray-100 text-gray-400',
                )}
              >
                <Layers size={13} />
                Terapkan Filter ({selected.size})
              </button>
            </>
          )}
        </div>

        {/* Batch filter menu */}
        {showBatchMenu && (
          <div className="mt-2 bg-white border border-gray-200 rounded-xl shadow-lg p-2 flex flex-wrap gap-1.5">
            {(['original','auto','magic-color','shadow-reduction','black-white','grayscale','lighten'] as FilterId[]).map(f => (
              <button
                key={f}
                onClick={() => handleBatchFilter(f)}
                className="text-xs px-3 py-1.5 bg-gray-50 hover:bg-blue-50 hover:text-blue-700 rounded-lg border border-gray-200 transition-colors"
              >
                {FILTER_LABELS[f]}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Pages grid */}
      <div className="flex-1 overflow-y-auto p-4">
        {pages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-center">
            <FileText size={48} className="text-gray-300 mb-3" />
            <p className="text-gray-500 text-sm">Belum ada halaman</p>
            <p className="text-gray-400 text-xs mt-1">Tambahkan halaman dengan tombol di bawah</p>
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext items={pageIds} strategy={rectSortingStrategy}>
              <div className="grid grid-cols-2 gap-3">
                {pages.map((page, idx) => (
                  <SortablePageCard
                    key={page.id}
                    page={page}
                    index={idx}
                    batchMode={batchMode}
                    selected={selected}
                    onToggleSelect={toggleSelect}
                    onEdit={onEditPage}
                    onDuplicate={onDuplicatePage}
                    onRequestDelete={setPendingDeleteIdx}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>

      {/* Footer */}
      <div className="bg-white border-t border-gray-200 p-4 safe-area-pb space-y-2 flex-shrink-0">
        {batchMode ? (
          <Button variant="outline" size="lg" className="w-full" onClick={clearSelection}>
            Batalkan Pilihan
          </Button>
        ) : (
          <>
            {/* Primary: go directly to camera (CamScanner-style quick add) */}
            <Button variant="outline" size="lg" className="w-full" onClick={onAddPageDirect ?? onAddPage}>
              <Plus size={18} />
              Tambah Halaman
            </Button>
            <Button
              variant="primary"
              size="lg"
              className="w-full"
              onClick={onFinish}
              disabled={pages.length === 0}
            >
              <Download size={18} />
              Ekspor Dokumen ({pages.length} hal.)
            </Button>
          </>
        )}
      </div>

      {/* Confirm delete halaman */}
      <ConfirmModal
        open={pendingDeleteIdx !== null}
        title="Hapus Halaman"
        message={`Hapus halaman ${pendingDeleteIdx !== null ? pendingDeleteIdx + 1 : ''}? Tindakan ini tidak dapat diurungkan.`}
        confirmLabel="Ya, Hapus"
        cancelLabel="Batal"
        variant="danger"
        onConfirm={confirmDelete}
        onCancel={() => setPendingDeleteIdx(null)}
      />
    </div>
  );
}
