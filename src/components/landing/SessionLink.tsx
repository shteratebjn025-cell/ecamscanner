'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRightIcon } from '@/components/landing/icons';
import { useSessionUser } from './useSessionUser';

interface SessionLinkProps {
  className?: string;
  href: string;
  /** Tujuan saat sudah login (default sama dengan href). */
  memberHref?: string;
  guest: ReactNode;
  member: ReactNode;
}

/** Link yang isi dan tujuannya berubah setelah pengguna login. */
export function SessionLink({ className, href, memberHref, guest, member }: SessionLinkProps) {
  const user = useSessionUser();
  return (
    <Link href={user ? (memberHref ?? href) : href} className={className}>
      {user ? member : guest}
    </Link>
  );
}

/** Aksi di navbar: Masuk + Mulai Scan untuk tamu, avatar + Buka Dashboard untuk yang sudah login. */
export function NavActions() {
  const user = useSessionUser();
  const meta = (user?.user_metadata ?? {}) as { full_name?: string; name?: string; avatar_url?: string; picture?: string };
  const name = meta.full_name ?? meta.name ?? user?.email ?? '';
  const photo = meta.avatar_url ?? meta.picture;

  return (
    <div className="flex items-center gap-2 sm:gap-3">
      {user ? (
        <Link href="/settings" aria-label={`Akun ${name}`} title={name} className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full border border-slate-200 bg-blue-600 text-sm font-bold text-white transition-transform hover:scale-105">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photo} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
          ) : (
            (name[0] ?? '?').toUpperCase()
          )}
        </Link>
      ) : (
        <Link href="/login" className="hidden rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:text-brand-600 sm:inline-flex">
          Masuk
        </Link>
      )}
      <Link href="/app" className="btn-shimmer inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-500/25 transition-all hover:-translate-y-0.5 hover:bg-brand-700 sm:px-5">
        <span>{user ? 'Buka Dashboard' : 'Mulai Scan Gratis'}</span>
        <ArrowRightIcon className="hidden h-4 w-4 sm:block" />
      </Link>
    </div>
  );
}
