-- ECamScanner — v2.2 Editable page assets
-- Preserve the raw capture separately from the rendered/cropped page so a
-- document restored from Supabase can be cropped and filtered again.
alter table public.document_pages
  add column if not exists original_image_url text,
  add column if not exists processed_image_url text,
  add column if not exists enhancement_settings_json text;

-- `corners_json` is kept for the source-image CropRegion and was added by v2.0.
-- Existing `image_url` remains populated as the backwards-compatible processed path.
