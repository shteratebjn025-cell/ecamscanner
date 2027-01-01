'use client';
import { useState, useCallback, useEffect, useRef } from 'react';
import {
  RotateCcw, RotateCw, Crop, Check, ChevronLeft,
  SlidersHorizontal, Layers, Eye, EyeOff,
} from 'lucide-react';
import type { FilterId, ScannedPage, CropRegion, EnhancementSettings } from '@/types';
import { defaultEnhancementSettings } from '@/types';
import { renderPageFromOriginal } from '@/lib/image-processing/page-renderer';
import Button from '@/components/ui/Button';
import FilterSelector from './FilterSelector';
import CropEditor from './CropEditor';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { cn } from '@/lib/utils/cn';

interface ImageEditorProps {
  page: ScannedPage;
  pageIndex: number;
  totalPages: number;
  onSave: (updated: ScannedPage) => void;
  onBack: () => void;
}

type EditorView = 'main' | 'crop' | 'sliders';

const SLIDER_DEFS: Array<{
  key: keyof EnhancementSettings;
  label: string;
  min: number;
  max: number;
  step: number;
}> = [
  { key: 'brightness',      label: 'Kecerahan',     min: -100, max: 100, step: 1 },
  { key: 'contrast',        label: 'Kontras',        min: -100, max: 100, step: 1 },
  { key: 'saturation',      label: 'Saturasi',       min: -100, max: 100, step: 1 },
  { key: 'sharpness',       label: 'Ketajaman',      min: 0,    max: 100, step: 1 },
  { key: 'denoise',         label: 'Noise Reduction',min: 0,    max: 100, step: 1 },
  { key: 'shadowReduction', label: 'Kurangi Bayangan',min:0,    max: 100, step: 1 },
];

export default function ImageEditor({ page, pageIndex, totalPages, onSave, onBack }: ImageEditorProps) {
  const [current, setCurrent]         = useState<ScannedPage>(() => ({ ...page }));
  const [view, setView]               = useState<EditorView>('main');
  const [processing, setProcessing]   = useState(false);
  const [renderQueued, setRenderQueued] = useState(false);
  const [showFilterBar, setShowFilterBar] = useState(true);
  const [showBefore, setShowBefore]   = useState(false);
  const applyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const renderRevision = useRef(0);

  const cancelScheduledRender = useCallback(() => {
    if (applyTimer.current) clearTimeout(applyTimer.current);
    applyTimer.current = null;
    setRenderQueued(false);
  }, []);

  const renderPage = useCallback(async (updated: ScannedPage) => {
    const revision = ++renderRevision.current;
    setProcessing(true);
    try {
      const rendered = await renderPageFromOriginal(updated);
      if (revision === renderRevision.current) {
        setCurrent(prev => ({ ...prev, ...rendered }));
      }
    } finally {
      if (revision === renderRevision.current) setProcessing(false);
    }
  }, []);

  useEffect(() => () => {
    if (applyTimer.current) clearTimeout(applyTimer.current);
    renderRevision.current++;
  }, []);

  // "Sebelum" = the same cropped + straightened page without any filter, so the
  // comparison shows only what the filter changed (not the whole camera frame).
  // Rendered once per crop/rotation, after a short idle delay to avoid competing
  // with the main render on slow devices.
  const [before, setBefore] = useState<{ key: string; url: string } | null>(null);
  const beforeKey = `${current.originalDataUrl.length}|${JSON.stringify(current.cropRegion)}|${current.rotation}`;
  // A result rendered for an older crop/rotation is ignored until the new one is ready.
  const beforeUrl = before?.key === beforeKey ? before.url : null;
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      renderPageFromOriginal({
        originalDataUrl: current.originalDataUrl,
        cropRegion: current.cropRegion,
        rotation: current.rotation,
        filter: 'original',
        enhancementSettings: defaultEnhancementSettings(),
      }).then((r) => { if (!cancelled) setBefore({ key: beforeKey, url: r.processedDataUrl }); })
        .catch(() => { /* keep showing the filtered page */ });
    }, 600);
    return () => { cancelled = true; clearTimeout(t); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beforeKey]);

  // Debounce sliders, but mark the render pending immediately so Save cannot
  // commit settings with an old thumbnail.
  const scheduleApply = useCallback((updated: ScannedPage) => {
    if (applyTimer.current) clearTimeout(applyTimer.current);
    setRenderQueued(true);
    applyTimer.current = setTimeout(async () => {
      applyTimer.current = null;
      setRenderQueued(false);
      await renderPage(updated);
    }, 300);
  }, [renderPage]);

  const applyRotation = useCallback(async (direction: 'left' | 'right') => {
    cancelScheduledRender();
    const addDeg = direction === 'right' ? 90 : 270;
    const updated = {
      ...current,
      rotation: ((current.rotation + addDeg) % 360) as 0 | 90 | 180 | 270,
    };
    setCurrent(updated);
    await renderPage(updated);
  }, [cancelScheduledRender, current, renderPage]);

  const handleFilterChange = useCallback(async (filter: FilterId) => {
    if (filter === current.filter) return;
    cancelScheduledRender();
    const updated = { ...current, filter };
    setCurrent(updated);
    await renderPage(updated);
  }, [cancelScheduledRender, current, renderPage]);

  const handleSliderChange = useCallback((
    key: keyof EnhancementSettings,
    value: number,
  ) => {
    const updated = {
      ...current,
      enhancementSettings: { ...current.enhancementSettings, [key]: value },
    };
    setCurrent(updated);
    scheduleApply(updated);
  }, [current, scheduleApply]);

  const handleToggleAutoDeskew = useCallback(() => {
    const nextVal = !current.enhancementSettings.autoDeskew;
    const updated = {
      ...current,
      enhancementSettings: { ...current.enhancementSettings, autoDeskew: nextVal },
    };
    setCurrent(updated);
    scheduleApply(updated);
  }, [current, scheduleApply]);

  const handleResetEnhancement = useCallback(async () => {
    cancelScheduledRender();
    const updated = { ...current, enhancementSettings: defaultEnhancementSettings() };
    setCurrent(updated);
    await renderPage(updated);
  }, [cancelScheduledRender, current, renderPage]);

  async function handleCropConfirm(cropRegion: CropRegion) {
    cancelScheduledRender();
    setView('main');
    // Preserve the immutable raw source. The new corners remain in raw-source
    // coordinates so the next “Potong” starts from the correct full image.
    // The user reviewed (and possibly moved) the corners — clear the review flag.
    const updated = { ...current, cropRegion, needsCropReview: false };
    setCurrent(updated);
    await renderPage(updated);
  }

  if (view === 'crop') {
    return (
      <CropEditor
        imageDataUrl={current.originalDataUrl}
        initialCrop={current.cropRegion}
        onConfirm={handleCropConfirm}
        onBack={() => setView('main')}
      />
    );
  }

  const hasNonDefaultSettings = Object.entries(current.enhancementSettings).some(
    ([key, val]) => {
      const defaults = defaultEnhancementSettings();
      const defVal = defaults[key as keyof EnhancementSettings];
      if (key === 'autoDeskew') return Boolean(val) !== Boolean(defVal);
      return defVal !== val;
    }
  );

  return (
    <div className="fixed inset-0 bg-gray-950 z-50 flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 safe-area-pt flex-shrink-0">
        <Button variant="ghost" onClick={onBack} className="text-white hover:bg-white/10 gap-1">
          <ChevronLeft size={20} /> Kembali
        </Button>
        <span className="text-white/70 text-sm font-medium">
          Hal. {pageIndex + 1} / {totalPages}
        </span>
        <Button variant="primary" size="sm" onClick={() => onSave(current)} disabled={processing || renderQueued}>
          <Check size={16} /> Simpan
        </Button>
      </div>

      {/* Image preview */}
      <div
        className="flex-1 flex items-center justify-center overflow-hidden px-3 py-2 relative"
        style={{ minHeight: 0 }}
      >
        {processing && (
          <div className="absolute inset-0 bg-black/70 z-10 flex flex-col items-center justify-center gap-3">
            <LoadingSpinner size="lg" />
            <p className="text-white text-sm font-medium">Memproses...</p>
          </div>
        )}

        {/* Before / After toggle */}
        <div className="absolute top-3 right-3 z-20">
          <button
            onPointerDown={() => setShowBefore(true)}
            onPointerUp={() => setShowBefore(false)}
            onPointerLeave={() => setShowBefore(false)}
            className={cn(
              'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all',
              showBefore ? 'bg-orange-500 text-white' : 'bg-white/15 text-white/80 hover:bg-white/25',
            )}
          >
            {showBefore ? <EyeOff size={12} /> : <Eye size={12} />}
            {showBefore ? 'Asli' : 'Sebelum/Sesudah'}
          </button>
        </div>

        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={showBefore && beforeUrl ? beforeUrl : current.processedDataUrl}
          alt={`Halaman ${pageIndex + 1}`}
          className="max-w-full max-h-full object-contain rounded-lg shadow-xl transition-opacity"
          style={{ boxShadow: '0 0 40px rgba(0,0,0,0.5)' }}
        />
      </div>

      {/* Bottom controls */}
      <div className="flex-shrink-0 bg-gray-950 pb-safe safe-area-pb">

        {/* Sliders panel */}
        {view === 'sliders' && (
          <div className="border-t border-white/10 px-4 pt-3 pb-2 max-h-64 overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <span className="text-white/80 text-sm font-medium">Penyesuaian</span>
              <button
                onClick={handleResetEnhancement}
                className="text-teal-400 text-xs hover:text-teal-300 disabled:opacity-40"
                disabled={!hasNonDefaultSettings || processing || renderQueued}
              >
                Reset
              </button>
            </div>
            <div className="flex items-center justify-between mb-3 pb-2.5 border-b border-white/10">
              <div>
                <p className="text-white/80 text-xs font-medium">Auto-Deskew Ringan</p>
                <p className="text-white/40 text-[10px]">Luruskan kemiringan baris teks otomatis</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={!!current.enhancementSettings.autoDeskew}
                onClick={handleToggleAutoDeskew}
                disabled={processing || renderQueued}
                className={cn(
                  'w-10 h-5 rounded-full transition-colors relative flex-shrink-0',
                  current.enhancementSettings.autoDeskew ? 'bg-teal-500' : 'bg-white/20',
                )}
              >
                <span
                  className={cn(
                    'absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform',
                    current.enhancementSettings.autoDeskew ? 'translate-x-5' : 'translate-x-0',
                  )}
                />
              </button>
            </div>
            {SLIDER_DEFS.map(({ key, label, min, max, step }) => {
              const val = current.enhancementSettings[key] as number;
              return (
                <div key={key} className="mb-3">
                  <div className="flex justify-between mb-1">
                    <span className="text-white/60 text-xs">{label}</span>
                    <span className="text-white/60 text-xs font-mono">{val > 0 ? '+' : ''}{val}</span>
                  </div>
                  <input
                    type="range"
                    min={min}
                    max={max}
                    step={step}
                    value={val}
                    onChange={e => handleSliderChange(key, Number(e.target.value))}
                    className="w-full h-1.5 accent-teal-400 cursor-pointer"
                  />
                </div>
              );
            })}
          </div>
        )}

        {/* Filter strip */}
        {showFilterBar && view !== 'sliders' && (
          <div className="border-t border-white/10 pt-2 pb-1">
            <FilterSelector
              imageDataUrl={current.originalDataUrl}
              currentFilter={current.filter}
              onChange={handleFilterChange}
            />
          </div>
        )}

        {/* Action bar */}
        <div className="flex items-center justify-around px-4 py-2.5 border-t border-white/10">
          <ToolButton
            icon={<RotateCcw size={20} />}
            label="Kiri"
            onClick={() => applyRotation('left')}
            disabled={processing || renderQueued}
          />
          <ToolButton
            icon={<RotateCw size={20} />}
            label="Kanan"
            onClick={() => applyRotation('right')}
            disabled={processing || renderQueued}
          />
          <ToolButton
            icon={<Crop size={20} />}
            label="Potong"
            onClick={() => setView('crop')}
            disabled={processing || renderQueued}
          />
          <ToolButton
            icon={<Layers size={20} />}
            label="Filter"
            onClick={() => { setView('main'); setShowFilterBar(v => !v); }}
            active={showFilterBar && view !== 'sliders'}
          />
          <ToolButton
            icon={<SlidersHorizontal size={20} />}
            label="Adjust"
            onClick={() => setView(view === 'sliders' ? 'main' : 'sliders')}
            active={view === 'sliders'}
            badge={hasNonDefaultSettings}
          />
        </div>
      </div>
    </div>
  );
}

function ToolButton({
  icon, label, onClick, disabled, active, badge,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  badge?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex flex-col items-center gap-1 min-w-[52px] relative transition-colors',
        active ? 'text-teal-400' : 'text-white/70 hover:text-white',
        disabled && 'opacity-40',
      )}
    >
      {icon}
      <span className="text-[9px] leading-none">{label}</span>
      {badge && (
        <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-teal-400 rounded-full" />
      )}
    </button>
  );
}
