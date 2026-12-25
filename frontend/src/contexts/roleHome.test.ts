import { describe, expect, it } from 'vitest';
import { postLoginTarget, roleHomePath } from './roleHome';

/** SD-FRONTEND-SPEC §2.13：ADMIN 登入後預設 `/admin/tasks`；`/` 依角色轉址（routes.tsx RootRedirect） */
describe('roleHomePath（`/` 轉址目標）', () => {
  it.each([
    ['admin', '/admin/tasks'],
    ['client', '/demo'],
    ['sitter', '/demo'],
    [null, '/demo']
  ])('%s → %s', (role, path) => {
    expect(roleHomePath(role)).toBe(path);
  });
});

describe('postLoginTarget（LoginPage 登入成功導頁）', () => {
  it('ADMIN 無 redirect → /admin/tasks；OWNER / SITTER → /demo', () => {
    expect(postLoginTarget('', 'admin')).toBe('/admin/tasks');
    expect(postLoginTarget('', 'client')).toBe('/demo');
    expect(postLoginTarget('', 'sitter')).toBe('/demo');
    expect(postLoginTarget('', null)).toBe('/demo');
  });

  it('合法 redirect 照舊（不論角色）', () => {
    expect(postLoginTarget('?redirect=%2Fadmin%2Forders%2Fo-1', 'admin')).toBe('/admin/orders/o-1');
    expect(postLoginTarget('?redirect=%2Fsitter%2Forders%3Ftab%3Dx', 'sitter')).toBe(
      '/sitter/orders?tab=x'
    );
  });

  it.each(['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)'])(
    '不合法 redirect %s → ADMIN 退回 /admin/tasks',
    (raw) => {
      expect(postLoginTarget(`?redirect=${encodeURIComponent(raw)}`, 'admin')).toBe('/admin/tasks');
    }
  );
});
