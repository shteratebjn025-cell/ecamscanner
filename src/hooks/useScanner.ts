'use client';
import { useState, useCallback, useEffect, useRef } from 'react';
import { v4 as uuidv4 } from 'uuid';
import type { ScannedPage, CropRegion, FilterId, AppStep, EnhancementSettings, OcrLayer, OcrStatus } from '@/types';
import { defaultEnhancementSettings, normalizeFilterId } from '@/types';
import { detectEdgesFull } from '@/lib/image-processing/edge-detection';
import { autoDetectCropDetailed } from '@/lib/image-processing/auto-crop';
import { detectDocumentOpenCV } from '@/lib/image-processing/opencv-full-detector';
import { renderPageFromOriginal } from '@/lib/image-processing/page-renderer';
import { saveDocumentEverywhere } from '@/lib/storage/documents';
import { generateDocumentName } from '@/lib/utils/date';
import { isAutoCropEnabled } from '@/lib/settings/auto-crop';
import {
  SUPPORTED_IMAGE_TYPES,
  MAX_FILE_SIZE_BYTES,
  MAX_PAGES,
  AUTO_CROP_MIN_CONFIDENCE,
  AUTO_CROP_REVIEW_CONFIDENCE,
} from '@/constants';
import { normalizeOrientation } from '@/lib/image-processing/exif';

export interface ScannerState {
  step: AppStep;
  pages: ScannedPage[];
  currentImage: string | null;
  currentCrop: CropRegion | null;
  /** Confidence (0..1) deteksi yang menghasilkan `currentCrop`. */
  currentCropConfidence: number;
  pendingPage: ScannedPage | null;
  editingIndex: number | null;
  documentName: string;
  /** Stable IndexedDB/Supabase record ID; retained when reopening a document. */
  documentId: string;
  documentCreatedAt: number;
  processing: boolean;
  processingLabel: string;
  error: string | null;
}

function makeInitialState(): ScannerState {
  return {
    step: 'dashboard',
    pages: [],
    currentImage: null,
    currentCrop: null,
    currentCropConfidence: 0,
    pendingPage: null,
    editingIndex: null,
    documentName: 'Scan_Document',
    documentId: uuidv4(),
    documentCreatedAt: Date.now(),
    processing: false,
    processingLabel: 'Memproses gambar...',
    error: null,
  };
}

export function useScanner() {
  const [state, setState] = useState<ScannerState>(() => ({
    ...makeInitialState(),
    documentName: typeof window !== 'undefined' ? generateDocumentName() : 'Scan_Document',
  }));

  // Serialise writes so a slower IndexedDB transaction cannot overwrite a newer edit.
  const persistenceQueueRef = useRef<Promise<void>>(Promise.resolve());
  // Avoid creating an empty record on a fresh scanner, but retain a deliberate
  // “last page deleted” edit for an already persisted document.
  const hasPageHistoryRef = useRef(false);

  // Every page mutation is persisted after React commits it. The raw master and
  // processed derivative are both retained in the page record for re-cropping.
  useEffect(() => {
    if (state.pages.length > 0) hasPageHistoryRef.current = true;
    if (!hasPageHistoryRef.current) return;
    const doc = {
      id:        state.documentId,
      name:      state.documentName,
      createdAt: state.documentCreatedAt,
      updatedAt: Date.now(),
      pageCount: state.pages.length,
      thumbnail: state.pages[0]?.processedDataUrl ?? '',
      pages:     state.pages,
    };
    persistenceQueueRef.current = persistenceQueueRef.current
      .catch(() => undefined)
      .then(() => saveDocumentEverywhere(doc));
    persistenceQueueRef.current.catch(() => {
      setState(prev => ({ ...prev, error: 'Gagal menyimpan perubahan dokumen.' }));
    });
  }, [state.documentCreatedAt, state.documentId, state.documentName, state.pages]);

  const setStep = useCallback((step: AppStep) => {
    setState((s) => ({ ...s, step }));
  }, []);

  const setError = useCallback((error: string | null) => {
    setState((s) => ({ ...s, error, processing: false }));
  }, []);

  const clearError = useCallback(() => {
    setState((s) => ({ ...s, error: null }));
  }, []);

  const loadPages = useCallback((pages: ScannedPage[], name: string, documentId?: string, createdAt?: number) => {
    setState((s) => ({
      ...s,
      pages: pages.map(p => ({ ...p, filter: normalizeFilterId(p.filter) })),
      documentName: name,
      documentId: documentId ?? s.documentId,
      documentCreatedAt: createdAt ?? s.documentCreatedAt,
      step: 'pages',
      pendingPage: null,
      editingIndex: null,
      currentImage: null,
      currentCrop: null,
      currentCropConfidence: 0,
    }));
  }, []);

  const handleImageAcquired = useCallback(async (
    dataUrl: string,
    detectedCrop?: CropRegion | null,
    detectedConfidence?: number,
    skipAutoCrop?: boolean,
  ) => {
    setState((s) => ({ ...s, processing: true, processingLabel: 'Mendeteksi dokumen...', currentImage: null, error: null }));
    try {
      const img = new Image();
      await new Promise<void>((res, rej) => {
        img.onload = () => res();
        img.onerror = () => rej(new Error('Image load failed'));
        img.src = dataUrl;
      });

      let finalCrop: CropRegion;
      let cropConfidence: number;

      if (detectedCrop) {
        // Realtime corners are in video pixel coordinates. The captured JPEG is drawn
        // at video.videoWidth × video.videoHeight (see frame-capture.ts), so coordinates
        // are already in the correct space for the captured image.
        //
        // Run a full-resolution re-detection pass to refine corner accuracy.
        // Priority: OpenCV.js (findContours) > pure-JS (Canny quad search) > realtime corners
        let fullResResult = await detectDocumentOpenCV(dataUrl);

        // If OpenCV not ready yet or failed, fall back to pure-JS
        if (!fullResResult) {
          fullResResult = await detectEdgesFull(dataUrl);
        }

        if (
          fullResResult.status !== 'not-found' &&
          fullResResult.selected &&
          fullResResult.selected.confidence >= 0.40
        ) {
          // Full-res detection succeeded — use these corners (more accurate)
          const [tl, tr, br, bl] = fullResResult.selected.corners;
          finalCrop = { topLeft: tl, topRight: tr, bottomRight: br, bottomLeft: bl };
          cropConfidence = fullResResult.selected.confidence;
        } else {
          // Full-res detection failed or low confidence — use realtime corners as-is,
          // scored with the realtime engine confidence passed by the camera hook.
          finalCrop = detectedCrop;
          cropConfidence = detectedConfidence ?? 0;
        }
      } else {
        // Tanpa crop realtime (upload galeri / snap manual): ONNX -> OpenCV -> tepi JS -> area penuh
        const detailed = await autoDetectCropDetailed(dataUrl);
        finalCrop = detailed.crop;
        cropConfidence = detailed.confidence;
      }

      // Alur Potong Otomatis (CamScanner-style): quad yakin → animasi snap →
      // proses perspektif otomatis. Confidence rendah / toggle OFF / skipAutoCrop → CropEditor manual.
      const autoPath = !skipAutoCrop && isAutoCropEnabled() && cropConfidence >= AUTO_CROP_MIN_CONFIDENCE;
      setState((s) => ({
        ...s,
        currentImage: dataUrl,
        currentCrop: finalCrop,
        currentCropConfidence: cropConfidence,
        processing: false,
        step: autoPath ? 'auto-crop' : 'crop',
      }));
    } catch {
      setState((s) => ({
        ...s,
        currentImage: dataUrl,
        currentCrop: null,
        currentCropConfidence: 0,
        processing: false,
        step: 'crop',
      }));
    }
  }, []);

  const handleCropConfirmed = useCallback(async (crop: CropRegion) => {
    setState((s) => ({ ...s, processing: true, processingLabel: 'Memproses perspektif...', error: null }));

    setState((s) => {
      const img = s.currentImage;
      if (!img) return { ...s, processing: false };

      // Quad yang dipakai (otomatis maupun manual) dicatat agar tombol "Potong"
      // di ImageEditor bisa membuka CropEditor pada posisi sudut terakhir.
      const autoConf = s.step === 'auto-crop' ? s.currentCropConfidence : undefined;
      processCrop(img, crop, {
        autoCropConfidence: autoConf,
        // Auto path hanya tercapai saat confidence >= gate, jadi review tidak perlu.
        needsReview: false,
      }).then((page) => {
        setState((prev) => ({
          ...prev,
          pendingPage: page,
          processing: false,
          step: 'enhance',
        }));
      }).catch(() => {
        setState((prev) => ({
          ...prev,
          processing: false,
          error: 'Gagal memproses gambar. Coba lagi.',
          step: 'crop',
        }));
      });

      return s;
    });
  }, []);

  const handlePageSaved = useCallback((page: ScannedPage) => {
    setState((s) => {
      const editIdx  = s.editingIndex;
      let newPages: ScannedPage[];
      if (editIdx !== null) {
        newPages = s.pages.map((p, i) => (i === editIdx ? page : p));
      } else {
        newPages = [...s.pages, page];
      }
      return {
        ...s,
        pages: newPages,
        pendingPage: null,
        editingIndex: null,
        currentImage: null,
        currentCrop: null,
        currentCropConfidence: 0,
        step: 'pages',
      };
    });
  }, []);

  const handleDeletePage = useCallback((index: number) => {
    setState((s) => ({ ...s, pages: s.pages.filter((_, i) => i !== index) }));
  }, []);

  const handleDuplicatePage = useCallback((index: number) => {
    setState((s) => {
      const page = s.pages[index];
      if (!page) return s;
      const copy: ScannedPage = { ...page, id: uuidv4() };
      const pages = [...s.pages];
      pages.splice(index + 1, 0, copy);
      return { ...s, pages };
    });
  }, []);

  const handleReorderPage = useCallback((from: number, to: number) => {
    setState((s) => {
      const pages = [...s.pages];
      const [item] = pages.splice(from, 1);
      pages.splice(to, 0, item);
      return { ...s, pages };
    });
  }, []);

  const handleEditPage = useCallback((index: number) => {
    setState((s) => ({
      ...s,
      editingIndex: index,
      pendingPage: { ...s.pages[index] },
      step: 'enhance',
    }));
  }, []);

  const handleAddPage = useCallback(() => {
    setState((s) => ({ ...s, step: 'scan-source' }));
  }, []);

  /**
   * Go directly to camera for adding next page (used by PageManager "Scan Lagi" button).
   * Skips the scan-source selector for faster flow like CamScanner.
   */
  const handleAddPageDirect = useCallback(() => {
    setState((s) => ({ ...s, step: 'camera' }));
  }, []);
  /**
   * Batch apply filter + enhancement settings to selected pages.
   */
  const handleBatchApplyFilter = useCallback(async (
    filter: FilterId,
    settings: EnhancementSettings,
    pageIndices: number[],
  ) => {
    setState((s) => ({ ...s, processing: true, processingLabel: 'Menerapkan filter...' }));
    try {
      const snapshot = state.pages;
      const selected = new Set(pageIndices.filter(i => i >= 0 && i < snapshot.length));
      const rendered = await Promise.all(snapshot.map(async (page, idx) => {
        if (!selected.has(idx)) return page;
        const next = { ...page, filter, enhancementSettings: settings };
        return { ...next, ...(await renderPageFromOriginal(next)) };
      }));
      setState(prev => ({ ...prev, pages: rendered, processing: false }));
    } catch {
      setState(prev => ({ ...prev, processing: false, error: 'Batch apply gagal.' }));
    }
  }, [state.pages]);
  const handleSaveDocument = useCallback(async (name: string): Promise<boolean> => {
    return new Promise((resolve) => {
      setState((s) => {
        const pages = s.pages;
        if (pages.length === 0) { resolve(false); return { ...s }; }
        saveDocumentEverywhere({
          id:        s.documentId,
          name,
          createdAt: s.documentCreatedAt,
          updatedAt: Date.now(),
          pageCount: pages.length,
          thumbnail: pages[0].processedDataUrl,
          pages,
        }).then(() => {
          setState((prev) => ({ ...prev, documentName: name, processing: false }));
          resolve(true);
        }).catch(() => {
          setState((prev) => ({ ...prev, processing: false, error: 'Gagal menyimpan dokumen.' }));
          resolve(false);
        });
        return { ...s, processing: true, processingLabel: 'Menyimpan dokumen...' };
      });
    });
  }, []);

  const handleGalleryFiles = useCallback(async (files: FileList | File[]) => {
    // Process all files, not just the first
    const fileArray = Array.from(files);
    if (fileArray.length === 0) return;

    // Filter valid files
    const validFiles = fileArray.filter(f => {
      if (!SUPPORTED_IMAGE_TYPES.includes(f.type)) return false;
      if (f.size > MAX_FILE_SIZE_BYTES) return false;
      return true;
    });

    // Report HEIC/HEIF
    const unsupported = fileArray.filter(f =>
      f.name.match(/\.(heic|heif)$/i) || f.type.includes('heic') || f.type.includes('heif')
    );
    if (unsupported.length > 0) {
      setError('Format HEIC/HEIF tidak didukung browser. Konversi ke JPG/PNG terlebih dahulu.');
      return;
    }

    const invalid = fileArray.filter(f => !SUPPORTED_IMAGE_TYPES.includes(f.type));
    if (invalid.length > 0 && validFiles.length === 0) {
      setError('Format file tidak didukung. Gunakan JPG, PNG, atau WEBP.');
      return;
    }

    if (fileArray.some(f => f.size > MAX_FILE_SIZE_BYTES)) {
      setError(`Ukuran file melebihi ${MAX_FILE_SIZE_BYTES / 1024 / 1024}MB.`);
      return;
    }

    // Handle single file → go to crop flow
    if (validFiles.length === 1) {
      const file = validFiles[0];
      const reader = new FileReader();
      reader.onload = async (e) => {
        const dataUrl = e.target?.result as string;
        if (dataUrl) {
          // Normalize EXIF orientation
          const normalized = await normalizeOrientation(file, dataUrl);
          handleImageAcquired(normalized);
        }
      };
      reader.readAsDataURL(file);
      return;
    }

    // Multiple files → sequential auto-crop (progress shown) and add to pages.
    // CropEditor tidak dibuka satu per satu; halaman dengan confidence rendah
    // ditandai "Cek Potongan" di PageManager agar user tahu mana yang perlu dirapikan.
    const filesToProcess = validFiles.slice(0, MAX_PAGES);
    setState((s) => ({
      ...s,
      processing: true,
      processingLabel: `Memotong otomatis 1/${filesToProcess.length}...`,
      error: null,
    }));

    const processedPages: ScannedPage[] = [];
    for (let i = 0; i < filesToProcess.length; i++) {
      const file = filesToProcess[i];
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const normalized = await normalizeOrientation(file, dataUrl);
        const detailed = await autoDetectCropDetailed(normalized);
        const page = await processCrop(normalized, detailed.crop, {
          autoCropConfidence: detailed.confidence,
          needsReview: detailed.confidence < AUTO_CROP_REVIEW_CONFIDENCE,
        });
        processedPages.push(page);
      } catch {
        // Skip individual failures, continue with others
      }
      setState((s) => ({
        ...s,
        processingLabel: `Memotong otomatis ${Math.min(i + 2, filesToProcess.length)}/${filesToProcess.length}...`,
      }));
    }

    if (processedPages.length === 0) {
      setState((s) => ({ ...s, processing: false, error: 'Gagal memproses semua gambar.' }));
      return;
    }

    setState((s) => ({
      ...s,
      pages: [...s.pages, ...processedPages],
      processing: false,
      step: 'pages',
    }));
  }, [handleImageAcquired, setError]);

  const reset = useCallback(() => {
    hasPageHistoryRef.current = false;
    setState({
      ...makeInitialState(),
      documentName: generateDocumentName(),
    });
  }, []);

  /**
   * Store an OCR result on a page. Going through state (not straight to IndexedDB) means the
   * OCR panel, the export dialog and the persistence effect above all see the same data.
   */
  const handleOcrResult = useCallback((
    pageId: string,
    ocrStatus: OcrStatus,
    ocrText: string,
    ocrLayer?: OcrLayer,
  ) => {
    setState((s) => ({
      ...s,
      pages: s.pages.map((p) => (p.id === pageId ? { ...p, ocrStatus, ocrText, ocrLayer } : p)),
    }));
  }, []);

  const updateDocumentName = useCallback((name: string) => {
    setState((s) => ({ ...s, documentName: name }));
  }, []);

  return {
    state,
    setStep,
    setError,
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
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target?.result as string);
    reader.onerror = () => reject(new Error('FileReader failed'));
    reader.readAsDataURL(file);
  });
}

async function processCrop(
  imageDataUrl: string,
  crop: CropRegion,
  meta?: { autoCropConfidence?: number; needsReview?: boolean },
): Promise<ScannedPage> {
  const img = new Image();
  await new Promise<void>((res, rej) => {
    img.onload = () => res();
    img.onerror = () => rej(new Error('Image load failed'));
    img.src = imageDataUrl;
  });
  const { naturalWidth: imgW, naturalHeight: imgH } = img;
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
  const safeCrop: CropRegion = {
    topLeft:     { x: clamp(crop.topLeft.x, 0, imgW), y: clamp(crop.topLeft.y, 0, imgH) },
    topRight:    { x: clamp(crop.topRight.x, 0, imgW), y: clamp(crop.topRight.y, 0, imgH) },
    bottomRight: { x: clamp(crop.bottomRight.x, 0, imgW), y: clamp(crop.bottomRight.y, 0, imgH) },
    bottomLeft:  { x: clamp(crop.bottomLeft.x, 0, imgW), y: clamp(crop.bottomLeft.y, 0, imgH) },
  };
  const page: ScannedPage = {
    id:                  uuidv4(),
    // Keep the camera/gallery source immutable. safeCrop coordinates refer here.
    originalDataUrl:     imageDataUrl,
    processedDataUrl:    '',
    cropRegion:          safeCrop,
    filter:              'auto',
    enhancementSettings: defaultEnhancementSettings(),
    rotation:            0,
    width:               0,
    height:              0,
    ocrStatus:           'not-started',
    ocrText:             '',
    autoCropConfidence:  meta?.autoCropConfidence,
    needsCropReview:     meta?.needsReview ?? false,
  };
  return { ...page, ...(await renderPageFromOriginal(page)) };
}