import Link from 'next/link';
import { ScanLine } from 'lucide-react';

export default function Logo({ subtitle, compact = false }: { subtitle?: string; compact?: boolean }) {
  return (
    <Link href="/" className="group flex items-center gap-2.5" aria-label="ECamScanner, ke halaman utama" title="Ke halaman utama">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-brand-600 to-blue-500 shadow-md shadow-blue-500/25 transition-transform group-hover:scale-105">
        <ScanLine size={19} className="text-white" />
      </span>
      {!compact && (
        <span className="flex flex-col leading-none">
          <span className="font-display text-base font-bold tracking-tight text-slate-900">ECamScanner</span>
          {subtitle && <span className="mt-1 text-[11px] font-medium text-slate-500">{subtitle}</span>}
        </span>
      )}
    </Link>
  );
}
