'use client';

import { useState } from 'react';
import { CameraIcon, DownloadIcon, FileCheckIcon, UploadIcon } from './icons';

const STEPS = [
  { title: 'Ambil Foto / Upload', body: 'Buka kamera langsung dari browser atau pilih beberapa file foto JPG/PNG dari perangkat Anda.' },
  { title: 'Rapikan & Atur Filter', body: 'Sesuaikan sudut potong dokumen dan pilih filter kontras tinggi atau Magic Color agar tulisan terbaca jelas.' },
  { title: 'Export PDF Seketika', body: 'Unduh hasil sebagai satu file PDF rapi tanpa watermark, siap dikirim atau dicetak kapan saja.' },
] as const;

export default function StepsDemo() {
  const [step, setStep] = useState(0);

  return (
    <div className="grid items-center gap-8 lg:grid-cols-12">
      <div className="space-y-4 lg:col-span-5">
        {STEPS.map((s, i) => {
          const active = i === step;
          return (
            <button
              key={s.title}
              type="button"
              onClick={() => setStep(i)}
              aria-pressed={active}
              className={`w-full rounded-2xl border p-5 text-left transition-all duration-300 ${
                active ? 'border-brand-500 bg-white shadow-card' : 'border-slate-200 bg-white/60 hover:bg-white'
              }`}
            >
              <div className="flex items-start gap-4">
                <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-display text-sm font-bold transition-colors ${active ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                  {i + 1}
                </div>
                <div>
                  <h3 className="mb-1 font-display text-base font-bold text-slate-900">{s.title}</h3>
                  <p className="text-sm leading-relaxed text-slate-600">{s.body}</p>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <div className="lg:col-span-7">
        <div className="relative flex min-h-[340px] flex-col justify-center overflow-hidden rounded-3xl border border-slate-200/80 bg-white p-6 shadow-soft sm:p-10">
          <div className="mb-8 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-brand-600 transition-all duration-500" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
          </div>

          {step === 0 && (
            <div className="flex flex-col items-center justify-center text-center">
              <div className="grid w-full max-w-sm grid-cols-2 gap-4">
                <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-blue-200 bg-blue-50 p-6">
                  <div className="flex h-12 w-12 animate-pulse items-center justify-center rounded-2xl bg-brand-600 text-white shadow-md"><CameraIcon className="h-6 w-6" /></div>
                  <span className="text-xs font-bold text-slate-800">Kamera Langsung</span>
                </div>
                <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-emerald-200 bg-emerald-50 p-6">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500 text-white shadow-md"><UploadIcon className="h-6 w-6" /></div>
                  <span className="text-xs font-bold text-slate-800">Upload Multi-file</span>
                </div>
              </div>
              <p className="mt-6 text-xs font-medium text-slate-500">Mendukung format JPG, PNG, dan tangkapan kamera resolusi tinggi.</p>
            </div>
          )}

          {step === 1 && (
            <div className="flex flex-col items-center justify-center text-center">
              <div className="relative flex h-44 w-56 items-center justify-center rounded-xl border border-slate-200 bg-slate-100 p-4">
                <div className="relative flex h-full w-full flex-col justify-center gap-2 rounded-lg border-2 border-brand-500 bg-white p-3 shadow-sm">
                  {['-top-2 -left-2', '-top-2 -right-2', '-bottom-2 -left-2', '-bottom-2 -right-2'].map((pos) => (
                    <span key={pos} className={`absolute ${pos} h-4 w-4 rounded-full border-2 border-white bg-brand-600 shadow`} />
                  ))}
                  <div className="h-2 w-3/4 rounded bg-slate-800" />
                  <div className="h-2 w-full rounded bg-slate-300" />
                  <div className="h-2 w-5/6 rounded bg-slate-300" />
                  <div className="h-2 w-2/3 rounded bg-slate-200" />
                </div>
              </div>
              <div className="mt-6 w-full max-w-xs space-y-2">
                <div className="flex justify-between text-[11px] font-semibold text-slate-600"><span>Kontras &amp; Ketajaman</span><span className="text-brand-600">85%</span></div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full w-[85%] rounded-full bg-linear-to-r from-brand-500 to-blue-400" /></div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="flex flex-col items-center justify-center text-center">
              <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-3xl border border-emerald-200 bg-emerald-50 text-emerald-600 shadow-sm"><FileCheckIcon className="h-10 w-10" /></div>
              <h4 className="font-display text-lg font-bold text-slate-900">Dokumen_Scan_2026.pdf</h4>
              <p className="mb-5 mt-1 text-xs text-slate-500">3 Halaman · 420 KB · Tanpa Watermark</p>
              <span className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white shadow-md"><DownloadIcon className="h-4 w-4" /> Siap Diunduh</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
