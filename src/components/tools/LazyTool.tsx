'use client';
import { lazy, Suspense, useMemo, type ComponentType, type LazyExoticComponent } from 'react';
import { Loader2 } from 'lucide-react';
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
  if (!Tool) return null;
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
