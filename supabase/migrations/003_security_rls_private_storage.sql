-- ECamScanner — v2.1 Security Hardening Migration
--
-- Tujuan:
-- 1. Mengubah bucket Storage `documents` menjadi PRIVATE (`public = false`).
-- 2. Menambahkan kolom `user_id` (`uuid`, default `auth.uid()`) pada `public.documents`
--    agar terikat secara kriptografis ke sesi Supabase Auth (termasuk Supabase Anonymous Auth).
-- 3. Menghapus seluruh policy terbuka (`anon_all_*` dengan `using (true)`) dan menggantinya
--    dengan policy RLS ketat berbasis `auth.uid() = user_id` pada `documents`,
--    `document_pages`, dan `storage.objects`.
--
-- MENGGANTIKAN (dari 001): policy `anon_all_documents`, `anon_all_pages`, `anon_storage_all`.
-- Ketiganya di-`drop` di bawah. Setelah migrasi ini TIDAK ADA policy untuk role `anon` yang tersisa;
-- semua akses lewat role `authenticated` (termasuk sesi Anonymous Auth) dan dibatasi ke baris milik sendiri.
--
-- CATATAN DATA LAMA: baris `documents` yang dibuat sebelum migrasi ini memiliki `user_id` NULL,
-- sehingga tidak lagi terlihat oleh siapa pun lewat API (bukan bocor, tetapi yatim). Pindahkan
-- manual lewat SQL Editor (role postgres) bila datanya masih diperlukan.
--
-- PENTING (Prasyarat di Supabase Dashboard):
-- Aktifkan Anonymous Sign-Ins di:
--   Authentication → Providers → Anonymous Sign-Ins → Enable
-- Dengan demikian pengguna tetap dapat memakai fitur Cloud Sync tanpa wajib registrasi
-- manual, namun dokumen mereka terisolasi penuh dari pengguna lain.

-- ─── 1. Schema: Tambahkan user_id pada public.documents ──────────────────────

alter table public.documents
  add column if not exists user_id uuid references auth.users(id) on delete cascade default auth.uid();

-- Jadikan user_session opsional untuk kompatibilitas mundur
alter table public.documents
  alter column user_session set default '';

create index if not exists documents_user_id_idx on public.documents(user_id);

-- ─── 2. Kunci RLS Tabel public.documents ─────────────────────────────────────

alter table public.documents enable row level security;

drop policy if exists "public_access_documents"     on public.documents;
drop policy if exists "anon_all_documents"          on public.documents;
drop policy if exists "users_select_own_documents"  on public.documents;
drop policy if exists "users_insert_own_documents"  on public.documents;
drop policy if exists "users_update_own_documents"  on public.documents;
drop policy if exists "users_delete_own_documents"  on public.documents;

-- Catatan: Supabase Anonymous Auth mengeluarkan JWT dengan role `authenticated`
-- dan klaim `sub` = `auth.uid()`. Menggunakan `(select auth.uid())` agar Postgres
-- meng-cache evaluasi per statement (best practice performa RLS Supabase).

create policy "users_select_own_documents"
  on public.documents for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "users_insert_own_documents"
  on public.documents for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "users_update_own_documents"
  on public.documents for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "users_delete_own_documents"
  on public.documents for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- ─── 3. Kunci RLS Tabel public.document_pages ────────────────────────────────

alter table public.document_pages enable row level security;

drop policy if exists "public_access_pages"     on public.document_pages;
drop policy if exists "anon_all_pages"          on public.document_pages;
drop policy if exists "users_select_own_pages"  on public.document_pages;
drop policy if exists "users_insert_own_pages"  on public.document_pages;
drop policy if exists "users_update_own_pages"  on public.document_pages;
drop policy if exists "users_delete_own_pages"  on public.document_pages;

create policy "users_select_own_pages"
  on public.document_pages for select
  to authenticated
  using (
    exists (
      select 1
      from public.documents d
      where d.id = document_pages.document_id
        and d.user_id = (select auth.uid())
    )
  );

create policy "users_insert_own_pages"
  on public.document_pages for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.documents d
      where d.id = document_pages.document_id
        and d.user_id = (select auth.uid())
    )
  );

create policy "users_update_own_pages"
  on public.document_pages for update
  to authenticated
  using (
    exists (
      select 1
      from public.documents d
      where d.id = document_pages.document_id
        and d.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1
      from public.documents d
      where d.id = document_pages.document_id
        and d.user_id = (select auth.uid())
    )
  );

create policy "users_delete_own_pages"
  on public.document_pages for delete
  to authenticated
  using (
    exists (
      select 1
      from public.documents d
      where d.id = document_pages.document_id
        and d.user_id = (select auth.uid())
    )
  );

-- ─── 4. Ubah Bucket Storage "documents" Menjadi PRIVATE ──────────────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'documents',
  'documents',
  false,
  52428800, -- 50MB per file
  array['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public             = false,
      file_size_limit    = 52428800,
      allowed_mime_types = array['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

-- ─── 5. Kunci RLS storage.objects (Path Terisolasi per `{user_id}/...`) ──────
-- Struktur path upload baru:
--   `{user_id}/pages/{document_id}/{page_id}.jpg`
--   `{user_id}/thumbnails/{document_id}.jpg`

drop policy if exists "public_storage_access"          on storage.objects;
drop policy if exists "anon_storage_all"               on storage.objects;
drop policy if exists "users_select_own_storage_files" on storage.objects;
drop policy if exists "users_insert_own_storage_files" on storage.objects;
drop policy if exists "users_update_own_storage_files" on storage.objects;
drop policy if exists "users_delete_own_storage_files" on storage.objects;

create policy "users_select_own_storage_files"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create policy "users_insert_own_storage_files"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create policy "users_update_own_storage_files"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  )
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create policy "users_delete_own_storage_files"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );
