'use client';
import { useEffect, useId, useState } from 'react';
import ToolWorkspace from './ToolWorkspace';
import { Note } from './ConvertTools';
import { PdfStatus } from './fields';
import { PDF_ACCEPT, baseName, useSinglePdfTool } from './hooks';
import type { ToolProps } from './types';
import { callPdfWorker, workerOptions } from '@/lib/pdf/worker/client';
import { toFriendlyMessage } from '@/lib/pdf/errors';
import type { FormFieldInfo, FormValues } from '@/lib/pdf/forms';

const inputClass =
  'w-full border border-gray-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white disabled:bg-gray-50 disabled:text-gray-400';

interface Loaded { bytes: Uint8Array; fields: FormFieldInfo[]; error: string | null }
interface Edits { bytes: Uint8Array | null; values: FormValues }

function FieldInput({
  field, value, onChange,
}: { field: FormFieldInfo; value: string | boolean | string[]; onChange: (v: string | boolean | string[]) => void }) {
  const id = useId();
  const label = (
    <label htmlFor={id} className="text-sm font-medium text-gray-700 block mb-1 break-words">
      {field.name}{field.readOnly && <span className="ml-1 text-xs font-normal text-gray-400">(hanya baca)</span>}
    </label>
  );
  if (field.type === 'checkbox') {
    return (
      <label className="flex items-center gap-2 text-sm text-gray-700 bg-white border border-gray-100 rounded-xl px-3 py-2.5">
        <input
          id={id} type="checkbox" checked={value === true} disabled={field.readOnly}
          onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-blue-600"
        />
        <span className="break-words">{field.name}</span>
      </label>
    );
  }
  if (field.type === 'radio') {
    return (
      <fieldset className="bg-white border border-gray-100 rounded-xl px-3 py-2.5">
        <legend className="text-sm font-medium text-gray-700 px-1 break-words">{field.name}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-1">
          {field.options.map((o) => (
            <label key={o} className="flex items-center gap-1.5 text-sm text-gray-700">
              <input
                type="radio" name={id} checked={value === o} disabled={field.readOnly}
                onChange={() => onChange(o)} className="accent-blue-600"
              />
              {o}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  if (field.type === 'dropdown') {
    return (
      <div>
        {label}
        <select id={id} value={String(value)} disabled={field.readOnly} onChange={(e) => onChange(e.target.value)} className={inputClass}>
          <option value="">(kosong)</option>
          {field.options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      </div>
    );
  }
  if (field.type === 'list') {
    const selected = Array.isArray(value) ? value : [];
    return (
      <div>
        {label}
        <select
          id={id} multiple size={Math.min(6, Math.max(3, field.options.length))} value={selected} disabled={field.readOnly}
          onChange={(e) => onChange(Array.from(e.target.selectedOptions, (o) => o.value))} className={inputClass}
        >
          {field.options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <p className="text-xs text-gray-400 mt-1">Tahan Ctrl atau Cmd untuk memilih lebih dari satu.</p>
      </div>
    );
  }
  return (
    <div>
      {label}
      {field.multiline ? (
        <textarea
          id={id} rows={3} value={String(value)} maxLength={field.maxLength ?? undefined} disabled={field.readOnly}
          onChange={(e) => onChange(e.target.value)} className={inputClass}
        />
      ) : (
        <input
          id={id} type="text" value={String(value)} maxLength={field.maxLength ?? undefined} disabled={field.readOnly}
          onChange={(e) => onChange(e.target.value)} className={inputClass}
        />
      )}
    </div>
  );
}

export default function FormsTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [edits, setEdits] = useState<Edits>({ bytes: null, values: {} });
  const [flatten, setFlatten] = useState(false);

  // Baca kolom formulir di worker setiap kali berkas berganti.
  useEffect(() => {
    const bytes = src.bytes;
    if (!bytes) return;
    let cancelled = false;
    callPdfWorker('formRead', { pdf: bytes })
      .then((fields) => { if (!cancelled) setLoaded({ bytes, fields, error: null }); })
      .catch((err) => { if (!cancelled) setLoaded({ bytes, fields: [], error: toFriendlyMessage(err) }); });
    return () => { cancelled = true; };
  }, [src.bytes]);

  const current = loaded && loaded.bytes === src.bytes ? loaded : null;
  const values: FormValues = edits.bytes === src.bytes ? edits.values : {};
  const changed = Object.keys(values).length;

  function setValue(name: string, v: string | boolean | string[]) {
    setEdits({ bytes: src.bytes, values: { ...values, [name]: v } });
    runner.reset();
  }

  const hasFields = (current?.fields.length ?? 0) > 0;
  return (
    <ToolWorkspace
      title="Isi Formulir PDF"
      description="Isi kolom formulir langsung di sini"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={hasFields && (changed > 0 || flatten)}
      runLabel={flatten ? 'Isi dan Ratakan Formulir' : 'Simpan Isian'}
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new Error('PDF belum siap');
        const bytes = await callPdfWorker('formFill', { pdf: src.bytes, values, flatten }, workerOptions(report, signal));
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_isi`, bytes }],
          message: `${changed} kolom diisi.${flatten ? ' Formulir diratakan, jadi isiannya tidak bisa diubah lagi.' : ''}`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />
      {src.bytes && !current && <p className="text-sm text-gray-500">Membaca kolom formulir…</p>}
      {current?.error && (
        <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{current.error}</p>
      )}
      {current && !current.error && !hasFields && (
        <Note>PDF ini tidak punya kolom formulir isian (AcroForm). Untuk menulis di atas halaman biasa, pakai tool Edit PDF. Formulir XFA tidak didukung.</Note>
      )}
      {current && hasFields && (
        <>
          <div className="space-y-3">
            {current.fields.map((f) => (
              <FieldInput key={f.name} field={f} value={values[f.name] ?? f.value} onChange={(v) => setValue(f.name, v)} />
            ))}
          </div>
          <label className="flex items-start gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={flatten} onChange={(e) => { setFlatten(e.target.checked); runner.reset(); }} className="mt-0.5 h-4 w-4 accent-blue-600" />
            <span>
              Ratakan formulir setelah diisi
              <span className="block text-xs text-gray-400">Isian menjadi bagian halaman dan tidak bisa diubah lagi.</span>
            </span>
          </label>
        </>
      )}
    </ToolWorkspace>
  );
}
