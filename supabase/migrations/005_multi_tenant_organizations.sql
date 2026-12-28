-- ECamScanner — v3.0 Multi-tenant (Organizations / Workspaces) + Google login
--
-- Jalankan SETELAH 001, 002, dan 004 (003 tidak wajib: sudah tercakup di sini). Aman diulang (idempotent).
--
-- Model:
--   * Tenant = `organizations`. Setiap pengguna Google otomatis mendapat 1 workspace pribadi.
--   * `organization_members` menghubungkan user ↔ organisasi dengan role owner | admin | member.
--   * `documents.org_id` menentukan tenant pemilik dokumen. Semua RLS memakai keanggotaan, bukan lagi
--     `auth.uid() = user_id`. `documents.user_id` tetap ada sebagai pembuat dokumen.
--   * Storage path baru: `{org_id}/pages/...` dan `{org_id}/thumbnails/...`.
--     Path lama `{user_id}/...` tetap bisa dibaca/diubah/dihapus pemiliknya (kompatibilitas data 003).
--
-- Prasyarat Dashboard: Authentication → Providers → Google (aktif) dan URL redirect aplikasi
-- (lihat supabase/README.md). Anonymous Sign-Ins tidak lagi dibutuhkan; pengguna anonim
-- tidak mendapat workspace sehingga tidak bisa sinkron ke cloud.

-- ─── 1. Tabel ────────────────────────────────────────────────────────────────
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text,
  full_name   text,
  avatar_url  text,
  created_at  timestamptz not null default now()
);
create index if not exists profiles_email_idx on public.profiles (lower(email));

create table if not exists public.organizations (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(name) between 1 and 80),
  slug         text not null unique,
  is_personal  boolean not null default false,
  created_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now()
);

create table if not exists public.organization_members (
  org_id      uuid not null references public.organizations(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        text not null default 'member' check (role in ('owner', 'admin', 'member')),
  created_at  timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index if not exists organization_members_user_idx on public.organization_members (user_id);

-- Self-contained: tidak bergantung pada 003 sudah dijalankan.
alter table public.documents
  add column if not exists user_id uuid references auth.users(id) on delete cascade default auth.uid();
alter table public.documents
  alter column user_session set default '';
create index if not exists documents_user_id_idx on public.documents(user_id);

alter table public.documents
  add column if not exists org_id uuid references public.organizations(id) on delete cascade;
create index if not exists documents_org_id_idx on public.documents (org_id);

-- ─── 2. Fungsi pembantu (SECURITY DEFINER agar RLS tidak rekursif) ───────────
create or replace function public.my_org_ids()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select org_id from public.organization_members where user_id = (select auth.uid())
$$;

create or replace function public.has_org_role(p_org uuid, p_roles text[])
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.organization_members
    where org_id = p_org and user_id = (select auth.uid()) and role = any (p_roles)
  )
$$;

-- Pembuat workspace pribadi. Internal: tidak boleh dipanggil dari API.
create or replace function public._create_personal_workspace(p_user uuid, p_display text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_org uuid;
begin
  insert into public.organizations (name, slug, is_personal, created_by)
  values (
    'Workspace ' || left(coalesce(nullif(p_display, ''), 'Pribadi'), 60),
    'u-' || substr(replace(p_user::text, '-', ''), 1, 12),
    true,
    p_user
  )
  on conflict (slug) do nothing
  returning id into v_org;

  if v_org is null then
    select id into v_org from public.organizations
    where slug = 'u-' || substr(replace(p_user::text, '-', ''), 1, 12);
  end if;

  insert into public.organization_members (org_id, user_id, role)
  values (v_org, p_user, 'owner')
  on conflict do nothing;

  return v_org;
end;
$$;
revoke all on function public._create_personal_workspace(uuid, text) from public, anon, authenticated;

-- Trigger: profil + workspace pribadi untuk setiap pengguna non-anonim baru.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text;
begin
  if coalesce(new.is_anonymous, false) then
    return new;
  end if;

  v_name := coalesce(
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'name', ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'Pribadi'
  );

  insert into public.profiles (id, email, full_name, avatar_url)
  values (new.id, new.email, v_name, new.raw_user_meta_data ->> 'avatar_url')
  on conflict (id) do nothing;

  perform public._create_personal_workspace(new.id, v_name);
  return new;
end;
$$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- RPC: pastikan pengguna login punya profil + workspace pribadi (untuk akun lama / trigger gagal).
create or replace function public.ensure_personal_workspace()
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_user auth.users%rowtype;
  v_org  uuid;
  v_name text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select * into v_user from auth.users where id = v_uid;
  if coalesce(v_user.is_anonymous, false) then
    raise exception 'anonymous_not_allowed' using errcode = '42501';
  end if;

  v_name := coalesce(
    nullif(v_user.raw_user_meta_data ->> 'full_name', ''),
    nullif(v_user.raw_user_meta_data ->> 'name', ''),
    nullif(split_part(coalesce(v_user.email, ''), '@', 1), ''),
    'Pribadi'
  );

  insert into public.profiles (id, email, full_name, avatar_url)
  values (v_uid, v_user.email, v_name, v_user.raw_user_meta_data ->> 'avatar_url')
  on conflict (id) do nothing;

  select o.id into v_org
  from public.organizations o
  join public.organization_members m on m.org_id = o.id
  where m.user_id = v_uid and o.is_personal
  limit 1;

  if v_org is null then
    v_org := public._create_personal_workspace(v_uid, v_name);
  end if;
  return v_org;
end;
$$;

-- RPC: buat organisasi baru; pembuat menjadi owner.
create or replace function public.create_organization(p_name text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_org  uuid;
  v_name text := btrim(coalesce(p_name, ''));
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if coalesce((select auth.jwt()) ->> 'is_anonymous', 'false') = 'true' then
    raise exception 'anonymous_not_allowed' using errcode = '42501';
  end if;
  if char_length(v_name) not between 1 and 80 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;

  insert into public.organizations (name, slug, is_personal, created_by)
  values (v_name, 'org-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), false, v_uid)
  returning id into v_org;

  insert into public.organization_members (org_id, user_id, role) values (v_org, v_uid, 'owner');
  return v_org;
end;
$$;

-- RPC: tambah anggota lewat email. Pengguna harus sudah pernah login (punya profil).
create or replace function public.add_member_by_email(p_org uuid, p_email text, p_role text default 'member')
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_target uuid;
begin
  if not public.has_org_role(p_org, array['owner', 'admin']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_role not in ('admin', 'member') then
    raise exception 'invalid_role' using errcode = '22023';
  end if;
  if exists (select 1 from public.organizations where id = p_org and is_personal) then
    raise exception 'personal_workspace' using errcode = '42501';
  end if;

  select id into v_target from public.profiles
  where lower(email) = lower(btrim(coalesce(p_email, '')))
  limit 1;
  if v_target is null then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;

  insert into public.organization_members (org_id, user_id, role)
  values (p_org, v_target, p_role)
  on conflict do nothing;
end;
$$;

-- RPC: daftar anggota + profil (email/nama) untuk satu organisasi yang diikuti pemanggil.
create or replace function public.list_org_members(p_org uuid)
returns table (user_id uuid, role text, email text, full_name text, avatar_url text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select m.user_id, m.role, p.email, p.full_name, p.avatar_url, m.created_at
  from public.organization_members m
  left join public.profiles p on p.id = m.user_id
  where m.org_id = p_org
    and p_org in (select public.my_org_ids())
  order by m.created_at
$$;

-- Hanya pengguna login yang boleh memanggil RPC.
revoke all on function public.my_org_ids()                          from public, anon;
revoke all on function public.has_org_role(uuid, text[])            from public, anon;
revoke all on function public.ensure_personal_workspace()           from public, anon;
revoke all on function public.create_organization(text)             from public, anon;
revoke all on function public.add_member_by_email(uuid, text, text) from public, anon;
revoke all on function public.list_org_members(uuid)                from public, anon;
grant execute on function public.my_org_ids()                          to authenticated;
grant execute on function public.has_org_role(uuid, text[])            to authenticated;
grant execute on function public.ensure_personal_workspace()           to authenticated;
grant execute on function public.create_organization(text)             to authenticated;
grant execute on function public.add_member_by_email(uuid, text, text) to authenticated;
grant execute on function public.list_org_members(uuid)                to authenticated;

-- ─── 3. Backfill pengguna lama (non-anonim) ──────────────────────────────────
do $$
declare
  u record;
begin
  for u in
    select id, email, raw_user_meta_data
    from auth.users
    where coalesce(is_anonymous, false) = false
      and not exists (select 1 from public.organization_members m where m.user_id = auth.users.id)
  loop
    insert into public.profiles (id, email, full_name, avatar_url)
    values (
      u.id, u.email,
      coalesce(nullif(u.raw_user_meta_data ->> 'full_name', ''), nullif(u.raw_user_meta_data ->> 'name', ''), split_part(coalesce(u.email, ''), '@', 1)),
      u.raw_user_meta_data ->> 'avatar_url'
    )
    on conflict (id) do nothing;

    perform public._create_personal_workspace(
      u.id,
      coalesce(nullif(u.raw_user_meta_data ->> 'full_name', ''), nullif(split_part(coalesce(u.email, ''), '@', 1), ''), 'Pribadi')
    );
  end loop;
end $$;

-- Dokumen lama milik pengguna non-anonim → workspace pribadinya.
update public.documents d
set org_id = (
  select m.org_id
  from public.organization_members m
  join public.organizations o on o.id = m.org_id and o.is_personal
  where m.user_id = d.user_id
  limit 1
)
where d.org_id is null and d.user_id is not null;

-- ─── 4. RLS: profiles, organizations, organization_members ───────────────────
alter table public.profiles             enable row level security;
alter table public.organizations        enable row level security;
alter table public.organization_members enable row level security;

drop policy if exists "profiles_select_self_or_shared" on public.profiles;
create policy "profiles_select_self_or_shared"
  on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or id in (
      select m.user_id from public.organization_members m
      where m.org_id in (select public.my_org_ids())
    )
  );

drop policy if exists "orgs_select_member" on public.organizations;
create policy "orgs_select_member"
  on public.organizations for select to authenticated
  using (id in (select public.my_org_ids()));

drop policy if exists "orgs_update_admin" on public.organizations;
create policy "orgs_update_admin"
  on public.organizations for update to authenticated
  using (public.has_org_role(id, array['owner', 'admin']))
  with check (public.has_org_role(id, array['owner', 'admin']));

drop policy if exists "orgs_delete_owner" on public.organizations;
create policy "orgs_delete_owner"
  on public.organizations for delete to authenticated
  using (not is_personal and public.has_org_role(id, array['owner']));

drop policy if exists "members_select_same_org" on public.organization_members;
create policy "members_select_same_org"
  on public.organization_members for select to authenticated
  using (org_id in (select public.my_org_ids()));

-- Tidak ada policy INSERT/UPDATE: anggota hanya ditambah lewat RPC. Owner tidak bisa dihapus lewat API.
drop policy if exists "members_delete_admin_or_self" on public.organization_members;
create policy "members_delete_admin_or_self"
  on public.organization_members for delete to authenticated
  using (
    role <> 'owner'
    and (
      user_id = (select auth.uid())
      or public.has_org_role(org_id, array['owner', 'admin'])
    )
  );

-- ─── 4b. Tutup policy anonim lama dari 001 (aman bila sudah dihapus) ─────────
alter table public.documents      enable row level security;
alter table public.document_pages enable row level security;
drop policy if exists "public_access_documents" on public.documents;
drop policy if exists "anon_all_documents"      on public.documents;
drop policy if exists "public_access_pages"     on public.document_pages;
drop policy if exists "anon_all_pages"          on public.document_pages;
drop policy if exists "public_storage_access"   on storage.objects;
drop policy if exists "anon_storage_all"        on storage.objects;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 52428800, array['image/jpeg', 'image/jpg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = 52428800,
      allowed_mime_types = array['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

-- ─── 5. RLS: documents & document_pages berbasis organisasi ──────────────────
drop policy if exists "users_select_own_documents" on public.documents;
drop policy if exists "users_insert_own_documents" on public.documents;
drop policy if exists "users_update_own_documents" on public.documents;
drop policy if exists "users_delete_own_documents" on public.documents;
drop policy if exists "org_select_documents"       on public.documents;
drop policy if exists "org_insert_documents"       on public.documents;
drop policy if exists "org_update_documents"       on public.documents;
drop policy if exists "org_delete_documents"       on public.documents;

create policy "org_select_documents"
  on public.documents for select to authenticated
  using (org_id in (select public.my_org_ids()));

create policy "org_insert_documents"
  on public.documents for insert to authenticated
  with check (
    org_id in (select public.my_org_ids())
    and user_id = (select auth.uid())
  );

create policy "org_update_documents"
  on public.documents for update to authenticated
  using (org_id in (select public.my_org_ids()))
  with check (org_id in (select public.my_org_ids()));

create policy "org_delete_documents"
  on public.documents for delete to authenticated
  using (
    org_id in (select public.my_org_ids())
    and (user_id = (select auth.uid()) or public.has_org_role(org_id, array['owner', 'admin']))
  );

drop policy if exists "users_select_own_pages" on public.document_pages;
drop policy if exists "users_insert_own_pages" on public.document_pages;
drop policy if exists "users_update_own_pages" on public.document_pages;
drop policy if exists "users_delete_own_pages" on public.document_pages;
drop policy if exists "org_select_pages"       on public.document_pages;
drop policy if exists "org_insert_pages"       on public.document_pages;
drop policy if exists "org_update_pages"       on public.document_pages;
drop policy if exists "org_delete_pages"       on public.document_pages;

create policy "org_select_pages"
  on public.document_pages for select to authenticated
  using (exists (
    select 1 from public.documents d
    where d.id = document_pages.document_id and d.org_id in (select public.my_org_ids())
  ));

create policy "org_insert_pages"
  on public.document_pages for insert to authenticated
  with check (exists (
    select 1 from public.documents d
    where d.id = document_pages.document_id and d.org_id in (select public.my_org_ids())
  ));

create policy "org_update_pages"
  on public.document_pages for update to authenticated
  using (exists (
    select 1 from public.documents d
    where d.id = document_pages.document_id and d.org_id in (select public.my_org_ids())
  ))
  with check (exists (
    select 1 from public.documents d
    where d.id = document_pages.document_id and d.org_id in (select public.my_org_ids())
  ));

create policy "org_delete_pages"
  on public.document_pages for delete to authenticated
  using (exists (
    select 1 from public.documents d
    where d.id = document_pages.document_id
      and d.org_id in (select public.my_org_ids())
      and (d.user_id = (select auth.uid()) or public.has_org_role(d.org_id, array['owner', 'admin']))
  ));

-- ─── 6. RLS: storage.objects (folder pertama = org_id; legacy = user_id) ─────
drop policy if exists "users_select_own_storage_files" on storage.objects;
drop policy if exists "users_insert_own_storage_files" on storage.objects;
drop policy if exists "users_update_own_storage_files" on storage.objects;
drop policy if exists "users_delete_own_storage_files" on storage.objects;
drop policy if exists "org_select_storage_files"       on storage.objects;
drop policy if exists "org_insert_storage_files"       on storage.objects;
drop policy if exists "org_update_storage_files"       on storage.objects;
drop policy if exists "org_delete_storage_files"       on storage.objects;

create policy "org_select_storage_files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'documents'
    and (
      (storage.foldername(name))[1] in (select o::text from public.my_org_ids() o)
      or (storage.foldername(name))[1] = (select auth.uid()::text)
    )
  );

-- Upload baru hanya ke folder organisasi yang diikuti.
create policy "org_insert_storage_files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] in (select o::text from public.my_org_ids() o)
  );

create policy "org_update_storage_files"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'documents'
    and (
      (storage.foldername(name))[1] in (select o::text from public.my_org_ids() o)
      or (storage.foldername(name))[1] = (select auth.uid()::text)
    )
  )
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] in (select o::text from public.my_org_ids() o)
  );

create policy "org_delete_storage_files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'documents'
    and (
      (storage.foldername(name))[1] in (select o::text from public.my_org_ids() o)
      or (storage.foldername(name))[1] = (select auth.uid()::text)
    )
  );
