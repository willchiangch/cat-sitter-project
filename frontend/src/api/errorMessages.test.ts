import { describe, expect, it } from 'vitest';
import type { ApiError } from './apiError';
import { errorMessage } from './errorMessages';

const err = (code: string, status: number): ApiError =>
  ({ code, status, serverMessage: null, payload: {} }) as ApiError;

/** PRD-020 EX-18、SD-ORDER §9.1：E13 簽名網址失敗只影響圖片位置（飼主 / 保母 / ADMIN 共用 proofView） */
describe('errorMessage proofView', () => {
  it('503 STORAGE_UNAVAILABLE →「憑證圖片暫時無法載入，請稍後再試」', () => {
    expect(errorMessage(err('STORAGE_UNAVAILABLE', 503), 'proofView')).toBe(
      '憑證圖片暫時無法載入，請稍後再試'
    );
  });

  it('上傳情境（payment）維持「上傳失敗，請重試」', () => {
    expect(errorMessage(err('STORAGE_UNAVAILABLE', 503), 'payment')).toBe('上傳失敗，請重試');
  });

  it('其他碼沿用 payment 文案', () => {
    expect(errorMessage(err('NOT_FOUND', 404), 'proofView')).toBe(
      errorMessage(err('NOT_FOUND', 404), 'payment')
    );
  });
});
