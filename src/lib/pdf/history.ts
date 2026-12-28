/**
 * Save a PDF produced by a tool into the local document history (IndexedDB).
 *
 * The history stores pages as images (that is what the Documents screen shows),
 * so each PDF page is rasterized. Saved locally only: tool files are never
 * mirrored to the cloud, in line with the "processed in your browser" promise.
 */
import type { DocumentRecord, ScannedPage } from '@/types';
import { defaultEnhancementSettings } from '@/types';
import { DEFAULT_DOC_NAME_PREFIX, MAX_PAGES } from '@/constants';
import { saveDocument } from '@/lib/storage/db';
import { PdfToolError } from './errors';
import { closePdfDocument, openPdfDocument, renderPageToDataUrl } from './pdfjs';

const HISTORY_PAGE_WIDTH = 1000;
const THUMBNAIL_WIDTH = 240;

export async function savePdfToHistory(
  pdfBytes: Uint8Array,
  name: string,
  onProgress?: (done: number, total: number) => void,
): Promise<string> {
  const pdf = await openPdfDocument(pdfBytes);
  try {
    if (pdf.numPages > MAX_PAGES) {
      throw new PdfToolError(
        `PDF ini memiliki ${pdf.numPages} halaman. Riwayat Dokumen hanya menyimpan hingga ${MAX_PAGES} halaman. Unduh berkasnya langsung.`,
      );
    }

    const pages: ScannedPage[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const r = await renderPageToDataUrl(pdf, n, HISTORY_PAGE_WIDTH, 0.85);
      pages.push({
        id: crypto.randomUUID(),
        originalDataUrl: r.dataUrl,
        processedDataUrl: r.dataUrl,
        cropRegion: null,
        filter: 'original',
        enhancementSettings: defaultEnhancementSettings(),
        rotation: 0,
        width: r.width,
        height: r.height,
        ocrStatus: 'not-started',
        ocrText: '',
      });
      onProgress?.(n, pdf.numPages);
    }

    const thumb = await renderPageToDataUrl(pdf, 1, THUMBNAIL_WIDTH, 0.7);
    const now = Date.now();
    const record: DocumentRecord = {
      id: crypto.randomUUID(),
      name: name.replace(/\.pdf$/i, '').trim() || `${DEFAULT_DOC_NAME_PREFIX} ${new Date(now).toLocaleDateString('id-ID')}`,
      createdAt: now,
      updatedAt: now,
      pageCount: pages.length,
      thumbnail: thumb.dataUrl,
      pages,
    };
    await saveDocument(record);
    return record.id;
  } finally {
    closePdfDocument(pdf);
  }
}
