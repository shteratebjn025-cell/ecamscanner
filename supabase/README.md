# Supabase — migrasi & pemeriksaan keamanan

Cloud sync bersifat **opsional**; aplikasi tetap bekerja penuh secara lokal (IndexedDB) tanpa Supabase.

## Urutan migrasi

Jalankan **berurutan** di SQL Editor (atau `supabase db push`). Jangan lewati dan jangan ulang `001` sendirian.

| File | Isi |
|------|-----|
| `001_initial.sql` | Tabel `documents`, `document_pages`, bucket `documents`. **Berisi policy `anon_all_*` yang terbuka untuk umum. Sudah digantikan oleh 003.** |
| `002_v2_additions.sql` | Kolom OCR (`ocr_status`, `ocr_text`), `corners_json`, `storage_mode`, `tags`. |
| `003_security_rls_private_storage.sql` | **Menghapus** `anon_all_documents`, `anon_all_pages`, `anon_storage_all`. Menambah `documents.user_id`, RLS `auth.uid() = user_id`, bucket Storage private, path `{user_id}/...`. |
| `004_editable_page_assets.sql` | Kolom aset halaman agar dokumen cloud bisa di-crop ulang. |

> Konfirmasi dari pembacaan file: setelah 003 dijalankan tidak ada policy untuk role `anon`, dan semua akses
> memakai role `authenticated` dengan syarat `auth.uid() = user_id`. File SQL saja **tidak membuktikan** keadaan
> database Anda; pakai pemeriksaan di bawah.

## Prasyarat

Aktifkan **Authentication → Providers → Anonymous Sign-Ins**. Tanpa ini aplikasi tidak mendapat sesi
(`POST /auth/v1/signup` gagal) dan sinkronisasi cloud tidak berjalan. Kegagalan itu tidak fatal bagi pemakaian lokal.

## Memeriksa database yang sedang berjalan

Jalankan di SQL Editor. Hasil yang benar:

```sql
-- 1) Tidak boleh ada policy untuk role anon, dan tidak ada yang `using (true)`.
select schemaname, tablename, policyname, roles, cmd, qual
from pg_policies
where (schemaname = 'public' and tablename in ('documents', 'document_pages'))
   or (schemaname = 'storage' and tablename = 'objects')
order by schemaname, tablename, policyname;
-- Harapan: semua `roles` = {authenticated}; tidak ada nama anon_all_documents / anon_all_pages / anon_storage_all.

-- 2) Bucket harus private.
select id, public from storage.buckets where id = 'documents';
-- Harapan: public = false

-- 3) RLS aktif di kedua tabel.
select relname, relrowsecurity from pg_class
where oid in ('public.documents'::regclass, 'public.document_pages'::regclass);
-- Harapan: relrowsecurity = true
```

Uji dari luar (tanpa login), ganti nilai dengan milik proyek Anda. Harapan: `[]` atau 401/403, **bukan** daftar dokumen.

```bash
curl -s "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/documents?select=id&limit=1" \
  -H "apikey: $NEXT_PUBLIC_SUPABASE_ANON_KEY"
```

## Kunci

- `NEXT_PUBLIC_SUPABASE_ANON_KEY` (anon / *publishable*) memang tampil di browser; keamanannya sepenuhnya bergantung pada RLS di atas.
- **Jangan pernah** menaruh `service_role` / `sb_secret_...` di variabel `NEXT_PUBLIC_*` atau di repo.
