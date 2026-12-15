import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { NotificationItemsResponse } from '../../api/notificationApi';
import { NotificationDetailPage } from './NotificationDetailPage';

/** SD-NOTIFY §9.2 第二層分頁：換頁後總數變少（NC2 清理 / 404 重抓）→ 退回最後一頁，不出現 page > total */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { state } = vi.hoisted(() => ({
  state: { query: {} as Record<string, unknown>, pages: [] as number[] }
}));

vi.mock('../../contexts/useRole', () => ({
  useRole: () => ({ currentRole: 'sitter' })
}));
vi.mock('../../hooks/useNotifications', () => ({
  NOTIFICATION_PAGE_SIZE: 20,
  useNotificationItemsQuery: (_role: string, _key: string, page: number) => {
    state.pages.push(page);
    return state.query;
  },
  useMarkNotificationReadMutation: () => ({ isPending: false, mutateAsync: vi.fn() })
}));

const item = (id: string) => ({
  id,
  type: 'ORDER_ACTIVATED',
  category: 'ORDER_AFFAIR',
  title: id,
  content: id,
  isRead: true,
  createdAt: '2026-12-10T02:00:00Z'
});

const success = (data: NotificationItemsResponse) => {
  state.query = { isPending: false, isError: false, isFetching: false, data, refetch: vi.fn() };
};

let container: HTMLDivElement;
let root: Root;

const render = () =>
  act(() => {
    root.render(
      <MemoryRouter initialEntries={['/sitter/notifications/platform']}>
        <NotificationDetailPage subjectKey="platform" knownRoutes={[]} />
      </MemoryRouter>
    );
  });

const q = (testId: string) => container.querySelector(`[data-testid="${testId}"]`);

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  state.pages = [];
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('NotificationDetailPage 分頁', () => {
  it('換到第 2 頁後總數縮成 1 頁 → 退回第 1 頁、顯示 1 / 1', async () => {
    success({ content: [item('n1')], page: 0, size: 20, totalElements: 25 });
    render();
    expect(container.textContent).toContain('1 / 2');
    await act(async () => {
      (q('notification-detail-btn-next') as HTMLButtonElement).click();
    });
    expect(state.pages.at(-1)).toBe(1);

    // 第 2 頁抓回來時總數已變 5（其餘被清理）
    success({ content: [], page: 1, size: 20, totalElements: 5 });
    render();
    expect(state.pages.at(-1)).toBe(0);
    expect(container.textContent).not.toMatch(/2 \/ 1/);
    expect(q('notification-detail-btn-next')).toBeNull();
  });
});
