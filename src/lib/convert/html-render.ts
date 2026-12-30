/**
 * Penata HTML ke PDF yang dipakai Word ke PDF dan HTML ke PDF. Hasilnya dasar: teks (tebal/miring),
 * judul, daftar, tabel, blok kode, dan gambar data-URI. CSS tidak diterapkan.
 */
import { PdfWriter, type Run } from './pdf-writer';

type InlineItem = Run | { image: string };

const HEADING_SIZE: Record<string, number> = { h1: 22, h2: 18, h3: 15, h4: 13, h5: 12, h6: 11 };
const BLOCK_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'table', 'div', 'blockquote', 'pre', 'hr',
  'section', 'article', 'header', 'footer', 'main', 'nav', 'aside', 'figure', 'figcaption', 'form', 'fieldset',
  'address', 'details', 'summary', 'dl', 'dt', 'dd', 'body',
]);
const REMOVE_TAGS = 'script, style, head, noscript, template, iframe, object, embed, svg, canvas, video, audio, link, meta';

function dataUriToBytes(uri: string): { bytes: Uint8Array; mime: string } | null {
  const m = /^data:([^;,]+);base64,([\s\S]+)$/.exec(uri);
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, mime: m[1] };
}

function inline(node: Node, bold: boolean, italic: boolean, out: InlineItem[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = (node.textContent ?? '').replace(/\s+/g, ' ');
    if (text) out.push({ text, bold, italic });
    return;
  }
  if (!(node instanceof Element)) return;
  const tag = node.tagName.toLowerCase();
  if (tag === 'br') { out.push({ text: '\n' }); return; }
  if (tag === 'img') { out.push({ image: node.getAttribute('src') ?? '' }); return; }
  const b = bold || tag === 'strong' || tag === 'b';
  const i = italic || tag === 'em' || tag === 'i';
  node.childNodes.forEach((c) => inline(c, b, i, out));
}

/** Gabungkan teks isi sel/paragraf menjadi run; paragraf berbeda dipisah baris baru. */
function cellRuns(cell: Element): Run[] {
  const runs: Run[] = [];
  const blocks = Array.from(cell.children).filter((c) => BLOCK_TAGS.has(c.tagName.toLowerCase()));
  const sources: Node[] = blocks.length ? blocks : [cell];
  sources.forEach((src, idx) => {
    const items: InlineItem[] = [];
    inline(src, false, false, items);
    if (idx > 0) runs.push({ text: '\n' });
    for (const it of items) if ('text' in it) runs.push(it);
  });
  return runs;
}

async function flushInline(
  w: PdfWriter,
  items: InlineItem[],
  opts: Parameters<PdfWriter['paragraph']>[1],
  stats: RenderStats,
): Promise<void> {
  let buf: Run[] = [];
  const emit = () => {
    // Abaikan paragraf kosong tetapi tetap beri jarak.
    const hasText = buf.some((r) => r.text.trim() !== '');
    if (hasText) w.paragraph(trimRuns(buf), opts);
    buf = [];
  };
  for (const it of items) {
    if ('image' in it) {
      emit();
      const parsed = dataUriToBytes(it.image);
      if (!parsed || !(await w.image(parsed.bytes, parsed.mime))) stats.skippedImages++;
    } else {
      buf.push(it);
    }
  }
  emit();
}

function trimRuns(runs: Run[]): Run[] {
  const out = runs.map((r) => ({ ...r }));
  if (out.length) out[0].text = out[0].text.replace(/^\s+/, '');
  if (out.length) out[out.length - 1].text = out[out.length - 1].text.replace(/\s+$/, '');
  return out;
}

async function renderList(w: PdfWriter, list: Element, depth: number): Promise<void> {
  const ordered = list.tagName.toLowerCase() === 'ol';
  let n = 0;
  for (const li of Array.from(list.children)) {
    if (li.tagName.toLowerCase() !== 'li') continue;
    n++;
    const items: InlineItem[] = [];
    const nested: Element[] = [];
    li.childNodes.forEach((c) => {
      if (c instanceof Element && ['ul', 'ol'].includes(c.tagName.toLowerCase())) nested.push(c);
      else inline(c, false, false, items);
    });
    const runs = trimRuns(items.filter((i): i is Run => 'text' in i));
    w.paragraph(runs, {
      indent: depth * 18,
      marker: ordered ? `${n}.` : '\u2022',
      spaceAfter: 2,
    });
    for (const sub of nested) await renderList(w, sub, depth + 1);
  }
}

function renderTable(w: PdfWriter, table: Element): void {
  const rows: Run[][][] = [];
  table.querySelectorAll('tr').forEach((tr) => {
    const cells: Run[][] = [];
    Array.from(tr.children).forEach((cell) => {
      const tag = cell.tagName.toLowerCase();
      if (tag !== 'td' && tag !== 'th') return;
      const span = Math.max(1, parseInt(cell.getAttribute('colspan') ?? '1', 10) || 1);
      cells.push(cellRuns(cell));
      for (let i = 1; i < span; i++) cells.push([]);
    });
    if (cells.length) rows.push(cells);
  });
  if (!rows.length) return;
  const cols = Math.max(...rows.map((r) => r.length));
  const colWidths = new Array<number>(cols).fill(w.contentWidth / cols);
  w.table(rows, { colWidths, size: 9.5, header: false });
}

export interface RenderStats {
  /** Gambar yang dilewati (alamat web, atau format yang tidak didukung PDF). */
  skippedImages: number;
}

async function renderChildren(w: PdfWriter, parent: Element, stats: RenderStats): Promise<void> {
  let pending: InlineItem[] = [];
  const flush = async () => {
    if (pending.length) await flushInline(w, pending, { spaceAfter: 6 }, stats);
    pending = [];
  };
  for (const node of Array.from(parent.childNodes)) {
    if (node instanceof Element && BLOCK_TAGS.has(node.tagName.toLowerCase())) {
      await flush();
      await renderBlock(w, node, stats);
    } else {
      inline(node, false, false, pending);
    }
  }
  await flush();
}

async function renderBlock(w: PdfWriter, el: Element, stats: RenderStats): Promise<void> {
  const tag = el.tagName.toLowerCase();
  if (tag in HEADING_SIZE) {
    const items: InlineItem[] = [];
    inline(el, true, false, items);
    await flushInline(w, items, { size: HEADING_SIZE[tag], bold: true, spaceBefore: 6, spaceAfter: 6 }, stats);
    return;
  }
  if (tag === 'ul' || tag === 'ol') { await renderList(w, el, 0); return; }
  if (tag === 'table') { renderTable(w, el); return; }
  if (tag === 'hr') { w.paragraph([{ text: ' ' }], { size: 4, spaceAfter: 4 }); return; }
  if (tag === 'pre') {
    const text = (el.textContent ?? '').replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '');
    if (text) w.paragraph([{ text }], { size: 9, spaceAfter: 6, indent: 8 });
    return;
  }
  if (tag === 'p' || tag === 'blockquote' || tag === 'figcaption' || tag === 'summary' || tag === 'dt' || tag === 'dd' || tag === 'address') {
    // Paragraf yang berisi blok di dalamnya (HTML longgar) diperlakukan sebagai wadah.
    if (Array.from(el.children).some((c) => BLOCK_TAGS.has(c.tagName.toLowerCase()))) {
      await renderChildren(w, el, stats);
      return;
    }
    const items: InlineItem[] = [];
    inline(el, false, false, items);
    await flushInline(w, items, { spaceAfter: 6, indent: tag === 'blockquote' || tag === 'dd' ? 24 : 0 }, stats);
    return;
  }
  await renderChildren(w, el, stats);
}

/** Render isi `<body>` ke PdfWriter. */
export async function renderBody(
  w: PdfWriter,
  body: HTMLElement,
  stats: RenderStats,
  signal?: AbortSignal,
  report?: (fraction: number) => void,
): Promise<void> {
  body.querySelectorAll(REMOVE_TAGS).forEach((n) => n.remove());
  const blocks = Array.from(body.childNodes);
  let pending: InlineItem[] = [];
  const flush = async () => {
    if (pending.length) await flushInline(w, pending, { spaceAfter: 6 }, stats);
    pending = [];
  };
  for (let i = 0; i < blocks.length; i++) {
    signal?.throwIfAborted();
    const node = blocks[i];
    if (node instanceof Element && BLOCK_TAGS.has(node.tagName.toLowerCase())) {
      await flush();
      await renderBlock(w, node, stats);
    } else {
      inline(node, false, false, pending);
    }
    if (i % 20 === 0) report?.(i / blocks.length);
  }
  await flush();
}

export function hasRenderableContent(body: HTMLElement): boolean {
  return Boolean(body.textContent?.trim()) || Boolean(body.querySelector('img'));
}
