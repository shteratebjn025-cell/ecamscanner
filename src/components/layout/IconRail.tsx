'use client';
import { usePathname } from 'next/navigation';
import Logo from './Logo';
import { RailLink } from './NavLink';
import { MAIN_NAV, NAV_SETTINGS, isNavActive } from './nav';

/** Rail ikon ramping untuk tablet (768–1023px). */
export default function IconRail() {
  const pathname = usePathname();
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-20 flex-col items-center border-r border-slate-200/80 bg-white md:flex lg:hidden" aria-label="Navigasi utama">
      <div className="flex h-16 items-center">
        <Logo compact />
      </div>
      <nav className="flex flex-1 flex-col items-center gap-1.5 py-3">
        {MAIN_NAV.map((item) => (
          <RailLink key={item.href} item={item} active={isNavActive(pathname, item.href)} />
        ))}
      </nav>
      <div className="pb-4">
        <RailLink item={NAV_SETTINGS} active={isNavActive(pathname, NAV_SETTINGS.href)} />
      </div>
    </aside>
  );
}
