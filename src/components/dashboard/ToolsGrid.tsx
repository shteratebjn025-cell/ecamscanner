'use client';
import { useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { TOOL_META, type ToolCategory, type ToolMeta } from '@/components/tools/meta';
import { cn } from '@/lib/utils/cn';

type Tab = 'all' | 'organisasi' | 'konversi' | 'keamanan';

const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'organisasi', label: 'Organisasi' },
  { id: 'konversi', label: 'Konversi' },
  { id: 'keamanan', label: 'Keamanan' },
];

const TAB_CATEGORIES: Record<Exclude<Tab, 'all'>, ToolCategory[]> = {
  organisasi: ['organize', 'optimize', 'edit'],
  konversi: ['convert'],
  keamanan: ['security'],
};

/** Urutan tool paling sering dipakai untuk tab "Semua". */
const POPULAR_IDS = ['merge', 'compress', 'image-to-pdf', 'sign', 'split', 'ocr', 'pdf-to-images', 'watermark'];

function pick(tab: Tab): ToolMeta[] {
  if (tab === 'all') return POPULAR_IDS.map((id) => TOOL_META.find((t) => t.id === id)).filter((t): t is ToolMeta => !!t);
  return TOOL_META.filter((t) => t.categories.some((c) => TAB_CATEGORIES[tab].includes(c)));
}

export default function ToolsGrid() {
  const [tab, setTab] = useState<Tab>('all');
  const tools = pick(tab);

  return (
    <section aria-label="Tools PDF populer" className="anim-in" style={{ '--i': 3 } as CSSProperties}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-display text-base font-bold text-slate-900">Tools PDF Populer</h2>
        <Link href="/tools" className="flex shrink-0 items-center gap-1 text-sm font-semibold text-blue-600 hover:text-blue-700">
          Semua ({TOOL_META.length}) <ArrowRight size={15} />
        </Link>
      </div>

      <div role="tablist" aria-label="Kategori tool" className="scrollbar-hide -mx-4 mb-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:px-0">
        {TABS.map((t) => {
          const active = t.id === tab;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={cn(
                'shrink-0 rounded-full border px-4 py-1.5 text-sm font-semibold transition-all duration-200 active:scale-95',
                active
                  ? 'border-blue-600 bg-blue-600 text-white shadow-md shadow-blue-500/25'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-600',
              )}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* key mengulang animasi masuk tiap ganti tab */}
      <div key={tab} role="tabpanel" className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {tools.map((tool, i) => {
          const Icon = tool.icon;
          return (
            <Link
              key={tool.id}
              href={`/tools?tool=${tool.id}`}
              style={{ '--i': i } as CSSProperties}
              className="anim-in lift relative flex flex-col items-start gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm"
            >
              {tool.isNew && (
                <span className="pop-in absolute right-3 top-3 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-700">BARU</span>
              )}
              <span className={`${tool.color} lift-icon flex h-11 w-11 items-center justify-center rounded-2xl`}>
                <Icon size={22} />
              </span>
              <span>
                <span className="block text-sm font-bold leading-tight text-slate-900">{tool.label}</span>
                <span className="mt-0.5 block text-xs leading-snug text-slate-500">{tool.short}</span>
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
