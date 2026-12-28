'use client';

import { useRef, useState } from 'react';

type FilterMode = 'asli' | 'bw' | 'magic';

const FILTERS: { id: FilterMode; label: string }[] = [
  { id: 'asli', label: 'Asli' },
  { id: 'bw', label: 'Tajam / B&W' },
  { id: 'magic', label: 'Magic Color' },
];

/** Demo interaktif: slider sebelum/sesudah + pilihan filter scan. */
export default function HeroCompare() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [percent, setPercent] = useState(50);
  const [filter, setFilter] = useState<FilterMode>('magic');

  const update = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.min(Math.max(clientX - rect.left, 0), rect.width);
    setPercent((x / rect.width) * 100);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    update(e.clientX);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) update(e.clientX);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') setPercent((p) => Math.max(0, p - 5));
    if (e.key === 'ArrowRight') setPercent((p) => Math.min(100, p + 5));
  };

  return (
    <>
      <div
        ref={containerRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onKeyDown={onKeyDown}
        role="slider"
        tabIndex={0}
        aria-label="Bandingkan foto asli dan hasil scan"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        className="relative h-[340px] w-full cursor-ew-resize touch-pan-y select-none overflow-hidden rounded-2xl bg-slate-900 sm:h-[360px]"
      >
        {/* AFTER: dokumen hasil scan */}
        <div className={`absolute inset-0 flex items-center justify-center bg-slate-100 p-5 transition-all duration-300 filter-${filter}`}>
          <div className="flex h-full w-full flex-col justify-between rounded-lg border border-slate-200 bg-white p-5 text-slate-800 shadow-sm">
            <div>
              <div className="mb-4 flex items-start justify-between border-b-2 border-slate-900 pb-3">
                <div>
                  <div className="text-xs font-extrabold uppercase tracking-widest text-slate-900">INVOICE RESMI</div>
                  <div className="mt-0.5 text-[10px] text-slate-500">#INV-2026-0892 · Surabaya</div>
                </div>
                <div className="rounded bg-brand-600 px-2 py-0.5 text-[9px] font-bold text-white">LUNAS</div>
              </div>
              <div className="space-y-2.5 text-[11px]">
                <div className="flex justify-between"><span className="text-slate-600">Layanan Cloud Workspace</span><span className="font-semibold">Rp 150.000</span></div>
                <div className="flex justify-between"><span className="text-slate-600">Lisensi PDF Pro Team</span><span className="font-semibold">Rp 250.000</span></div>
                <div className="flex justify-between"><span className="text-slate-600">Pajak Layanan (11%)</span><span className="font-semibold">Rp 44.000</span></div>
                <div className="mt-2 flex justify-between border-t border-dashed border-slate-300 pt-2.5 text-xs font-bold text-slate-900">
                  <span>Total Pembayaran</span><span className="text-brand-600">Rp 444.000</span>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 pt-3">
              <div className="space-y-1"><div className="h-1.5 w-20 rounded-full bg-slate-200" /><div className="h-1.5 w-14 rounded-full bg-slate-200" /></div>
              <div className="font-mono text-[9px] text-slate-400">SCANNED BY ECAMSCANNER</div>
            </div>
          </div>
        </div>

        {/* BEFORE: foto mentah miring dan bayangan */}
        <div
          className="absolute inset-0 flex items-center justify-center overflow-hidden bg-[#64748B] p-5"
          style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }}
        >
          <div className="pointer-events-none absolute inset-0 bg-linear-to-tr from-slate-900/55 via-transparent to-amber-100/20" />
          <div className="flex h-full w-full -rotate-3 scale-[0.94] flex-col justify-between rounded-md bg-[#ECEAE4] p-5 text-slate-700 opacity-90 shadow-xl blur-[0.35px]">
            <div>
              <div className="mb-4 flex items-start justify-between border-b-2 border-slate-700 pb-3">
                <div>
                  <div className="text-xs font-extrabold uppercase tracking-widest text-slate-800">INVOICE RESMI</div>
                  <div className="mt-0.5 text-[10px] text-slate-600">#INV-2026-0892 · Surabaya</div>
                </div>
                <div className="rounded bg-slate-700 px-2 py-0.5 text-[9px] font-bold text-slate-200">LUNAS</div>
              </div>
              <div className="space-y-2.5 text-[11px]">
                <div className="flex justify-between"><span>Layanan Cloud Workspace</span><span className="font-semibold">Rp 150.000</span></div>
                <div className="flex justify-between"><span>Lisensi PDF Pro Team</span><span className="font-semibold">Rp 250.000</span></div>
                <div className="flex justify-between"><span>Pajak Layanan (11%)</span><span className="font-semibold">Rp 44.000</span></div>
                <div className="mt-2 flex justify-between border-t border-dashed border-slate-400 pt-2.5 text-xs font-bold"><span>Total Pembayaran</span><span>Rp 444.000</span></div>
              </div>
            </div>
            <div className="flex items-center justify-between border-t border-slate-300 pt-3">
              <div className="space-y-1"><div className="h-1.5 w-20 rounded-full bg-slate-400/60" /><div className="h-1.5 w-14 rounded-full bg-slate-400/60" /></div>
              <div className="font-mono text-[9px] text-slate-500">FOTO MENTAH</div>
            </div>
          </div>
          <span className="absolute left-3 top-3 rounded-md bg-slate-900/75 px-2 py-1 text-[10px] font-semibold text-white backdrop-blur-sm">Foto Asli</span>
        </div>

        <span className="pointer-events-none absolute right-3 top-3 z-10 rounded-md bg-brand-600/90 px-2 py-1 text-[10px] font-semibold text-white backdrop-blur-sm">Hasil Scan</span>

        <div className="animate-scan pointer-events-none absolute left-0 right-0 z-20 h-1 bg-linear-to-r from-transparent via-brand-500 to-transparent shadow-[0_0_16px_4px_rgba(37,99,235,0.65)]" />

        {/* Handle pembagi */}
        <div className="absolute bottom-0 top-0 z-30 w-0.5 bg-white shadow-[0_0_10px_rgba(0,0,0,0.4)]" style={{ left: `${percent}%` }}>
          <div className="absolute top-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-slate-200 bg-white text-brand-600 shadow-lg">
            <span className="text-[11px] font-bold tracking-tighter">‹›</span>
          </div>
        </div>
      </div>

      <div className="mt-4">
        <div className="mb-2 flex items-center justify-between px-1 text-[11px] text-slate-500">
          <span className="font-medium">Pilih Mode Filter Scan:</span>
          <span>Geser garis ‹› untuk bandingkan</span>
        </div>
        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              aria-pressed={filter === f.id}
              className={`rounded-lg px-2 py-2 text-xs font-semibold transition-all ${
                filter === f.id ? 'bg-white text-brand-600 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
