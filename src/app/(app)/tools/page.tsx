'use client';

import { Suspense, useCallback, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ChevronLeft, ShieldCheck } from 'lucide-react';
import AppShell from '@/components/layout/AppShell';
import { CATEGORY_TABS, MODE_BADGE, TOOLS, type CategoryFilter } from '@/lib/pdf/registry';
import LazyTool from '@/components/tools/LazyTool';
import { cn } from '@/lib/utils/cn';

export default function ToolsPage() {
  return (
    <Suspense fallback={null}>
      <ToolsContent />
    </Suspense>
  );
}

function ToolsContent() {
  const initialTool = useSearchParams().get('tool');
  const [activeToolId, setActiveToolId] = useState<string | null>(initialTool);
  const [category, setCategory] = useState<CategoryFilter>('all');

  const openTool = useCallback((id: string) => setActiveToolId(id), []);
  const activeTool = TOOLS.find((t) => t.id === activeToolId) ?? null;
  const visible = category === 'all' ? TOOLS : TOOLS.filter((t) => t.categories.includes(category));

  return (
    <AppShell>
      <header className="bg-white border-b border-gray-100 px-4 py-4 safe-area-pt sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <Link href="/app" className="text-gray-500 hover:text-gray-700" aria-label="Kembali ke beranda">
            <ChevronLeft size={22} />
          </Link>
          <h1 className="font-bold text-gray-900 text-lg">PDF Tools</h1>
        </div>
      </header>

      <div className="p-4 space-y-4">
        {activeTool ? (
          // key resets all tool state when switching tools
          <LazyTool key={activeTool.id} id={activeTool.id} onBack={() => setActiveToolId(null)} onOpenTool={openTool} />
        ) : (
          <>
            <p className="text-xs text-gray-500 px-1 flex items-center gap-1.5">
              <ShieldCheck size={14} className="text-green-600 flex-shrink-0" />
              Semua pemrosesan berlangsung di browser. File tidak dikirim ke server.
            </p>

            <div
              role="tablist"
              aria-label="Kategori tool"
              className="flex gap-2 overflow-x-auto -mx-4 px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {CATEGORY_TABS.map((tab) => {
                const active = tab.id === category;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setCategory(tab.id)}
                    className={cn(
                      'flex-shrink-0 px-4 py-1.5 rounded-full text-sm font-medium border transition-colors',
                      active
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-gray-600 border-gray-200 hover:border-blue-300',
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {visible.length === 0 ? (
              <div className="text-center bg-white border border-dashed border-gray-300 rounded-2xl p-8">
                <ShieldCheck size={28} className="mx-auto text-gray-300 mb-2" />
                <p className="text-sm font-medium text-gray-700">Segera hadir</p>
                <p className="text-xs text-gray-400 mt-1">
                  Tool untuk kategori ini sedang disiapkan.
                </p>
              </div>
            ) : (
              <div role="tabpanel" className="grid gap-3 sm:grid-cols-2">
                {visible.map((tool) => {
                  const Icon = tool.icon;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => setActiveToolId(tool.id)}
                      className="w-full bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex items-center gap-4 text-left active:bg-gray-50 transition-colors"
                    >
                      <div className={`${tool.color} p-3 rounded-xl flex-shrink-0`}>
                        <Icon size={22} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-gray-900 text-sm flex items-center gap-2">
                          {tool.label}
                          {tool.mode !== 'local' && (
                            <span className={`text-[10px] font-semibold border rounded px-1.5 py-0.5 ${MODE_BADGE[tool.mode].className}`}>
                              {MODE_BADGE[tool.mode].label}
                            </span>
                          )}
                          {tool.isNew && (
                            <span className="text-[10px] font-semibold bg-blue-100 text-blue-700 rounded px-1.5 py-0.5">
                              BARU
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-gray-500 mt-0.5">{tool.desc}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
