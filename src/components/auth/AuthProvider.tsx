'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { User } from '@supabase/supabase-js';
import { isSupabaseConfigured } from '@/lib/storage/documents';
import { getSupabaseClient } from '@/lib/supabase/client';
import {
  invalidateOrgCache,
  listMyOrganizations,
  pickActiveOrg,
  setStoredActiveOrgId,
  type Organization,
} from '@/lib/tenant/organizations';

interface AuthContextValue {
  /** Supabase env terisi. Jika false, aplikasi berjalan lokal saja. */
  configured: boolean;
  /** Sesi + daftar workspace sedang dimuat. */
  loading: boolean;
  user: User | null;
  orgs: Organization[];
  activeOrg: Organization | null;
  orgError: string | null;
  switchOrg: (orgId: string) => void;
  refreshOrgs: () => Promise<void>;
  signInWithGoogle: (next?: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Hanya path internal yang diizinkan sebagai tujuan setelah login (cegah open redirect). */
export function safeNextPath(next: string | null | undefined, fallback = '/app'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  return next;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured();
  const [user, setUser] = useState<User | null>(null);
  const [sessionLoading, setSessionLoading] = useState(configured);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [orgsLoading, setOrgsLoading] = useState(false);
  const [orgError, setOrgError] = useState<string | null>(null);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);

  // Sesi Supabase. Sesi anonim lama dianggap belum login.
  useEffect(() => {
    if (!configured) return;
    const sb = getSupabaseClient();
    let active = true;

    sb.auth.getSession().then(({ data }) => {
      if (!active) return;
      const u = data.session?.user ?? null;
      setUser(u && !u.is_anonymous ? u : null);
      setSessionLoading(false);
    });

    // Callback tidak boleh memanggil API Supabase secara sinkron (deadlock); hanya set state.
    const { data: sub } = sb.auth.onAuthStateChange((_event, session) => {
      const u = session?.user ?? null;
      setUser(u && !u.is_anonymous ? u : null);
      setSessionLoading(false);
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [configured]);

  const userId = user?.id ?? null;

  const loadOrgs = useCallback(async () => {
    if (!userId) return;
    setOrgsLoading(true);
    setOrgError(null);
    try {
      const list = await listMyOrganizations(true);
      setOrgs(list);
      setActiveOrgId(pickActiveOrg(userId, list)?.id ?? null);
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'Gagal memuat workspace.');
    } finally {
      setOrgsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      invalidateOrgCache();
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOrgs([]);
      setActiveOrgId(null);
      setOrgError(null);
      return;
    }
    void loadOrgs();
  }, [userId, loadOrgs]);

  const switchOrg = useCallback(
    (orgId: string) => {
      if (!userId || !orgs.some((o) => o.id === orgId)) return;
      setStoredActiveOrgId(userId, orgId);
      setActiveOrgId(orgId);
    },
    [userId, orgs],
  );

  const signInWithGoogle = useCallback(async (next = '/app') => {
    const sb = getSupabaseClient();
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNextPath(next))}`;
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo, queryParams: { prompt: 'select_account' } },
    });
    if (error) throw error;
  }, []);

  const signOut = useCallback(async () => {
    await getSupabaseClient().auth.signOut();
    invalidateOrgCache();
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      configured,
      loading: sessionLoading || (!!userId && orgsLoading && orgs.length === 0),
      user,
      orgs,
      activeOrg: orgs.find((o) => o.id === activeOrgId) ?? null,
      orgError,
      switchOrg,
      refreshOrgs: loadOrgs,
      signInWithGoogle,
      signOut,
    }),
    [configured, sessionLoading, userId, orgsLoading, orgs, user, activeOrgId, orgError, switchOrg, loadOrgs, signInWithGoogle, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth harus dipakai di dalam <AuthProvider>.');
  return ctx;
}
