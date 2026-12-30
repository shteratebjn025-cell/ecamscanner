import { FileStack, HardDrive, Lock, ShieldCheck } from 'lucide-react';
import type { DocumentRecord } from '@/types';
import { estimateDocumentBytes } from '@/lib/documents/size';
import { formatBytes } from '@/lib/utils/format';

function Row({ icon: Icon, label, value, tone }: { icon: typeof Lock; label: string; value: string; tone: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tone}`}><Icon size={17} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-xs text-slate-500">{label}</p>
        <p className="truncate font-display text-base font-bold text-slate-900">{value}</p>
      </div>
    </div>
  );
}

/** Ringkasan dokumen lokal. Tanpa riwayat: tampilkan jaminan penyimpanan lokal. */
export default function StatsCard({ docs, loading }: { docs: DocumentRecord[]; loading: boolean }) {
  const shell = 'anim-in hidden flex-col justify-center gap-4 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm md:flex';
  const style = { '--i': 1 } as React.CSSProperties;

  if (loading) {
    return (
      <section className={shell} style={style} aria-busy="true">
        {[1, 2, 3].map((i) => <div key={i} className="h-10 animate-pulse rounded-xl bg-slate-100" />)}
      </section>
    );
  }

  if (docs.length === 0) {
    return (
      <section className={`${shell} items-center text-center`} style={style}>
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600"><ShieldCheck size={24} /></span>
        <div>
          <h2 className="font-display text-base font-bold text-slate-900">Penyimpanan Lokal</h2>
          <p className="mt-1 text-sm text-slate-500">100% aman. Dokumen hanya ada di perangkat Anda.</p>
        </div>
      </section>
    );
  }

  const now = new Date();
  const thisMonth = docs.filter((d) => {
    const c = new Date(d.createdAt);
    return c.getFullYear() === now.getFullYear() && c.getMonth() === now.getMonth();
  }).length;
  const pages = docs.reduce((n, d) => n + d.pageCount, 0);
  const bytes = docs.reduce((n, d) => n + estimateDocumentBytes(d), 0);

  return (
    <section className={shell} style={style}>
      <h2 className="font-display text-sm font-bold text-slate-900">Ringkasan Dokumen</h2>
      <Row icon={FileStack} label="Dokumen bulan ini" value={`${thisMonth} dari ${docs.length} tersimpan`} tone="bg-blue-50 text-blue-600" />
      <Row icon={HardDrive} label="Perkiraan ukuran" value={`${formatBytes(bytes)} · ${pages} hal.`} tone="bg-violet-50 text-violet-600" />
      <Row icon={Lock} label="Penyimpanan" value="Lokal, 100% aman" tone="bg-emerald-50 text-emerald-600" />
    </section>
  );
}
