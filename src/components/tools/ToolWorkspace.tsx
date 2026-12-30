'use client';

import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  AlertCircle, ArrowRight, CheckCircle2, ChevronLeft, Download, FileText, Image as ImageIcon,
  Loader2, Save, Upload, X,
} from 'lucide-react';
import Button from '@/components/ui/Button';
import { cn } from '@/lib/utils/cn';
import { downloadJpg, downloadPdf } from '@/lib/pdf/generator';
import { savePdfToHistory } from '@/lib/pdf/history';
import { toFriendlyMessage } from '@/lib/pdf/errors';
import { chainTargets, MODE_BADGE } from '@/lib/pdf/registry';
import { setHandoff } from '@/lib/pdf/handoff';
import { useToolContext } from './ToolContext';
import { formatBytes, type DownloadFile, type FileListApi, type PdfOutputFile, type ToolRunner } from './hooks';

export interface ToolWorkspaceProps {
  title: string;
  description?: string;
  onBack: () => void;

  /** MIME types and/or extensions, e.g. ['application/pdf', '.pdf']. */
  accept: string[];
  multiple?: boolean;
  dropzoneTitle?: string;
  dropzoneHint?: string;
  maxFileSizeMb?: number;
  fileList: FileListApi;
  /** Hide the default list when the tool renders its own (e.g. sortable images). */
  hideFileList?: boolean;

  runner: ToolRunner;
  /** Tool-specific validity (e.g. a valid page range). The shell already requires >= 1 file. */
  canRun?: boolean;
  runLabel?: string;
  onRun: () => void;

  /** Tool options, shown between the file list and the run button. */
  children?: ReactNode;
}

function matchesAccept(file: File, accept: string[]): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return accept.some((a) => {
    const rule = a.toLowerCase();
    return rule.startsWith('.') ? name.endsWith(rule) : type === rule;
  });
}

/**
 * Shared shell for every PDF tool: file intake (click + drag-and-drop), file
 * list, options slot, progress, friendly errors, download and "save to history".
 */
export default function ToolWorkspace({
  title, description, onBack,
  accept, multiple = false, dropzoneTitle, dropzoneHint, maxFileSizeMb = 100,
  fileList, hideFileList = false,
  runner, canRun = true, runLabel = 'Proses', onRun,
  children,
}: ToolWorkspaceProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [intakeNotice, setIntakeNotice] = useState<string | null>(null);

  const { files } = fileList;
  const running = runner.status === 'running';

  function intake(list: FileList | File[]) {
    const incoming = Array.from(list);
    const accepted: File[] = [];
    const problems: string[] = [];
    for (const f of incoming) {
      if (!matchesAccept(f, accept)) problems.push(`"${f.name}": format tidak didukung`);
      else if (f.size > maxFileSizeMb * 1024 * 1024) problems.push(`"${f.name}": melebihi ${maxFileSizeMb} MB`);
      else if (f.size === 0) problems.push(`"${f.name}": berkas kosong`);
      else accepted.push(f);
    }
    setIntakeNotice(problems.length ? `Berkas dilewati — ${problems.join('; ')}.` : null);
    if (accepted.length) fileList.add(multiple ? accepted : accepted.slice(0, 1));
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (running) return;
    intake(e.dataTransfer.files);
  }

  const hasFiles = files.length > 0;
  const idleTitle = multiple ? 'Pilih atau tarik berkas ke sini' : 'Pilih atau tarik 1 berkas ke sini';

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          disabled={running}
          className="text-gray-500 hover:text-gray-700 disabled:opacity-40"
          aria-label="Kembali ke daftar tool"
        >
          <ChevronLeft size={22} />
        </button>
        <div className="min-w-0">
          <h2 className="font-bold text-gray-900 leading-tight">{title}</h2>
          {description && <p className="text-xs text-gray-500">{description}</p>}
        </div>
        <ModeBadge />
      </div>

      {/* Dropzone */}
      <div
        role="button"
        tabIndex={0}
        aria-label={dropzoneTitle ?? idleTitle}
        onClick={() => !running && inputRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !running) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => { e.preventDefault(); if (!running) setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          'border-2 border-dashed rounded-2xl text-center cursor-pointer transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
          hasFiles ? 'p-4' : 'p-6',
          dragging ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-blue-400 hover:bg-blue-50',
          running && 'opacity-50 cursor-not-allowed',
        )}
      >
        <Upload size={hasFiles ? 20 : 28} className="mx-auto text-gray-400 mb-1.5" />
        <p className="text-sm font-medium text-gray-700">
          {hasFiles
            ? (multiple ? 'Tambah berkas lain' : 'Ganti berkas')
            : (dropzoneTitle ?? idleTitle)}
        </p>
        {!hasFiles && dropzoneHint && <p className="text-xs text-gray-400 mt-0.5">{dropzoneHint}</p>}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={accept.join(',')}
        multiple={multiple}
        className="hidden"
        onChange={(e) => {
          if (e.target.files) intake(e.target.files);
          e.target.value = '';
        }}
      />

      {intakeNotice && (
        <p role="status" className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          {intakeNotice}
        </p>
      )}

      {/* Default file list */}
      {hasFiles && !hideFileList && (
        <ul className="space-y-2">
          {files.map((f, i) => (
            <li
              key={`${f.name}-${f.size}-${i}`}
              className="flex items-center gap-3 bg-white border border-gray-100 rounded-xl px-3 py-2 shadow-sm"
            >
              <div className="bg-red-50 p-2 rounded-lg flex-shrink-0">
                <FileText size={14} className="text-red-500" />
              </div>
              <span className="text-sm text-gray-700 flex-1 truncate">{f.name}</span>
              <span className="text-xs text-gray-400">{formatBytes(f.size)}</span>
              <button
                type="button"
                onClick={() => fileList.removeAt(i)}
                disabled={running}
                className="text-gray-400 hover:text-red-500 disabled:opacity-40"
                aria-label={`Hapus ${f.name}`}
              >
                <X size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {hasFiles && children}

      {hasFiles && (
        <Button
          variant="primary"
          size="lg"
          className="w-full"
          onClick={onRun}
          disabled={!canRun || running}
        >
          {running
            ? <><Loader2 size={18} className="animate-spin" /> Memproses…</>
            : runLabel}
        </Button>
      )}

      {/* Progress */}
      {running && (
        <div aria-live="polite" className="space-y-1">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={runner.progress === null ? undefined : Math.round(runner.progress * 100)}
            className="h-2 rounded-full bg-gray-200 overflow-hidden"
          >
            <div
              className={cn(
                'h-full bg-blue-600 rounded-full transition-[width] duration-200',
                runner.progress === null && 'w-1/3 animate-pulse',
              )}
              style={runner.progress === null ? undefined : { width: `${Math.round(runner.progress * 100)}%` }}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-gray-500">{runner.progressLabel}</p>
            <button
              type="button"
              onClick={runner.cancel}
              className="text-xs font-medium text-red-600 hover:text-red-700"
            >
              Batal
            </button>
          </div>
        </div>
      )}
      {runner.cancelled && runner.status === 'idle' && (
        <p role="status" className="text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2">
          Proses dibatalkan. Tidak ada berkas yang dibuat.
        </p>
      )}

      {/* Error */}
      {runner.status === 'error' && runner.error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl p-3 text-sm bg-red-50 text-red-700 border border-red-200">
          <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />
          <span>{runner.error}</span>
        </div>
      )}

      {/* Result */}
      {runner.status === 'done' && runner.output && (
        <ResultPanel runner={runner} inputSize={files.reduce((n, f) => n + f.size, 0)} />
      )}
    </div>
  );
}

// ─── Result panel ────────────────────────────────────────────────────────────

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

function ResultPanel({ runner, inputSize }: { runner: ToolRunner; inputSize: number }) {
  const output = runner.output;
  if (!output) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 rounded-xl p-3 text-sm bg-green-50 text-green-700 border border-green-200">
        <CheckCircle2 size={16} className="flex-shrink-0 mt-0.5" />
        <span>{output.message ?? 'Selesai.'}</span>
      </div>

      {output.kind === 'pdf' && !output.noSizeComparison && output.files.length === 1 && inputSize > 0 && (
        <SizeComparison before={inputSize} after={output.files[0].bytes.length} />
      )}
      {output.kind === 'pdf' && (
        <ul className="space-y-2">
          {output.files.map((f, i) => <PdfResultRow key={`${f.name}-${i}`} file={f} />)}
        </ul>
      )}

      {output.kind === 'files' && (
        <ul className="space-y-2">
          {output.files.map((f, i) => <FileResultRow key={`${f.name}-${i}`} file={f} />)}
        </ul>
      )}
      {output.kind === 'images' && (
        <div className="grid grid-cols-2 gap-3">
          {output.images.map((img, i) => (
            <div key={`${img.name}-${i}`} className="bg-white border border-gray-100 rounded-xl overflow-hidden shadow-sm">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={img.dataUrl} alt={img.name} className="w-full object-contain" />
              <div className="p-2 flex justify-between items-center">
                <span className="text-xs text-gray-500 flex items-center gap-1">
                  <ImageIcon size={12} /> Hal. {i + 1}
                </span>
                <button
                  type="button"
                  onClick={() => downloadJpg(img.dataUrl, img.name)}
                  className="flex items-center gap-1 text-xs text-blue-600 font-medium hover:text-blue-800"
                >
                  <Download size={12} /> JPG
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ModeBadge() {
  const { tool } = useToolContext();
  const mode = MODE_BADGE[tool?.mode ?? 'local'];
  return (
    <span
      title={mode.hint}
      className={cn('ml-auto flex-shrink-0 text-[11px] font-semibold border rounded-full px-2 py-0.5', mode.className)}
    >
      {mode.label}
    </span>
  );
}

/** Sebelum → Sesudah, dengan persentase hemat atau tambahan. */
function SizeComparison({ before, after }: { before: number; after: number }) {
  const change = (1 - after / before) * 100;
  const smaller = change >= 1;
  const larger = change <= -1;
  return (
    <div className="flex items-center justify-between gap-3 bg-white border border-gray-100 rounded-xl px-3 py-2 shadow-sm text-sm">
      <span className="text-gray-500">
        {formatBytes(before)} <ArrowRight size={12} className="inline -mt-0.5 text-gray-400" />{' '}
        <span className="font-semibold text-gray-900">{formatBytes(after)}</span>
      </span>
      <span
        className={cn(
          'text-xs font-semibold rounded-full px-2 py-0.5',
          smaller ? 'bg-green-50 text-green-700' : larger ? 'bg-amber-50 text-amber-800' : 'bg-gray-100 text-gray-600',
        )}
      >
        {smaller ? `Hemat ${change.toFixed(0)}%` : larger ? `Bertambah ${Math.abs(change).toFixed(0)}%` : 'Ukuran sama'}
      </span>
    </div>
  );
}

/** Daftar tool lanjutan: hasil dikirim langsung ke tool tujuan tanpa unduh dan unggah ulang. */
function ChainMenu({ file }: { file: PdfOutputFile }) {
  const { tool, openTool } = useToolContext();
  const [open, setOpen] = useState(false);
  if (!tool || !openTool) return null;
  const targets = chainTargets(tool.id);

  function go(id: string) {
    setHandoff(new File([file.bytes as BlobPart], `${file.name}.pdf`, { type: 'application/pdf' }));
    openTool?.(id);
  }

  return (
    <div>
      <Button variant="ghost" size="md" className="w-full" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        Lanjut ke tool lain <ArrowRight size={16} />
      </Button>
      {open && (
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Tool lanjutan">
          {targets.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => go(t.id)}
                className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:border-blue-300 hover:text-blue-700"
              >
                <Icon size={13} /> {t.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function FileResultRow({ file }: { file: DownloadFile }) {
  function download() {
    const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  return (
    <li className="bg-white border border-gray-100 rounded-xl p-3 shadow-sm space-y-2">
      <div className="flex items-center gap-3">
        {file.previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={file.previewUrl} alt="" className="h-10 w-8 object-cover rounded bg-gray-100 flex-shrink-0" />
        ) : (
          <div className="bg-blue-50 p-2 rounded-lg flex-shrink-0">
            <FileText size={14} className="text-blue-600" />
          </div>
        )}
        <span className="text-sm text-gray-800 flex-1 truncate">{file.name}</span>
        <span className="text-xs text-gray-400">{formatBytes(file.bytes.length)}</span>
      </div>
      <Button variant="primary" size="md" className="w-full" onClick={download}>
        <Download size={16} /> Unduh
      </Button>
    </li>
  );
}

function PdfResultRow({ file }: { file: PdfOutputFile }) {
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  async function saveToHistory() {
    setSaveState('saving');
    setSaveError(null);
    try {
      await savePdfToHistory(file.bytes, file.name);
      setSaveState('saved');
    } catch (err) {
      setSaveError(toFriendlyMessage(err));
      setSaveState('error');
    }
  }

  return (
    <li className="bg-white border border-gray-100 rounded-xl p-3 shadow-sm space-y-2">
      <div className="flex items-center gap-3">
        <div className="bg-red-50 p-2 rounded-lg flex-shrink-0">
          <FileText size={14} className="text-red-500" />
        </div>
        <span className="text-sm text-gray-800 flex-1 truncate">{file.name}.pdf</span>
        <span className="text-xs text-gray-400">{formatBytes(file.bytes.length)}</span>
      </div>
      <div className="flex gap-2">
        <Button variant="primary" size="md" className="flex-1" onClick={() => downloadPdf(file.bytes, file.name)}>
          <Download size={16} /> Unduh
        </Button>
        <Button
          variant="outline"
          size="md"
          className="flex-1"
          onClick={saveToHistory}
          loading={saveState === 'saving'}
          disabled={saveState === 'saved'}
        >
          {saveState === 'saved'
            ? <><CheckCircle2 size={16} /> Tersimpan</>
            : <><Save size={16} /> Simpan ke Riwayat</>}
        </Button>
      </div>
      {saveError && (
        <p role="alert" className="text-xs text-red-600">{saveError}</p>
      )}
      <ChainMenu file={file} />
    </li>
  );
}
