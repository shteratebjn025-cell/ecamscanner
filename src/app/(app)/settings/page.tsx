'use client';
import { useEffect, useState, useCallback } from 'react';
import {
  ChevronLeft,
  Database,
  Info,
  Trash2,
  ChevronRight,
  Cloud,
  CloudOff,
  Cpu,
  Crop,
  Sparkles,
  RefreshCw,
  CheckCircle2,
  Camera,
  ScanLine,
} from 'lucide-react';
import Link from 'next/link';
import AppShell from '@/components/layout/AppShell';
import AccountSection from '@/components/auth/AccountSection';
import Button from '@/components/ui/Button';
import ConfirmModal from '@/components/ui/ConfirmModal';
import {
  getAllDocumentsEverywhere,
  deleteDocument,
  getStorageEstimate,
  isSupabaseConfigured,
} from '@/lib/storage/documents';
import {
  getDetectionMode,
  setDetectionMode,
  inspectHybridCapabilities,
  DETECTION_SETTINGS_EVENT,
  type DetectionMode,
  type HybridDetectorStatus,
} from '@/lib/realtime-scanner/detection-settings';
import {
  isAutoCropEnabled,
  setAutoCropEnabled,
  AUTO_CROP_SETTINGS_EVENT,
} from '@/lib/settings/auto-crop';
import {
  getCameraMode,
  setCameraMode,
  isLikelyLowEndDevice,
  CAMERA_MODE_EVENT,
  type CameraMode,
} from '@/lib/settings/camera-mode';
import { APP_NAME, APP_VERSION } from '@/constants';

export default function SettingsPage() {
  const [docCount, setDocCount]   = useState(0);
  const [storage, setStorage]     = useState<{ used: number; quota: number } | null>(null);
  const [clearing, setClearing]   = useState(false);
  const [cleared, setCleared]     = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  // Hybrid Document Detection state
  const [detectionMode, setModeState]       = useState<DetectionMode>('hybrid');
  const [detectorStatus, setDetectorStatus] = useState<HybridDetectorStatus | null>(null);
  const [checkingEngine, setCheckingEngine] = useState(true);

  // Auto-crop flow state ("Potong Otomatis")
  const [autoCropOn, setAutoCropOn] = useState(true);

  // Camera mode (auto / manual)
  const [cameraModeState, setCameraModeState] = useState<CameraMode>('auto');
  const [isLowEnd, setIsLowEnd] = useState(false);

  const supabaseOn = isSupabaseConfigured();

  const refreshEngineStatus = useCallback(async () => {
    setCheckingEngine(true);
    try {
      setModeState(getDetectionMode());
      const status = await inspectHybridCapabilities();
      setDetectorStatus(status);
    } finally {
      setCheckingEngine(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function load() {
      const [docs, est, status] = await Promise.all([
        getAllDocumentsEverywhere(),
        getStorageEstimate(),
        inspectHybridCapabilities(),
      ]);
      if (!active) return;
      setDocCount(docs.length);
      setStorage(est);
      setModeState(getDetectionMode());
      setDetectorStatus(status);
      setAutoCropOn(isAutoCropEnabled());
      setCameraModeState(getCameraMode());
      setIsLowEnd(isLikelyLowEndDevice());
      setCheckingEngine(false);
    }
    load();

    const onSettingsSync = (e: Event) => {
      const detail = (e as CustomEvent<{ mode?: DetectionMode; status?: HybridDetectorStatus }>).detail;
      if (detail?.mode) setModeState(detail.mode);
      if (detail?.status) setDetectorStatus(detail.status);
    };
    window.addEventListener(DETECTION_SETTINGS_EVENT, onSettingsSync);
    const onAutoCropSync = (e: Event) => {
      const detail = (e as CustomEvent<{ enabled?: boolean }>).detail;
      if (typeof detail?.enabled === 'boolean') setAutoCropOn(detail.enabled);
    };
    window.addEventListener(AUTO_CROP_SETTINGS_EVENT, onAutoCropSync);
    const onCameraModeSync = (e: Event) => {
      const detail = (e as CustomEvent<{ mode?: CameraMode }>).detail;
      if (detail?.mode) setCameraModeState(detail.mode);
    };
    window.addEventListener(CAMERA_MODE_EVENT, onCameraModeSync);
    return () => {
      active = false;
      window.removeEventListener(DETECTION_SETTINGS_EVENT, onSettingsSync);
      window.removeEventListener(AUTO_CROP_SETTINGS_EVENT, onAutoCropSync);
      window.removeEventListener(CAMERA_MODE_EVENT, onCameraModeSync);
    };
  }, []);

  async function handleSelectMode(nextMode: DetectionMode) {
    if (nextMode === detectionMode) return;
    setModeState(nextMode);
    setDetectionMode(nextMode);
    setCheckingEngine(true);
    try {
      const status = await inspectHybridCapabilities();
      setDetectorStatus(status);
    } finally {
      setCheckingEngine(false);
    }
  }

  async function handleClearAll() {
    setClearing(true);
    try {
      const docs = await getAllDocumentsEverywhere();
      for (const d of docs) await deleteDocument(d.id);
      setDocCount(0);
      setCleared(true);
    } finally {
      setClearing(false);
    }
  }

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  const isAiActive =
    detectorStatus?.modelState === 'active' &&
    (detectorStatus.activeBackend === 'onnx-webgpu' || detectorStatus.activeBackend === 'onnx-wasm');

  const activeBackendLabel = (() => {
    if (!detectorStatus) return 'Memeriksa…';
    switch (detectorStatus.activeBackend) {
      case 'onnx-webgpu': return 'ONNX Runtime (WebGPU)';
      case 'onnx-wasm':   return 'ONNX Runtime (WASM)';
      case 'opencv':      return 'OpenCV.js Adaptive';
      default:            return 'OpenCV.js / JS Fallback';
    }
  })();

  const modelBadge = (() => {
    if (checkingEngine && !detectorStatus) {
      return { text: 'Memeriksa…', dot: 'bg-gray-400', pill: 'bg-gray-100 text-gray-600' };
    }
    if (!detectorStatus) {
      return { text: 'Fallback OpenCV', dot: 'bg-blue-500', pill: 'bg-blue-50 text-blue-700' };
    }
    switch (detectorStatus.modelState) {
      case 'active':
        return {
          text: detectorStatus.executionProvider === 'webgpu' ? 'Aktif (WebGPU)' : 'Aktif (WASM)',
          dot:  'bg-emerald-500',
          pill: 'bg-emerald-50 text-emerald-700',
        };
      case 'disabled':
        return {
          text: 'Nonaktif (Mode Klasik)',
          dot:  'bg-gray-400',
          pill: 'bg-gray-100 text-gray-600',
        };
      case 'fallback-slow':
        return {
          text: 'Fallback OpenCV (Perangkat Lambat)',
          dot:  'bg-amber-500',
          pill: 'bg-amber-50 text-amber-700',
        };
      case 'fallback-error':
        return {
          text: 'Fallback OpenCV',
          dot:  'bg-amber-500',
          pill: 'bg-amber-50 text-amber-700',
        };
      case 'not-installed':
      default:
        return {
          text: 'Belum Dipasang · Fallback OpenCV',
          dot:  'bg-blue-500',
          pill: 'bg-blue-50 text-blue-700',
        };
    }
  })();

  return (
    <AppShell>
      <header className="bg-white border-b border-gray-100 px-4 py-4 safe-area-pt sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <Link href="/app" className="text-gray-500 hover:text-gray-700">
            <ChevronLeft size={22} />
          </Link>
          <h1 className="font-bold text-gray-900 text-lg">Pengaturan</h1>
        </div>
      </header>

      <div className="p-4 space-y-4">
        <AccountSection />

        {/* Hybrid Document Detection section */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu size={16} className="text-blue-600" />
              <h2 className="font-semibold text-gray-900 text-sm">Mesin Deteksi Dokumen</h2>
            </div>
            <button
              type="button"
              onClick={refreshEngineStatus}
              disabled={checkingEngine}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
              aria-label="Periksa ulang status WebGPU dan model AI"
            >
              <RefreshCw size={13} className={checkingEngine ? 'animate-spin' : ''} />
              Cek Status
            </button>
          </div>

          <div className="p-4 space-y-3">
            {/* Mode selector cards */}
            <div className="space-y-2" role="radiogroup" aria-label="Pilih mode deteksi dokumen">
              <button
                type="button"
                role="radio"
                aria-checked={detectionMode === 'hybrid'}
                onClick={() => handleSelectMode('hybrid')}
                className={`w-full text-left rounded-xl p-3.5 border transition-all flex items-start gap-3 ${
                  detectionMode === 'hybrid'
                    ? 'border-blue-500 bg-blue-50/60 ring-1 ring-blue-500/30'
                    : 'border-gray-200 hover:border-gray-300 bg-white'
                }`}
              >
                <div className={`mt-0.5 p-2 rounded-lg ${
                  detectionMode === 'hybrid' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-500'
                }`}>
                  <Sparkles size={16} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-gray-900">
                      Otomatis (Hybrid AI)
                    </span>
                    {detectionMode === 'hybrid' && (
                      <CheckCircle2 size={16} className="text-blue-600 flex-shrink-0" />
                    )}
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
                    Gunakan model AI ringan (<code className="text-[11px] bg-black/5 px-1 rounded">onnxruntime-web</code> WebGPU / WASM) bila tersedia di lokal, dan otomatis fallback ke OpenCV.js.
                  </p>
                </div>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={detectionMode === 'opencv'}
                onClick={() => handleSelectMode('opencv')}
                className={`w-full text-left rounded-xl p-3.5 border transition-all flex items-start gap-3 ${
                  detectionMode === 'opencv'
                    ? 'border-blue-500 bg-blue-50/60 ring-1 ring-blue-500/30'
                    : 'border-gray-200 hover:border-gray-300 bg-white'
                }`}
              >
                <div className={`mt-0.5 p-2 rounded-lg ${
                  detectionMode === 'opencv' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-500'
                }`}>
                  <Cpu size={16} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-gray-900">
                      Klasik (OpenCV)
                    </span>
                    {detectionMode === 'opencv' && (
                      <CheckCircle2 size={16} className="text-blue-600 flex-shrink-0" />
                    )}
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
                    Gunakan pipeline Adaptive Canny + CIELAB/HSV OpenCV.js secara langsung tanpa memuat model AI.
                  </p>
                </div>
              </button>
            </div>

            {/* Hardware & Model runtime status indicators */}
            <div className="rounded-xl bg-gray-50 border border-gray-100 divide-y divide-gray-100 text-xs">
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-gray-600">Akselerasi WebGPU</span>
                {detectorStatus?.webgpuSupported ? (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    Didukung
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-medium text-gray-600 bg-gray-200/70 px-2 py-0.5 rounded-full">
                    <span className="w-1.5 h-1.5 rounded-full bg-gray-400" />
                    Tidak Tersedia (WASM)
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between px-3 py-2.5 gap-2">
                <span className="text-gray-600">Status Model AI</span>
                <span className={`inline-flex items-center gap-1.5 font-semibold px-2 py-0.5 rounded-full ${modelBadge.pill}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${modelBadge.dot}`} />
                  {modelBadge.text}
                </span>
              </div>

              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-gray-600">Backend Aktif</span>
                <span className="font-semibold text-gray-900">
                  {activeBackendLabel}
                  {isAiActive && detectorStatus?.avgInferenceMs !== null && (
                    <span className="text-gray-500 font-normal ml-1">
                      ({detectorStatus.avgInferenceMs} ms)
                    </span>
                  )}
                </span>
              </div>

              <div className="px-3 py-2.5 text-gray-500 leading-relaxed">
                <p>{detectorStatus?.reason ?? 'Memeriksa konfigurasi detektor…'}</p>
                {detectorStatus?.modelState === 'not-installed' && detectionMode === 'hybrid' && (
                  <p className="text-[11px] text-gray-400 mt-1">
                    Aplikasi tidak mengunduh model secara otomatis. Untuk mengaktifkan AI lokal, taruh model ONNX di{' '}
                    <code className="bg-gray-200/70 text-gray-600 px-1 rounded">/public/models/</code>{' '}
                    dan set <code className="bg-gray-200/70 text-gray-600 px-1 rounded">&quot;enabled&quot;: true</code> pada{' '}
                    <code className="bg-gray-200/70 text-gray-600 px-1 rounded">manifest.json</code>.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Auto-crop flow section */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100">
            <div className="flex items-center gap-2">
              <Crop size={16} className="text-teal-600" />
              <h2 className="font-semibold text-gray-900 text-sm">Alur Scan</h2>
            </div>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-gray-900">Potong Otomatis</p>
              <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
                Saat tepi dokumen terdeteksi dengan yakin, scan langsung dipotong dan diproses
                otomatis (dengan animasi singkat). Jika nonaktif atau deteksi tidak yakin, Anda
                akan menyesuaikan sudut secara manual sebelum diproses.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoCropOn}
              aria-label="Potong Otomatis"
              onClick={() => {
                const next = !autoCropOn;
                setAutoCropOn(next);
                setAutoCropEnabled(next);
              }}
              className={`w-11 h-6 rounded-full transition-colors relative flex-shrink-0 ${autoCropOn ? 'bg-teal-500' : 'bg-gray-300'}`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${autoCropOn ? 'translate-x-5' : 'translate-x-0'}`}
              />
            </button>
          </div>
        </div>

        {/* Camera mode section */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100">
            <div className="flex items-center gap-2">
              <Camera size={16} className="text-gray-600" />
              <h2 className="font-semibold text-gray-900 text-sm">Mode Kamera</h2>
              {isLowEnd && (
                <span className="ml-auto text-[10px] font-semibold bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">
                  Device Low-end Terdeteksi
                </span>
              )}
            </div>
          </div>
          <div className="px-4 py-3 space-y-3">
            <div className="space-y-2" role="radiogroup" aria-label="Pilih mode kamera">
              {/* Mode Auto */}
              <button
                type="button"
                role="radio"
                aria-checked={cameraModeState === 'auto'}
                onClick={() => {
                  setCameraModeState('auto');
                  setCameraMode('auto');
                }}
                className={`w-full text-left rounded-xl p-3.5 border transition-all flex items-start gap-3 ${
                  cameraModeState === 'auto'
                    ? 'border-teal-500 bg-teal-50/60 ring-1 ring-teal-500/30'
                    : 'border-gray-200 hover:border-gray-300 bg-white'
                }`}
              >
                <div className={`mt-0.5 p-2 rounded-lg ${
                  cameraModeState === 'auto' ? 'bg-teal-600 text-white' : 'bg-gray-100 text-gray-500'
                }`}>
                  <ScanLine size={16} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-gray-900">Auto (Realtime)</span>
                    {cameraModeState === 'auto' && (
                      <CheckCircle2 size={16} className="text-teal-600 flex-shrink-0" />
                    )}
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
                    Deteksi dokumen berjalan terus saat kamera aktif. Saat sudut terkunci, foto diambil dan dipotong otomatis. Membutuhkan CPU lebih tinggi.
                  </p>
                </div>
              </button>

              {/* Mode Manual */}
              <button
                type="button"
                role="radio"
                aria-checked={cameraModeState === 'manual'}
                onClick={() => {
                  setCameraModeState('manual');
                  setCameraMode('manual');
                }}
                className={`w-full text-left rounded-xl p-3.5 border transition-all flex items-start gap-3 ${
                  cameraModeState === 'manual'
                    ? 'border-teal-500 bg-teal-50/60 ring-1 ring-teal-500/30'
                    : 'border-gray-200 hover:border-gray-300 bg-white'
                }`}
              >
                <div className={`mt-0.5 p-2 rounded-lg ${
                  cameraModeState === 'manual' ? 'bg-teal-600 text-white' : 'bg-gray-100 text-gray-500'
                }`}>
                  <Camera size={16} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-gray-900">Manual (Hemat Daya)</span>
                    {cameraModeState === 'manual' && (
                      <CheckCircle2 size={16} className="text-teal-600 flex-shrink-0" />
                    )}
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
                    Tanpa detection loop — hanya video preview. Tap tombol untuk foto, lalu sesuaikan sudut dokumen secara manual sebelum diproses. Cocok untuk device dengan spesifikasi rendah.
                  </p>
                </div>
              </button>
            </div>
            {isLowEnd && cameraModeState === 'auto' && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-xl px-3 py-2 leading-relaxed">
                ⚡ Device ini terdeteksi memiliki spesifikasi rendah. Mode Manual mungkin memberikan pengalaman yang lebih lancar.
              </p>
            )}
          </div>
        </div>

        {/* Storage section */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100">
            <div className="flex items-center gap-2">
              <Database size={16} className="text-gray-500" />
              <h2 className="font-semibold text-gray-900 text-sm">Penyimpanan Lokal</h2>
            </div>
          </div>
          <div className="divide-y divide-gray-100">
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-sm text-gray-700">Dokumen tersimpan</span>
              <span className="text-sm font-semibold text-gray-900">{docCount} file</span>
            </div>
            {storage && (
              <>
                <div className="flex items-center justify-between px-4 py-3">
                  <span className="text-sm text-gray-700">Penyimpanan digunakan</span>
                  <span className="text-sm font-semibold text-gray-900">{formatBytes(storage.used)}</span>
                </div>
                <div className="flex items-center justify-between px-4 py-3">
                  <span className="text-sm text-gray-700">Total kapasitas</span>
                  <span className="text-sm font-semibold text-gray-900">{formatBytes(storage.quota)}</span>
                </div>
                <div className="px-4 py-3">
                  <div className="flex justify-between text-xs text-gray-500 mb-1">
                    <span>Penggunaan</span>
                    <span>{((storage.used / storage.quota) * 100).toFixed(1)}%</span>
                  </div>
                  <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-500 rounded-full transition-all"
                      style={{ width: `${Math.min(100, (storage.used / storage.quota) * 100)}%` }}
                    />
                  </div>
                  {storage.used / storage.quota > 0.8 && (
                    <p className="text-amber-600 text-xs mt-2">
                      ⚠ Penyimpanan hampir penuh. Hapus dokumen yang tidak diperlukan.
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Cloud status */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100">
            <div className="flex items-center gap-2">
              {supabaseOn ? <Cloud size={16} className="text-blue-500" /> : <CloudOff size={16} className="text-gray-400" />}
              <h2 className="font-semibold text-gray-900 text-sm">Sinkronisasi Cloud</h2>
            </div>
          </div>
          <div className="px-4 py-3">
            {supabaseOn ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 bg-green-400 rounded-full" />
                  <span className="text-sm text-gray-700">Supabase terhubung</span>
                </div>
                <p className="text-xs text-gray-500 leading-relaxed">
                  Upload ke cloud hanya dilakukan saat Anda menekan &quot;Simpan ke Cloud&quot; secara eksplisit. Dokumen tidak dikirim otomatis.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 bg-gray-300 rounded-full" />
                  <span className="text-sm text-gray-500">Belum dikonfigurasi</span>
                </div>
                <p className="text-xs text-gray-400 leading-relaxed">
                  Semua dokumen disimpan lokal di browser. Set NEXT_PUBLIC_SUPABASE_URL untuk mengaktifkan cloud backup, lalu masuk dengan Google agar dokumen tersinkron ke workspace aktif.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Document actions */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100">
            <h2 className="font-semibold text-gray-900 text-sm">Dokumen</h2>
          </div>
          <div className="divide-y divide-gray-100">
            <Link
              href="/documents"
              className="flex items-center justify-between px-4 py-3 hover:bg-gray-50 active:bg-gray-100 transition-colors"
            >
              <span className="text-sm text-gray-700">Kelola semua dokumen</span>
              <ChevronRight size={16} className="text-gray-400" />
            </Link>
            <div className="px-4 py-3">
              {cleared ? (
                <p className="text-sm text-green-600 font-medium">✓ Semua dokumen telah dihapus</p>
              ) : (
                <Button
                  variant="danger" size="sm"
                  onClick={() => setConfirmClear(true)}
                  loading={clearing}
                  disabled={docCount === 0}
                  className="w-full"
                >
                  <Trash2 size={15} />
                  Hapus Semua Dokumen
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* About */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100">
            <div className="flex items-center gap-2">
              <Info size={16} className="text-gray-500" />
              <h2 className="font-semibold text-gray-900 text-sm">Tentang Aplikasi</h2>
            </div>
          </div>
          <div className="divide-y divide-gray-100">
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-sm text-gray-700">Aplikasi</span>
              <span className="text-sm font-semibold text-gray-900">{APP_NAME}</span>
            </div>
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-sm text-gray-700">Versi</span>
              <span className="text-sm font-semibold text-gray-900">{APP_VERSION}</span>
            </div>
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-sm text-gray-700">Platform</span>
              <span className="text-sm font-semibold text-gray-900">Web Browser (PWA)</span>
            </div>
            <div className="px-4 py-3 space-y-2">
              <p className="text-xs text-gray-500 leading-relaxed">
                Semua pemrosesan gambar (deteksi, crop, filter, enhancement, OCR) berjalan di browser. Tidak ada gambar yang dikirim ke server tanpa tindakan eksplisit Anda.
              </p>
              <p className="text-xs text-gray-400 leading-relaxed">
                Menghapus data browser atau IndexedDB akan menghapus semua dokumen lokal. Gunakan cloud backup untuk dokumen penting.
              </p>
            </div>
          </div>
        </div>

        <div className="text-center py-4">
          <p className="text-xs text-gray-400">Free · No Watermark · No Registration Required</p>
        </div>
      </div>

      <ConfirmModal
        open={confirmClear}
        title="Hapus Semua Dokumen"
        message={`Hapus semua ${docCount} dokumen tersimpan secara permanen? Tindakan ini tidak dapat diurungkan.`}
        confirmLabel="Ya, Hapus Semua"
        cancelLabel="Batal"
        variant="danger"
        onConfirm={() => { setConfirmClear(false); void handleClearAll(); }}
        onCancel={() => setConfirmClear(false)}
      />
    </AppShell>
  );
}
