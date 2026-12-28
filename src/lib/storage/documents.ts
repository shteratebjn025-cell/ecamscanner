/**
 * Document storage orchestrator — v2.1 (RLS + Anonymous Auth + Private Storage)
 *
 * Default: IndexedDB (offline-first, local).
 * Optional: Supabase sync only when env is configured AND explicitly triggered.
 *
 * Security:
 * - Uses Supabase Auth (`ensureSupabaseUser()` — supports Anonymous Auth seamlessly)
 *   so every cloud row is bound to `user_id = auth.uid()`.
 * - Stores private Storage object paths (`{user_id}/...`) in Postgres and resolves
 *   time-limited Signed URLs (`createSignedUrls` / `createSignedUrl`) when reading.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import { v4 as uuidv4 } from 'uuid';
import type { DocumentRecord, ScannedPage } from '@/types';
import { normalizeFilterId, defaultEnhancementSettings } from '@/types';
import * as localDb from './db';
import {
  uploadPageImage,
  uploadThumbnail,
  resolveSignedUrlsMap,
} from './storage-upload';

export function isSupabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
  return url.length > 0 && key.length > 0 && !url.includes('your-project-id');
}

function getLegacySession(): string {
  if (typeof window === 'undefined') return 'ssr';
  let session = localStorage.getItem('ecam_session');
  if (!session) {
    session = uuidv4();
    localStorage.setItem('ecam_session', session);
  }
  return session;
}

// ─── Save ─────────────────────────────────────────────────────────────────────

/**
 * Save to IndexedDB (always, works 100% offline).
 * Cloud sync only happens if explicitly requested via saveDocumentToCloud().
 */
export async function saveDocumentEverywhere(doc: DocumentRecord): Promise<void> {
  await localDb.saveDocument(doc);
}

/**
 * Explicitly sync a saved document to Supabase (protected by RLS + private Storage).
 */
export async function saveDocumentToCloud(doc: DocumentRecord): Promise<void> {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase belum dikonfigurasi.');
  }
  await syncToSupabase(doc);
}

// ─── Load ─────────────────────────────────────────────────────────────────────

export async function getAllDocumentsEverywhere(): Promise<DocumentRecord[]> {
  // Always read local IndexedDB first (instant + works offline)
  const local = await localDb.getAllDocuments();
  if (local.length > 0) return local;

  // Fallback: fetch authenticated user's documents from Supabase if online & configured
  if (isSupabaseConfigured() && (typeof navigator === 'undefined' || navigator.onLine)) {
    try {
      return await fetchFromSupabase();
    } catch (err) {
      console.warn('[Supabase] Fetch gagal:', err);
    }
  }
  return [];
}

// ─── Re-export local operations ───────────────────────────────────────────────

export {
  deleteDocument,
  getDocument,
  getStorageEstimate,
  renameDocument,
  updateDocumentOcr,
} from './db';

// ─── Supabase sync (RLS `auth.uid() = user_id` + Private Storage paths) ──────

async function syncToSupabase(doc: DocumentRecord): Promise<void> {
  const { getSupabaseClient, ensureSupabaseUser } = await import('@/lib/supabase/client');
  const user    = await ensureSupabaseUser();
  const sb      = getSupabaseClient() as any;
  const session = getLegacySession();

  // Store private Storage object path (NOT a public URL) in `thumbnail_url`
  let thumbnailPath: string | null = null;
  if (doc.thumbnail?.startsWith('data:')) {
    try {
      thumbnailPath = await uploadThumbnail(doc.id, doc.thumbnail);
    } catch {
      thumbnailPath = null;
    }
  } else if (doc.thumbnail) {
    thumbnailPath = doc.thumbnail;
  }

  const { error: docErr } = await sb.from('documents').upsert({
    id:            doc.id,
    user_id:       user.id,
    user_session:  session,
    name:          doc.name,
    page_count:    doc.pageCount,
    thumbnail_url: thumbnailPath,
    storage_mode:  'cloud',
    updated_at:    new Date().toISOString(),
  });
  if (docErr) throw docErr;

  for (let i = 0; i < doc.pages.length; i++) {
    const page = doc.pages[i];
    let imagePathOrData = page.processedDataUrl;

    if (page.processedDataUrl.startsWith('data:')) {
      const uploadedPath = await uploadPageImage(doc.id, page.id, page.processedDataUrl);
      imagePathOrData = uploadedPath;
    }

    const { error: pageErr } = await sb.from('document_pages').upsert({
      id:          page.id,
      document_id: doc.id,
      page_index:  i,
      image_url:   imagePathOrData,
      filter:      page.filter,
      rotation:    page.rotation,
      width:       page.width,
      height:      page.height,
      ocr_status:  page.ocrStatus ?? 'not-started',
      ocr_text:    page.ocrText   ?? '',
    });
    if (pageErr) throw pageErr;
  }
}

async function fetchFromSupabase(): Promise<DocumentRecord[]> {
  const { getSupabaseClient, ensureSupabaseUser } = await import('@/lib/supabase/client');
  const user = await ensureSupabaseUser();
  const sb   = getSupabaseClient() as any;

  // RLS enforces `auth.uid() = user_id`; explicit filter matches index `documents_user_id_idx`
  const { data, error } = await sb
    .from('documents')
    .select('*, document_pages(*)')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });

  if (error) throw error;
  if (!data || (data as any[]).length === 0) return [];

  const rows = data as any[];

  // Collect all private Storage paths across thumbnails & pages and sign them in 1 batch
  const rawPaths: Array<string | null | undefined> = [];
  for (const d of rows) {
    rawPaths.push(d.thumbnail_url);
    for (const p of (d.document_pages ?? []) as any[]) {
      rawPaths.push(p.image_url);
    }
  }

  const signedMap = await resolveSignedUrlsMap(rawPaths);

  return rows.map((d: any): DocumentRecord => {
    const signedThumb = d.thumbnail_url
      ? (signedMap.get(d.thumbnail_url) ?? '')
      : '';

    return {
      id:        d.id,
      name:      d.name,
      createdAt: new Date(d.created_at).getTime(),
      updatedAt: new Date(d.updated_at).getTime(),
      pageCount: d.page_count,
      thumbnail: signedThumb,
      pages: ((d.document_pages ?? []) as any[])
        .sort((a: any, b: any) => a.page_index - b.page_index)
        .map((p: any): ScannedPage => {
          const signedImg = p.image_url
            ? (signedMap.get(p.image_url) ?? '')
            : '';
          return {
            id:                  p.id,
            originalDataUrl:     signedImg,
            processedDataUrl:    signedImg,
            cropRegion:          null,
            filter:              normalizeFilterId(p.filter ?? 'auto'),
            enhancementSettings: defaultEnhancementSettings(),
            rotation:            (p.rotation ?? 0) as 0 | 90 | 180 | 270,
            width:               p.width  ?? 0,
            height:              p.height ?? 0,
            ocrStatus:           p.ocr_status ?? 'not-started',
            ocrText:             p.ocr_text   ?? '',
          };
        }),
    };
  });
}
