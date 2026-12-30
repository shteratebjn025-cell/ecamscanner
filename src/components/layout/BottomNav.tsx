'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Camera } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { NAV_DOCS, NAV_HOME, NAV_SETTINGS, NAV_TOOLS, isNavActive, type NavItem } from './nav';
import { useScanAction } from './useScanAction';

function Tab({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'relative flex flex-col items-center justify-center gap-0.5 py-2 transition-all duration-200 active:scale-90',
        active ? 'text-blue-600' : 'text-slate-500',
      )}
    >
      {active && <span className="pop-in absolute top-0 h-0.5 w-8 rounded-full bg-blue-600" />}
      <Icon size={22} strokeWidth={active ? 2.5 : 1.8} className={cn('transition-transform duration-300', active && '-translate-y-0.5 scale-110')} />
      <span className="text-[10px] font-semibold">{item.label}</span>
    </Link>
  );
}

/** Bottom bar mobile (<768px) dengan tombol scan bulat di tengah. */
export default function BottomNav() {
  const pathname = usePathname();
  const scan = useScanAction();
  return (
    <nav className="safe-area-pb fixed inset-x-0 bottom-0 z-40 border-t border-slate-200/80 bg-white/90 backdrop-blur md:hidden" aria-label="Navigasi utama">
      <div className="grid grid-cols-5 items-end">
        <Tab item={NAV_HOME} active={isNavActive(pathname, NAV_HOME.href)} />
        <Tab item={NAV_DOCS} active={isNavActive(pathname, NAV_DOCS.href)} />
        <div className="flex justify-center">
          <button
            type="button"
            onClick={scan}
            aria-label="Scan dokumen dengan kamera"
            className="pulse-ring -mt-6 flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-white shadow-glow transition-all hover:bg-blue-700 active:scale-90"
          >
            <Camera size={24} />
          </button>
        </div>
        <Tab item={NAV_TOOLS} active={isNavActive(pathname, NAV_TOOLS.href)} />
        <Tab item={NAV_SETTINGS} active={isNavActive(pathname, NAV_SETTINGS.href)} />
      </div>
    </nav>
  );
}
