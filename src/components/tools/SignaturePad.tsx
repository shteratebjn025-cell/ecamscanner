'use client';

import { useCallback, useEffect, useImperativeHandle, useRef, type PointerEvent, type Ref } from 'react';
import {
  drawStrokes, strokesToSignature,
  type SignatureImage, type Stroke,
} from '@/lib/pdf/signature-image';

export interface SignaturePadHandle {
  clear: () => void;
  undo: () => void;
  /** Trimmed transparent PNG, or null when nothing was drawn. */
  toImage: () => SignatureImage | null;
}

interface SignaturePadProps {
  /** Ink color (hex). Changing it recolors the existing strokes. */
  color: string;
  onInkChange?: (hasInk: boolean) => void;
  ref?: Ref<SignaturePadHandle>;
}

const LINE_WIDTH = 2.8;
const MIN_POINT_DISTANCE = 1.2;

/**
 * Freehand canvas for touch, pen and mouse (Pointer Events).
 * Strokes are kept as points in CSS pixels and redrawn on resize / recolor,
 * so the drawing stays sharp on high-DPI screens and survives layout changes.
 */
export default function SignaturePad({ color, onInkChange, ref }: SignaturePadProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const activeRef = useRef<{ pointerId: number; stroke: Stroke } | null>(null);
  const colorRef = useRef(color);
  const onInkChangeRef = useRef(onInkChange);

  useEffect(() => {
    colorRef.current = color;
    onInkChangeRef.current = onInkChange;
  });

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawStrokes(ctx, strokesRef.current, colorRef.current, LINE_WIDTH);
  }, []);

  const notify = useCallback(() => {
    onInkChangeRef.current?.(strokesRef.current.some((s) => s.length > 0));
  }, []);

  // Keep the backing store in sync with the element's size and the screen DPI.
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = wrap.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      redraw();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [redraw]);

  // Recolor existing strokes when the ink changes.
  useEffect(() => { redraw(); }, [color, redraw]);

  useImperativeHandle(ref, () => ({
    clear() {
      strokesRef.current = [];
      activeRef.current = null;
      redraw();
      notify();
    },
    undo() {
      strokesRef.current = strokesRef.current.slice(0, -1);
      redraw();
      notify();
    },
    toImage() {
      const wrap = wrapRef.current;
      if (!wrap) return null;
      const { width, height } = wrap.getBoundingClientRect();
      return strokesToSignature(strokesRef.current, width, height, colorRef.current, LINE_WIDTH);
    },
  }), [redraw, notify]);

  function pointFrom(e: { clientX: number; clientY: number }) {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function onPointerDown(e: PointerEvent<HTMLCanvasElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (activeRef.current) return; // ignore a second finger while drawing
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const stroke: Stroke = [pointFrom(e)];
    strokesRef.current = [...strokesRef.current, stroke];
    activeRef.current = { pointerId: e.pointerId, stroke };
    redraw();
    notify();
  }

  function onPointerMove(e: PointerEvent<HTMLCanvasElement>) {
    const active = activeRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    // Coalesced events give smoother lines on fast finger / pen movement.
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
    const samples = events.length > 0 ? events : [e.nativeEvent];
    for (const s of samples) {
      const p = pointFrom(s);
      const last = active.stroke[active.stroke.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) >= MIN_POINT_DISTANCE) active.stroke.push(p);
    }
    redraw();
  }

  function endStroke(e: PointerEvent<HTMLCanvasElement>) {
    if (activeRef.current?.pointerId === e.pointerId) {
      activeRef.current = null;
      redraw();
    }
  }

  return (
    <div
      ref={wrapRef}
      className="relative w-full h-44 rounded-xl border-2 border-dashed border-gray-300 bg-white overflow-hidden"
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Area menggambar tanda tangan"
        className="absolute inset-0 w-full h-full touch-none cursor-crosshair"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endStroke}
        onPointerCancel={endStroke}
      />
      <div className="absolute left-4 right-4 bottom-10 border-b border-gray-200 pointer-events-none" />
      <p className="absolute left-0 right-0 bottom-2 text-center text-[11px] text-gray-300 pointer-events-none">
        Tanda tangani di atas garis
      </p>
    </div>
  );
}
