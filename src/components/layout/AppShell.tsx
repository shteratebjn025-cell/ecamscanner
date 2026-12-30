import { type ReactNode } from 'react';
import { cn } from '@/lib/utils/cn';
import BottomNav from './BottomNav';
import IconRail from './IconRail';
import Sidebar from './Sidebar';
import { MobileHeader, TopBar } from './TopBar';

interface AppShellProps {
  children: ReactNode;
  hideNav?: boolean;
  /** Tampilkan header ringkas (logo, cari, avatar) di mobile. Halaman lain punya header sendiri. */
  mobileHeader?: boolean;
  /** Konten selebar max-w-6xl (dashboard). Default max-w-3xl untuk halaman daftar/form. */
  wide?: boolean;
}

/**
 * Kerangka aplikasi responsif:
 * <768px bottom bar, 768–1023px icon rail, ≥1024px sidebar penuh.
 */
export default function AppShell({ children, hideNav = false, mobileHeader = false, wide = false }: AppShellProps) {
  return (
    <div className="app-bg min-h-screen">
      {!hideNav && (
        <>
          <Sidebar />
          <IconRail />
        </>
      )}
      <div className={cn('flex min-h-screen min-w-0 flex-col', !hideNav && 'md:pl-20 lg:pl-64')}>
        {!hideNav && <TopBar />}
        {!hideNav && mobileHeader && <MobileHeader />}
        <main className={cn('mx-auto w-full min-w-0 flex-1', wide ? 'max-w-6xl' : 'max-w-3xl', !hideNav && 'pb-24 md:pb-10')}>
          {children}
        </main>
      </div>
      {!hideNav && <BottomNav />}
    </div>
  );
}
