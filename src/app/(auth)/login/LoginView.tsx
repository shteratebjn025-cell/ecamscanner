'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ScanLine, Cloud, Users, ShieldCheck } from 'lucide-react';
import { safeNextPath, useAuth } from '@/components/auth/AuthProvider';
import GoogleButton from '@/components/auth/GoogleButton';

export default function LoginView() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get('next'));
  const failed = params.get('error');
  const { user, loading } = useAuth();

  useEffect(() => {
    if (!loading && user) router.replace(next);
  }, [loading, user, next, router]);

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <Link href="/" className="mb-8 flex items-center justify-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-linear-to-br from-brand-600 to-blue-500 text-white shadow-md shadow-blue-500/25">
            <ScanLine size={24} />
          </span>
          <span className="font-display text-xl font-bold tracking-tight text-slate-900">ECamScanner</span>
        </Link>

        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-soft">
          <h1 className="font-display text-xl font-extrabold text-slate-900">Masuk ke ECamScanner</h1>
          <p className="mt-1 text-sm text-slate-600">
            Login bersifat opsional. Scan dan ekspor PDF tetap bisa dipakai tanpa akun.
          </p>

          {failed && (
            <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              Login gagal: {failed}
            </p>
          )}

          <div className="mt-5">
            <GoogleButton next={next} />
          </div>

          <ul className="mt-6 space-y-3 text-xs text-slate-600">
            <li className="flex items-start gap-2.5">
              <Cloud size={16} className="mt-0.5 shrink-0 text-brand-600" />
              Cadangan dokumen ke cloud, terisolasi per workspace.
            </li>
            <li className="flex items-start gap-2.5">
              <Users size={16} className="mt-0.5 shrink-0 text-brand-600" />
              Buat workspace tim dan bagikan dokumen dengan anggota.
            </li>
            <li className="flex items-start gap-2.5">
              <ShieldCheck size={16} className="mt-0.5 shrink-0 text-brand-600" />
              Kami hanya membaca nama, email, dan foto profil Google Anda.
            </li>
          </ul>
        </div>

        <p className="mt-6 text-center text-sm">
          <Link href="/app" className="font-medium text-brand-600 hover:text-brand-700">
            Lanjut tanpa login →
          </Link>
        </p>
      </div>
    </main>
  );
}
