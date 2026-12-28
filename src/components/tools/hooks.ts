'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PDFDocument } from 'pdf-lib';
import { toFriendlyMessage } from '@/lib/pdf/errors';
import {
  closePdfDocument,
  openPdfDocument,
  renderPageToDataUrl,
  type PDFDocumentProxy,
} from '@/lib/pdf/pdfjs';

// ─── Tool output & runner ────────────────────────────────────────────────────

export interface PdfOutputFile {
  name: string;
  bytes: Uint8Array;
}

export interface ImageOutputFile {
  name: string;
  dataUrl: string;
}

export type ToolOutput =
  | { kind: 'pdf'; files: PdfOutputFile[]; message?: string }
  | { kind: 'images'; images: ImageOutputFile[]; message?: string };

export type RunnerStatus = 'idle' | 'running' | 'done' | 'error';

/** Report progress as 0..1, or call with no value for an indeterminate bar. */
export type ProgressReporter = (fraction?: number, label?: string) => void;

export interface ToolRunner {
  status: RunnerStatus;
  /** 0..1, or null when unknown (indeterminate). */
  progress: number | null;
  progressLabel: string;
  error: string | null;
  output: ToolOutput | null;
  run: (task: (report: ProgressReporter) => Promise<ToolOutput>) => Promise<void>;
  reset: () => void;
}

export function useToolRunner(): ToolRunner {
  const [status, setStatus] = useState<RunnerStatus>('idle');
  const [progress, setProgress] = useState<number | null>(null);
  const [progressLabel, setProgressLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [output, setOutput] = useState<ToolOutput | null>(null);
  const runningRef = useRef(false);

  const reset = useCallback(() => {
    if (runningRef.current) return;
    setStatus('idle');
    setProgress(null);
    setProgressLabel('');
    setError(null);
    setOutput(null);
  }, []);

  const run = useCallback(async (task: (report: ProgressReporter) => Promise<ToolOutput>) => {
    if (runningRef.current) return;
    runningRef.current = true;
    setStatus('running');
    setError(null);
    setOutput(null);
    setProgress(null);
    setProgressLabel('Memproses…');
    try {
      const result = await task((fraction, label) => {
        setProgress(fraction === undefined ? null : Math.min(1, Math.max(0, fraction)));
        if (label) setProgressLabel(label);
      });
      setOutput(result);
      setStatus('done');
    } catch (err) {
      setError(toFriendlyMessage(err));
      setStatus('error');
    } finally {
      runningRef.current = false;
    }
  }, []);

  return { status, progress, progressLabel, error, output, run, reset };
}

// ─── File list ───────────────────────────────────────────────────────────────

export interface FileListApi {
  files: File[];
  add: (incoming: File[]) => void;
  removeAt: (index: number) => void;
  move: (from: number, to: number) => void;
  clear: () => void;
}

export function useFileList(multiple: boolean, onChange?: () => void): FileListApi {
  const [files, setFiles] = useState<File[]>([]);
  // Keep the latest callback without re-creating the handlers below.
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; });

  const add = useCallback((incoming: File[]) => {
    if (incoming.length === 0) return;
    setFiles((prev) => (multiple ? [...prev, ...incoming] : incoming.slice(0, 1)));
    onChangeRef.current?.();
  }, [multiple]);

  const removeAt = useCallback((index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
    onChangeRef.current?.();
  }, []);

  const move = useCallback((from: number, to: number) => {
    setFiles((prev) => {
      if (from === to || from < 0 || to < 0 || from >= prev.length || to >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
    onChangeRef.current?.();
  }, []);

  const clear = useCallback(() => {
    setFiles([]);
    onChangeRef.current?.();
  }, []);

  return { files, add, removeAt, move, clear };
}

// ─── PDF source (bytes + page count) ─────────────────────────────────────────

export interface PdfSource {
  bytes: Uint8Array | null;
  pageCount: number;
  loading: boolean;
  error: string | null;
}

interface PdfSourceResult {
  file: File;
  bytes: Uint8Array | null;
  pageCount: number;
  error: string | null;
}

/** Reads a PDF file and validates it (corrupt / password-protected files report a friendly error). */
export function usePdfSource(file: File | undefined): PdfSource {
  const [result, setResult] = useState<PdfSourceResult | null>(null);

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    (async () => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const doc = await PDFDocument.load(bytes, { updateMetadata: false });
        if (!cancelled) setResult({ file, bytes, pageCount: doc.getPageCount(), error: null });
      } catch (err) {
        if (!cancelled) setResult({ file, bytes: null, pageCount: 0, error: toFriendlyMessage(err) });
      }
    })();
    return () => { cancelled = true; };
  }, [file]);

  // A result only counts if it belongs to the current file; otherwise we are still loading.
  if (!file) return { bytes: null, pageCount: 0, loading: false, error: null };
  if (!result || result.file !== file) return { bytes: null, pageCount: 0, loading: true, error: null };
  return { bytes: result.bytes, pageCount: result.pageCount, loading: false, error: result.error };
}

// ─── Thumbnails ──────────────────────────────────────────────────────────────

interface ThumbState {
  bytes: Uint8Array;
  thumbs: (string | undefined)[];
  done: boolean;
}

/** Renders every page as a small JPEG, progressively (sparse array until done). */
export function usePdfThumbnails(bytes: Uint8Array | null, width = 180): {
  thumbs: (string | undefined)[];
  done: boolean;
} {
  const [state, setState] = useState<ThumbState | null>(null);

  useEffect(() => {
    if (!bytes) return;
    let cancelled = false;
    let pdf: PDFDocumentProxy | null = null;
    (async () => {
      try {
        pdf = await openPdfDocument(bytes);
        const acc: (string | undefined)[] = new Array(pdf.numPages).fill(undefined);
        setState({ bytes, thumbs: [...acc], done: false });
        for (let n = 1; n <= pdf.numPages; n++) {
          if (cancelled) return;
          const r = await renderPageToDataUrl(pdf, n, width, 0.7);
          acc[n - 1] = r.dataUrl;
          // Batch state updates: every 4 pages, and on the last one.
          if (n % 4 === 0 || n === pdf.numPages) {
            setState({ bytes, thumbs: [...acc], done: n === pdf.numPages });
          }
        }
      } catch (err) {
        console.warn('[pdf-tools] Gagal membuat thumbnail', err);
        if (!cancelled) setState((s) => (s && s.bytes === bytes ? { ...s, done: true } : s));
      }
    })();
    return () => {
      cancelled = true;
      if (pdf) closePdfDocument(pdf);
    };
  }, [bytes, width]);

  if (!bytes || !state || state.bytes !== bytes) return { thumbs: [], done: false };
  return { thumbs: state.thumbs, done: state.done };
}

// ─── Single page preview ─────────────────────────────────────────────────────

export interface PagePreview {
  src: string | null;
  /** width / height of the rendered page */
  aspect: number;
  loading: boolean;
}

interface OpenedDoc {
  bytes: Uint8Array;
  doc: PDFDocumentProxy;
}

interface RenderedPreview {
  doc: PDFDocumentProxy;
  pageIndex: number;
  src: string;
  aspect: number;
}

export function usePdfPagePreview(bytes: Uint8Array | null, pageIndex: number, width = 720): PagePreview {
  const [opened, setOpened] = useState<OpenedDoc | null>(null);
  const [rendered, setRendered] = useState<RenderedPreview | null>(null);

  useEffect(() => {
    if (!bytes) return;
    let cancelled = false;
    let doc: PDFDocumentProxy | null = null;
    openPdfDocument(bytes)
      .then((d) => {
        if (cancelled) { closePdfDocument(d); return; }
        doc = d;
        setOpened({ bytes, doc: d });
      })
      .catch((err) => console.warn('[pdf-tools] Gagal membuka PDF untuk pratinjau', err));
    return () => {
      cancelled = true;
      if (doc) closePdfDocument(doc);
    };
  }, [bytes]);

  const doc = opened && opened.bytes === bytes ? opened.doc : null;

  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    renderPageToDataUrl(doc, pageIndex + 1, width, 0.85)
      .then((r) => {
        if (!cancelled) setRendered({ doc, pageIndex, src: r.dataUrl, aspect: r.width / r.height });
      })
      .catch((err) => console.warn('[pdf-tools] Gagal merender halaman', err));
    return () => { cancelled = true; };
  }, [doc, pageIndex, width]);

  const current = rendered && rendered.doc === doc ? rendered : null;
  return {
    src: current?.src ?? null,
    aspect: current?.aspect ?? 0.707,
    loading: doc !== null && (!current || current.pageIndex !== pageIndex),
  };
}

// ─── Misc ────────────────────────────────────────────────────────────────────

export function baseName(file: File | undefined, fallback = 'dokumen'): string {
  if (!file) return fallback;
  return file.name.replace(/\.[^.]+$/, '') || fallback;
}

export async function readBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// ─── Single-PDF tool bootstrap ───────────────────────────────────────────────

/** Common state for tools that take exactly one PDF. */
export function useSinglePdfTool() {
  const runner = useToolRunner();
  const list = useFileList(false, runner.reset);
  const src = usePdfSource(list.files[0]);
  return { runner, list, src, file: list.files[0] as File | undefined };
}

export const PDF_ACCEPT = ['application/pdf', '.pdf'];
