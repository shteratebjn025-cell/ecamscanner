import { createClient, type User } from '@supabase/supabase-js';
import type { Database } from './types';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

/** Singleton browser client — memelihara sesi auth (termasuk Anonymous Auth) di localStorage. */
export function createBrowserClient() {
  return createClient<Database>(supabaseUrl, supabaseKey, {
    auth: {
      persistSession:     true,
      autoRefreshToken:   true,
      detectSessionInUrl: true,
    },
  });
}

let _client: ReturnType<typeof createBrowserClient> | null = null;
let _authInitPromise: Promise<User> | null = null;

export function getSupabaseClient() {
  if (!_client) _client = createBrowserClient();
  return _client;
}

/**
 * Pastikan terdapat sesi pengguna Supabase yang terautentikasi (`auth.uid()`).
 *
 * - Jika pengguna sudah memiliki sesi (reguler maupun anonim), kembalikan `session.user`.
 * - Jika belum ada sesi, jalankan `signInAnonymously()` secara transparan sehingga
 *   pengguna tetap dapat memakai aplikasi tanpa wajib registrasi manual, sambil
 *   tetap dilindungi oleh RLS `auth.uid() = user_id` dan private Storage bucket.
 */
export async function ensureSupabaseUser(): Promise<User> {
  const supabase = getSupabaseClient();

  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();

  if (!sessionError && session?.user) {
    return session.user;
  }

  if (_authInitPromise) {
    return _authInitPromise;
  }

  _authInitPromise = (async () => {
    try {
      const { data, error } = await supabase.auth.signInAnonymously();
      if (error || !data.user) {
        throw new Error(
          error?.message
            ? `Autentikasi anonim Supabase gagal (${error.message}). Pastikan "Anonymous Sign-Ins" aktif di Supabase Dashboard.`
            : 'Gagal membuat sesi anonim Supabase.',
        );
      }
      return data.user;
    } finally {
      _authInitPromise = null;
    }
  })();

  return _authInitPromise;
}
