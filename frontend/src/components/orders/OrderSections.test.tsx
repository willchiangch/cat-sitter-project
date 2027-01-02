import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { ModificationSummary } from '../../api/orderApi';
import { ModificationHistory } from './OrderSections';

/**
 * SD-ORDER §10.3 前端元件測試（PRD-020 AC-3.6，M39）：變更歷史列依（status, endedReason）顯示；
 * 調解結束 →「平台調解結束」、neutral、data-ended-reason、說明；一般 REJECTED →「已拒絕」、danger、無說明。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { state } = vi.hoisted(() => ({ state: { data: [] as unknown[] } }));

vi.mock('../../hooks/useOrders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useOrders')>()),
  useModificationsQuery: () => ({
    data: state.data,
    isLoading: false,
    error: null,
    refetch: vi.fn()
  })
}));

const ORDER = 'order-1';
const NOTE = '已取消的行程維持取消，款項以平台調解結果為準';

const summary = (o: Partial<ModificationSummary>): ModificationSummary => ({
  modificationId: 'm-1',
  type: 'CHANGE',
  status: 'REJECTED',
  initiatedBy: 'OWNER',
  createdAt: '2026-12-02T02:00:00Z',
  endedAt: '2026-12-05T06:00:00Z',
  ...o
});

let container: HTMLDivElement;
let root: Root;

const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

const render = () =>
  act(() => {
    root.render(
      <MemoryRouter>
        <ModificationHistory orderId={ORDER} />
      </MemoryRouter>
    );
  });

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  state.data = [
    summary({ modificationId: 'm-med', endedReason: 'ADMIN_MEDIATED' }),
    summary({ modificationId: 'm-rej' })
  ];
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('ModificationHistory 調解結束的變更（PRD-020 AC-3.6）', () => {
  it('REJECTED + ADMIN_MEDIATED →「平台調解結束」、neutral、data-ended-reason、說明', () => {
    render();
    const chip = q('modification-history-status-m-med')!;
    expect(chip.textContent).toBe('平台調解結束');
    expect(chip.getAttribute('data-status')).toBe('REJECTED');
    expect(chip.getAttribute('data-tone')).toBe('neutral');
    expect(chip.getAttribute('data-ended-reason')).toBe('ADMIN_MEDIATED');
    expect(q('modification-history-mediated-note-m-med')?.textContent).toBe(NOTE);
    expect(q('modification-history-item-m-med')!.contains(chip)).toBe(true);
  });

  it('一般 REJECTED →「已拒絕」、danger、無 data-ended-reason、無說明', () => {
    render();
    const chip = q('modification-history-status-m-rej')!;
    expect(chip.textContent).toBe('已拒絕');
    expect(chip.getAttribute('data-status')).toBe('REJECTED');
    expect(chip.getAttribute('data-tone')).toBe('danger');
    expect(chip.hasAttribute('data-ended-reason')).toBe(false);
    expect(q('modification-history-mediated-note-m-rej')).toBeNull();
  });

  it('飼主 / 保母列為連結，進協商頁', () => {
    render();
    for (const id of ['m-med', 'm-rej']) {
      const row = q(`modification-history-item-${id}`)!;
      expect(row.tagName).toBe('A');
      expect(row.getAttribute('href')).toBe(`/orders/${ORDER}/modifications/${id}`);
    }
  });

  it('列內子元素不以 modification-history-item- 為前綴（前綴計數 = 列數）', () => {
    render();
    expect(container.querySelectorAll('[data-testid^="modification-history-item-"]')).toHaveLength(
      2
    );
  });
});
