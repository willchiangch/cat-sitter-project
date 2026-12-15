import type { Role } from '../../contexts/useRole';
import { roleOfPrefixedPath } from '../notifications/notificationRoutes';

/**
 * BR-25 角色前綴路由守衛判定表（SD-NOTIFY §9.4、PRD-014 AC-2.5）。純函式，供 RoleRouteGuard 與 Vitest 共用。
 * - 無角色前綴（`/orders/…`、`/pets`、`/demo`）→ pass（AC-2.5 情境 4、CQ-11）
 * - 路由角色 = 目前角色 → pass
 * - 目前角色 ADMIN → pass（不提示、不呼叫 NA4，交給 RequireRole）
 * - NA4 載入中 → loading（不渲染目標頁）
 * - NA4 失敗或 `otherRoleAvailable = false` → pass（交給 RequireRole；不觸發動態建立 profile）
 * - `otherRoleAvailable = true` → prompt
 */
export type RoleGuardDecision =
  { kind: 'pass' } | { kind: 'loading' } | { kind: 'prompt'; routeRole: Exclude<Role, 'admin'> };

export type UnreadCountState =
  { status: 'pending' } | { status: 'error' } | { status: 'success'; otherRoleAvailable: boolean };

export const needsRoleCheck = (pathname: string, currentRole: Role): boolean => {
  const routeRole = roleOfPrefixedPath(pathname);
  return routeRole !== null && routeRole !== currentRole && currentRole !== 'admin';
};

export const decideRoleRoute = (
  pathname: string,
  currentRole: Role,
  unread: UnreadCountState
): RoleGuardDecision => {
  const routeRole = roleOfPrefixedPath(pathname);
  if (routeRole === null || routeRole === currentRole || currentRole === 'admin') {
    return { kind: 'pass' };
  }
  if (unread.status === 'pending') return { kind: 'loading' };
  if (unread.status === 'error' || !unread.otherRoleAvailable) return { kind: 'pass' };
  return { kind: 'prompt', routeRole };
};
