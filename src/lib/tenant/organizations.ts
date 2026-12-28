/**
 * Multi-tenant helpers (organizations / workspaces) di atas Supabase.
 * Skema + RLS: supabase/migrations/005_multi_tenant_organizations.sql
 *
 * Workspace aktif disimpan per pengguna di localStorage (`ecam_active_org:{userId}`) dan
 * selalu divalidasi terhadap keanggotaan sebenarnya sebelum dipakai untuk sinkronisasi.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { getSupabaseClient, ensureSupabaseUser } from '@/lib/supabase/client';

export type OrgRole = 'owner' | 'admin' | 'member';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  isPersonal: boolean;
  role: OrgRole;
}

export interface OrgMember {
  userId: string;
  role: OrgRole;
  email: string | null;
  fullName: string | null;
  avatarUrl: string | null;
}

const ACTIVE_KEY = (userId: string) => `ecam_active_org:${userId}`;
const CACHE_TTL_MS = 30_000;

let orgCache: { userId: string; at: number; orgs: Organization[] } | null = null;

export function invalidateOrgCache(): void {
  orgCache = null;
}

export async function listMyOrganizations(force = false): Promise<Organization[]> {
  const user = await ensureSupabaseUser();
  if (!force && orgCache && orgCache.userId === user.id && Date.now() - orgCache.at < CACHE_TTL_MS) {
    return orgCache.orgs;
  }

  const sb = getSupabaseClient() as any;
  const query = () =>
    sb
      .from('organization_members')
      .select('role, organizations(id, name, slug, is_personal)')
      .eq('user_id', user.id);

  let { data, error } = await query();
  if (error) throw error;

  // Akun lama / trigger gagal: buat workspace pribadi lalu ambil ulang.
  if (!data || data.length === 0) {
    const { error: rpcErr } = await sb.rpc('ensure_personal_workspace');
    if (rpcErr) throw rpcErr;
    ({ data, error } = await query());
    if (error) throw error;
  }

  const orgs: Organization[] = ((data ?? []) as any[])
    .filter((row) => row.organizations)
    .map((row) => ({
      id: row.organizations.id,
      name: row.organizations.name,
      slug: row.organizations.slug,
      isPersonal: row.organizations.is_personal,
      role: row.role as OrgRole,
    }))
    // Workspace pribadi dulu, lalu urut nama.
    .sort((a, b) => Number(b.isPersonal) - Number(a.isPersonal) || a.name.localeCompare(b.name));

  orgCache = { userId: user.id, at: Date.now(), orgs };
  return orgs;
}

export function getStoredActiveOrgId(userId: string): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(ACTIVE_KEY(userId));
}

export function setStoredActiveOrgId(userId: string, orgId: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(ACTIVE_KEY(userId), orgId);
}

/** Pilih workspace aktif: pilihan tersimpan jika masih anggota, jika tidak workspace pertama. */
export function pickActiveOrg(userId: string, orgs: Organization[]): Organization | null {
  if (orgs.length === 0) return null;
  const stored = getStoredActiveOrgId(userId);
  return orgs.find((o) => o.id === stored) ?? orgs[0];
}

/** ID workspace aktif untuk sinkronisasi cloud. Lempar error jika belum login / tidak punya workspace. */
export async function requireActiveOrgId(): Promise<string> {
  const user = await ensureSupabaseUser();
  const orgs = await listMyOrganizations();
  const active = pickActiveOrg(user.id, orgs);
  if (!active) throw new Error('Tidak ada workspace aktif untuk akun ini.');
  return active.id;
}

export async function createOrganization(name: string): Promise<string> {
  const sb = getSupabaseClient() as any;
  const { data, error } = await sb.rpc('create_organization', { p_name: name });
  if (error) throw error;
  invalidateOrgCache();
  return data as string;
}

export async function listOrgMembers(orgId: string): Promise<OrgMember[]> {
  const sb = getSupabaseClient() as any;
  const { data, error } = await sb.rpc('list_org_members', { p_org: orgId });
  if (error) throw error;
  return ((data ?? []) as any[]).map((m) => ({
    userId: m.user_id,
    role: m.role as OrgRole,
    email: m.email,
    fullName: m.full_name,
    avatarUrl: m.avatar_url,
  }));
}

export async function addMemberByEmail(orgId: string, email: string, role: 'admin' | 'member' = 'member'): Promise<void> {
  const sb = getSupabaseClient() as any;
  const { error } = await sb.rpc('add_member_by_email', { p_org: orgId, p_email: email, p_role: role });
  if (error) {
    if (error.message?.includes('user_not_found')) {
      throw new Error('Pengguna belum terdaftar. Minta dia masuk dengan Google ke ECamScanner terlebih dahulu.');
    }
    if (error.message?.includes('personal_workspace')) {
      throw new Error('Workspace pribadi tidak bisa memiliki anggota. Buat organisasi baru.');
    }
    if (error.message?.includes('forbidden')) {
      throw new Error('Hanya owner atau admin yang dapat menambah anggota.');
    }
    throw error;
  }
}

export async function removeMember(orgId: string, userId: string): Promise<void> {
  const sb = getSupabaseClient() as any;
  const { error } = await sb
    .from('organization_members')
    .delete()
    .eq('org_id', orgId)
    .eq('user_id', userId);
  if (error) throw error;
  invalidateOrgCache();
}
