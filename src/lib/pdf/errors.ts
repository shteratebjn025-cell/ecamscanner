/**
 * Error handling for PDF tools.
 *
 * `PdfToolError` carries a message that is already safe and friendly to show to
 * the user (Bahasa Indonesia). Any other error is mapped by `toFriendlyMessage`.
 */
export class PdfToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PdfToolError';
  }
}

export function toFriendlyMessage(err: unknown): string {
  if (err instanceof PdfToolError) return err.message;

  const name = err instanceof Error ? err.name : '';
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (name === 'PasswordException' || lower.includes('encrypted') || lower.includes('password')) {
    return 'PDF ini dilindungi password, sehingga tidak bisa diproses. Buka kunci PDF terlebih dahulu.';
  }
  if (
    name === 'InvalidPDFException' ||
    lower.includes('failed to parse pdf') ||
    lower.includes('invalid pdf') ||
    lower.includes('no pdf header')
  ) {
    return 'Berkas bukan PDF yang valid atau sudah rusak.';
  }
  if (name === 'QuotaExceededError') {
    return 'Penyimpanan perangkat penuh. Hapus beberapa dokumen lalu coba lagi.';
  }
  if (name === 'RangeError' || lower.includes('allocation failed') || lower.includes('out of memory')) {
    return 'Memori perangkat tidak cukup untuk berkas ini. Coba berkas yang lebih kecil atau lebih sedikit halaman.';
  }

  console.error('[pdf-tools]', err);
  return 'Terjadi kesalahan saat memproses berkas. Coba lagi atau gunakan berkas lain.';
}
