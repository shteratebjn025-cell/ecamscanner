'use client';
import type { CSSProperties } from 'react';
import { useDocuments } from '@/hooks/useDocuments';
import type { DocumentRecord } from '@/types';
import HeroDropzone from './HeroDropzone';
import RecentDocuments from './RecentDocuments';
import StatsCard from './StatsCard';
import ToolsGrid from './ToolsGrid';

interface DashboardHomeProps {
  pagesCount: number;
  onCamera: () => void;
  onUpload: () => void;
  onFiles: (files: File[]) => void;
  onResume: () => void;
  onReopen: (doc: DocumentRecord) => void;
}

/** Isi halaman /app: hero, ringkasan, dokumen terbaru, dan grid tools. */
export default function DashboardHome({ pagesCount, onCamera, onUpload, onFiles, onResume, onReopen }: DashboardHomeProps) {
  const { docs, loading, remove } = useDocuments();

  return (
    <div className="space-y-6 px-4 pb-6 pt-5 md:space-y-8 md:px-6 md:pt-6">
      <div className="anim-in hidden md:block">
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-slate-900">Beranda</h1>
        <p className="mt-0.5 text-sm text-slate-500">Scan, atur, dan kelola dokumen Anda di satu tempat.</p>
      </div>

      <div className="grid gap-4 md:grid-cols-[2fr_1fr] lg:grid-cols-[2.5fr_1fr]" style={{ '--i': 1 } as CSSProperties}>
        <HeroDropzone pagesCount={pagesCount} onCamera={onCamera} onUpload={onUpload} onFiles={onFiles} onResume={onResume} />
        <StatsCard docs={docs} loading={loading} />
      </div>

      <RecentDocuments docs={docs} loading={loading} onReopen={onReopen} onDelete={remove} onScan={onCamera} />
      <ToolsGrid />
    </div>
  );
}
