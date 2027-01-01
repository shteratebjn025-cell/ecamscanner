/**
 * useManualCamera.ts
 *
 * Hook kamera ringan untuk device low-end (Mode Manual).
 *
 * Berbeda dengan useRealtimeScanner:
 * - TANPA detection loop / requestAnimationFrame
 * - TANPA OpenCV WASM load saat kamera dibuka
 * - TANPA Web Worker
 *
 * Alur: buka kamera → user tap shutter → capture foto → kirim ke onCapture.
 * Detection (OpenCV satu kali) terjadi SETELAH capture di useScanner,
 * bukan realtime selama kamera berjalan.
 */

'use client';

import { useEffect, useRef, useState, useCallback, type RefObject } from 'react';
import {
  openCamera,
  stopStream,
  setTorch,
  enumerateCameras,
  classifyError,
} from '@/lib/realtime-scanner/camera-manager';
import type { CameraError, OpenCameraResult } from '@/lib/realtime-scanner/camera-manager';
import { captureBestFrame } from '@/lib/realtime-scanner/frame-capture';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ManualCameraOptions {
  videoRef:   RefObject<HTMLVideoElement | null>;
  /** Called when user taps shutter. dataUrl = full-res JPEG. crop = null (detected later). */
  onCapture:  (dataUrl: string, crop: null) => void;
  onError?:   (err: CameraError) => void;
}

export interface ManualCameraState {
  viewState:       'loading' | 'active' | 'error';
  capturing:       boolean;
  capturedCount:   number;
  flashAvailable:  boolean;
  flashOn:         boolean;
  switching:       boolean;
  hasMultipleCameras: boolean;
  cameraError:     CameraError | null;
}

export interface ManualCameraActions {
  openCamera:     (facing?: 'environment' | 'user') => Promise<void>;
  closeCamera:    () => void;
  triggerCapture: () => Promise<void>;
  switchCamera:   () => Promise<void>;
  toggleFlash:    () => Promise<void>;
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useManualCamera(options: ManualCameraOptions): {
  state:   ManualCameraState;
  actions: ManualCameraActions;
} {
  const { videoRef, onCapture, onError } = options;

  const [viewState,      setViewState]      = useState<'loading' | 'active' | 'error'>('loading');
  const [capturing,      setCapturing]      = useState(false);
  const [capturedCount,  setCapturedCount]  = useState(0);
  const [flashAvailable, setFlashAvailable] = useState(false);
  const [flashOn,        setFlashOn]        = useState(false);
  const [switching,      setSwitching]      = useState(false);
  const [multiCam,       setMultiCam]       = useState(false);
  const [cameraError,    setCameraError]    = useState<CameraError | null>(null);

  const streamRef        = useRef<MediaStream | null>(null);
  const facingRef        = useRef<'environment' | 'user'>('environment');
  const unmountedRef     = useRef(false);
  const captureInFlight  = useRef(false);
  const capturedCountRef = useRef(0);

  // Enumerate cameras once
  useEffect(() => {
    enumerateCameras().then(cams => {
      if (!unmountedRef.current) setMultiCam(cams.length > 1);
    });
  }, []);

  // ─── Open camera ────────────────────────────────────────────────────────────
  const handleOpenCamera = useCallback(async (
    facing: 'environment' | 'user' = 'environment',
  ) => {
    if (unmountedRef.current) return;

    stopStream(streamRef.current);
    streamRef.current = null;

    setViewState('loading');
    setCameraError(null);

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
  }, [videoRef, onError]);

  // ─── Close camera ───────────────────────────────────────────────────────────
  const handleCloseCamera = useCallback(() => {
    stopStream(streamRef.current);
    streamRef.current = null;

    const video = videoRef.current;
    if (video) video.srcObject = null;
  }, [videoRef]);

  // ─── Mount / unmount ────────────────────────────────────────────────────────
  useEffect(() => {
    unmountedRef.current = false;
    handleOpenCamera('environment');
    return () => {
      unmountedRef.current = true;
      stopStream(streamRef.current);
      streamRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ─── Capture ────────────────────────────────────────────────────────────────
  const triggerCapture = useCallback(async () => {
    const video = videoRef.current;
    if (!video || captureInFlight.current) return;

    captureInFlight.current = true;
    setCapturing(true);

    try {
      // Foto still resolusi penuh bila didukung (Chrome Android), tanpa crop —
      // useScanner menjalankan deteksi sudut satu kali setelahnya.
      const result = await captureBestFrame(video, streamRef.current, null);
      if (unmountedRef.current) return;
      capturedCountRef.current += 1;
      setCapturedCount(capturedCountRef.current);
      onCapture(result.dataUrl, null);
    } catch (err) {
      console.error('[ManualCamera] Capture failed:', err);
    } finally {
      captureInFlight.current = false;
      setCapturing(false);
    }
  }, [videoRef, onCapture]);

  // ─── Switch camera ──────────────────────────────────────────────────────────
  const switchCamera = useCallback(async () => {
    if (switching) return;
    setSwitching(true);
    await handleOpenCamera(facingRef.current === 'environment' ? 'user' : 'environment');
    setSwitching(false);
  }, [switching, handleOpenCamera]);

  // ─── Toggle flash ───────────────────────────────────────────────────────────
  const toggleFlash = useCallback(async () => {
    const next = !flashOn;
    const result = await setTorch(streamRef.current, next);
    if (result !== null) setFlashOn(next);
  }, [flashOn]);

  return {
    state: {
      viewState,
      capturing,
      capturedCount,
      flashAvailable,
      flashOn,
      switching,
      hasMultipleCameras: multiCam,
      cameraError,
    },
    actions: {
      openCamera:     handleOpenCamera,
      closeCamera:    handleCloseCamera,
      triggerCapture,
      switchCamera,
      toggleFlash,
    },
  };
}
