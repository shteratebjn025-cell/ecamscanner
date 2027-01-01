'use client';

/**
 * ManualCameraView.tsx — Mode Kamera Manual (Low-end device)
 *
 * Versi ringan dari CameraView tanpa:
 * - Realtime detection loop
 * - OpenCV WASM preload
 * - Web Worker
 * - requestAnimationFrame overlay detection
 *
 * Alur: video preview → user tap shutter → capture → onCapture(dataUrl, null)
 * Detection sudut dilakukan satu kali di useScanner setelah foto diambil.
 *
 * Mirip perilaku CamScanner di device low-end: user tap foto, lalu muncul
 * corner handles untuk adjustment sebelum proses akhir.
 */

import { useEffect, useRef } from 'react';
import { preloadOpenCV } from '@/lib/image-processing/opencv-full-detector';
import {
  X,
  Image as ImageIcon,
  Zap,
  ZapOff,
  AlertCircle,
  RefreshCw,
  FlipHorizontal,
  Check,
} from 'lucide-react';
import Button from '@/components/ui/Button';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { useManualCamera } from '@/hooks/useManualCamera';

// ─── Props ────────────────────────────────────────────────────────────────────

interface ManualCameraViewProps {
  onCapture:         (dataUrl: string, detectedCrop: null) => void;
  onClose:           () => void;
  onGalleryFallback: () => void;
  onFinish?:         () => void;   // called when user taps "Selesai" with ≥1 page
  pageCount?:        number;       // pages already in the document
  /** Callback opsional: user memilih beralih ke mode auto (jika device mampu). */
  onSwitchToAuto?:  () => void;
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function ManualCameraView({
  onCapture,
  onClose,
  onGalleryFallback,
  onFinish,
  pageCount = 0,
  onSwitchToAuto,
}: ManualCameraViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);

  // OpenCV (main thread only, no worker) so corner detection right after the
  // shutter does not wait for the 10 MB download.
  useEffect(() => { preloadOpenCV(); }, []);

  const { state, actions } = useManualCamera({
    videoRef,
    onCapture: (dataUrl, crop) => {
      onCapture(dataUrl, crop);
    },
    onError: (err) => console.warn('[ManualCameraView] error', err),
  });

  const {
    viewState,
    capturing,
    capturedCount,
    flashAvailable,
    flashOn,
    switching,
    hasMultipleCameras,
    cameraError,
  } = state;

  const totalPages = pageCount + capturedCount;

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

      {/* ─── LOADING ─────────────────────────────────────────────────────── */}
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

      {/* ─── ERROR ───────────────────────────────────────────────────────── */}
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
              <Button
                variant="primary"
                size="lg"
                className="w-full"
                onClick={() => actions.openCamera('environment')}
              >
                <RefreshCw size={18} /> Coba Lagi
              </Button>
            )}
            <Button
              variant="outline"
              size="lg"
              className="w-full bg-transparent border-white/30 text-white"
              onClick={onGalleryFallback}
            >
              <ImageIcon size={18} /> Upload dari Galeri
            </Button>
            <Button
              variant="ghost"
              size="md"
              className="w-full text-white/40"
              onClick={onClose}
            >
              Kembali
            </Button>
          </div>
        </div>
      )}

      {/* ─── ACTIVE UI ───────────────────────────────────────────────────── */}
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
              {/* Badge mode manual */}
              <span className="px-2.5 py-1 rounded-full text-[10px] font-semibold tracking-wide bg-black/50 text-white/85 backdrop-blur-sm">
                Mode Foto
              </span>
            </div>

            <div className="flex items-center gap-2 py-3">
              {/* Beralih ke mode auto */}
              {onSwitchToAuto && (
                <button
                  onClick={onSwitchToAuto}
                  className="px-3 py-1.5 rounded-full text-xs font-medium bg-black/50 text-white/70 backdrop-blur-sm"
                  aria-label="Beralih ke mode otomatis"
                >
                  Ke Realtime
                </button>
              )}

              {flashAvailable && (
                <button
                  onClick={actions.toggleFlash}
                  className="p-2.5 rounded-full bg-black/50 text-white backdrop-blur-sm"
                  aria-label={flashOn ? 'Matikan flash' : 'Nyalakan flash'}
                >
                  {flashOn
                    ? <Zap size={20} className="text-yellow-400" />
                    : <ZapOff size={20} />
                  }
                </button>
              )}
            </div>
          </div>

          {/* Hint arahkan kamera */}
          <div className="absolute top-20 left-0 right-0 flex justify-center z-20 pointer-events-none">
            <div className="px-4 py-1.5 rounded-full text-xs font-medium bg-black/50 text-white/70">
              Arahkan ke dokumen lalu tekan tombol — sudut dipotong otomatis
            </div>
          </div>

          {/* Guide frame — bingkai panduan statis */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
            <div
              className="border-2 border-dashed border-white/30 rounded-xl"
              style={{ width: '84%', height: '60%' }}
            >
              {/* Corner accent marks */}
              {[
                'top-0 left-0 border-t-2 border-l-2 rounded-tl-lg',
                'top-0 right-0 border-t-2 border-r-2 rounded-tr-lg',
                'bottom-0 left-0 border-b-2 border-l-2 rounded-bl-lg',
                'bottom-0 right-0 border-b-2 border-r-2 rounded-br-lg',
              ].map((cls, i) => (
                <div
                  key={i}
                  className={`absolute w-5 h-5 border-white/80 ${cls}`}
                  style={{ margin: -1 }}
                />
              ))}
            </div>
          </div>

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
                  disabled={capturing}
                  className="active:scale-95 transition-transform disabled:opacity-60"
                  style={{ width: 80, height: 80 }}
                  aria-label={`Ambil foto${totalPages > 0 ? ` (${totalPages} halaman)` : ''}`}
                >
                  <div className="relative w-full h-full flex items-center justify-center">
                    <div className="absolute inset-0 rounded-full border-4 border-white/80 transition-colors duration-200" />
                    <div className="w-[62px] h-[62px] rounded-full bg-white shadow-lg flex items-center justify-center">
                      {capturing && (
                        <div className="w-6 h-6 rounded-full border-2 border-gray-400 border-t-transparent animate-spin" />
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

              {/* Finish button (visible when ≥1 page) OR switch camera */}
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

          {/* Captured overlay */}
          {capturing && (
            <div className="absolute inset-0 flex items-center justify-center z-30 pointer-events-none">
              <div className="bg-black/80 rounded-2xl p-5 flex flex-col items-center gap-3 backdrop-blur-sm">
                <p className="text-white font-semibold text-sm">Mengambil foto…</p>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
