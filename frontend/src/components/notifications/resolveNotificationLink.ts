import { matchRoutes, type RouteObject } from 'react-router-dom';
import { getSafeRedirectTarget } from '../../utils/safeRedirect';

/**
 * 通知 `linkPath` → 前端導向目標（SD-NOTIFY §9.2「點擊單則」、BR-17、EX-19；SD-FRONTEND-SPEC §2.5）。
 * 依序：
 * 1. 舊路徑相容轉換（資料不做 migration）：`/client/orders[/…]` → `/owner/orders[/…]`、
 *    `/visits/report?orderId={id}` → `/owner/orders/{id}`
 * 2. `getSafeRedirectTarget(linkPath, fallback)`：擋 `//`、`/\`、控制字元、空白、跨來源
 * 3. React Router `matchRoutes` 比對 `routes.tsx` 的已知路由：不匹配 → fallback
 *    （`/%09/evil.example` 這類通過第 2 步但不是站內頁的值在此被擋，審查 I4）
 *
 * fallback = 目前角色通知中心第一層 `/{role}/notifications`。`knownRoutes` 由呼叫方傳入
 * （routes.tsx 以 `createRoutesFromElements` 產生），避免本模組反向 import routes.tsx 造成循環依賴。
 */
export const resolveNotificationLink = (
  linkPath: string | null | undefined,
  fallback: string,
  knownRoutes: RouteObject[]
): string => {
  let candidate = linkPath ?? null;

  if (candidate === '/client/orders' || candidate?.startsWith('/client/orders/')) {
    candidate = candidate.replace(/^\/client\/orders/, '/owner/orders');
  } else if (candidate) {
    const legacyReport = /^\/visits\/report\?orderId=([^&]+)$/.exec(candidate);
    if (legacyReport) candidate = `/owner/orders/${legacyReport[1]}`;
  }

  const safe = getSafeRedirectTarget(candidate, fallback);
  if (safe === fallback) return fallback;

  const matches = matchRoutes(knownRoutes, safe);
  // 只有 pathless layout route 命中不算（layout 本身沒有 path，必須有葉節點帶 path 才是已知頁面）
  const leaf = matches?.[matches.length - 1];
  if (!leaf || leaf.route.path === undefined) return fallback;
  return safe;
};
