/**
 * 照片上傳前以 canvas 重新編碼（SD-FRONTEND-SPEC §2.7，NFR-003 SEC-FILE-5.3）：重繪輸出新檔即移除 EXIF（含 GPS）。
 * 先以 `createImageBitmap(file, { imageOrientation: 'from-image' })` 套用 EXIF 方向（否則直拍照片重繪後會轉 90 度）。
 *
 * - 模組未指定格式：維持原格式（JPEG / WebP 品質 0.92，PNG 無損重繪，避免轉帳截圖文字被有損壓縮糊掉）。
 * - 模組指定（SD-FULFILL §9.3 日誌照片）：長邊 2048 px、WebP、品質 0.9 → 0.5，第一個小於上限者採用。
 * - 瀏覽器無法以 canvas 編碼 WebP（Safari 會靜默回 PNG 並忽略品質）→ 改以 JPEG 同品質階梯壓縮；
 *   呼叫端一律以回傳 blob 的 `type` 作為宣告的 contentType / 副檔名。
 * - 長邊一律不超過 `MAX_CANVAS_LONG_EDGE`（4096 px）：iOS Safari canvas 上限約 16.7M px，
 *   24MP 原圖直接重繪會輸出空白或失敗；模組指定更小者取較小值（日誌照片 2048）。
 * 需要宣告雜湊或大小的流程，一律以「重新編碼後」的 bytes 計算（`sha256Hex`）。
 */

/** canvas 長邊硬上限（iOS Safari canvas 面積上限約 16.7M px，4096² ≈ 16.78M） */
export const MAX_CANVAS_LONG_EDGE = 4096;

export class ImageTooLargeError extends Error {
  constructor() {
    super('IMAGE_TOO_LARGE');
    this.name = 'ImageTooLargeError';
  }
}

export class ImageDecodeError extends Error {
  constructor() {
    super('IMAGE_DECODE_FAILED');
    this.name = 'ImageDecodeError';
  }
}

export interface ReencodeOptions {
  /** 長邊上限（px）；原圖較小不放大。未指定或大於 4096 = 4096（`MAX_CANVAS_LONG_EDGE`） */
  maxLongEdge?: number;
  /** 輸出格式；未指定 = 依原檔（PNG → PNG、WebP → WebP、其他 → JPEG） */
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  /** 依序嘗試的品質；未指定 = [0.92]（PNG 忽略） */
  qualities?: number[];
  /** 位元組上限：所有品質都 ≥ 上限 → ImageTooLargeError（`maxBytesInclusive` 時為 > 上限） */
  maxBytes?: number;
  /** true：`size <= maxBytes` 即採用（KYC / 頭像的上限含等於）；預設 `size < maxBytes` */
  maxBytesInclusive?: boolean;
  /** 先以此顏色填滿 canvas 再繪製（透明區域變為該底色；頭像白底，SD-SUPPLY §9.2） */
  background?: string;
}

const decode = async (file: Blob): Promise<ImageBitmap | HTMLImageElement> => {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      // 部分瀏覽器不支援 options：退回 <img>（現代瀏覽器 <img> 預設依 EXIF 方向繪製）
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw new ImageDecodeError();
  } finally {
    URL.revokeObjectURL(url);
  }
};

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new ImageDecodeError())),
      type,
      type === 'image/png' ? undefined : quality
    )
  );

const pickOutputType = (inputType: string): 'image/jpeg' | 'image/png' | 'image/webp' => {
  if (inputType === 'image/png') return 'image/png';
  if (inputType === 'image/webp') return 'image/webp';
  return 'image/jpeg';
};

export const extensionOf = (mime: string): string =>
  mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';

export const reencodeImage = async (file: Blob, options: ReencodeOptions = {}): Promise<Blob> => {
  const source = await decode(file);
  const w = 'naturalWidth' in source ? source.naturalWidth : source.width;
  const h = 'naturalHeight' in source ? source.naturalHeight : source.height;
  if (!w || !h) throw new ImageDecodeError();
  const requested = options.maxLongEdge;
  const maxLongEdge =
    requested && requested > 0 ? Math.min(requested, MAX_CANVAS_LONG_EDGE) : MAX_CANVAS_LONG_EDGE;
  const scale = Math.min(1, maxLongEdge / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ImageDecodeError();
  if (options.background) {
    ctx.fillStyle = options.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  if ('close' in source) source.close();

  let type: string = options.mimeType ?? pickOutputType(file.type);
  const qualities = type === 'image/png' ? [1] : (options.qualities ?? [0.92]);
  for (let i = 0; i < qualities.length; i++) {
    const blob = await toBlob(canvas, type, qualities[i]);
    if (blob.type !== type && type !== 'image/jpeg' && type !== 'image/png') {
      // 不支援的格式（Safari 的 WebP）會回 PNG 且忽略品質：改 JPEG，從同一品質重試
      type = 'image/jpeg';
      i--;
      continue;
    }
    if (
      options.maxBytes === undefined ||
      blob.size < options.maxBytes ||
      (options.maxBytesInclusive && blob.size === options.maxBytes)
    )
      return blob;
  }
  throw new ImageTooLargeError();
};

/** SD-FULFILL §9.3 日誌照片規格 */
export const CARE_LOG_PHOTO_OPTIONS: ReencodeOptions = {
  maxLongEdge: 2048,
  mimeType: 'image/webp',
  qualities: [0.9, 0.8, 0.7, 0.6, 0.5],
  maxBytes: 1_048_576
};

/** 頭像上傳上限（SD-SUPPLY §6.3 SP3：2,097,152 bytes） */
export const AVATAR_MAX_BYTES = 2_097_152;

/**
 * 保母頭像規格（SD-FRONTEND-SPEC §2.7、SD-SUPPLY §9.2，使用者 2026-12-07 決定）：不論原檔 JPEG / PNG
 * 一律輸出 JPEG 品質 0.9、長邊 ≤ 1024 px，透明區域以白底填滿（不適用「維持原格式」）。
 */
export const AVATAR_OPTIONS: ReencodeOptions = {
  maxLongEdge: 1024,
  mimeType: 'image/jpeg',
  qualities: [0.9],
  maxBytes: AVATAR_MAX_BYTES,
  maxBytesInclusive: true,
  background: '#ffffff'
};

/** 頭像重新編碼為 JPEG File（重編碼後超過 2 MB → ImageTooLargeError） */
export const reencodeAvatarFile = async (file: File): Promise<File> => {
  const blob = await reencodeImage(file, AVATAR_OPTIONS);
  const base = file.name.replace(/\.[^.]+$/, '') || 'avatar';
  return new File([blob], `${base}.jpg`, { type: 'image/jpeg', lastModified: file.lastModified });
};

export const sha256Hex = async (blob: Blob): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
};

const REENCODABLE = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * 一般照片上傳（KYC、頭像、毛孩照片、照護記事媒體）：JPEG / PNG / WebP 重新編碼為同格式新檔（移除 EXIF）；
 * 其他型別（影片、HEIC 等瀏覽器無法解碼者）原樣交回，由後端依格式規則回錯。
 */
export const reencodeImageFile = async (file: File): Promise<File> => {
  if (!REENCODABLE.includes(file.type)) return file;
  const blob = await reencodeImage(file);
  const base = file.name.replace(/\.[^.]+$/, '') || 'image';
  return new File([blob], `${base}.${extensionOf(blob.type)}`, {
    type: blob.type,
    lastModified: file.lastModified
  });
};
