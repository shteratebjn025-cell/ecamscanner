'use client';
import { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { getSupabaseClient } from '@/lib/supabase/client';

function configured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
  return url.length > 0 && key.length > 0 && !url.includes('your-project-id');
}

/** Pengguna Google yang sedang login, atau null (termasuk sesi anonim lama dan Supabase belum dikonfigurasi). */
export function useSessionUser(): User | null {
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    if (!configured()) return;
    const sb = getSupabaseClient();
    let active = true;
    const apply = (u: User | null | undefined) => { if (active) setUser(u && !u.is_anonymous ? u : null); };
    sb.auth.getSession().then(({ data }) => apply(data.session?.user));
    const { data: sub } = sb.auth.onAuthStateChange((_e, session) => apply(session?.user));
    return () => { active = false; sub.subscription.unsubscribe(); };
  }, []);

  return user;
}
