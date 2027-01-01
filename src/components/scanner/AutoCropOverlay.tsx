'use client';

/**
 * AutoCropOverlay — CamScanner-style snap confirmation.
 *
 * Shown right after a high-confidence quad is detected:
 *   1. Full-screen flash (white) — like a camera shutter
 *   2. Document image appears with a dark scrim
 *   3. Green quad border "draws in" with a glow snap
 *   4. A teal light sweep runs top-to-bottom inside the quad (scan animation)
 *   5. Green checkmark + "Tepi terkunci" confirmation
 *   6. After animation, perspective crop & enhancement auto-starts
 *
 * prefers-reduced-motion: skips to completion immediately.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { Check, Crop } from 'lucide-react';
import type { CropRegion } from '@/types';
import Button from '@/components/ui/Button';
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
  const gradId = useId();
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [phase, setPhase] = useState<'flash' | 'show' | 'snap' | 'sweep' | 'done'>('flash');
  const confirmedRef = useRef(false);

  const reduceMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Load image dimensions
  useEffect(() => {
    confirmedRef.current = false;
    setPhase('flash');
    const img = new Image();
    img.onload = () => setNatural({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => setNatural({ w: 0, h: 0 });
    img.src = imageDataUrl;
  }, [imageDataUrl]);

  // Phase timeline
  useEffect(() => {
    if (!natural || !natural.w) return;

    if (reduceMotion) {
      // Skip animation — confirm immediately
      if (!confirmedRef.current) {
        confirmedRef.current = true;
        onAutoConfirm(crop);
      }
      return;
    }

    // flash → show (50ms)
    const t1 = setTimeout(() => setPhase('show'), 50);
    // show → snap (200ms)
    const t2 = setTimeout(() => setPhase('snap'), 200);
    // snap → sweep (500ms — after quad draw-in animation ~0.4s)
    const t3 = setTimeout(() => setPhase('sweep'), 500);
    // sweep → done + confirm (AUTO_CROP_ANIM_MS)
    const t4 = setTimeout(() => {
      setPhase('done');
      if (!confirmedRef.current) {
        confirmedRef.current = true;
        onAutoConfirm(crop);
      }
    }, AUTO_CROP_ANIM_MS);

    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); clearTimeout(t4); };
  }, [natural, crop, onAutoConfirm, reduceMotion]);

  // Convert a point from image-natural coordinates to percentage
  const pct = (p: { x: number; y: number }) =>
    natural?.w && natural?.h
      ? { x: (p.x / natural.w) * 100, y: (p.y / natural.h) * 100 }
      : { x: 0, y: 0 };

  const points = CORNER_ORDER.map((k) => pct(crop[k]));
  const polygonPoints = points.map((p) => `${p.x},${p.y}`).join(' ');
  const beamTopPct = Math.min(...points.map((p) => p.y));
  const beamBotPct = Math.max(...points.map((p) => p.y));
  const beamH = Math.max(0.5, beamBotPct - beamTopPct);

  const showContent = phase !== 'flash' && natural;
  const showQuad    = phase === 'snap' || phase === 'sweep' || phase === 'done';
  const showSweep   = phase === 'sweep';
  const showCheck   = phase === 'sweep' || phase === 'done';

  return (
    <div className="fixed inset-0 bg-black z-50 flex flex-col">

      {/* Camera shutter flash */}
      {phase === 'flash' && (
        <div className="absolute inset-0 bg-white z-60 animate-shutter-flash" />
      )}

      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 safe-area-pt flex-shrink-0 relative z-10">
        {showCheck ? (
          <div className="flex items-center gap-2 animate-fade-up">
            <span className="flex items-center justify-center w-8 h-8 rounded-full bg-teal-500">
              <Check size={16} className="text-white" />
            </span>
            <div>
              <p className="text-white text-sm font-semibold leading-tight">Tepi dokumen terkunci</p>
              <p className="text-white/55 text-[11px] leading-tight">
                Memotong otomatis{confidence > 0 ? ` · ${Math.round(confidence * 100)}%` : ''}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-white/10 animate-pulse" />
            <div>
              <div className="h-3.5 w-32 bg-white/20 rounded animate-pulse" />
              <div className="h-2.5 w-20 bg-white/10 rounded mt-1 animate-pulse" />
            </div>
          </div>
        )}
        <span className="text-white/35 text-xs">Potong Otomatis</span>
      </div>

      {/* Main image + overlay stage */}
      <div className="flex-1 flex items-center justify-center overflow-hidden px-4" style={{ minHeight: 0 }}>
        {showContent ? (
          <div className="relative max-w-full max-h-full">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageDataUrl}
              alt="Pratinjau potong otomatis"
              className={`max-w-full max-h-full object-contain rounded-lg transition-opacity duration-200 ${
                phase === 'show' ? 'opacity-0 scale-98' : 'opacity-100 scale-100'
              }`}
              style={{ maxHeight: '70vh', transition: 'opacity 0.18s ease, transform 0.18s ease' }}
              draggable={false}
            />
            {/* SVG overlay */}
            {showQuad && (
              <svg
                className="absolute inset-0 w-full h-full pointer-events-none"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                <defs>
                  <clipPath id={clipId}>
                    <polygon points={polygonPoints} />
                  </clipPath>
                  <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#14B8A6" stopOpacity="0" />
                    <stop offset="40%" stopColor="#5EEAD4" stopOpacity="0.85" />
                    <stop offset="60%" stopColor="#5EEAD4" stopOpacity="0.85" />
                    <stop offset="100%" stopColor="#14B8A6" stopOpacity="0" />
                  </linearGradient>
                </defs>

                {/* Dark scrim outside quad */}
                <path
                  d={`M0,0 H100 V100 H0 Z M${polygonPoints} Z`}
                  fill="rgba(0,0,0,0.5)"
                  fillRule="evenodd"
                />

                {/* Scan line sweep — clipped to quad */}
                {showSweep && (
                  <g clipPath={`url(#${clipId})`}>
                    {/* Wide soft beam */}
                    <rect
                      className="autoscan-beam"
                      x="0"
                      y={beamTopPct - 2}
                      width="100"
                      height={Math.max(beamH * 0.35, 8)}
                      fill={`url(#${gradId})`}
                      opacity="0.8"
                    />
                    {/* Sharp leading edge line */}
                    <rect
                      className="autoscan-beam-line"
                      x="0"
                      y={beamTopPct - 2 + Math.max(beamH * 0.35, 8) - 1}
                      width="100"
                      height="1"
                      fill="#5EEAD4"
                      opacity="1"
                    />
                  </g>
                )}

                {/* Quad border with draw-in snap */}
                <polygon
                  className="autoscan-quad"
                  points={polygonPoints}
                  fill="rgba(20,184,166,0.08)"
                  stroke="#14B8A6"
                  strokeWidth="0.6"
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
                    r="1"
                    fill="#ffffff"
                    stroke="#14B8A6"
                    strokeWidth="0.4"
                  />
                ))}

                {/* Corner L-shaped brackets (like CamScanner) */}
                {points.map((p, i) => {
                  const prev = points[(i + 3) % 4];
                  const next = points[(i + 1) % 4];
                  const len = 4; // % of viewport
                  const d1x = (p.x - prev.x), d1y = (p.y - prev.y);
                  const l1 = Math.hypot(d1x, d1y) || 1;
                  const d2x = (next.x - p.x), d2y = (next.y - p.y);
                  const l2 = Math.hypot(d2x, d2y) || 1;
                  return (
                    <g key={`bracket-${i}`} className="autoscan-dot">
                      <line
                        x1={p.x - (d1x / l1) * len}
                        y1={p.y - (d1y / l1) * len}
                        x2={p.x}
                        y2={p.y}
                        stroke="#14B8A6"
                        strokeWidth="1"
                        strokeLinecap="round"
                      />
                      <line
                        x1={p.x}
                        y1={p.y}
                        x2={p.x + (d2x / l2) * len}
                        y2={p.y + (d2y / l2) * len}
                        stroke="#14B8A6"
                        strokeWidth="1"
                        strokeLinecap="round"
                      />
                    </g>
                  );
                })}
              </svg>
            )}
          </div>
        ) : (
          // Placeholder while image loads
          <div className="w-full h-full max-w-sm max-h-96 bg-white/5 rounded-lg animate-pulse" style={{ maxHeight: '70vh' }} />
        )}
      </div>

      {/* Footer */}
      <div className="px-4 py-4 safe-area-pb flex-shrink-0 relative z-10">
        <Button
          variant="ghost"
          size="md"
          className="w-full text-white/75 hover:bg-white/10 border border-white/20"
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
