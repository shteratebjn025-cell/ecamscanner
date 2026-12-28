/**
 * Pure helpers for the OCR text layer (no browser APIs, safe to unit test in Node).
 *
 * Turns Tesseract's `blocks -> paragraphs -> lines -> words` output into a flat
 * list of positioned words, and decides whether a stored layer still matches
 * the page image it was computed from.
 */
import type { OcrLayer, OcrWord, ScannedPage } from '@/types';

/** Words below this Tesseract confidence are noise; keeping them pollutes search results. */
export const MIN_WORD_CONFIDENCE = 25;

/** Cap height / ascender height as a fraction of the em size (Helvetica-like fonts). */
const ASCENDER_TO_EM = 0.72;
const ASCENDER_CHARS = /[A-Z0-9bdfhijklt]/;

// Structural subset of tesseract.js types, so this module needs no import of the library.
interface TBbox { x0: number; y0: number; x1: number; y1: number }
interface TWord { text: string; confidence: number; bbox: TBbox }
interface TLine { bbox: TBbox; baseline?: TBbox | null; words: TWord[] }
export interface TesseractBlocksLike {
  paragraphs: Array<{ lines: TLine[] }>;
}

/**
 * Fingerprint of everything that changes where text sits in the processed
 * image. Filters and brightness do not move text, so they are not included.
 */
export function ocrGeometryKey(
  page: Pick<ScannedPage, 'rotation' | 'cropRegion' | 'enhancementSettings'>,
): string {
  const crop = page.cropRegion
    ? [
        page.cropRegion.topLeft, page.cropRegion.topRight,
        page.cropRegion.bottomRight, page.cropRegion.bottomLeft,
      ].map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(';')
    : 'none';
  return `${page.rotation}|${crop}|${page.enhancementSettings?.autoDeskew ? 1 : 0}`;
}

/** The page's OCR layer if it still matches the page geometry and has words; otherwise null. */
export function getUsableOcrLayer(page: ScannedPage): OcrLayer | null {
  const layer = page.ocrLayer;
  if (!layer || layer.words.length === 0) return null;
  return layer.geometryKey === ocrGeometryKey(page) ? layer : null;
}

const isFiniteBox = (b: TBbox | null | undefined): b is TBbox =>
  !!b && [b.x0, b.y0, b.x1, b.y1].every(Number.isFinite);

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function buildOcrLayer(
  blocks: TesseractBlocksLike[] | null | undefined,
  width: number,
  height: number,
  geometryKey: string,
): OcrLayer {
  const words: OcrWord[] = [];

  for (const block of blocks ?? []) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        if (!isFiniteBox(line.bbox)) continue;
        const lineBox = line.bbox;
        const lineH = Math.max(1, lineBox.y1 - lineBox.y0);

        // Baseline: use Tesseract's if it is plausible, otherwise approximate from the box bottom.
        const b = line.baseline;
        const baselineOk =
          isFiniteBox(b) &&
          b.x1 - b.x0 > 1 &&
          b.y0 >= lineBox.y0 - lineH * 0.25 && b.y0 <= lineBox.y1 + lineH * 0.25;
        const baselineAt = (x: number): number =>
          baselineOk
            ? b!.y0 + ((b!.y1 - b!.y0) * (x - b!.x0)) / (b!.x1 - b!.x0)
            : lineBox.y1 - lineH * 0.22;

        // Words are placed horizontally, each on its own baseline, so slightly skewed scans still
        // line up. They are deliberately not rotated: a per-word tilt makes PDF viewers split every
        // word into its own line when copying text.
        const usable = (line.words ?? []).filter(
          (w) => isFiniteBox(w.bbox) && w.text.trim() !== '' && w.confidence >= MIN_WORD_CONFIDENCE
            && w.bbox.x1 > w.bbox.x0,
        );
        if (usable.length === 0) continue;

        // Font size: ascender/cap height above the baseline is ~0.72 em. Measure it on words that
        // actually contain tall glyphs, then take the median so one odd word cannot skew the line.
        const tall = usable.filter((w) => ASCENDER_CHARS.test(w.text));
        const sample = tall.length > 0 ? tall : usable;
        const ascents = sample
          .map((w) => baselineAt((w.bbox.x0 + w.bbox.x1) / 2) - w.bbox.y0)
          .filter((a) => a > 0);
        const fontSize = Math.min(
          300,
          Math.max(4, (ascents.length > 0 ? median(ascents) : lineH * 0.75) / ASCENDER_TO_EM),
        );

        for (const w of usable) {
          words.push({
            text: w.text.trim(),
            x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1,
            confidence: w.confidence,
            baselineY: baselineAt(w.bbox.x0),
            fontSize,
          });
        }
      }
    }
  }
  return { width, height, geometryKey, words };
}
