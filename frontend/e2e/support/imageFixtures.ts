import fs from 'fs';
import path from 'path';
import { createHash, randomBytes } from 'crypto';
import { fileURLToPath } from 'url';
import { deflateSync } from 'zlib';

/**
 * 測試圖檔在執行時產生，不放 repo（TS-JOURNEY-02 §1.2「帶正確 magic bytes 的 PNG」、TS-017 §1.4 KYC fixture）。
 * mock spec 與 journey spec 共用；只依 Node 內建模組，不依 @playwright/test。
 */

/** multipart part / setInputFiles 的檔案物件（Playwright `FilePayload` 同形） */
export interface FilePart {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

const JOURNEY_FIXTURES = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../journeys/fixtures'
);

export const sha256 = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex');

// ============================================================================
// PNG
// ============================================================================

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

export const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

/**
 * RGB 雜訊 PNG：雜訊幾乎無法壓縮，檔案大小 ≈ width × height × 3（260² ≈ 200 KB、410² ≈ 500 KB）。
 * 每次呼叫內容都不同（兩張「內容不同」的合法 PNG 直接呼叫兩次）。
 */
export function makeNoisePng(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  const raw = randomBytes((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) raw[y * (width * 3 + 1)] = 0; // filter: none
  return Buffer.concat([
    PNG_MAGIC,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

// ============================================================================
// JPEG
// ============================================================================

/** COM 段（FF FE + 2 bytes 長度 + 資料）單段資料上限 */
const COM_MAX_DATA = 0xffff - 2;

function comSegment(dataLength: number): Buffer {
  const seg = Buffer.alloc(4 + dataLength);
  seg[0] = 0xff;
  seg[1] = 0xfe;
  seg.writeUInt16BE(dataLength + 2, 2);
  // 可列印 ASCII 亂數：仍是合法註解，內容每次不同
  const rnd = randomBytes(dataLength);
  for (let i = 0; i < dataLength; i++) seg[4 + i] = 0x21 + (rnd[i] % 94);
  return seg;
}

/**
 * 在 SOI 之後插入 COM（註解）段，把合法 JPEG 補到恰好 targetBytes（仍是可解碼的合法 JPEG，magic bytes 不變）。
 * 註解內容為亂數，所以同一張底圖補兩次得到「內容不同」的兩個檔案。
 */
export function padJpeg(base: Buffer, targetBytes: number): Buffer {
  if (base[0] !== 0xff || base[1] !== 0xd8) throw new Error('padJpeg：底圖不是 JPEG');
  let remaining = targetBytes - base.length;
  if (remaining !== 0 && remaining < 4)
    throw new Error(`padJpeg：差 ${remaining} bytes 無法組成 COM 段`);
  const segments: Buffer[] = [];
  while (remaining > 0) {
    const full = COM_MAX_DATA + 4;
    let size: number;
    if (remaining <= full) size = remaining;
    else if (remaining - full >= 4) size = full;
    else size = remaining - 4; // 留至少 4 bytes 給最後一段
    segments.push(comSegment(size - 4));
    remaining -= size;
  }
  const out = Buffer.concat([base.subarray(0, 2), ...segments, base.subarray(2)]);
  if (out.length !== targetBytes) throw new Error(`padJpeg 長度 ${out.length} ≠ ${targetBytes}`);
  return out;
}

const baseJpeg = (name: 'kyc-id-front.jpg' | 'kyc-selfie.jpg') =>
  fs.readFileSync(path.join(JOURNEY_FIXTURES, name));

// ============================================================================
// TS-017 §1.4 KYC fixture（TS-JOURNEY-05 §1.3、TS-018 jpg500 共用）
// ============================================================================

export type KycFixtureName =
  | 'jpg-ok'
  | 'jpg-ok2'
  | 'png-ok'
  | 'png-ok2'
  | 'html-as-jpg'
  | 'svg-as-png'
  | 'gif'
  | 'png-as-jpg'
  | 'jpg-5242880'
  | 'jpg-5242881'
  | 'png-noise-4096'
  | 'bin-20mb1'
  | 'bin-10_6mb'
  | 'jpg500';

/** 1×1 GIF89a（前端以檔頭判定、不重繪；後端 magic bytes 不符） */
const GIF_1X1 = Buffer.from(
  '47494638396101000100800000ffffff00000021f90401000000002c00000000010001000002024401003b',
  'hex'
);

/** JPEG 檔頭 + 0 填充（只供 multipart 容器上限測試，不需可解碼） */
const jpegHeaderFill = (bytes: number) => {
  const buf = Buffer.alloc(bytes);
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(buf);
  return buf;
};

const FIXTURE_BUILDERS: Record<KycFixtureName, () => FilePart> = {
  // 約 200 KB 合法 JPEG，兩張內容不同
  'jpg-ok': () => ({
    name: 'jpg-ok.jpg',
    mimeType: 'image/jpeg',
    buffer: padJpeg(baseJpeg('kyc-id-front.jpg'), 200_000)
  }),
  'jpg-ok2': () => ({
    name: 'jpg-ok2.jpg',
    mimeType: 'image/jpeg',
    buffer: padJpeg(baseJpeg('kyc-selfie.jpg'), 201_000)
  }),
  // 約 200 KB 合法 PNG，兩張內容不同
  'png-ok': () => ({ name: 'png-ok.png', mimeType: 'image/png', buffer: makeNoisePng(258, 258) }),
  'png-ok2': () => ({ name: 'png-ok2.png', mimeType: 'image/png', buffer: makeNoisePng(259, 259) }),
  'html-as-jpg': () => ({
    name: 'a.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('<!doctype html><html><body><h1>not an image</h1></body></html>\n')
  }),
  'svg-as-png': () => ({
    name: 'a.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>\n'
    )
  }),
  gif: () => ({ name: 'a.gif', mimeType: 'image/gif', buffer: GIF_1X1 }),
  // 合法 PNG 位元組，宣告 image/jpeg、檔名 a.jpg
  'png-as-jpg': () => ({ name: 'a.jpg', mimeType: 'image/jpeg', buffer: makeNoisePng(240, 240) }),
  'jpg-5242880': () => ({
    name: 'jpg-5242880.jpg',
    mimeType: 'image/jpeg',
    buffer: padJpeg(baseJpeg('kyc-id-front.jpg'), 5_242_880)
  }),
  'jpg-5242881': () => ({
    name: 'jpg-5242881.jpg',
    mimeType: 'image/jpeg',
    buffer: padJpeg(baseJpeg('kyc-id-front.jpg'), 5_242_881)
  }),
  // 長邊 4096 px 雜訊 PNG（4096 × 512 ≈ 6.3 MB）：前端無損重繪（維持 PNG、長邊 ≤ 4096 不縮放）後仍 > 5,242,880 bytes
  'png-noise-4096': () => ({
    name: 'png-noise-4096.png',
    mimeType: 'image/png',
    buffer: makeNoisePng(4096, 512)
  }),
  'bin-20mb1': () => ({
    name: 'bin-20mb1.jpg',
    mimeType: 'image/jpeg',
    buffer: jpegHeaderFill(20 * 1_048_576 + 1)
  }),
  // 約 10.6 MB：兩張合計 22,229,812 > 請求上限 22,020,096，單張 < 20 MB
  'bin-10_6mb': () => ({
    name: 'bin-10_6mb.jpg',
    mimeType: 'image/jpeg',
    buffer: jpegHeaderFill(Math.round(10.6 * 1_048_576))
  }),
  // TS-018 §1.2 jpg500：約 500 KB 合法 JPEG（頭像）
  jpg500: () => ({
    name: 'jpg500.jpg',
    mimeType: 'image/jpeg',
    buffer: padJpeg(baseJpeg('kyc-selfie.jpg'), 500_000)
  })
};

const fixtureCache = new Map<KycFixtureName, FilePart>();

/**
 * TS-017 §1.4 fixture（同一 worker 內同名回同一份 bytes，SHA-256 於執行時計算）。
 * 大檔（20 MB、10.6 MB、5 MB、6 MB 雜訊）第一次取用才產生。
 */
export function kycFixture(name: KycFixtureName): FilePart {
  let f = fixtureCache.get(name);
  if (!f) {
    f = FIXTURE_BUILDERS[name]();
    fixtureCache.set(name, f);
  }
  return f;
}
