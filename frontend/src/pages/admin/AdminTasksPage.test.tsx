import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { AdminTaskItem, AdminTaskStatus, Page } from '../../api/orderApi';
import AdminTasksPage from './AdminTasksPage';

/** SD-ORDER §9.1 `/admin/tasks`（PRD-020 §4.2、BR-3、AC-1.3 的畫面部分） */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { state } = vi.hoisted(() => ({
  state: {
    pages: {} as Record<string, unknown>,
    calls: [] as [string, number][]
  }
}));

vi.mock('../../hooks/useOrders', () => ({
  useAdminTasksQuery: (status: AdminTaskStatus, page: number) => {
    state.calls.push([status, page]);
    return { data: state.pages[status], isLoading: false, error: null, refetch: vi.fn() };
  }
}));

const pageOf = (content: AdminTaskItem[]): Page<AdminTaskItem> => ({
  content,
  page: 0,
  size: 20,
  totalElements: content.length
});

let container: HTMLDivElement;
let root: Root;
const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const Where = () => <span data-testid="where">{useLocation().pathname}</span>;

const render = () =>
  act(() => {
    root.render(
      <MemoryRouter initialEntries={['/admin/tasks']}>
        <Routes>
          <Route path="/admin/tasks" element={<AdminTasksPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    );
  });

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  state.pages = {};
  state.calls = [];
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('AdminTasksPage', () => {
  it('預設「待處理」（OPEN）：依 E28 順序列出類型、訂單、建立時間；點整列導向訂單頁', () => {
    state.pages.OPEN = pageOf([
      {
        taskId: 'T-A',
        type: 'INITIAL_PAYMENT_UNVERIFIED',
        orderId: 'aaaaaaaa-0000',
        status: 'OPEN',
        createdAt: '2026-12-01T02:00:00Z'
      },
      {
        taskId: 'T-B',
        type: 'SERVICE_DISPUTE',
        orderId: 'bbbbbbbb-0000',
        status: 'OPEN',
        createdAt: '2026-12-02T02:00:00Z'
      },
      {
        taskId: 'T-C',
        type: 'MODIFICATION_PAYMENT_DISPUTE',
        orderId: 'cccccccc-0000',
        status: 'OPEN',
        createdAt: '2026-12-03T02:00:00Z'
      }
    ]);
    render();
    expect(state.calls[0]).toEqual(['OPEN', 0]);
    expect(q('admin-tasks-tab-open')?.getAttribute('aria-selected')).toBe('true');
    const items = Array.from(container.querySelectorAll('[data-testid^="admin-task-item-"]'));
    expect(items.map((e) => (e as HTMLElement).dataset.testid)).toEqual([
      'admin-task-item-T-A',
      'admin-task-item-T-B',
      'admin-task-item-T-C'
    ]);
    expect(q('admin-task-item-T-A')?.textContent).toContain('首次付款待核對');
    expect(q('admin-task-item-T-A')?.textContent).toContain('2026-12-01 10:00');
    expect(q('admin-task-item-T-B')?.textContent).toContain('服務爭議');
    expect(q('admin-task-item-T-C')?.textContent).toContain('款項爭議');
    expect(q('admin-task-item-T-A')?.textContent).not.toContain('處理結果');
    act(() => q('admin-task-item-T-B')!.click());
    expect(q('where')?.textContent).toBe('/admin/orders/bbbbbbbb-0000');
  });

  it('「已處理」分頁：呼叫 RESOLVED、顯示處理結果', () => {
    state.pages.OPEN = pageOf([]);
    state.pages.RESOLVED = pageOf([
      {
        taskId: 'T-D',
        type: 'INITIAL_PAYMENT_UNVERIFIED',
        orderId: 'dddddddd-0000',
        status: 'RESOLVED',
        resolution: 'ADMIN_VOIDED',
        createdAt: '2026-11-30T02:00:00Z',
        resolvedAt: '2026-12-01T02:00:00Z'
      }
    ]);
    render();
    act(() => q('admin-tasks-tab-resolved')!.click());
    expect(state.calls.at(-1)).toEqual(['RESOLVED', 0]);
    expect(q('admin-tasks-tab-resolved')?.getAttribute('aria-selected')).toBe('true');
    expect(q('admin-task-item-T-D')?.textContent).toContain('平台已作廢');
  });

  it.each([
    ['open', '目前沒有待辦'],
    ['resolved', '目前沒有已處理的待辦']
  ])('%s 空狀態：admin-tasks-empty「%s」', (tab, text) => {
    state.pages.OPEN = pageOf([]);
    state.pages.RESOLVED = pageOf([]);
    render();
    act(() => q(`admin-tasks-tab-${tab}`)!.click());
    expect(q('admin-tasks-empty')?.textContent).toBe(text);
    expect(q('admin-tasks-page-indicator')).toBeNull();
    expect(q('admin-tasks-btn-prev-page')).toBeNull();
    expect(q('admin-tasks-btn-next-page')).toBeNull();
  });

  it('翻頁：第 1 頁上一頁停用、頁碼「1 / 3」；下一頁 → page=1；最後一頁下一頁停用；切分頁回第 1 頁', () => {
    const item: AdminTaskItem = {
      taskId: 'T-A',
      type: 'INITIAL_PAYMENT_UNVERIFIED',
      orderId: 'aaaaaaaa-0000',
      status: 'OPEN',
      createdAt: '2026-12-01T02:00:00Z'
    };
    state.pages.OPEN = { content: [item], page: 0, size: 20, totalElements: 41 };
    state.pages.RESOLVED = { content: [item], page: 0, size: 20, totalElements: 1 };
    render();
    const prev = () => q('admin-tasks-btn-prev-page') as HTMLButtonElement;
    const next = () => q('admin-tasks-btn-next-page') as HTMLButtonElement;
    expect(q('admin-tasks-page-indicator')?.textContent).toBe('1 / 3');
    expect(prev().disabled).toBe(true);
    expect(next().disabled).toBe(false);
    act(() => next().click());
    expect(state.calls.at(-1)).toEqual(['OPEN', 1]);
    expect(q('admin-tasks-page-indicator')?.textContent).toBe('2 / 3');
    expect(prev().disabled).toBe(false);
    act(() => next().click());
    expect(q('admin-tasks-page-indicator')?.textContent).toBe('3 / 3');
    expect(next().disabled).toBe(true);
    act(() => q('admin-tasks-tab-resolved')!.click());
    expect(state.calls.at(-1)).toEqual(['RESOLVED', 0]);
    expect(q('admin-tasks-page-indicator')?.textContent).toBe('1 / 1');
  });
});
