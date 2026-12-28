/**
 * Upload & akses private image pada Supabase Storage (`documents` bucket).
 *
 * Keamanan (v2.1):
 * - Bucket `documents` bersifat PRIVATE (`public = false`).
 * - Seluruh path file diprefiks dengan `{org_id}/...` agar sesuai dengan policy RLS
 *   `storage.objects` (folder pertama harus org yang diikuti pengguna; lihat migrasi 005).
 * - Pembacaan file selalu menggunakan Signed URL (`createSignedUrl` / `createSignedUrls`)
 *   berdurasi terbatas, bukan URL publik permanen.
 */

const DOCUMENTS_BUCKET = 'documents';
const DEFAULT_SIGNED_URL_TTL_SEC = 60 * 60; // 1 jam

/**
 * Ekstrak storage object path bersih dari nilai yang tersimpan di database.
 * Mendukung path relatif baru (`{userId}/pages/...`) maupun URL publik/sign lama.
 * Mengembalikan `null` jika input adalah `data:` atau `blob:` URL lokal.
 */
export function extractStorageObjectPath(
  pathOrUrl: string | null | undefined,
  bucket = DOCUMENTS_BUCKET,
): string | null {
  if (!pathOrUrl) return null;
  const trimmed = pathOrUrl.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return null;
  }

  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    return trimmed.replace(/^\/+/, '');
  }

  // Tangani URL legacy `/storage/v1/object/public/<bucket>/<path>` atau `/sign/<bucket>/<path>`
  try {
    const parsed = new URL(trimmed);
    const prefixes = [
      `/storage/v1/object/public/${bucket}/`,
      `/storage/v1/object/sign/${bucket}/`,
      `/storage/v1/object/authenticated/${bucket}/`,
    ];
    for (const prefix of prefixes) {
      const idx = parsed.pathname.indexOf(prefix);
      if (idx !== -1) {
        return decodeURIComponent(parsed.pathname.slice(idx + prefix.length));
      }
    }
  } catch {
    return null;
  }

  return null;
}

async function requireActiveOrgId(): Promise<string> {
  const { requireActiveOrgId: fn } = await import('@/lib/tenant/organizations');
  return fn();
}

export async function uploadPageImage(
  documentId: string,
  pageId: string,
  dataUrl: string,
  variant: 'original' | 'processed' = 'processed',
): Promise<string> {
  const { getSupabaseClient } = await import('@/lib/supabase/client');
  const orgId    = await requireActiveOrgId();
  const supabase = getSupabaseClient();

  const blob = dataUrlToBlob(dataUrl);
  const path = `${orgId}/pages/${documentId}/${pageId}-${variant}.jpg`;

  const { error } = await supabase.storage
    .from(DOCUMENTS_BUCKET)
    .upload(path, blob, { contentType: 'image/jpeg', upsert: true });

  if (error) throw error;
  return path;
}

export async function uploadThumbnail(
  documentId: string,
  dataUrl: string,
): Promise<string> {
  const { getSupabaseClient } = await import('@/lib/supabase/client');
  const orgId    = await requireActiveOrgId();
  const supabase = getSupabaseClient();

  const blob = dataUrlToBlob(dataUrl);
  const path = `${orgId}/thumbnails/${documentId}.jpg`;

  const { error } = await supabase.storage
    .from(DOCUMENTS_BUCKET)
    .upload(path, blob, { contentType: 'image/jpeg', upsert: true });

  if (error) throw error;
  return path;
}

/**
 * Buat Signed URL sementara untuk membaca 1 file dari bucket private.
 */
export async function createPrivateSignedUrl(
  pathOrUrl: string,
  expiresInSec = DEFAULT_SIGNED_URL_TTL_SEC,
  bucket = DOCUMENTS_BUCKET,
): Promise<string> {
  if (!pathOrUrl || pathOrUrl.startsWith('data:') || pathOrUrl.startsWith('blob:')) {
    return pathOrUrl;
  }

  const objectPath = extractStorageObjectPath(pathOrUrl, bucket);
  if (!objectPath) return pathOrUrl;

  const { getSupabaseClient, ensureSupabaseUser } = await import('@/lib/supabase/client');
  await ensureSupabaseUser();
  const supabase = getSupabaseClient();

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(objectPath, expiresInSec);

  if (error || !data?.signedUrl) {
    throw error ?? new Error(`Gagal membuat Signed URL untuk ${objectPath}`);
  }

  return data.signedUrl;
}

/**
 * Buat Signed URL secara batch (1 request untuk banyak halaman/thumbnail)
 * agar pemuatan dokumen multi-halaman tetap cepat.
 */
export async function resolveSignedUrlsMap(
  rawValues: Array<string | null | undefined>,
  expiresInSec = DEFAULT_SIGNED_URL_TTL_SEC,
  bucket = DOCUMENTS_BUCKET,
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const objectPathsToSign = new Set<string>();
  const rawToObjectPath   = new Map<string, string>();

  for (const val of rawValues) {
    if (!val) continue;
    if (val.startsWith('data:') || val.startsWith('blob:')) {
      result.set(val, val);
      continue;
    }
    const objPath = extractStorageObjectPath(val, bucket);
    if (objPath) {
      objectPathsToSign.add(objPath);
      rawToObjectPath.set(val, objPath);
    } else {
      result.set(val, val);
    }
  }

  if (objectPathsToSign.size === 0) {
    return result;
  }

  const { getSupabaseClient, ensureSupabaseUser } = await import('@/lib/supabase/client');
  await ensureSupabaseUser();
  const supabase = getSupabaseClient();

  const pathsArray = Array.from(objectPathsToSign);
  const signedByPath = new Map<string, string>();

  // Batch createSignedUrls (fallback ke per-item createSignedUrl jika batch gagal sebagian)
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrls(pathsArray, expiresInSec);

  if (!error && Array.isArray(data)) {
    for (const entry of data) {
      if (entry.path && entry.signedUrl) {
        signedByPath.set(entry.path, entry.signedUrl);
      }
    }
  } else {
    await Promise.all(
      pathsArray.map(async (p) => {
        try {
          const { data: single } = await supabase.storage
            .from(bucket)
            .createSignedUrl(p, expiresInSec);
          if (single?.signedUrl) signedByPath.set(p, single.signedUrl);
        } catch {
          // Biarkan kosong jika objek tidak ditemukan
        }
      }),
    );
  }

  for (const [rawVal, objPath] of rawToObjectPath.entries()) {
    const signed = signedByPath.get(objPath);
    if (signed) {
      result.set(rawVal, signed);
    }
  }

  return result;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const arr  = dataUrl.split(',');
  const mime = arr[0].match(/:(.*?);/)![1];
  const bstr = atob(arr[1]);
  const n    = bstr.length;
  const u8   = new Uint8Array(n);
  for (let i = 0; i < n; i++) u8[i] = bstr.charCodeAt(i);
  return new Blob([u8], { type: mime });
}
