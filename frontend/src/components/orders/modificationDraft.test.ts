import { describe, expect, it } from 'vitest';
import type { OrderDetail } from '../../api/orderApi';
import { removedVisitLabels, UNKNOWN_VISIT_LABEL } from './modificationDraft';

const V_CANCELLED = '28dbd866-0000-4000-8000-000000000001';
const V_ACTIVE = '3b1f0c2a-0000-4000-8000-000000000002';
const PLAN = 'plan-0000-4000-8000-000000000003';

const detail = (visits: OrderDetail['visits']): OrderDetail =>
  ({
    orderId: 'o1',
    status: 'CONFIRMED',
    role: 'OWNER',
    baseAmount: 0,
    serverTime: '2026-12-18T00:00:00Z',
    groups: [
      {
        orderItemId: 'i1',
        source: 'ORIGINAL',
        planId: PLAN,
        planTitle: '到府照護',
        serviceDates: [],
        dailyCount: 1,
        pets: []
      }
    ],
    visits
  }) as unknown as OrderDetail;

describe('removedVisitLabels', () => {
  it('同意前：行程仍在 E2 visits[]，顯示日期 + 方案名稱', () => {
    const d = detail([
      {
        visitId: V_CANCELLED,
        serviceDate: '2026-12-24',
        planId: PLAN,
        status: 'PENDING',
        careLogSubmitted: false
      }
    ]);
    expect(removedVisitLabels({ removeVisitIds: [V_CANCELLED] }, d)).toEqual([
      '2026-12-24 到府照護'
    ]);
  });

  it('同意後（J4-16 迴歸）：行程已取消、不在 visits[]，改用 E19 removeVisits，不得顯示 visitId 前綴', () => {
    const d = detail([
      {
        visitId: V_ACTIVE,
        serviceDate: '2026-12-20',
        planId: PLAN,
        status: 'PENDING',
        careLogSubmitted: false
      }
    ]);
    const labels = removedVisitLabels(
      {
        removeVisitIds: [V_CANCELLED],
        removeVisits: [
          { visitId: V_CANCELLED, serviceDate: '2026-12-24', planId: PLAN, planTitle: '到府照護' }
        ]
      },
      d
    );
    expect(labels).toEqual(['2026-12-24 到府照護']);
    expect(labels.join('')).not.toContain(V_CANCELLED.slice(0, 8));
  });

  it('removeVisits 缺 planTitle 時退回 groups 的方案名稱', () => {
    const labels = removedVisitLabels(
      {
        removeVisitIds: [V_CANCELLED],
        removeVisits: [{ visitId: V_CANCELLED, serviceDate: '2026-12-24', planId: PLAN }]
      },
      detail([])
    );
    expect(labels).toEqual(['2026-12-24 到府照護']);
  });

  it('兩邊都解析不到：顯示固定文字，不顯示 visitId', () => {
    const labels = removedVisitLabels({ removeVisitIds: [V_CANCELLED] }, detail([]));
    expect(labels).toEqual([UNKNOWN_VISIT_LABEL]);
    expect(labels.join('')).not.toContain(V_CANCELLED.slice(0, 8));
  });

  it('依 removeVisitIds 順序輸出', () => {
    const labels = removedVisitLabels(
      {
        removeVisitIds: [V_ACTIVE, V_CANCELLED],
        removeVisits: [
          { visitId: V_CANCELLED, serviceDate: '2026-12-24', planId: PLAN, planTitle: '到府照護' },
          { visitId: V_ACTIVE, serviceDate: '2026-12-20', planId: PLAN, planTitle: '到府照護' }
        ]
      },
      detail([])
    );
    expect(labels).toEqual(['2026-12-20 到府照護', '2026-12-24 到府照護']);
  });
});
