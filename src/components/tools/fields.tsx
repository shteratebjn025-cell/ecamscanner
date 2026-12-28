'use client';

import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/utils/cn';
import { parsePageRanges } from '@/lib/pdf/page-ranges';
import { toFriendlyMessage } from '@/lib/pdf/errors';

export function Field({
  label, hint, htmlFor, children,
}: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="text-sm font-medium text-gray-700 block mb-1.5">{label}</label>
      {children}
      {hint && <p className="text-xs text-gray-400 mt-1">{hint}</p>}
    </div>
  );
}

const inputClass =
  'w-full border border-gray-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white';

export function TextField({
  label, hint, value, onChange, placeholder, error,
}: {
  label: string; hint?: string; value: string; onChange: (v: string) => void;
  placeholder?: string; error?: string | null;
}) {
  const id = useId();
  return (
    <div>
      <Field label={label} htmlFor={id} hint={error ? undefined : hint}>
        <input
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          className={cn(inputClass, error && 'border-red-400 focus:ring-red-500')}
        />
      </Field>
      {error && <p role="alert" className="text-xs text-red-600 mt-1">{error}</p>}
    </div>
  );
}

export function NumberField({
  label, hint, value, onChange, min, max, step = 1,
}: {
  label: string; hint?: string; value: number; onChange: (v: number) => void;
  min?: number; max?: number; step?: number;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        value={Number.isFinite(value) ? value : ''}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))}
        className={inputClass}
      />
    </Field>
  );
}

export function SliderField({
  label, value, onChange, min, max, step = 1, unit = '', minLabel, maxLabel,
}: {
  label: string; value: number; onChange: (v: number) => void;
  min: number; max: number; step?: number; unit?: string; minLabel?: string; maxLabel?: string;
}) {
  const id = useId();
  return (
    <div>
      <div className="flex justify-between mb-1">
        <label htmlFor={id} className="text-sm font-medium text-gray-700">{label}</label>
        <span className="text-sm text-gray-500 tabular-nums">{value}{unit}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full h-2 accent-blue-600 cursor-pointer"
      />
      {(minLabel || maxLabel) && (
        <div className="flex justify-between text-xs text-gray-400 mt-0.5">
          <span>{minLabel}</span><span>{maxLabel}</span>
        </div>
      )}
    </div>
  );
}

export function Segmented<T extends string | number>({
  label, value, onChange, options, disabled,
}: {
  label?: string; value: T; onChange: (v: T) => void;
  options: ReadonlyArray<{ value: T; label: string }>; disabled?: boolean;
}) {
  return (
    <div>
      {label && <p className="text-sm font-medium text-gray-700 mb-1.5">{label}</p>}
      <div role="radiogroup" aria-label={label} className="flex gap-2">
        {options.map((o) => {
          const active = o.value === value;
          return (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onChange(o.value)}
              className={cn(
                'flex-1 py-2 rounded-xl text-sm font-medium border transition-colors disabled:opacity-40',
                active
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-gray-700 border-gray-300 hover:border-blue-300',
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Grid of position buttons (rows × 3 columns). */
export function PositionPicker<V extends string>({
  label, verticals, value, onChange,
}: {
  label: string;
  verticals: ReadonlyArray<{ value: V; label: string }>;
  value: { vertical: V; horizontal: 'left' | 'center' | 'right' };
  onChange: (v: { vertical: V; horizontal: 'left' | 'center' | 'right' }) => void;
}) {
  const horizontals = [
    { value: 'left', label: 'Kiri' },
    { value: 'center', label: 'Tengah' },
    { value: 'right', label: 'Kanan' },
  ] as const;
  return (
    <div>
      <p className="text-sm font-medium text-gray-700 mb-1.5">{label}</p>
      <div role="radiogroup" aria-label={label} className="grid grid-cols-3 gap-2">
        {verticals.flatMap((v) =>
          horizontals.map((h) => {
            const active = value.vertical === v.value && value.horizontal === h.value;
            return (
              <button
                key={`${v.value}-${h.value}`}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onChange({ vertical: v.value, horizontal: h.value })}
                className={cn(
                  'py-2 rounded-xl text-xs font-medium border transition-colors',
                  active
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-gray-700 border-gray-300 hover:border-blue-300',
                )}
              >
                {v.label} {h.label}
              </button>
            );
          }),
        )}
      </div>
    </div>
  );
}

// ─── Page scope (all pages / range) ──────────────────────────────────────────

export interface PageScope {
  mode: 'all' | 'range';
  text: string;
}

export const DEFAULT_PAGE_SCOPE: PageScope = { mode: 'all', text: '' };

/** Returns 0-based indices, or null for "all pages". Throws PdfToolError when invalid. */
export function resolvePageScope(scope: PageScope, totalPages: number): number[] | null {
  return scope.mode === 'all' ? null : parsePageRanges(scope.text, totalPages, { sort: true });
}

export function pageScopeError(scope: PageScope, totalPages: number): string | null {
  if (scope.mode === 'all' || totalPages === 0) return null;
  if (!scope.text.trim()) return null; // stay quiet until the user types
  try {
    parsePageRanges(scope.text, totalPages);
    return null;
  } catch (err) {
    return toFriendlyMessage(err);
  }
}

export function pageScopeIsValid(scope: PageScope, totalPages: number): boolean {
  if (scope.mode === 'all') return true;
  try {
    parsePageRanges(scope.text, totalPages);
    return true;
  } catch {
    return false;
  }
}

export function PageScopeField({
  value, onChange, totalPages, label = 'Terapkan ke halaman',
}: {
  value: PageScope; onChange: (v: PageScope) => void; totalPages: number; label?: string;
}) {
  return (
    <div className="space-y-2">
      <Segmented
        label={label}
        value={value.mode}
        onChange={(mode) => onChange({ ...value, mode })}
        options={[
          { value: 'all', label: 'Semua halaman' },
          { value: 'range', label: 'Rentang' },
        ]}
      />
      {value.mode === 'range' && (
        <TextField
          label={`Rentang halaman (total ${totalPages})`}
          value={value.text}
          onChange={(text) => onChange({ ...value, text })}
          placeholder="1, 3, 5-7"
          hint="Pisahkan dengan koma. Contoh: 1, 3, 5-7"
          error={pageScopeError(value, totalPages)}
        />
      )}
    </div>
  );
}

/** Small banner shown while a PDF is loading or failed validation. */
export function PdfStatus({ loading, error, pageCount }: { loading: boolean; error: string | null; pageCount: number }) {
  if (loading) return <p className="text-xs text-gray-500">Membaca PDF…</p>;
  if (error) {
    return (
      <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
        {error}
      </p>
    );
  }
  if (pageCount > 0) return <p className="text-xs text-gray-500">Total {pageCount} halaman.</p>;
  return null;
}
