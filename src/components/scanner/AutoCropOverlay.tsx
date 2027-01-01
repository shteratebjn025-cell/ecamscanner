'use client';

/**
 * AutoCropOverlay — CamScanner-style snap confirmation.
 *
 * Shown right after a high-confidence quad is detected (camera capture or
 * single-file upload) when "Potong Otomatis" is ON:
 *   1. Document border locks in (draw + glow "snap")
 *   2. A soft vertical light sweep runs inside the quad
 *   3. The perspective crop & enhancement pipeline starts automatically
 *
 * The overlay never re-detects anything — it renders the quad produced by the
 * existing engines and hands it back untouched, so detection/warp accuracy is
 * unaffected. prefers-reduced-motion skips the animation and continues at once.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { Check, Crop } from 'lucide-react';
import type { CropRegion } from '@/types';
import Button from '@/components/ui/Button';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { AUTO_CROP_ANIM_MS } from '@/constants';

interface AutoCropOverlayProps {
  imageDataUrl: string;
  crop: CropRegion;
  confidence: number;
  onAutoConfirm: (crop: CropRegion) => void;
  onManualAdjust: () => void;
}

const CORNER_ORDER: Array<keyof CropRegion> = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];

export default function AutoCropOverlay({
  imageDataUrl,
  crop,
  confidence,
  onAutoConfirm,
  onManualAdjust,
}: AutoCropOverlayProps) {
  const clipId = useId();
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const confirmedRef = useRef(false);

  useEffect(() => {
    confirmedRef.current = false;
    const img = new Image();
    img.onload = () => setNatural({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => setNatural({ w: 0, h: 0 });
    img.src = imageDataUrl;
  }, [imageDataUrl]);

  useEffect(() => {
    if (!natural || !natural.w) return;
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const delay = reduceMotion ? 120 : AUTO_CROP_ANIM_MS;
    const timer = setTimeout(() => {
      if (confirmedRef.current) return;
      confirmedRef.current = true;
      onAutoConfirm(crop);
    }, delay);
    return () => clearTimeout(timer);
  }, [natural, crop, onAutoConfirm]);

  if (!natural) {
    return (
      <div className="fixed inset-0 bg-gray-950 z-50 flex items-center justify-center">
        <LoadingSpinner size="lg" label="Memuat..." className="text-white" />
      </div>
    );
  }

  const pct = (p: { x: number; y: number }) =>
    natural.w && natural.h
      ? { x: (p.x / natural.w) * 100, y: (p.y / natural.h) * 100 }
      : { x: 0, y: 0 };

  const points = CORNER_ORDER.map((k) => pct(crop[k]));
  const polygonPoints = points.map((p) => `${p.x},${p.y}`).join(' ');
  const beamTop = Math.min(...points.map((p) => p.y));
  const beamHeight = Math.max(0.01, Math.max(...points.map((p) => p.y)) - beamTop);

  return (
    <div className="fixed inset-0 bg-gray-950 z-50 flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 safe-area-pt flex-shrink-0">
        <div className="flex items-center gap-2">
          <span className="flex items-center justify-center w-8 h-8 rounded-full bg-teal-500/20">
            <Check size={16} className="text-teal-400" />
          </span>
          <div>
            <p className="text-white text-sm font-semibold leading-tight">Tepi dokumen terkunci</p>
            <p className="text-white/50 text-[11px] leading-tight">
              Memotong otomatis{confidence > 0 ? ` · ${Math.round(confidence * 100)}%` : ''}
            </p>
          </div>
        </div>
        <span className="text-white/40 text-xs">Potong Otomatis</span>
      </div>

      {/* Stage — quad border snap + scan line sweep inside the quad */}
      <div className="flex-1 flex items-center justify-center overflow-hidden px-4" style={{ minHeight: 0 }}>
        <div className="relative max-w-full max-h-full">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageDataUrl}
            alt="Pratinjau potong otomatis"
            className="max-w-full max-h-full object-contain rounded-lg"
            style={{ maxHeight: '70vh' }}
            draggable={false}
          />
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <defs>
              <clipPath id={clipId}>
                <polygon points={polygonPoints} />
              </clipPath>
            </defs>
            {/* Dark scrim outside the detected quad */}
            <path
              d={`M0,0 H100 V100 H0 Z M${polygonPoints} Z`}
              fill="rgba(0,0,0,0.45)"
              fillRule="evenodd"
            />
            {/* Scan line sweep — clipped to the quad */}
            <g clipPath={`url(#${clipId})`}>
              <rect
                className="autoscan-beam"
                x="0"
                y={beamTop}
                width="100"
                height={Math.max(beamHeight * 0.3, 6)}
                fill="url(#autoscan-gradient)"
                opacity="0.75"
              />
              {/* Garis terang di ujung sapuan agar geraknya jelas terlihat */}
              <rect
                className="autoscan-beam-line"
                x="0"
                y={beamTop + Math.max(beamHeight * 0.3, 6) - 1.2}
                width="100"
                height="1.2"
                fill="#5EEAD4"
                opacity="0.95"
              />
            </g>
            <defs>
              <linearGradient id="autoscan-gradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#14B8A6" stopOpacity="0" />
                <stop offset="50%" stopColor="#5EEAD4" stopOpacity="0.9" />
                <stop offset="100%" stopColor="#14B8A6" stopOpacity="0" />
              </linearGradient>
            </defs>
            {/* Locked quad border with draw-in snap */}
            <polygon
              className="autoscan-quad"
              points={polygonPoints}
              fill="none"
              stroke="#14B8A6"
              strokeWidth="0.7"
              pathLength={1}
              strokeLinejoin="round"
            />
            {/* Corner snap dots */}
            {points.map((p, i) => (
              <circle
                key={i}
                className="autoscan-dot"
                cx={p.x}
                cy={p.y}
                r="0.9"
                fill="#ffffff"
                stroke="#14B8A6"
                strokeWidth="0.45"
              />
            ))}
          </svg>
        </div>
      </div>

      {/* Footer — quick escape hatch to manual corner editing */}
      <div className="px-4 py-4 safe-area-pb flex-shrink-0">
        <Button
          variant="ghost"
          size="md"
          className="w-full text-white/80 hover:bg-white/10 border border-white/20"
          onClick={() => {
            if (confirmedRef.current) return;
            confirmedRef.current = true;
            onManualAdjust();
          }}
        >
          <Crop size={16} /> Sesuaikan Manual
        </Button>
      </div>
    </div>
  );
}
