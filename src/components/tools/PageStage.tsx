'use client';

import type { HTMLAttributes, ReactNode, RefObject } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { PagePreview } from './hooks';
import { cn } from '@/lib/utils/cn';

interface PageStageProps {
  preview: PagePreview;
  pageIndex: number;
  pageCount: number;
  onPageChange: (index: number) => void;
  /** Ref to the element that overlay coordinates are measured against. */
  stageRef: RefObject<HTMLDivElement | null>;
  /** Pointer handlers etc. for the page surface (e.g. to draw boxes). */
  stageProps?: HTMLAttributes<HTMLDivElement>;
  /** Extra text next to the page counter, e.g. "2 kotak". */
  caption?: string;
  /** Overlay content, positioned with percentages of the page. */
  children?: ReactNode;
}

/** Max page height as a share of the viewport, so the whole page fits on a phone. */
const MAX_HEIGHT_VH = 62;

/**
 * Page preview with an overlay layer and a page stepper.
 * The stage width is derived from the page aspect ratio and a height cap, so
 * the ratio is always exact (percent-based overlays line up with the page).
 */
export default function PageStage({
  preview, pageIndex, pageCount, onPageChange, stageRef, stageProps, caption, children,
}: PageStageProps) {
  const { className, style, ...rest } = stageProps ?? {};
  return (
    <div className="bg-gray-100 rounded-2xl p-3">
      <div
        ref={stageRef}
        {...rest}
        className={cn('relative mx-auto bg-white shadow select-none', className)}
        style={{
          aspectRatio: String(preview.aspect),
          width: `min(100%, calc(${MAX_HEIGHT_VH}vh * ${preview.aspect}))`,
          ...style,
        }}
      >
        {preview.src && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview.src}
            alt={`Pratinjau halaman ${pageIndex + 1}`}
            draggable={false}
            className="absolute inset-0 w-full h-full pointer-events-none"
          />
        )}
        {!preview.src && (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-gray-400">Memuat halaman…</div>
        )}
        {children}
      </div>

      <div className="flex items-center justify-center gap-3 mt-3">
        <button
          type="button"
          onClick={() => onPageChange(Math.max(0, pageIndex - 1))}
          disabled={pageIndex === 0}
          className="p-2 rounded-lg bg-white border border-gray-200 disabled:opacity-30"
          aria-label="Halaman sebelumnya"
        >
          <ChevronLeft size={18} />
        </button>
        <span className="text-sm text-gray-600 tabular-nums text-center min-w-28" aria-live="polite">
          Halaman {pageIndex + 1} / {pageCount}
          {caption && <span className="block text-xs text-gray-400">{caption}</span>}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(Math.min(pageCount - 1, pageIndex + 1))}
          disabled={pageIndex >= pageCount - 1}
          className="p-2 rounded-lg bg-white border border-gray-200 disabled:opacity-30"
          aria-label="Halaman berikutnya"
        >
          <ChevronRight size={18} />
        </button>
      </div>
    </div>
  );
}
