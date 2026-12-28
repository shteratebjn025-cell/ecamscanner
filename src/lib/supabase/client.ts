import { createClient, type User } from '@supabase/supabase-js';
import type { Database } from './types';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

/** Singleton browser client — memelihara sesi auth (Google OAuth + PKCE) di localStorage. */
export function createBrowserClient() {
  return createClient<Database>(supabaseUrl, supabaseKey, {
    auth: {
      persistSession:     true,
      autoRefreshToken:   true,
      detectSessionInUrl: true,
      flowType:           'pkce',
    },
  });
}

let _client: ReturnType<typeof createBrowserClient> | null = null;

export function getSupabaseClient() {
  if (!_client) _client = createBrowserClient();
  return _client;
}

export class AuthRequiredError extends Error {
  constructor() {
    super('Masuk dengan Google untuk memakai sinkronisasi cloud.');
    this.name = 'AuthRequiredError';
  }
}

/**
 * Kembalikan pengguna yang sudah login (bukan anonim) atau lempar `AuthRequiredError`.
 *
 * Aplikasi multi-tenant: data cloud selalu milik sebuah organisasi, dan hanya akun Google
 * yang mendapat workspace. Sesi anonim lama diperlakukan sebagai belum login.
 */
export async function ensureSupabaseUser(): Promise<User> {
  const supabase = getSupabaseClient();
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();

  const user = session?.user;
  if (error || !user || user.is_anonymous) throw new AuthRequiredError();
  return user;
}
