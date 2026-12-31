/**
 * scanner-worker-bridge.ts
 *
 * Manages the lifecycle of the detection Web Worker and provides a promise-based
 * interface to it.
 *
 * Uses Webpack 5 / Next.js native worker support:
 *   new Worker(new URL('./realtime-scanner.worker.ts', import.meta.url))
 * No extra loaders are required.
 *
 * Falls back gracefully to synchronous main-thread detection if the Worker
 * API is unavailable or the worker fails to initialise.
 */

import type { ScanWorkerIncoming, ScanWorkerOutgoing, RealtimeDetectionResult, DetectionStatus } from './realtime-scanner.types';
import { detectDocumentFromImageData } from './document-detector';
import { CornerSmoother } from './stability-detector';
import {
  getDetectionMode,
  saveDetectorStatus,
  DETECTION_SETTINGS_EVENT,
  type DetectionMode,
  type HybridDetectorStatus,
} from './detection-settings';

type PendingResolve = (result: RealtimeDetectionResult) => void;
type PendingReject  = (error: Error) => void;

interface PendingJob {
  resolve: PendingResolve;
  reject:  PendingReject;
  timer:   ReturnType<typeof setTimeout>;
}

const JOB_TIMEOUT_MS = 1500; // Low-end Android can take 1-1.2s while OpenCV is loading
let jobCounter = 0;

export class ScannerWorkerBridge {
  private worker: Worker | null = null;
  private ready   = false;
  private pending = new Map<string, PendingJob>();
  private fallbackSmoother = new CornerSmoother({
    windowFrames:     4,
    maxMissedFrames:  3,
    maxJumpRatio:     0.12,
    maxAreaJumpRatio: 0.40,
  });
  private fallbackLastConf = 0;
  private fallbackLastStatus: DetectionStatus = 'not-found';
  private debugEnabled = false;
  private latestStatus: HybridDetectorStatus | null = null;
  private statusListeners = new Set<(status: HybridDetectorStatus) => void>();
  private settingsListener: ((e: Event) => void) | null = null;

  /**
   * Initialise the worker.  Resolves when the worker signals READY.
   * If the browser does not support Workers, resolves immediately (fallback mode).
   */
  async init(): Promise<void> {
    if (typeof Worker === 'undefined') {
      this.ready = true;
      return;
    }
    return new Promise((resolve) => {
      try {
        // Webpack 5 / Next.js bundler resolves this at build time
        this.worker = new Worker(
          new URL('./realtime-scanner.worker.ts', import.meta.url),
          { type: 'module' },
        );

        const onReady = (event: MessageEvent<ScanWorkerOutgoing>) => {
          if (event.data.type === 'READY') {
            this.ready = true;
            this.worker?.removeEventListener('message', onReady);
            this.worker?.addEventListener('message', (e) => this.onMessage(e));
            this.setMode(getDetectionMode());
            if (this.debugEnabled) this.setDebug(true);
            this.bindSettingsSync();
            resolve();
          }
        };

        this.worker.addEventListener('message', onReady);
        this.worker.addEventListener('error', (err) => {
          console.warn('[ScannerWorker] Worker error — falling back to main thread', err);
          this.worker = null;
          this.ready  = true;
          this.rejectAllPending(new Error('Worker error'));
          resolve();
        });

        // Safety timeout in case READY never fires
        setTimeout(() => {
          if (!this.ready) {
            console.warn('[ScannerWorker] READY timeout — falling back to main thread');
            this.worker = null;
            this.ready  = true;
            this.rejectAllPending(new Error('Worker ready timeout'));
            resolve();
          }
        }, 3000);
      } catch (err) {
        console.warn('[ScannerWorker] Could not create worker — falling back to main thread', err);
        this.worker = null;
        this.ready  = true;
        resolve();
      }
    });
  }

  /**
   * Run document detection on the given proxy ImageData.
   *
   * If the worker is available, transfers the ImageData to the worker.
   * Otherwise runs the detection synchronously on the main thread.
   *
   * @param imageData     Proxy frame at detection resolution.
   * @param originalWidth Full video width.
   * @param originalHeight Full video height.
   */
  async detect(
    imageData: ImageData,
    originalWidth: number,
    originalHeight: number,
  ): Promise<RealtimeDetectionResult> {
    if (!this.worker || !this.ready) {
      // Synchronous fallback — runs on the main thread with EMA smoothing
      return this.runSmoothedFallback(imageData, originalWidth, originalHeight);
    }

    const jobId = `job_${++jobCounter}`;

    // Keep a copy of the ImageData BEFORE transferring the buffer to the worker.
    // If the worker times out, the original buffer is detached and the main-thread
    // fallback would receive an empty ImageData. We store width/height+a snapshot
    // of the pixel buffer so the fallback can reconstruct a valid ImageData.
    const fallbackWidth  = imageData.width;
    const fallbackHeight = imageData.height;
    // Slice (copy) so we still own the data after postMessage transfers the original
    const fallbackData   = imageData.data.slice(0);

    return new Promise<RealtimeDetectionResult>((resolve) => {
      const timer = setTimeout(() => {
        // Timed out — rebuild ImageData from our copy and fall back synchronously
        this.pending.delete(jobId);
        const copy = new ImageData(
          new Uint8ClampedArray(fallbackData),
          fallbackWidth,
          fallbackHeight,
        );
        resolve(this.runSmoothedFallback(copy, originalWidth, originalHeight));
      }, JOB_TIMEOUT_MS);

      this.pending.set(jobId, {
        resolve,
        reject: (err) => {
          clearTimeout(timer);
          this.pending.delete(jobId);
          const copy = new ImageData(
            new Uint8ClampedArray(fallbackData),
            fallbackWidth,
            fallbackHeight,
          );
          resolve(this.runSmoothedFallback(copy, originalWidth, originalHeight));
        },
        timer,
      });

      const msg: ScanWorkerIncoming = {
        type: 'DETECT',
        jobId,
        imageData,
        originalWidth,
        originalHeight,
      };

      // Transfer the underlying buffer so the worker can read it without copy
      try {
        this.worker!.postMessage(msg, [imageData.data.buffer]);
      } catch {
        // If transfer fails (e.g. buffer already detached), use main-thread fallback
        clearTimeout(timer);
        this.pending.delete(jobId);
        const copy = new ImageData(
          new Uint8ClampedArray(fallbackData),
          fallbackWidth,
          fallbackHeight,
        );
        resolve(this.runSmoothedFallback(copy, originalWidth, originalHeight));
      }
    });
  }

  /** Update detection mode ('hybrid' | 'opencv') in the active worker. */
  setMode(mode: DetectionMode): void {
    this.fallbackSmoother.reset();
    if (this.worker && this.ready) {
      const msg: ScanWorkerIncoming = { type: 'SET_MODE', jobId: '', mode };
      try { this.worker.postMessage(msg); } catch { /* ignore */ }
    }
  }

  /** Toggle the OpenCV edge-map debug preview (temporary diagnostic). */
  setDebug(enabled: boolean): void {
    this.debugEnabled = enabled;
    if (this.worker && this.ready) {
      const msg: ScanWorkerIncoming = { type: 'SET_DEBUG', jobId: '', debug: enabled };
      try { this.worker.postMessage(msg); } catch { /* ignore */ }
    }
  }

  /** Subscribe to live hybrid detector backend/status updates. */
  onStatusChange(fn: (status: HybridDetectorStatus) => void): () => void {
    this.statusListeners.add(fn);
    if (this.latestStatus) fn(this.latestStatus);
    return () => { this.statusListeners.delete(fn); };
  }

  /** Reset the temporal EMA smoothing state (e.g. on camera switch or re-open). */
  reset(): void {
    this.fallbackSmoother.reset();
    this.fallbackLastConf = 0;
    this.fallbackLastStatus = 'not-found';
    if (this.worker && this.ready) {
      const msg: ScanWorkerIncoming = { type: 'RESET', jobId: '' };
      try { this.worker.postMessage(msg); } catch { /* ignore */ }
    }
  }

  /** Terminate the worker and free resources. */
  dispose(): void {
    if (typeof window !== 'undefined' && this.settingsListener) {
      window.removeEventListener(DETECTION_SETTINGS_EVENT, this.settingsListener);
      this.settingsListener = null;
    }
    this.statusListeners.clear();
    this.fallbackSmoother.reset();
    this.rejectAllPending(new Error('Worker disposed'));
    if (this.worker) {
      const msg: ScanWorkerIncoming = { type: 'DISPOSE', jobId: '' };
      try { this.worker.postMessage(msg); } catch { /* ignore */ }
      this.worker.terminate();
      this.worker = null;
    }
    this.ready = false;
  }

  // ─── Private ───────────────────────────────────────────────────────────────

  private runSmoothedFallback(
    imageData: ImageData,
    origW: number,
    origH: number,
  ): RealtimeDetectionResult {
    const raw = detectDocumentFromImageData(imageData, origW, origH);
    const smoothed = this.fallbackSmoother.update(raw.corners, origW, origH);
    if (raw.corners && smoothed.corners) {
      this.fallbackLastConf   = raw.confidence;
      this.fallbackLastStatus = raw.status;
      return { ...raw, corners: smoothed.corners, isHeldFrame: false };
    }
    if (smoothed.isHeld && smoothed.corners) {
      return {
        found:       this.fallbackLastStatus === 'detecting',
        confidence:  this.fallbackLastConf * 0.85,
        corners:     smoothed.corners,
        status:      this.fallbackLastStatus,
        isHeldFrame: true,
      };
    }
    this.fallbackLastConf = 0;
    this.fallbackLastStatus = 'not-found';
    return { found: false, confidence: 0, corners: null, status: 'not-found', isHeldFrame: false };
  }

  private bindSettingsSync(): void {
    if (typeof window === 'undefined' || this.settingsListener) return;
    this.settingsListener = (e: Event) => {
      const detail = (e as CustomEvent<{ mode?: DetectionMode }>).detail;
      if (detail?.mode) {
        this.setMode(detail.mode);
      }
    };
    window.addEventListener(DETECTION_SETTINGS_EVENT, this.settingsListener);
  }

  private onMessage(event: MessageEvent<ScanWorkerOutgoing>): void {
    const msg = event.data;

    if (msg.type === 'STATUS' && msg.status) {
      this.latestStatus = msg.status;
      saveDetectorStatus(msg.status);
      for (const listener of this.statusListeners) {
        listener(msg.status);
      }
      return;
    }

    const job = this.pending.get(msg.jobId);
    if (!job) return;

    clearTimeout(job.timer);
    this.pending.delete(msg.jobId);

    if (msg.type === 'RESULT' && msg.result) {
      job.resolve(msg.result);
    } else {
      job.reject(new Error(msg.error ?? 'Worker returned no result'));
    }
  }

  private rejectAllPending(error: Error): void {
    for (const [, job] of this.pending) {
      clearTimeout(job.timer);
      job.reject(error);
    }
    this.pending.clear();
  }
}
