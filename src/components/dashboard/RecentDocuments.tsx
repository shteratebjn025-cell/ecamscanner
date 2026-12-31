'use client';
import { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, FileText, ScanLine, Trash2 } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { DocumentRecord } from '@/types';
import { estimateDocumentBytes } from '@/lib/documents/size';
import { formatRelative } from '@/lib/utils/date';
import { formatBytes } from '@/lib/utils/format';
import ConfirmModal from '@/components/ui/ConfirmModal';

interface RecentDocumentsProps {
  docs: DocumentRecord[];
  loading: boolean;
  onReopen: (doc: DocumentRecord) => void;
  onDelete: (id: string) => void;
  onScan: () => void;
}

export default function RecentDocuments({ docs, loading, onReopen, onDelete, onScan }: RecentDocumentsProps) {
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const pendingDoc = docs.find((d) => d.id === pendingDeleteId);

  function handleDelete(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    setPendingDeleteId(id);
  }

  function confirmDelete() {
    if (pendingDeleteId) onDelete(pendingDeleteId);
    setPendingDeleteId(null);
  }

  return (
    <section aria-label="Dokumen terbaru" className="anim-in" style={{ '--i': 2 } as CSSProperties}>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-display text-base font-bold text-slate-900">Dokumen Terbaru</h2>
        {docs.length > 0 && (
          <Link href="/documents" className="flex items-center gap-1 text-sm font-semibold text-blue-600 hover:text-blue-700">
            Lihat Semua <ArrowRight size={15} />
          </Link>
        )}
      </div>

      {loading ? (
        <div className="-mx-4 flex gap-3 overflow-hidden px-4 md:mx-0 md:grid md:grid-cols-3 md:px-0">
          {[1, 2, 3].map((i) => <div key={i} className="h-52 w-60 shrink-0 animate-pulse rounded-2xl bg-slate-100 md:w-auto" />)}
        </div>
      ) : docs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-10 text-center">
          <span className="animate-float mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600"><ScanLine size={26} /></span>
          <p className="font-display text-base font-bold text-slate-900">Belum ada dokumen</p>
          <p className="mx-auto mt-1 max-w-xs text-sm text-slate-500">Scan dokumen pertama Anda dan hasilnya akan muncul di sini.</p>
          <button
            type="button"
            onClick={onScan}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-500/25 transition-all hover:bg-blue-700 active:scale-95"
          >
            Scan Sekarang
          </button>
        </div>
      ) : (
        <div className="scrollbar-hide -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0 md:pb-0">
          {docs.slice(0, 6).map((doc, i) => (
            <article
              key={doc.id}
              style={{ '--i': Math.min(i, 6) } as CSSProperties}
              onClick={() => onReopen(doc)}
              className="anim-in lift group w-60 shrink-0 cursor-pointer snap-start overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm md:w-auto"
            >
              <div className="relative aspect-[4/3] bg-slate-100">
                {doc.thumbnail ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={doc.thumbnail} alt={doc.name} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-slate-300"><FileText size={36} /></div>
                )}
                <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-semibold text-slate-700 shadow-sm backdrop-blur">
                  {doc.pageCount} hal.
                </span>
              </div>
              <div className="flex items-start gap-2 p-3">
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-sm font-semibold text-slate-900" title={doc.name}>{doc.name}</h3>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {formatBytes(estimateDocumentBytes(doc))} · {formatRelative(doc.createdAt)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={(e) => handleDelete(doc.id, e)}
                  aria-label={`Hapus ${doc.name}`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-500"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <ConfirmModal
        open={!!pendingDeleteId}
        title="Hapus Dokumen"
        message={`Hapus "${pendingDoc?.name ?? 'dokumen ini'}"? Tindakan ini tidak dapat diurungkan.`}
        confirmLabel="Ya, Hapus"
        cancelLabel="Batal"
        variant="danger"
        onConfirm={confirmDelete}
        onCancel={() => setPendingDeleteId(null)}
      />
    </section>
  );
}
