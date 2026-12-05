import { test, expect, type Page } from '@playwright/test';
import type {
  CancelledResponse,
  OrderDetail,
  OrderStatus,
  PaymentView,
  SubmissionItem
} from '../src/api/orderApi';
import type { VisitList } from '../src/api/fulfillApi';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import { apiPath, mockApi, ok, stateConflictReply } from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addDaysYmd,
  buildOrderCard,
  buildOrderDetail,
  buildOrderList,
  buildOrderVisitItem,
  buildPayment,
  buildSubmission,
  buildVisitList,
  buildVisitRow,
  taipeiDate
} from './support/orderFixtures';

/**
 * TS-026 飼主撤回預約（付款前）（mock）。
 * 以 mock 回應覆蓋「畫面依 E2 allowedActions / 回應渲染、前端送出內容」的步驟：WD-01、WD-02、WD-05、WD-07、WD-09、
 * WD-13、WD-14、WD-16、WD-18、WD-19、WD-33、WD-34。狀態轉移、權限、冪等、併發、排程、通知與 inspect 由 journey
 * `owner-withdraw-booking.spec.ts` 與後端 IT 負責。
 * （取代舊 owner-cancel-booking.spec.ts：舊端點 / 舊契約。）
 */

const ORDER_ID = 'a0000026-0000-4000-8000-000000000001';
const TODAY = taipeiDate(MOCK_SERVER_TIME);
const D = (n: number) => addDaysYmd(TODAY, n);
const TPE0 = (ymd: string) => `${addDaysYmd(ymd, -1)}T16:00:00Z`;

const VISITS = [D(4), D(5)].map((d, i) =>
  buildOrderVisitItem({ visitId: `visit-${i + 1}`, serviceDate: d })
);

const ownerDetail = (overrides: Partial<OrderDetail> = {}): OrderDetail =>
  buildOrderDetail({
    orderId: ORDER_ID,
    role: 'OWNER',
    status: 'PENDING',
    counterpart: { userId: 'sitter-w', displayName: '王保母' },
    firstServiceDate: D(4),
    lastServiceDate: D(5),
    reviewExpiresAt: TPE0(D(4)),
    baseAmount: 1000,
    visits: VISITS,
    allowedActions: ['WITHDRAW'],
    ...overrides
  });

const QUOTE = {
  original: { baseAmount: 1000, totalAmount: 1000, quotedAt: MOCK_SERVER_TIME },
  adjustments: [],
  totalAmount: 1000
};

const payment = (overrides: Partial<PaymentView> = {}): PaymentView =>
  buildPayment({ paymentId: 'payment-w', amount: 1000, dueAt: TPE0(D(3)), ...overrides });

const ppDetail = (overrides: Partial<OrderDetail> = {}): OrderDetail =>
  ownerDetail({
    status: 'PENDING_PAYMENT',
    quote: QUOTE,
    payments: [payment()],
    allowedActions: ['WITHDRAW'],
    ...overrides
  });

const cancelledDetail = (from: OrderDetail, reason?: string): OrderDetail => ({
  ...from,
  status: 'CANCELLED',
  visits: VISITS.map((v) => ({ ...v, status: 'CANCELLED' })),
  cancellation: {
    cancelledBy: 'OWNER',
    reasonCode: 'OWNER_WITHDRAWN',
    ...(reason ? { reason } : {}),
    cancelledAt: MOCK_SERVER_TIME
  },
  payments: (from.payments ?? []).map((p) => ({
    ...p,
    status: 'VOID',
    voidedAt: MOCK_SERVER_TIME
  })),
  allowedActions: []
});

const cancelledResponse = (): CancelledResponse => ({
  orderId: ORDER_ID,
  status: 'CANCELLED',
  cancelledBy: 'OWNER'
});

interface OrderMockState {
  detail: OrderDetail;
  payments?: PaymentView[];
  submissions?: Record<string, SubmissionItem[]>;
}

const visitListOf = (detail: OrderDetail): VisitList =>
  buildVisitList(
    (detail.visits ?? []).map((v) =>
      buildVisitRow({ visitId: v.visitId, serviceDate: v.serviceDate, status: v.status })
    ),
    { orderId: detail.orderId, orderStatus: detail.status }
  );

/** 訂單詳情頁的 E2、E10、E12、F1、E18 一次接好，回應讀 state（本檔局部 helper） */
async function mockOrderApis(page: Page, s: OrderMockState) {
  const id = s.detail.orderId;
  await mockApi(page, 'GET', apiPath.order(id), () => ok(s.detail));
  await mockApi(page, 'GET', apiPath.payments(id), () => ok(s.payments ?? s.detail.payments ?? []));
  await mockApi(page, 'GET', /^\/api\/orders\/[^/]+\/payments\/[^/]+\/submissions$/, (_r, url) =>
    ok(s.submissions?.[url.pathname.split('/')[5]] ?? [])
  );
  await mockApi(page, 'GET', apiPath.visits(id), () => ok(visitListOf(s.detail)));
  await mockApi(page, 'GET', apiPath.modifications(id), ok([]));
}

/** E8：成功時把 state 改成取消後的 E2 */
async function mockWithdraw(page: Page, state: OrderMockState) {
  return mockApi(page, 'POST', apiPath.withdraw(ORDER_ID), (req) => {
    const reason = (req.postDataJSON() as { reason?: string }).reason;
    state.detail = cancelledDetail(state.detail, reason?.trim() || undefined);
    state.payments = state.detail.payments;
    return ok(cancelledResponse());
  });
}

const badge = (page: Page) => page.getByTestId('order-status-badge').first();
const withdrawBtn = (page: Page) => page.getByTestId('owner-order-detail-btn-withdraw');

test.afterEach(({ page }) => assertNoUnmockedApi(page));

test.describe('TS-026 AC-1.1 評估中撤回', () => {
  test('WD-01 / WD-02：評估中顯示撤回鈕，填原因撤回後狀態已取消', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const state: OrderMockState = { detail: ownerDetail() };
    await mockOrderApis(page, state);
    const e8 = await mockWithdraw(page, state);

    await step('WD-01 飼主開評估中訂單：出現撤回鈕', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(badge(page)).toHaveText('待評估');
      await expect(withdrawBtn(page)).toBeVisible();
    });

    await step(
      'WD-02 撤回填「行程取消」確認：E8 恰 1 次、狀態「已取消」、撤回鈕消失',
      page,
      async () => {
        await withdrawBtn(page).click();
        await page.getByTestId('owner-order-withdraw-input-reason').fill('行程取消');
        await page.getByTestId('owner-order-withdraw-btn-confirm').click();
        await expect(badge(page)).toHaveText('已取消');
        await expect(withdrawBtn(page)).toHaveCount(0);
        await expect(page.getByTestId('owner-order-detail-cancel-result')).toContainText(
          '行程取消'
        );
        expect(e8).toHaveLength(1);
        expect(e8[0].body).toEqual({ expectedStatus: 'PENDING', reason: '行程取消' });
        expect(e8[0].idempotencyKey).toBeTruthy();
        return { e8: e8.map((c) => ({ body: c.body, status: c.status })) };
      }
    );
  });

  test('WD-05（飼主）：撤回後在歷史分頁、不在評估中分頁', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockApi(page, 'GET', apiPath.ownerOrders(), (_r, url) =>
      ok(
        url.searchParams.get('tab') === 'HISTORY'
          ? buildOrderList([
              buildOrderCard({
                orderId: ORDER_ID,
                status: 'CANCELLED',
                counterpartName: '王保母',
                netPaid: 0,
                terminalAt: MOCK_SERVER_TIME
              })
            ])
          : buildOrderList()
      )
    );
    await step('WD-05 飼主評估中分頁沒有該訂單', page, async () => {
      await page.goto('/owner/orders');
      await page.getByTestId('owner-orders-tab-evaluating').click();
      await expect(page.getByTestId('owner-orders-empty')).toBeVisible();
      await expect(page.getByTestId(`owner-order-card-${ORDER_ID}`)).toHaveCount(0);
    });
    await step('WD-05 飼主歷史分頁出現該訂單（已取消）', page, async () => {
      await page.getByTestId('owner-orders-tab-history').click();
      await expect(
        page.getByTestId(`owner-order-card-${ORDER_ID}`).getByTestId('order-status-badge')
      ).toHaveText('已取消');
    });
  });

  test('WD-05（保母）：撤回後在保母歷史分頁、不在評估中分頁', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.sitterOrders(), (_r, url) =>
      ok(
        url.searchParams.get('tab') === 'HISTORY'
          ? buildOrderList([
              buildOrderCard({
                orderId: ORDER_ID,
                status: 'CANCELLED',
                counterpartName: '林飼主',
                netPaid: 0,
                terminalAt: MOCK_SERVER_TIME
              })
            ])
          : buildOrderList()
      )
    );
    await step('WD-05 保母評估中分頁沒有該訂單', page, async () => {
      await page.goto('/sitter/orders');
      await page.getByTestId('sitter-orders-tab-evaluating').click();
      await expect(page.getByTestId('sitter-orders-empty')).toBeVisible();
      await expect(page.getByTestId(`sitter-order-card-${ORDER_ID}`)).toHaveCount(0);
    });
    await step('WD-05 保母歷史分頁出現 sitter-order-card', page, async () => {
      await page.getByTestId('sitter-orders-tab-history').click();
      await expect(
        page.getByTestId(`sitter-order-card-${ORDER_ID}`).getByTestId('order-status-badge')
      ).toHaveText('已取消');
    });
  });

  test('WD-07：原因留空撤回 → E8 不帶原因、狀態已取消', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const state: OrderMockState = { detail: ownerDetail() };
    await mockOrderApis(page, state);
    const e8 = await mockWithdraw(page, state);
    await step(
      'WD-07 原因留空直接確認：E8 body 無 reason、狀態「已取消」、無原因文字',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await withdrawBtn(page).click();
        await page.getByTestId('owner-order-withdraw-btn-confirm').click();
        await expect(badge(page)).toHaveText('已取消');
        await expect(page.getByTestId('owner-order-detail-cancel-result')).not.toContainText(
          '原因：'
        );
        expect(e8).toHaveLength(1);
        const body = e8[0].body as { expectedStatus: string; reason?: string };
        expect(body.expectedStatus).toBe('PENDING');
        expect(body.reason ?? '').toBe('');
        return { e8Body: body };
      }
    );
  });

  test('WD-09：原因輸入 201 字 → 原因欄旁顯示「最多 200 字」、訂單仍評估中', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const state: OrderMockState = { detail: ownerDetail() };
    await mockOrderApis(page, state);
    const e8 = await mockWithdraw(page, state);
    await step('WD-09 原因欄輸入 201 個中文字：顯示「最多 200 字」，未撤回', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await withdrawBtn(page).click();
      await page.getByTestId('owner-order-withdraw-input-reason').fill('撤'.repeat(201));
      await expect(page.getByTestId('bottom-sheet-backdrop')).toContainText('最多 200 字');
      await expect(badge(page)).toHaveText('待評估');
      expect(e8.filter((c) => c.status === 200)).toHaveLength(0);
    });
  });
});

test.describe('TS-026 AC-1.2 ~ AC-1.4 待付款撤回與不可撤回狀態', () => {
  test('WD-13 / WD-14：待付款顯示報價明細與撤回鈕，不填原因撤回', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const state: OrderMockState = { detail: ppDetail() };
    await mockOrderApis(page, state);
    const e8 = await mockWithdraw(page, state);
    await step('WD-13 開待付款訂單：報價明細與撤回鈕', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(badge(page)).toHaveText('待付款');
      await expect(page.getByTestId('owner-order-detail-quote-breakdown')).toBeVisible();
      await expect(withdrawBtn(page)).toBeVisible();
    });
    await step(
      'WD-14 不填原因撤回：E8 expectedStatus=PENDING_PAYMENT、狀態「已取消」、付款已作廢',
      page,
      async () => {
        await withdrawBtn(page).click();
        await page.getByTestId('owner-order-withdraw-btn-confirm').click();
        await expect(badge(page)).toHaveText('已取消');
        await expect(page.getByTestId('payment-status')).toHaveText('已作廢');
        await expect(page.getByTestId('proof-submit-btn')).toHaveCount(0);
        expect(e8).toHaveLength(1);
        expect((e8[0].body as { expectedStatus: string }).expectedStatus).toBe('PENDING_PAYMENT');
        return { e8Body: e8[0].body };
      }
    );
  });

  test('WD-16：已上傳憑證 → 無撤回鈕、顯示無法撤回提示', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, {
      detail: ppDetail({
        payments: [payment({ status: 'SUBMITTED', currentSubmissionId: 'sub-w' })],
        allowedActions: []
      }),
      submissions: { 'payment-w': [buildSubmission({ submissionId: 'sub-w' })] }
    });
    await step(
      'WD-16 開已上傳憑證訂單：無撤回鈕、提示「已上傳付款憑證，無法撤回…」',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(badge(page)).toHaveText('待付款');
        await expect(withdrawBtn(page)).toHaveCount(0);
        await expect(page.getByTestId('owner-order-detail-withdraw-blocked-message')).toHaveText(
          '已上傳付款憑證，無法撤回；如需取消請與保母聯繫'
        );
      }
    );
  });

  for (const [id, status, label] of [
    ['WD-18', 'CONFIRMED', '已確認'],
    ['WD-19', 'IN_PROGRESS', '服務進行中']
  ] as const) {
    test(`${id}：${status} 無撤回鈕、改顯示「申請變更」`, async ({ page }) => {
      await mockDemoSession(page, 'client');
      await mockOrderApis(page, {
        detail: ppDetail({
          status: status as OrderStatus,
          payments: [payment({ status: 'VERIFIED', verifiedAt: MOCK_SERVER_TIME })],
          visits:
            status === 'IN_PROGRESS'
              ? [{ ...VISITS[0], status: 'IN_PROGRESS' }, VISITS[1]]
              : VISITS,
          allowedActions: ['REQUEST_MODIFICATION']
        })
      });
      await step(`${id} 開 ${status} 訂單：無撤回鈕、出現「申請變更」`, page, async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(badge(page)).toHaveText(label);
        await expect(withdrawBtn(page)).toHaveCount(0);
        await expect(page.getByTestId('owner-order-detail-btn-modify')).toHaveText('申請變更');
      });
    });
  }
});

test.describe('TS-026 AC-1.7 畫面過期', () => {
  test('WD-33 / WD-34：保母已報價後在舊畫面撤回 → 提示重新整理；重整後可撤回', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const state: OrderMockState = { detail: ownerDetail() };
    await mockOrderApis(page, state);
    const e8 = await mockApi(page, 'POST', apiPath.withdraw(ORDER_ID), () => {
      // 保母已在背景報價
      state.detail = ppDetail();
      return stateConflictReply('ORDER_STATE_CONFLICT', 'PENDING_PAYMENT');
    });
    await step(
      'WD-33 舊畫面（評估中）撤回：E8 expectedStatus=PENDING → 提示「訂單狀態已變更，請重新整理」',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(badge(page)).toHaveText('待評估');
        await withdrawBtn(page).click();
        await page.getByTestId('owner-order-withdraw-btn-confirm').click();
        await expect(page.getByTestId('bottom-sheet-backdrop').getByRole('alert')).toHaveText(
          '訂單狀態已變更，請重新整理'
        );
        expect(e8).toHaveLength(1);
        expect((e8[0].body as { expectedStatus: string }).expectedStatus).toBe('PENDING');
      }
    );
    await step('WD-34 重新整理：顯示報價明細與撤回鈕', page, async () => {
      await page.reload();
      await expect(badge(page)).toHaveText('待付款');
      await expect(page.getByTestId('owner-order-detail-quote-breakdown')).toContainText('$ 1,000');
      await expect(withdrawBtn(page)).toBeVisible();
    });
  });
});
