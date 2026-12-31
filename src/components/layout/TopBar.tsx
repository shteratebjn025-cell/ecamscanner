'use client';
import { useState } from 'react';
import { Search, X } from 'lucide-react';
import Logo from './Logo';
import SearchBox from './SearchBox';
import UserAvatar from './UserAvatar';

/** Top bar tablet/desktop: pencarian di kiri, avatar di kanan. */
export function TopBar() {
  return (
    <header className="sticky top-0 z-30 hidden h-16 items-center gap-4 border-b border-slate-200/70 bg-white/80 px-6 backdrop-blur md:flex">
      <SearchBox className="w-full max-w-md flex-1" />
      <div className="ml-auto flex items-center gap-3">
        <UserAvatar />
      </div>
    </header>
  );
}

/** Header ringkas mobile: logo, cari, avatar. */
export function MobileHeader() {
  const [searchOpen, setSearchOpen] = useState(false);

  return (
    <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200/70 bg-white/85 px-4 pb-3 pt-3 backdrop-blur md:hidden">
      {searchOpen ? (
        <>
          <SearchBox className="min-w-0 flex-1" />
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            aria-label="Tutup pencarian"
            className="ml-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100 active:scale-95"
          >
            <X size={19} />
          </button>
        </>
      ) : (
        <>
          <Logo subtitle="Free · No Watermark" />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Cari dokumen atau tool PDF"
              className="flex h-9 w-9 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100 active:scale-95"
            >
              <Search size={19} />
            </button>
            <UserAvatar />
          </div>
        </>
      )}
    </header>
  );
}
