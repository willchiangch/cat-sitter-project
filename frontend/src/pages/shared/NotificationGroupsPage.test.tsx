import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { NotificationGroupsResponse } from '../../api/notificationApi';
import { NotificationGroupsPage } from './NotificationGroupsPage';

/**
 * PRD-014 AC-1.8 情境 3、AC-2.2、AC-2.6（SD-NOTIFY §9.1、§9.2、CQ-10）：
 * 平台群組置頂、已註銷 / 無名稱對象的顯示名稱、未讀 0 不顯示、空狀態。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { state } = vi.hoisted(() => ({
  state: {
    query: {} as Record<string, unknown>
  }
}));

vi.mock('../../contexts/useRole', () => ({
  useRole: () => ({ currentRole: 'sitter' })
}));
vi.mock('../../hooks/useNotifications', () => ({
  NOTIFICATION_PAGE_SIZE: 20,
  useNotificationGroupsQuery: () => state.query,
  useMarkAllNotificationsReadMutation: () => ({ isPending: false, isError: false, mutate: vi.fn() })
}));

const latest = (title: string) => ({
  notificationId: title,
  title,
  createdAt: '2026-12-10T02:00:00Z'
});

const success = (data: NotificationGroupsResponse) => {
  state.query = { isPending: false, isError: false, isFetching: false, data, refetch: vi.fn() };
};

let container: HTMLDivElement;
let root: Root;

const render = () =>
  act(() => {
    root.render(
      <MemoryRouter initialEntries={['/sitter/notifications']}>
        <NotificationGroupsPage />
      </MemoryRouter>
    );
  });

const q = (testId: string) => container.querySelector(`[data-testid="${testId}"]`);

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('NotificationGroupsPage', () => {
  it('平台通知置頂，其後依回應順序；已註銷 / 無名稱對象', () => {
    success({
      platform: { unreadCount: 1, latest: latest('實名認證已通過') },
      content: [
        {
          subjectUserId: 'a',
          subjectDisplayName: '飼主A',
          subjectClosed: false,
          unreadCount: 2,
          latest: latest('新預約申請')
        },
        { subjectUserId: 'closed', subjectClosed: true, unreadCount: 0, latest: latest('x') },
        { subjectUserId: 'noname', subjectClosed: false, unreadCount: 0, latest: latest('y') }
      ],
      page: 0,
      size: 20,
      totalElements: 3
    });
    render();
    const ids = [...container.querySelectorAll('a[data-testid^="notification-group-"]')].map((el) =>
      el.getAttribute('data-testid')
    );
    expect(ids).toEqual([
      'notification-group-platform',
      'notification-group-a',
      'notification-group-closed',
      'notification-group-noname'
    ]);
    expect(q('notification-group-platform-name')?.textContent).toBe('平台通知');
    expect(q('notification-group-a-unread')?.textContent).toBe('2');
    expect(q('notification-group-a-latest-time')?.textContent).toBe('2026-12-10 10:00');
    expect(q('notification-group-closed-name')?.textContent).toBe('已註銷使用者');
    expect(q('notification-group-closed-unread')).toBeNull();
    expect(q('notification-group-noname-name')?.textContent).toBe('未命名使用者');
  });

  it('無平台、無群組 → 目前沒有通知', () => {
    success({ content: [], page: 0, size: 20, totalElements: 0 });
    render();
    expect(q('notification-groups-empty')?.textContent).toBe('目前沒有通知');
  });
});
