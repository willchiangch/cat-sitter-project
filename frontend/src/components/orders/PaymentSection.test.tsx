import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PaymentView } from '../../api/orderApi';
import PaymentSection from './PaymentSection';
import type { PaymentViewerRole } from './refundAccountHint';

/**
 * SD-ORDER §10.3（PRD-007 AC-1.2、M40）：`payment-refund-account-hint` 依（purpose, status, viewerRole）
 * 渲染在 `payment-block-{paymentId}` 內；REFUND 不渲染收款帳號；filter 只留一筆時只渲染該 block。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { state } = vi.hoisted(() => ({
  state: { payments: [] as unknown[] }
}));

vi.mock('../../hooks/useOrders', () => ({
  useInvalidateOrder: () => vi.fn(() => Promise.resolve()),
  usePaymentsQuery: () => ({
    data: state.payments,
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useSubmissionsQuery: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() })
}));

const ORDER = 'order-1';
const SITTER_HINT = '退款帳號請與飼主自行聯繫';
const OWNER_HINT = '請將退款帳號提供給保母';

const REFUND_UNPAID: PaymentView = {
  paymentId: 'p-ref-unpaid',
  direction: 'REFUND',
  purpose: 'MODIFICATION_REFUND',
  amount: 500,
  status: 'UNPAID',
  allowedActions: []
};
const REFUND_VOID: PaymentView = {
  paymentId: 'p-ref-void',
  direction: 'REFUND',
  purpose: 'MODIFICATION_REFUND',
  amount: 300,
  status: 'VOID',
  allowedActions: []
};
const ADJUSTMENT: PaymentView = {
  paymentId: 'p-adj',
  direction: 'REFUND',
  purpose: 'ADMIN_ADJUSTMENT',
  amount: 500,
  status: 'VERIFIED',
  allowedActions: []
};
const SNAPSHOT = {
  bankCode: '812',
  branch: '台北分行',
  accountNumber: '0001234567890',
  accountName: '保母A'
};
/**
 * M41（PRD-007 BR-2、SD-ORDER §6.3 E10「快照可見規則」）：當事人（OWNER / SITTER）視角 CHARGE
 * `VERIFIED` / `VOID` 後端不回 `accountSnapshot`（鍵不存在）；ADMIN 視角保留。
 */
const INITIAL: PaymentView = {
  paymentId: 'p-init',
  direction: 'CHARGE',
  purpose: 'INITIAL',
  amount: 1500,
  status: 'VERIFIED',
  allowedActions: []
};
const INITIAL_ADMIN: PaymentView = { ...INITIAL, accountSnapshot: SNAPSHOT };
const SUPPLEMENT_VOID: PaymentView = {
  paymentId: 'p-sup-void',
  direction: 'CHARGE',
  purpose: 'SUPPLEMENT',
  amount: 200,
  status: 'VOID',
  allowedActions: []
};
const SUPPLEMENT_VOID_ADMIN: PaymentView = { ...SUPPLEMENT_VOID, accountSnapshot: SNAPSHOT };
const SUPPLEMENT_UNPAID: PaymentView = {
  paymentId: 'p-sup-unpaid',
  direction: 'CHARGE',
  purpose: 'SUPPLEMENT',
  amount: 300,
  status: 'UNPAID',
  accountSnapshot: SNAPSHOT,
  allowedActions: []
};
const ALL = [REFUND_UNPAID, REFUND_VOID, ADJUSTMENT, INITIAL];
const paymentsFor = (role: PaymentViewerRole) =>
  role === 'ADMIN' ? [REFUND_UNPAID, REFUND_VOID, ADJUSTMENT, INITIAL_ADMIN] : ALL;

let container: HTMLDivElement;
let root: Root;

const block = (id: string) =>
  container.querySelector<HTMLElement>(`[data-testid="payment-block-${id}"]`);
const hints = (el: HTMLElement) =>
  el.querySelectorAll<HTMLElement>('[data-testid="payment-refund-account-hint"]');

const render = (viewerRole: PaymentViewerRole, filter?: (p: PaymentView) => boolean) =>
  act(() => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <PaymentSection
            orderId={ORDER}
            serverTime="2026-12-05T06:00:00Z"
            viewerRole={viewerRole}
            filter={filter}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );
  });

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  state.payments = ALL;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('PaymentSection 退款帳號提示（PRD-007 AC-1.2）', () => {
  const cases: [PaymentViewerRole, string | null][] = [
    ['SITTER', SITTER_HINT],
    ['OWNER', OWNER_HINT],
    ['ADMIN', null]
  ];
  for (const [role, text] of cases) {
    it(`${role}：UNPAID 退款 block ${text ? '1 個對應句' : '0 個'}，其他 block 皆 0`, () => {
      state.payments = paymentsFor(role);
      render(role);
      const unpaid = block(REFUND_UNPAID.paymentId)!;
      expect(unpaid).not.toBeNull();
      const h = hints(unpaid);
      if (text) {
        expect(h).toHaveLength(1);
        expect(h[0].textContent).toBe(text);
        expect(unpaid.textContent).not.toContain(text === SITTER_HINT ? OWNER_HINT : SITTER_HINT);
      } else {
        expect(h).toHaveLength(0);
        expect(unpaid.textContent).not.toContain(SITTER_HINT);
        expect(unpaid.textContent).not.toContain(OWNER_HINT);
      }
      for (const p of [REFUND_VOID, ADJUSTMENT, INITIAL]) {
        const b = block(p.paymentId);
        expect(b, p.paymentId).not.toBeNull();
        expect(hints(b!), p.paymentId).toHaveLength(0);
      }
      for (const p of [REFUND_UNPAID, REFUND_VOID, ADJUSTMENT]) {
        expect(
          block(p.paymentId)!.querySelectorAll('[data-testid="payment-account-snapshot"]'),
          p.paymentId
        ).toHaveLength(0);
      }
    });
  }

  it('filter 只留一筆（協商頁）→ 只渲染該 block', () => {
    render('OWNER', (p) => p.paymentId === REFUND_UNPAID.paymentId);
    expect(container.querySelectorAll('[data-testid^="payment-block-"]')).toHaveLength(1);
    expect(block(REFUND_UNPAID.paymentId)).not.toBeNull();
    expect(hints(block(REFUND_UNPAID.paymentId)!)[0].textContent).toBe(OWNER_HINT);
  });
});

describe('PaymentSection 收款帳號快照（PRD-007 BR-2、SD-ORDER M41）', () => {
  const snapshots = (id: string) =>
    block(id)!.querySelectorAll<HTMLElement>('[data-testid="payment-account-snapshot"]');

  for (const role of ['OWNER', 'SITTER'] as const) {
    it(`${role}：API 無快照（VERIFIED / VOID）→ 不渲染 payment-account-snapshot；UNPAID 有快照 → 渲染`, () => {
      state.payments = [INITIAL, SUPPLEMENT_VOID, SUPPLEMENT_UNPAID];
      render(role);
      expect(snapshots(INITIAL.paymentId)).toHaveLength(0);
      expect(snapshots(SUPPLEMENT_VOID.paymentId)).toHaveLength(0);
      expect(snapshots(SUPPLEMENT_UNPAID.paymentId)).toHaveLength(1);
      expect(block(INITIAL.paymentId)!.textContent).not.toContain(SNAPSHOT.accountNumber);
    });
  }

  it('API 回 accountSnapshot: null → 不渲染（前端只看有無，不看狀態）', () => {
    state.payments = [{ ...INITIAL, accountSnapshot: null } as unknown as PaymentView];
    render('OWNER');
    expect(snapshots(INITIAL.paymentId)).toHaveLength(0);
  });

  it('ADMIN：API 有快照（VERIFIED / VOID）→ 渲染', () => {
    state.payments = [INITIAL_ADMIN, SUPPLEMENT_VOID_ADMIN];
    render('ADMIN');
    expect(snapshots(INITIAL.paymentId)).toHaveLength(1);
    expect(snapshots(INITIAL.paymentId)[0].textContent).toContain(SNAPSHOT.accountNumber);
    expect(snapshots(SUPPLEMENT_VOID.paymentId)).toHaveLength(1);
  });
});
