/**
 * Menjalankan operasi PDF di Web Worker dengan progress nyata dan pembatalan sungguhan.
 * Bila Worker/OffscreenCanvas tidak tersedia, jatuh ke main thread dengan kode yang sama.
 */
import { PdfToolError } from '../errors';
import type { PdfInput, PdfOpName, PdfOps, WorkerMessage, WorkerRequest } from './protocol';

export interface CallOptions {
  /** fraction 0..1, atau null bila tidak diketahui. */
  onProgress?: (fraction: number | null, label?: string) => void;
  signal?: AbortSignal;
}

let nextId = 1;

/** Salin Uint8Array (supaya milik pemanggil tetap utuh) dan catat buffer untuk dipindahkan. */
function prepare(value: unknown, transfer: ArrayBuffer[]): unknown {
  if (value instanceof Uint8Array) {
    const copy = value.slice();
    transfer.push(copy.buffer as ArrayBuffer);
    return copy;
  }
  if (Array.isArray(value)) return value.map((v) => prepare(v, transfer));
  if (value instanceof File || value instanceof Blob) return value; // structured clone, tanpa salinan data
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, prepare(v, transfer)]));
  }
  return value;
}

function workerSupported(): boolean {
  return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined';
}

function abortError(): DOMException {
  return new DOMException('Dibatalkan', 'AbortError');
}

function rebuildError(name: string, message: string): Error {
  if (name === 'PdfToolError') return new PdfToolError(message);
  const err = new Error(message);
  err.name = name; // toFriendlyMessage memetakan PasswordException, InvalidPDFException, dll.
  return err;
}

async function runOnMainThread<K extends PdfOpName>(
  op: K, input: PdfOps[K]['in'], opts: CallOptions,
): Promise<PdfOps[K]['out']> {
  const { IMPLS } = await import('./impl');
  opts.signal?.throwIfAborted();
  const impl = IMPLS[op] as (i: unknown, r: (f: number | null, l?: string) => void) => Promise<PdfOps[K]['out']>;
  const result = await impl(input, (f, l) => opts.onProgress?.(f, l));
  opts.signal?.throwIfAborted();
  return result;
}

export function callPdfWorker<K extends PdfOpName>(
  op: K,
  input: PdfOps[K]['in'],
  opts: CallOptions = {},
): Promise<PdfOps[K]['out']> {
  if (!workerSupported()) return runOnMainThread(op, input, opts);
  if (opts.signal?.aborted) return Promise.reject(abortError());

  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./pdf.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      runOnMainThread(op, input, opts).then(resolve, reject);
      return;
    }

    const id = nextId++;
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      opts.signal?.removeEventListener('abort', onAbort);
      worker.terminate(); // melepas seluruh memori worker
      fn();
    };
    const onAbort = () => finish(() => reject(abortError()));
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    let heardFromWorker = false;
    worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
      const msg = e.data;
      if (msg.id !== id) return;
      heardFromWorker = true;
      if (msg.type === 'progress') opts.onProgress?.(msg.fraction, msg.label);
      else if (msg.type === 'result') finish(() => resolve(msg.value as PdfOps[K]['out']));
      else finish(() => reject(rebuildError(msg.name, msg.message)));
    };
    worker.onerror = (e) => {
      e.preventDefault();
      if (!heardFromWorker && !opts.signal?.aborted) {
        // Worker gagal start (skrip tak termuat, dsb.): jalankan di main thread alih-alih gagal.
        console.warn('[pdf-worker] gagal start, memakai main thread:', e.message);
        finish(() => runOnMainThread(op, input, opts).then(resolve, reject));
        return;
      }
      finish(() => reject(new PdfToolError(
        'Pemrosesan berhenti di tengah jalan, kemungkinan memori perangkat tidak cukup. Coba berkas yang lebih kecil.',
      )));
    };

    const transfer: ArrayBuffer[] = [];
    const request: WorkerRequest = { id, op, input: prepare(input, transfer) };
    worker.postMessage(request, transfer);
  });
}

export type { PdfInput };

/** Hubungkan `report` dan `signal` dari ToolRunner ke opsi pemanggilan worker. */
export function workerOptions(
  report: (fraction?: number, label?: string) => void,
  signal: AbortSignal,
): CallOptions {
  return { onProgress: (f, l) => report(f === null ? undefined : f, l), signal };
}
