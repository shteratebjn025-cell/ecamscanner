'use client';
import Link from 'next/link';
import { Bell, Search } from 'lucide-react';
import Logo from './Logo';
import SearchBox from './SearchBox';
import UserAvatar from './UserAvatar';

/** Top bar tablet/desktop: pencarian di kiri, notifikasi dan avatar di kanan. */
export function TopBar() {
  return (
    <header className="sticky top-0 z-30 hidden h-16 items-center gap-4 border-b border-slate-200/70 bg-white/80 px-6 backdrop-blur md:flex">
      <SearchBox className="w-full max-w-md flex-1" />
      <div className="ml-auto flex items-center gap-3">
        <button
          type="button"
          aria-label="Notifikasi"
          title="Belum ada notifikasi"
          className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
        >
          <Bell size={19} />
        </button>
        <UserAvatar />
      </div>
    </header>
  );
}

/** Header ringkas mobile: logo, cari, avatar. */
export function MobileHeader() {
  return (
    <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200/70 bg-white/85 px-4 pb-3 pt-3 backdrop-blur md:hidden">
      <Logo subtitle="Free · No Watermark" />
      <div className="flex items-center gap-2">
        <Link href="/documents" aria-label="Cari dokumen" className="flex h-9 w-9 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100 active:scale-95">
          <Search size={19} />
        </Link>
        <UserAvatar />
      </div>
    </header>
  );
}
