'use client';

import { useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { safeNextPath } from '@/components/auth/AuthProvider';
import { getSupabaseClient } from '@/lib/supabase/client';

/**
 * Tujuan redirect OAuth Google. Klien Supabase (PKCE, detectSessionInUrl) menukar `?code=`
 * menjadi sesi saat diinisialisasi; `getSession()` menunggu proses itu selesai.
 */
export default function CallbackView() {
  const router = useRouter();
  const params = useSearchParams();
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;

    const next = safeNextPath(params.get('next'));
    const providerError = params.get('error_description') ?? params.get('error');
    if (providerError) {
      router.replace(`/login?error=${encodeURIComponent(providerError)}`);
      return;
    }

    getSupabaseClient()
      .auth.getSession()
      .then(({ data, error }) => {
        const user = data.session?.user;
        if (error || !user || user.is_anonymous) {
          router.replace(`/login?error=${encodeURIComponent(error?.message ?? 'Sesi tidak ditemukan')}`);
          return;
        }
        router.replace(next);
      });
  }, [params, router]);

  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-50">
      <div className="flex flex-col items-center gap-3">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-brand-600 border-t-transparent" />
        <p className="text-sm text-slate-500">Menyelesaikan login…</p>
      </div>
    </main>
  );
}
