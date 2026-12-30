/**
 * Serah-terima berkas antar tool ("Scan → Kompres → Watermark → Protect") tanpa unduh dan
 * unggah ulang. Disimpan di modul (bukan state React) agar bytes besar tidak ikut render.
 * Hanya satu berkas, dan hanya berlaku sampai tool tujuan terpasang.
 */
let pending: File | null = null;

export function setHandoff(file: File): void {
  pending = file;
}

/** Baca tanpa menghapus (aman dipakai di initializer yang bisa dipanggil dua kali oleh StrictMode). */
export function peekHandoff(): File | null {
  return pending;
}

export function clearHandoff(): void {
  pending = null;
}
