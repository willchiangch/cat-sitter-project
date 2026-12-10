import { describe, expect, it, vi } from 'vitest';
import { KYC_MAX_BYTES, detectImageFormat, prepareKycFile } from './imageFormat';

/** SD-TRUST §9.2：KYC 選檔先以檔頭判定格式（不重繪），再重新編碼（維持格式），最後以重編碼後大小檢查 */
const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10];
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00];
const GIF_HEAD = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];

const file = (bytes: number[], name: string, type: string) =>
  new File([new Uint8Array(bytes)], name, { type });

const stubCanvas = (size: number) => {
  const toBlob = vi.fn();
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn().mockResolvedValue({ width: 100, height: 50, close: vi.fn() })
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    drawImage: vi.fn()
  })) as unknown as HTMLCanvasElement['getContext']);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    cb: BlobCallback,
    type?: string
  ) {
    toBlob(type);
    cb(new Blob([new Uint8Array(size)], { type: type ?? 'image/png' }));
  });
  return toBlob;
};

describe('detectImageFormat', () => {
  it('依檔頭判定，不看宣告型別與副檔名', async () => {
    expect(await detectImageFormat(file(JPEG_HEAD, 'a.png', 'image/png'))).toBe('JPEG');
    expect(await detectImageFormat(file(PNG_HEAD, 'a.jpg', 'image/jpeg'))).toBe('PNG');
    expect(await detectImageFormat(file(GIF_HEAD, 'a.jpg', 'image/jpeg'))).toBeNull();
    expect(await detectImageFormat(file([], 'a.jpg', 'image/jpeg'))).toBeNull();
    expect(await detectImageFormat(file([0x3c, 0x68, 0x74], 'a.jpg', 'image/jpeg'))).toBeNull();
  });
});

describe('prepareKycFile', () => {
  it('GIF → TYPE，不進 canvas', async () => {
    const toBlob = stubCanvas(10);
    expect(await prepareKycFile(file(GIF_HEAD, 'a.gif', 'image/gif'))).toEqual({
      ok: false,
      reason: 'TYPE'
    });
    expect(toBlob).not.toHaveBeenCalled();
  });

  it('PNG 宣告為 JPEG → 維持 PNG 重新編碼（依檔頭格式），檔名改 .png', async () => {
    const toBlob = stubCanvas(1000);
    const res = await prepareKycFile(file(PNG_HEAD, 'id.jpg', 'image/jpeg'));
    expect(toBlob).toHaveBeenCalledWith('image/png');
    expect(res.ok && res.file.type).toBe('image/png');
    expect(res.ok && res.file.name).toBe('id.png');
  });

  it('重新編碼後恰 5,242,880 bytes 可送、多 1 byte → SIZE', async () => {
    stubCanvas(KYC_MAX_BYTES);
    const ok = await prepareKycFile(file(JPEG_HEAD, 'a.jpg', 'image/jpeg'));
    expect(ok.ok && ok.file.size).toBe(KYC_MAX_BYTES);
    stubCanvas(KYC_MAX_BYTES + 1);
    expect(await prepareKycFile(file(JPEG_HEAD, 'a.jpg', 'image/jpeg'))).toEqual({
      ok: false,
      reason: 'SIZE'
    });
  });
});
