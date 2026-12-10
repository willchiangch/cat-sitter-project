import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AVATAR_MAX_BYTES,
  AVATAR_OPTIONS,
  CARE_LOG_PHOTO_OPTIONS,
  ImageDecodeError,
  ImageTooLargeError,
  MAX_CANVAS_LONG_EDGE,
  extensionOf,
  reencodeAvatarFile,
  reencodeImage,
  reencodeImageFile,
  sha256Hex
} from './imageReencode';

/**
 * SD-FRONTEND-SPEC §2.7（NFR-003 SEC-FILE-5.3）。jsdom 沒有真的 canvas 編碼，以 mock 驗證：
 * - 解碼一律 createImageBitmap(file, { imageOrientation: 'from-image' })（方向由瀏覽器套用）
 * - 輸出永遠是 canvas.toBlob 重繪的新 bytes，原檔（含 EXIF APP1 / GPS）不會被原樣交回
 * 真實瀏覽器「輸出不含 Exif 區段」需以 E2E / 手動驗證（canvas 本身不寫 EXIF）。
 */

// 最小 JPEG：SOI + APP1("Exif\0\0" + "GPS") + EOI
const JPEG_WITH_EXIF = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe1, 0x00, 0x0d, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x47, 0x50, 0x53, 0x00,
  0x00, 0xff, 0xd9
]);
// canvas 輸出：SOI + APP0(JFIF) + EOI，沒有 APP1
const JPEG_NO_EXIF = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x07, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9
]);

const hasExifApp1 = (bytes: Uint8Array) => {
  for (let i = 0; i + 9 < bytes.length; i++) {
    if (
      bytes[i] === 0xff &&
      bytes[i + 1] === 0xe1 &&
      String.fromCharCode(...bytes.slice(i + 4, i + 8)) === 'Exif'
    )
      return true;
  }
  return false;
};

interface CanvasMock {
  drawImage: ReturnType<typeof vi.fn>;
  toBlobCalls: { type: string; quality: number | undefined }[];
  sizes: number[];
  canvas?: HTMLCanvasElement;
}

let mock: CanvasMock;

/** 依序回傳 sizes[i] 大小的 blob（最後一個重複使用）；`noWebp` 模擬 Safari：要 WebP 時回 PNG */
const setupCanvas = (
  sizes: number[] = [JPEG_NO_EXIF.length],
  noContext = false,
  noWebp = false
) => {
  mock = { drawImage: vi.fn(), toBlobCalls: [], sizes };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement
  ) {
    mock.canvas = this;
    return noContext
      ? null
      : ({ drawImage: mock.drawImage } as unknown as CanvasRenderingContext2D);
  } as HTMLCanvasElement['getContext']);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    cb: BlobCallback,
    type?: string,
    quality?: number
  ) {
    const i = mock.toBlobCalls.length;
    mock.toBlobCalls.push({ type: type ?? 'image/png', quality });
    const size = mock.sizes[Math.min(i, mock.sizes.length - 1)];
    const bytes = size === JPEG_NO_EXIF.length ? JPEG_NO_EXIF : new Uint8Array(size).fill(0x20);
    const actual = noWebp && type === 'image/webp' ? 'image/png' : (type ?? 'image/png');
    cb(new Blob([bytes], { type: actual }));
  });
};

const bitmap = (width: number, height: number) => {
  const close = vi.fn();
  return { width, height, close } as unknown as ImageBitmap & { close: typeof close };
};

beforeEach(() => {
  setupCanvas();
});

describe('reencodeImage', () => {
  it('以 imageOrientation: from-image 解碼，輸出為 canvas 重繪的新檔（不含原檔 EXIF APP1）', async () => {
    const input = new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' });
    expect(hasExifApp1(JPEG_WITH_EXIF)).toBe(true);
    const cib = vi.fn().mockResolvedValue(bitmap(4000, 3000));
    vi.stubGlobal('createImageBitmap', cib);

    const out = await reencodeImage(input);

    expect(cib).toHaveBeenCalledWith(input, { imageOrientation: 'from-image' });
    expect(out).not.toBe(input);
    const bytes = new Uint8Array(await out.arrayBuffer());
    expect(hasExifApp1(bytes)).toBe(false);
    expect(mock.toBlobCalls).toEqual([{ type: 'image/jpeg', quality: 0.92 }]);
  });

  it('方向已套用：createImageBitmap 回傳轉正後的寬高（直拍 3000×4000），canvas 依此尺寸繪製', async () => {
    const bm = bitmap(3000, 4000);
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bm));
    await reencodeImage(new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }));
    expect(mock.canvas!.width).toBe(3000);
    expect(mock.canvas!.height).toBe(4000);
    expect(mock.drawImage).toHaveBeenCalledWith(bm, 0, 0, 3000, 4000);
    expect(bm.close).toHaveBeenCalled();
  });

  it('日誌照片規格：長邊縮到 2048、WebP、品質 0.9 起依序嘗試，第一個 < 1 MB 者採用', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(3000, 4000)));
    setupCanvas([2_000_000, 1_048_576, 900_000]);
    const out = await reencodeImage(
      new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }),
      CARE_LOG_PHOTO_OPTIONS
    );
    expect(mock.canvas!.height).toBe(2048);
    expect(mock.canvas!.width).toBe(1536);
    expect(mock.toBlobCalls).toEqual([
      { type: 'image/webp', quality: 0.9 },
      { type: 'image/webp', quality: 0.8 },
      { type: 'image/webp', quality: 0.7 }
    ]);
    expect(out.size).toBe(900_000);
  });

  it('瀏覽器無法編碼 WebP（回 PNG）→ 改 JPEG，從同一品質起走完整階梯', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(3000, 4000)));
    // 第 1 次（WebP→PNG）不論大小都不採用；之後 JPEG 0.9、0.8 太大，0.7 採用
    setupCanvas([5_000_000, 2_000_000, 1_048_576, 900_000], false, true);
    const out = await reencodeImage(
      new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }),
      CARE_LOG_PHOTO_OPTIONS
    );
    expect(mock.toBlobCalls).toEqual([
      { type: 'image/webp', quality: 0.9 },
      { type: 'image/jpeg', quality: 0.9 },
      { type: 'image/jpeg', quality: 0.8 },
      { type: 'image/jpeg', quality: 0.7 }
    ]);
    expect(out.type).toBe('image/jpeg');
    expect(out.size).toBe(900_000);
  });

  it('WebP 回 PNG 即使已小於上限也不採用（避免宣告 WebP 實為 PNG）', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(100, 100)));
    setupCanvas([500], false, true);
    const out = await reencodeImage(
      new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }),
      CARE_LOG_PHOTO_OPTIONS
    );
    expect(out.type).toBe('image/jpeg');
    expect(mock.toBlobCalls.map((c) => c.type)).toEqual(['image/webp', 'image/jpeg']);
  });

  it('WebP 改 JPEG 後全部品質仍 ≥ 上限 → ImageTooLargeError（JPEG 走滿 5 階）', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(100, 100)));
    setupCanvas([2_000_000], false, true);
    await expect(
      reencodeImage(new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }), CARE_LOG_PHOTO_OPTIONS)
    ).rejects.toBeInstanceOf(ImageTooLargeError);
    expect(mock.toBlobCalls).toHaveLength(6);
    expect(mock.toBlobCalls.slice(1).every((c) => c.type === 'image/jpeg')).toBe(true);
  });

  it('小圖不放大', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(800, 600)));
    await reencodeImage(new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }), { maxLongEdge: 2048 });
    expect([mock.canvas!.width, mock.canvas!.height]).toEqual([800, 600]);
  });

  it('未指定長邊：24MP 橫拍 5712×4284 一律縮到長邊 4096（iOS Safari canvas 上限），維持比例', async () => {
    expect(MAX_CANVAS_LONG_EDGE).toBe(4096);
    const bm = bitmap(5712, 4284);
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bm));
    await reencodeImage(new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }));
    expect([mock.canvas!.width, mock.canvas!.height]).toEqual([4096, 3072]);
    expect(mock.drawImage).toHaveBeenCalledWith(bm, 0, 0, 4096, 3072);
  });

  it('直拍（方向已由 createImageBitmap 套用）4284×5712 → 3072×4096；PNG 一樣縮', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(4284, 5712)));
    await reencodeImage(new Blob([new Uint8Array(4)], { type: 'image/png' }));
    expect([mock.canvas!.width, mock.canvas!.height]).toEqual([3072, 4096]);
    expect(mock.toBlobCalls).toEqual([{ type: 'image/png', quality: undefined }]);
  });

  it('剛好 4096 不縮；指定長邊大於 4096 仍以 4096 為上限；指定 0 視同未指定', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(4096, 2000)));
    await reencodeImage(new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }));
    expect([mock.canvas!.width, mock.canvas!.height]).toEqual([4096, 2000]);

    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(8000, 6000)));
    await reencodeImage(new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }), { maxLongEdge: 8000 });
    expect([mock.canvas!.width, mock.canvas!.height]).toEqual([4096, 3072]);

    await reencodeImage(new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }), { maxLongEdge: 0 });
    expect([mock.canvas!.width, mock.canvas!.height]).toEqual([4096, 3072]);
  });

  it('日誌照片指定 2048 小於上限 → 取 2048（min(指定, 4096)）', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(5712, 4284)));
    await reencodeImage(new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }), CARE_LOG_PHOTO_OPTIONS);
    expect([mock.canvas!.width, mock.canvas!.height]).toEqual([2048, 1536]);
  });

  it('所有品質都 ≥ 上限 → ImageTooLargeError', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(100, 100)));
    setupCanvas([2_000_000]);
    await expect(
      reencodeImage(new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }), CARE_LOG_PHOTO_OPTIONS)
    ).rejects.toBeInstanceOf(ImageTooLargeError);
    expect(mock.toBlobCalls).toHaveLength(5);
  });

  it('PNG 維持 PNG、無損（不帶品質）；WebP 維持 WebP', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(10, 10)));
    await reencodeImage(new Blob([new Uint8Array(4)], { type: 'image/png' }));
    await reencodeImage(new Blob([new Uint8Array(4)], { type: 'image/webp' }));
    expect(mock.toBlobCalls).toEqual([
      { type: 'image/png', quality: undefined },
      { type: 'image/webp', quality: 0.92 }
    ]);
  });

  it('寬高為 0 或拿不到 2d context → ImageDecodeError', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(0, 0)));
    await expect(
      reencodeImage(new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }))
    ).rejects.toBeInstanceOf(ImageDecodeError);
    setupCanvas(undefined, true);
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(10, 10)));
    await expect(
      reencodeImage(new Blob([JPEG_WITH_EXIF], { type: 'image/jpeg' }))
    ).rejects.toBeInstanceOf(ImageDecodeError);
  });
});

describe('reencodeImageFile', () => {
  it('JPEG 重新編碼為新 File，副檔名依輸出格式', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(10, 10)));
    const file = new File([JPEG_WITH_EXIF], 'IMG_0001.JPEG', { type: 'image/jpeg' });
    const out = await reencodeImageFile(file);
    expect(out).not.toBe(file);
    expect(out.name).toBe('IMG_0001.jpg');
    expect(out.type).toBe('image/jpeg');
    expect(hasExifApp1(new Uint8Array(await out.arrayBuffer()))).toBe(false);
  });

  it('一般照片（KYC / 頭像等）24MP 原圖 → 長邊縮到 4096', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(4284, 5712)));
    await reencodeImageFile(new File([JPEG_WITH_EXIF], 'IMG_0002.jpg', { type: 'image/jpeg' }));
    expect([mock.canvas!.width, mock.canvas!.height]).toEqual([3072, 4096]);
  });

  it('WebP 原檔在無法編碼 WebP 的瀏覽器 → 輸出 JPEG，File 型別與副檔名跟著實際格式', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(10, 10)));
    setupCanvas(undefined, false, true);
    const out = await reencodeImageFile(
      new File([new Uint8Array(4)], 'cat.webp', { type: 'image/webp' })
    );
    expect(out.type).toBe('image/jpeg');
    expect(out.name).toBe('cat.jpg');
    expect(mock.toBlobCalls).toEqual([
      { type: 'image/webp', quality: 0.92 },
      { type: 'image/jpeg', quality: 0.92 }
    ]);
  });

  it('非 JPEG / PNG / WebP（影片、HEIC）原樣交回，不經 canvas', async () => {
    const cib = vi.fn();
    vi.stubGlobal('createImageBitmap', cib);
    const video = new File([new Uint8Array(4)], 'a.mp4', { type: 'video/mp4' });
    const heic = new File([new Uint8Array(4)], 'a.heic', { type: 'image/heic' });
    expect(await reencodeImageFile(video)).toBe(video);
    expect(await reencodeImageFile(heic)).toBe(heic);
    expect(cib).not.toHaveBeenCalled();
  });
});

describe('reencodeAvatarFile（SD-FRONTEND-SPEC §2.7、SD-SUPPLY §9.2：JPEG 0.9、長邊 ≤ 1024、白底）', () => {
  /** 頭像需要 fillStyle / fillRect：在共用 mock 上補一個記錄繪製順序的 context */
  const setupAvatarCanvas = (sizes: number[] = [JPEG_NO_EXIF.length]) => {
    setupCanvas(sizes);
    const calls: string[] = [];
    const ctx = {
      fillStyle: '',
      fillRect: vi.fn((...args: number[]) => calls.push(`fillRect:${ctx.fillStyle}:${args}`)),
      drawImage: vi.fn(() => calls.push('drawImage'))
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement
    ) {
      mock.canvas = this;
      return ctx as unknown as CanvasRenderingContext2D;
    } as unknown as HTMLCanvasElement['getContext']);
    return { ctx, calls };
  };

  it('PNG（可能含透明）→ 先白底填滿再繪製，輸出 JPEG 品質 0.9、檔名 .jpg、長邊縮到 1024', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(2048, 1536)));
    const { calls } = setupAvatarCanvas();
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'me.PNG', {
      type: 'image/png'
    });
    const out = await reencodeAvatarFile(png);
    expect([mock.canvas!.width, mock.canvas!.height]).toEqual([1024, 768]);
    expect(calls).toEqual(['fillRect:#ffffff:0,0,1024,768', 'drawImage']);
    expect(mock.toBlobCalls).toEqual([{ type: 'image/jpeg', quality: 0.9 }]);
    expect(out.type).toBe('image/jpeg');
    expect(out.name).toBe('me.jpg');
    expect(hasExifApp1(new Uint8Array(await out.arrayBuffer()))).toBe(false);
  });

  it('JPEG 直拍 3000×4000 → 768×1024；小圖不放大', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(3000, 4000)));
    setupAvatarCanvas();
    await reencodeAvatarFile(new File([JPEG_WITH_EXIF], 'a.jpg', { type: 'image/jpeg' }));
    expect([mock.canvas!.width, mock.canvas!.height]).toEqual([768, 1024]);

    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(400, 300)));
    await reencodeAvatarFile(new File([JPEG_WITH_EXIF], 'b.jpg', { type: 'image/jpeg' }));
    expect([mock.canvas!.width, mock.canvas!.height]).toEqual([400, 300]);
  });

  it('不論宣告型別（未知 / WebP）一律輸出 JPEG', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(10, 10)));
    setupAvatarCanvas();
    const out = await reencodeAvatarFile(new File([JPEG_WITH_EXIF], 'x', { type: '' }));
    expect(out.type).toBe('image/jpeg');
    expect(out.name).toBe('x.jpg');
  });

  it('重編碼後恰 2,097,152 bytes 可送；2,097,153 → ImageTooLargeError（不送出）', async () => {
    expect(AVATAR_OPTIONS).toMatchObject({
      maxLongEdge: 1024,
      mimeType: 'image/jpeg',
      qualities: [0.9],
      maxBytes: AVATAR_MAX_BYTES,
      background: '#ffffff'
    });
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(10, 10)));
    setupAvatarCanvas([AVATAR_MAX_BYTES]);
    const ok = await reencodeAvatarFile(
      new File([JPEG_WITH_EXIF], 'a.jpg', { type: 'image/jpeg' })
    );
    expect(ok.size).toBe(2_097_152);

    setupAvatarCanvas([AVATAR_MAX_BYTES + 1]);
    await expect(
      reencodeAvatarFile(new File([JPEG_WITH_EXIF], 'a.jpg', { type: 'image/jpeg' }))
    ).rejects.toBeInstanceOf(ImageTooLargeError);
  });
});

describe('helpers', () => {
  it('extensionOf', () => {
    expect(extensionOf('image/png')).toBe('png');
    expect(extensionOf('image/webp')).toBe('webp');
    expect(extensionOf('image/jpeg')).toBe('jpg');
  });

  it('sha256Hex 以 bytes 計算', async () => {
    expect(await sha256Hex(new Blob(['abc']))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });
});
