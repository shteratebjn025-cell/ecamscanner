/**
 * stability-detector.ts — v2.0
 *
 * 1. `CornerSmoother`: Temporal Exponential Moving Average (EMA) filter over
 *    the last 3–5 detection frames (`alpha = 2 / (N + 1)`), eliminating corner
 *    jitter and overlay flickering. Automatically resets when the document
 *    disappears for several consecutive frames or when corners jump drastically.
 * 2. `StabilityDetector`: Tracks whether a detected document quadrilateral
 *    remains stable across consecutive frames before triggering auto-capture.
 */

import type { CropRegion, Point } from '@/types';
import type { StabilityConfig, StabilityResult } from './realtime-scanner.types';
import { DEFAULT_STABILITY_CONFIG } from './realtime-scanner.types';
import { cropRegionArea } from './quadrilateral-validator';

// ─── Temporal EMA Corner Smoother (3–5 frames) ────────────────────────────────

export interface CornerSmootherConfig {
  /**
   * Effective EMA window in frames (3..5).
   * Standard EMA smoothing factor: `alpha = 2 / (windowFrames + 1)`.
   * - 3 frames → alpha = 0.50
   * - 4 frames → alpha = 0.40 (default)
   * - 5 frames → alpha = 0.333
   */
  windowFrames: number;
  /**
   * Consecutive missed frames tolerated before resetting the smoothing buffer.
   * Holds last smoothed quad across 1..(maxMissedFrames-1) transient misses
   * to prevent overlay blinking, then resets cleanly on `maxMissedFrames`.
   */
  maxMissedFrames: number;
  /**
   * Maximum normalized corner displacement (fraction of frame diagonal) before
   * treating the update as a drastic jump and resetting the EMA buffer immediately.
   */
  maxJumpRatio: number;
  /**
   * Maximum relative area change (0..1) before resetting the EMA buffer.
   */
  maxAreaJumpRatio: number;
}

export const DEFAULT_CORNER_SMOOTHER_CONFIG: CornerSmootherConfig = {
  windowFrames:     4,    // 4-frame EMA (within 3–5 frame window, alpha = 0.40)
  maxMissedFrames:  3,    // Reset after 3 consecutive missed frames
  maxJumpRatio:     0.12, // Reset immediately if any corner jumps > 12% of diagonal
  maxAreaJumpRatio: 0.40, // Reset immediately if quad area changes > 40%
};

export interface SmoothedCornerUpdate {
  corners: CropRegion | null;
  isHeld: boolean;
  wasReset: boolean;
}

export class CornerSmoother {
  private config: CornerSmootherConfig;
  private smoothed: CropRegion | null = null;
  private smoothedArea = 0;
  private history: CropRegion[] = [];
  private missedFrames = 0;
  private lastW = 0;
  private lastH = 0;

  constructor(config: Partial<CornerSmootherConfig> = {}) {
    const merged = { ...DEFAULT_CORNER_SMOOTHER_CONFIG, ...config };
    // Clamp effective window strictly to 3..5 frames as designed
    merged.windowFrames = Math.max(3, Math.min(5, Math.round(merged.windowFrames)));
    this.config = merged;
  }

  /**
   * Feed a newly detected `CropRegion` (or `null` when nothing was detected)
   * and return temporally smoothed corners.
   */
  update(
    raw: CropRegion | null,
    frameW: number,
    frameH: number,
  ): SmoothedCornerUpdate {
    // Reset if frame resolution changed (e.g. camera switch or device rotation)
    if (frameW > 0 && frameH > 0 && (this.lastW !== frameW || this.lastH !== frameH)) {
      if (this.lastW !== 0 || this.lastH !== 0) {
        this.reset();
      }
      this.lastW = frameW;
      this.lastH = frameH;
    }

    // Case 1: Document missing on this frame
    if (!raw) {
      if (!this.smoothed) {
        return { corners: null, isHeld: false, wasReset: false };
      }

      this.missedFrames++;
      if (this.missedFrames >= this.config.maxMissedFrames) {
        this.reset();
        return { corners: null, isHeld: false, wasReset: true };
      }

      // Hold existing smoothed corners briefly to eliminate single-frame flicker
      return { corners: cloneRegion(this.smoothed), isHeld: true, wasReset: false };
    }

    this.missedFrames = 0;
    const rawArea = cropRegionArea(raw);

    // Case 2: First frame after reset
    if (!this.smoothed) {
      this.smoothed = cloneRegion(raw);
      this.smoothedArea = rawArea;
      this.history = [cloneRegion(raw)];
      return { corners: cloneRegion(this.smoothed), isHeld: false, wasReset: false };
    }

    // Case 3: Check for drastic corner movement or drastic scale/area change
    const diag = Math.hypot(frameW || 1, frameH || 1);
    const jump = maxCornerDisplacement(raw, this.smoothed, diag);
    const areaChange =
      this.smoothedArea > 0 ? Math.abs(rawArea - this.smoothedArea) / this.smoothedArea : 0;

    if (jump > this.config.maxJumpRatio || areaChange > this.config.maxAreaJumpRatio) {
      this.smoothed = cloneRegion(raw);
      this.smoothedArea = rawArea;
      this.history = [cloneRegion(raw)];
      return { corners: cloneRegion(this.smoothed), isHeld: false, wasReset: true };
    }

    // Case 4: Standard EMA over 3–5 frame window
    // Base alpha = 2 / (N + 1). Use slightly stronger damping (N=5, alpha=0.333)
    // for tiny hand-tremor (< 1.2% diagonal) and N=3 (alpha=0.50) for intentional motion.
    const baseAlpha = 2 / (this.config.windowFrames + 1);
    const alpha =
      jump < 0.012
        ? Math.max(2 / (5 + 1), baseAlpha * 0.85) // ~0.333 (5-frame EMA) when stationary
        : jump > 0.045
          ? Math.min(2 / (3 + 1), baseAlpha * 1.25) // ~0.500 (3-frame EMA) when moving
          : baseAlpha;                              // ~0.400 (4-frame EMA) normal tracking

    this.smoothed = lerpRegion(this.smoothed, raw, alpha);
    this.smoothedArea = cropRegionArea(this.smoothed);

    this.history.push(cloneRegion(raw));
    if (this.history.length > this.config.windowFrames) {
      this.history.shift();
    }

    return { corners: cloneRegion(this.smoothed), isHeld: false, wasReset: false };
  }

  get current(): CropRegion | null {
    return this.smoothed ? cloneRegion(this.smoothed) : null;
  }

  reset(): void {
    this.smoothed = null;
    this.smoothedArea = 0;
    this.history = [];
    this.missedFrames = 0;
  }
}

// ─── Frame record ─────────────────────────────────────────────────────────────

interface FrameRecord {
  region: CropRegion;
  confidence: number;
  timestamp: number;
  area: number;
}

// ─── Stability detector ───────────────────────────────────────────────────────

export class StabilityDetector {
  private config: StabilityConfig;
  private history: FrameRecord[] = [];
  /** Timestamp of the first frame in the current stable run. */
  private stableRunStart = 0;
  /** Number of frames in the current stable run. */
  private stableFrameCount = 0;

  constructor(config: Partial<StabilityConfig> = {}) {
    this.config = { ...DEFAULT_STABILITY_CONFIG, ...config };
  }

  /**
   * Push a new detection frame and evaluate stability.
   */
  update(
    region: CropRegion | null,
    confidence: number,
    videoW: number,
    videoH: number,
    now: number = Date.now(),
  ): StabilityResult {
    // No detection or below minimum confidence → reset run
    if (!region || confidence < this.config.minimumConfidence) {
      this.reset();
      return this.makeResult(now);
    }

    const area = cropRegionArea(region);
    const current: FrameRecord = { region, confidence, timestamp: now, area };

    // On the first valid frame, start the run
    if (this.history.length === 0) {
      this.history.push(current);
      this.stableRunStart = now;
      this.stableFrameCount = 1;
      return this.makeResult(now);
    }

    const prev = this.history[this.history.length - 1];

    // Check corner displacement against the previous frame
    const diag = Math.hypot(videoW, videoH);
    const displacement = maxCornerDisplacement(region, prev.region, diag);
    if (displacement > this.config.maximumCornerDisplacement) {
      // Moved too much — restart run with this frame as seed
      this.history = [current];
      this.stableRunStart = now;
      this.stableFrameCount = 1;
      return this.makeResult(now);
    }

    // Check area variation against the first frame of the current run
    const firstArea = this.history[0].area;
    const areaVariation = firstArea > 0 ? Math.abs(area - firstArea) / firstArea : 1;
    if (areaVariation > this.config.maximumAreaVariation) {
      this.history = [current];
      this.stableRunStart = now;
      this.stableFrameCount = 1;
      return this.makeResult(now);
    }

    // Frame passes all checks — add to history
    this.history.push(current);
    this.stableFrameCount++;

    // Trim history to avoid unbounded growth (keep last 2× minimumStableFrames)
    const maxHistory = this.config.minimumStableFrames * 2;
    if (this.history.length > maxHistory) {
      this.history = this.history.slice(this.history.length - maxHistory);
    }

    return this.makeResult(now);
  }

  /**
   * Forcibly reset the stability state. Call after a successful capture
   * or when the camera is closed.
   */
  reset(): void {
    this.history = [];
    this.stableRunStart = 0;
    this.stableFrameCount = 0;
  }

  /** Update the configuration at runtime. */
  setConfig(config: Partial<StabilityConfig>): void {
    this.config = { ...this.config, ...config };
  }

  // ─── Private ───────────────────────────────────────────────────────────────

  private makeResult(now: number): StabilityResult {
    const durationMs = this.stableRunStart > 0 ? now - this.stableRunStart : 0;
    const framesOk = this.stableFrameCount >= this.config.minimumStableFrames;
    const durationOk = durationMs >= this.config.stableDurationMs;
    return {
      isStable: framesOk && durationOk,
      stableFrames: this.stableFrameCount,
      stableDurationMs: Math.round(durationMs),
    };
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function lerpPoint(a: Point, b: Point, alpha: number): Point {
  return {
    x: a.x + alpha * (b.x - a.x),
    y: a.y + alpha * (b.y - a.y),
  };
}

function lerpRegion(prev: CropRegion, next: CropRegion, alpha: number): CropRegion {
  return {
    topLeft:     lerpPoint(prev.topLeft,     next.topLeft,     alpha),
    topRight:    lerpPoint(prev.topRight,    next.topRight,    alpha),
    bottomRight: lerpPoint(prev.bottomRight, next.bottomRight, alpha),
    bottomLeft:  lerpPoint(prev.bottomLeft,  next.bottomLeft,  alpha),
  };
}

function cloneRegion(r: CropRegion): CropRegion {
  return {
    topLeft:     { x: r.topLeft.x,     y: r.topLeft.y },
    topRight:    { x: r.topRight.x,    y: r.topRight.y },
    bottomRight: { x: r.bottomRight.x, y: r.bottomRight.y },
    bottomLeft:  { x: r.bottomLeft.x,  y: r.bottomLeft.y },
  };
}

/**
 * Maximum normalised displacement of any corner between two frames.
 * Displacement is expressed as a fraction of the frame diagonal.
 */
export function maxCornerDisplacement(
  a: CropRegion,
  b: CropRegion,
  diagonal: number,
): number {
  const pairs = [
    [a.topLeft,     b.topLeft],
    [a.topRight,    b.topRight],
    [a.bottomRight, b.bottomRight],
    [a.bottomLeft,  b.bottomLeft],
  ] as const;

  let max = 0;
  for (const [pa, pb] of pairs) {
    const d = Math.hypot(pa.x - pb.x, pa.y - pb.y) / (diagonal || 1);
    if (d > max) max = d;
  }
  return max;
}
