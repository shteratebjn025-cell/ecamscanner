/**
 * Invisible OCR text layer for PDFs ("searchable PDF").
 *
 * Every recognized word is drawn as real text at the position of the word on
 * the page image, but made invisible, so the viewer shows only the image while
 * Ctrl+F, text selection and copy/paste work on the hidden text.
 *
 * Coordinates: OCR boxes are in image pixels (origin top-left, y down). PDF
 * uses points with the origin at the bottom-left, so the Y axis is flipped and
 * every point is scaled from image pixels to PDF points.
 */
import {
  PDFDocument, StandardFonts, TextRenderingMode, degrees, popGraphicsState,
  pushGraphicsState, setCharacterSqueeze, setTextRenderingMode,
  type PDFFont, type PDFPage,
} from 'pdf-lib';
import type { OcrLayer } from '@/types';
import { visualToUser, type VisualFrame } from './page-geometry';

/** Maps image pixels of the OCR'd picture onto a PDF page. */
export interface OcrPlacement {
  /** Image pixel (origin top-left, y down) -> PDF user space point. */
  toUser: (px: number, py: number) => { x: number; y: number };
  /** PDF points per image pixel, horizontally and vertically (as displayed). */
  scaleX: number;
  scaleY: number;
  /** Counter-clockwise rotation (degrees) to apply in user space; the page's /Rotate. */
  rotation: number;
}

/** The picture is drawn as an upright rectangle (bottom-left x,y, width, height in points). */
export function placementForImageRect(
  rect: { x: number; y: number; width: number; height: number },
  layer: Pick<OcrLayer, 'width' | 'height'>,
): OcrPlacement {
  const scaleX = rect.width / layer.width;
  const scaleY = rect.height / layer.height;
  return {
    toUser: (px, py) => ({ x: rect.x + px * scaleX, y: rect.y + rect.height - py * scaleY }),
    scaleX,
    scaleY,
    rotation: 0,
  };
}

/**
 * The picture is a rendering of the whole displayed page (what pdf.js draws),
 * so it covers the page's visual frame, including /Rotate and CropBox.
 */
export function placementForVisualFrame(
  frame: VisualFrame,
  layer: Pick<OcrLayer, 'width' | 'height'>,
): OcrPlacement {
  const scaleX = frame.width / layer.width;
  const scaleY = frame.height / layer.height;
  return {
    toUser: (px, py) => visualToUser(frame, px * scaleX, frame.height - py * scaleY),
    scaleX,
    scaleY,
    rotation: frame.rotation,
  };
}

export function embedOcrFont(doc: PDFDocument): Promise<PDFFont> {
  return doc.embedFont(StandardFonts.Helvetica);
}

/**
 * Keep only characters the standard font can encode. Ligatures and accented
 * letters outside WinAnsi are decomposed (NFKD) and their base letters kept;
 * anything else is dropped rather than failing the whole page.
 */
export function toEncodableText(text: string, supported: Set<number>): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (supported.has(cp)) {
      out += ch;
      continue;
    }
    for (const part of ch.normalize('NFKD')) {
      if (supported.has(part.codePointAt(0)!)) out += part;
    }
  }
  return out;
}

const MIN_SQUEEZE = 20;
const MAX_SQUEEZE = 400;

/**
 * Draw the invisible text of `layer` onto `page`. Returns the number of words written.
 * Call once per page, after the page image has been drawn.
 */
export function drawOcrLayer(
  page: PDFPage,
  font: PDFFont,
  layer: OcrLayer,
  placement: OcrPlacement,
): number {
  const supported = new Set(font.getCharacterSet());
  let drawn = 0;

  for (const word of layer.words) {
    const text = toEncodableText(word.text, supported);
    if (!text) continue;

    const size = word.fontSize * placement.scaleY;
    const natural = font.widthOfTextAtSize(text, size);
    const boxWidth = (word.x1 - word.x0) * placement.scaleX;
    if (!(size > 0) || !(natural > 0) || !(boxWidth > 0)) continue;

    // Stretch or squeeze the word horizontally so its extent equals the printed word:
    // selection highlights and Ctrl+F matches then line up with the picture.
    const squeeze = Math.min(MAX_SQUEEZE, Math.max(MIN_SQUEEZE, (boxWidth / natural) * 100));
    const { x, y } = placement.toUser(word.x0, word.baselineY);

    // Text rendering mode 3 (invisible) is what scanners/OCR tools use for this layer; opacity 0 is
    // added as well so viewers that ignore the render mode still draw nothing.
    page.pushOperators(
      pushGraphicsState(),
      setTextRenderingMode(TextRenderingMode.Invisible),
      setCharacterSqueeze(squeeze),
    );
    page.drawText(`${text} `, {
      x,
      y,
      size,
      font,
      opacity: 0,
      rotate: degrees(placement.rotation),
    });
    page.pushOperators(popGraphicsState());
    drawn++;
  }
  return drawn;
}
