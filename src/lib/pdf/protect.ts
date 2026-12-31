/**
 * Enkripsi PDF AES-256 (Standard Security Handler Rev 6, PDF 2.0 / ISO 32000-2).
 * Murni browser tanpa WASM, menggunakan Web Crypto SubtleCrypto.
 *
 * Hak akses (permissions): dokumen selalu bisa dibuka untuk dibaca.
 * Pembatasan cetak, salin, dll. disimpan di /P sesuai pilihan pengguna.
 *
 * CATATAN KEAMANAN: Enkripsi PDF AES-256 Rev-6 sudah cukup kuat secara kriptografi,
 * tapi kekuatan sesungguhnya bergantung pada kekuatan kata sandi. Kata sandi pendek
 * atau umum bisa di-brute-force oleh alat khusus (Hashcat dll.). Ini sama dengan
 * semua implementasi enkripsi PDF, termasuk Acrobat.
 */

import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { PdfToolError } from './errors';

export type ProtectPermissions = {
  print: boolean;
  modify: boolean;
  copy: boolean;
  annotate: boolean;
};

export const DEFAULT_PERMISSIONS: ProtectPermissions = {
  print: false, modify: false, copy: false, annotate: false,
};

export const FULL_PERMISSIONS: ProtectPermissions = {
  print: true, modify: true, copy: true, annotate: true,
};

export interface ProtectOptions {
  userPassword: string;
  ownerPassword: string;
  permissions: ProtectPermissions;
}

export interface UnlockOptions {
  password: string;
}

// ─── Bit flags /P (PDF Spec Table 22) ────────────────────────────────────────
// Bit 3–6 reserved, bit 7+ = feature bits. We use 32-bit integer.
// Bit positions are 1-based in spec, 0-based in JS.
// Always set bits 7 and 8 (reserved to be 1 in Rev4+).
function buildPermissionFlags(p: ProtectPermissions): number {
  let flags = -3904; // 0xFFFFF0C0 — all bits 1 except the ones we control (bits 2-6, 9, 10, 11)
  // Bit 2 (0-indexed 1): Print — always OFF for restricted
  // Bit 3 (0-indexed 2): Modify — always OFF
  // Bit 4 (0-indexed 3): Copy — always OFF
  // Bit 5 (0-indexed 4): Annotations/Forms — always OFF
  // Start from "all restricted"
  flags = -3904; // 0b...11110000 11000000 (see spec bit 2-5 = 0, 10-11 = 0)
  if (p.print)    flags |= (1 << 2);   // bit 3 (1-indexed)
  if (p.modify)   flags |= (1 << 3);   // bit 4
  if (p.copy)     flags |= (1 << 4);   // bit 5
  if (p.annotate) flags |= (1 << 5);   // bit 6
  // Bit 10 (high-quality print) follows bit 3 (print)
  if (p.print)    flags |= (1 << 11);  // bit 12
  return flags;
}

// ─── Web Crypto helpers ───────────────────────────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const subtle = crypto.subtle as any;

function ensureArrayBuffer(data: Uint8Array): ArrayBuffer {
  // Selalu buat salinan bersih agar tidak terikat ke buffer induk yang lebih besar.
  const ab = new ArrayBuffer(data.byteLength);
  new Uint8Array(ab).set(data);
  return ab;
}
function sha256(data: Uint8Array): Promise<Uint8Array> {
  return subtle.digest('SHA-256', ensureArrayBuffer(data) as ArrayBuffer).then((b: ArrayBuffer) => new Uint8Array(b));
}

function sha384(data: Uint8Array): Promise<Uint8Array> {
  return subtle.digest('SHA-384', ensureArrayBuffer(data) as ArrayBuffer).then((b: ArrayBuffer) => new Uint8Array(b));
}

function sha512(data: Uint8Array): Promise<Uint8Array> {
  return subtle.digest('SHA-512', ensureArrayBuffer(data) as ArrayBuffer).then((b: ArrayBuffer) => new Uint8Array(b));
}

async function aesCbc(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await subtle.importKey('raw', ensureArrayBuffer(key), { name: 'AES-CBC', length: key.length * 8 }, false, ['encrypt']);
  const raw = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: iv }, k, ensureArrayBuffer(data) as ArrayBuffer));
  // Jika data sudah multiple-of-16, buang 1 blok padding PKCS7 yang selalu ditambah WebCrypto.
  // Caller (algorithm2B) meneruskan k1 yang sudah multiple-of-16 dan butuh output tanpa padding.
  // encryptData dan aesEcbBlock butuh padding dibuang oleh caller (encryptData tidak butuh strip,
  // aesEcbBlock sudah slice(0,16)).
  return raw;
}


/** AES-256-ECB block satu blok 16 byte (via CBC dengan IV=0). */
async function aesEcbBlock(key: Uint8Array, block: Uint8Array): Promise<Uint8Array> {
  const result = await aesCbc(key, new Uint8Array(16), block);
  return result.slice(0, 16); // CBC menghasilkan 32 byte (16 input + 16 padding)
}

function concat(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) { out.set(a, offset); offset += a.length; }
  return out;
}

function passwordToBytes(password: string): Uint8Array {
  // PDF 2.0: password di-encode sebagai UTF-8, dipotong di 127 byte.
  const bytes = new TextEncoder().encode(password);
  return bytes.slice(0, 127);
}

/** Algoritma 2.B (PDF 2.0): iterasi hash untuk menghasilkan kunci.
 *  Sesuai PDF spec ISO 32000-2 Section 7.6.4.3.4 dan implementasi pdf.js PDF20._hash.
 *  KUNCI: menggunakan AES-128-CBC (ECB-mode via k[0..15] sebagai key, k[16..31] sebagai IV),
 *  bukan AES-256-CBC. Ini yang membuat hash kompatibel dengan pdf.js.
 */
async function algorithm2B(input: Uint8Array, password: Uint8Array, userKeyBytes: Uint8Array): Promise<Uint8Array> {
  // K0 = sha256(input) sesuai pdf.js PDF20._hash. Input sudah mengandung password+salt.
  let K = await sha256(input);
  let i = 0;
  let lastE = new Uint8Array([0]);
  while (i < 64 || lastE[lastE.length - 1] > i - 32) {
    const combined = concat(password, K, userKeyBytes);
    // Replikasi 64 kali: k1 = combined × 64
    const k1 = new Uint8Array(combined.length * 64);
    for (let j = 0; j < 64; j++) k1.set(combined, j * combined.length);
    // AES-128-CBC: key = K[0..15], iv = K[16..31]
    // pdf.js: cipher.encrypt(k1, k[16..32]) — ini adalah AES-128-CBC dengan iv dari k[16..32]
    // WebCrypto AES-CBC menambah 16 byte PKCS7 padding. pdf.js tidak memakai padding.
    // k1 sudah multiple of 16 (combined.length × 64), jadi buang 16 byte terakhir.
    const E_padded = await aesCbc(K.slice(0, 16), K.slice(16, 32), k1);
    const E = E_padded.slice(0, E_padded.length - 16);
    lastE = new Uint8Array(E);
    // Pilih hash berdasarkan sum(E[0..15]) % 3
    const remainder = E.slice(0, 16).reduce((a, b) => a + b, 0) % 3;
    if (remainder === 0) K = await sha256(E);
    else if (remainder === 1) K = await sha384(E);
    else K = await sha512(E);
    i++;
  }
  return K.slice(0, 32);
}

// ─── Rev 6 key computation ─────────────────────────────────────────────────────
/** Hitung U (48 byte) dan UE (32 byte) untuk user password. */
async function computeUandUE(userPw: Uint8Array, fileEncKey: Uint8Array): Promise<{ U: Uint8Array; UE: Uint8Array }> {
  // userVSalt = validation salt (digunakan untuk hitung U[0..31])
  // userKSalt = key salt (digunakan untuk hitung UE)
  const userVSalt = crypto.getRandomValues(new Uint8Array(8));
  const userKSalt = crypto.getRandomValues(new Uint8Array(8));
  // U[0..31] = H(pwd, concat(pwd, userVSalt), []) -- sesuai pdf.js checkUserPassword
  const userHash = await algorithm2B(concat(userPw, userVSalt), userPw, new Uint8Array(0));
  // U = userHash(32) + userVSalt(8) + userKSalt(8) = 48 bytes
  const U = concat(userHash, userVSalt, userKSalt);
  // UE: kunci intermediat = H(pwd, concat(pwd, userKSalt), [])
  const intermediateKey = await algorithm2B(concat(userPw, userKSalt), userPw, new Uint8Array(0));
  // UE = AES-256-CBC(intermediateKey, IV=0, fileEncKey)
  const UE_padded = await aesCbc(intermediateKey, new Uint8Array(16), fileEncKey);
  const UE = UE_padded.slice(0, 32);
  return { U, UE };
}

/** Hitung O (48 byte) dan OE (32 byte) untuk owner password. */
async function computeOandOE(ownerPw: Uint8Array, U: Uint8Array, fileEncKey: Uint8Array): Promise<{ O: Uint8Array; OE: Uint8Array }> {
  const ownerVSalt = crypto.getRandomValues(new Uint8Array(8));
  const ownerKSalt = crypto.getRandomValues(new Uint8Array(8));
  const uFirst48 = U.slice(0, 48);
  // O[0..31] = H(ownerPw, concat(ownerPw, ownerVSalt, U[0..47]), U[0..47])
  const ownerHash = await algorithm2B(concat(ownerPw, ownerVSalt, uFirst48), ownerPw, uFirst48);
  const O = concat(ownerHash, ownerVSalt, ownerKSalt);
  // OE: H(ownerPw, concat(ownerPw, ownerKSalt, U[0..47]), U[0..47])
  const intermediateKey = await algorithm2B(concat(ownerPw, ownerKSalt, uFirst48), ownerPw, uFirst48);
  const OE_padded = await aesCbc(intermediateKey, new Uint8Array(16), fileEncKey);
  const OE = OE_padded.slice(0, 32);
  return { O, OE };
}

/** Hitung Perms (16 byte). */
async function computePerms(permFlags: number, encryptMetadata: boolean, fileEncKey: Uint8Array): Promise<Uint8Array> {
  const perms = new Uint8Array(16);
  const view = new DataView(perms.buffer);
  view.setInt32(0, permFlags, true); // Little-endian
  perms[4] = 0xFF; perms[5] = 0xFF; perms[6] = 0xFF; perms[7] = 0xFF;
  perms[8] = encryptMetadata ? 0x54 : 0x46; // 'T' atau 'F'
  perms[9] = 0x61; perms[10] = 0x64; perms[11] = 0x62; // 'adb'
  crypto.getRandomValues(perms.slice(12));
  const encrypted = await aesEcbBlock(fileEncKey, perms);
  return encrypted;
}

// ─── Enkripsi stream dan string ────────────────────────────────────────────────
/** Enkripsi data dengan AES-256-CBC. IV acak 16 byte diprefiks ke output. */
async function encryptData(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(16));
  const encrypted = await aesCbc(key, iv, data);
  return concat(iv, encrypted);
}

// ─── Dekode string hex/literal dari dict ──────────────────────────────────────

function toHexString(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
}

// ─── Enkripsi seluruh dokumen ──────────────────────────────────────────────────

/**
 * Enkripsi semua stream contents dalam PDF output (bytes mentah).
 * Scan binary untuk pola "stream\r\n" / "stream\n", ambil content sampai "endstream",
 * enkripsi dengan AES-256-CBC + IV acak 16 byte (prefix), perbarui /Length.
 */
async function encryptPdfStreams(pdfBytes: Uint8Array, fileEncKey: Uint8Array): Promise<Uint8Array> {
  // Kita perlu bekerja dengan bytes mentah, bukan string, karena PDF bisa mengandung data biner.
  const enc = new TextEncoder();
  const dec = new TextDecoder('latin1');
  let pos = 0;
  const parts: Uint8Array[] = [];

  const STREAM_MARKER_NL = enc.encode('stream\n');
  const STREAM_MARKER_CRNL = enc.encode('stream\r\n');
  const END_MARKER = enc.encode('endstream');

  function findBytes(haystack: Uint8Array, needle: Uint8Array, from: number): number {
    outer: for (let i = from; i <= haystack.length - needle.length; i++) {
      for (let j = 0; j < needle.length; j++) {
        if (haystack[i + j] !== needle[j]) continue outer;
      }
      return i;
    }
    return -1;
  }

  while (pos < pdfBytes.length) {
    // Cari penanda "stream\n" atau "stream\r\n"
    const idx1 = findBytes(pdfBytes, STREAM_MARKER_NL, pos);
    const idx2 = findBytes(pdfBytes, STREAM_MARKER_CRNL, pos);
    let streamIdx = -1;
    let headerLen = 0;
    if (idx1 !== -1 && (idx2 === -1 || idx1 < idx2)) { streamIdx = idx1; headerLen = STREAM_MARKER_NL.length; }
    else if (idx2 !== -1) { streamIdx = idx2; headerLen = STREAM_MARKER_CRNL.length; }
    if (streamIdx === -1) { parts.push(pdfBytes.slice(pos)); break; }

    // Periksa apakah ini bukan teks biasa (harus didahului karakter whitespace/newline)
    const charBefore = streamIdx > 0 ? pdfBytes[streamIdx - 1] : 10;
    if (charBefore !== 10 && charBefore !== 13 && charBefore !== 32) {
      parts.push(pdfBytes.slice(pos, streamIdx + 1));
      pos = streamIdx + 1;
      continue;
    }

    const contentStart = streamIdx + headerLen;
    const endIdx = findBytes(pdfBytes, END_MARKER, contentStart);
    if (endIdx === -1) { parts.push(pdfBytes.slice(pos)); break; }

    // Ambil header dict sebagai string untuk cek apakah ini stream yang bisa dienkripsi
    const beforeStream = dec.decode(pdfBytes.slice(Math.max(0, streamIdx - 400), streamIdx));
    const isXRef = beforeStream.includes('/XRef') || beforeStream.includes('/ObjStm');
    const hasCrypt = beforeStream.includes('/Crypt');
    const isEncryptObj = beforeStream.includes('/Standard') && beforeStream.includes('/Filter');
    const contentLen = endIdx - contentStart;

    // Jangan enkripsi: xref stream, object stream, crypt filter, dict enkripsi, atau stream kosong
    if (isXRef || hasCrypt || isEncryptObj || contentLen === 0) {
      parts.push(pdfBytes.slice(pos, endIdx + END_MARKER.length));
      pos = endIdx + END_MARKER.length;
      continue;
    }

    const plainContent = pdfBytes.slice(contentStart, endIdx);
    const encContent = await encryptData(fileEncKey, plainContent);

    // Perbarui /Length di header dict (cari /Length terdekat sebelum "stream")
    const headerStr = dec.decode(pdfBytes.slice(Math.max(0, streamIdx - 400), streamIdx));
    const lengthMatch = headerStr.match(/\/Length\s+(\d+)\s*$/);

    // Bagian sebelum stream
    let beforePart = pdfBytes.slice(pos, streamIdx);
    if (lengthMatch) {
      // Ganti nilai /Length dengan panjang baru
      const beforeStr = dec.decode(beforePart);
      const newBeforeStr = beforeStr.replace(
        new RegExp('\/Length\\s+' + lengthMatch[1] + '(?=\\s)'),
        `/Length ${encContent.length}`,
      );
      beforePart = enc.encode(newBeforeStr);
    }

    parts.push(beforePart);
    parts.push(pdfBytes.slice(streamIdx, streamIdx + headerLen)); // "stream\n" atau "stream\r\n"
    parts.push(encContent);
    // endstream dengan newline sebelumnya jika ada
    const endNewline = endIdx > 0 && (pdfBytes[endIdx - 1] === 10 || pdfBytes[endIdx - 1] === 13) ? [] : [enc.encode('\n')];
    parts.push(...endNewline, END_MARKER);
    pos = endIdx + END_MARKER.length;
  }

  // Gabung semua bagian
  const totalLen = parts.reduce((s, p) => s + p.length, 0);
  const result = new Uint8Array(totalLen);
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
}

/**
 * Enkripsi PDF dengan AES-256 (Rev 6). Menggunakan Web Crypto, tanpa WASM.
 * Mengembalikan bytes PDF yang sudah terenkripsi.
 */
export async function protectPdf(
  pdfBytes: Uint8Array,
  options: ProtectOptions,
): Promise<Uint8Array> {
  if (!options.userPassword && !options.ownerPassword) {
    throw new PdfToolError('Masukkan minimal satu kata sandi (pengguna atau pemilik).');
  }
  if (options.userPassword.length > 127 || options.ownerPassword.length > 127) {
    throw new PdfToolError('Kata sandi terlalu panjang. Maksimal 127 karakter.');
  }

  const userPw = passwordToBytes(options.userPassword);
  const ownerPw = passwordToBytes(options.ownerPassword || options.userPassword);
  const permFlags = buildPermissionFlags(options.permissions);

  // 1. Muat dokumen dan kumpulkan file ID
  const doc = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  const ctx = doc.context;

  // 2. Buat file encryption key (32 byte acak)
  const fileEncKey = crypto.getRandomValues(new Uint8Array(32));

  // 3. Hitung U, UE, O, OE, Perms
  const { U, UE } = await computeUandUE(userPw, fileEncKey);
  const { O, OE } = await computeOandOE(ownerPw, U, fileEncKey);
  const Perms = await computePerms(permFlags, true, fileEncKey);

  // 4. Simpan dulu dengan pdf-lib untuk mendapatkan PDF mentah yang valid
  const savedBytes = await doc.save({ useObjectStreams: false });

  // 5. Enkripsi setiap stream contents di output PDF (post-processing).
  //    Ini sesuai PDF spec 7.6: stream content dienkripsi di level byte,
  //    tanpa mengubah /Filter — viewer mendekripsi sebelum menerapkan filter.
  const savedEncrypted = await encryptPdfStreams(savedBytes, fileEncKey);

  // 6. Bangun /Encrypt dict dan tambahkan sebagai teks ke output bytes
  const encDictText = [
    `<< /Filter /Standard`,
    `/V 5`,
    `/R 6`,
    `/Length 256`,
    `/P ${permFlags}`,
    `/EncryptMetadata true`,
    `/CF << /StdCF << /AuthEvent /DocOpen /CFM /AESV3 /Length 32 >> >>`,
    `/StmF /StdCF`,
    `/StrF /StdCF`,
    `/U <${toHexString(U)}>`,
    `/UE <${toHexString(UE)}>`,
    `/O <${toHexString(O)}>`,
    `/OE <${toHexString(OE)}>`,
    `/Perms <${toHexString(Perms)}>`,
    `>>`,
  ].join('\n');

  // Hitung nomor objek berikutnya
  let maxObjNum = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (ref.objectNumber > maxObjNum) maxObjNum = ref.objectNumber;
  }
  const encObjNum = maxObjNum + 1;

  // Bangun string objek
  const encObjStr = `${encObjNum} 0 obj\n${encDictText}\nendobj\n`;

  // 7. Post-patch: tambahkan objek /Encrypt dan ubah trailer
  const decoder = new TextDecoder('latin1');
  const encoder = new TextEncoder();
  const rawStr = decoder.decode(savedEncrypted);

  // Cari posisi trailer terakhir
  const trailerIdx = rawStr.lastIndexOf('trailer');
  const dictStart = rawStr.indexOf('<<', trailerIdx);
  const dictEnd = rawStr.indexOf('>>', dictStart) + 2;

  // Update /Size dan tambahkan /Encrypt ke trailer
  let trailerDict = rawStr.slice(dictStart, dictEnd);
  trailerDict = trailerDict.replace(/\/Size\s+\d+/, `/Size ${encObjNum + 1}`);
  // Hapus >> terakhir, tambahkan /Encrypt, tutup kembali
  trailerDict = trailerDict.replace(/>>\s*$/, `/Encrypt ${encObjNum} 0 R\n>>`);

  // Susun ulang: bagian sampai trailer + objek baru + trailer baru + startxref baru
  const beforeStartxref = rawStr.slice(0, rawStr.lastIndexOf('startxref'));
  const newStartxref = beforeStartxref.length;

  const newContent =
    rawStr.slice(0, trailerIdx) +
    encObjStr +
    'trailer\n' +
    trailerDict +
    '\nstartxref\n' +
    String(newStartxref) +
    '\n%%EOF\n';

  return new Uint8Array(encoder.encode(newContent).buffer);
}

// ─── Verifikasi dan dekripsi ───────────────────────────────────────────────────
/**
 * Coba buka PDF yang terenkripsi dengan kata sandi. Memakai pdf.js yang sudah bisa
 * mendekripsi sendiri — kita hanya perlu memverifikasi bahwa kata sandi benar, lalu
 * minta pdf.js merender dan kita buat ulang dokumen bersih dengan pdf-lib.
 */
/** Verifikasi password terhadap U[0..31] menggunakan algorithm2B. */
async function verifyUserPassword(pdfBytes: Uint8Array, password: string): Promise<boolean> {
  const decoder = new TextDecoder('latin1');
  // /Encrypt dict ada di akhir file (ditambahkan via post-patch). Scan dari akhir.
  const tail = decoder.decode(pdfBytes.slice(Math.max(0, pdfBytes.length - 4096)));
  const uhex = tail.match(/\/U <([0-9A-Fa-f]{96})>/)?.[1];
  if (!uhex) return false; // bukan PDF terenkripsi Rev-6
  const U = new Uint8Array(uhex.match(/../g)!.map((h) => parseInt(h, 16)));
  const userVSalt = U.slice(32, 40);
  const userHash  = U.slice(0, 32);
  const pwBytes = passwordToBytes(password);
  const H = await algorithm2B(concat(pwBytes, userVSalt), pwBytes, new Uint8Array(0));
  return H.every((v, i) => v === userHash[i]);
}

export async function unlockPdf(
  pdfBytes: Uint8Array,
  password: string,
): Promise<Uint8Array> {
  // 1. Verifikasi password secara mandiri (tidak bergantung pdf.js).
  if (isPdfEncrypted(pdfBytes)) {
    const ok = await verifyUserPassword(pdfBytes, password);
    if (!ok) {
      throw new PdfToolError('Kata sandi salah. Periksa kembali kata sandi dan coba lagi.');
    }
  }

  // 2. Render dengan pdf.js (yang dapat membuka metadata halaman),
  //    hasilkan PDF baru tanpa enkripsi dari halaman yang dirender.
  const { openPdfDocument, closePdfDocument, renderPageToAnyCanvas, releaseCanvas, canvasToBlob } = await import('./pdfjs');
  const { MAX_OUTPUT_PIXELS } = await import('@/constants');
  const { PDFDocument: PD } = await import('pdf-lib');

  const pdf = await openPdfDocument(pdfBytes, password);
  const out = await PD.create();
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const base = page.getViewport({ scale: 1 });
      page.cleanup();
      const scale = Math.min(2, Math.sqrt(MAX_OUTPUT_PIXELS / (base.width * base.height)));
      const canvas = await renderPageToAnyCanvas(pdf, n, scale);
      try {
        const jpeg = new Uint8Array(await (await canvasToBlob(canvas, 'image/jpeg', 0.92)).arrayBuffer());
        const img = await out.embedJpg(jpeg);
        out.addPage([base.width, base.height]).drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
      } finally {
        releaseCanvas(canvas);
      }
    }
  } finally {
    closePdfDocument(pdf);
  }
  return out.save();
}

/** Periksa apakah PDF terenkripsi. */
export function isPdfEncrypted(pdfBytes: Uint8Array): boolean {
  // /Encrypt ref ada di trailer (akhir file), /Standard ada di Encrypt dict (juga akhir).
  const tail = new TextDecoder('latin1').decode(pdfBytes.slice(Math.max(0, pdfBytes.length - 4096)));
  return tail.includes('/Encrypt') && (tail.includes('/Standard') || tail.includes('/StdCF'));
}
