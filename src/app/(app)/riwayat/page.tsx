'use client';
import Link from 'next/link';
import { ChevronRight, FileText, History } from 'lucide-react';
import AppShell from '@/components/layout/AppShell';
import { useDocuments } from '@/hooks/useDocuments';
import { estimateDocumentBytes } from '@/lib/documents/size';
import { formatBytes } from '@/lib/utils/format';
import type { DocumentRecord } from '@/types';

function dayLabel(ms: number): string {
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(new Date()) - startOfDay(new Date(ms))) / 86_400_000);
  if (diffDays <= 0) return 'Hari ini';
  if (diffDays === 1) return 'Kemarin';
  if (diffDays < 7) return 'Minggu ini';
  return new Date(ms).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
}

function group(docs: DocumentRecord[]): Array<{ label: string; items: DocumentRecord[] }> {
  const sorted = [...docs].sort((a, b) => b.createdAt - a.createdAt);
  const groups: Array<{ label: string; items: DocumentRecord[] }> = [];
  for (const d of sorted) {
    const label = dayLabel(d.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(d);
    else groups.push({ label, items: [d] });
  }
  return groups;
}

export default function RiwayatPage() {
  const { docs, loading } = useDocuments();
  const groups = group(docs);

  return (
    <AppShell>
      <header className="sticky top-0 z-10 border-b border-slate-200/70 bg-white/85 px-4 py-4 backdrop-blur safe-area-pt">
        <h1 className="font-display text-lg font-bold text-slate-900">Riwayat Scan</h1>
        <p className="text-xs text-slate-500">Dokumen yang pernah Anda scan, dari yang terbaru.</p>
      </header>
      <div className="space-y-6 p-4">
        {loading ? (
          <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-16 animate-pulse rounded-2xl bg-slate-100" />)}</div>
        ) : groups.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-12 text-center">
            <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600"><History size={26} /></span>
            <p className="font-display text-base font-bold text-slate-900">Belum ada riwayat</p>
            <p className="mt-1 text-sm text-slate-500">Scan pertama Anda akan tercatat di sini.</p>
            <Link href="/app" className="mt-4 inline-flex rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700">Ke Beranda</Link>
          </div>
        ) : (
          groups.map((g) => (
            <section key={g.label} className="anim-in">
              <h2 className="mb-2 px-1 text-xs font-bold uppercase tracking-wider text-slate-500">{g.label}</h2>
              <div className="space-y-2">
                {g.items.map((doc) => (
                  <Link
                    key={doc.id}
                    href={`/documents?doc=${encodeURIComponent(doc.id)}`}
                    className="lift flex items-center gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 shadow-sm"
                  >
                    {doc.thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={doc.thumbnail} alt="" className="h-14 w-12 shrink-0 rounded-lg bg-slate-100 object-cover" />
                    ) : (
                      <span className="flex h-14 w-12 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400"><FileText size={20} /></span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-900">{doc.name}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {doc.pageCount} hal. · {formatBytes(estimateDocumentBytes(doc))} ·{' '}
                        {new Date(doc.createdAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                      </p>
                    </div>
                    <ChevronRight size={16} className="shrink-0 text-slate-400" />
                  </Link>
                ))}
              </div>
            </section>
          ))
        )}
      </div>
    </AppShell>
  );
}
