/**
 * realtime-scanner.types.ts
 *
 * Shared types for the Real-time Auto Scan Engine.
 * All modules import from here — keep this file free of side effects.
 */

import type { CropRegion } from '@/types';
import type {
  ActiveDetectorBackend,
  DetectionMode,
  HybridDetectorStatus,
} from './detection-settings';

// ─── Detection ────────────────────────────────────────────────────────────────

export type AutoScanState =
  | 'initializing'
  | 'searching'
  | 'detecting'
  | 'stabilizing'
  | 'ready'
  | 'capturing'
  | 'processing'
  | 'completed'
  | 'error';

export type DetectionStatus =
  | 'not-found'
  | 'low-confidence'
  | 'detecting'
  | 'stabilizing'
  | 'stable'
  | 'ready'
  | 'capturing';

/** Edge-map visualisation produced by the OpenCV detector when debug mode is on. */
export interface DebugMask {
  width: number;
  height: number;
  /** RGBA pixels, width × height × 4. */
  data: Uint8ClampedArray;
}

export interface RealtimeDetectionResult {
  /** Whether a valid quadrilateral was found on this frame (or held across transient miss). */
  found: boolean;
  /** Normalised confidence in [0, 1]. */
  confidence: number;
  /** Four corners in VIDEO pixel coordinates (temporally smoothed via EMA). */
  corners: CropRegion | null;
  /** Overall status label for UI. */
  status: DetectionStatus;
  /** True when corners are held from EMA buffer during a brief missed frame. */
  isHeldFrame?: boolean;
  /** Which detector backend produced this result. */
  backend?: ActiveDetectorBackend;
  /** Edge/mask preview. Only present when debug mode is enabled and OpenCV ran this frame. */
  debugMask?: DebugMask;
}

// ─── Stability ────────────────────────────────────────────────────────────────

export interface StabilityConfig {
  /** Consecutive detections that must pass before declaring stable. */
  minimumStableFrames: number;
  /**
   * Maximum normalised corner displacement between consecutive frames.
   * Expressed as a fraction of the frame diagonal.  E.g. 0.02 = 2%.
   */
  maximumCornerDisplacement: number;
  /** Minimum confidence required to count a frame as stable. */
  minimumConfidence: number;
  /**
   * Maximum relative change in detected area (0–1).
   * E.g. 0.08 means ≤8% change.
   */
  maximumAreaVariation: number;
  /** Minimum wall-clock duration (ms) the quad must be stable before capture. */
  stableDurationMs: number;
}

export const DEFAULT_STABILITY_CONFIG: StabilityConfig = {
  minimumStableFrames: 3,
  maximumCornerDisplacement: 0.032,  // looser: tolerates low-end device hand tremor
  minimumConfidence: 0.26,           // lowered: low-res cameras produce weaker edges
  maximumAreaVariation: 0.12,        // looser: handles minor zoom / focus hunt
  stableDurationMs: 500,
};

export interface StabilityResult {
  isStable: boolean;
  stableFrames: number;
  stableDurationMs: number;
}

// ─── Quality ──────────────────────────────────────────────────────────────────

export interface QualityResult {
  /** Variance of Laplacian normalised to [0, 1]. Higher = sharper. */
  sharpnessScore: number;
  /** Is the frame sharp enough to capture? */
  isSharp: boolean;
  /** Mean luminance [0, 255]. */
  meanLuminance: number;
  /** Is overall exposure acceptable? */
  isLightingOk: boolean;
  /** Fraction of pixels considered overexposed (> 240). */
  overexposedRatio: number;
  /** Fraction of pixels considered underexposed (< 30). */
  underexposedRatio: number;
  /** Human-readable hint for the user. Empty string when everything is OK. */
  hint: string;
}

export const QUALITY_THRESHOLDS = {
  /** Minimum normalised variance-of-Laplacian to pass sharpness check.
   *  At proxy 400px, normal handheld → ~0.015–0.045. Blurry → <0.005.
   *  Threshold 0.008 accepts most handheld shots, rejects heavy motion blur. */
  minSharpness: 0.008,
  /** Minimum acceptable mean luminance (0–255). */
  minLuminance: 30,
  /** Maximum acceptable mean luminance. */
  maxLuminance: 240,
  /** Maximum fraction of frame that may be overexposed. */
  maxOverexposed: 0.25,
  /** Maximum fraction of frame that may be underexposed. */
  maxUnderexposed: 0.40,
} as const;

// ─── Capture ──────────────────────────────────────────────────────────────────

export interface CaptureResult {
  /** Full-resolution JPEG data URL from the video frame. */
  dataUrl: string;
  /** Crop corners scaled to full-resolution coordinates. */
  cropRegion: CropRegion;
  /** Natural video width at capture time. */
  width: number;
  /** Natural video height at capture time. */
  height: number;
}

// ─── Worker protocol ──────────────────────────────────────────────────────────

export type ScanWorkerIncomingType = 'DETECT' | 'SET_MODE' | 'SET_DEBUG' | 'RESET' | 'CANCEL' | 'DISPOSE';
export type ScanWorkerOutgoingType = 'RESULT' | 'STATUS' | 'ERROR' | 'READY';

export interface ScanWorkerIncoming {
  type: ScanWorkerIncomingType;
  jobId: string;
  /** Detection mode update for SET_MODE messages. */
  mode?: DetectionMode;
  /** Debug overlay toggle for SET_DEBUG messages. */
  debug?: boolean;
  /** ImageData transferred from the main thread for DETECT messages. */
  imageData?: ImageData;
  /** Proxy frame dimensions. */
  width?: number;
  height?: number;
  /** Original full-resolution dimensions (for coordinate scaling). */
  originalWidth?: number;
  originalHeight?: number;
}

export interface ScanWorkerOutgoing {
  type: ScanWorkerOutgoingType;
  jobId: string;
  result?: RealtimeDetectionResult;
  status?: HybridDetectorStatus;
  error?: string;
}

// ─── Camera ───────────────────────────────────────────────────────────────────

export interface CameraConstraintProfile {
  label: string;
  constraints: MediaTrackConstraints;
}

export const CAMERA_PROFILES: CameraConstraintProfile[] = [
  {
    label: '1080p',
    constraints: {
      facingMode: { ideal: 'environment' },
      width:  { ideal: 1920, min: 640 },
      height: { ideal: 1080, min: 480 },
      frameRate: { ideal: 30, min: 10 },
    },
  },
  {
    label: '720p',
    constraints: {
      facingMode: { ideal: 'environment' },
      width:  { ideal: 1280, min: 640 },
      height: { ideal: 720,  min: 480 },
      frameRate: { ideal: 30, min: 10 },
    },
  },
  {
    label: 'auto',
    constraints: {
      facingMode: { ideal: 'environment' },
      frameRate: { ideal: 24, min: 10 },
    },
  },
  {
    label: 'any',
    constraints: {},
  },
];

// ─── UI state (for CameraView) ────────────────────────────────────────────────

export interface AutoScanUIState {
  scanState: AutoScanState;
  detectionStatus: DetectionStatus;
  corners: CropRegion | null;
  confidence: number;
  quality: QualityResult | null;
  stableFrames: number;
  stableDurationMs: number;
  hint: string;
  flashAvailable: boolean;
  flashOn: boolean;
  hasMultipleCameras: boolean;
}
