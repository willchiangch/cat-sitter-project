import { getSafeRedirectTarget } from '../utils/safeRedirect';

/**
 * 角色首頁與登入後預設頁（SD-FRONTEND-SPEC §2.13、PRD-020 §4.1 / CQ-14）：
 * ADMIN → `/admin/tasks`；OWNER / SITTER（及無法判定）→ `/demo`。
 */
export const roleHomePath = (role: string | null | undefined): string =>
  role === 'admin' ? '/admin/tasks' : '/demo';

/** 登入成功後導向：有合法 `redirect`（§2.5）→ 該目標；否則依角色首頁 */
export const postLoginTarget = (search: string, role: string | null | undefined): string =>
  getSafeRedirectTarget(new URLSearchParams(search).get('redirect'), roleHomePath(role));
