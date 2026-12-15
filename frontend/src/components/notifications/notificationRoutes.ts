import type { Role } from '../../contexts/useRole';

/**
 * 角色前綴路由（SD-NOTIFY §9.1、§9.4）：前端角色 `client` 對應網址前綴 `/owner`，`sitter` 對應 `/sitter`。
 */

/** 路由角色：`/owner/…` → client、`/sitter/…` → sitter，其餘（含 `/orders/…`、`/pets`）→ null */
export const roleOfPrefixedPath = (pathname: string): Exclude<Role, 'admin'> | null => {
  if (/^\/owner(\/|$)/.test(pathname)) return 'client';
  if (/^\/sitter(\/|$)/.test(pathname)) return 'sitter';
  return null;
};

/** 目前角色的通知中心第一層；ADMIN 沒有通知中心 → `/demo`（SD-NOTIFY §9.1 舊路由列） */
export const notificationsHomeOf = (role: Role): string => {
  if (role === 'client') return '/owner/notifications';
  if (role === 'sitter') return '/sitter/notifications';
  return '/demo';
};

/** 守衛對話框與錯誤文案用的身分名稱 */
export const roleDisplayName = (role: Role): string => {
  if (role === 'client') return '飼主';
  if (role === 'sitter') return '保母';
  return '管理員';
};
