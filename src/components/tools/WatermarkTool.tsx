'use client';

import { useEffect, useRef, useState } from 'react';
import ToolWorkspace from './ToolWorkspace';
import { PDF_ACCEPT, baseName, readBytes, useSinglePdfTool } from './hooks';
import {
  DEFAULT_PAGE_SCOPE, Field, PageScopeField, PdfStatus, PositionPicker, Segmented, SliderField, TextField,
  pageScopeIsValid, resolvePageScope, type PageScope,
} from './fields';
import Button from '@/components/ui/Button';
import type { ToolProps } from './types';
import type { WatermarkLayout, WatermarkPosition } from '@/lib/pdf/watermark';
import { callPdfWorker, workerOptions } from '@/lib/pdf/worker/client';
import { PdfToolError } from '@/lib/pdf/errors';

type Mode = 'text' | 'image';

export default function WatermarkTool({ onBack }: ToolProps) {
  const { runner, list, src, file } = useSinglePdfTool();
  const [mode, setMode] = useState<Mode>('text');
  const [scope, setScope] = useState<PageScope>(DEFAULT_PAGE_SCOPE);
  const [opacity, setOpacity] = useState(30);

  // Text mode
  const [text, setText] = useState('RAHASIA');
  const [color, setColor] = useState('#888888');
  const [fontSize, setFontSize] = useState(60);
  const [rotation, setRotation] = useState(45);
  const [layout, setLayout] = useState<WatermarkLayout>('center');

  // Image mode
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageNotice, setImageNotice] = useState<string | null>(null);
  const [scale, setScale] = useState(30);
  const [position, setPosition] = useState<WatermarkPosition>({ vertical: 'middle', horizontal: 'center' });

  useEffect(() => {
    if (!imageFile) return;
    const url = URL.createObjectURL(imageFile);
    // Object URL is an external resource that must be created and revoked together.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  function onPickImage(f: File | undefined) {
    if (!f) return;
    const isPng = f.type === 'image/png' || f.name.toLowerCase().endsWith('.png');
    const isJpg = f.type === 'image/jpeg' || /\.jpe?g$/i.test(f.name);
    if (!isPng && !isJpg) {
      setImageNotice('Gambar watermark harus berformat PNG atau JPG.');
      return;
    }
    if (f.size > 10 * 1024 * 1024) {
      setImageNotice('Gambar watermark terlalu besar (maks 10 MB).');
      return;
    }
    setImageNotice(null);
    setImageFile(f);
    runner.reset();
  }

  const scopeOk = pageScopeIsValid(scope, src.pageCount) && (scope.mode === 'all' || scope.text.trim() !== '');
  const modeOk = mode === 'text' ? text.trim().length > 0 : imageFile !== null;
  const canRun = src.bytes !== null && scopeOk && modeOk;

  return (
    <ToolWorkspace
      title="Watermark PDF"
      description="Tambahkan teks atau gambar di atas halaman"
      onBack={onBack}
      accept={PDF_ACCEPT}
      fileList={list}
      runner={runner}
      canRun={canRun}
      runLabel="Tambahkan Watermark"
      onRun={() => runner.run(async (report, signal) => {
        if (!src.bytes) throw new PdfToolError('PDF belum siap dibaca.');
        const pageIndices = resolvePageScope(scope, src.pageCount);
        const opts = workerOptions(report, signal);

        let bytes: Uint8Array;
        if (mode === 'text') {
          bytes = await callPdfWorker('watermark', {
            pdf: src.bytes,
            options: { mode: 'text', text, colorHex: color, fontSize, opacity: opacity / 100, rotation, layout, pageIndices },
          }, opts);
        } else {
          if (!imageFile) throw new PdfToolError('Pilih gambar watermark terlebih dahulu.');
          bytes = await callPdfWorker('watermark', {
            pdf: src.bytes,
            options: {
              mode: 'image',
              image: { bytes: await readBytes(imageFile), type: imageFile.type === 'image/png' || /\.png$/i.test(imageFile.name) ? 'png' : 'jpg' },
              scale: scale / 100,
              opacity: opacity / 100,
              position,
              pageIndices,
            },
          }, opts);
        }
        const count = pageIndices ? pageIndices.length : src.pageCount;
        return {
          kind: 'pdf',
          files: [{ name: `${baseName(file)}_watermark`, bytes }],
          message: `Watermark ditambahkan ke ${count} halaman.`,
        };
      })}
    >
      <PdfStatus loading={src.loading} error={src.error} pageCount={src.pageCount} />

      <Segmented
        label="Jenis watermark"
        value={mode}
        onChange={(m) => { setMode(m); runner.reset(); }}
        options={[
          { value: 'text', label: 'Teks' },
          { value: 'image', label: 'Gambar' },
        ]}
      />

      {mode === 'text' ? (
        <div className="space-y-4">
          <TextField
            label="Teks watermark"
            hint="Huruf Latin, angka, dan tanda baca umum."
            value={text}
            onChange={setText}
            placeholder="RAHASIA"
          />
          <Field label="Warna" htmlFor="wm-color">
            <input
              id="wm-color"
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="h-10 w-full rounded-xl border border-gray-300 bg-white p-1 cursor-pointer"
            />
          </Field>
          <SliderField label="Ukuran font" value={fontSize} onChange={setFontSize} min={10} max={200} unit=" pt" />
          <SliderField label="Rotasi" value={rotation} onChange={setRotation} min={-90} max={90} step={5} unit="°" />
          <Segmented
            label="Tata letak"
            value={layout}
            onChange={setLayout}
            options={[
              { value: 'center', label: 'Tengah' },
              { value: 'grid', label: 'Grid (berulang)' },
            ]}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <p className="text-sm font-medium text-gray-700 mb-1.5">Gambar watermark</p>
            <div className="flex items-center gap-3">
              {imagePreview && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imagePreview} alt="Pratinjau watermark" className="h-14 w-14 object-contain rounded-lg border border-gray-200 bg-[repeating-conic-gradient(#eee_0%_25%,#fff_0%_50%)] bg-[length:12px_12px]" />
              )}
              <Button variant="outline" size="md" onClick={() => imageInputRef.current?.click()}>
                {imageFile ? 'Ganti gambar' : 'Pilih gambar (PNG/JPG)'}
              </Button>
              {imageFile && <span className="text-xs text-gray-500 truncate">{imageFile.name}</span>}
            </div>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,.png,.jpg,.jpeg"
              className="hidden"
              onChange={(e) => { onPickImage(e.target.files?.[0]); e.target.value = ''; }}
            />
            {imageNotice && <p role="alert" className="text-xs text-red-600 mt-1">{imageNotice}</p>}
          </div>
          <SliderField label="Skala (lebar relatif halaman)" value={scale} onChange={setScale} min={5} max={100} step={5} unit="%" />
          <PositionPicker
            label="Posisi"
            verticals={[
              { value: 'top', label: 'Atas' },
              { value: 'middle', label: 'Tengah' },
              { value: 'bottom', label: 'Bawah' },
            ]}
            value={position}
            onChange={setPosition}
          />
        </div>
      )}

      <SliderField label="Opacity" value={opacity} onChange={setOpacity} min={5} max={100} step={5} unit="%" minLabel="Transparan" maxLabel="Solid" />

      <PageScopeField value={scope} onChange={setScope} totalPages={src.pageCount} />
    </ToolWorkspace>
  );
}
