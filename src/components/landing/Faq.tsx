'use client';

import { useState } from 'react';
import { ChevronDownIcon } from './icons';

export interface FaqItem {
  q: string;
  a: string;
}

export default function Faq({ items }: { items: FaqItem[] }) {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <div className="space-y-3">
      {items.map((item, i) => {
        const isOpen = open === i;
        return (
          <div key={item.q} className={`accordion-item overflow-hidden rounded-2xl border border-slate-200/80 bg-[#F8FAFC] ${isOpen ? 'open' : ''}`}>
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : i)}
              className="flex w-full items-center justify-between gap-4 px-6 py-4 text-left"
            >
              <span className="font-display text-sm font-bold text-slate-900 sm:text-base">{item.q}</span>
              <ChevronDownIcon className="accordion-icon h-5 w-5 shrink-0 text-slate-500" />
            </button>
            <div className="accordion-content">
              <div className="accordion-inner px-6 text-sm leading-relaxed text-slate-600">
                <p className="pb-5">{item.a}</p>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
