'use client';
import { useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { ArrowRightIcon } from '@/components/landing/icons';
import { CATEGORY_TABS, TOOL_META, type CategoryFilter } from '@/components/tools/meta';
import { cn } from '@/lib/utils/cn';

export default function LandingTools() {
  const [category, setCategory] = useState<CategoryFilter>('all');
  const visible = category === 'all' ? TOOL_META : TOOL_META.filter((t) => t.categories.includes(category));

  return (
    <div>
      <div role="tablist" aria-label="Kategori tool" className="mb-8 flex flex-wrap justify-center gap-2">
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
                'rounded-full border px-4 py-1.5 text-sm font-semibold transition-all duration-200 active:scale-95',
                active
                  ? 'border-brand-600 bg-brand-600 text-white shadow-md shadow-blue-500/25'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-brand-600',
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      {/* key remounts the grid so the entrance animation replays on each tab change */}
      <div key={category} role="tabpanel" className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-5">
        {visible.map((tool, i) => {
          const Icon = tool.icon;
          return (
            <Link
              key={tool.id}
              href={`/tools?tool=${tool.id}`}
              style={{ '--i': i } as CSSProperties}
              className="anim-in lift relative flex flex-col items-center gap-3 rounded-2xl border border-slate-200/80 bg-[#F8FAFC] p-4 text-center shadow-card sm:p-5"
            >
              {tool.isNew && (
                <span className="absolute right-2 top-2 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-700">BARU</span>
              )}
              <span className={`${tool.color} lift-icon flex h-12 w-12 items-center justify-center rounded-2xl`}>
                <Icon size={24} />
              </span>
              <span className="font-display text-sm font-bold leading-tight text-slate-900">{tool.label}</span>
              <span className="text-xs leading-snug text-slate-500">{tool.desc}</span>
            </Link>
          );
        })}
      </div>
      <div className="mt-10 text-center">
        <Link href="/tools" className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-800 shadow-sm transition-all hover:-translate-y-0.5 hover:bg-slate-50">
          Buka semua tools
          <ArrowRightIcon className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}
