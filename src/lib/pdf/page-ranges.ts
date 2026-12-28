import { PdfToolError } from './errors';

const SEPARATORS = /[,;\s]+/;

/** Parse one token ("3" or "5-7", 1-based) into a 0-based inclusive [start, end]. */
function parseToken(token: string, totalPages: number): [number, number] {
  const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(token);
  if (!m) {
    throw new PdfToolError(`"${token}" bukan nomor halaman yang valid. Contoh yang benar: 1, 3, 5-7.`);
  }
  const start = parseInt(m[1], 10);
  const end = m[2] !== undefined ? parseInt(m[2], 10) : start;
  if (start < 1 || end < 1) {
    throw new PdfToolError('Nomor halaman dimulai dari 1.');
  }
  if (end < start) {
    throw new PdfToolError(`Rentang "${token}" terbalik. Tulis dari angka kecil ke besar, misalnya ${end}-${start}.`);
  }
  if (end > totalPages) {
    throw new PdfToolError(`Halaman ${end} tidak ada. PDF ini hanya memiliki ${totalPages} halaman.`);
  }
  return [start - 1, end - 1];
}

function tokenize(input: string): string[] {
  // Normalize "5 - 7" into "5-7" before splitting on whitespace.
  const normalized = input.replace(/\s*-\s*/g, '-').trim();
  if (!normalized) throw new PdfToolError('Masukkan nomor halaman terlebih dahulu.');
  return normalized.split(SEPARATORS).filter(Boolean);
}

/**
 * Parse "1, 3, 5-7" into unique 0-based indices, in the order typed
 * (duplicates removed). Throws `PdfToolError` with a user-facing message.
 */
export function parsePageRanges(
  input: string,
  totalPages: number,
  options: { sort?: boolean } = {},
): number[] {
  const seen = new Set<number>();
  const result: number[] = [];
  for (const token of tokenize(input)) {
    const [start, end] = parseToken(token, totalPages);
    for (let i = start; i <= end; i++) {
      if (!seen.has(i)) {
        seen.add(i);
        result.push(i);
      }
    }
  }
  return options.sort ? result.sort((a, b) => a - b) : result;
}

/** Parse "1-3, 4-6" into separate 0-based inclusive groups (one per token). */
export function parsePageRangeGroups(input: string, totalPages: number): Array<[number, number]> {
  return tokenize(input).map((t) => parseToken(t, totalPages));
}

/** Format 0-based indices as a compact 1-based string, e.g. [0,2,4,5,6] -> "1, 3, 5-7". */
export function formatPageRanges(indices: Iterable<number>): string {
  const sorted = [...new Set(indices)].sort((a, b) => a - b);
  const parts: string[] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(j > i ? `${sorted[i] + 1}-${sorted[j] + 1}` : `${sorted[i] + 1}`);
    i = j + 1;
  }
  return parts.join(', ');
}
