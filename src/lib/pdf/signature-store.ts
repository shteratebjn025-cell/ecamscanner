/**
 * Saved signatures (IndexedDB, store "signatures").
 * Everything stays on the device; nothing is uploaded.
 */
import { STORE_SIGNATURES } from '@/constants';
import { getDb } from '@/lib/storage/db';
import { PdfToolError } from './errors';

export type SignatureKind = 'draw' | 'type' | 'upload';

export interface SavedSignature {
  id: string;
  kind: SignatureKind;
  /** PNG data URL with a transparent background. */
  dataUrl: string;
  width: number;
  height: number;
  createdAt: number;
}

/** Keep the store small: a handful of signatures is plenty and each is a PNG data URL. */
export const MAX_SAVED_SIGNATURES = 12;

function storageError(err: unknown, fallback: string): PdfToolError {
  if (err instanceof Error && err.name === 'QuotaExceededError') {
    return new PdfToolError('Penyimpanan perangkat penuh. Hapus dokumen atau tanda tangan lama lalu coba lagi.');
  }
  console.error('[signature-store]', err);
  return new PdfToolError(fallback);
}

export async function listSignatures(): Promise<SavedSignature[]> {
  try {
    const db = await getDb();
    const all = (await db.getAll(STORE_SIGNATURES)) as SavedSignature[];
    return all.sort((a, b) => b.createdAt - a.createdAt);
  } catch (err) {
    throw storageError(err, 'Tanda tangan tersimpan tidak bisa dimuat. Penyimpanan browser mungkin dinonaktifkan.');
  }
}

export async function saveSignature(sig: SavedSignature): Promise<void> {
  try {
    const db = await getDb();
    const existing = (await db.getAllKeys(STORE_SIGNATURES)) as string[];
    if (!existing.includes(sig.id) && existing.length >= MAX_SAVED_SIGNATURES) {
      throw new PdfToolError(
        `Tanda tangan tersimpan sudah mencapai batas ${MAX_SAVED_SIGNATURES}. Hapus salah satu terlebih dahulu.`,
      );
    }
    await db.put(STORE_SIGNATURES, sig);
  } catch (err) {
    if (err instanceof PdfToolError) throw err;
    throw storageError(err, 'Tanda tangan gagal disimpan. Penyimpanan browser mungkin dinonaktifkan.');
  }
}

export async function deleteSignature(id: string): Promise<void> {
  try {
    const db = await getDb();
    await db.delete(STORE_SIGNATURES, id);
  } catch (err) {
    throw storageError(err, 'Tanda tangan gagal dihapus.');
  }
}
