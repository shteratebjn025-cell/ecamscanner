'use client';

/**
 * CameraView.tsx — Real-time Auto Scan Engine UI
 *
 * CamScanner-style continuous scanning:
 * - After each capture the camera stays open and immediately searches for the next page.
 * - A badge on the shutter button shows how many pages have been captured.
 * - "Selesai" button finishes the session (goes to page manager).
 * - All detection logic lives in useRealtimeScanner — this component is pure presentation.
 */

import { useRef } from 'react';
import {
  X,
  Image as ImageIcon,
  Zap,
  ZapOff,
  AlertCircle,
  RefreshCw,
  FlipHorizontal,
  ScanLine,
  Check,
  Bug,
} from 'lucide-react';
import Button from '@/components/ui/Button';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import type { CropRegion } from '@/types';
import { useRealtimeScanner } from '@/hooks/useRealtimeScanner';
import { preloadOpenCV } from '@/lib/image-processing/opencv-full-detector';
import { recommendedDetectionInterval } from '@/lib/settings/camera-mode';

// ─── Props ────────────────────────────────────────────────────────────────────

interface CameraViewProps {
  onCapture:         (dataUrl: string, detectedCrop: CropRegion | null, detectedConfidence?: number) => void;
  onClose:           () => void;
  onGalleryFallback: () => void;
  onFinish?:         () => void;   // called when user taps "Selesai" with ≥1 page
  pageCount?:        number;       // pages already in the document (from previous scans)
  /** Callback opsional: user memilih beralih ke mode manual (untuk device low-end). */
  onSwitchToManual?: () => void;
}

// ─── Status label helper ──────────────────────────────────────────────────────

function statusLabel(
  scanState: string,
  stableDurationMs: number,
  autoCaptureEnabled: boolean,
  capturedCount: number,
): { text: string; color: string } {
  switch (scanState) {
    case 'searching':
      return capturedCount > 0
        ? { text: 'Arahkan ke halaman berikutnya', color: 'bg-black/55 text-white/80' }
        : { text: 'Arahkan kamera ke dokumen', color: 'bg-black/55 text-white/70' };
    case 'detecting':
      return { text: 'Dokumen terdeteksi…', color: 'bg-blue-500/85 text-white' };
    case 'stabilizing': {
      const pct = Math.min(100, Math.round((stableDurationMs / 600) * 100));
      return { text: `Menstabilkan… ${pct}%`, color: 'bg-amber-500/85 text-white' };
    }
    case 'ready':
      return {
        text: autoCaptureEnabled ? 'Siap — mengambil foto…' : '✓ Siap diambil',
        color: 'bg-teal-500/90 text-white',
      };
    case 'capturing':
      return { text: 'Mengambil foto…', color: 'bg-teal-600/90 text-white' };
    case 'processing':
      return { text: 'Memproses…', color: 'bg-indigo-500/85 text-white' };
    default:
      return { text: 'Arahkan kamera ke dokumen', color: 'bg-black/55 text-white/70' };
  }
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function CameraView({
  onCapture,
  onClose,
  onGalleryFallback,
  onFinish,
  pageCount = 0,
  onSwitchToManual,
}: CameraViewProps) {
  const videoRef   = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const debugRef   = useRef<HTMLCanvasElement>(null);

  // Start loading OpenCV.js in background as soon as scanner opens.
  preloadOpenCV();

  const { state, actions } = useRealtimeScanner({
    videoRef,
    overlayRef,
    debugRef,
    onCapture: (dataUrl, crop, confidence) => onCapture(dataUrl, crop, confidence),
    onError:   (err) => console.warn('[CameraView] camera error', err),
    continuousMode: true,
    detectionIntervalMs: recommendedDetectionInterval(),
  });

  const {
    viewState,
    scanState,
    detectionStatus,
    stableDurationMs,
    hint,
    flashAvailable,
    flashOn,
    switching,
    hasMultipleCameras,
    cameraError,
    autoCaptureEnabled,
    activeBackend,
    detectorStatus,
    debugEnabled,
    capturedCount,
  } = state;

  // Total pages including pre-existing pages from document
  const totalPages = pageCount + capturedCount;

  const backendBadge =
    activeBackend === 'onnx-webgpu'
      ? { label: 'AI · WebGPU', cls: 'bg-emerald-500/80 text-white' }
      : activeBackend === 'onnx-wasm'
        ? { label: 'AI · WASM', cls: 'bg-indigo-500/80 text-white' }
        : detectorStatus?.mode === 'hybrid' && (detectorStatus.modelState === 'checking' || detectorStatus.modelState === 'loading')
          ? { label: 'AI…', cls: 'bg-black/50 text-white/55' }
        : activeBackend === 'opencv'
          ? { label: 'OpenCV', cls: 'bg-black/50 text-white/85' }
          : { label: 'OpenCV…', cls: 'bg-black/50 text-white/55' };

  const label = statusLabel(scanState, stableDurationMs, autoCaptureEnabled, capturedCount);

  const isDocDetected = ['detecting', 'stabilizing', 'ready', 'capturing'].includes(scanState);
  const hasAnyDetection = isDocDetected || detectionStatus === 'low-confidence';

  // Processing: camera is busy but still visible — show a brief overlay
  const isProcessing = scanState === 'processing';

  return (
    <div className="fixed inset-0 bg-black z-50 flex flex-col">

      {/* Video */}
      <video
        ref={videoRef}
        className={`absolute inset-0 w-full h-full object-cover ${viewState !== 'active' ? 'hidden' : ''}`}
        playsInline
        muted
        autoPlay
      />

      {/* Debug edge-map preview */}
      <canvas
        ref={debugRef}
        className={`absolute inset-0 w-full h-full object-cover pointer-events-none opacity-70 ${
          viewState !== 'active' || !debugEnabled ? 'hidden' : ''
        }`}
      />
      {/* Overlay canvas */}
      <canvas
        ref={overlayRef}
        className={`absolute inset-0 pointer-events-none ${viewState !== 'active' ? 'hidden' : ''}`}
        style={{ width: '100%', height: '100%' }}
      />

      {/* ─── LOADING ────────────────────────────────────────────────────── */}
      {viewState === 'loading' && (
        <div className="flex-1 flex flex-col items-center justify-center gap-4">
          <LoadingSpinner size="lg" />
          <div className="text-center px-8">
            <p className="text-white font-medium text-base">Membuka Kamera…</p>
            <p className="text-white/50 text-sm mt-1">Izinkan akses kamera jika diminta</p>
          </div>
          <button onClick={onClose} className="text-white/40 text-sm mt-2">Batal</button>
        </div>
      )}

      {/* ─── ERROR ──────────────────────────────────────────────────────── */}
      {viewState === 'error' && cameraError && (
        <div className="flex-1 flex flex-col items-center justify-center p-6 gap-4">
          <div className="bg-red-500/20 rounded-full p-5">
            <AlertCircle size={40} className="text-red-400" />
          </div>
          <div className="text-center">
            <h2 className="text-white font-bold text-lg mb-2">{cameraError.title}</h2>
            <p className="text-white/60 text-sm max-w-xs">{cameraError.message}</p>
          </div>

          {cameraError.showGuide && (
            <div className="bg-white/10 rounded-2xl p-4 w-full max-w-xs text-xs text-white/70 space-y-1 leading-relaxed">
              <p className="font-semibold text-white/90 mb-1">Aktifkan izin kamera:</p>
              <p>1. Ketuk 🔒 di address bar</p>
              <p>2. Izin Situs → Kamera → Izinkan</p>
              <p>3. Muat ulang halaman</p>
            </div>
          )}

          <div className="w-full max-w-xs space-y-2.5">
            {cameraError.canRetry && (
              <Button variant="primary" size="lg" className="w-full" onClick={() => actions.openCamera('environment')}>
                <RefreshCw size={18} /> Coba Lagi
              </Button>
            )}
            <Button variant="outline" size="lg" className="w-full bg-transparent border-white/30 text-white" onClick={onGalleryFallback}>
              <ImageIcon size={18} /> Upload dari Galeri
            </Button>
            <Button variant="ghost" size="md" className="w-full text-white/40" onClick={onClose}>
              Kembali
            </Button>
          </div>
        </div>
      )}

      {/* ─── ACTIVE UI ──────────────────────────────────────────────────── */}
      {viewState === 'active' && (
        <>
          {/* Top bar */}
          <div className="absolute top-0 left-0 right-0 flex items-center justify-between px-4 pt-safe z-20">
            <div className="flex items-center gap-2.5 py-3">
              <button
                onClick={() => { actions.closeCamera(); onClose(); }}
                className="p-2.5 rounded-full bg-black/50 text-white backdrop-blur-sm"
                aria-label="Tutup kamera"
              >
                <X size={22} />
              </button>
              <span className={`px-2.5 py-1 rounded-full text-[10px] font-semibold tracking-wide backdrop-blur-sm ${backendBadge.cls}`}>
                {backendBadge.label}
              </span>
            </div>

            <div className="flex items-center gap-2 py-3">
              {/* Auto capture toggle */}
              <button
                onClick={() => actions.toggleAutoCapture(!autoCaptureEnabled)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium backdrop-blur-sm transition-all ${
                  autoCaptureEnabled ? 'bg-teal-500/80 text-white' : 'bg-black/50 text-white/60'
                }`}
                aria-label={autoCaptureEnabled ? 'Matikan auto-capture' : 'Aktifkan auto-capture'}
              >
                <ScanLine size={14} />
                {autoCaptureEnabled ? 'Auto' : 'Manual'}
              </button>

              {/* Switch to manual mode */}
              {onSwitchToManual && (
                <button
                  onClick={onSwitchToManual}
                  className="px-3 py-1.5 rounded-full text-xs font-medium bg-black/50 text-white/70 backdrop-blur-sm"
                  aria-label="Beralih ke mode manual"
                >
                  Ke Manual
                </button>
              )}

              {/* Debug toggle */}
              {process.env.NODE_ENV !== 'production' && (
                <button
                  onClick={actions.toggleDebug}
                  className={`p-2.5 rounded-full backdrop-blur-sm ${
                    debugEnabled ? 'bg-fuchsia-500/80 text-white' : 'bg-black/50 text-white/60'
                  }`}
                  aria-label="Toggle debug"
                  aria-pressed={debugEnabled}
                >
                  <Bug size={18} />
                </button>
              )}
              {flashAvailable && (
                <button
                  onClick={actions.toggleFlash}
                  className="p-2.5 rounded-full bg-black/50 text-white backdrop-blur-sm"
                  aria-label={flashOn ? 'Matikan flash' : 'Nyalakan flash'}
                >
                  {flashOn ? <Zap size={20} className="text-yellow-400" /> : <ZapOff size={20} />}
                </button>
              )}
            </div>
          </div>

          {/* Detection status pill */}
          <div className="absolute top-20 left-0 right-0 flex justify-center z-20 pointer-events-none">
            <div className={`px-4 py-1.5 rounded-full text-xs font-medium transition-all duration-200 backdrop-blur-sm ${label.color}`}>
              {label.text}
            </div>
          </div>

          {/* Debug info overlay */}
          {debugEnabled && (
            <div className="absolute top-28 left-3 z-20 pointer-events-none bg-black/70 rounded-lg px-2.5 py-1.5 text-[10px] leading-tight text-white/85 space-y-0.5">
              <p><span className="text-red-400">■</span> Abu-abu / CLAHE</p>
              <p><span className="text-green-400">■</span> Warna (S, L, b)</p>
              <p><span className="text-blue-400">■</span> Hasil MORPH_CLOSE</p>
              {detectorStatus && (
                <div className="pt-1 mt-1 border-t border-white/20 max-w-[240px] space-y-0.5">
                  <p>Backend: <b>{detectorStatus.activeBackend}</b> · Model: <b>{detectorStatus.modelState}</b></p>
                  <p>WebGPU: {detectorStatus.webgpuSupported ? 'ya' : 'tidak'}{detectorStatus.avgInferenceMs !== null ? ` · ${detectorStatus.avgInferenceMs}ms` : ''}</p>
                </div>
              )}
            </div>
          )}

          {/* Quality hint */}
          {state.quality?.hint && (scanState === 'stabilizing' || scanState === 'detecting') && (
            <div className="absolute top-32 left-0 right-0 flex justify-center z-20 pointer-events-none px-6">
              <div className="bg-black/70 rounded-xl px-4 py-2 text-xs text-amber-300 text-center max-w-xs backdrop-blur-sm">
                {state.quality.hint}
              </div>
            </div>
          )}

          {/* Guide frame — shown when no document detected */}
          {!hasAnyDetection && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
              <div className="relative" style={{ width: '78%', height: '55%' }}>
                <div className="absolute inset-0 border-2 border-dashed border-white/20 rounded-xl" />
                {/* CamScanner-style corner brackets */}
                {[
                  'top-0 left-0',
                  'top-0 right-0',
                  'bottom-0 left-0',
                  'bottom-0 right-0',
                ].map((pos, i) => (
                  <div key={i} className={`absolute ${pos} w-7 h-7`}>
                    <div className={`absolute ${i === 0 ? 'top-0 left-0 border-t-2 border-l-2' : i === 1 ? 'top-0 right-0 border-t-2 border-r-2' : i === 2 ? 'bottom-0 left-0 border-b-2 border-l-2' : 'bottom-0 right-0 border-b-2 border-r-2'} w-5 h-5 border-white/60 rounded-sm`} />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Brief flash after capture — non-blocking */}
          {isProcessing && (
            <div className="absolute inset-0 z-25 pointer-events-none animate-camera-flash" />
          )}

          {/* Bottom controls */}
          <div className="absolute bottom-0 left-0 right-0 safe-area-pb z-20">
            <div className="flex items-center justify-between px-10 py-5 bg-gradient-to-t from-black/90 via-black/60 to-transparent">

              {/* Gallery fallback */}
              <button
                onClick={onGalleryFallback}
                className="p-3 rounded-full bg-white/20 backdrop-blur-sm text-white active:bg-white/30"
                aria-label="Upload dari galeri"
              >
                <ImageIcon size={24} />
              </button>

              {/* Capture button with page count badge */}
              <div className="relative">
                <button
                  onClick={actions.triggerCapture}
                  className="active:scale-95 transition-transform"
                  style={{ width: 80, height: 80 }}
                  aria-label={`Ambil foto${totalPages > 0 ? ` (${totalPages} halaman)` : ''}`}
                  disabled={scanState === 'capturing'}
                >
                  <div className="relative w-full h-full flex items-center justify-center">
                    {/* Outer ring — color by detection state */}
                    <div className={`absolute inset-0 rounded-full border-4 transition-colors duration-200 ${
                      scanState === 'ready' || scanState === 'capturing'
                        ? 'border-teal-400 shadow-[0_0_16px_rgba(20,184,166,0.5)]'
                        : isDocDetected
                          ? 'border-amber-400'
                          : 'border-white/80'
                    }`} />
                    {/* Pulsing ring when ready */}
                    {(scanState === 'ready') && (
                      <div className="absolute inset-0 rounded-full border-2 border-teal-400 animate-ping-slow opacity-60" />
                    )}
                    {/* Inner circle */}
                    <div className={`w-[62px] h-[62px] rounded-full shadow-lg transition-colors duration-200 flex items-center justify-center ${
                      scanState === 'ready' || scanState === 'capturing'
                        ? 'bg-teal-500'
                        : isDocDetected
                          ? 'bg-amber-400'
                          : 'bg-white'
                    }`}>
                      {scanState === 'capturing' && (
                        <div className="w-6 h-6 rounded-full border-2 border-white border-t-transparent animate-spin" />
                      )}
                    </div>
                  </div>
                </button>
                {/* Page count badge */}
                {totalPages > 0 && (
                  <div className="absolute -top-1 -right-1 min-w-[20px] h-5 bg-teal-500 rounded-full flex items-center justify-center px-1.5 shadow-lg border-2 border-black">
                    <span className="text-[10px] font-bold text-white">{totalPages}</span>
                  </div>
                )}
              </div>

              {/* Finish button (visible when ≥1 page captured) OR switch camera */}
              {totalPages > 0 && onFinish ? (
                <button
                  onClick={() => { actions.closeCamera(); onFinish(); }}
                  className="flex flex-col items-center gap-1 p-2"
                  aria-label={`Selesai — ${totalPages} halaman`}
                >
                  <div className="w-12 h-12 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center active:bg-white/30">
                    <Check size={22} className="text-white" />
                  </div>
                  <span className="text-white/70 text-[10px] font-medium">Selesai</span>
                </button>
              ) : hasMultipleCameras ? (
                <button
                  onClick={actions.switchCamera}
                  disabled={switching}
                  className="p-3 rounded-full bg-white/20 backdrop-blur-sm text-white disabled:opacity-40 active:bg-white/30"
                  aria-label="Ganti kamera"
                >
                  {switching
                    ? <span className="h-6 w-6 animate-spin rounded-full border-2 border-white border-t-transparent block" />
                    : <FlipHorizontal size={24} />
                  }
                </button>
              ) : (
                <div className="w-12 h-12" />
              )}
            </div>
          </div>

          {/* Hint when switching camera while having pages */}
          {hasMultipleCameras && totalPages > 0 && onFinish && (
            <div className="absolute bottom-28 right-4 z-20">
              <button
                onClick={actions.switchCamera}
                disabled={switching}
                className="p-2.5 rounded-full bg-white/20 backdrop-blur-sm text-white disabled:opacity-40"
                aria-label="Ganti kamera"
              >
                {switching
                  ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent block" />
                  : <FlipHorizontal size={20} />
                }
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
