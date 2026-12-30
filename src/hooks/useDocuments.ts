'use client';
import { useCallback, useEffect, useState } from 'react';
import { deleteDocument, getAllDocumentsEverywhere } from '@/lib/storage/documents';
import type { DocumentRecord } from '@/types';

/** Memuat dokumen tersimpan (lokal dulu, lalu cloud jika kosong dan sudah login). */
export function useDocuments() {
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    getAllDocumentsEverywhere()
      .then((all) => { if (active) setDocs(all); })
      .catch(() => { /* tampilkan keadaan kosong */ })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const remove = useCallback(async (id: string) => {
    await deleteDocument(id);
    setDocs((prev) => prev.filter((d) => d.id !== id));
  }, []);

  return { docs, loading, remove };
}
