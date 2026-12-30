'use client';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { FileText, Search } from 'lucide-react';
import { TOOL_META } from '@/components/tools/meta';
import { cn } from '@/lib/utils/cn';

/** Pencarian global: saran tool PDF + pencarian dokumen. Fokus dengan ⌘K / Ctrl+K. */
export default function SearchBox({ className }: { className?: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const term = q.trim().toLowerCase();
  const tools = useMemo(
    () => (term ? TOOL_META.filter((t) => t.label.toLowerCase().includes(term) || t.short.toLowerCase().includes(term)).slice(0, 5) : []),
    [term],
  );

  function go(href: string) {
    setOpen(false);
    setQ('');
    inputRef.current?.blur();
    router.push(href);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (term) go(`/documents?q=${encodeURIComponent(q.trim())}`);
  }

  return (
    <form onSubmit={submit} role="search" className={cn('relative', className)}>
      <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
      <input
        ref={inputRef}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => { if (e.key === 'Escape') { setQ(''); inputRef.current?.blur(); } }}
        type="search"
        aria-label="Cari dokumen atau tool PDF"
        placeholder="Cari dokumen atau tool PDF..."
        className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-14 text-sm text-slate-900 outline-none transition-all placeholder:text-slate-400 focus:border-blue-400 focus:bg-white focus:ring-4 focus:ring-blue-100 [&::-webkit-search-cancel-button]:hidden"
      />
      <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-400 sm:block">⌘K</kbd>
      {open && term && (
        <div
          // mousedown dicegah agar input tidak blur sebelum link diklik
          onMouseDown={(e) => e.preventDefault()}
          className="anim-in absolute left-0 right-0 top-12 z-50 overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-1.5 shadow-soft"
        >
          {tools.map((t) => {
            const Icon = t.icon;
            return (
              <button key={t.id} type="button" onClick={() => go(`/tools?tool=${t.id}`)} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-50">
                <span className={`${t.color} flex h-8 w-8 shrink-0 items-center justify-center rounded-lg`}><Icon size={16} /></span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-slate-900">{t.label}</span>
                  <span className="block truncate text-xs text-slate-500">{t.short}</span>
                </span>
              </button>
            );
          })}
          <button type="submit" className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-50">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600"><FileText size={16} /></span>
            <span className="truncate text-sm font-semibold text-slate-900">Cari “{q.trim()}” di dokumen</span>
          </button>
        </div>
      )}
    </form>
  );
}
