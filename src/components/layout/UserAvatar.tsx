'use client';
import Link from 'next/link';
import { UserRound } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';

/** Avatar akun: inisial/foto Google jika sudah login, ikon umum jika belum. Menuju Pengaturan. */
export default function UserAvatar() {
  const { user } = useAuth();
  const meta = (user?.user_metadata ?? {}) as { full_name?: string; name?: string; avatar_url?: string; picture?: string };
  const name = meta.full_name ?? meta.name ?? user?.email ?? '';
  const photo = meta.avatar_url ?? meta.picture;
  return (
    <Link
      href="/settings"
      aria-label={user ? `Akun ${name}` : 'Masuk atau buka pengaturan'}
      title={user ? name : 'Masuk / Pengaturan'}
      className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-slate-200 bg-slate-100 text-sm font-bold text-slate-600 transition-transform hover:scale-105 active:scale-95"
    >
      {user ? (
        photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
        ) : (
          <span className="bg-blue-600 flex h-full w-full items-center justify-center text-white">{(name[0] ?? '?').toUpperCase()}</span>
        )
      ) : (
        <UserRound size={18} />
      )}
    </Link>
  );
}
