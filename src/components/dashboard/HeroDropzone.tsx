'use client';
import { useState, type DragEvent } from 'react';
import { Camera, ChevronRight, ScanLine, Upload, UploadCloud } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

interface HeroDropzoneProps {
  pagesCount: number;
  onCamera: () => void;
  onUpload: () => void;
  onFiles: (files: File[]) => void;
  onResume: () => void;
}

function ResumeButton({ pagesCount, onResume, className }: { pagesCount: number; onResume: () => void; className?: string }) {
  if (pagesCount === 0) return null;
  return (
    <button
      type="button"
      onClick={onResume}
      className={cn('inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all active:scale-95', className)}
    >
      Lanjutkan scan · {pagesCount} hal.
      <ChevronRight size={14} />
    </button>
  );
}

export default function HeroDropzone({ pagesCount, onCamera, onUpload, onFiles, onResume }: HeroDropzoneProps) {
  const [dragging, setDragging] = useState(false);

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) onFiles(files);
  }

  return (
    <>
      {/* Mobile: kartu biru dengan dua aksi sejajar */}
      <div className="anim-in md:hidden">
      <section
        aria-label="Scan dokumen"
        className="hero-gradient sweep relative overflow-hidden rounded-2xl p-5 text-white shadow-lg shadow-blue-500/25"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-extrabold tracking-tight">Scan Dokumen</h2>
            <p className="mt-1 text-sm text-blue-100">Foto, rapikan, lalu simpan jadi PDF.</p>
          </div>
          <span className="animate-float rounded-xl bg-white/20 p-2.5"><ScanLine size={22} /></span>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onCamera}
            className="flex items-center justify-center gap-2 rounded-xl bg-white px-3 py-3 text-sm font-bold text-blue-700 shadow-sm transition-all active:scale-95"
          >
            <Camera size={18} /> Buka Kamera
          </button>
          <button
            type="button"
            onClick={onUpload}
            className="flex items-center justify-center gap-2 rounded-xl border border-white/40 bg-white/15 px-3 py-3 text-sm font-bold text-white backdrop-blur transition-all active:scale-95"
          >
            <Upload size={18} /> Upload File
          </button>
        </div>
        <ResumeButton pagesCount={pagesCount} onResume={onResume} className="mt-3 bg-white/20 text-white hover:bg-white/30" />
      </section>
      </div>

      {/* Tablet & desktop: dropzone drag & drop */}
      <section
        aria-label="Mulai scan dan upload"
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
        onDrop={handleDrop}
        className={cn(
          'anim-in hidden flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed p-8 text-center transition-all duration-200 md:flex',
          dragging ? 'scale-[1.01] border-blue-500 bg-blue-100/60 shadow-glow' : 'border-blue-300 bg-blue-50/40 hover:border-blue-400 hover:bg-blue-50/70',
        )}
      >
        <span className={cn('flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-blue-600 shadow-sm transition-transform', dragging ? 'scale-110' : 'animate-float')}>
          <UploadCloud size={28} />
        </span>
        <div>
          <h2 className="font-display text-xl font-extrabold tracking-tight text-slate-900">
            {dragging ? 'Lepas file di sini' : 'Mulai Scan & Upload'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-sm text-sm text-slate-600">
            Seret file JPG, PNG, atau PDF ke sini, atau pakai kamera. Diproses di perangkat Anda.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onCamera}
            className="btn-shimmer inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-500/25 transition-all hover:-translate-y-0.5 hover:bg-blue-700 active:scale-95"
          >
            <Camera size={18} /> Buka Kamera
          </button>
          <button
            type="button"
            onClick={onUpload}
            className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-white px-5 py-2.5 text-sm font-semibold text-blue-700 shadow-sm transition-all hover:-translate-y-0.5 hover:bg-blue-50 active:scale-95"
          >
            <Upload size={18} /> Upload File
          </button>
        </div>
        <ResumeButton pagesCount={pagesCount} onResume={onResume} className="bg-white text-blue-700 shadow-sm hover:bg-blue-50" />
      </section>
    </>
  );
}
