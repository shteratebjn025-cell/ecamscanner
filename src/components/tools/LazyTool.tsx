'use client';
import { lazy, Suspense, useMemo, type ComponentType, type LazyExoticComponent } from 'react';
import { Loader2, SearchX } from 'lucide-react';
import type { ToolProps } from './types';
import { ToolContext } from './ToolContext';
import { TOOLS } from '@/lib/pdf/registry';

// Dibuat sekali di level modul. `lazy()` baru memuat chunk ketika komponennya dirender.
const LAZY: Record<string, LazyExoticComponent<ComponentType<ToolProps>>> = Object.fromEntries(
  TOOLS.map((t) => [t.id, lazy(() => t.load().then((component) => ({ default: component })))]),
);

/** Memuat komponen tool saat pertama kali dibuka dan menyediakan konteksnya (badge, chaining). */
export default function LazyTool({
  id, onBack, onOpenTool,
}: { id: string; onBack: () => void; onOpenTool: (id: string) => void }) {
  const Tool = LAZY[id];
  const value = useMemo(
    () => ({ tool: TOOLS.find((t) => t.id === id) ?? null, openTool: onOpenTool }),
    [id, onOpenTool],
  );

  if (!Tool) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-20 px-6 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gray-100 text-gray-400">
          <SearchX size={28} />
        </div>
        <div>
          <p className="font-semibold text-gray-800">Tool tidak ditemukan</p>
          <p className="mt-1 text-sm text-gray-500">
            ID <code className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs">{id}</code> tidak dikenal.
            Mungkin link sudah usang atau ada typo.
          </p>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-blue-700 active:scale-95"
        >
          Kembali ke Semua Tools
        </button>
      </div>
    );
  }

  return (
    <ToolContext.Provider value={value}>
      <Suspense
        fallback={
          <div role="status" className="flex items-center justify-center gap-2 py-16 text-sm text-gray-500">
            <Loader2 size={18} className="animate-spin" /> Memuat tool…
          </div>
        }
      >
        <Tool onBack={onBack} />
      </Suspense>
    </ToolContext.Provider>
  );
}
