/**
 * Page geometry helpers.
 *
 * Users think in *visual* coordinates (the page as displayed: origin at the
 * bottom-left, honoring /Rotate and the CropBox). PDF content streams use *user
 * space* (the unrotated MediaBox). These helpers convert between the two so
 * page numbers, watermarks and crops land in the right place on rotated or
 * already-cropped pages (very common for scanned PDFs).
 */
import type { PDFPage } from 'pdf-lib';

export type PageRotation = 0 | 90 | 180 | 270;

export interface VisualFrame {
  /** Visible box in user space (CropBox, or MediaBox when absent). */
  box: { x: number; y: number; width: number; height: number };
  rotation: PageRotation;
  /** Displayed width/height (swapped for 90/270). */
  width: number;
  height: number;
}

export function normalizeRotation(angle: number): PageRotation {
  const a = ((Math.round(angle / 90) * 90) % 360 + 360) % 360;
  return a as PageRotation;
}

export function getVisualFrame(page: PDFPage): VisualFrame {
  const box = page.getCropBox();
  const rotation = normalizeRotation(page.getRotation().angle);
  const swap = rotation === 90 || rotation === 270;
  return {
    box,
    rotation,
    width: swap ? box.height : box.width,
    height: swap ? box.width : box.height,
  };
}

/** Convert a visual point (origin bottom-left of the displayed page) to user space. */
export function visualToUser(frame: VisualFrame, vx: number, vy: number): { x: number; y: number } {
  const { box, rotation } = frame;
  let px: number;
  let py: number;
  switch (rotation) {
    case 90:  px = box.width - vy;  py = vx;               break;
    case 180: px = box.width - vx;  py = box.height - vy;  break;
    case 270: px = vy;              py = box.height - vx;  break;
    default:  px = vx;              py = vy;               break;
  }
  return { x: box.x + px, y: box.y + py };
}

/** Counter-clockwise angle to use in user space so content appears at `visualAngle` on screen. */
export function visualToUserAngle(frame: VisualFrame, visualAngle: number): number {
  return visualAngle + frame.rotation;
}

/** Rotate vector (dx, dy) counter-clockwise by `deg`. */
export function rotateVector(dx: number, dy: number, deg: number): { x: number; y: number } {
  const r = (deg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
}
