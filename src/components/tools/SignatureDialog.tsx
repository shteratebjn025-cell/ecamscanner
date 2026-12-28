'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, PenLine, Trash2, Type, Undo2, Upload } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import { cn } from '@/lib/utils/cn';
import { toFriendlyMessage } from '@/lib/pdf/errors';
import {
  INK_COLORS, MAX_TYPED_LENGTH, SCRIPT_FONTS, imageFileToSignature, typedNameToSignature,
  type InkColor, type SignatureImage,
} from '@/lib/pdf/signature-image';
import {
  deleteSignature, listSignatures, saveSignature, MAX_SAVED_SIGNATURES,
  type SavedSignature, type SignatureKind,
} from '@/lib/pdf/signature-store';
import SignaturePad, { type SignaturePadHandle } from './SignaturePad';

/** A signature ready to be placed on a page. */
export interface SignatureAsset {
  /** Stable key (saved signatures keep their DB id). */
  id: string;
  dataUrl: string;
  width: number;
  height: number;
}

type Tab = 'saved' | 'draw' | 'type' | 'upload';

interface SignatureDialogProps {
  open: boolean;
  onClose: () => void;
  onSelect: (asset: SignatureAsset) => void;
}

const TABS: ReadonlyArray<{ id: Tab; label: string; icon: typeof PenLine }> = [
  { id: 'saved', label: 'Tersimpan', icon: PenLine },
  { id: 'draw', label: 'Gambar', icon: PenLine },
  { id: 'type', label: 'Ketik', icon: Type },
  { id: 'upload', label: 'Unggah', icon: Upload },
];

const checkerboard =
  'bg-[repeating-conic-gradient(#eee_0%_25%,#fff_0%_50%)] bg-[length:14px_14px]';

export default function SignatureDialog({ open, onClose, onSelect }: SignatureDialogProps) {
  return (
    <Modal open={open} onClose={onClose} title="Tanda Tangan">
      {/* Mounted only while open, so every opening starts from a clean state. */}
      <DialogBody onClose={onClose} onSelect={onSelect} />
    </Modal>
  );
}

function DialogBody({ onClose, onSelect }: Omit<SignatureDialogProps, 'open'>) {
  const [tab, setTab] = useState<Tab>('draw');
  const [saved, setSaved] = useState<SavedSignature[] | null>(null);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [ink, setInk] = useState<InkColor>('black');
  const [hasInk, setHasInk] = useState(false);
  const [typedName, setTypedName] = useState('');
  const [fontId, setFontId] = useState(SCRIPT_FONTS[0].id);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [removeWhite, setRemoveWhite] = useState(true);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const padRef = useRef<SignaturePadHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Upload preview, tagged with the inputs it was made from so stale results are ignored.
  const [uploadResult, setUploadResult] = useState<{
    file: File; removeWhite: boolean; image?: SignatureImage; error?: string;
  } | null>(null);

  const refreshSaved = useCallback(async (): Promise<SavedSignature[]> => {
    try {
      const list = await listSignatures();
      setSaved(list);
      setSavedError(null);
      return list;
    } catch (err) {
      setSaved([]);
      setSavedError(toFriendlyMessage(err));
      return [];
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    listSignatures()
      .then((list) => {
        if (cancelled) return;
        setSaved(list);
        if (list.length > 0) setTab('saved'); // reuse first when there is something to reuse
      })
      .catch((err) => {
        if (cancelled) return;
        setSaved([]);
        setSavedError(toFriendlyMessage(err));
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!uploadFile) return;
    let cancelled = false;
    imageFileToSignature(uploadFile, removeWhite)
      .then((image) => { if (!cancelled) setUploadResult({ file: uploadFile, removeWhite, image }); })
      .catch((err) => {
        if (!cancelled) setUploadResult({ file: uploadFile, removeWhite, error: toFriendlyMessage(err) });
      });
    return () => { cancelled = true; };
  }, [uploadFile, removeWhite]);

  const currentUpload =
    uploadFile && uploadResult && uploadResult.file === uploadFile && uploadResult.removeWhite === removeWhite
      ? uploadResult
      : null;
  const uploadProcessing = uploadFile !== null && currentUpload === null;
  const inkHex = INK_COLORS[ink].hex;
  const font = SCRIPT_FONTS.find((f) => f.id === fontId) ?? SCRIPT_FONTS[0];

  function changeTab(next: Tab) {
    setTab(next);
    setError(null);
  }

  async function useNew() {
    setError(null);
    setBusy(true);
    try {
      let image: SignatureImage | null = null;
      let kind: SignatureKind = 'draw';
      if (tab === 'draw') {
        image = padRef.current?.toImage() ?? null;
        if (!image) throw new Error('EMPTY_DRAW');
      } else if (tab === 'type') {
        kind = 'type';
        image = await typedNameToSignature(typedName, font, inkHex);
      } else if (tab === 'upload') {
        kind = 'upload';
        if (!currentUpload?.image) throw new Error('EMPTY_UPLOAD');
        image = currentUpload.image;
      }
      if (!image) return;

      const asset: SignatureAsset = { id: crypto.randomUUID(), ...image };
      if (remember) {
        await saveSignature({ ...asset, kind, createdAt: Date.now() });
      }
      onSelect(asset);
      onClose();
    } catch (err) {
      if (err instanceof Error && err.message === 'EMPTY_DRAW') {
        setError('Tanda tangan masih kosong. Gambar tanda tangan Anda di kotak terlebih dahulu.');
      } else if (err instanceof Error && err.message === 'EMPTY_UPLOAD') {
        setError('Pilih gambar tanda tangan yang valid terlebih dahulu.');
      } else {
        setError(toFriendlyMessage(err));
      }
    } finally {
      setBusy(false);
    }
  }

  async function removeSaved(id: string) {
    setError(null);
    try {
      await deleteSignature(id);
      setConfirmDeleteId(null);
      await refreshSaved();
    } catch (err) {
      setError(toFriendlyMessage(err));
    }
  }

  const canConfirm =
    (tab === 'draw' && hasInk) ||
    (tab === 'type' && typedName.trim().length > 0) ||
    (tab === 'upload' && !!currentUpload?.image);

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Cara membuat tanda tangan" className="grid grid-cols-4 gap-1 bg-gray-100 rounded-xl p-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => changeTab(t.id)}
            className={cn(
              'py-2 rounded-lg text-xs font-medium transition-colors',
              tab === t.id ? 'bg-white text-blue-700 shadow-sm' : 'text-gray-600',
            )}
          >
            {t.label}{t.id === 'saved' && saved ? ` (${saved.length})` : ''}
          </button>
        ))}
      </div>

      {/* Ink color for draw / type */}
      {(tab === 'draw' || tab === 'type') && (
        <div className="flex items-center gap-2" role="radiogroup" aria-label="Warna tinta">
          <span className="text-sm text-gray-600 mr-1">Tinta</span>
          {(Object.keys(INK_COLORS) as InkColor[]).map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={ink === c}
              onClick={() => setInk(c)}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-sm',
                ink === c ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-gray-300 text-gray-600',
              )}
            >
              <span className="h-3.5 w-3.5 rounded-full" style={{ backgroundColor: INK_COLORS[c].hex }} />
              {INK_COLORS[c].label}
            </button>
          ))}
        </div>
      )}

      {tab === 'saved' && (
        <div className="space-y-3">
          {saved === null && <p className="text-sm text-gray-500">Memuat tanda tangan tersimpan…</p>}
          {savedError && <p role="alert" className="text-sm text-red-600">{savedError}</p>}
          {saved && saved.length === 0 && !savedError && (
            <p className="text-sm text-gray-500 text-center py-6">
              Belum ada tanda tangan tersimpan. Buat satu di tab Gambar, Ketik, atau Unggah, lalu simpan untuk dipakai lagi.
            </p>
          )}
          <ul className="grid grid-cols-2 gap-3">
            {saved?.map((s) => (
              <li key={s.id} className="border border-gray-200 rounded-xl overflow-hidden bg-white">
                <button
                  type="button"
                  onClick={() => { onSelect({ id: s.id, dataUrl: s.dataUrl, width: s.width, height: s.height }); onClose(); }}
                  className={cn('w-full h-24 flex items-center justify-center p-2', checkerboard)}
                  aria-label="Pakai tanda tangan ini"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={s.dataUrl} alt="Tanda tangan tersimpan" className="max-h-full max-w-full object-contain" />
                </button>
                <div className="flex items-center justify-between px-2 py-1.5 text-xs">
                  <span className="text-gray-400">
                    {new Date(s.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}
                  </span>
                  {confirmDeleteId === s.id ? (
                    <span className="flex items-center gap-2">
                      <button type="button" className="text-red-600 font-semibold" onClick={() => removeSaved(s.id)}>Hapus</button>
                      <button type="button" className="text-gray-500" onClick={() => setConfirmDeleteId(null)}>Batal</button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(s.id)}
                      className="text-gray-400 hover:text-red-500 p-1"
                      aria-label="Hapus tanda tangan tersimpan"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'draw' && (
        <div className="space-y-2">
          <SignaturePad ref={padRef} color={inkHex} onInkChange={setHasInk} />
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => padRef.current?.undo()} disabled={!hasInk}>
              <Undo2 size={14} /> Urungkan
            </Button>
            <Button variant="outline" size="sm" onClick={() => padRef.current?.clear()} disabled={!hasInk}>
              <Eraser size={14} /> Bersihkan
            </Button>
          </div>
        </div>
      )}

      {tab === 'type' && (
        <div className="space-y-3">
          <div>
            <label htmlFor="sig-name" className="text-sm font-medium text-gray-700 block mb-1.5">Nama</label>
            <input
              id="sig-name"
              type="text"
              value={typedName}
              maxLength={MAX_TYPED_LENGTH}
              onChange={(e) => setTypedName(e.target.value)}
              placeholder="Ketik nama Anda"
              className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div role="radiogroup" aria-label="Gaya tulisan" className="grid grid-cols-2 gap-2">
            {SCRIPT_FONTS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={fontId === f.id}
                onClick={() => setFontId(f.id)}
                className={cn(
                  'rounded-xl border px-2 py-3 text-center overflow-hidden',
                  fontId === f.id ? 'border-blue-600 bg-blue-50' : 'border-gray-200 bg-white',
                )}
              >
                <span
                  className="block text-2xl leading-tight truncate"
                  style={{ fontFamily: f.family, color: inkHex }}
                >
                  {typedName.trim() || 'Nama Anda'}
                </span>
                <span className="block text-[11px] text-gray-400 mt-1">{f.label}</span>
              </button>
            ))}
          </div>
          <p className="text-xs text-gray-400">
            Tampilan gaya tulisan bergantung pada font bawaan perangkat Anda.
          </p>
        </div>
      )}

      {tab === 'upload' && (
        <div className="space-y-3">
          <Button variant="outline" size="md" className="w-full" onClick={() => fileInputRef.current?.click()}>
            <Upload size={16} /> {uploadFile ? 'Ganti gambar' : 'Pilih gambar (PNG/JPG)'}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,.png,.jpg,.jpeg"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) { setUploadFile(f); setError(null); }
            }}
          />
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={removeWhite}
              onChange={(e) => setRemoveWhite(e.target.checked)}
              className="h-4 w-4 accent-blue-600"
            />
            Hapus latar putih
          </label>
          {uploadProcessing && <p className="text-sm text-gray-500">Memproses gambar…</p>}
          {currentUpload?.error && <p role="alert" className="text-sm text-red-600">{currentUpload.error}</p>}
          {currentUpload?.image && (
            <div className={cn('h-28 rounded-xl border border-gray-200 flex items-center justify-center p-2', checkerboard)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={currentUpload.image.dataUrl} alt="Pratinjau tanda tangan" className="max-h-full max-w-full object-contain" />
            </div>
          )}
        </div>
      )}

      {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{error}</p>}

      {tab !== 'saved' && (
        <div className="space-y-3 pt-1">
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="h-4 w-4 accent-blue-600"
            />
            Simpan agar bisa dipakai lagi (di perangkat ini, maks {MAX_SAVED_SIGNATURES})
          </label>
          <Button variant="primary" size="lg" className="w-full" onClick={useNew} disabled={!canConfirm} loading={busy}>
            Pakai Tanda Tangan
          </Button>
        </div>
      )}
    </div>
  );
}
