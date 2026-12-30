import Link from 'next/link';
import { cn } from '@/lib/utils/cn';
import type { NavItem } from './nav';

/** Pill menu sidebar desktop. */
export function SidebarLink({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-all duration-200',
        active
          ? 'bg-blue-600 text-white shadow-md shadow-blue-500/25'
          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
      )}
    >
      <Icon size={19} strokeWidth={active ? 2.4 : 1.9} />
      {item.longLabel}
    </Link>
  );
}

/** Ikon + label kecil untuk rail tablet. */
export function RailLink({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex w-16 flex-col items-center gap-1 rounded-xl py-2 text-[11px] font-semibold transition-all duration-200',
        active ? 'bg-blue-600 text-white shadow-md shadow-blue-500/25' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900',
      )}
    >
      <Icon size={20} strokeWidth={active ? 2.4 : 1.9} />
      {item.label}
    </Link>
  );
}
