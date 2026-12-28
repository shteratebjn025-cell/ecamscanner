import type { CropRegion, ScannedPage } from '@/types';
import { perspectiveCrop, rotateImage } from './crop';
import { applyFilter } from './filters';

/** Dimensions of the perspective-corrected page in the raw source coordinate space. */
export function cropOutputSize(crop: CropRegion): { width: number; height: number } {
  const { topLeft: tl, topRight: tr, bottomRight: br, bottomLeft: bl } = crop;
  return {
    width: Math.max(100, Math.round(Math.max(
      Math.hypot(tr.x - tl.x, tr.y - tl.y),
      Math.hypot(br.x - bl.x, br.y - bl.y),
    ))),
    height: Math.max(100, Math.round(Math.max(
      Math.hypot(bl.x - tl.x, bl.y - tl.y),
      Math.hypot(br.x - tr.x, br.y - tr.y),
    ))),
  };
}

/**
 * Render a page from its immutable raw image.
 *
 * Crop coordinates always refer to `originalDataUrl`, never to a previously
 * cropped/filtered derivative. This makes repeated edit and crop operations
 * lossless with respect to the original camera image.
 */
export async function renderPageFromOriginal(
  page: Pick<ScannedPage, 'originalDataUrl' | 'cropRegion' | 'rotation' | 'filter' | 'enhancementSettings'>,
): Promise<{ processedDataUrl: string; width: number; height: number }> {
  let source = page.originalDataUrl;
  let width = 0;
  let height = 0;

  if (page.cropRegion) {
    const output = cropOutputSize(page.cropRegion);
    source = await perspectiveCrop(
      page.originalDataUrl,
      page.cropRegion,
      output.width,
      output.height,
      'export',
    );
    width = output.width;
    height = output.height;
  }

  if (page.rotation !== 0) {
    source = await rotateImage(source, page.rotation);
    if (page.rotation === 90 || page.rotation === 270) {
      [width, height] = [height, width];
    }
  }

  const processedDataUrl = await applyFilter(source, page.filter, page.enhancementSettings);
  return { processedDataUrl, width, height };
}
