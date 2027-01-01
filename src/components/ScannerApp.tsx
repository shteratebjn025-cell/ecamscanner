'use client';
import { useRef, useState, useEffect, useCallback } from 'react';
import { Camera, Upload, FileText, X } from 'lucide-react';
import AppShell from '@/components/layout/AppShell';
import DashboardHome from '@/components/dashboard/DashboardHome';
import CameraView from '@/components/scanner/CameraView';
import ManualCameraView from '@/components/scanner/ManualCameraView';
import CropEditor from '@/components/scanner/CropEditor';
import AutoCropOverlay from '@/components/scanner/AutoCropOverlay';
import ImageEditor from '@/components/scanner/ImageEditor';
import PageManager from '@/components/scanner/PageManager';
import ExportModal from '@/components/scanner/ExportModal';
import OcrPanel from '@/components/scanner/OcrPanel';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import { useScanner } from '@/hooks/useScanner';
import { SCAN_EVENT } from '@/components/layout/useScanAction';
import { pdfFileToImageFiles } from '@/lib/pdf/pdf-to-files';
import { MAX_FILE_SIZE_BYTES, MAX_FILE_SIZE_MB, MAX_PAGES } from '@/constants';
import type { DocumentRecord, OcrLayer, OcrStatus } from '@/types';
import {
  getCameraMode,
  setCameraMode,
  shouldSuggestManualMode,
  dismissLowEndBanner,
} from '@/lib/settings/camera-mode';
import type { CameraMode } from '@/lib/settings/camera-mode';

export default function ScannerApp() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const {
    state,
    setStep,
    clearError,
    loadPages,
    handleImageAcquired,
    handleCropConfirmed,
    handlePageSaved,
    handleDeletePage,
    handleDuplicatePage,
    handleReorderPage,
    handleEditPage,
    handleAddPage,
    handleAddPageDirect,
    handleBatchApplyFilter,
    handleSaveDocument,
    handleGalleryFiles,
    reset,
    updateDocumentName,
    handleOcrResult,
  } = useScanner();

  const [showExport,    setShowExport]    = useState(false);
  const [showOcr,       setShowOcr]       = useState(false);
  const [reopenDoc,     setReopenDoc]     = useState<DocumentRecord | null>(null);
  const [pdfBusy,       setPdfBusy]       = useState<string | null>(null);
  const [localError,    setLocalError]    = useState<string | null>(null);
  const [cameraMode,    setCameraModeState] = useState<CameraMode>('auto');
  const [showLowEndBanner, setShowLowEndBanner] = useState(false);

  // Inisialisasi mode kamera dari storage (client-side only)
  useEffect(() => {
    setCameraModeState(getCameraMode());
    // Cek apakah perlu tampilkan saran mode manual
    if (shouldSuggestManualMode()) {
      setShowLowEndBanner(true);
    }
  }, []);

  // Auto-dismiss errors after 4 s
  useEffect(() => {
    if (!state.error) return;
    const t = setTimeout(clearError, 4000);
    return () => clearTimeout(t);
  }, [state.error, clearError]);

  useEffect(() => {
    if (!localError) return;
    const t = setTimeout(() => setLocalError(null), 4000);
    return () => clearTimeout(t);
  }, [localError]);

  // Aksi cepat "Scan" dari navigasi: event (sudah di /app) atau ?aksi=kamera (dari halaman lain).
  useEffect(() => {
    const open = () => setStep('camera');
    const params = new URLSearchParams(window.location.search);
    if (params.get('aksi') === 'kamera') {
      window.history.replaceState(null, '', '/app');
      open();
    }
    window.addEventListener(SCAN_EVENT, open);
    return () => window.removeEventListener(SCAN_EVENT, open);
  }, [setStep]);

  function handleSelectGallery() { fileInputRef.current?.click(); }

  /** Gambar langsung masuk alur scan; PDF dirender per halaman menjadi gambar dulu. */
  const handleIncomingFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
    const images = files.filter((f) => !isPdf(f));
    const pdfs = files.filter(isPdf);
    const fromPdf: File[] = [];
    if (pdfs.length > 0) {
      setPdfBusy('Mengubah PDF menjadi gambar…');
      try {
        for (const pdf of pdfs) {
          if (pdf.size > MAX_FILE_SIZE_BYTES) {
            setLocalError(`Ukuran PDF melebihi ${MAX_FILE_SIZE_MB}MB.`);
            continue;
          }
          fromPdf.push(...(await pdfFileToImageFiles(pdf, MAX_PAGES)));
        }
      } catch {
        setLocalError('PDF tidak bisa dibaca. Pastikan file tidak rusak atau dikunci kata sandi.');
      } finally {
        setPdfBusy(null);
      }
    }
    const all = [...images, ...fromPdf];
    if (all.length > 0) await handleGalleryFiles(all);
  }, [handleGalleryFiles]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (files && files.length > 0) void handleIncomingFiles(Array.from(files));
    e.target.value = '';
  }

  function handleOpenDoc(doc: DocumentRecord) {
    loadPages(doc.pages, doc.name, doc.id, doc.createdAt);
    setReopenDoc(null);
    setShowExport(true);
  }

  // OCR results go into scanner state; the hook's persistence effect then saves them with the document.
  // "processing" is only a transient label inside the OCR panel and is not stored.
  const handleOcrUpdate = useCallback((pageId: string, status: OcrStatus, text: string, layer?: OcrLayer) => {
    if (status === 'processing') return;
    handleOcrResult(pageId, status, text, layer);
  }, [handleOcrResult]);

  // ─── Hidden file input ───────────────────────────────────────────────────
  const fileInputEl = (
    <input
      ref={fileInputRef}
      type="file"
      accept="image/jpeg,image/jpg,image/png,image/webp,application/pdf"
      multiple
      className="hidden"
      onChange={handleFileChange}
    />
  );

  // ─── Global overlays ─────────────────────────────────────────────────────
  const globalOverlays = (
    <>
      {(state.processing || pdfBusy) && (
        <div className="fixed inset-0 bg-black/50 z-[60] flex items-center justify-center">
          <div className="bg-white rounded-2xl p-6 flex flex-col items-center gap-3 shadow-xl mx-6">
            <LoadingSpinner size="lg" />
            <p className="text-gray-700 font-medium text-sm">{pdfBusy ?? state.processingLabel}</p>
          </div>
        </div>
      )}
      {(state.error || localError) && (
        <div className="fixed top-4 left-4 right-4 z-[70] max-w-md mx-auto">
          <div className="bg-red-50 border border-red-200 rounded-xl p-3 shadow-lg flex items-start gap-2">
            <p className="text-red-700 text-sm flex-1">{state.error ?? localError}</p>
            <button onClick={() => { clearError(); setLocalError(null); }} className="text-red-400 hover:text-red-600 mt-0.5 flex-shrink-0">
              <X size={16} />
            </button>
          </div>
        </div>
      )}
      {/* Banner saran mode manual untuk device low-end */}
      {showLowEndBanner && state.step === 'dashboard' && (
        <div className="fixed bottom-24 left-4 right-4 z-[50] max-w-md mx-auto">
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 shadow-lg">
            <div className="flex items-start gap-3">
              <div className="flex-shrink-0 text-amber-500 mt-0.5">
                <Camera size={20} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-amber-900 font-semibold text-sm">Mode Manual tersedia</p>
                <p className="text-amber-700 text-xs mt-0.5 leading-relaxed">
                  Device ini mungkin lebih responsif dengan Mode Manual — tap tombol foto,
                  lalu sesuaikan sudut dokumen secara manual.
                </p>
                <div className="flex gap-2 mt-3">
                  <button
                    onClick={() => {
                      setCameraMode('manual');
                      setCameraModeState('manual');
                      dismissLowEndBanner();
                      setShowLowEndBanner(false);
                    }}
                    className="flex-1 bg-amber-600 text-white text-xs font-semibold py-2 px-3 rounded-xl active:bg-amber-700"
                  >
                    Aktifkan Mode Manual
                  </button>
                  <button
                    onClick={() => {
                      dismissLowEndBanner();
                      setShowLowEndBanner(false);
                    }}
                    className="text-amber-600 text-xs font-medium py-2 px-3"
                  >
                    Tetap Auto
                  </button>
                </div>
              </div>
              <button
                onClick={() => {
                  dismissLowEndBanner();
                  setShowLowEndBanner(false);
                }}
                className="flex-shrink-0 text-amber-400 hover:text-amber-600"
                aria-label="Tutup"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  // Langkah scan (kamera, crop, edit, halaman) tetap selebar ponsel, bukan layout dashboard.
  const narrow = (node: React.ReactNode) => <div className="mx-auto max-w-md">{node}</div>;

  // ─── Step branches ────────────────────────────────────────────────────────

  if (state.step === 'camera') {
    return narrow(
      <>
        {fileInputEl}
        {globalOverlays}
        {cameraMode === 'manual' ? (
          <ManualCameraView
            onCapture={(dataUrl, detectedCrop) =>
              handleImageAcquired(dataUrl, detectedCrop, undefined, true)}
            onClose={() => setStep(state.pages.length > 0 ? 'pages' : 'dashboard')}
            onGalleryFallback={() => {
              setStep('dashboard');
              setTimeout(() => fileInputRef.current?.click(), 100);
            }}
            onSwitchToAuto={() => {
              setCameraMode('auto');
              setCameraModeState('auto');
            }}
            pageCount={state.pages.length}
            onFinish={state.pages.length > 0 ? () => setStep('pages') : undefined}
          />
        ) : (
          <CameraView
            onCapture={(dataUrl, detectedCrop, detectedConfidence) =>
              handleImageAcquired(dataUrl, detectedCrop, detectedConfidence)}
            onClose={() => setStep(state.pages.length > 0 ? 'pages' : 'dashboard')}
            onGalleryFallback={() => {
              setStep('dashboard');
              setTimeout(() => fileInputRef.current?.click(), 100);
            }}
            onSwitchToManual={() => {
              setCameraMode('manual');
              setCameraModeState('manual');
            }}
            pageCount={state.pages.length}
            onFinish={state.pages.length > 0 ? () => setStep('pages') : undefined}
          />
        )}
      </>
    );
  }

  if (state.step === 'scan-source') {
    return narrow(
      <>
        {fileInputEl}
        {globalOverlays}
        <div className="fixed inset-0 bg-gray-900/80 z-50 flex flex-col items-center justify-center gap-4 p-6">
          <h2 className="text-white font-semibold text-lg">Tambah Halaman</h2>
          <button
            onClick={() => setStep('camera')}
            className="w-full max-w-xs flex items-center gap-4 p-4 bg-white rounded-2xl active:bg-gray-50"
          >
            <div className="bg-blue-600 p-3 rounded-xl">
              <Camera size={22} className="text-white" />
            </div>
            <div className="text-left">
              <p className="font-semibold text-gray-900">Kamera</p>
              <p className="text-sm text-gray-500">Ambil foto langsung</p>
            </div>
          </button>
          <button
            onClick={() => { setStep('dashboard'); setTimeout(() => fileInputRef.current?.click(), 100); }}
            className="w-full max-w-xs flex items-center gap-4 p-4 bg-white rounded-2xl active:bg-gray-50"
          >
            <div className="bg-green-600 p-3 rounded-xl">
              <Upload size={22} className="text-white" />
            </div>
            <div className="text-left">
              <p className="font-semibold text-gray-900">Galeri / Upload</p>
              <p className="text-sm text-gray-500">JPG, PNG, WEBP</p>
            </div>
          </button>
          <button onClick={() => setStep('pages')} className="text-white/70 text-sm mt-2">Batal</button>
        </div>
      </>
    );
  }

  if (state.step === 'auto-crop' && state.currentImage && state.currentCrop) {
    return narrow(
      <>
        {fileInputEl}
        {globalOverlays}
        <div className="step-enter-fade">
          <AutoCropOverlay
            imageDataUrl={state.currentImage}
            crop={state.currentCrop}
            confidence={state.currentCropConfidence}
            onAutoConfirm={handleCropConfirmed}
            onManualAdjust={() => setStep('crop')}
          />
        </div>
      </>
    );
  }

  if (state.step === 'crop' && state.currentImage) {
    return narrow(
      <>
        {fileInputEl}
        {globalOverlays}
        <div className="step-enter">
          <CropEditor
            imageDataUrl={state.currentImage}
            initialCrop={state.currentCrop}
            onConfirm={handleCropConfirmed}
            onBack={() => setStep(state.pages.length > 0 ? 'pages' : 'dashboard')}
          />
        </div>
      </>
    );
  }

  if (state.step === 'enhance' && state.pendingPage) {
    const isEditing = state.editingIndex !== null;
    return narrow(
      <>
        {fileInputEl}
        {globalOverlays}
        <div className="step-enter">
          <ImageEditor
            page={state.pendingPage}
            pageIndex={isEditing ? state.editingIndex! : state.pages.length}
            totalPages={isEditing ? state.pages.length : state.pages.length + 1}
            onSave={handlePageSaved}
            onBack={() => setStep(state.pages.length > 0 ? 'pages' : 'dashboard')}
          />
        </div>
      </>
    );
  }

  if (state.step === 'pages') {
    return narrow(
      <>
        {fileInputEl}
        {globalOverlays}
        <PageManager
          pages={state.pages}
          onAddPage={handleAddPage}
          onAddPageDirect={handleAddPageDirect}
          onDeletePage={handleDeletePage}
          onDuplicatePage={handleDuplicatePage}
          onEditPage={handleEditPage}
          onReorderPage={handleReorderPage}
          onBatchApplyFilter={handleBatchApplyFilter}
          onFinish={() => setShowExport(true)}
          onBack={reset}
        />

        {/* Export modal */}
        <ExportModal
          open={showExport}
          pages={state.pages}
          documentName={state.documentName}
          onNameChange={updateDocumentName}
          onSave={handleSaveDocument}
          onClose={() => setShowExport(false)}
          onDone={() => { setShowExport(false); reset(); }}
        />

        {/* OCR modal */}
        <Modal
          open={showOcr}
          onClose={() => setShowOcr(false)}
          title="OCR — Ekstrak Teks"
        >
          <OcrPanel
            pages={state.pages}
            onUpdatePage={handleOcrUpdate}
          />
        </Modal>

        {/* Floating OCR + Export buttons when export closed */}
        {!showExport && !showOcr && (
          <div className="fixed bottom-20 right-4 z-40 flex flex-col gap-2">
            <button
              onClick={() => setShowOcr(true)}
              className="flex items-center gap-2 bg-indigo-600 text-white px-4 py-2.5 rounded-full shadow-lg shadow-indigo-200 text-sm font-medium active:scale-95 transition-transform"
            >
              <FileText size={16} />
              OCR
            </button>
          </div>
        )}
      </>
    );
  }

  // ─── Dashboard ────────────────────────────────────────────────────────────
  return (
    <AppShell mobileHeader wide>
      {fileInputEl}
      {globalOverlays}

      <DashboardHome
        pagesCount={state.pages.length}
        onCamera={() => setStep('camera')}
        onUpload={handleSelectGallery}
        onFiles={(files) => void handleIncomingFiles(files)}
        onResume={() => setStep('pages')}
        onReopen={(doc) => setReopenDoc(doc)}
      />

      {/* Reopen document modal */}
      <Modal open={!!reopenDoc} onClose={() => setReopenDoc(null)} title={reopenDoc?.name ?? ''}>
        {reopenDoc && (
          <div className="space-y-4">
            {reopenDoc.thumbnail && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={reopenDoc.thumbnail}
                alt={reopenDoc.name}
                className="w-full max-h-48 object-contain rounded-xl bg-gray-100"
              />
            )}
            <p className="text-sm text-gray-600">
              {reopenDoc.pageCount} halaman · Dibuat{' '}
              {new Date(reopenDoc.createdAt).toLocaleDateString('id-ID', { dateStyle: 'long' })}
            </p>
            <Button
              variant="primary" size="lg" className="w-full"
              onClick={() => handleOpenDoc(reopenDoc)}
            >
              <FileText size={18} />
              Buka &amp; Ekspor
            </Button>
            <Button
              variant="ghost" size="md" className="w-full text-gray-500"
              onClick={() => setReopenDoc(null)}
            >
              Tutup
            </Button>
          </div>
        )}
      </Modal>

    </AppShell>
  );
}
