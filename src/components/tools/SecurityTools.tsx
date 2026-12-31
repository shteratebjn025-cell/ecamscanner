'use client';
import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import ToolWorkspace from './ToolWorkspace';
import { Note } from './ConvertTools';
import { PdfStatus, Segmented } from './fields';
import { PDF_ACCEPT, baseName, useSinglePdfTool } from './hooks';
import type { ToolProps } from './types';
import { callPdfWorker, workerOptions } from '@/lib/pdf/worker/client';
import { FULL_PERMISSIONS, DEFAULT_PERMISSIONS, type ProtectPermissions } from '@/lib/pdf/protect';

function PasswordInput({ label, value, onChange, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label className="text-sm font-medium text-gray-700 block mb-1">{label}</label>
      <div className="relative">
        <input
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete="new-password"
          className="w-full border border-gray-300 rounded-xl px-3 py-2 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
          aria-label={show ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
        >
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
    </div>
  );
}

type PermPreset = 'full' | 'readonly' | 'custom';

function permFromPreset(p: PermPreset): ProtectPermissions {
  if (p === 'full') return { ...FULL_PERMISSIONS };
  return { ...DEFAULT_PERMISSIONS };
}

export function ProtectPdfTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [userPw, setUserPw] = useState('');
  const [ownerPw, setOwnerPw] = useState('');
  const [preset, setPreset] = useState<PermPreset>('readonly');
  const [perms, setPerms] = useState<ProtectPermissions>({ ...DEFAULT_PERMISSIONS });

  function applyPreset(p: PermPreset) {
    setPreset(p);
    if (p !== 'custom') setPerms(permFromPreset(p));
  }

  const canRun = src.bytes !== null && (userPw.trim() !== '' || ownerPw.trim() !== '');

  return (
    <ToolWorkspace
      title="Lindungi PDF"
      description="Enkripsi PDF dengan kata sandi AES-256"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={canRun}
      runLabel="Lindungi PDF"
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new Error('PDF belum siap');
        const bytes = await callPdfWorker('protect', {
          pdf: src.bytes,
          options: {
            userPassword: userPw,
            ownerPassword: ownerPw || userPw,
            permissions: perms,
          },
        }, workerOptions(report, signal));
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_lindungi`, bytes }],
          message: 'PDF berhasil dienkripsi. Simpan kata sandi Anda—tidak ada cara memulihkannya jika lupa.',
          noSizeComparison: true,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      <PasswordInput label="Kata sandi pembuka (user password)" value={userPw} onChange={setUserPw} placeholder="Wajib diisi untuk membuka PDF" />
      <PasswordInput label="Kata sandi pemilik (owner password)" value={ownerPw} onChange={setOwnerPw} placeholder="Kosongkan = sama dengan kata sandi pembuka" />
      <Segmented
        label="Izin pengguna"
        value={preset}
        onChange={applyPreset}
        options={[
          { value: 'readonly', label: 'Hanya baca' },
          { value: 'full', label: 'Semua izin' },
          { value: 'custom', label: 'Kustom' },
        ]}
      />
      {preset === 'custom' && (
        <div className="bg-white border border-gray-100 rounded-xl p-3 space-y-2">
          {(['print', 'modify', 'copy', 'annotate'] as const).map((key) => {
            const labels: Record<string, string> = {
              print: 'Cetak', modify: 'Ubah isi', copy: 'Salin teks', annotate: 'Beri anotasi/isi form',
            };
            return (
              <label key={key} className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={perms[key]}
                  onChange={(e) => setPerms((prev) => ({ ...prev, [key]: e.target.checked }))}
                  className="h-4 w-4 accent-blue-600"
                />
                {labels[key]}
              </label>
            );
          })}
        </div>
      )}
      <Note>
        Enkripsi AES-256 (Rev 6, PDF 2.0). Diproses 100% di perangkat Anda, tanpa unggah.
        Kekuatan perlindungan bergantung pada kata sandi — hindari kata sandi pendek atau umum.
      </Note>
    </ToolWorkspace>
  );
}

export function UnlockPdfTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [password, setPassword] = useState('');

  return (
    <ToolWorkspace
      title="Buka Kunci PDF"
      description="Hapus enkripsi dari PDF yang ber-kata sandi"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={src.bytes !== null && password.trim() !== ''}
      runLabel="Buka Kunci PDF"
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new Error('PDF belum siap');
        const bytes = await callPdfWorker('unlock', {
          pdf: src.bytes,
          password,
        }, workerOptions(report, signal));
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_buka`, bytes }],
          message: 'Kata sandi berhasil dihapus. PDF baru tidak memerlukan kata sandi.',
          noSizeComparison: true,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      <PasswordInput label="Kata sandi PDF" value={password} onChange={setPassword} placeholder="Masukkan kata sandi pembuka" />
      <Note>
        Memerlukan kata sandi pengguna atau pemilik yang benar. Halaman dirender ulang ke gambar,
        jadi teks tidak bisa dipilih — jalankan OCR PDF bila perlu. Diproses di perangkat Anda, tanpa unggah.
      </Note>
    </ToolWorkspace>
  );
}
