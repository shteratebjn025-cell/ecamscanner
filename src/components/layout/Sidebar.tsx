'use client';
import { usePathname } from 'next/navigation';
import { Lock } from 'lucide-react';
import Logo from './Logo';
import { SidebarLink } from './NavLink';
import { MAIN_NAV, NAV_SETTINGS, isNavActive } from './nav';

/** Sidebar penuh, tampil mulai 1024px. */
export default function Sidebar() {
  const pathname = usePathname();
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-slate-200/80 bg-white lg:flex" aria-label="Navigasi utama">
      <div className="flex h-16 items-center px-5">
        <Logo subtitle="v2.0 · Free" />
      </div>
      <nav className="flex-1 space-y-1 px-3 py-4">
        {MAIN_NAV.map((item) => (
          <SidebarLink key={item.href} item={item} active={isNavActive(pathname, item.href)} />
        ))}
      </nav>
      <div className="space-y-3 px-3 pb-4">
        <div className="flex items-center gap-2 rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
          <Lock size={14} className="shrink-0" />
          100% Lokal &amp; Aman
        </div>
        <SidebarLink item={NAV_SETTINGS} active={isNavActive(pathname, NAV_SETTINGS.href)} />
      </div>
    </aside>
  );
}
