import { describe, expect, it } from 'vitest';
import type { RouteObject } from 'react-router-dom';
import { resolveNotificationLink } from './resolveNotificationLink';

/**
 * PRD-014 AC-2.4 情境 2、BR-17、EX-19（SD-NOTIFY §9.2、審查 I4 / R2-S4）：
 * 依序 舊路徑相容 → getSafeRedirectTarget → matchRoutes 比對已知路由；六個向量逐一回 fallback。
 * 已知路由以 routes.tsx 的同構子集（含 pathless layout route）代表。
 */
const knownRoutes: RouteObject[] = [
  { path: '/login' },
  {
    // RequireAuth / App / RequireRole 皆為 pathless layout
    children: [
      {
        children: [
          { path: '/sitter/orders' },
          { path: '/sitter/orders/:orderId' },
          { path: '/sitter/kyc' },
          { path: '/sitter/notifications' },
          { path: '/owner/orders' },
          { path: '/owner/orders/:orderId' },
          { path: '/owner/notifications' },
          { path: '/orders/:orderId/modifications/:modificationId' },
          { path: '/orders/:orderId/visits/:visitId/care-log' }
        ]
      }
    ]
  }
];

const FALLBACK = '/sitter/notifications';
const resolve = (linkPath: string | null | undefined) =>
  resolveNotificationLink(linkPath, FALLBACK, knownRoutes);

describe('resolveNotificationLink', () => {
  it.each([
    '//evil.example',
    '/\\evil.example',
    'https://evil.example',
    'javascript:alert(1)',
    '/%09/evil.example',
    '%2F%2Fevil.example'
  ])('不安全連結 %s → fallback', (vector) => {
    expect(resolve(vector)).toBe(FALLBACK);
  });

  it('缺 linkPath → fallback', () => {
    expect(resolve(undefined)).toBe(FALLBACK);
    expect(resolve('')).toBe(FALLBACK);
  });

  it('站內但不在已知路由 → fallback', () => {
    expect(resolve('/not-a-page')).toBe(FALLBACK);
    expect(resolve('/sitter/orders/1/unknown')).toBe(FALLBACK);
  });

  it('已知路由原樣導向（含 query）', () => {
    expect(resolve('/sitter/orders/abc')).toBe('/sitter/orders/abc');
    expect(resolve('/sitter/orders?tab=history')).toBe('/sitter/orders?tab=history');
    expect(resolve('/orders/o1/visits/v1/care-log')).toBe('/orders/o1/visits/v1/care-log');
  });

  it('舊路徑相容轉換', () => {
    expect(resolve('/client/orders')).toBe('/owner/orders');
    expect(resolve('/client/orders/o1')).toBe('/owner/orders/o1');
    expect(resolve('/visits/report?orderId=o2')).toBe('/owner/orders/o2');
  });
});
