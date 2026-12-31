'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Building2, Check, LogOut, Plus, UserMinus, UserPlus, UserRound } from 'lucide-react';
import Button from '@/components/ui/Button';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { useAuth } from './AuthProvider';
import GoogleButton from './GoogleButton';
import {
  addMemberByEmail,
  createOrganization,
  listOrgMembers,
  removeMember,
  setStoredActiveOrgId,
  type OrgMember,
} from '@/lib/tenant/organizations';

const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', member: 'Anggota' } as const;

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : 'Terjadi kesalahan.';
}

export default function AccountSection() {
  const { configured, loading, user, orgs, activeOrg, orgError, switchOrg, refreshOrgs, signOut } = useAuth();

  const [members, setMembers] = useState<OrgMember[]>([]);
  const [newOrgName, setNewOrgName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pendingRemove, setPendingRemove] = useState<OrgMember | null>(null);

  const activeId = activeOrg?.id ?? null;
  const canManage = activeOrg?.role === 'owner' || activeOrg?.role === 'admin';

  const loadMembers = useCallback(async () => {
    if (!activeId) return setMembers([]);
    try {
      setMembers(await listOrgMembers(activeId));
    } catch (err) {
      setMessage({ type: 'err', text: errMsg(err) });
    }
  }, [activeId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadMembers();
  }, [loadMembers]);

  const run = async (fn: () => Promise<void>, okText?: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      if (okText) setMessage({ type: 'ok', text: okText });
    } catch (err) {
      setMessage({ type: 'err', text: errMsg(err) });
    } finally {
      setBusy(false);
    }
  };

  const onCreateOrg = (e: FormEvent) => {
    e.preventDefault();
    const name = newOrgName.trim();
    if (!name || !user) return;
    void run(async () => {
      const id = await createOrganization(name);
      setStoredActiveOrgId(user.id, id);
      setNewOrgName('');
      await refreshOrgs();
    }, 'Organisasi dibuat.');
  };

  const onInvite = (e: FormEvent) => {
    e.preventDefault();
    const email = inviteEmail.trim();
    if (!email || !activeId) return;
    void run(async () => {
      await addMemberByEmail(activeId, email);
      setInviteEmail('');
      await loadMembers();
    }, 'Anggota ditambahkan.');
  };

  const executeRemove = (m: OrgMember) => {
    if (!activeId) return;
    const self = m.userId === user?.id;
    void run(async () => {
      await removeMember(activeId, m.userId);
      if (self) await refreshOrgs();
      else await loadMembers();
    });
    setPendingRemove(null);
  };

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-100 flex items-center gap-2">
        <UserRound size={16} className="text-blue-600" />
        <h2 className="font-semibold text-gray-900 text-sm">Akun &amp; Workspace</h2>
      </div>

      {!configured ? (
        <p className="px-4 py-3 text-xs text-gray-500 leading-relaxed">
          Login Google dan workspace aktif setelah <code className="bg-gray-100 px-1 rounded">NEXT_PUBLIC_SUPABASE_URL</code> dan{' '}
          <code className="bg-gray-100 px-1 rounded">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> diisi.
        </p>
      ) : loading ? (
        <p className="px-4 py-3 text-xs text-gray-500">Memuat akun…</p>
      ) : !user ? (
        <div className="px-4 py-4 space-y-3">
          <p className="text-xs text-gray-500 leading-relaxed">
            Masuk untuk mencadangkan dokumen ke cloud dan memakai workspace tim. Tanpa login, dokumen tetap tersimpan di perangkat ini.
          </p>
          <GoogleButton next="/settings" />
        </div>
      ) : (
        <div className="divide-y divide-gray-100">
          {/* Profil */}
          <div className="flex items-center gap-3 px-4 py-3">
            {typeof user.user_metadata?.avatar_url === 'string' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={user.user_metadata.avatar_url} alt="" referrerPolicy="no-referrer" className="h-9 w-9 rounded-full" />
            ) : (
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-blue-100 text-blue-700 text-sm font-bold">
                {(user.email ?? '?').charAt(0).toUpperCase()}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-gray-900">
                {(user.user_metadata?.full_name as string | undefined) ?? user.email}
              </p>
              <p className="truncate text-xs text-gray-500">{user.email}</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => void signOut()}>
              <LogOut size={14} /> Keluar
            </Button>
          </div>

          {/* Workspace */}
          <div className="px-4 py-3 space-y-2">
            <p className="flex items-center gap-1.5 text-xs font-medium text-gray-500">
              <Building2 size={13} /> Workspace aktif (dipakai untuk sinkronisasi cloud)
            </p>
            {orgError && <p className="text-xs text-red-600">{orgError}</p>}
            <ul className="space-y-1.5">
              {orgs.map((o) => {
                const selected = o.id === activeId;
                return (
                  <li key={o.id}>
                    <button
                      type="button"
                      onClick={() => switchOrg(o.id)}
                      className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-sm transition ${
                        selected ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-gray-200 text-gray-700 hover:bg-gray-50'
                      }`}
                    >
                      <span className="truncate">
                        {o.name}
                        <span className="ml-2 text-[11px] text-gray-400">{o.isPersonal ? 'Pribadi' : ROLE_LABEL[o.role]}</span>
                      </span>
                      {selected && <Check size={16} className="shrink-0 text-blue-600" />}
                    </button>
                  </li>
                );
              })}
            </ul>

            <form onSubmit={onCreateOrg} className="flex gap-2 pt-1">
              <input
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                maxLength={80}
                placeholder="Nama organisasi baru"
                aria-label="Nama organisasi baru"
                className="min-w-0 flex-1 rounded-xl border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
              <Button type="submit" size="md" variant="secondary" disabled={busy || !newOrgName.trim()}>
                <Plus size={15} /> Buat
              </Button>
            </form>
          </div>

          {/* Anggota */}
          {activeOrg && (
            <div className="px-4 py-3 space-y-2">
              <p className="text-xs font-medium text-gray-500">Anggota · {activeOrg.name}</p>
              <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
                {members.map((m) => {
                  const canRemove = m.role !== 'owner' && (canManage || m.userId === user.id) && !activeOrg.isPersonal;
                  return (
                    <li key={m.userId} className="flex items-center gap-2 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-gray-800">{m.fullName ?? m.email ?? m.userId.slice(0, 8)}</p>
                        <p className="truncate text-[11px] text-gray-400">{m.email} · {ROLE_LABEL[m.role]}</p>
                      </div>
                      {canRemove && (
                        <button
                          type="button"
                          onClick={() => setPendingRemove(m)}
                          disabled={busy}
                          aria-label={m.userId === user.id ? 'Keluar dari organisasi' : `Hapus ${m.email ?? 'anggota'}`}
                          className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                        >
                          <UserMinus size={16} />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>

              {canManage && !activeOrg.isPersonal && (
                <form onSubmit={onInvite} className="flex gap-2">
                  <input
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="email@anggota.com"
                    aria-label="Email anggota"
                    className="min-w-0 flex-1 rounded-xl border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
                  />
                  <Button type="submit" size="md" variant="secondary" disabled={busy || !inviteEmail.trim()}>
                    <UserPlus size={15} /> Tambah
                  </Button>
                </form>
              )}
              {activeOrg.isPersonal && (
                <p className="text-[11px] text-gray-400">Workspace pribadi tidak bisa memiliki anggota. Buat organisasi untuk kerja tim.</p>
              )}
            </div>
          )}

          {message && (
            <p role="status" className={`px-4 py-2 text-xs ${message.type === 'ok' ? 'text-green-600' : 'text-red-600'}`}>
              {message.text}
            </p>
          )}
        </div>
      )}

      {/* Konfirmasi hapus / keluar anggota */}
      {pendingRemove && (
        <ConfirmModal
          open
          title={pendingRemove.userId === user?.id ? 'Keluar dari Organisasi' : 'Hapus Anggota'}
          message={
            pendingRemove.userId === user?.id
              ? 'Anda akan keluar dari organisasi ini. Anda harus diundang ulang untuk bergabung kembali.'
              : `Hapus ${pendingRemove.email ?? 'anggota ini'} dari organisasi? Mereka tidak akan bisa mengakses workspace ini.`
          }
          confirmLabel={pendingRemove.userId === user?.id ? 'Ya, Keluar' : 'Ya, Hapus'}
          cancelLabel="Batal"
          variant="danger"
          onConfirm={() => executeRemove(pendingRemove)}
          onCancel={() => setPendingRemove(null)}
        />
      )}
    </div>
  );
}
