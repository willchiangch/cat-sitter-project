import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  ModificationDetail,
  OrderDetail,
  PaymentView,
  SubmissionItem
} from '../../api/orderApi';
import ModificationDetailPage from './ModificationDetailPage';

/**
 * SD-ORDER §10.3 前端元件測試（PRD-020 AC-3.6，M39）：協商頁狀態依（status, endedReason）顯示；
 * 調解結束 →「平台調解結束」、neutral、data-ended-reason、說明、無動作按鈕；一般 REJECTED 對照。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { state } = vi.hoisted(() => ({
  state: {
    detail: null as unknown,
    mod: null as unknown,
    payments: [] as unknown[],
    submissions: [] as unknown[]
  }
}));

vi.mock('../../hooks/useOrders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useOrders')>()),
  useOrderDetailQuery: () => ({
    data: state.detail,
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useModificationQuery: () => ({
    data: state.mod,
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useInvalidateOrder: () => vi.fn(() => Promise.resolve()),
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

const ORDER = 'order-1';
const MOD = 'm-1';
const NOTE = '已取消的行程維持取消，款項以平台調解結果為準';

const detailOf = (o: Partial<OrderDetail> = {}): OrderDetail => ({
  orderId: ORDER,
  status: 'COMPLETED',
  role: 'OWNER',
  baseAmount: 1500,
  serverTime: '2026-12-05T06:00:00Z',
  groups: [],
  visits: [],
  allowedActions: [],
  ...o
});

const modOf = (o: Partial<ModificationDetail> = {}): ModificationDetail => ({
  modificationId: MOD,
  type: 'CHANGE',
  status: 'REJECTED',
  initiatedBy: 'OWNER',
  endedAt: '2026-12-05T06:00:00Z',
  allowedActions: [],
  ...o
});

let container: HTMLDivElement;
let root: Root;

const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

const render = () =>
  act(() => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <ModificationDetailPage orderId={ORDER} modificationId={MOD} />
        </MemoryRouter>
      </QueryClientProvider>
    );
  });

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  state.detail = detailOf();
  state.payments = [];
  state.submissions = [];
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('協商頁調解結束的變更（PRD-020 AC-3.6）', () => {
  for (const role of ['OWNER', 'SITTER'] as const) {
    it(`${role}：REJECTED + ADMIN_MEDIATED →「平台調解結束」、neutral、說明、無動作按鈕`, () => {
      state.detail = detailOf({ role });
      state.mod = modOf({ endedReason: 'ADMIN_MEDIATED' });
      render();
      const chip = q('modification-detail-status')!;
      expect(chip.textContent).toBe('平台調解結束');
      expect(chip.getAttribute('data-status')).toBe('REJECTED');
      expect(chip.getAttribute('data-tone')).toBe('neutral');
      expect(chip.getAttribute('data-ended-reason')).toBe('ADMIN_MEDIATED');
      const note = q('modification-detail-mediated-note')!;
      expect(note.textContent).toBe(NOTE);
      expect(note.getAttribute('role')).toBe('status');
      expect(container.querySelectorAll('[data-testid^="modification-btn-"]')).toHaveLength(0);
      expect(q('payment-dispute-btn-submit')).toBeNull();
    });
  }

  it('一般 REJECTED →「已拒絕」、danger、無 data-ended-reason、無說明', () => {
    state.mod = modOf({ rejectReason: '時間無法配合' });
    render();
    const chip = q('modification-detail-status')!;
    expect(chip.textContent).toBe('已拒絕');
    expect(chip.getAttribute('data-status')).toBe('REJECTED');
    expect(chip.getAttribute('data-tone')).toBe('danger');
    expect(chip.hasAttribute('data-ended-reason')).toBe(false);
    expect(q('modification-detail-mediated-note')).toBeNull();
  });

  it('endedReason 只在 REJECTED 生效：其他狀態沿用一般文字與色調', () => {
    state.mod = modOf({ status: 'SETTLED', endedReason: 'ADMIN_MEDIATED' });
    render();
    const chip = q('modification-detail-status')!;
    expect(chip.textContent).toBe('已生效');
    expect(chip.getAttribute('data-tone')).toBe('success');
    expect(chip.hasAttribute('data-ended-reason')).toBe(false);
    expect(q('modification-detail-mediated-note')).toBeNull();
  });

  it('OWNER：調解結束且帶已作廢退款 + SUBMITTED 憑證 → 無任何款項 / 變更動作入口', () => {
    const refund: PaymentView = {
      paymentId: 'p-ref',
      direction: 'REFUND',
      purpose: 'MODIFICATION_REFUND',
      amount: 600,
      status: 'VOID',
      currentSubmissionId: 's-1',
      allowedActions: []
    };
    const submission: SubmissionItem = {
      submissionId: 's-1',
      status: 'SUBMITTED',
      lastFive: '12345',
      submittedAt: '2026-12-03T02:00:00Z',
      voided: false
    };
    state.detail = detailOf({ role: 'OWNER' });
    state.payments = [refund];
    state.submissions = [submission];
    state.mod = modOf({
      endedReason: 'ADMIN_MEDIATED',
      payment: {
        paymentId: 'p-ref',
        direction: 'REFUND',
        purpose: 'MODIFICATION_REFUND',
        amount: 600,
        status: 'VOID'
      }
    });
    render();
    // 款項區塊確實渲染（排除「沒渲染所以按鈕不存在」的假綠燈）
    expect(q('payment-block-p-ref')).not.toBeNull();
    for (const id of [
      'btn-verify-payment',
      'btn-reject-payment',
      'proof-submit-btn',
      'payment-refund-dispute-link',
      'payment-dispute-available-at'
    ]) {
      expect(q(id), id).toBeNull();
    }
    expect(container.querySelectorAll('[data-testid^="modification-btn-"]')).toHaveLength(0);
    const chip = q('modification-detail-status')!;
    expect(chip.textContent).toBe('平台調解結束');
    expect(chip.getAttribute('data-ended-reason')).toBe('ADMIN_MEDIATED');
    expect(chip.getAttribute('data-tone')).toBe('neutral');
    expect(q('modification-detail-mediated-note')?.textContent).toBe(NOTE);
  });
});

describe('協商頁差額加註與退款帳號提示（PRD-020 AC-3.7、PRD-007 AC-1.2，M40）', () => {
  const amounts = { diff: -500, newTotalAmount: 1000, netPaid: 1500 };

  it('REJECTED + ADMIN_MEDIATED、diff=-500 → 「應退款 $ 500（未執行）」、新總額 / 已收淨額為議定值', () => {
    state.mod = modOf({ endedReason: 'ADMIN_MEDIATED', ...amounts });
    render();
    const card = q('modification-detail-diff')!;
    expect(card.textContent).toContain('應退款 $\u00A0500（未執行）');
    expect(card.textContent).toContain('$\u00A01,000');
    expect(card.textContent).toContain('$\u00A01,500');
  });

  const controls: [string, Partial<ModificationDetail>][] = [
    ['REJECTED 無 endedReason（飼主拒絕）', { rejectReason: '不同意' }],
    ['AWAITING_REFUND（調解前）', { status: 'AWAITING_REFUND', endedAt: undefined }],
    ['SETTLED', { status: 'SETTLED' }]
  ];
  for (const [name, o] of controls) {
    it(`對照：${name} → 「應退款 $ 500」、不含「（未執行）」`, () => {
      state.mod = modOf({ ...amounts, ...o });
      render();
      const card = q('modification-detail-diff')!;
      expect(card.textContent).toContain('應退款 $\u00A0500');
      expect(card.textContent).not.toContain('（未執行）');
    });
  }

  const refundOf = (status: PaymentView['status']): PaymentView => ({
    paymentId: 'p-ref',
    direction: 'REFUND',
    purpose: 'MODIFICATION_REFUND',
    amount: 500,
    status,
    allowedActions: []
  });

  for (const role of ['OWNER', 'SITTER'] as const) {
    it(`${role}：退款 VOID → payment-refund-account-hint 數量 0`, () => {
      state.detail = detailOf({ role });
      state.payments = [refundOf('VOID')];
      state.mod = modOf({
        endedReason: 'ADMIN_MEDIATED',
        ...amounts,
        payment: { ...refundOf('VOID') }
      });
      render();
      const b = q('payment-block-p-ref')!;
      expect(b).not.toBeNull();
      expect(b.querySelectorAll('[data-testid="payment-refund-account-hint"]')).toHaveLength(0);
    });
  }

  const hintCases: ['OWNER' | 'SITTER', string][] = [
    ['OWNER', '請將退款帳號提供給保母'],
    ['SITTER', '退款帳號請與飼主自行聯繫']
  ];
  for (const [role, text] of hintCases) {
    it(`${role}：退款 UNPAID → 依 E2 role 顯示「${text}」`, () => {
      state.detail = detailOf({ role, status: 'CONFIRMED' });
      state.payments = [refundOf('UNPAID')];
      state.mod = modOf({
        status: 'AWAITING_REFUND',
        endedAt: undefined,
        ...amounts,
        payment: { ...refundOf('UNPAID') }
      });
      render();
      const h = q('payment-block-p-ref')!.querySelectorAll(
        '[data-testid="payment-refund-account-hint"]'
      );
      expect(h).toHaveLength(1);
      expect(h[0].textContent).toBe(text);
    });
  }
});
