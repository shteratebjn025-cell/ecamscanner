import type { DocumentRecord } from '@/types';

/** Perkiraan ukuran dokumen dari panjang data URL gambar halaman (base64 ≈ 3/4 byte). */
export function estimateDocumentBytes(doc: DocumentRecord): number {
  let chars = 0;
  for (const p of doc.pages ?? []) {
    chars += (p.processedDataUrl?.length ?? 0) + (p.originalDataUrl?.length ?? 0);
  }
  if (chars === 0) chars = doc.thumbnail?.length ?? 0;
  return Math.round(chars * 0.75);
}
