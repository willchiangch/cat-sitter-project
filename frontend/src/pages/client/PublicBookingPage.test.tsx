import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import type {
  BookingContext,
  BookingQuestion,
  CreateOrderRequest,
  CreateOrderResponse
} from '../../api/orderApi';
import PublicBookingPage from './PublicBookingPage';

/**
 * SD-ORDER §10.3「前端元件測試」、§9.2「409 QUESTIONNAIRE_CHANGED 的處理」：
 * E31 免填（required=false）但 E1 回 409 → 以 payload.questions 渲染問卷並一律視為需填；不自動重送；
 * 補答後再送出 → body 含 answers 且使用新的 Idempotency-Key。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { api } = vi.hoisted(() => ({
  api: {
    ctx: null as unknown as BookingContext,
    createOrder: null as unknown as (
      body: CreateOrderRequest,
      key: string
    ) => Promise<CreateOrderResponse>
  }
}));

vi.mock('../../api/orderApi', () => ({
  getBookingContext: () => Promise.resolve(api.ctx),
  createOrder: (body: CreateOrderRequest, key: string) => api.createOrder(body, key)
}));
vi.mock('../../contexts/useRole', () => ({
  useRole: () => ({ currentRole: 'client' })
}));
vi.mock('../../hooks/useHasSession', () => ({
  useHasSession: () => true
}));
vi.mock('../../hooks/usePets', () => ({
  usePetsQuery: () => ({
    data: [{ id: 'pet-1', name: '咪咪', species: 'CAT' }],
    isSuccess: true
  })
}));
vi.mock('../../components/orders/BookingSitterCard', () => ({
  default: () => null
}));

const SITTER_ID = 'sitter-1';
const PLAN_ID = 'plan-1';
const DATE = '2026-12-24';
const Q1: BookingQuestion = {
  questionId: 'q1',
  text: '毛孩有無過敏？',
  type: 'INPUT',
  required: true,
  sortOrder: 1
};

const ctxOf = (exemptReason: 'SITTER_LISTED' | 'NO_ACTIVE_QUESTIONS'): BookingContext => ({
  sitterId: SITTER_ID,
  bookability: 'BOOKABLE',
  plans: [{ planId: PLAN_ID, title: '到府餵食', unitPrice: 500 }],
  questionnaire: { required: false, exemptReason },
  serverTime: '2026-12-20T02:00:00Z'
});

const questionnaireChanged = (questions: BookingQuestion[]) => {
  const response = {
    status: 409,
    statusText: 'Conflict',
    data: { code: 'QUESTIONNAIRE_CHANGED', payload: { questions } },
    headers: {},
    config: { headers: new AxiosHeaders() }
  } as AxiosResponse;
  return new AxiosError('409', 'ERR_BAD_REQUEST', undefined, undefined, response);
};

let container: HTMLDivElement;
let root: Root;

const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const submitBtn = () => q('public-booking-btn-submit') as HTMLButtonElement;

/** TanStack Query 以 setTimeout(0) 批次通知，需讓出 macrotask */
const flush = async () => {
  for (let i = 0; i < 3; i += 1)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
};

const click = async (el: HTMLElement | null) => {
  expect(el).not.toBeNull();
  await act(async () => {
    el!.click();
  });
  await flush();
};

const typeInto = async (el: HTMLInputElement | null, value: string) => {
  expect(el).not.toBeNull();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el!.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const render = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/booking/${SITTER_ID}`]}>
          <PublicBookingPage sitterId={SITTER_ID} />
        </MemoryRouter>
      </QueryClientProvider>
    );
  });
  await flush();
};

/** 選方案與日期，讓送出鈕可按 */
const selectPlanAndDate = async () => {
  await click(q(`public-booking-plan-card-${PLAN_ID}-btn-add`));
  await click(q(`public-booking-group-0-date-${DATE}`));
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe.each([
  ['(1) 開頁時在熟客名單上、送單前被移出', 'SITTER_LISTED'],
  ['(2) 開頁時保母無題目、送單前新增必填題', 'NO_ACTIVE_QUESTIONS']
] as const)('PublicBookingPage 409 QUESTIONNAIRE_CHANGED：%s', (_name, exemptReason) => {
  it('以 payload.questions 渲染問卷並視為需填；補答後送出帶 answers 與新的 Idempotency-Key', async () => {
    api.ctx = ctxOf(exemptReason);
    const createOrder = vi
      .fn<(body: CreateOrderRequest, key: string) => Promise<CreateOrderResponse>>()
      .mockRejectedValueOnce(questionnaireChanged([Q1]))
      .mockResolvedValueOnce({
        orderId: 'order-new',
        status: 'PENDING',
        baseAmount: 500,
        reviewExpiresAt: '2026-12-21T02:00:00Z',
        questionnaireStatus: 'COMPLETED'
      });
    api.createOrder = createOrder;
    await render();

    // 開頁：免填 → 不渲染問卷，也不顯示免填原因文案（CQ-52）
    expect(container.querySelectorAll('[data-testid^="public-booking-question-"]')).toHaveLength(0);
    expect(container.textContent).not.toContain('免填');

    await selectPlanAndDate();
    expect(submitBtn().disabled).toBe(false);
    await click(submitBtn());

    // 第一次送出：未帶 answers
    expect(createOrder).toHaveBeenCalledTimes(1);
    const [firstBody, firstKey] = createOrder.mock.calls[0];
    expect(firstBody.answers).toBeUndefined();

    // 409 後：出現 Q1、提示文案、Q1 未答 → 送出停用
    expect(q('public-booking-question-q1')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '保母的問卷已更新，請確認後再送出'
    );
    expect(submitBtn().disabled).toBe(true);
    expect(container.textContent).not.toContain('免填');

    await typeInto(q('public-booking-question-q1')!.querySelector('input'), '沒有');
    expect(submitBtn().disabled).toBe(false);
    await click(submitBtn());

    expect(createOrder).toHaveBeenCalledTimes(2);
    const [secondBody, secondKey] = createOrder.mock.calls[1];
    expect(secondBody.answers).toEqual([{ questionId: 'q1', value: '沒有' }]);
    expect(secondKey).toBeTruthy();
    expect(secondKey).not.toBe(firstKey);
  });
});

describe('PublicBookingPage 409 QUESTIONNAIRE_CHANGED：(3) 不自動重送', () => {
  it('收到 409 後 E1 只呼叫 1 次，直到使用者再按送出', async () => {
    api.ctx = ctxOf('SITTER_LISTED');
    const createOrder = vi
      .fn<(body: CreateOrderRequest, key: string) => Promise<CreateOrderResponse>>()
      .mockRejectedValue(questionnaireChanged([Q1]));
    api.createOrder = createOrder;
    await render();
    await selectPlanAndDate();
    await click(submitBtn());
    await flush();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    await flush();

    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(q('public-booking-question-q1')).not.toBeNull();
  });
});
