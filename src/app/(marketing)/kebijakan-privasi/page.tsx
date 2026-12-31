import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Kebijakan Privasi — ECamScanner',
  description: 'Kebijakan privasi aplikasi ECamScanner. Semua pemrosesan dokumen berjalan di perangkat Anda — tidak ada gambar yang dikirim ke server.',
};

const LAST_UPDATED = '31 Desember 2026';
const APP_NAME = 'ECamScanner';
const APP_URL = 'https://www.ecamscanpdf.my.id';
const CONTACT_EMAIL = 'privacy@ecamscanpdf.my.id';

export default function KebijakanPrivasiPage() {
  return (
    <main className="min-h-screen bg-white">
      <div className="max-w-2xl mx-auto px-5 py-12">
        {/* Header */}
        <div className="mb-10">
          <Link href="/" className="text-blue-600 text-sm hover:underline">← Beranda</Link>
          <h1 className="mt-4 text-3xl font-bold text-gray-900">Kebijakan Privasi</h1>
          <p className="mt-2 text-sm text-gray-500">
            {APP_NAME} · Terakhir diperbarui: {LAST_UPDATED}
          </p>
        </div>

        <div className="prose prose-gray max-w-none space-y-8 text-gray-700 leading-relaxed">

          {/* Intro */}
          <section>
            <p>
              {APP_NAME} (<a href={APP_URL} className="text-blue-600 hover:underline">{APP_URL}</a>)
              adalah aplikasi pemindai dokumen berbasis web yang berjalan sepenuhnya di perangkat Anda
              (<em>offline-first</em>). Halaman ini menjelaskan data apa yang dikumpulkan, bagaimana
              data digunakan, dan hak Anda atas data tersebut.
            </p>
          </section>

          {/* 1 */}
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">1. Data yang Tidak Kami Kumpulkan</h2>
            <p>
              Semua pemrosesan gambar — termasuk deteksi tepi dokumen, koreksi perspektif, filter,
              peningkatan kualitas, dan OCR — berjalan <strong>sepenuhnya di browser/perangkat Anda</strong>.
              Kami <strong>tidak</strong>:
            </p>
            <ul className="list-disc ml-5 mt-3 space-y-1">
              <li>Mengirim foto atau dokumen yang Anda scan ke server kami.</li>
              <li>Menyimpan konten dokumen Anda di server mana pun tanpa tindakan eksplisit dari Anda.</li>
              <li>Menggunakan SDK iklan, pelacak analitik pihak ketiga, atau alat profiling pengguna.</li>
              <li>Meminta atau menyimpan informasi identitas (nama, email, KTP, dsb.) kecuali jika Anda
                  memilih masuk dengan akun Google secara sukarela.</li>
            </ul>
          </section>

          {/* 2 */}
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">2. Data yang Tersimpan di Perangkat Anda</h2>
            <p>
              Dokumen yang Anda scan disimpan di <strong>IndexedDB browser Anda</strong> (penyimpanan lokal
              perangkat). Data ini:
            </p>
            <ul className="list-disc ml-5 mt-3 space-y-1">
              <li>Hanya dapat diakses oleh browser di perangkat yang sama.</li>
              <li>Tidak pernah dikirim ke internet secara otomatis.</li>
              <li>Dapat dihapus kapan saja lewat menu <strong>Pengaturan → Hapus Semua Dokumen</strong>,
                  atau lewat pengaturan browser (Clear site data).</li>
            </ul>
          </section>

          {/* 3 */}
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">3. Sinkronisasi Cloud (Opsional)</h2>
            <p>
              Jika Anda memilih untuk masuk menggunakan akun Google, dokumen dapat disinkronkan ke
              layanan cloud (Supabase) yang terhubung dengan akun Anda. Dalam hal ini:
            </p>
            <ul className="list-disc ml-5 mt-3 space-y-1">
              <li>Data yang diunggah mencakup: gambar dokumen (dalam format terenkripsi HTTPS) dan
                  metadata halaman (filter, rotasi, pengaturan).</li>
              <li>Data cloud <strong>hanya dapat diakses oleh akun Google Anda sendiri</strong> —
                  dilindungi oleh Row Level Security (RLS) Supabase.</li>
              <li>Anda dapat menghapus semua data cloud kapan saja dari halaman Pengaturan.</li>
              <li>Kami tidak menjual atau membagikan data cloud Anda kepada pihak ketiga mana pun.</li>
            </ul>
            <p className="mt-3">
              Fitur sinkronisasi cloud bersifat <em>opsional</em>. Tanpa masuk (login), aplikasi
              berfungsi penuh secara lokal dan tidak ada data yang meninggalkan perangkat Anda.
            </p>
          </section>

          {/* 4 */}
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">4. Izin Perangkat</h2>
            <p>Aplikasi hanya meminta izin berikut, dan hanya saat Anda menggunakannya:</p>
            <ul className="list-disc ml-5 mt-3 space-y-1">
              <li><strong>Kamera</strong> — untuk mengambil foto dokumen secara langsung. Gambar tidak
                  dikirim ke mana pun tanpa tindakan eksplisit dari Anda.</li>
              <li><strong>Penyimpanan/File</strong> — hanya untuk membuka file gambar atau PDF yang
                  Anda pilih sendiri dari galeri/folder lokal.</li>
            </ul>
          </section>

          {/* 5 */}
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">5. Cookie dan Penyimpanan Lokal</h2>
            <p>
              Aplikasi menggunakan <code className="bg-gray-100 px-1 rounded text-sm">localStorage</code> dan
              IndexedDB untuk menyimpan preferensi pengaturan (misalnya mode deteksi, toggle potong
              otomatis) dan dokumen Anda secara lokal. Tidak ada cookie pelacak pihak ketiga yang
              digunakan.
            </p>
          </section>

          {/* 6 */}
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">6. Layanan Pihak Ketiga</h2>
            <p>Aplikasi menggunakan komponen open-source berikut yang berjalan di browser Anda:</p>
            <ul className="list-disc ml-5 mt-3 space-y-1">
              <li><strong>OpenCV.js</strong> — deteksi tepi dokumen (berjalan lokal).</li>
              <li><strong>Tesseract.js</strong> — OCR teks (berjalan lokal, model diunduh sekali).</li>
              <li><strong>PDF-lib</strong> — pembuatan dan pengeditan PDF (berjalan lokal).</li>
              <li><strong>Supabase</strong> (opsional) — penyimpanan cloud jika Anda memilih login.</li>
            </ul>
            <p className="mt-3">
              Tidak ada layanan analitik (Google Analytics, Mixpanel, dll.) atau jaringan iklan
              yang terintegrasi.
            </p>
          </section>

          {/* 7 */}
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">7. Hak Anda</h2>
            <p>Anda berhak untuk:</p>
            <ul className="list-disc ml-5 mt-3 space-y-1">
              <li><strong>Mengakses</strong> data Anda — semua dokumen tersimpan di perangkat Anda
                  dan bisa dibuka kapan saja.</li>
              <li><strong>Menghapus</strong> data Anda — lewat Pengaturan → Hapus Semua Dokumen, atau
                  hapus data situs dari pengaturan browser.</li>
              <li><strong>Mencabut akses cloud</strong> — logout dari akun Google di dalam aplikasi;
                  data lokal tetap tersimpan.</li>
            </ul>
          </section>

          {/* 8 */}
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">8. Keamanan</h2>
            <p>
              Semua komunikasi antara aplikasi dan server (bila ada) menggunakan HTTPS/TLS.
              Gambar yang diunggah ke cloud disimpan di private bucket Storage Supabase — tidak
              dapat diakses publik tanpa URL bertanda tangan (<em>signed URL</em>) yang bersifat
              sementara.
            </p>
          </section>

          {/* 9 */}
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">9. Anak-Anak</h2>
            <p>
              Aplikasi ini tidak secara khusus ditujukan untuk anak-anak di bawah usia 13 tahun dan
              tidak dengan sengaja mengumpulkan data pribadi dari mereka.
            </p>
          </section>

          {/* 10 */}
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">10. Perubahan Kebijakan</h2>
            <p>
              Jika kebijakan ini diubah secara material, kami akan memperbarui tanggal
              &ldquo;Terakhir diperbarui&rdquo; di bagian atas halaman ini. Kami menyarankan Anda
              meninjau halaman ini secara berkala.
            </p>
          </section>

          {/* 11 */}
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">11. Hubungi Kami</h2>
            <p>
              Jika Anda memiliki pertanyaan tentang kebijakan privasi ini, silakan hubungi kami di:
            </p>
            <p className="mt-2">
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-blue-600 hover:underline">
                {CONTACT_EMAIL}
              </a>
            </p>
          </section>

        </div>

        {/* Footer */}
        <div className="mt-12 pt-6 border-t border-gray-100 text-center">
          <Link href="/" className="text-blue-600 text-sm hover:underline">← Kembali ke {APP_NAME}</Link>
        </div>
      </div>
    </main>
  );
}
