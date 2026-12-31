# Panduan Upload AAB ke Google Play Console — ECamScanner (TWA)

Panduan lengkap dari nol sampai aplikasi tayang di Play Store. Aplikasi ini adalah
Trusted Web Activity (TWA) dari https://www.ecamscanpdf.my.id, dibangun dengan
Bubblewrap lalu dimodernisasi ke sintaks Gradle/AGP 8 di repo ini.

---

## 0. Hasil build yang dipakai

Perintah (dari folder `ecamscanner/`):

```bash
cd android-twa
./gradlew bundleRelease
```

Output AAB **sudah bertanda tangan** (upload key `ecamscanner`):

```
android-twa/app/build/outputs/bundle/release/app-release.aab
```

Signing otomatis terbaca dari `android-twa/keystore.properties` (tidak di-commit).
Kalau file itu hilang, Gradle memakai env var `TWA_STORE_FILE`, `TWA_KEY_ALIAS`,
`TWA_STORE_PASSWORD`, `TWA_KEY_PASSWORD`; tanpa keduanya AAB tetap terbangun
(tanpa tanda tangan) dan masih bisa di-upload bila Play App Signing aktif.

Fingerprint upload key (harus sama dengan `public/.well-known/assetlinks.json`):

```
B9:28:AB:A7:2F:BE:A9:C0:98:A0:2D:EE:BA:2F:AF:1B:D4:4D:83:2D:0D:78:98:1C:33:D0:B6:A3:4B:F8:35:7D
```

Naikkan versi setiap rilis di `android-twa/app/build.gradle`:

```gradle
versionCode 2      // wajib lebih besar dari rilis sebelumnya
versionName "1.1.0"
```

---

## 1. Prasyarat sekali saja

1. **Akun Google Play Console** — https://play.google.com/console . Biaya registrasi
   sekali bayar USD 25 (kartu kredit/debit). Gunakan akun Google yang mau dipakai
   jadi pemilik aplikasi selamanya (pemilik tidak bisa diganti).
2. **Identitas developer diverifikasi** — setelah bayar, isi verifikasi identitas
   (KTP/paspor + alamat + nomor telepon) di *Settings → Account details*. Ini wajib
   sebelum bisa publish.
3. **Dua langkah verifikasi tambahan (bila diminta):**
   - Verifikasi organisasi (hanya untuk akun berbadan usaha — lewati untuk akun pribadi).
   - Akun pribadi yang dibuat setelah November 2023 wajib menjalankan **closed test
     dengan minimal 12 tester selama 14 hari** sebelum boleh rilis produksi. Kalau
     konsol Anda termasuk kelompok ini, ikuti jalur *Internal/Closed testing* di bagian 7
     dulu, baru production.
4. Pastikan web app **sudah live** dan bisa diakses publik di:
   - `https://www.ecamscanpdf.my.id/app` (halaman start URL TWA)
   - `https://www.ecamscanpdf.my.id/manifest.json`
   - `https://www.ecamscanpdf.my.id/.well-known/assetlinks.json`
   Cek manual ketiga URL itu di browser; kalau salah satu 404, TWA akan membuka
   Chrome Custom Tabs, bukan mode fullscreen aplikasi.

## 2. Siapkan aset listing (sekali saja, bisa diulang)

Kumpulkan sebelum masuk konsol supaya prosesnya tidak berhenti di tengah:

| Aset | Spesifikasi |
| --- | --- |
| Ikon aplikasi | PNG 512×512, 32-bit |
| Feature graphic | PNG/JPG 1024×500 (wajib) |
| Screenshot ponsel | minimal 2, ideal 4–8; PNG/JPG, rasio 16:9 atau 9:16, sisi terpanjang 3840px |
| Deskripsi singkat | maks 80 karakter |
| Deskripsi lengkap | maks 4000 karakter |
| URL kebijakan privasi | **wajib** — halaman publik yang menjelaskan data yang dikumpulkan |

Catatan khusus aplikasi ini:
- Semua pemrosesan (deteksi tepi, crop, OCR, filter) berjalan di browser/perangkat;
  tidak ada gambar yang dikirim ke server. Kalimat itu bagus dipakai di deskripsi
  dan di halaman kebijakan privasi.
- Kalau belum ada halaman kebijakan privasi di web app, buat dulu (mis.
  `/policy`) lalu publish, baru lanjut ke konsol — tanpa URL ini listing tidak
  bisa disimpan sebagai complete.

## 3. Buat aplikasi di Play Console

1. Masuk https://play.google.com/console → **All apps → Create app**.
2. Isi:
   - **App name**: `ECamScanner`
   - **Default language**: Indonesia (atau English — bahasa default listing)
   - **App or game**: App
   - **Free or paid**: Free
3. Klik **Create app** → kamu diarahkan ke halaman *Dashboard* aplikasi baru.
4. Di menu kiri aktifkan yang perlu: **Setup → Advanced settings** tidak perlu
   diubah untuk TWA (tidak ada layanan backend Google yang dipakai).

## 4. Isi semua bagian "Set up your app"

Dashboard menampilkan checklist; semua butir harus hijau (Done) sebelum bisa
membuat rilis production.

### 4.1 Store listing (Policy → Store presence → Store listing, atau lewat dashboard)
- Upload ikon 512, feature graphic 1024×500, dan screenshot.
- Isi deskripsi singkat dan lengkap.
- **App category**: Productivity.
- **Contact details**: email aktif (wajib), telepon dan situs opsional.
- **Privacy policy URL**: tempel URL kebijakan privasi.
- Simpan. Status butir ini berubah *Complete*.

### 4.2 App access (Policy → App access)
- Pilih **All functionality is available** — tidak ada fitur yang dikunci akun/kode.

### 4.3 Ads (Policy → App content)
- Pilih **No ads**.

### 4.4 Content rating questionnaire
- Buka *App content → Content rating → Start questionnaire*.
- Kategori utama: **Productivity/Utility**; jawab tidak ada kekerasan, judi,
  konten dewasa, dsb. Hasil akhir biasanya "Everyone".
- Terima rating yang muncul.

### 4.5 Target audience
- Pilih rentang usia, mis. 13–18, 19+, atau 18+ (pastikan konsisten dengan
  content rating).
- Karena aplikasi tidak secara khusus ditujukan untuk anak, pilih
  **No, this app is not specifically directed at children** — ini mempercepat
  review karena tidak memicu kebijakan Families.

### 4.6 Data safety (App content → Data safety)
Ini bagian yang paling sering salah untuk aplikasi lokal seperti ECamScanner.
Jawab:

1. *Does your app collect or share user data?* → **No** (semua pemrosesan
   gambar/OCR lokal di browser; tidak ada SDK analitik/iklan).
2. *Is data collected encrypted in transit?* → bisa dilewati karena jawab No.
3. *Do you allow users to request that their data is deleted?* → pilih **Yes**
   atau sesuaikan: dokumen tersimpan di IndexedDB perangkat dan bisa dihapus
   lewat tombol "Hapus Semua Dokumen" di dalam aplikasi.

Kalau kelak kamu menambahkan Supabase/Google sign-in aktif di build yang
dirilis, form ini **harus** diisi ulang: user ID/name/email termasuk "data
collected", centang *App activity* dan *Account info* sesuai fokusnya.

### 4.7 News app / COVID / Government apps declaration
- Semua jawab **No** (tidak berlaku untuk aplikasi ini).

### 4.8 Country availability (Distribution)
- Pilih negara; paling mudah centang **Indonesia** dulu, tambah negara lain
   belakangan. Tidak ada harga karena aplikasi gratis.

## 5. Enroll Play App Signing + upload key

1. Saat pertama kali membuat rilis, konsol menawarkan **Play App Signing**.
   Pilih **"Export and upload a key from Java keystore"** atau lebih mudahnya
   **"Use the key generated by Google"** — untuk TWA pilihan mana pun aman,
   karena verifikasi Digital Asset Links memakai **upload key** milikmu,
   bukan signing key Play.
2. Kalau diminta, upload file keystore/JSON kunci sesuai wizard. Keystore lokal:
   `/Users/mac/ecamscanner-keys/android.keystore`, alias `ecamscanner`
   (password ada di `credentials.txt` di folder yang sama).
3. Yang tidak boleh berubah: **upload key**. Selama rilis berikutnya ditandatangani
   keystore yang sama, Play menerimanya dan fingerprint di `assetlinks.json`
   tetap valid.

## 6. Upload AAB rilis pertama

1. Menu **Release → Production** (atau Testing → Internal/Closed dulu, lihat
   bagian 7) → **Create release**.
2. Drag & drop / pilih:
   `android-twa/app/build/outputs/bundle/release/app-release.aab`
3. Setelah upload, konsol menampilkan nama paket `id.my.ecamscanpdf.app`,
   versi 1.0.0 (versionCode 1), dan target SDK 36 — pastikan tidak ada
   peringatan merah (kalau ada, baca pesannya; biasanya soal target SDK minimum
   atau data safety belum lengkap).
4. Isi **Release notes** (terlihat oleh pengguna): ringkas, mis. "Rilis awal:
   scan dokumen, potong otomatis, filter, OCR, dan ekspor PDF."
5. **Rollout** pilih persentase — rilis pertama biasanya 100% (atau mulai dari
   20% bila ingin hati-hati, lalu naikkan bertahap lewat *Manage release →
   Edit rollout*).
6. Klik **Start rollout to Production** (atau *Review release* → *Confirm*).
7. Status rilis berubah *In review*. Review aplikasi pertama umumnya
   **beberapa jam sampai ~7 hari**; kamu akan dapat email saat disetujui atau
   kalau ada alasan penolakan (perbaiki listing/aset, lalu *Re-submit*).

## 7. (Bila diwajibkan) Jalur testing 12 tester / 14 hari

1. **Release → Testing → Closed testing → Create track** (mis. nama "Beta").
2. Buat rilis seperti bagian 6, upload AAB yang sama.
3. Tab **Testers → Add testers**: tambahkan email (buat Google Group berisi
   minimal 12 orang teman/keluarga adalah cara termudah; grup email bisa
   dijadikan list tester).
4. Kirik link opt-in yang muncul ke grup; tester harus join + install build
   dari track itu.
5. Biarkan track aktif 14 hari berturut-turut, lalu tombol produksi akan
   terbuka dan kamu lanjut ke bagian 6.

## 8. Setelah tayang — verifikasi cepat

1. Buka Play Store di Android, cari **ECamScanner** (bisa juga pakai link
   `https://play.google.com/store/apps/details?id=id.my.ecamscanpdf.app`).
2. Install dan buka: aplikasi harus terbuka **fullscreen tanpa address bar**
   (tanda TWA + assetlinks cocok). Kalau muncul address bar Chrome:
   - cek `https://www.ecamscanpdf.my.id/.well-known/assetlinks.json` masih
     bisa diakses (bukan 404/redirect HTML),
   - pastikan fingerprint SHA-256 di file itu sama dengan output
     `keytool -list -v -keystore .../android.keystore -alias ecamscanner`.
3. Uji deep link: buka `https://www.ecamscanpdf.my.id/app` dari browser Android —
   seharusnya menawarkan membuka aplikasi.

## 9. Rilis pembaruan berikutnya (rutin)

1. Ubah `versionCode` (naikkan 1) dan `versionName` di
   `android-twa/app/build.gradle`.
2. Pastikan versi web yang di-deploy sudah live (TWA memuat web terbaru tanpa
   perlu rilis baru — rilis Android hanya perlu kalau ada perubahan ikon,
   nama, versi target SDK, atau assetlinks).
3. `./gradlew bundleRelease` → upload `app-release.aab` lewat
   **Production → Create release** → rollout.

## 10. Pesan error umum dan solusinya

| Pesan | Penyebab / solusi |
| --- | --- |
| `You need to use a different versionCode...` | AAB terupload masih versionCode lama — naikkan `versionCode` lalu rebuild. |
| `Your app has been uploaded with a different certificate` | Upload key tidak cocok — pastikan build memakai keystore `android.keystore` alias `ecamscanner` (cek `keystore.properties`). |
| Review ditolak "Data safety form" | Jawaban data safety tidak konsisten dengan perilaku aplikasi (mis. login Google aktif tapi form bilang tidak mengumpulkan data) — isi ulang sesuai bagian 4.6. |
| Aplikasi terbuka dengan address bar | `.well-known/assetlinks.json` tidak terbaca atau fingerprint beda — lihat bagian 8 butir 2. |
| Upload AAB gagal, file .apk diminta | Pastikan yang diupload `app-release.aab`, bukan APK hasil `assembleRelease`. |
