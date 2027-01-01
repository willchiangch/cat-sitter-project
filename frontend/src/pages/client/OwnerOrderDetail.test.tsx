import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { OrderDetail } from '../../api/orderApi';
import OwnerOrderDetail from './OwnerOrderDetail';

/** SD-ORDER §9.2 調解結果區塊（PRD-020 AC-3.3、AC-3.4）：飼主訂單頁 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { state } = vi.hoisted(() => ({ state: { detail: null as unknown } }));

vi.mock('../../hooks/useOrders', () => ({
  useOrderDetailQuery: () => ({
    data: state.detail,
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useInvalidateOrder: () => vi.fn()
}));
vi.mock('../../components/orders/OrderSections', () => ({
  ModificationHistory: () => null,
  OrderGroupsView: () => null,
  OrderVisitList: () => null,
  QuoteBreakdown: () => null
}));
vi.mock('../../components/orders/PaymentSection', () => ({ default: () => null }));

const base: OrderDetail = {
  orderId: 'order-1',
  status: 'COMPLETED',
  role: 'OWNER',
  baseAmount: 1500,
  serverTime: '2026-12-05T07:00:00Z',
  completedAt: '2026-12-05T06:30:00Z'
};

let container: HTMLDivElement;
let root: Root;
const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const render = () =>
  act(() => {
    root.render(
      <MemoryRouter>
        <OwnerOrderDetail orderId="order-1" />
      </MemoryRouter>
    );
  });

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('OwnerOrderDetail 調解結果', () => {
  it('O15：owner-order-detail-mediation-result 顯示結果、時間、退款、依據，無按鈕', () => {
    state.detail = {
      ...base,
      mediation: {
        outcome: 'COMPLETED',
        mediatedAt: '2026-12-05T06:30:00Z',
        basis: '雙方同意退還第二天費用',
        adjustments: [{ paymentId: 'a1', amount: 500, source: 'MANUAL' }]
      }
    };
    render();
    const block = q('owner-order-detail-mediation-result')!;
    const t = block.textContent!.replace(/\u00a0/g, ' ');
    expect(t).toContain('已結案');
    expect(t).toContain('2026-12-05 14:30');
    expect(t).toContain('$ 500');
    expect(t).toContain('雙方同意退還第二天費用');
    expect(block.querySelector('button')).toBeNull();
  });

  it('O17：取消結果「平台調解後取消」', () => {
    state.detail = {
      ...base,
      status: 'CANCELLED',
      completedAt: undefined,
      cancellation: { cancelledBy: 'ADMIN', reasonCode: 'ADMIN_MEDIATED' },
      mediation: { outcome: 'CANCELLED', mediatedAt: '2026-12-05T06:30:00Z', adjustments: [] }
    };
    render();
    expect(q('owner-order-detail-cancel-result')?.textContent).toContain('平台調解後取消');
    expect(q('owner-order-detail-mediation-result')?.textContent).toContain('（未記錄）');
  });

  it('O11 / O12 結案（無 mediation）→ 不渲染', () => {
    state.detail = base;
    render();
    expect(q('owner-order-detail-mediation-result')).toBeNull();
  });
});

describe('OwnerOrderDetail 服務期間（PRD-009 BR-27、CQ-18、SD-ORDER M41）', () => {
  const period = () => q('owner-order-detail-service-period');

  it('不同日 →「first ~ last」，值元素不含標籤、每頁唯一', () => {
    state.detail = { ...base, firstServiceDate: '2026-11-21', lastServiceDate: '2026-11-23' };
    render();
    expect(
      container.querySelectorAll('[data-testid="owner-order-detail-service-period"]')
    ).toHaveLength(1);
    expect(period()?.textContent).toBe('2026-11-21 ~ 2026-11-23');
  });

  it('同日 → 單一日期', () => {
    state.detail = { ...base, firstServiceDate: '2026-11-21', lastServiceDate: '2026-11-21' };
    render();
    expect(period()?.textContent).toBe('2026-11-21');
  });

  it('CANCELLED 仍渲染', () => {
    state.detail = {
      ...base,
      status: 'CANCELLED',
      completedAt: undefined,
      cancellation: { cancelledBy: 'OWNER', reasonCode: 'OWNER_WITHDRAWN' },
      firstServiceDate: '2026-11-21',
      lastServiceDate: '2026-11-23'
    };
    render();
    expect(period()?.textContent).toBe('2026-11-21 ~ 2026-11-23');
  });
});
