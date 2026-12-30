/// <reference lib="webworker" />
import { IMPLS } from './impl';
import type { PdfOpName, WorkerMessage, WorkerRequest } from './protocol';

/** Kumpulkan ArrayBuffer dari Uint8Array di dalam hasil agar dipindahkan (zero-copy), bukan disalin. */
function collectBuffers(value: unknown, out: Set<ArrayBuffer>): void {
  if (value instanceof Uint8Array) {
    if (value.byteOffset === 0 && value.byteLength === value.buffer.byteLength && value.buffer instanceof ArrayBuffer) {
      out.add(value.buffer);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value) collectBuffers(v, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectBuffers(v, out);
  }
}

const post = (msg: WorkerMessage, transfer?: Transferable[]) => self.postMessage(msg, transfer ?? []);

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, op, input } = event.data;
  try {
    const impl = IMPLS[op as PdfOpName] as (i: unknown, r: (f: number | null, l?: string) => void) => Promise<unknown>;
    const value = await impl(input, (fraction, label) => post({ id, type: 'progress', fraction, label }));
    const buffers = new Set<ArrayBuffer>();
    collectBuffers(value, buffers);
    post({ id, type: 'result', value }, [...buffers]);
  } catch (err) {
    post({
      id,
      type: 'error',
      name: err instanceof Error ? err.name : 'Error',
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
