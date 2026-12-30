'use client';
import type { CSSProperties } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { TOOLS } from '@/components/tools/registry';

/** Grid of every PDF tool; each tile opens that tool directly on /tools. */
export default function DashboardTools() {
  return (
    <section className="anim-in px-4 pb-4" style={{ '--i': 4 } as CSSProperties} aria-label="Semua tools PDF">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-bold text-gray-900 text-base">Semua Tools PDF</h2>
        <Link href="/tools" className="flex items-center text-blue-600 text-xs font-medium">
          Lihat semua <ChevronRight size={14} />
        </Link>
      </div>
      <div className="grid grid-cols-3 gap-2.5">
        {TOOLS.map((tool, i) => {
          const Icon = tool.icon;
          return (
            <Link
              key={tool.id}
              href={`/tools?tool=${tool.id}`}
              style={{ '--i': i + 5 } as CSSProperties}
              className="anim-in lift relative bg-white rounded-2xl border border-gray-100 shadow-sm p-3 flex flex-col items-center gap-2 text-center"
            >
              {tool.isNew && (
                <span className="pop-in absolute top-1.5 right-1.5 text-[9px] font-semibold bg-blue-100 text-blue-700 rounded px-1 py-0.5">
                  BARU
                </span>
              )}
              <div className={`${tool.color} lift-icon p-2.5 rounded-xl`}>
                <Icon size={20} />
              </div>
              <span className="text-[11px] font-medium text-gray-800 leading-tight">{tool.label}</span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
