/**
 * useRealtimeScanner.ts
 *
 * React hook that wires together all Real-time Auto Scan Engine modules:
 *
 *   Camera Manager → Frame Capture → (Worker) Detection →
 *   Quadrilateral Validator → Stability Detector →
 *   Image Quality Analyzer → Auto Capture Controller → Overlay
 *
 * Consumers receive a stable ref interface and callback props, so they never
 * need to import individual engine modules.
 *
 * Designed to run exclusively in a client component ('use client').
 */

'use client';

import {
  useEffect,
  useRef,
  useState,
  useCallback,
  type RefObject,
} from 'react';

import type { CropRegion } from '@/types';
import type { AutoScanState, DetectionStatus, QualityResult, DebugMask } from '@/lib/realtime-scanner/realtime-scanner.types';
import type { ActiveDetectorBackend, HybridDetectorStatus } from '@/lib/realtime-scanner/detection-settings';
import type { AutoCaptureConfig } from '@/lib/realtime-scanner/auto-capture-controller';
import type { StabilityConfig } from '@/lib/realtime-scanner/realtime-scanner.types';

import { openCamera, stopStream, setTorch, enumerateCameras, classifyError } from '@/lib/realtime-scanner/camera-manager';
import type { CameraError, OpenCameraResult } from '@/lib/realtime-scanner/camera-manager';
import { captureProxyFrame } from '@/lib/realtime-scanner/document-detector';
import { validateQuadrilateral } from '@/lib/realtime-scanner/quadrilateral-validator';
import { StabilityDetector } from '@/lib/realtime-scanner/stability-detector';
import { analyzeQuality } from '@/lib/realtime-scanner/image-quality-analyzer';
import { AutoCaptureController } from '@/lib/realtime-scanner/auto-capture-controller';
import { captureFullResolutionFrame } from '@/lib/realtime-scanner/frame-capture';
import { drawOverlay, syncCanvasSize, resetOverlaySmoothing } from '@/lib/realtime-scanner/camera-overlay';
import { ScannerWorkerBridge } from '@/lib/realtime-scanner/scanner-worker-bridge';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface RealtimeScannerOptions {
  videoRef:   RefObject<HTMLVideoElement | null>;
  overlayRef: RefObject<HTMLCanvasElement | null>;
  /** Optional canvas that receives the OpenCV edge-map preview while debug mode is on. */
  debugRef?:  RefObject<HTMLCanvasElement | null>;
  /** Called when a frame is captured (auto or manual). The optional confidence
   *  is the realtime engine's latest score — forwarded for the auto-crop gate,
   *  never used to alter detection itself. */
  onCapture:  (dataUrl: string, crop: CropRegion, confidence?: number) => void;
  /** Called when an error occurs. */
  onError?:   (err: CameraError) => void;
  autoCaptureConfig?: Partial<AutoCaptureConfig>;
  stabilityConfig?:  Partial<StabilityConfig>;
  /** Detection sampling interval in ms. Default 200 (low-end adaptive). */
  detectionIntervalMs?: number;
  /**
   * Continuous scan mode (CamScanner-style):
   * After each capture completes, the scanner automatically resets and
   * continues searching for the next document without closing the camera.
   * Default: true.
   */
  continuousMode?: boolean;
}

export interface RealtimeScannerState {
  viewState:       'loading' | 'active' | 'error';
  scanState:       AutoScanState;
  detectionStatus: DetectionStatus;
  corners:         CropRegion | null;
  confidence:      number;
  quality:         QualityResult | null;
  stableFrames:    number;
  stableDurationMs:number;
  hint:            string;
  flashAvailable:  boolean;
  flashOn:         boolean;
  switching:       boolean;
  hasMultipleCameras: boolean;
  cameraError:     CameraError | null;
  autoCaptureEnabled: boolean;
  activeBackend:   ActiveDetectorBackend;
  detectorStatus:  HybridDetectorStatus | null;
  debugEnabled:    boolean;
  /** Number of pages captured so far in this session (continuous mode badge). */
  capturedCount:   number;
}

export interface RealtimeScannerActions {
  openCamera:         (facing?: 'environment' | 'user') => Promise<void>;
  closeCamera:        () => void;
  triggerCapture:     () => void;
  switchCamera:       () => Promise<void>;
  toggleFlash:        () => Promise<void>;
  toggleAutoCapture:  (enabled: boolean) => void;
  resetAutoCapture:   () => void;
  toggleDebug:        () => void;
  /** Reset the captured page count (e.g. when starting a new document). */
  resetCapturedCount: () => void;
}

// ─── Debug preview ────────────────────────────────────────────────────────────

/** Draw the detector's edge map onto `canvas`, or clear it when `mask` is missing. */
function paintDebugMask(canvas: HTMLCanvasElement | null, mask: DebugMask | undefined): void {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (!mask) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  if (canvas.width !== mask.width || canvas.height !== mask.height) {
    canvas.width  = mask.width;
    canvas.height = mask.height;
  }
  ctx.putImageData(new ImageData(new Uint8ClampedArray(mask.data), mask.width, mask.height), 0, 0);
}

// ─── Interval scheduling ──────────────────────────────────────────────────────

/** Returns true if at least `intervalMs` have passed since `last`. */
function shouldDetect(now: number, last: number, intervalMs: number): boolean {
  return now - last >= intervalMs;
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useRealtimeScanner(options: RealtimeScannerOptions): {
  state:   RealtimeScannerState;
  actions: RealtimeScannerActions;
} {
  const {
    videoRef,
    overlayRef,
    debugRef,
    onCapture,
    onError,
    autoCaptureConfig,
    stabilityConfig,
    detectionIntervalMs = 200,
    continuousMode = true,
  } = options;  // ─── State ────────────────────────────────────────────────────────────────
  const [viewState,       setViewState]       = useState<'loading' | 'active' | 'error'>('loading');
  const [scanState,       setScanState]       = useState<AutoScanState>('initializing');
  const [detectionStatus, setDetectionStatus] = useState<DetectionStatus>('not-found');
  const [corners,         setCorners]         = useState<CropRegion | null>(null);
  const [confidence,      setConfidence]      = useState(0);
  const [quality,         setQuality]         = useState<QualityResult | null>(null);
  const [stableFrames,    setStableFrames]    = useState(0);
  const [stableDuration,  setStableDuration]  = useState(0);
  const [hint,            setHint]            = useState('');
  const [flashAvailable,  setFlashAvailable]  = useState(false);
  const [flashOn,         setFlashOn]         = useState(false);
  const [switching,       setSwitching]       = useState(false);
  const [multiCam,        setMultiCam]        = useState(false);
  const [cameraError,     setCameraError]     = useState<CameraError | null>(null);
  const [autoEnabled,     setAutoEnabled]     = useState(autoCaptureConfig?.enabled ?? true);
  const [activeBackend,   setActiveBackend]   = useState<ActiveDetectorBackend>('opencv');
  const [detectorStatus,  setDetectorStatus]  = useState<HybridDetectorStatus | null>(null);
  const [debugEnabled,    setDebugEnabled]    = useState(false);

  // ─── Refs (mutable, shared with RAF loop) ─────────────────────────────────
  const streamRef        = useRef<MediaStream | null>(null);
  const rafRef           = useRef<number>(0);
  const lastDetectRef    = useRef<number>(0);
  const facingRef        = useRef<'environment' | 'user'>('environment');
  const unmountedRef     = useRef(false);
  const captureInFlight  = useRef(false);
  const flashFrameRef    = useRef(false);

  // Per-loop stable objects — created once, never recreated
  const proxyCanvasRef   = useRef<HTMLCanvasElement | null>(null);
  const stabilityRef     = useRef(new StabilityDetector(stabilityConfig));
  const captureCtrlRef   = useRef(new AutoCaptureController(autoCaptureConfig));
  const workerBridgeRef  = useRef(new ScannerWorkerBridge());
  const lastCornersRef   = useRef<CropRegion | null>(null);
  // Smoothed corners for overlay rendering — EMA prevents blink/jitter
  const smoothedCornersRef = useRef<CropRegion | null>(null);
  // Track last status for the render loop without React state reads (avoids stale closure)
  const lastStatusRef    = useRef<DetectionStatus>('not-found');
  // Guard: prevent multiple concurrent detection jobs (mobile can be slow)
  const detectionRunning = useRef(false);
  // Hysteresis: track how many consecutive frames had no detection
  const noDetectFrames   = useRef(0);
  // Debug preview toggle, readable from the RAF loop without stale closures
  const debugEnabledRef  = useRef(false);
  // Latest realtime detection confidence — attached to the capture callback.
  const lastConfidenceRef = useRef(0);
  // Adaptive interval: slow down detection on slow devices after a slow job.
  const adaptiveIntervalRef = useRef(detectionIntervalMs);
  // Pages captured so far (shown on camera button badge in continuous mode).
  const [capturedCount, setCapturedCount] = useState(0);
  const capturedCountRef = useRef(0);
  // Continuous mode ref (readable in RAF loop).
  const continuousModeRef = useRef(continuousMode);

  // ─── Worker init (once) ───────────────────────────────────────────────────
  useEffect(() => {
    const bridge = workerBridgeRef.current;
    const unsub = bridge.onStatusChange((st) => {
      if (unmountedRef.current) return;
      setActiveBackend(st.activeBackend);
      setDetectorStatus(st);
    });
    bridge.init().catch(() => {/* fallback already handled */});
    return () => {
      unsub();
      bridge.dispose();
    };
  }, []);

  // ─── Enumerate cameras (once) ─────────────────────────────────────────────
  useEffect(() => {
    enumerateCameras().then(cams => {
      if (!unmountedRef.current) setMultiCam(cams.length > 1);
    });
  }, []);

  // ─── RAF detection + overlay loop ─────────────────────────────────────────
  const startLoop = useCallback(() => {
    captureCtrlRef.current.start();
    setScanState('searching');

    const loop = async (now: number) => {
      if (unmountedRef.current) return;
      rafRef.current = requestAnimationFrame(loop);

      const video   = videoRef.current;
      const overlay = overlayRef.current;
      if (!video || !overlay || video.readyState < 2) return;

      // Sync canvas size every frame (handles orientation changes / resize)
      syncCanvasSize(overlay, video);

      // ── Run detection at adaptive interval ──────────────────────────────
      const effectiveInterval = adaptiveIntervalRef.current;
      if (shouldDetect(now, lastDetectRef.current, effectiveInterval) && !detectionRunning.current) {
        lastDetectRef.current = now;
        detectionRunning.current = true;
        const detectStart = performance.now();

        try {
          // 1. Extract proxy frame
          if (!proxyCanvasRef.current) {
            proxyCanvasRef.current = document.createElement('canvas');
          }
          const proxyResult = captureProxyFrame(video, proxyCanvasRef.current);
          if (!proxyResult) return; // finally will reset detectionRunning

          const { imageData, proxyW, proxyH } = proxyResult;
          const vw = video.videoWidth;
          const vh = video.videoHeight;

          // 2. Quality analysis (runs on proxy, cheap)
          const qual = analyzeQuality(imageData);

          // 3. Detection (worker or main thread)
          // Re-read the proxy canvas into a fresh ImageData that will be transferred
          // to the worker. We must NOT transfer the same buffer we just used for
          // quality analysis because ImageData.data.buffer is detached after transfer.
          let detResult;
          try {
            const ctx2 = proxyCanvasRef.current.getContext('2d', { willReadFrequently: true });
            const freshData = ctx2?.getImageData(0, 0, proxyW, proxyH);
            if (!freshData) throw new Error('no ctx');
            detResult = await workerBridgeRef.current.detect(freshData, vw, vh);
          } catch {
            detResult = { found: false, confidence: 0, corners: null, status: 'not-found' as const };
          }

          // Adaptive interval: if detection was slow, back off to reduce jank.
          // Clamp between base interval and 500ms.
          const jobMs = performance.now() - detectStart;
          if (jobMs > effectiveInterval * 1.5) {
            adaptiveIntervalRef.current = Math.min(500, adaptiveIntervalRef.current + 50);
          } else if (jobMs < effectiveInterval * 0.6 && adaptiveIntervalRef.current > detectionIntervalMs) {
            adaptiveIntervalRef.current = Math.max(detectionIntervalMs, adaptiveIntervalRef.current - 25);
          }

          if (unmountedRef.current) return; // finally will reset detectionRunning

          // 3b. Debug preview of the edge map OpenCV used on this frame
          if (debugEnabledRef.current) paintDebugMask(debugRef?.current ?? null, detResult.debugMask);
          // 4. Validate quadrilateral (already smoothed via 3–5 frame EMA in worker)
          const rawCorners = detResult.corners;
          const isHeld = !!detResult.isHeldFrame;
          const validCorners =
            rawCorners && validateQuadrilateral(rawCorners, vw, vh) ? rawCorners : null;

          // 5. Stability (only advance stability run on live non-held detections)
          const stability = isHeld
            ? {
                isStable: false,
                stableFrames: Math.max(1, stabilityRef.current ? 1 : 0),
                stableDurationMs: 0,
              }
            : stabilityRef.current.update(
                validCorners,
                detResult.confidence,
                vw,
                vh,
                now,
              );

          // 6. Build detection status for UI
          let status: DetectionStatus = 'not-found';
          if (validCorners && !isHeld) {
            noDetectFrames.current = 0;
            if (stability.isStable) {
              status = captureInFlight.current ? 'capturing' : 'ready';
            } else if (stability.stableFrames >= 2) {
              status = 'stabilizing';
            } else {
              status = detResult.status === 'low-confidence' ? 'low-confidence' : 'detecting';
            }
          } else if (validCorners && isHeld) {
            // Transient 1–2 frame dropout: preserve previous visual state without blinking
            noDetectFrames.current++;
            const prevStatus = lastStatusRef.current;
            status = prevStatus !== 'not-found' ? prevStatus : 'detecting';
          } else if (detResult.corners && detResult.status === 'low-confidence') {
            noDetectFrames.current = 0;
            status = 'low-confidence';
          } else {
            noDetectFrames.current++;
            status = 'not-found';
          }

          lastStatusRef.current = status;
          // Keep the capture-attached confidence in sync: no detection → no score.
          if (status === 'not-found') lastConfidenceRef.current = 0;

          // 7. Auto capture gate — never auto-trigger on a held/missed frame
          const liveValid = !!validCorners && !isHeld;
          const shouldCapture = captureCtrlRef.current.evaluate(
            liveValid,
            liveValid ? detResult.confidence : 0,
            stability,
            qual,
            liveValid,
            now,
          );

          if (detResult.backend) {
            setActiveBackend(prev => prev !== detResult.backend ? detResult.backend! : prev);
          }

          // 8. Update React state — batch updates to minimize re-renders
          const newScanState = captureCtrlRef.current.currentState;
          // Only update what changed (reduces re-renders on low-end devices significantly)
          setScanState(prev => prev !== newScanState ? newScanState : prev);
          setDetectionStatus(prev => prev !== status ? status : prev);
          setCorners(validCorners);
          // Confidence + quality: only update if meaningfully changed (±0.02)
          setConfidence(prev => Math.abs(prev - detResult.confidence) > 0.02 ? detResult.confidence : prev);
          setQuality(qual);
          lastConfidenceRef.current = detResult.confidence;
          if (!isHeld) {
            setStableFrames(prev => prev !== stability.stableFrames ? stability.stableFrames : prev);
            setStableDuration(prev => Math.abs(prev - stability.stableDurationMs) > 50 ? stability.stableDurationMs : prev);
          }
          const newHint = qual.hint || (validCorners ? '' : 'Arahkan kamera ke dokumen');
          setHint(prev => prev !== newHint ? newHint : prev);

          // Worker's CornerSmoother already applies 3–5 frame EMA + jump/miss resets
          const activeOverlayCorners =
            validCorners ??
            (status === 'low-confidence' && detResult.corners ? detResult.corners : null);

          lastCornersRef.current = status === 'not-found' ? null : activeOverlayCorners;
          smoothedCornersRef.current = status === 'not-found' ? null : activeOverlayCorners;
          if (status === 'not-found') {
            resetOverlaySmoothing();
          }

          // 9. Auto capture trigger
          if (shouldCapture && !captureInFlight.current) {
            captureInFlight.current = true;
            flashFrameRef.current = true;
            setTimeout(() => {
              if (!unmountedRef.current) executeCapture(video, lastCornersRef.current);
            }, 80);
          }

        } finally {
          // Always release the guard — no matter what path we took above
          detectionRunning.current = false;
        }
      }

      // ── Render overlay every RAF tick ────────────────────────────────────
      if (flashFrameRef.current) {
        drawOverlay(overlay, video, null, 'not-found', true);
        flashFrameRef.current = false;
      } else {
        // Use smoothed corners (EMA) — eliminates blink/jitter
        // Use ref status (not React state) — avoids stale closure
        const renderCorners = smoothedCornersRef.current;
        const renderStatus: DetectionStatus = captureInFlight.current
          ? 'capturing'
          : (renderCorners ? lastStatusRef.current : 'not-found');
        drawOverlay(overlay, video, renderCorners, renderStatus);
      }
    };

    rafRef.current = requestAnimationFrame(loop);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detectionIntervalMs]);

  // ─── Capture execution ─────────────────────────────────────────────────────
  const executeCapture = useCallback((
    video: HTMLVideoElement,
    region: CropRegion | null,
  ) => {
    try {
      const result = captureFullResolutionFrame(video, region);
      captureCtrlRef.current.onCaptureDispatched();
      setScanState('processing');
      // Increment the per-session page counter
      capturedCountRef.current += 1;
      setCapturedCount(capturedCountRef.current);
      onCapture(result.dataUrl, result.cropRegion, lastConfidenceRef.current);

      // Continuous mode: auto-resume scanning after a short delay.
      // The caller (ScannerApp) handles processing concurrently; we don't
      // block the camera UI — just reset so the user can scan the next page.
      if (continuousModeRef.current) {
        setTimeout(() => {
          if (unmountedRef.current) return;
          captureInFlight.current = false;
          stabilityRef.current.reset();
          captureCtrlRef.current.reset();
          workerBridgeRef.current.reset();
          resetOverlaySmoothing();
          smoothedCornersRef.current = null;
          lastCornersRef.current = null;
          noDetectFrames.current = 0;
          lastConfidenceRef.current = 0;
          lastDetectRef.current = 0;
          setScanState('searching');
          setDetectionStatus('not-found');
          setCorners(null);
        }, 1200); // short pause after capture before resuming detection
      }
    } catch (err) {
      console.error('[RealtimeScanner] Capture failed:', err);
      captureInFlight.current = false;
      captureCtrlRef.current.reset();
      setScanState('searching');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onCapture]);

  // ─── Open camera ──────────────────────────────────────────────────────────
  const handleOpenCamera = useCallback(async (
    facing: 'environment' | 'user' = 'environment',
  ) => {
    if (unmountedRef.current) return;

    cancelAnimationFrame(rafRef.current);
    stopStream(streamRef.current);
    streamRef.current = null;

    setViewState('loading');
    setCameraError(null);
    setDetectionStatus('not-found');
    setCorners(null);
    setHint('Membuka kamera...');
    stabilityRef.current.reset();
    workerBridgeRef.current.reset();
    resetOverlaySmoothing();
    smoothedCornersRef.current = null;
    lastCornersRef.current = null;
    noDetectFrames.current = 0;
    captureInFlight.current = false;
    lastConfidenceRef.current = 0;
    adaptiveIntervalRef.current = detectionIntervalMs;

    let result: OpenCameraResult;
    try {
      result = await openCamera(facing);
    } catch (err) {
      if (unmountedRef.current) return;
      const camErr = err as CameraError;
      setCameraError(camErr);
      setViewState('error');
      onError?.(camErr);
      return;
    }

    if (unmountedRef.current) {
      stopStream(result.stream);
      return;
    }

    streamRef.current = result.stream;
    facingRef.current = facing;
    setFlashAvailable(result.hasTorch);
    setFlashOn(false);

    const video = videoRef.current;
    if (!video) { stopStream(result.stream); return; }

    video.srcObject = result.stream;
    try {
      await video.play();
    } catch (err) {
      if (unmountedRef.current || (err as Error).name === 'AbortError') return;
      const camErr = classifyError(err);
      setCameraError(camErr);
      setViewState('error');
      onError?.(camErr);
      return;
    }

    if (unmountedRef.current) return;
    setViewState('active');
    setHint('Arahkan kamera ke dokumen');
    startLoop();
  }, [videoRef, startLoop, onError]);

  // ─── Close camera ─────────────────────────────────────────────────────────
  const handleCloseCamera = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    stopStream(streamRef.current);
    streamRef.current = null;
    captureCtrlRef.current.stop();

    const video = videoRef.current;
    if (video) video.srcObject = null;

    const overlay = overlayRef.current;
    if (overlay) {
      const ctx = overlay.getContext('2d');
      ctx?.clearRect(0, 0, overlay.width, overlay.height);
    }
  }, [videoRef, overlayRef]);

  // ─── Mount / unmount ──────────────────────────────────────────────────────
  useEffect(() => {
    unmountedRef.current = false;
    handleOpenCamera('environment');
    return () => {
      unmountedRef.current = true;
      cancelAnimationFrame(rafRef.current);
      stopStream(streamRef.current);
      streamRef.current = null;
      detectionRunning.current = false;
      smoothedCornersRef.current = null;
      noDetectFrames.current = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ─── Actions ──────────────────────────────────────────────────────────────
  const triggerCapture = useCallback(() => {
    const video = videoRef.current;
    if (!video || captureInFlight.current) return;
    captureInFlight.current = true;
    cancelAnimationFrame(rafRef.current);
    executeCapture(video, lastCornersRef.current);
  }, [videoRef, executeCapture]);

  const switchCamera = useCallback(async () => {
    if (switching) return;
    setSwitching(true);
    await handleOpenCamera(facingRef.current === 'environment' ? 'user' : 'environment');
    setSwitching(false);
  }, [switching, handleOpenCamera]);

  const toggleFlash = useCallback(async () => {
    const next = !flashOn;
    const result = await setTorch(streamRef.current, next);
    if (result !== null) setFlashOn(next);
  }, [flashOn]);

  const toggleAutoCapture = useCallback((enabled: boolean) => {
    setAutoEnabled(enabled);
    captureCtrlRef.current.setEnabled(enabled);
  }, []);

  const toggleDebug = useCallback(() => {
    const next = !debugEnabledRef.current;
    debugEnabledRef.current = next;
    setDebugEnabled(next);
    workerBridgeRef.current.setDebug(next);
    if (!next) paintDebugMask(debugRef?.current ?? null, undefined);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resetAutoCapture = useCallback(() => {
    captureInFlight.current = false;
    stabilityRef.current.reset();
    captureCtrlRef.current.reset();
    workerBridgeRef.current.reset();
    resetOverlaySmoothing();
    smoothedCornersRef.current = null;
    lastCornersRef.current = null;
    noDetectFrames.current = 0;
    lastConfidenceRef.current = 0;
    lastDetectRef.current = 0;
    adaptiveIntervalRef.current = detectionIntervalMs;
    setScanState('searching');
  }, [detectionIntervalMs]);

  const resetCapturedCount = useCallback(() => {
    capturedCountRef.current = 0;
    setCapturedCount(0);
  }, []);

  return {
    state: {
      viewState,
      scanState,
      detectionStatus,
      corners,
      confidence,
      quality,
      stableFrames,
      stableDurationMs: stableDuration,
      hint,
      flashAvailable,
      flashOn,
      switching,
      hasMultipleCameras: multiCam,
      cameraError,
      autoCaptureEnabled: autoEnabled,
      activeBackend,
      detectorStatus,
      debugEnabled,
      capturedCount,
    },
    actions: {
      openCamera:        handleOpenCamera,
      closeCamera:       handleCloseCamera,
      triggerCapture,
      switchCamera,
      toggleFlash,
      toggleAutoCapture,
      resetAutoCapture,
      toggleDebug,
      resetCapturedCount,
    },
  };
}
