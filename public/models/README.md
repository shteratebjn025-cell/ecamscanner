# Local AI Models (`/public/models/`)

Folder ini disiapkan untuk model ONNX ringan (misalnya model INT8 berukuran 1–5 MB) pada arsitektur **Hybrid Document Detection** (`onnxruntime-web` WebGPU/WASM + fallback OpenCV.js).

Secara default aplikasi **tidak mengunduh model secara otomatis** dari internet dan `enabled` disetel ke `false` pada `manifest.json` agar kamera langsung berjalan mulus menggunakan OpenCV.js tanpa error 404 di console.

## Cara Mengaktifkan Model Lokal

1. Letakkan file model `.onnx` Anda di folder ini, misalnya:
   `public/models/document-detector-int8.onnx`
2. Ubah `"enabled": true` di `public/models/manifest.json` (sesuaikan `inputWidth`, `inputHeight`, dan `normalization` jika diperlukan):
   - `"normalization"`: `"zero-to-one"` (`[0..1]`), `"imagenet"`, atau `"minus-one-to-one"` (`[-1..1]`)
   - `"task"`: `"auto"` (mendeteksi otomatis output segmentation mask `[1,1,H,W]` / `[1,2,H,W]`, corner heatmap `[1,4,H,W]`, atau koordinat langsung `[1,8]` / `[1,4,2]`), `"segmentation"`, atau `"keypoints"`.
3. Buka halaman `/settings` untuk memantau apakah model berjalan dengan akselerasi **WebGPU** atau **WASM**.
