import { test, expect, type Page } from '@playwright/test';
import type {
  Evaluation,
  OrderDetail,
  PaymentView,
  QuestionnaireExemptReason,
  QuoteResponse,
  SubmissionItem
} from '../src/api/orderApi';
import type { VisitList } from '../src/api/fulfillApi';
import { step, trackDialogs } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession, mockSessionApis } from './support/mockSession';
import {
  apiPath,
  errorReply,
  mockApi,
  ok,
  orderBusyReply,
  stateConflictReply,
  type MockCalls
} from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addDaysYmd,
  buildEvaluation,
  buildOrderCard,
  buildOrderDetail,
  buildOrderGroup,
  buildOrderList,
  buildOrderVisitItem,
  buildPayment,
  buildVisitList,
  buildVisitRow,
  taipeiDate
} from './support/orderFixtures';

/**
 * TS-006 保母訂單評估與報價（mock）。
 * - §2.12 QM-01~08：TS 指定的模組步驟（真後端造不出的回應）。
 * - 另以 mock 回應覆蓋 §2.1~§2.11 / §3 中「畫面依回應渲染」的步驟（Q-01、Q-02、Q-04~Q-06、Q-08、Q-10、Q-14、
 *   Q-20、Q-23、Q-25、Q-30、Q-33、Q-34、Q-40、Q-41、Q-43、Q-51、Q-71、Q-84、Q-90、Q-91、Q-E1、Q-E8）；
 *   狀態轉移、權限、冪等、併發、排程、inspect 斷言由 journey `order-evaluation-quote.spec.ts` 與後端 IT 負責。
 */

const ORDER_ID = 'a0000006-0000-4000-8000-000000000001';
const TODAY = taipeiDate(MOCK_SERVER_TIME);
const D = (n: number) => addDaysYmd(TODAY, n);
/** 日期 d 的 Asia/Taipei 00:00（UTC 表示） */
const TPE0 = (ymd: string) => `${addDaysYmd(ymd, -1)}T16:00:00Z`;
const PLAN_ID = 'plan-p';
const PET_M = 'pet-m';
const PET_N = 'pet-n';

const GROUPS = [
  buildOrderGroup({
    orderItemId: 'item-1',
    planId: PLAN_ID,
    planTitle: '到府餵食',
    unitPrice: 600,
    dates: [D(10), D(11)],
    dailyCount: 1,
    pets: [{ petId: PET_M, name: '咪咪', type: 'CAT', deleted: false }]
  }),
  buildOrderGroup({
    orderItemId: 'item-2',
    planId: PLAN_ID,
    planTitle: '到府餵食',
    unitPrice: 600,
    dates: [D(12)],
    dailyCount: 1,
    pets: [{ petId: PET_N, name: '奶油', type: 'CAT', deleted: false }]
  })
];

const VISITS = [D(10), D(11), D(12)].map((d, i) =>
  buildOrderVisitItem({ visitId: `visit-${i + 1}`, serviceDate: d, planId: PLAN_ID })
);

const evaluation = (overrides: Partial<Evaluation> = {}): Evaluation =>
  buildEvaluation({
    orderId: ORDER_ID,
    baseAmount: 1800,
    reviewExpiresAt: TPE0(D(10)),
    owner: { displayName: '王小明' },
    groups: GROUPS,
    questionnaire: {
      status: 'COMPLETED',
      answers: [
        {
          questionId: 'q1',
          questionText: '餵食頻率',
          questionType: 'INPUT',
          answer: '每天早晚各一次'
        },
        {
          questionId: 'q2',
          questionText: '貓咪是否怕生',
          questionType: 'RADIO',
          answer: '選項 1'
        },
        {
          questionId: 'q3',
          questionText: '需要的額外服務',
          questionType: 'CHECKBOX',
          answer: ['選項 1', '選項 3']
        }
      ]
    },
    ...overrides
  });

const pendingDetail = (overrides: Partial<OrderDetail> = {}): OrderDetail =>
  buildOrderDetail({
    orderId: ORDER_ID,
    role: 'SITTER',
    status: 'PENDING',
    counterpart: { userId: 'owner-1', displayName: '王小明' },
    firstServiceDate: D(10),
    lastServiceDate: D(12),
    reviewExpiresAt: TPE0(D(10)),
    baseAmount: 1800,
    groups: GROUPS,
    visits: VISITS,
    allowedActions: ['QUOTE', 'DECLINE'],
    ...overrides
  });

const initialPayment = (overrides: Partial<PaymentView> = {}): PaymentView =>
  buildPayment({
    paymentId: 'payment-init',
    amount: 1800,
    status: 'UNPAID',
    dueAt: TPE0(D(9)),
    escalateAt: '2026-12-10T18:00:00Z',
    ...overrides
  });

const quotedDetail = (
  role: 'OWNER' | 'SITTER',
  quote: OrderDetail['quote'],
  overrides: Partial<OrderDetail> = {}
): OrderDetail =>
  pendingDetail({
    role,
    status: 'PENDING_PAYMENT',
    counterpart:
      role === 'OWNER'
        ? { userId: 'sitter-1', displayName: '王保母' }
        : { userId: 'owner-1', displayName: '王小明' },
    quote,
    payments: [initialPayment({ amount: quote?.totalAmount ?? 1800 })],
    allowedActions: role === 'OWNER' ? ['WITHDRAW'] : ['SITTER_CANCEL'],
    ...overrides
  });

const quoteResponse = (overrides: Partial<QuoteResponse> = {}): QuoteResponse => ({
  orderId: ORDER_ID,
  status: 'PENDING_PAYMENT',
  baseAmount: 1800,
  surchargeAmount: 0,
  discountAmount: 0,
  totalAmount: 1800,
  quotedAt: MOCK_SERVER_TIME,
  payment: {
    paymentId: 'payment-init',
    amount: 1800,
    dueAt: TPE0(D(9)),
    escalateAt: '2026-12-10T18:00:00Z'
  },
  ...overrides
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
      buildVisitRow({
        visitId: v.visitId,
        serviceDate: v.serviceDate,
        planId: v.planId,
        name: '到府餵食',
        status: v.status
      })
    ),
    { orderId: detail.orderId, orderStatus: detail.status }
  );

/**
 * 訂單詳情頁會打的 API（E2、E5、E10、E12、F1、E18）一次接好，回應讀 state（測試中改 state 即換回應）。
 * 本檔局部 helper（support/* 由共用層擁有，不在此修改）。
 */
async function mockOrderApis(page: Page, s: OrderMockState) {
  const id = s.detail.orderId;
  await mockApi(page, 'GET', apiPath.order(id), () => ok(s.detail));
  await mockApi(page, 'GET', apiPath.evaluation(id), () =>
    s.evaluation ? ok(s.evaluation) : stateConflictReply('ORDER_STATE_CONFLICT', s.detail.status)
  );
  await mockApi(page, 'GET', apiPath.payments(id), () => ok(s.payments ?? s.detail.payments ?? []));
  await mockApi(page, 'GET', /^\/api\/orders\/[^/]+\/payments\/[^/]+\/submissions$/, (_r, url) =>
    ok(s.submissions?.[url.pathname.split('/')[5]] ?? [])
  );
  await mockApi(page, 'GET', apiPath.visits(id), () => ok(visitListOf(s.detail)));
  await mockApi(page, 'GET', apiPath.modifications(id), ok([]));
}

const quoteBtns = (page: Page) => ({
  original: page.getByTestId('sitter-order-eval-btn-quote-original'),
  adjust: page.getByTestId('sitter-order-eval-btn-quote-adjust'),
  submit: page.getByTestId('sitter-order-eval-btn-quote-submit')
});

async function expectQuoteBlocked(page: Page) {
  const b = quoteBtns(page);
  await expect(b.original).toBeDisabled();
  await expect(b.adjust).toBeDisabled();
  // 送出鈕只在調價表單展開時存在；調價鈕停用 → 表單無法展開，視同停用
  await expect(b.submit).toHaveCount(0);
  await expect(page.getByTestId('sitter-order-eval-btn-decline')).toBeEnabled();
}

const badge = (page: Page) => page.getByTestId('order-status-badge');

test.afterEach(({ page }) => assertNoUnmockedApi(page));

test.describe('TS-006 §2.1 評估頁內容與問卷答案', () => {
  test('Q-01 / Q-02 / Q-04 / Q-05：行程、金額、毛孩、問卷、已刪除毛孩與原價接單後留在原頁', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const state: OrderMockState = { detail: pendingDetail(), evaluation: evaluation() };
    await mockOrderApis(page, state);

    await step('Q-01 保母開評估頁：行程、單價、原始試算、飼主、毛孩、評估期限', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await expect(badge(page)).toHaveText('待評估');
      const main = page.getByTestId('sitter-order-detail');
      for (const d of [D(10), D(11), D(12)]) await expect(main).toContainText(d);
      await expect(main).toContainText('到府餵食');
      await expect(main).toContainText('$ 600 × 每日 1 次');
      await expect(main).toContainText('$ 1,800');
      await expect(main).toContainText('王小明');
      await expect(page.getByTestId(`sitter-order-eval-pet-${PET_M}`)).toBeVisible();
      await expect(page.getByTestId(`sitter-order-eval-pet-${PET_N}`)).toBeVisible();
      // M 在第 1 群組、N 在第 2 群組
      const groupBlocks = main.locator('.surface-block', {
        has: page.locator('[data-testid^="sitter-order-eval-pet-"]')
      });
      await expect(groupBlocks.nth(0).getByTestId(`sitter-order-eval-pet-${PET_M}`)).toBeVisible();
      await expect(groupBlocks.nth(1).getByTestId(`sitter-order-eval-pet-${PET_N}`)).toBeVisible();
      await expect(page.getByTestId('sitter-order-eval-review-expires-at')).toHaveText(
        `${D(10)} 00:00`
      );
      await expect(main).not.toContainText('工項');
      await expect(main).not.toContainText('SOP');
    });

    await step('Q-02 問卷區依序顯示 Q1~Q3 題目與答案，無按鈕與輸入框', page, async () => {
      const answers = page.getByTestId('sitter-order-eval-questionnaire-answers');
      await answers.scrollIntoViewIfNeeded();
      const items = answers.locator('.surface-block');
      await expect(items).toHaveCount(3);
      await expect(items.nth(0)).toContainText('餵食頻率');
      await expect(items.nth(0)).toContainText('每天早晚各一次');
      await expect(items.nth(1)).toContainText('選項 1');
      await expect(items.nth(2)).toContainText('選項 1、選項 3');
      await expect(answers.locator('button, input, textarea, select')).toHaveCount(0);
      await expect(page.getByText('要求填寫問卷')).toHaveCount(0);
      await expect(page.getByText('改為免填')).toHaveCount(0);
    });

    await step('Q-04 飼主刪除毛孩 M 後重新開評估頁：仍顯示 M 並標「已刪除」', page, async () => {
      const deletedGroups = [
        { ...GROUPS[0], pets: [{ ...GROUPS[0].pets[0], deleted: true }] },
        GROUPS[1]
      ];
      state.evaluation = evaluation({ groups: deletedGroups });
      state.detail = pendingDetail({ groups: deletedGroups });
      await page.reload();
      await expect(page.getByTestId(`sitter-order-eval-pet-${PET_M}`)).toBeVisible();
      await expect(page.getByTestId(`sitter-order-eval-pet-deleted-label-${PET_M}`)).toContainText(
        '已刪除'
      );
      await expect(quoteBtns(page).original).toBeEnabled();
    });

    const e6 = await mockApi(page, 'POST', apiPath.quote(ORDER_ID), () => {
      state.detail = quotedDetail('SITTER', {
        original: { baseAmount: 1800, totalAmount: 1800, quotedAt: MOCK_SERVER_TIME },
        adjustments: [],
        totalAmount: 1800
      });
      state.evaluation = undefined;
      return ok(quoteResponse());
    });

    await step('Q-05 點原價接單：留在原頁、未整頁 reload、徽章「待付款」', page, async () => {
      await page.evaluate(() => {
        (window as unknown as { __e2eNoReload?: boolean }).__e2eNoReload = true;
      });
      await quoteBtns(page).original.click();
      await expect(badge(page)).toHaveText('待付款');
      await expect(page).toHaveURL(new RegExp(`/sitter/orders/${ORDER_ID}$`));
      expect(
        await page.evaluate(() => (window as unknown as { __e2eNoReload?: boolean }).__e2eNoReload)
      ).toBe(true);
      await expect(quoteBtns(page).original).toHaveCount(0);
      expect(e6).toHaveLength(1);
      expect(e6[0].body).toEqual({ expectedAmount: 1800 });
      expect(e6[0].idempotencyKey).toBeTruthy();
      return { e6: e6.map((c) => ({ body: c.body, status: c.status })) };
    });
  });
});

test.describe('TS-006 §2.2 免填原因與熟客標記', () => {
  test('Q-06：保母無題目 → 「免填：保母無題目」、無熟客標記', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, {
      detail: pendingDetail({ questionnaireStatus: 'NOT_REQUIRED' }),
      evaluation: evaluation({
        isRegularOwner: false,
        questionnaire: { status: 'NOT_REQUIRED', exemptReason: 'NO_ACTIVE_QUESTIONS', answers: [] }
      })
    });
    await step('Q-06 開評估頁：免填標籤「免填：保母無題目」，無熟客徽章', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await expect(page.getByTestId('sitter-order-eval-questionnaire-exempt-label')).toHaveText(
        '免填：保母無題目'
      );
      await expect(page.getByTestId('sitter-order-eval-regular-badge')).toHaveCount(0);
    });
  });

  test('Q-08：熟客 → 「免填：熟客」與熟客徽章', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, {
      detail: pendingDetail({ questionnaireStatus: 'NOT_REQUIRED' }),
      evaluation: evaluation({
        isRegularOwner: true,
        questionnaire: { status: 'NOT_REQUIRED', exemptReason: 'REGULAR_OWNER', answers: [] }
      })
    });
    await step('Q-08 開評估頁：免填標籤「免填：熟客」、熟客徽章「熟客」', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await expect(page.getByTestId('sitter-order-eval-questionnaire-exempt-label')).toHaveText(
        '免填：熟客'
      );
      await expect(page.getByTestId('sitter-order-eval-regular-badge')).toHaveText('熟客');
    });
  });
});

test.describe('TS-006 §2.3 評估頁越權畫面', () => {
  test('Q-10：E2 回 403 FORBIDDEN → 「無權限操作此訂單」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.order(ORDER_ID), errorReply(403, 'FORBIDDEN'));
    await step('Q-10 他人保母開評估頁：顯示「無權限操作此訂單」', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await expect(page.getByRole('alert')).toContainText('無權限操作此訂單');
      await expect(quoteBtns(page).original).toHaveCount(0);
    });
  });

  test('Q-14：E2 回 404 NOT_FOUND → 「找不到此訂單」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const randomId = 'f0000000-0000-4000-8000-00000000dead';
    await mockApi(page, 'GET', apiPath.order(randomId), errorReply(404, 'NOT_FOUND'));
    await step('Q-14 開不存在的訂單：顯示「找不到此訂單」', page, async () => {
      await page.goto(`/sitter/orders/${randomId}`);
      await expect(page.getByRole('alert')).toContainText('找不到此訂單');
    });
  });
});

test.describe('TS-006 §2.4 報價預檢', () => {
  test('Q-20：訂閱鎖定 → 預檢橫幅、三鈕停用、婉拒可按', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, {
      detail: pendingDetail(),
      evaluation: evaluation({
        precheck: {
          subscriptionLocked: true,
          quotaReached: false,
          payoutAccountMissing: false,
          reviewExpired: false,
          planAllowsAdjustment: true
        }
      })
    });
    await step('Q-20 開評估頁：鎖定橫幅文案、三顆報價鈕停用、婉拒 enabled', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await expect(page.getByTestId('sitter-order-eval-precheck-banner')).toHaveText(
        '您的訂閱已到期或遭停權，暫時無法接新訂單'
      );
      await expectQuoteBlocked(page);
    });
  });

  test('Q-23 / Q-25：未設收款帳號 → 橫幅含設定連結，點擊進入收款帳號設定頁', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, {
      detail: pendingDetail(),
      evaluation: evaluation({
        precheck: {
          subscriptionLocked: false,
          quotaReached: false,
          payoutAccountMissing: true,
          reviewExpired: false,
          planAllowsAdjustment: true
        }
      })
    });
    await mockApi(page, 'GET', '/api/sitter/payment-info', ok({}));
    const banner = page.getByTestId('sitter-order-eval-precheck-banner');

    await step('Q-23 開評估頁：橫幅含「請先設定收款帳號」與設定連結，三鈕停用', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await expect(banner).toContainText('請先設定收款帳號');
      await expect(banner.getByRole('link')).toHaveAttribute('href', '/sitter/payment-settings');
      await expectQuoteBlocked(page);
    });

    await step('Q-25 點橫幅內連結：進入收款帳號設定頁', page, async () => {
      await banner.getByRole('link').click();
      await expect(page).toHaveURL(/\/sitter\/payment-settings$/);
      await expect(page.getByTestId('input-sitter-bank-account')).toBeVisible();
    });
  });
});

test.describe('TS-006 §2.5 原價接單', () => {
  test('Q-30 / Q-34：原價接單後留在原頁、列表重抓顯示「待付款」、報價元件消失', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const state: OrderMockState = { detail: pendingDetail(), evaluation: evaluation() };
    await mockOrderApis(page, state);
    const card = () =>
      buildOrderCard({
        orderId: ORDER_ID,
        status: state.detail.status,
        counterpartName: '王小明',
        firstServiceDate: D(10),
        lastServiceDate: D(12),
        baseAmount: 1800
      });
    const e4 = await mockApi(page, 'GET', apiPath.sitterOrders(), (_r, url) =>
      ok(url.searchParams.get('tab') === 'EVALUATING' ? buildOrderList([card()]) : buildOrderList())
    );
    const e6 = await mockApi(page, 'POST', apiPath.quote(ORDER_ID), () => {
      state.detail = quotedDetail('SITTER', {
        original: { baseAmount: 1800, totalAmount: 1800, quotedAt: MOCK_SERVER_TIME },
        adjustments: [],
        totalAmount: 1800
      });
      state.evaluation = undefined;
      return ok(quoteResponse());
    });

    await step('Q-30 從列表進入評估頁（列表卡片為「待評估」）', page, async () => {
      await page.goto('/sitter/orders');
      await page.getByTestId('sitter-orders-tab-evaluating').click();
      const c = page.getByTestId(`sitter-order-card-${ORDER_ID}`);
      await expect(c.getByTestId('order-status-badge')).toHaveText('待評估');
      await c.click();
      await expect(quoteBtns(page).original).toBeEnabled();
    });

    await step(
      'Q-30 點原價接單：URL 不變、未整頁 reload、徽章「待付款」、報價區塊消失',
      page,
      async () => {
        await page.evaluate(() => {
          (window as unknown as { __e2eNoReload?: boolean }).__e2eNoReload = true;
        });
        await quoteBtns(page).original.click();
        await expect(badge(page)).toHaveText('待付款');
        await expect(page).toHaveURL(new RegExp(`/sitter/orders/${ORDER_ID}$`));
        await expect(quoteBtns(page).original).toHaveCount(0);
        expect(
          await page.evaluate(
            () => (window as unknown as { __e2eNoReload?: boolean }).__e2eNoReload
          )
        ).toBe(true);
        expect(e6).toHaveLength(1);
        return { e6Body: e6[0].body };
      }
    );

    await step(
      'Q-30 以站內連結回 /sitter/orders：評估中分頁卡片顯示「待付款」（列表已重抓）',
      page,
      async () => {
        const before = e4.length;
        await page.getByText('🐾 WhiskerWatch').click();
        await page.getByRole('button', { name: '進入訂單管理 (保母端)' }).click();
        await page.getByTestId('sitter-orders-tab-evaluating').click();
        await expect(
          page.getByTestId(`sitter-order-card-${ORDER_ID}`).getByTestId('order-status-badge')
        ).toHaveText('待付款');
        expect(e4.length).toBeGreaterThan(before);
        expect(
          await page.evaluate(
            () => (window as unknown as { __e2eNoReload?: boolean }).__e2eNoReload
          )
        ).toBe(true);
      }
    );

    await step('Q-34 重新開已報價訂單：無任何報價按鈕與調價輸入框', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await expect(badge(page)).toHaveText('待付款');
      for (const id of [
        'sitter-order-eval-btn-quote-original',
        'sitter-order-eval-btn-quote-adjust',
        'sitter-order-eval-btn-quote-submit',
        'sitter-order-eval-input-surcharge',
        'sitter-order-eval-input-discount',
        'sitter-order-eval-input-pricing-notes'
      ]) {
        await expect(page.getByTestId(id)).toHaveCount(0);
      }
    });
  });

  test('Q-33：飼主報價明細三段（原價）與付款金額', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, {
      detail: quotedDetail('OWNER', {
        original: {
          baseAmount: 1800,
          surchargeAmount: 0,
          discountAmount: 0,
          totalAmount: 1800,
          quotedAt: MOCK_SERVER_TIME
        },
        adjustments: [],
        totalAmount: 1800
      })
    });
    await step(
      'Q-33 飼主開訂單：原報價段 $ 1,800 / 加價 $ 0 / 折扣 $ 0、無變更段、付款 $ 1,800',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        const bd = page.getByTestId('owner-order-detail-quote-breakdown');
        await expect(bd).toContainText('$ 1,800');
        await expect(page.getByTestId('order-detail-quote-original-total')).toHaveText('$ 1,800');
        await expect(page.locator('[data-testid^="order-detail-quote-modification-"]')).toHaveCount(
          0
        );
        await expect(page.getByTestId('order-detail-quote-current-total')).toHaveText('$ 1,800');
        await expect(page.getByTestId('payment-amount')).toHaveText('$ 1,800');
        await expect(page.getByTestId('order-total-amount')).toHaveCount(0);
        // TS 要求零值的加價 / 折扣列也要顯示（見回報 TS vs 實作差異）
        await expect(bd).toContainText(/加價\s*\$\s0/);
        await expect(bd).toContainText(/折扣\s*\$\s0/);
      }
    );
  });
});

test.describe('TS-006 §2.6 手動調價', () => {
  test('Q-40：調價表單（加價 300、折扣 100、原因）送出後留在原頁並顯示三段明細', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const state: OrderMockState = { detail: pendingDetail(), evaluation: evaluation() };
    await mockOrderApis(page, state);
    const adjustedQuote = {
      original: {
        baseAmount: 1800,
        surchargeAmount: 300,
        discountAmount: 100,
        pricingNotes: '車馬費；首次優惠',
        totalAmount: 2000,
        quotedAt: MOCK_SERVER_TIME
      },
      adjustments: [],
      totalAmount: 2000
    };
    const e6 = await mockApi(page, 'POST', apiPath.quote(ORDER_ID), () => {
      state.detail = quotedDetail('SITTER', adjustedQuote);
      state.evaluation = undefined;
      return ok(
        quoteResponse({
          surchargeAmount: 300,
          discountAmount: 100,
          totalAmount: 2000,
          payment: { paymentId: 'payment-init', amount: 2000 }
        })
      );
    });

    await step('Q-40 展開調價：填加價 300、折扣 100、原因，試算 $ 2,000', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await quoteBtns(page).adjust.click();
      await page.getByTestId('sitter-order-eval-input-surcharge').fill('300');
      await page.getByTestId('sitter-order-eval-input-discount').fill('100');
      await page.getByTestId('sitter-order-eval-input-pricing-notes').fill('車馬費；首次優惠');
      await expect(page.getByTestId('sitter-order-detail')).toContainText('$ 2,000');
    });

    await step(
      'Q-40 送出報價：留在原頁、徽章「待付款」、保母頁同一元件顯示三段明細',
      page,
      async () => {
        await quoteBtns(page).submit.click();
        await expect(badge(page)).toHaveText('待付款');
        await expect(page).toHaveURL(new RegExp(`/sitter/orders/${ORDER_ID}$`));
        const bd = page.getByTestId('owner-order-detail-quote-breakdown');
        await expect(bd).toContainText('$ 300');
        await expect(bd).toContainText('車馬費；首次優惠');
        await expect(page.getByTestId('order-detail-quote-original-total')).toHaveText('$ 2,000');
        await expect(page.getByTestId('order-detail-quote-current-total')).toHaveText('$ 2,000');
        expect(e6).toHaveLength(1);
        expect(e6[0].body).toEqual({
          expectedAmount: 1800,
          surchargeAmount: 300,
          discountAmount: 100,
          pricingNotes: '車馬費；首次優惠'
        });
        return { e6Body: e6[0].body };
      }
    );
  });

  test('Q-40（原因欄標示）：調價原因欄標示含「飼主會看到」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, { detail: pendingDetail(), evaluation: evaluation() });
    await step('Q-40 展開調價：原因欄標示含「飼主會看到」', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await quoteBtns(page).adjust.click();
      await expect(page.getByTestId('sitter-order-eval-input-pricing-notes')).toBeVisible();
      await expect(page.locator('label[for="eval-notes"]')).toContainText('飼主會看到');
    });
  });

  test('Q-41：飼主看調價後報價明細', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, {
      detail: quotedDetail('OWNER', {
        original: {
          baseAmount: 1800,
          surchargeAmount: 300,
          discountAmount: 100,
          pricingNotes: '車馬費；首次優惠',
          totalAmount: 2000,
          quotedAt: MOCK_SERVER_TIME
        },
        adjustments: [],
        totalAmount: 2000
      })
    });
    await step(
      'Q-41 飼主開訂單：基本價 / 加價 / 折扣 / 原因 / 原報價總額 / 目前總額',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        const bd = page.getByTestId('owner-order-detail-quote-breakdown');
        await expect(bd).toContainText('$ 1,800');
        await expect(bd).toContainText(/加價\s*\$\s300/);
        await expect(bd).toContainText(/折扣\s*-?\$\s100/);
        await expect(bd).toContainText('車馬費；首次優惠');
        await expect(page.getByTestId('order-detail-quote-original-total')).toHaveText('$ 2,000');
        await expect(page.locator('[data-testid^="order-detail-quote-modification-"]')).toHaveCount(
          0
        );
        await expect(page.getByTestId('order-detail-quote-current-total')).toHaveText('$ 2,000');
      }
    );
  });

  test('Q-43：FREE 方案調價鈕帶鎖頭，點擊出現升級提示、不出現加價欄', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, {
      detail: pendingDetail(),
      evaluation: evaluation({
        precheck: {
          subscriptionLocked: false,
          quotaReached: false,
          payoutAccountMissing: false,
          reviewExpired: false,
          planAllowsAdjustment: false
        }
      })
    });
    await step(
      'Q-43 點鎖頭調價鈕：「手動調價為專業版功能」與升級入口，無加價欄',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await expect(quoteBtns(page).adjust).toContainText('🔒');
        await quoteBtns(page).adjust.click();
        const hint = page.getByText('手動調價為專業版功能');
        await expect(hint).toBeVisible();
        await expect(page.getByRole('link', { name: '升級方案' })).toBeVisible();
        await expect(page.getByTestId('sitter-order-eval-input-surcharge')).toHaveCount(0);
      }
    );
  });
});

test.describe('TS-006 §2.7 / §2.9 / §2.10 驗證、期限、額度畫面', () => {
  test('Q-51：折扣等於原價 → 「報價總額至少需 $ 1」、徽章仍待評估', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, { detail: pendingDetail(), evaluation: evaluation() });
    const e6 = await mockApi(
      page,
      'POST',
      apiPath.quote(ORDER_ID),
      errorReply(422, 'INVALID_QUOTE_AMOUNT')
    );
    await step(
      'Q-51 調價折扣填 1800、原因「全額折扣」：提示總額至少 $ 1，未轉為待付款',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await quoteBtns(page).adjust.click();
        await page.getByTestId('sitter-order-eval-input-discount').fill('1800');
        await page.getByTestId('sitter-order-eval-input-pricing-notes').fill('全額折扣');
        await expect(page.getByText('報價總額至少需 $ 1')).toBeVisible();
        await expect(quoteBtns(page).submit).toBeDisabled();
        await expect(badge(page)).toHaveText('待評估');
        // TS 寫「頁面發出的 E6 回 422」；前端先行擋下不送出（見回報 TS vs 實作差異）
        return { e6Requests: e6.length };
      }
    );
  });

  test('Q-71：評估期限已過 → 提示文字、三鈕停用、婉拒可按、未發出 E6', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, {
      detail: pendingDetail(),
      evaluation: evaluation({
        precheck: {
          subscriptionLocked: false,
          quotaReached: false,
          payoutAccountMissing: false,
          reviewExpired: true,
          planAllowsAdjustment: true
        }
      })
    });
    const e6 = await mockApi(page, 'POST', apiPath.quote(ORDER_ID), ok(quoteResponse()));
    await step(
      'Q-71 開評估頁：「此預約已超過評估期限」、三鈕停用、婉拒 enabled',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await expect(page.getByText('此預約已超過評估期限')).toBeVisible();
        await expectQuoteBlocked(page);
        expect(e6).toHaveLength(0);
      }
    );
  });

  test('Q-84：本月額度已滿 → 橫幅含升級入口、三鈕停用、婉拒可按', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, {
      detail: pendingDetail(),
      evaluation: evaluation({
        precheck: {
          subscriptionLocked: false,
          quotaReached: true,
          payoutAccountMissing: false,
          reviewExpired: false,
          planAllowsAdjustment: false
        }
      })
    });
    await step('Q-84 開評估頁：「本月額度已滿」與升級連結、三鈕停用', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      const banner = page.getByTestId('sitter-order-eval-precheck-banner');
      await expect(banner).toContainText('本月額度已滿');
      await expect(banner.getByTestId('sitter-order-eval-precheck-upgrade-link')).toBeVisible();
      await expectQuoteBlocked(page);
    });
  });
});

test.describe('TS-006 §2.11 畫面金額過期', () => {
  test('Q-90 / Q-91：PRICE_CHANGED 提示新金額、再按以新 key 與新金額送出', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const state: OrderMockState = { detail: pendingDetail(), evaluation: evaluation() };
    await mockOrderApis(page, state);
    const e6 = await mockApi(page, 'POST', apiPath.quote(ORDER_ID), [
      () => {
        // 後端：單價已改 700 → base 2100；評估資料隨之更新
        state.evaluation = evaluation({ baseAmount: 2100 });
        return errorReply(409, 'PRICE_CHANGED', { baseAmount: 2100, totalAmount: 2100 });
      },
      () => {
        state.detail = quotedDetail('SITTER', {
          original: { baseAmount: 2100, totalAmount: 2100, quotedAt: MOCK_SERVER_TIME },
          adjustments: [],
          totalAmount: 2100
        });
        state.evaluation = undefined;
        return ok(quoteResponse({ baseAmount: 2100, totalAmount: 2100 }));
      }
    ]);

    await step(
      'Q-90 點原價接單收到 PRICE_CHANGED：提示新金額、原始試算更新為 $ 2,100、仍待評估',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await expect(page.getByTestId('sitter-order-detail')).toContainText('$ 1,800');
        await quoteBtns(page).original.click();
        await expect(page.getByText('訂單金額已更新為 $ 2,100，請確認後再送出')).toBeVisible();
        await expect(
          page.locator('.kv-row', { hasText: '原始試算' }).filter({ hasText: '$ 2,100' })
        ).toBeVisible();
        await expect(badge(page)).toHaveText('待評估');
        expect(e6).toHaveLength(1);
        expect(e6[0].body).toEqual({ expectedAmount: 1800 });
        return { e6: e6.map((c) => ({ body: c.body, status: c.status })) };
      }
    );

    await step(
      'Q-91 再點原價接單：新 key、expectedAmount=2100 → 徽章「待付款」',
      page,
      async () => {
        await quoteBtns(page).original.click();
        await expect(badge(page)).toHaveText('待付款');
        expect(e6).toHaveLength(2);
        expect(e6[1].body).toEqual({ expectedAmount: 2100 });
        expect(e6[1].idempotencyKey).toBeTruthy();
        expect(e6[1].idempotencyKey).not.toBe(e6[0].idempotencyKey);
        return { e6: e6.map((c) => ({ body: c.body, status: c.status })) };
      }
    );
  });
});

test.describe('TS-006 §3 例外畫面', () => {
  test('Q-E1：飼主已撤回後保母點原價接單 → 「訂單狀態已變更，請重新整理」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, { detail: pendingDetail(), evaluation: evaluation() });
    await mockApi(
      page,
      'POST',
      apiPath.quote(ORDER_ID),
      stateConflictReply('ORDER_STATE_CONFLICT', 'CANCELLED')
    );
    await step(
      'Q-E1 點原價接單收到 409 ORDER_STATE_CONFLICT(CANCELLED)：提示重新整理',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await quoteBtns(page).original.click();
        await expect(page.getByRole('alert')).toHaveText('訂單狀態已變更，請重新整理');
      }
    );
  });

  test('Q-E8：原因含 HTML 字串時飼主頁原樣顯示為文字、不觸發 dialog', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const payload = '<img src=x onerror=alert(1)>';
    await mockOrderApis(page, {
      detail: quotedDetail('OWNER', {
        original: {
          baseAmount: 1800,
          surchargeAmount: 1,
          pricingNotes: payload,
          totalAmount: 1801,
          quotedAt: MOCK_SERVER_TIME
        },
        adjustments: [],
        totalAmount: 1801
      })
    });
    const dialogs = trackDialogs(page);
    await step(
      'Q-E8 飼主開訂單：報價明細原樣顯示 HTML 字串、無 dialog、無注入的 img',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        const bd = page.getByTestId('owner-order-detail-quote-breakdown');
        await expect(bd).toContainText(payload);
        await expect(bd.locator('img')).toHaveCount(0);
        expect(dialogs).toEqual([]);
        return { dialogs };
      }
    );
  });
});

test.describe('TS-006 §2.12 模組（mock）：真後端造不出的回應', () => {
  async function openEval(page: Page) {
    await mockDemoSession(page, 'sitter');
    const state: OrderMockState = { detail: pendingDetail(), evaluation: evaluation() };
    await mockOrderApis(page, state);
    return state;
  }

  const keysOf = (calls: MockCalls) => calls.map((c) => c.idempotencyKey);

  test('QM-01：E6 連續兩次 ORDER_BUSY → 同 key 重試一次後提示系統忙碌', async ({ page }) => {
    await openEval(page);
    const e6 = await mockApi(page, 'POST', apiPath.quote(ORDER_ID), [
      orderBusyReply(),
      orderBusyReply()
    ]);
    await step(
      'QM-01 點原價接單：恰 2 次 E6、key 相同，顯示「系統忙碌，請稍後再試」',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await quoteBtns(page).original.click();
        await expect(page.getByRole('alert')).toHaveText('系統忙碌，請稍後再試');
        expect(e6).toHaveLength(2);
        expect(e6[0].idempotencyKey).toBeTruthy();
        expect(e6[1].idempotencyKey).toBe(e6[0].idempotencyKey);
        return { requests: e6.map((c) => ({ status: c.status, key: c.idempotencyKey })) };
      }
    );
  });

  test('QM-02：E6 回 FIRST_VISIT_DATE_PASSED → 首個行程日期已過提示', async ({ page }) => {
    await openEval(page);
    await mockApi(
      page,
      'POST',
      apiPath.quote(ORDER_ID),
      errorReply(409, 'FIRST_VISIT_DATE_PASSED')
    );
    await step('QM-02 點原價接單：顯示首個行程日期已過文案', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await quoteBtns(page).original.click();
      await expect(page.getByRole('alert')).toHaveText(
        '首個行程日期已過，無法報價，請婉拒或請飼主重新預約'
      );
    });
  });

  test('QM-03：E6 先 IDEMPOTENCY_IN_PROGRESS 再 200 → 不提示錯誤、徽章待付款', async ({ page }) => {
    const state = await openEval(page);
    const e6 = await mockApi(page, 'POST', apiPath.quote(ORDER_ID), [
      errorReply(409, 'IDEMPOTENCY_IN_PROGRESS'),
      () => {
        state.detail = quotedDetail('SITTER', {
          original: { baseAmount: 1800, totalAmount: 1800, quotedAt: MOCK_SERVER_TIME },
          adjustments: [],
          totalAmount: 1800
        });
        state.evaluation = undefined;
        return ok(quoteResponse());
      }
    ]);
    await step(
      'QM-03 點原價接單：恰 2 次 E6、key 相同，無錯誤提示，徽章「待付款」',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await quoteBtns(page).original.click();
        await expect(badge(page)).toHaveText('待付款');
        await expect(page.getByRole('alert')).toHaveCount(0);
        expect(e6).toHaveLength(2);
        expect(new Set(keysOf(e6)).size).toBe(1);
        return { requests: e6.map((c) => ({ status: c.status, key: c.idempotencyKey })) };
      }
    );
  });

  test('QM-04：E6 回 IDEMPOTENCY_KEY_REUSED → 「請重新操作」', async ({ page }) => {
    await openEval(page);
    await mockApi(page, 'POST', apiPath.quote(ORDER_ID), errorReply(422, 'IDEMPOTENCY_KEY_REUSED'));
    await step('QM-04 點原價接單：顯示「請重新操作」', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await quoteBtns(page).original.click();
      await expect(page.getByRole('alert')).toHaveText('請重新操作');
    });
  });

  test('QM-05：匿名開評估頁 → 導向登入頁', async ({ page }) => {
    await mockSessionApis(page);
    await mockApi(page, 'GET', apiPath.evaluation(ORDER_ID), errorReply(401, 'UNAUTHENTICATED'));
    await mockApi(page, 'GET', apiPath.order(ORDER_ID), errorReply(401, 'UNAUTHENTICATED'));
    await step('QM-05 未登入開 /sitter/orders/{id}：導向 /login 並帶 redirect', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await expect(page).toHaveURL(/\/login(\?|$)/);
      await expect(page.getByTestId('login-email-input')).toBeVisible();
    });
  });

  test('QM-06：有調整金額時原因留空 / 空白 / 201 字 → 不截斷、欄位錯誤即時顯示、送出停用、未送 E6', async ({
    page
  }) => {
    await openEval(page);
    const e6 = await mockApi(
      page,
      'POST',
      apiPath.quote(ORDER_ID),
      errorReply(400, 'VALIDATION_FAILED', { field: 'pricingNotes' })
    );
    const notes = (p: Page) => p.getByTestId('sitter-order-eval-input-pricing-notes');
    const notesError = (p: Page) => p.getByTestId('sitter-order-eval-input-pricing-notes-error');
    await step(
      'QM-06 調價填加價 100、原因留空：「有調整金額時請填寫調整原因」、送出停用',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await quoteBtns(page).adjust.click();
        await page.getByTestId('sitter-order-eval-input-surcharge').fill('100');
        await expect(notes(page)).toHaveValue('');
        await expect(notesError(page)).toHaveText('有調整金額時請填寫調整原因');
        await expect(quoteBtns(page).submit).toBeDisabled();
      }
    );
    await step('QM-06 原因填 3 個半形空白：保留空白、同一欄位錯誤、送出停用', page, async () => {
      await notes(page).fill('   ');
      await expect(notes(page)).toHaveValue('   ');
      await expect(notesError(page)).toHaveText('有調整金額時請填寫調整原因');
      await expect(quoteBtns(page).submit).toBeDisabled();
    });
    await step(
      'QM-06 原因填 201 字：保留 201 字不截斷、「最多 200 字」、送出停用、E6 0 次',
      page,
      async () => {
        const long = '原'.repeat(201);
        await notes(page).fill(long);
        await expect(notes(page)).toHaveValue(long);
        await expect(notesError(page)).toHaveText('最多 200 字');
        await expect(quoteBtns(page).submit).toBeDisabled();
        expect(e6).toHaveLength(0);
        return { e6Requests: e6.length };
      }
    );
  });

  test('QM-07：exemptReason SITTER_LISTED → 「免填：熟客名單」、無熟客徽章、無問卷答案區', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, {
      detail: pendingDetail({ questionnaireStatus: 'NOT_REQUIRED' }),
      evaluation: evaluation({
        isRegularOwner: false,
        questionnaire: { status: 'NOT_REQUIRED', exemptReason: 'SITTER_LISTED', answers: [] }
      })
    });
    await step(
      'QM-07 開評估頁：免填標籤恰為「免填：熟客名單」，無熟客徽章、無問卷答案區',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await expect(badge(page)).toHaveText('待評估');
        await expect(page.getByTestId('sitter-order-eval-questionnaire-exempt-label')).toHaveText(
          '免填：熟客名單'
        );
        await expect(page.getByTestId('sitter-order-eval-regular-badge')).toHaveCount(0);
        await expect(page.getByTestId('sitter-order-eval-questionnaire-answers')).toHaveCount(0);
      }
    );
  });

  test('QM-08：exemptReason 未知值 → 只顯示「免填」並 console.warn', async ({ page }) => {
    const warnings: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'warning') warnings.push(msg.text());
    });
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, {
      detail: pendingDetail({ questionnaireStatus: 'NOT_REQUIRED' }),
      evaluation: evaluation({
        isRegularOwner: false,
        questionnaire: {
          status: 'NOT_REQUIRED',
          // 刻意送出型別外的值，模擬後端新增前端未知的 enum
          exemptReason: 'FOO_UNKNOWN' as unknown as QuestionnaireExemptReason,
          answers: []
        }
      })
    });
    await step(
      'QM-08 開評估頁：免填標籤恰為「免填」（非三值文案任一）、無熟客徽章、console 有 warning',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await expect(badge(page)).toHaveText('待評估');
        const label = page.getByTestId('sitter-order-eval-questionnaire-exempt-label');
        await expect(label).toHaveText('免填');
        for (const known of ['免填：熟客', '免填：熟客名單', '免填：保母無題目']) {
          await expect(label).not.toHaveText(known);
        }
        await expect(page.getByTestId('sitter-order-eval-regular-badge')).toHaveCount(0);
        await expect.poll(() => warnings.length).toBeGreaterThanOrEqual(1);
        return { consoleWarnings: warnings };
      }
    );
  });
});
