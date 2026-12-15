import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { decideRoleRoute } from './roleRouteGuardLogic';
import RoleRouteGuard from './RoleRouteGuard';
import type { Role } from '../../contexts/useRole';

/**
 * PRD-014 AC-2.5、BR-25、EX-22（SD-NOTIFY §9.4）：判定表（同角色、異角色有 / 無 profile、ADMIN、無前綴、
 * NA4 失敗）與元件行為（載入中、確認、取消、切換失敗視同取消）。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ok = (otherRoleAvailable: boolean) => ({ status: 'success', otherRoleAvailable }) as const;

describe('decideRoleRoute', () => {
  it.each<[string, Role, Parameters<typeof decideRoleRoute>[2], string]>([
    ['/sitter/orders/o1', 'sitter', ok(true), 'pass'], // 同角色
    ['/owner/orders/o1', 'sitter', ok(true), 'prompt'], // 異角色、有 profile
    ['/owner/visits', 'sitter', ok(true), 'prompt'], // 書籤，不區分來源
    ['/sitter/orders/o1', 'client', ok(false), 'pass'], // 異角色、無 profile → 交給 RequireRole
    ['/owner/orders/o1', 'admin', { status: 'pending' }, 'pass'], // ADMIN 不提示
    ['/orders/o1/visits/v1/care-log', 'sitter', ok(true), 'pass'], // 無前綴
    ['/pets', 'sitter', ok(true), 'pass'],
    ['/owner/orders/o1', 'sitter', { status: 'error' }, 'pass'], // NA4 失敗
    ['/owner/orders/o1', 'sitter', { status: 'pending' }, 'loading']
  ])('%s（目前 %s）→ %s', (pathname, role, unread, expected) => {
    expect(decideRoleRoute(pathname, role, unread).kind).toBe(expected);
  });

  it('prompt 帶路由角色', () => {
    expect(decideRoleRoute('/owner/orders/o1', 'sitter', ok(true))).toEqual({
      kind: 'prompt',
      routeRole: 'client'
    });
  });
});

// ---- 元件行為 ----

const { roleState, unreadState } = vi.hoisted(() => ({
  roleState: {
    currentRole: 'sitter' as Role,
    setRole: (async () => {}) as (role: Role) => Promise<void>
  },
  unreadState: {
    isPending: false,
    isError: false,
    data: undefined as
      { unreadCount: number; otherRoleHasUnread: boolean; otherRoleAvailable: boolean } | undefined
  }
}));

vi.mock('../../contexts/useRole', () => ({
  useRole: () => roleState
}));
vi.mock('../../hooks/useNotifications', () => ({
  useUnreadCountQuery: () => unreadState
}));

let container: HTMLDivElement;
let root: Root;

const LocationProbe = () => {
  const loc = useLocation();
  return <span data-testid="probe">{loc.pathname}</span>;
};

const renderAt = (path: string) =>
  act(() => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<RoleRouteGuard />}>
            <Route path="/owner/orders/:orderId" element={<div data-testid="owner-page" />} />
            <Route path="/sitter/notifications" element={<div data-testid="sitter-noti" />} />
            <Route path="/sitter/orders/:orderId" element={<div data-testid="sitter-page" />} />
          </Route>
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    );
  });

const q = (testId: string) => container.querySelector(`[data-testid="${testId}"]`);
const click = async (testId: string) => {
  await act(async () => {
    (q(testId) as HTMLButtonElement).click();
  });
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  roleState.currentRole = 'sitter';
  roleState.setRole = vi.fn(async () => {});
  unreadState.isPending = false;
  unreadState.isError = false;
  unreadState.data = { unreadCount: 0, otherRoleHasUnread: false, otherRoleAvailable: true };
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('RoleRouteGuard', () => {
  it('同角色直接渲染目標頁', () => {
    renderAt('/sitter/orders/o1');
    expect(q('role-switch-prompt')).toBeNull();
    expect(q('sitter-page')).not.toBeNull();
  });

  it('NA4 載入中顯示 loading，不渲染目標頁', () => {
    unreadState.isPending = true;
    unreadState.data = undefined;
    renderAt('/owner/orders/o1');
    expect(q('role-switch-guard-loading')).not.toBeNull();
    expect(q('owner-page')).toBeNull();
  });

  it('異角色顯示對話框與文案，目標頁未渲染', () => {
    renderAt('/owner/orders/o1');
    expect(q('role-switch-prompt-message')?.textContent).toBe('此頁面屬於飼主身分，是否切換？');
    expect(q('owner-page')).toBeNull();
  });

  it('取消 → 不切換、導目前角色通知中心', async () => {
    renderAt('/owner/orders/o1');
    await click('role-switch-prompt-btn-cancel');
    expect(roleState.setRole).not.toHaveBeenCalled();
    expect(q('probe')?.textContent).toBe('/sitter/notifications');
  });

  it('確認 → setRole(client) 後停在原網址', async () => {
    roleState.setRole = vi.fn(async (r: Role) => {
      roleState.currentRole = r;
    });
    renderAt('/owner/orders/o1');
    await click('role-switch-prompt-btn-confirm');
    expect(roleState.setRole).toHaveBeenCalledWith('client');
    expect(q('probe')?.textContent).toBe('/owner/orders/o1');
    expect(q('owner-page')).not.toBeNull();
  });

  it('切換失敗 → 視同取消並顯示錯誤', async () => {
    roleState.setRole = vi.fn(async () => {
      throw new Error('500');
    });
    renderAt('/owner/orders/o1');
    await click('role-switch-prompt-btn-confirm');
    expect(q('probe')?.textContent).toBe('/sitter/notifications');
    expect(q('role-switch-error')?.textContent).toBe('切換身分失敗，請稍後再試');
  });

  it('NA4 失敗不提示（交給 RequireRole）', () => {
    unreadState.isError = true;
    unreadState.data = undefined;
    renderAt('/owner/orders/o1');
    expect(q('role-switch-prompt')).toBeNull();
    expect(q('owner-page')).not.toBeNull();
  });
});
