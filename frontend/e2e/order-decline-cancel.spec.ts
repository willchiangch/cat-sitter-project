import { test, expect, type Page } from '@playwright/test';
import type {
  CancelledResponse,
  Evaluation,
  OrderDetail,
  PaymentView,
  SubmissionItem
} from '../src/api/orderApi';
import type { VisitList } from '../src/api/fulfillApi';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import {
  apiPath,
  errorReply,
  mockApi,
  ok,
  orderBusyReply,
  stateConflictReply
} from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addDaysYmd,
  buildEvaluation,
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
 * TS-027 保母婉拒、評估逾期與付款前保母取消（mock）。
 * - §2.7 QRM-01~05：TS 指定的模組步驟。
 * - 另以 mock 回應覆蓋旅程步驟中「畫面依回應渲染 / 前端互動」的部分（QR-01~05、QR-08~10、QR-25、QR-26、QR-34、
 *   QR-40、QR-41、QR-44~47、QR-49）；狀態轉移、權限、冪等、併發、排程與 inspect 由 journey
 *   `order-decline-expiry-cancel.spec.ts` 與後端 IT 負責。
 */

const ORDER_ID = 'a0000027-0000-4000-8000-000000000001';
const OWNER_ID = 'owner-27';
const PARTNER_ID = 'partner-27';
const TODAY = taipeiDate(MOCK_SERVER_TIME);
const D = (n: number) => addDaysYmd(TODAY, n);
const TPE0 = (ymd: string) => `${addDaysYmd(ymd, -1)}T16:00:00Z`;
const QUICK_REASONS = ['檔期已滿', '超出服務範圍', '無法照顧此類毛孩', '其他'];

const VISITS = [D(10), D(11), D(12)].map((d, i) =>
  buildOrderVisitItem({ visitId: `visit-${i + 1}`, serviceDate: d })
);

const baseDetail = (overrides: Partial<OrderDetail> = {}): OrderDetail =>
  buildOrderDetail({
    orderId: ORDER_ID,
    role: 'SITTER',
    status: 'PENDING',
    counterpart: { userId: OWNER_ID, displayName: '王小明' },
    firstServiceDate: D(10),
    lastServiceDate: D(12),
    reviewExpiresAt: TPE0(D(10)),
    baseAmount: 1800,
    visits: VISITS,
    allowedActions: ['QUOTE', 'DECLINE'],
    ...overrides
  });

const cancelledDetail = (
  role: 'OWNER' | 'SITTER',
  reasonCode: string,
  reason: string | undefined,
  cancelledBy: 'OWNER' | 'SITTER' | 'SYSTEM',
  overrides: Partial<OrderDetail> = {}
): OrderDetail =>
  baseDetail({
    role,
    status: 'CANCELLED',
    counterpart:
      role === 'OWNER'
        ? { userId: 'sitter-27', displayName: '王保母' }
        : { userId: OWNER_ID, displayName: '王小明' },
    visits: VISITS.map((v) => ({ ...v, status: 'CANCELLED' })),
    cancellation: {
      cancelledBy,
      reasonCode,
      ...(reason ? { reason } : {}),
      cancelledAt: MOCK_SERVER_TIME
    },
    allowedActions: [],
    ...overrides
  });

const initialPayment = (overrides: Partial<PaymentView> = {}): PaymentView =>
  buildPayment({ paymentId: 'payment-27', amount: 1800, dueAt: TPE0(D(9)), ...overrides });

const quotedDetail = (overrides: Partial<OrderDetail> = {}): OrderDetail =>
  baseDetail({
    status: 'PENDING_PAYMENT',
    quote: {
      original: { baseAmount: 1800, totalAmount: 1800, quotedAt: MOCK_SERVER_TIME },
      adjustments: [],
      totalAmount: 1800
    },
    payments: [initialPayment()],
    allowedActions: ['SITTER_CANCEL'],
    ...overrides
  });

const cancelledResponse = (): CancelledResponse => ({
  orderId: ORDER_ID,
  status: 'CANCELLED',
  cancelledBy: 'SITTER'
});

interface OrderMockState {
  detail: OrderDetail;
  evaluation?: Evaluation;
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

/** 訂單詳情頁的 E2、E5、E10、E12、F1、E18 一次接好，回應讀 state（本檔局部 helper） */
async function mockOrderApis(page: Page, s: OrderMockState) {
  const id = s.detail.orderId;
  await mockApi(page, 'GET', apiPath.order(id), () => ok(s.detail));
  await mockApi(page, 'GET', apiPath.evaluation(id), () =>
    s.evaluation && s.detail.status === 'PENDING'
      ? ok(s.evaluation)
      : stateConflictReply('ORDER_STATE_CONFLICT', s.detail.status)
  );
  await mockApi(page, 'GET', apiPath.payments(id), () => ok(s.payments ?? s.detail.payments ?? []));
  await mockApi(page, 'GET', /^\/api\/orders\/[^/]+\/payments\/[^/]+\/submissions$/, (_r, url) =>
    ok(s.submissions?.[url.pathname.split('/')[5]] ?? [])
  );
  await mockApi(page, 'GET', apiPath.visits(id), () => ok(visitListOf(s.detail)));
  await mockApi(page, 'GET', apiPath.modifications(id), ok([]));
}

async function openSitterPending(
  page: Page,
  evaluation: Evaluation = buildEvaluation({
    orderId: ORDER_ID,
    baseAmount: 1800,
    reviewExpiresAt: TPE0(D(10))
  })
) {
  await mockDemoSession(page, 'sitter');
  const state: OrderMockState = { detail: baseDetail(), evaluation };
  await mockOrderApis(page, state);
  return state;
}

const badge = (page: Page) => page.getByTestId('order-status-badge').first();
const sheet = (page: Page) => page.getByTestId('bottom-sheet-backdrop');

test.afterEach(({ page }) => assertNoUnmockedApi(page));

test.describe('TS-027 §2.1 婉拒確認框、成功與轉介入口', () => {
  test('QR-01 ~ QR-05：確認框內容、原因驗證、快速帶入、婉拒成功、轉介入口', async ({ page }) => {
    const state = await openSitterPending(page);
    const e7 = await mockApi(page, 'POST', apiPath.decline(ORDER_ID), () => {
      state.detail = cancelledDetail('SITTER', 'SITTER_DECLINED', '該週檔期已滿', 'SITTER');
      return ok(cancelledResponse());
    });
    await mockApi(
      page,
      'GET',
      '/api/sitter/trust-circle/referral-candidates',
      ok([{ sitterId: PARTNER_ID, displayName: '夥伴保母', available: true }])
    );
    const reason = page.getByTestId('sitter-order-decline-input-reason');
    const confirm = page.getByTestId('sitter-order-decline-btn-confirm');

    await step('QR-01 點婉拒：原因欄、4 個快速原因、通知說明', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await page.getByTestId('sitter-order-eval-btn-decline').click();
      await expect(reason).toBeVisible();
      for (const [i, text] of QUICK_REASONS.entries()) {
        await expect(page.getByTestId(`sitter-order-decline-btn-quick-reason-${i + 1}`)).toHaveText(
          text
        );
      }
      await expect(sheet(page)).toContainText('婉拒後飼主將收到通知，含您填寫的原因');
    });

    await step('QR-02 原因空白 / 半形空白 / 全形 + NBSP 時確認鈕停用', page, async () => {
      await expect(confirm).toBeDisabled();
      for (const v of ['   ', '　 ']) {
        await reason.fill(v);
        await expect(confirm).toBeDisabled();
      }
      expect(e7).toHaveLength(0);
    });

    await step(
      'QR-03 點快速原因 1 後在結尾續寫：值為「檔期已滿（12/10–12/12）」',
      page,
      async () => {
        await reason.fill('');
        await page.getByTestId('sitter-order-decline-btn-quick-reason-1').click();
        await expect(reason).toHaveValue('檔期已滿');
        await reason.press('End');
        await reason.pressSequentially('（12/10–12/12）');
        await expect(reason).toHaveValue('檔期已滿（12/10–12/12）');
      }
    );

    await step(
      'QR-04 改填「該週檔期已滿」確認：E7 恰 1 次帶 key，對話框改顯示轉介入口',
      page,
      async () => {
        await reason.fill('該週檔期已滿');
        await confirm.click();
        await expect(page.getByTestId('sitter-order-decline-btn-referral')).toHaveText(
          '轉介信任圈夥伴'
        );
        expect(e7).toHaveLength(1);
        expect(e7[0].body).toEqual({ reason: '該週檔期已滿' });
        expect(e7[0].idempotencyKey).toBeTruthy();
        return { e7: e7.map((c) => ({ body: c.body, status: c.status })) };
      }
    );

    await step('QR-05 點轉介入口：進入轉介選單，可見信任圈夥伴', page, async () => {
      await page.getByTestId('sitter-order-decline-btn-referral').click();
      await expect(page).toHaveURL(
        new RegExp(`/sitter/referral/${OWNER_ID}\\?orderId=${ORDER_ID}$`)
      );
      await expect(page.getByTestId(`referral-candidate-${PARTNER_ID}`)).toContainText('夥伴保母');
      expect(e7).toHaveLength(1);
    });
  });

  test('QR-02（201 字）：原因超長時顯示「原因最多 200 字」且確認鈕停用', async ({ page }) => {
    await openSitterPending(page);
    const e7 = await mockApi(page, 'POST', apiPath.decline(ORDER_ID), ok(cancelledResponse()));
    await step(
      'QR-02 原因填 201 字：顯示「原因最多 200 字」且確認鈕停用，未發出 E7',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await page.getByTestId('sitter-order-eval-btn-decline').click();
        await page.getByTestId('sitter-order-decline-input-reason').fill('字'.repeat(201));
        await expect(sheet(page)).toContainText('原因最多 200 字');
        await expect(page.getByTestId('sitter-order-decline-btn-confirm')).toBeDisabled();
        expect(e7).toHaveLength(0);
      }
    );
  });

  test('QR-08：飼主看到「保母已婉拒此預約」與原因，無撤回與付款區塊', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, {
      detail: cancelledDetail('OWNER', 'SITTER_DECLINED', '該週檔期已滿', 'SITTER')
    });
    await step('QR-08 飼主開訂單：徽章「已取消」、取消結果標題與原因', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(badge(page)).toHaveText('已取消');
      const result = page.getByTestId('owner-order-detail-cancel-result');
      await expect(result).toContainText('保母已婉拒此預約');
      await expect(result).toContainText('該週檔期已滿');
      await expect(page.getByTestId('owner-order-detail-btn-withdraw')).toHaveCount(0);
      await expect(page.getByTestId('payment-amount')).toHaveCount(0);
    });
  });

  test('QR-09：保母歷史分頁有該訂單、評估中沒有；訂單頁無報價 / 婉拒按鈕', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const detail = cancelledDetail('SITTER', 'SITTER_DECLINED', '該週檔期已滿', 'SITTER');
    await mockOrderApis(page, { detail });
    await mockApi(page, 'GET', apiPath.sitterOrders(), (_r, url) =>
      ok(
        url.searchParams.get('tab') === 'HISTORY'
          ? buildOrderList([
              buildOrderCard({
                orderId: ORDER_ID,
                status: 'CANCELLED',
                counterpartName: '王小明',
                netPaid: 0,
                terminalAt: MOCK_SERVER_TIME
              })
            ])
          : buildOrderList()
      )
    );
    await step('QR-09 評估中分頁沒有該訂單', page, async () => {
      await page.goto('/sitter/orders');
      await page.getByTestId('sitter-orders-tab-evaluating').click();
      await expect(page.getByTestId('sitter-orders-empty')).toBeVisible();
      await expect(page.getByTestId(`sitter-order-card-${ORDER_ID}`)).toHaveCount(0);
    });
    await step('QR-09 歷史分頁有該訂單', page, async () => {
      await page.getByTestId('sitter-orders-tab-history').click();
      await expect(
        page.getByTestId(`sitter-order-card-${ORDER_ID}`).getByTestId('order-status-badge')
      ).toHaveText('已取消');
    });
    await step('QR-09 開該訂單：無原價接單 / 調價 / 婉拒按鈕', page, async () => {
      await page.getByTestId(`sitter-order-card-${ORDER_ID}`).click();
      await expect(badge(page)).toHaveText('已取消');
      for (const id of [
        'sitter-order-eval-btn-quote-original',
        'sitter-order-eval-btn-quote-adjust',
        'sitter-order-eval-btn-decline'
      ]) {
        await expect(page.getByTestId(id)).toHaveCount(0);
      }
    });
  });

  test('QR-10：婉拒後直接關閉對話框，重開訂單頁無轉介入口', async ({ page }) => {
    const state = await openSitterPending(page);
    await mockApi(page, 'POST', apiPath.decline(ORDER_ID), () => {
      state.detail = cancelledDetail('SITTER', 'SITTER_DECLINED', '超出服務範圍', 'SITTER');
      return ok(cancelledResponse());
    });
    await step('QR-10 以快速原因「超出服務範圍」婉拒成功後關閉對話框', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await page.getByTestId('sitter-order-eval-btn-decline').click();
      await page.getByTestId('sitter-order-decline-btn-quick-reason-2').click();
      await page.getByTestId('sitter-order-decline-btn-confirm').click();
      await expect(page.getByTestId('sitter-order-decline-btn-referral')).toBeVisible();
      await sheet(page).getByRole('button', { name: '關閉' }).click();
      await expect(sheet(page)).toHaveCount(0);
    });
    await step('QR-10 重開歷史訂單頁：無轉介入口', page, async () => {
      await page.reload();
      await expect(badge(page)).toHaveText('已取消');
      await expect(page.getByTestId('sitter-order-decline-btn-referral')).toHaveCount(0);
    });
  });
});

test.describe('TS-027 §2.3 / §2.4 鎖定與期限後婉拒畫面', () => {
  test('QR-25：訂閱鎖定時婉拒仍可用，婉拒後出現轉介入口', async ({ page }) => {
    const state = await openSitterPending(
      page,
      buildEvaluation({
        orderId: ORDER_ID,
        baseAmount: 1800,
        precheck: {
          subscriptionLocked: true,
          quotaReached: false,
          payoutAccountMissing: false,
          reviewExpired: false,
          planAllowsAdjustment: true
        }
      })
    );
    const e7 = await mockApi(page, 'POST', apiPath.decline(ORDER_ID), () => {
      state.detail = cancelledDetail('SITTER', 'SITTER_DECLINED', '暫停接案', 'SITTER');
      return ok(cancelledResponse());
    });
    await step('QR-25 開評估頁：鎖定橫幅、婉拒 enabled', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await expect(page.getByTestId('sitter-order-eval-precheck-banner')).toContainText(
        '您的訂閱已到期或遭停權，暫時無法接新訂單'
      );
      await expect(page.getByTestId('sitter-order-eval-btn-decline')).toBeEnabled();
    });
    await step('QR-25 婉拒（原因「暫停接案」）：成功並出現轉介入口', page, async () => {
      await page.getByTestId('sitter-order-eval-btn-decline').click();
      await page.getByTestId('sitter-order-decline-input-reason').fill('暫停接案');
      await page.getByTestId('sitter-order-decline-btn-confirm').click();
      await expect(page.getByTestId('sitter-order-decline-btn-referral')).toBeVisible();
      expect(e7).toHaveLength(1);
    });
  });

  test('QR-26：評估期限已過仍可婉拒', async ({ page }) => {
    const state = await openSitterPending(
      page,
      buildEvaluation({
        orderId: ORDER_ID,
        baseAmount: 1800,
        precheck: {
          subscriptionLocked: false,
          quotaReached: false,
          payoutAccountMissing: false,
          reviewExpired: true,
          planAllowsAdjustment: true
        }
      })
    );
    const e7 = await mockApi(page, 'POST', apiPath.decline(ORDER_ID), () => {
      state.detail = cancelledDetail('SITTER', 'SITTER_DECLINED', '檔期已滿', 'SITTER');
      return ok(cancelledResponse());
    });
    await step('QR-26 開評估頁：期限提示、三顆報價鈕停用、婉拒 enabled', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await expect(page.getByText('此預約已超過評估期限')).toBeVisible();
      await expect(page.getByTestId('sitter-order-eval-btn-quote-original')).toBeDisabled();
      await expect(page.getByTestId('sitter-order-eval-btn-quote-adjust')).toBeDisabled();
      await expect(page.getByTestId('sitter-order-eval-btn-quote-submit')).toHaveCount(0);
      await expect(page.getByTestId('sitter-order-eval-btn-decline')).toBeEnabled();
    });
    await step('QR-26 婉拒（原因「檔期已滿」）：成功、徽章已取消', page, async () => {
      await page.getByTestId('sitter-order-eval-btn-decline').click();
      await page.getByTestId('sitter-order-decline-btn-quick-reason-1').click();
      await page.getByTestId('sitter-order-decline-btn-confirm').click();
      await expect(page.getByTestId('sitter-order-decline-btn-referral')).toBeVisible();
      await expect(badge(page)).toHaveText('已取消');
      expect(e7).toHaveLength(1);
      expect(e7[0].body).toEqual({ reason: '檔期已滿' });
    });
  });

  test('QR-34：評估逾期自動取消 → 飼主看到逾期標題', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, {
      detail: cancelledDetail('OWNER', 'REVIEW_EXPIRED', '保母未於期限內回覆', 'SYSTEM')
    });
    await step(
      'QR-34 飼主開訂單：取消結果標題「保母未於期限內回覆，預約已自動取消」',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(page.getByTestId('owner-order-detail-cancel-result')).toContainText(
          '保母未於期限內回覆，預約已自動取消'
        );
      }
    );
  });
});

test.describe('TS-027 §2.6 付款前保母取消畫面', () => {
  test('QR-40 / QR-41：取消對話框內容，送出成功後無轉介入口', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const state: OrderMockState = { detail: quotedDetail() };
    await mockOrderApis(page, state);
    const e9 = await mockApi(page, 'POST', apiPath.sitterCancel(ORDER_ID), () => {
      state.detail = cancelledDetail('SITTER', 'SITTER_CANCELLED', '臨時生病無法服務', 'SITTER', {
        payments: [initialPayment({ status: 'VOID', voidedAt: MOCK_SERVER_TIME })]
      });
      return ok(cancelledResponse());
    });
    await step('QR-40 點取消訂單：原因欄、4 個快速原因、通知說明', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await page.getByTestId('sitter-order-detail-btn-cancel').click();
      await expect(page.getByTestId('sitter-order-cancel-input-reason')).toBeVisible();
      for (const [i, text] of QUICK_REASONS.entries()) {
        await expect(page.getByTestId(`sitter-order-cancel-btn-quick-reason-${i + 1}`)).toHaveText(
          text
        );
      }
      await expect(sheet(page)).toContainText('取消後飼主將收到通知，含您填寫的原因');
    });
    await step(
      'QR-41 填「臨時生病無法服務」確認：E9 恰 1 次帶 key，成功畫面無轉介入口',
      page,
      async () => {
        await page.getByTestId('sitter-order-cancel-input-reason').fill('臨時生病無法服務');
        await page.getByTestId('sitter-order-cancel-btn-confirm').click();
        await expect(sheet(page)).toContainText('已取消此訂單');
        await expect(page.getByTestId('sitter-order-decline-btn-referral')).toHaveCount(0);
        expect(e9).toHaveLength(1);
        expect(e9[0].body).toEqual({ reason: '臨時生病無法服務' });
        expect(e9[0].idempotencyKey).toBeTruthy();
        return { e9: e9.map((c) => ({ body: c.body, status: c.status })) };
      }
    );
  });

  test('QR-44：保母取消後飼主頁無付款入口、顯示取消結果與原因', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, {
      detail: cancelledDetail('OWNER', 'SITTER_CANCELLED', '臨時生病無法服務', 'SITTER', {
        payments: [initialPayment({ status: 'VOID', voidedAt: MOCK_SERVER_TIME })]
      })
    });
    await step(
      'QR-44 飼主開訂單：無上傳元件、取消結果「保母已取消此訂單」含原因',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        const result = page.getByTestId('owner-order-detail-cancel-result');
        await expect(result).toContainText('保母已取消此訂單');
        await expect(result).toContainText('臨時生病無法服務');
        await expect(page.getByTestId('payment-status')).toHaveText('已作廢');
        await expect(page.getByTestId('proof-file-input')).toHaveCount(0);
        await expect(page.getByTestId('proof-submit-btn')).toHaveCount(0);
      }
    );
  });

  test('QR-45 / QR-46：飼主已上傳憑證時取消被擋，駁回後可取消', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const submission = buildSubmission({ submissionId: 'sub-27', lastFive: '12345' });
    const state: OrderMockState = {
      detail: quotedDetail({
        payments: [initialPayment({ status: 'SUBMITTED', currentSubmissionId: 'sub-27' })],
        allowedActions: []
      }),
      payments: [
        initialPayment({
          status: 'SUBMITTED',
          currentSubmissionId: 'sub-27',
          allowedActions: ['VERIFY', 'REJECT']
        })
      ],
      submissions: { 'payment-27': [submission] }
    };
    await mockOrderApis(page, state);
    const e15 = await mockApi(page, 'POST', apiPath.rejectPayment(ORDER_ID, 'payment-27'), () => {
      state.detail = quotedDetail({
        payments: [initialPayment()],
        allowedActions: ['SITTER_CANCEL']
      });
      state.payments = [initialPayment()];
      state.submissions = {
        'payment-27': [
          {
            ...submission,
            status: 'REJECTED',
            rejectReason: '金額不符',
            reviewedAt: MOCK_SERVER_TIME
          }
        ]
      };
      return ok({
        paymentId: 'payment-27',
        paymentStatus: 'UNPAID',
        submissionId: 'sub-27',
        submissionStatus: 'REJECTED'
      });
    });
    const e9 = await mockApi(page, 'POST', apiPath.sitterCancel(ORDER_ID), () => {
      state.detail = cancelledDetail('SITTER', 'SITTER_CANCELLED', '臨時有事', 'SITTER');
      state.payments = [initialPayment({ status: 'VOID', voidedAt: MOCK_SERVER_TIME })];
      return ok(cancelledResponse());
    });

    await step('QR-45 開訂單：顯示取消被擋提示與前往核對區塊的連結，無取消按鈕', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      const blocked = page.getByTestId('sitter-order-cancel-blocked-message');
      await expect(blocked).toHaveText('飼主已上傳付款憑證，請先核對或駁回');
      // 整句即為前往核對區塊的連結
      const link = blocked.getByTestId('sitter-order-cancel-blocked-link');
      await expect(link).toHaveText('飼主已上傳付款憑證，請先核對或駁回');
      await expect(link).toHaveAttribute('title', '前往核對區塊');
      await expect(page.getByTestId('sitter-order-detail-btn-cancel')).toHaveCount(0);
      await expect(page.getByTestId('btn-verify-payment')).toBeVisible();
    });

    await step('QR-46 駁回憑證（金額不符）：被擋提示消失、取消按鈕出現', page, async () => {
      await page.getByTestId('btn-reject-payment').click();
      await page.getByTestId('reject-reason-input').fill('金額不符');
      await page.getByTestId('reject-submit-btn').click();
      await expect(page.getByTestId('sitter-order-cancel-blocked-message')).toHaveCount(0);
      await expect(page.getByTestId('sitter-order-detail-btn-cancel')).toBeVisible();
      expect(e15).toHaveLength(1);
    });

    await step('QR-46 取消訂單（臨時有事）：成功', page, async () => {
      await page.getByTestId('sitter-order-detail-btn-cancel').click();
      await page.getByTestId('sitter-order-cancel-input-reason').fill('臨時有事');
      await page.getByTestId('sitter-order-cancel-btn-confirm').click();
      await expect(sheet(page)).toContainText('已取消此訂單');
      await expect(badge(page)).toHaveText('已取消');
      expect(e9).toHaveLength(1);
    });
  });

  test('QR-45（連結）：取消被擋提示內含前往核對區塊的連結', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, {
      detail: quotedDetail({
        payments: [initialPayment({ status: 'SUBMITTED', currentSubmissionId: 'sub-27' })],
        allowedActions: []
      }),
      payments: [
        initialPayment({
          status: 'SUBMITTED',
          currentSubmissionId: 'sub-27',
          allowedActions: ['VERIFY', 'REJECT']
        })
      ],
      submissions: { 'payment-27': [buildSubmission({ submissionId: 'sub-27' })] }
    });
    await step('QR-45 取消被擋提示內有連結，點擊後捲到核對按鈕所在處', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      const link = page.getByTestId('sitter-order-cancel-blocked-link');
      await expect(link).toHaveAttribute('title', '前往核對區塊');
      await expect(link).toHaveText('飼主已上傳付款憑證，請先核對或駁回');
      await link.click();
      await expect(page.getByTestId('btn-verify-payment')).toBeInViewport();
    });
  });

  for (const [id, current, message] of [
    ['QR-47', 'CONFIRMED', '訂單已成立，如需取消請申請訂單變更'],
    ['QR-49', 'CANCELLED', '訂單狀態已變更，請重新整理']
  ] as const) {
    test(`${id}：畫面過期時送出取消收到 ORDER_STATE_CONFLICT(${current})`, async ({ page }) => {
      await mockDemoSession(page, 'sitter');
      await mockOrderApis(page, { detail: quotedDetail() });
      const e9 = await mockApi(
        page,
        'POST',
        apiPath.sitterCancel(ORDER_ID),
        stateConflictReply('ORDER_STATE_CONFLICT', current)
      );
      await step(`${id} 開取消對話框填原因送出：顯示「${message}」`, page, async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await page.getByTestId('sitter-order-detail-btn-cancel').click();
        await page.getByTestId('sitter-order-cancel-input-reason').fill('臨時有事');
        await page.getByTestId('sitter-order-cancel-btn-confirm').click();
        await expect(sheet(page).getByRole('alert')).toHaveText(message);
        expect(e9).toHaveLength(1);
      });
    });
  }
});

test.describe('TS-027 §2.7 模組（mock）：真後端造不出的回應', () => {
  async function declineWith(page: Page, reason = '檔期已滿') {
    await page.goto(`/sitter/orders/${ORDER_ID}`);
    await page.getByTestId('sitter-order-eval-btn-decline').click();
    await page.getByTestId('sitter-order-decline-input-reason').fill(reason);
    await page.getByTestId('sitter-order-decline-btn-confirm').click();
  }

  test('QRM-01：婉拒成功後轉介送出失敗 → 提示可重試，婉拒不重送', async ({ page }) => {
    const state = await openSitterPending(page);
    const e7 = await mockApi(page, 'POST', apiPath.decline(ORDER_ID), () => {
      state.detail = cancelledDetail('SITTER', 'SITTER_DECLINED', '檔期已滿', 'SITTER');
      return ok(cancelledResponse());
    });
    await mockApi(
      page,
      'GET',
      '/api/sitter/trust-circle/referral-candidates',
      ok([{ sitterId: PARTNER_ID, displayName: '夥伴保母', available: true }])
    );
    const referral = await mockApi(page, 'POST', '/api/sitter/trust-circle/referrals', [
      errorReply(500, 'INTERNAL_ERROR'),
      { status: 204 }
    ]);

    await step('QRM-01 婉拒成功：訂單狀態顯示「已取消」並出現轉介入口', page, async () => {
      await declineWith(page);
      await expect(page.getByTestId('sitter-order-decline-btn-referral')).toBeVisible();
      await expect(badge(page)).toHaveText('已取消');
    });
    await step(
      'QRM-01 選一位夥伴送出轉介（API 500）：顯示「轉介未送出，請稍後再試」',
      page,
      async () => {
        await page.getByTestId('sitter-order-decline-btn-referral').click();
        await page.getByTestId(`referral-candidate-checkbox-${PARTNER_ID}`).check();
        await page.getByTestId('referral-submit-btn').click();
        await expect(page.getByTestId('referral-error')).toHaveText('轉介未送出，請稍後再試');
        await expect(page.getByTestId('referral-submit-btn')).toBeEnabled();
        expect(referral).toHaveLength(1);
      }
    );
    await step('QRM-01 再按送出：再次送出轉介請求成功，E7 仍只有 1 次', page, async () => {
      await page.getByTestId('referral-submit-btn').click();
      await expect(page.getByTestId('referral-success-banner')).toContainText('轉介已送出');
      expect(referral).toHaveLength(2);
      expect(referral[1].body).toMatchObject({
        orderId: ORDER_ID,
        recommendedSitterIds: [PARTNER_ID]
      });
      expect(e7).toHaveLength(1);
      return { referral: referral.map((c) => c.status), e7: e7.length };
    });
  });

  test('QRM-02：E7 連續兩次 ORDER_BUSY → 同 key 重試一次後提示系統忙碌', async ({ page }) => {
    await openSitterPending(page);
    const e7 = await mockApi(page, 'POST', apiPath.decline(ORDER_ID), [
      orderBusyReply(),
      orderBusyReply()
    ]);
    await step(
      'QRM-02 送出婉拒：恰 2 次 E7、key 相同，顯示「系統忙碌，請稍後再試」',
      page,
      async () => {
        await declineWith(page);
        await expect(sheet(page).getByRole('alert')).toHaveText('系統忙碌，請稍後再試');
        expect(e7).toHaveLength(2);
        expect(e7[0].idempotencyKey).toBeTruthy();
        expect(e7[1].idempotencyKey).toBe(e7[0].idempotencyKey);
        return { requests: e7.map((c) => ({ status: c.status, key: c.idempotencyKey })) };
      }
    );
  });

  test('QRM-03：E9 回 ORDER_STATE_CONFLICT(IN_PROGRESS) → 訂單已成立提示', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, { detail: quotedDetail() });
    await mockApi(
      page,
      'POST',
      apiPath.sitterCancel(ORDER_ID),
      stateConflictReply('ORDER_STATE_CONFLICT', 'IN_PROGRESS')
    );
    await step('QRM-03 送出取消：顯示「訂單已成立，如需取消請申請訂單變更」', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await page.getByTestId('sitter-order-detail-btn-cancel').click();
      await page.getByTestId('sitter-order-cancel-input-reason').fill('臨時有事');
      await page.getByTestId('sitter-order-cancel-btn-confirm').click();
      await expect(sheet(page).getByRole('alert')).toHaveText('訂單已成立，如需取消請申請訂單變更');
    });
  });

  test('QRM-04：E7 回 IDEMPOTENCY_KEY_REUSED → 「請重新操作」', async ({ page }) => {
    await openSitterPending(page);
    await mockApi(
      page,
      'POST',
      apiPath.decline(ORDER_ID),
      errorReply(422, 'IDEMPOTENCY_KEY_REUSED')
    );
    await step('QRM-04 送出婉拒：顯示「請重新操作」', page, async () => {
      await declineWith(page);
      await expect(sheet(page).getByRole('alert')).toHaveText('請重新操作');
    });
  });

  test('QRM-05：E7 依序回 403 FORBIDDEN / 403 ROLE_MISMATCH / 404 NOT_FOUND', async ({ page }) => {
    await openSitterPending(page);
    const e7 = await mockApi(page, 'POST', apiPath.decline(ORDER_ID), [
      errorReply(403, 'FORBIDDEN'),
      errorReply(403, 'ROLE_MISMATCH'),
      errorReply(404, 'NOT_FOUND')
    ]);
    const alert = () => sheet(page).getByRole('alert');
    await step('QRM-05 第 1 次送出（403 FORBIDDEN）：「無權限操作此訂單」', page, async () => {
      await declineWith(page);
      await expect(alert()).toHaveText('無權限操作此訂單');
    });
    await step('QRM-05 第 2 次送出（403 ROLE_MISMATCH）：「請切換至保母身分」', page, async () => {
      await page.getByTestId('sitter-order-decline-btn-confirm').click();
      await expect(alert()).toHaveText('請切換至保母身分');
    });
    await step('QRM-05 第 3 次送出（404 NOT_FOUND）：「找不到此訂單」', page, async () => {
      await page.getByTestId('sitter-order-decline-btn-confirm').click();
      await expect(alert()).toHaveText('找不到此訂單');
      expect(e7.map((c) => c.status)).toEqual([403, 403, 404]);
    });
  });
});
