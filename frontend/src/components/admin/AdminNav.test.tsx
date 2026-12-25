import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { RoleContext, type Role } from '../../contexts/useRole';
import AdminNav from './AdminNav';
import AdminLayout from './AdminLayout';

/**
 * SD-ORDER §1.10 AC-1.1、§9.1 `/admin/*` 共用導覽、§10.3 前端元件測試：
 * ADMIN 渲染 5 個 `admin-nav-*` 與目標路由；OWNER（client）/ SITTER 不渲染。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const roleValue = (currentRole: Role) => ({
  currentRole,
  toggleRole: vi.fn(),
  setRole: vi.fn(),
  isAuthLoading: false
});

const Where = () => <span data-testid="where">{useLocation().pathname}</span>;

const render = (role: Role, path = '/admin/tasks') =>
  act(() => {
    root.render(
      <RoleContext.Provider value={roleValue(role)}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route element={<AdminLayout />}>
              <Route path="*" element={<Where />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </RoleContext.Provider>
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

const navLinks = () =>
  Array.from(container.querySelectorAll<HTMLAnchorElement>('[data-testid^="admin-nav-"]'));

describe('AdminNav（SD-ORDER §9.1、PRD-020 AC-1.1）', () => {
  it('ADMIN：依序渲染 5 個入口、文字與目標路由', () => {
    render('admin');
    expect(
      navLinks().map((a) => [a.dataset.testid, a.textContent, a.getAttribute('href')])
    ).toEqual([
      ['admin-nav-tasks', '待辦', '/admin/tasks'],
      ['admin-nav-kyc', '實名認證審核', '/admin/kyc'],
      ['admin-nav-forbidden-keywords', '敏感詞庫', '/admin/forbidden-keywords'],
      ['admin-nav-subscription', '訂閱開通', '/admin/subscription'],
      ['admin-nav-sitters', '保母管理', '/admin/sitters']
    ]);
  });

  it('ADMIN：點入口導向對應路由，作用中項目標 aria-current', () => {
    render('admin');
    const kyc = container.querySelector<HTMLAnchorElement>('[data-testid="admin-nav-kyc"]')!;
    act(() => kyc.click());
    expect(container.querySelector('[data-testid="where"]')?.textContent).toBe('/admin/kyc');
    expect(kyc.getAttribute('aria-current')).toBe('page');
  });

  it.each<Role>(['client', 'sitter'])('%s：不渲染任何 admin-nav-*', (role) => {
    render(role);
    expect(navLinks()).toHaveLength(0);
    // 版面其餘照常（Outlet 仍渲染）
    expect(container.querySelector('[data-testid="where"]')).not.toBeNull();
  });

  it('AdminNav 單獨渲染於非 ADMIN 時回傳空', () => {
    act(() => {
      root.render(
        <RoleContext.Provider value={roleValue('client')}>
          <MemoryRouter>
            <AdminNav />
          </MemoryRouter>
        </RoleContext.Provider>
      );
    });
    expect(container.innerHTML).toBe('');
  });
});

describe('/admin/* 路由（SD-FRONTEND-SPEC §2.13、SD-ORDER M35）', () => {
  it('/admin/sitters 與 /admin/tasks 為已知路由（過渡轉址至 /admin/trust-scores）', async () => {
    const { matchRoutes } = await import('react-router-dom');
    const { getKnownRoutes } = await import('../../routes');
    for (const path of ['/admin/sitters', '/admin/tasks', '/admin/trust-scores']) {
      const m = matchRoutes(getKnownRoutes(), path);
      expect(m?.[m.length - 1].route.path, path).toBe(path);
    }
  });
});

describe('AdminNav 作用中項目', () => {
  const current = () =>
    navLinks()
      .filter((a) => a.getAttribute('aria-current') === 'page')
      .map((a) => a.dataset.testid);

  it.each([
    ['/admin/tasks', 'admin-nav-tasks'],
    ['/admin/kyc/sitters/s-1', 'admin-nav-kyc'],
    ['/admin/sitters', 'admin-nav-sitters'],
    ['/admin/trust-scores', 'admin-nav-sitters']
  ])('%s → 只有 %s 作用中', (path, testId) => {
    render('admin', path);
    expect(current()).toEqual([testId]);
  });

  it('保母管理連結仍指向 /admin/sitters（SD 過渡路由）', () => {
    render('admin', '/admin/trust-scores');
    expect(container.querySelector('[data-testid="admin-nav-sitters"]')?.getAttribute('href')).toBe(
      '/admin/sitters'
    );
  });

  it('/admin/orders/:id 不標任何入口', () => {
    render('admin', '/admin/orders/o-1');
    expect(current()).toEqual([]);
  });
});
