import { test, expect } from '@playwright/test';
import type { OrderDetail, OrderStatus } from '../src/api/orderApi';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import { apiPath, mockApi, ok } from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addMinutesIso,
  buildDoneVisitRow,
  buildOrderDetail,
  buildVisitList,
  buildVisitRow
} from './support/orderFixtures';

/**
 * Backlog 第 3 批 U5（驗收 P6）迴歸，改用 SD-ORDER / SD-FULFILL 新契約：
 * 訂單徽章與行程狀態一律顯示中文（src/components/ui/statusLabels.ts，SD-FRONTEND-SPEC §6.4），
 * 不漏出英文狀態碼。訂單只剩 baseline §3.1 七個主狀態；行程五個狀態（DONE + SYSTEM 另加註）。
 */
const ORDER_ID = 'a0000005-a700-4000-8000-0000000005a7';

const ORDER_LABELS: Record<OrderStatus, string> = {
  PENDING: '待評估',
  PENDING_PAYMENT: '待付款',
  CONFIRMED: '已確認',
  IN_PROGRESS: '服務進行中',
  DISPUTED: '爭議處理中',
  COMPLETED: '已結案',
  CANCELLED: '已取消'
};

test.afterEach(({ page }) => assertNoUnmockedApi(page));

test('飼主訂單詳情：七個訂單主狀態的徽章皆為中文', async ({ page }) => {
  await mockDemoSession(page, 'client');
  let detail: OrderDetail = buildOrderDetail({ orderId: ORDER_ID });
  await mockApi(page, 'GET', apiPath.order(ORDER_ID), () => ok(detail));
  await mockApi(page, 'GET', apiPath.visits(ORDER_ID), () =>
    ok(buildVisitList([], { orderId: ORDER_ID, orderStatus: detail.status }))
  );
  await mockApi(page, 'GET', apiPath.modifications(ORDER_ID), ok([]));

  for (const [code, label] of Object.entries(ORDER_LABELS) as [OrderStatus, string][]) {
    await step(`狀態 ${code} → ${label}`, page, async () => {
      detail = buildOrderDetail({
        orderId: ORDER_ID,
        status: code,
        ...(code === 'CANCELLED'
          ? { cancellation: { cancelledBy: 'OWNER', reasonCode: 'OWNER_WITHDRAWN' } }
          : {}),
        ...(code === 'COMPLETED' ? { completedAt: MOCK_SERVER_TIME } : {})
      });
      await page.goto(`/owner/orders/${ORDER_ID}`);
      const badge = page.getByTestId('order-status-badge');
      await expect(badge).toHaveAttribute('data-status', code);
      await expect(badge).toHaveText(label);
    });
  }
});

test('飼主訂單詳情行程列：五種行程狀態皆為中文、系統自動結束另加註', async ({ page }) => {
  await mockDemoSession(page, 'client');
  const rows = [
    buildVisitRow({ visitId: 'v-pending', status: 'PENDING', careLog: { submitted: false } }),
    buildVisitRow({
      visitId: 'v-progress',
      status: 'IN_PROGRESS',
      startedAt: addMinutesIso(MOCK_SERVER_TIME, -30),
      careLog: { submitted: false }
    }),
    buildDoneVisitRow({ visitId: 'v-done' }, { role: 'OWNER', submitted: true }),
    buildDoneVisitRow(
      { visitId: 'v-auto', completionSource: 'SYSTEM' },
      { role: 'OWNER', submitted: false }
    ),
    buildVisitRow({
      visitId: 'v-closed',
      status: 'CLOSED_BY_SYSTEM',
      closedAt: MOCK_SERVER_TIME,
      careLog: { submitted: false }
    }),
    buildVisitRow({
      visitId: 'v-cancelled',
      status: 'CANCELLED',
      cancelledAt: MOCK_SERVER_TIME,
      careLog: { submitted: false }
    })
  ];
  await mockApi(
    page,
    'GET',
    apiPath.order(ORDER_ID),
    ok(buildOrderDetail({ orderId: ORDER_ID, status: 'IN_PROGRESS' }))
  );
  await mockApi(
    page,
    'GET',
    apiPath.visits(ORDER_ID),
    ok(buildVisitList(rows, { orderId: ORDER_ID, orderStatus: 'IN_PROGRESS' }))
  );
  await mockApi(page, 'GET', apiPath.modifications(ORDER_ID), ok([]));

  await step(
    'IN_PROGRESS 訂單行程列：待執行 / 執行中 / 已完工 / 已完工 + 系統自動結束標記 / 系統結案 / 已取消',
    page,
    async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(page.getByTestId('order-status-badge')).toHaveText('服務進行中');
      const expected: Record<string, string> = {
        'v-pending': '待執行',
        'v-progress': '執行中',
        'v-done': '已完工',
        'v-auto': '已完工',
        'v-closed': '系統結案',
        'v-cancelled': '已取消'
      };
      for (const [id, text] of Object.entries(expected)) {
        await expect(page.getByTestId(`owner-order-detail-visit-status-${id}`)).toHaveText(text);
      }
      // V-74：系統自動結束為獨立標記，只出現在 v-auto
      await expect(
        page.locator('[data-testid^="owner-order-detail-visit-auto-completed-"]')
      ).toHaveCount(1);
      await expect(page.getByTestId('owner-order-detail-visit-auto-completed-v-auto')).toHaveText(
        '系統自動結束'
      );
      await expect(page.getByTestId('owner-order-detail')).not.toContainText(
        /\b(PENDING|IN_PROGRESS|DONE|CLOSED_BY_SYSTEM|CANCELLED)\b/
      );
    }
  );
});
