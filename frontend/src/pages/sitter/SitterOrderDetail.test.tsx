import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Evaluation, OrderDetail, QuestionnaireExemptReason } from '../../api/orderApi';
import SitterOrderDetail from './SitterOrderDetail';

/**
 * SD-ORDER §9.2「免填標籤文案」、§10.3 前端元件測試：
 * E5 `questionnaire.exemptReason` 三值明確對映；未知值只顯示「免填」並 console.warn；
 * 熟客標記只依 `isRegularOwner`（SITTER_LISTED 不因此顯示「熟客」）。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { state } = vi.hoisted(() => ({
  state: { detail: null as unknown, evaluation: null as unknown }
}));

vi.mock('../../hooks/useOrders', () => ({
  orderKeys: {
    detail: (id: string) => ['order', id],
    evaluation: (id: string) => ['order', id, 'evaluation']
  },
  useOrderDetailQuery: () => ({
    data: state.detail,
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useEvaluationQuery: () => ({
    data: state.evaluation,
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

const detail: OrderDetail = {
  orderId: 'order-1',
  status: 'PENDING',
  role: 'SITTER',
  baseAmount: 500,
  serverTime: '2026-12-20T02:00:00Z'
} as OrderDetail;

const evaluationOf = (exemptReason: string, isRegularOwner = false): Evaluation => ({
  orderId: 'order-1',
  status: 'PENDING',
  reviewExpiresAt: '2026-12-21T02:00:00Z',
  baseAmount: 500,
  owner: { displayName: '王小明' },
  isRegularOwner,
  questionnaire: {
    status: 'NOT_REQUIRED',
    exemptReason: exemptReason as QuestionnaireExemptReason,
    answers: []
  },
  precheck: {
    subscriptionLocked: false,
    quotaReached: false,
    payoutAccountMissing: false,
    reviewExpired: false,
    planAllowsAdjustment: true
  },
  serverTime: '2026-12-20T02:00:00Z'
});

let container: HTMLDivElement;
let root: Root;

const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

const render = () =>
  act(() => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <SitterOrderDetail orderId="order-1" />
        </MemoryRouter>
      </QueryClientProvider>
    );
  });

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  state.detail = detail;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('SitterOrderDetail 免填標籤（SD-ORDER §9.2）', () => {
  it.each([
    ['REGULAR_OWNER', '免填：熟客'],
    ['SITTER_LISTED', '免填：熟客名單'],
    ['NO_ACTIVE_QUESTIONS', '免填：保母無題目']
  ])('%s →「%s」，不 console.warn', (reason, text) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    state.evaluation = evaluationOf(reason, reason === 'REGULAR_OWNER');
    render();
    expect(q('sitter-order-eval-questionnaire-exempt-label')?.textContent).toBe(text);
    expect(warn).not.toHaveBeenCalled();
  });

  it('未知值只顯示「免填」並 console.warn，不落入「保母無題目」', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    state.evaluation = evaluationOf('SOMETHING_NEW');
    render();
    expect(q('sitter-order-eval-questionnaire-exempt-label')?.textContent).toBe('免填');
    expect(warn).toHaveBeenCalled();
  });

  it('SITTER_LISTED 且 isRegularOwner=false → 不顯示熟客標記', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    state.evaluation = evaluationOf('SITTER_LISTED', false);
    render();
    expect(q('sitter-order-eval-questionnaire-exempt-label')?.textContent).toBe('免填：熟客名單');
    expect(q('sitter-order-eval-regular-badge')).toBeNull();
  });
});

describe('SitterOrderDetail 調解結果（SD-ORDER §9.2、PRD-020 AC-3.3 / 3.4）', () => {
  it('O17：取消結果「平台調解後取消」+ sitter-order-detail-mediation-result', () => {
    state.evaluation = null;
    state.detail = {
      ...detail,
      status: 'CANCELLED',
      cancellation: { cancelledBy: 'ADMIN', reasonCode: 'ADMIN_MEDIATED' },
      mediation: {
        outcome: 'CANCELLED',
        mediatedAt: '2026-12-05T06:30:00Z',
        basis: '服務未開始',
        adjustments: []
      }
    } as OrderDetail;
    render();
    expect(q('sitter-order-detail-cancel-result')?.textContent).toContain('平台調解後取消');
    const block = q('sitter-order-detail-mediation-result');
    expect(block?.textContent).toContain('已取消');
    expect(block?.textContent).toContain('無調解退款');
  });

  it('無 mediation（O11 / O12 結案）→ 不渲染調解結果區塊', () => {
    state.evaluation = null;
    state.detail = {
      ...detail,
      status: 'COMPLETED',
      completedAt: '2026-12-05T06:30:00Z'
    } as OrderDetail;
    render();
    expect(q('sitter-order-detail-mediation-result')).toBeNull();
  });
});

describe('SitterOrderDetail 服務期間（PRD-009 BR-27、CQ-18、SD-ORDER M41）', () => {
  const period = () => q('sitter-order-detail-service-period');

  it('不同日 →「first ~ last」，值元素不含標籤、每頁唯一', () => {
    state.detail = {
      ...detail,
      status: 'COMPLETED',
      firstServiceDate: '2026-11-21',
      lastServiceDate: '2026-11-23'
    };
    render();
    expect(
      container.querySelectorAll('[data-testid="sitter-order-detail-service-period"]')
    ).toHaveLength(1);
    expect(period()?.textContent).toBe('2026-11-21 ~ 2026-11-23');
  });

  it('同日 → 單一日期', () => {
    state.detail = {
      ...detail,
      status: 'COMPLETED',
      firstServiceDate: '2026-11-21',
      lastServiceDate: '2026-11-21'
    };
    render();
    expect(period()?.textContent).toBe('2026-11-21');
  });

  it('CANCELLED 仍渲染', () => {
    state.detail = {
      ...detail,
      status: 'CANCELLED',
      cancellation: { cancelledBy: 'OWNER', reasonCode: 'OWNER_WITHDRAWN' },
      firstServiceDate: '2026-11-21',
      lastServiceDate: '2026-11-23'
    };
    render();
    expect(period()?.textContent).toBe('2026-11-21 ~ 2026-11-23');
  });
});
