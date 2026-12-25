import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import SitterReferral from './SitterReferral';

/**
 * SD-TRUST §2.6.1 P10-0 前端補強（CQ-21，使用者決定 2026-12-25）：
 * 推薦語 strip 後以 code point 計、> 200 停用送出並提示；409 REFERRAL_ALREADY_SENT 顯示「此訂單已轉介過」並停用送出；
 * 其他錯誤一律「轉介未送出，請稍後再試」（PRD-027 EX-16）。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { api } = vi.hoisted(() => ({
  api: {
    getReferralCandidates: vi.fn(),
    createReferral: vi.fn()
  }
}));

vi.mock('../../api/trustCircleApi', () => api);

const httpError = (status: number, code: string) => {
  const config = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;
  return new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, null, {
    status,
    statusText: '',
    headers: {},
    config,
    data: { code, message: 'server message' }
  });
};

let container: HTMLDivElement;
let root: Root;

const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

const render = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <SitterReferral ownerId="owner-1" orderId="order-1" />
      </QueryClientProvider>
    );
  });
  // 等候選清單 query 完成、表單出現
  for (let i = 0; i < 10 && !q('referral-submit-btn'); i += 1) await flush();
};

/** React 受控 textarea：用原生 setter 設值再派送 input 事件，onChange 才會觸發 */
const typeMessage = (value: string) => {
  const el = q('referral-message-input') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
  act(() => {
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const selectCandidate = () => {
  act(() => {
    q('referral-candidate-checkbox-sitter-2')?.click();
  });
};

const submit = async () => {
  act(() => {
    q('referral-submit-btn')?.click();
  });
  await flush();
};

const submitBtn = () => q('referral-submit-btn') as HTMLButtonElement;

beforeEach(() => {
  api.getReferralCandidates
    .mockReset()
    .mockResolvedValue([{ sitterId: 'sitter-2', displayName: '夥伴乙', available: true }]);
  api.createReferral.mockReset().mockResolvedValue(undefined);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('SitterReferral 推薦語字數（SD-TRUST §2.6.1，CQ-21）', () => {
  it('計數以 code point 計（emoji 算 1 字）', async () => {
    await render();
    expect(q('referral-message-counter')?.textContent).toBe('0 / 200');
    typeMessage('貓😺好');
    expect(q('referral-message-counter')?.textContent).toBe('3 / 200');
  });

  it('頭尾空白（含 U+3000 全形空白、換行）不計', async () => {
    await render();
    typeMessage('　 \n很細心\t　');
    expect(q('referral-message-counter')?.textContent).toBe('3 / 200');
  });

  it('200 字（emoji）可送出；201 字停用送出並提示「推薦語最多 200 字」', async () => {
    await render();
    selectCandidate();
    typeMessage('😺'.repeat(200));
    expect(q('referral-message-counter')?.textContent).toBe('200 / 200');
    expect(submitBtn().disabled).toBe(false);
    expect(q('referral-message-input-error')).toBeNull();

    typeMessage('😺'.repeat(201));
    expect(q('referral-message-counter')?.textContent).toBe('201 / 200');
    expect(submitBtn().disabled).toBe(true);
    expect(q('referral-message-input-error')?.textContent).toBe('推薦語最多 200 字');
    await submit();
    expect(api.createReferral).not.toHaveBeenCalled();
  });

  it('200 字加頭尾空白仍可送出', async () => {
    await render();
    selectCandidate();
    typeMessage('\u3000' + 'a'.repeat(200) + '  ');
    expect(q('referral-message-counter')?.textContent).toBe('200 / 200');
    expect(submitBtn().disabled).toBe(false);
  });
});

describe('SitterReferral 送出錯誤處理（SD-TRUST §2.6.1、PRD-027 EX-16）', () => {
  it('409 REFERRAL_ALREADY_SENT → 錯誤區塊顯示「此訂單已轉介過」、不切成功畫面、停用送出', async () => {
    api.createReferral.mockRejectedValue(httpError(409, 'REFERRAL_ALREADY_SENT'));
    await render();
    selectCandidate();
    await submit();
    expect(q('referral-error')?.textContent).toBe('此訂單已轉介過');
    expect(q('referral-success-banner')).toBeNull();
    expect(submitBtn().disabled).toBe(true);
    await submit();
    expect(api.createReferral).toHaveBeenCalledTimes(1);
  });

  it.each([
    [409, 'ORDER_STATE_INVALID'],
    [400, 'VALIDATION_FAILED'],
    [403, 'NOT_IN_TRUST_CIRCLE'],
    [500, 'INTERNAL_ERROR']
  ])('%i %s → 通用文案「轉介未送出，請稍後再試」', async (status, code) => {
    api.createReferral.mockRejectedValue(httpError(status, code));
    await render();
    selectCandidate();
    await submit();
    expect(q('referral-error')?.textContent).toBe('轉介未送出，請稍後再試');
    expect(q('referral-success-banner')).toBeNull();
    expect(submitBtn().disabled).toBe(false);
  });

  it('網路錯誤 → 通用文案', async () => {
    api.createReferral.mockRejectedValue(new Error('Network Error'));
    await render();
    selectCandidate();
    await submit();
    expect(q('referral-error')?.textContent).toBe('轉介未送出，請稍後再試');
  });
});
