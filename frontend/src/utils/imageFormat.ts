import { reencodeImage } from './imageReencode';

/**
 * 以檔頭 magic bytes 判定圖片格式（不採信 `File.type` 與副檔名；SD-TRUST §9.2、SD-SUPPLY §9.2）。
 * JPEG `FF D8 FF`、PNG `89 50 4E 47 0D 0A 1A 0A`；其他（含 GIF、HEIC、WebP、0 byte）回 null。
 */
export type ImageFormat = 'JPEG' | 'PNG';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const readHead = async (blob: Blob, n: number): Promise<Uint8Array> => {
  const slice = blob.slice(0, n);
  if (typeof slice.arrayBuffer === 'function') return new Uint8Array(await slice.arrayBuffer());
  return new Uint8Array(
    await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(slice);
    })
  );
};

export const detectImageFormat = async (blob: Blob): Promise<ImageFormat | null> => {
  const head = await readHead(blob, 8);
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'JPEG';
  if (head.length >= 8 && PNG_SIGNATURE.every((b, i) => head[i] === b)) return 'PNG';
  return null;
};

/** KYC 單檔上限（SD-TRUST §6.3 K1：5,242,880 bytes，含等於） */
export const KYC_MAX_BYTES = 5_242_880;

export type KycFileCheck =
  { ok: true; file: File } | { ok: false; reason: 'TYPE' | 'SIZE' | 'DECODE' };

/**
 * KYC 選檔處理（SD-TRUST §9.2）：(1) 檔頭判定，非 JPEG / PNG → TYPE，不重繪（避免 GIF / HEIC 被 canvas 轉成 PNG 後通過）；
 * (2) 依 SD-FRONTEND-SPEC §2.7 重新編碼（維持判定格式、長邊 ≤ 4096 px）；(3) 以重新編碼後 bytes 檢查 ≤ 5,242,880 → SIZE。
 */
export const prepareKycFile = async (file: File): Promise<KycFileCheck> => {
  const format = await detectImageFormat(file);
  if (!format) return { ok: false, reason: 'TYPE' };
  const mimeType = format === 'PNG' ? 'image/png' : 'image/jpeg';
  let blob: Blob;
  try {
    blob = await reencodeImage(new Blob([file], { type: mimeType }), { mimeType });
  } catch {
    return { ok: false, reason: 'DECODE' };
  }
  if (blob.size > KYC_MAX_BYTES) return { ok: false, reason: 'SIZE' };
  const base = file.name.replace(/\.[^.]+$/, '') || 'image';
  const ext = format === 'PNG' ? 'png' : 'jpg';
  return { ok: true, file: new File([blob], `${base}.${ext}`, { type: mimeType }) };
};
