import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { OrderDetail, PaymentView } from '../../api/orderApi';
import AdminOrderPage from './AdminOrderPage';

/**
 * SD-ORDER §10.3 前端元件測試（PRD-020）：`allowedActions` 決定寫入入口；調解確認框預估結果
 * （有 DONE → 結案、只有 PENDING / CANCELLED → 取消）；按取消不呼叫 E29；調解結果區塊「無調解退款」。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { state } = vi.hoisted(() => ({
  state: {
    detail: null as unknown,
    error: null as unknown,
    payments: [] as unknown[],
    submissions: [] as unknown[],
    proofUrl: null as unknown as Mock<() => Promise<unknown>>,
    mediate: null as unknown as Mock<
      (orderId: string, body: unknown, key: string) => Promise<unknown>
    >,
    voidPayment: null as unknown as Mock<
      (orderId: string, paymentId: string, reason: string, key: string) => Promise<unknown>
    >,
    invalidate: null as unknown as Mock<(orderId: string) => Promise<unknown>>
  }
}));

vi.mock('../../hooks/useOrders', () => ({
  adminTaskKeys: { all: ['admin-tasks'] },
  useAdminOrderQuery: () => ({
    data: state.error ? undefined : state.detail,
    isLoading: false,
    error: state.error,
    refetch: vi.fn()
  }),
  useInvalidateOrder: () => state.invalidate,
  usePaymentsQuery: () => ({
    data: state.payments,
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useSubmissionsQuery: () => ({
    data: state.submissions,
    isLoading: false,
    error: null,
    refetch: vi.fn()
  })
}));
vi.mock('../../components/orders/OrderSections', () => ({
  OrderGroupsView: () => null,
  QuoteBreakdown: () => null
}));
vi.mock('../../api/orderApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/orderApi')>()),
  getProofUrl: () => state.proofUrl(),
  adminMediate: (orderId: string, body: unknown, key: string) => state.mediate(orderId, body, key),
  adminVoidPayment: (orderId: string, paymentId: string, reason: string, key: string) =>
    state.voidPayment(orderId, paymentId, reason, key)
}));

const ORDER = 'order-1';

const payment = (o: Partial<PaymentView>): PaymentView => ({
  paymentId: 'p-1',
  direction: 'CHARGE',
  purpose: 'INITIAL',
  amount: 1500,
  status: 'VERIFIED',
  allowedActions: [],
  ...o
});

const detailOf = (o: Partial<OrderDetail> = {}): OrderDetail => ({
  orderId: ORDER,
  status: 'DISPUTED',
  role: 'ADMIN',
  baseAmount: 1500,
  serverTime: '2026-12-05T06:00:00Z',
  groups: [
    {
      orderItemId: 'i-1',
      planId: 'plan-1',
      planTitle: '到府餵食',
      dates: ['2026-12-01', '2026-12-02'],
      dailyCount: 1,
      pets: []
    }
  ],
  visits: [
    {
      visitId: 'v1',
      serviceDate: '2026-12-01',
      planId: 'plan-1',
      status: 'DONE',
      careLogSubmitted: true
    },
    {
      visitId: 'v2',
      serviceDate: '2026-12-02',
      planId: 'plan-1',
      status: 'PENDING',
      careLogSubmitted: false
    }
  ],
  payments: [payment({})],
  allowedActions: ['MEDIATE'],
  modifications: [],
  adminTasks: [
    {
      taskId: 't-1',
      type: 'SERVICE_DISPUTE',
      status: 'OPEN',
      createdAt: '2026-12-02T02:00:00Z'
    }
  ],
  logs: [
    { actionType: 'ORDER_CREATED', operatorRole: 'OWNER', createdAt: '2026-11-30T02:00:00Z' },
    {
      actionType: 'SERVICE_DISPUTE_OPENED',
      operatorRole: 'OWNER',
      createdAt: '2026-12-02T02:00:00Z'
    }
  ],
  ...o
});

let container: HTMLDivElement;
let root: Root;

const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

const render = () =>
  act(() => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AdminOrderPage orderId={ORDER} />
        </MemoryRouter>
      </QueryClientProvider>
    );
  });

const setValue = (el: HTMLElement, value: string) =>
  act(() => {
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

const click = (el: HTMLElement | null) =>
  act(() => {
    el!.click();
  });

const submitBtn = () => q('admin-mediation-btn-submit') as HTMLButtonElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  state.detail = detailOf();
  state.error = null;
  state.payments = [];
  state.submissions = [];
  state.proofUrl = vi.fn<() => Promise<unknown>>();
  state.mediate = vi.fn<(orderId: string, body: unknown, key: string) => Promise<unknown>>();
  state.voidPayment =
    vi.fn<(orderId: string, paymentId: string, reason: string, key: string) => Promise<unknown>>();
  state.invalidate = vi.fn<(orderId: string) => Promise<unknown>>(() => Promise.resolve());
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('寫入入口只依 E27 allowedActions（PRD-020 BR-5）', () => {
  it('allowedActions 空 → 無調解、無作廢、無確認收款', () => {
    state.detail = detailOf({ status: 'COMPLETED', allowedActions: [] });
    state.payments = [payment({ status: 'SUBMITTED', currentSubmissionId: 's-1' })];
    render();
    expect(q('admin-order-detail')).not.toBeNull();
    expect(submitBtn()).toBeNull();
    expect(q('btn-admin-void')).toBeNull();
    expect(q('btn-verify-payment')).toBeNull();
  });

  it('VOID_INITIAL_PAYMENT → 有 btn-admin-void、無調解區', () => {
    state.detail = detailOf({
      status: 'PENDING_PAYMENT',
      allowedActions: ['VOID_INITIAL_PAYMENT']
    });
    state.payments = [payment({ status: 'SUBMITTED', currentSubmissionId: 's-1' })];
    render();
    expect(q('btn-admin-void')?.textContent).toBe('作廢並取消訂單');
    expect(submitBtn()).toBeNull();
    expect(q('btn-verify-payment')).toBeNull();
  });

  it('作廢原因 strip 後 0 或 201 字 → 確認鈕停用；1 字 → 啟用', () => {
    state.detail = detailOf({
      status: 'PENDING_PAYMENT',
      allowedActions: ['VOID_INITIAL_PAYMENT']
    });
    state.payments = [payment({ status: 'SUBMITTED', currentSubmissionId: 's-1' })];
    render();
    click(q('btn-admin-void'));
    const reason = q('admin-void-input-reason')!;
    const confirm = () => q('admin-void-btn-confirm') as HTMLButtonElement;
    expect(confirm().disabled).toBe(true);
    setValue(reason, '　 ');
    expect(confirm().disabled).toBe(true);
    setValue(reason, '字'.repeat(201));
    expect(confirm().disabled).toBe(true);
    setValue(reason, '雙方自行處理');
    expect(confirm().disabled).toBe(false);
  });

  it('MEDIATE → 有調解區、無作廢', () => {
    render();
    expect(submitBtn()).not.toBeNull();
    expect(q('btn-admin-void')).toBeNull();
  });
});

describe('唯讀區塊（SD-ORDER §9.1）', () => {
  it('行程依 E27 visits[]：日期、方案、狀態；已送出日誌才有連結', () => {
    render();
    expect(q('admin-order-visit-v1')?.textContent).toContain('2026-12-01 到府餵食');
    expect(q('admin-order-visit-v1')?.textContent).toContain('已完工');
    expect(q('admin-order-visit-v1-care-log-link')?.getAttribute('href')).toBe(
      `/orders/${ORDER}/visits/v1/care-log`
    );
    expect(q('admin-order-visit-v2-care-log-link')).toBeNull();
  });

  it('待辦列與稽核紀錄（時間正序 0 起）', () => {
    render();
    expect(q('admin-order-task-t-1')?.textContent).toContain('服務爭議');
    expect(q('admin-order-task-t-1')?.textContent).toContain('待處理');
    expect(q('admin-order-logs')).not.toBeNull();
    expect(q('admin-order-log-0')?.textContent).toContain('ORDER_CREATED');
    expect(q('admin-order-log-1')?.textContent).toContain('SERVICE_DISPUTE_OPENED');
  });
});

describe('調解確認框（SD-ORDER §9.2、PRD-020 AC-2.1 / 2.2 / 2.5）', () => {
  it('依據必填 strip 後 1–500：空白 / 全形空白 / 501 字停用，500 字啟用', () => {
    render();
    const basis = q('admin-mediation-input-basis')!;
    expect(submitBtn().disabled).toBe(true);
    setValue(basis, '　　');
    expect(submitBtn().disabled).toBe(true);
    setValue(basis, 'a'.repeat(501));
    expect(submitBtn().disabled).toBe(true);
    setValue(basis, 'a'.repeat(500));
    expect(submitBtn().disabled).toBe(false);
  });

  it('調解退款 0 / 1,000,000 → 欄位錯誤並停用', () => {
    render();
    setValue(q('admin-mediation-input-basis')!, '雙方同意');
    setValue(q('admin-mediation-input-amount')!, '0');
    expect(q('admin-mediation-input-amount-error')?.textContent).toBe(
      '調解退款須為 1 至 999,999 的整數'
    );
    expect(submitBtn().disabled).toBe(true);
    setValue(q('admin-mediation-input-amount')!, '1000000');
    expect(submitBtn().disabled).toBe(true);
    setValue(q('admin-mediation-input-amount')!, '1');
    expect(q('admin-mediation-input-amount-error')).toBeNull();
    expect(submitBtn().disabled).toBe(false);
  });

  it('有 DONE 行程 → 確認框「將結案」與「調解退款 $ 500」；取消不呼叫 E29、保留內容', () => {
    render();
    setValue(q('admin-mediation-input-amount')!, '500');
    setValue(q('admin-mediation-input-basis')!, '雙方同意退還第二天費用');
    click(submitBtn());
    const dialog = q('admin-mediation-confirm-dialog')!;
    expect(dialog.textContent).toContain('依目前行程，送出後訂單將結案');
    expect(dialog.textContent?.replace(/\u00a0/g, ' ')).toContain('調解退款 $ 500');
    expect(state.mediate).not.toHaveBeenCalled();
    click(q('admin-mediation-confirm-dialog-btn-cancel'));
    expect(q('admin-mediation-confirm-dialog')).toBeNull();
    expect(state.mediate).not.toHaveBeenCalled();
    expect((q('admin-mediation-input-basis') as HTMLTextAreaElement).value).toBe(
      '雙方同意退還第二天費用'
    );
    expect((q('admin-mediation-input-amount') as HTMLInputElement).value).toBe('500');
  });

  it('只有 PENDING / CANCELLED 行程 → 「將取消」；未填退款不顯示金額行', () => {
    state.detail = detailOf({
      visits: [
        {
          visitId: 'v1',
          serviceDate: '2026-12-01',
          planId: 'plan-1',
          status: 'PENDING',
          careLogSubmitted: false
        },
        {
          visitId: 'v2',
          serviceDate: '2026-12-02',
          planId: 'plan-1',
          status: 'CANCELLED',
          careLogSubmitted: false
        }
      ]
    });
    render();
    setValue(q('admin-mediation-input-basis')!, '服務未開始');
    click(submitBtn());
    expect(q('admin-mediation-confirm-dialog')?.textContent).toContain(
      '依目前行程，送出後訂單將取消'
    );
    expect(q('admin-mediation-confirm-dialog-amount')).toBeNull();
  });

  it('SUBMITTED 退款未標示前停用；確認才送 E29（帶 key、頂層 basis、refundDecisions、adjustment）', async () => {
    state.detail = detailOf({
      payments: [
        payment({}),
        payment({
          paymentId: 'r-1',
          direction: 'REFUND',
          purpose: 'MODIFICATION_REFUND',
          amount: 500,
          status: 'SUBMITTED'
        })
      ]
    });
    state.mediate.mockResolvedValue({
      orderId: ORDER,
      status: 'COMPLETED',
      adjustmentPaymentIds: ['a']
    });
    render();
    setValue(q('admin-mediation-input-basis')!, ' 雙方同意 ');
    setValue(q('admin-mediation-input-amount')!, '1000');
    expect(submitBtn().disabled).toBe(true);
    click(q('admin-mediation-refund-r-1-exported'));
    expect(submitBtn().disabled).toBe(false);
    click(submitBtn());
    expect(state.mediate).not.toHaveBeenCalled();
    await act(async () => {
      q('admin-mediation-confirm-dialog-btn-confirm')!.click();
    });
    expect(state.mediate).toHaveBeenCalledTimes(1);
    const [orderId, body, key] = state.mediate.mock.calls[0];
    expect(orderId).toBe(ORDER);
    expect(body).toEqual({
      basis: '雙方同意',
      refundDecisions: [{ paymentId: 'r-1', exported: true }],
      adjustment: { amount: 1000, basis: '雙方同意' }
    });
    expect(typeof key).toBe('string');
    expect(key.length).toBeGreaterThan(0);
    expect(state.invalidate).toHaveBeenCalledWith(ORDER);
  });

  it('409 ORDER_STATE_CONFLICT → 「此訂單已不在爭議處理中，請重新整理」並重抓 E27', async () => {
    state.mediate.mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 409,
        data: { code: 'ORDER_STATE_CONFLICT', payload: { currentStatus: 'COMPLETED' } },
        headers: {}
      }
    });
    render();
    setValue(q('admin-mediation-input-basis')!, '雙方同意');
    click(submitBtn());
    await act(async () => {
      q('admin-mediation-confirm-dialog-btn-confirm')!.click();
    });
    expect(q('admin-mediation-error')?.textContent).toBe('此訂單已不在爭議處理中，請重新整理');
    expect(q('admin-order-detail')?.contains(q('admin-mediation-error'))).toBe(true);
    expect(state.invalidate).toHaveBeenCalledWith(ORDER);
  });

  it('409 VISITS_NOT_FINISHED → 文案、不重抓', async () => {
    state.mediate.mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 409,
        data: { code: 'VISITS_NOT_FINISHED', payload: { visitIds: ['v2'] } },
        headers: {}
      }
    });
    render();
    setValue(q('admin-mediation-input-basis')!, '雙方同意');
    click(submitBtn());
    await act(async () => {
      q('admin-mediation-confirm-dialog-btn-confirm')!.click();
    });
    expect(q('admin-mediation-error')?.textContent).toBe('仍有進行中的行程，請待行程結束後再調解');
    expect(state.invalidate).not.toHaveBeenCalled();
  });
});

describe('調解結果區塊（SD-ORDER §9.2、PRD-020 AC-3.4）', () => {
  it('O17 無調解退款：結果、時間、「無調解退款」、依據；無調解入口', () => {
    state.detail = detailOf({
      status: 'CANCELLED',
      allowedActions: [],
      cancellation: { cancelledBy: 'ADMIN', reasonCode: 'ADMIN_MEDIATED' },
      mediation: {
        outcome: 'CANCELLED',
        mediatedAt: '2026-12-05T06:30:00Z',
        basis: '服務未開始，雙方同意取消',
        adjustments: []
      }
    });
    render();
    const block = q('admin-order-mediation-result')!;
    expect(block.textContent).toContain('平台調解結果');
    expect(block.textContent).toContain('已取消');
    expect(block.textContent).toContain('2026-12-05 14:30');
    expect(block.textContent).toContain('無調解退款');
    expect(block.textContent).toContain('服務未開始，雙方同意取消');
    expect(block.querySelector('button')).toBeNull();
    expect(q('admin-order-detail')?.textContent).toContain('平台調解後取消');
    expect(submitBtn()).toBeNull();
    expect(q('btn-admin-void')).toBeNull();
  });
});

describe('憑證圖片（PRD-020 EX-18、SD-ORDER §9.1）', () => {
  it('E13 503 STORAGE_UNAVAILABLE →「憑證圖片暫時無法載入，請稍後再試」，頁面其餘照常', async () => {
    state.detail = detailOf({
      status: 'PENDING_PAYMENT',
      allowedActions: ['VOID_INITIAL_PAYMENT']
    });
    state.payments = [payment({ status: 'SUBMITTED', currentSubmissionId: 's-1' })];
    state.submissions = [
      {
        submissionId: 's-1',
        status: 'SUBMITTED',
        lastFive: '12345',
        submittedAt: '2026-12-02T02:00:00Z',
        voided: false
      }
    ];
    state.proofUrl.mockRejectedValue({
      isAxiosError: true,
      response: { status: 503, data: { code: 'STORAGE_UNAVAILABLE' }, headers: {} }
    });
    render();
    const holder = q('submission-history-image-s-1')!;
    await act(async () => {
      holder.querySelector('button')!.click();
    });
    expect(holder.textContent).toContain('憑證圖片暫時無法載入，請稍後再試');
    expect(q('btn-admin-void')).not.toBeNull();
  });
});

describe('E29 200 後、E27 重抓完成前（code-review high）', () => {
  it('舊 detail 仍含 MEDIATE 時調解區即隱藏，無法以新 key 重送', async () => {
    state.mediate.mockResolvedValue({
      orderId: ORDER,
      status: 'CANCELLED',
      adjustmentPaymentIds: []
    });
    // invalidate 不改 state.detail：模擬重抓尚未回來
    render();
    setValue(q('admin-mediation-input-basis')!, '雙方同意');
    click(submitBtn());
    await act(async () => {
      q('admin-mediation-confirm-dialog-btn-confirm')!.click();
    });
    expect(state.mediate).toHaveBeenCalledTimes(1);
    expect(submitBtn()).toBeNull();
    expect(q('admin-mediation-input-basis')).toBeNull();
  });

  it('E29 失敗（VISITS_NOT_FINISHED）時調解區保留，可修正後重送', async () => {
    state.mediate.mockRejectedValue({
      isAxiosError: true,
      response: { status: 409, data: { code: 'VISITS_NOT_FINISHED', payload: {} }, headers: {} }
    });
    render();
    setValue(q('admin-mediation-input-basis')!, '雙方同意');
    click(submitBtn());
    await act(async () => {
      q('admin-mediation-confirm-dialog-btn-confirm')!.click();
    });
    expect(submitBtn()).not.toBeNull();
  });
});

describe('M38 錯誤顯示位置 testid（SD-ORDER §9.3、§9.4）', () => {
  it.each([
    [403, 'FORBIDDEN', '無權限檢視此訂單'],
    [404, 'NOT_FOUND', '找不到此訂單']
  ])(
    'E27 %s → admin-order-error「%s」、無重試、不渲染 admin-order-detail',
    (status, code, text) => {
      state.error = {
        isAxiosError: true,
        response: { status, data: { code, payload: {} }, headers: {} }
      };
      render();
      const block = q('admin-order-error')!;
      expect(block.textContent).toBe(text);
      expect(block.querySelector('button')).toBeNull();
      expect(q('admin-order-detail')).toBeNull();
    }
  );

  it('E16 403 FORBIDDEN → payment-block 內 payment-action-error「此待辦已處理，無法作廢」', async () => {
    state.detail = detailOf({
      status: 'PENDING_PAYMENT',
      allowedActions: ['VOID_INITIAL_PAYMENT']
    });
    state.payments = [payment({ status: 'SUBMITTED', currentSubmissionId: 's-1' })];
    state.voidPayment.mockRejectedValue({
      isAxiosError: true,
      response: { status: 403, data: { code: 'FORBIDDEN', payload: {} }, headers: {} }
    });
    render();
    click(q('btn-admin-void'));
    setValue(q('admin-void-input-reason')!, '測試作廢');
    await act(async () => {
      q('admin-void-btn-confirm')!.click();
    });
    const err = q('payment-action-error')!;
    expect(err.textContent).toBe('此待辦已處理，無法作廢');
    expect(q('payment-block-p-1')?.contains(err)).toBe(true);
    expect(state.invalidate).toHaveBeenCalledWith(ORDER);
  });
});

describe('變更紀錄區調解結束的變更（PRD-020 AC-3.6、CQ-16）', () => {
  const NOTE = '已取消的行程維持取消，款項以平台調解結果為準';
  const mods = [
    {
      modificationId: 'm-med',
      type: 'CHANGE',
      status: 'REJECTED',
      initiatedBy: 'OWNER' as const,
      createdAt: '2026-12-02T02:00:00Z',
      endedReason: 'ADMIN_MEDIATED' as const
    },
    {
      modificationId: 'm-rej',
      type: 'CHANGE',
      status: 'REJECTED',
      initiatedBy: 'OWNER' as const,
      createdAt: '2026-12-01T02:00:00Z'
    }
  ];

  it('REJECTED + ADMIN_MEDIATED →「平台調解結束」、neutral、data-ended-reason、說明', () => {
    state.detail = detailOf({ status: 'COMPLETED', allowedActions: [], modifications: mods });
    render();
    const chip = q('modification-history-status-m-med')!;
    expect(chip.textContent).toBe('平台調解結束');
    expect(chip.getAttribute('data-status')).toBe('REJECTED');
    expect(chip.getAttribute('data-tone')).toBe('neutral');
    expect(chip.getAttribute('data-ended-reason')).toBe('ADMIN_MEDIATED');
    expect(q('modification-history-mediated-note-m-med')?.textContent).toBe(NOTE);
  });

  it('一般 REJECTED →「已拒絕」、danger、無 data-ended-reason、無說明', () => {
    state.detail = detailOf({ status: 'COMPLETED', allowedActions: [], modifications: mods });
    render();
    const chip = q('modification-history-status-m-rej')!;
    expect(chip.textContent).toBe('已拒絕');
    expect(chip.getAttribute('data-tone')).toBe('danger');
    expect(chip.hasAttribute('data-ended-reason')).toBe(false);
    expect(q('modification-history-mediated-note-m-rej')).toBeNull();
  });

  it('ADMIN 列不可點：非 a、無 role、無 href、列內 a[href] 為 0', () => {
    state.detail = detailOf({ status: 'COMPLETED', allowedActions: [], modifications: mods });
    render();
    const rows = document.querySelectorAll<HTMLElement>(
      '[data-testid^="modification-history-item-"]'
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.tagName).not.toBe('A');
      expect(row.hasAttribute('role')).toBe(false);
      expect(row.hasAttribute('href')).toBe(false);
      expect(row.querySelectorAll('a[href]')).toHaveLength(0);
    }
  });
});

describe('退款帳號提示與服務期間（PRD-007 AC-1.2、SD-ORDER M40 / CQ-59）', () => {
  it('ADMIN：MODIFICATION_REFUND UNPAID / VOID 兩個 block 內皆無 payment-refund-account-hint', () => {
    const unpaid = payment({
      paymentId: 'p-ref-unpaid',
      direction: 'REFUND',
      purpose: 'MODIFICATION_REFUND',
      amount: 500,
      status: 'UNPAID'
    });
    const voided = payment({
      paymentId: 'p-ref-void',
      direction: 'REFUND',
      purpose: 'MODIFICATION_REFUND',
      amount: 300,
      status: 'VOID'
    });
    state.payments = [unpaid, voided];
    state.detail = detailOf({ payments: [unpaid, voided] });
    render();
    for (const id of ['p-ref-unpaid', 'p-ref-void']) {
      const block = q(`payment-block-${id}`);
      expect(block, id).not.toBeNull();
      expect(block!.querySelectorAll('[data-testid="payment-refund-account-hint"]')).toHaveLength(
        0
      );
    }
    expect(document.body.textContent).not.toContain('退款帳號請與飼主自行聯繫');
    expect(document.body.textContent).not.toContain('請將退款帳號提供給保母');
  });

  const periodText = () => q('admin-order-service-period')?.textContent;

  it('首末同一天 → 只顯示一個日期（不含「~」）', () => {
    state.detail = detailOf({ firstServiceDate: '2026-12-31', lastServiceDate: '2026-12-31' });
    render();
    expect(periodText()).toBe('2026-12-31');
  });

  it('不同日 →「first ~ last」', () => {
    state.detail = detailOf({ firstServiceDate: '2026-12-01', lastServiceDate: '2026-12-02' });
    render();
    expect(periodText()).toBe('2026-12-01 ~ 2026-12-02');
  });

  it('M41：admin-order-service-period 每頁唯一、不含標籤；CANCELLED 仍渲染', () => {
    state.detail = detailOf({
      status: 'CANCELLED',
      firstServiceDate: '2026-11-21',
      lastServiceDate: '2026-11-23'
    });
    render();
    expect(document.querySelectorAll('[data-testid="admin-order-service-period"]')).toHaveLength(1);
    expect(periodText()).toBe('2026-11-21 ~ 2026-11-23');
  });
});
