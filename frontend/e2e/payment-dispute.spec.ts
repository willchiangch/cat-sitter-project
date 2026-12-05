import { test, expect, type Page } from '@playwright/test';
import type {
  DisputedResponse,
  ModificationDetail,
  OrderDetail,
  PaymentView,
  SubmissionItem
} from '../src/api/orderApi';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import { apiPath, errorReply, mockApi, ok } from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addDaysYmd,
  addMinutesIso,
  buildBookingContext,
  buildBookingPlan,
  buildModificationDetail,
  buildOrderDetail,
  buildOrderVisitItem,
  buildPayment,
  buildSubmission,
  buildVisitList,
  buildVisitRow,
  taipeiDate
} from './support/orderFixtures';

/**
 * TS-024 訂單變更：款項爭議與協商期間的訂單限制（mock）。
 * TS-024 整份為旅程型；本檔只放「畫面依 E2 / E19 / E10 / E27 回應渲染、前端組 E24 請求」可在 mock 下驗證的步驟：
 * PD-01、PD-02、PD-03（待辦列表畫面）、PD-04、PD-06、PD-10、PD-11、PD-16、PF-01、PF-03、PF-06、PF-09、PF-11、
 * PF-12、PF-19、PF-21。凍結 / 調解 / 結案基準 / 併發 / 冪等 / inspect 由 journey
 * `order-modification-dispute.spec.ts` 與後端 IT 負責。
 */

const ORDER_ID = 'a0000024-0000-4000-8000-000000000001';
const MOD_ID = 'mod-24';
const REFUND_ID = 'payment-refund-24';
const SUPP_ID = 'payment-supp-24';
const INIT_ID = 'payment-init-24';
const SITTER_ID = 'a0000024-0000-4000-8000-00000000517e';
const TODAY = taipeiDate(MOCK_SERVER_TIME);
const D = (n: number) => addDaysYmd(TODAY, n);
const tpe = (iso: string) =>
  new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
const ACCOUNT = {
  bankCode: '812',
  branch: '台北分行',
  accountNumber: '12345678901',
  accountName: '王小明'
};

const VISITS = [1, 2, 3].map((i) =>
  buildOrderVisitItem({ visitId: `visit-${i}`, serviceDate: D(i) })
);

const initial = buildPayment({
  paymentId: INIT_ID,
  amount: 1500,
  status: 'VERIFIED',
  verifiedAt: MOCK_SERVER_TIME,
  accountSnapshot: ACCOUNT
});

const refund = (overrides: Partial<PaymentView> = {}): PaymentView => {
  const p = buildPayment({
    paymentId: REFUND_ID,
    direction: 'REFUND',
    purpose: 'MODIFICATION_REFUND',
    amount: 500,
    status: 'UNPAID',
    ...overrides
  });
  delete p.accountSnapshot;
  delete p.dueAt;
  return p;
};

const detailOf = (role: 'OWNER' | 'SITTER' | 'ADMIN', overrides: Partial<OrderDetail> = {}) =>
  buildOrderDetail({
    orderId: ORDER_ID,
    role,
    status: 'CONFIRMED',
    counterpart:
      role === 'OWNER'
        ? { userId: SITTER_ID, displayName: '王保母' }
        : { userId: 'owner-24', displayName: '林飼主' },
    firstServiceDate: D(1),
    lastServiceDate: D(3),
    baseAmount: 1500,
    quote: {
      original: { baseAmount: 1500, totalAmount: 1500, quotedAt: MOCK_SERVER_TIME },
      adjustments: [],
      totalAmount: 1500
    },
    visits: VISITS,
    payments: [initial],
    allowedActions: [],
    ...overrides
  });

const refundMod = (overrides: Partial<ModificationDetail> = {}): ModificationDetail =>
  buildModificationDetail({
    modificationId: MOD_ID,
    status: 'AWAITING_REFUND',
    initiatedBy: 'SITTER',
    reason: '少去一天',
    requestedContent: { removeVisitIds: ['visit-3'], addItems: [] },
    newTotalAmount: 1000,
    netPaid: 1500,
    diff: -500,
    payment: {
      paymentId: REFUND_ID,
      direction: 'REFUND',
      purpose: 'MODIFICATION_REFUND',
      amount: 500,
      status: 'UNPAID'
    },
    allowedActions: ['PAYMENT_DISPUTE'],
    ...overrides
  });

interface OrderMockState {
  detail: OrderDetail;
  modification: ModificationDetail;
  payments: PaymentView[];
  submissions: Record<string, SubmissionItem[]>;
}

/** 訂單 / 協商 / ADMIN 頁的 E2、E27、E19、E10、E12、F1、E18 一次接好，回應讀 state（本檔局部 helper） */
async function mockOrderApis(page: Page, s: OrderMockState) {
  await mockApi(page, 'GET', apiPath.order(ORDER_ID), () => ok(s.detail));
  await mockApi(page, 'GET', apiPath.adminOrder(ORDER_ID), () => ok(s.detail));
  await mockApi(page, 'GET', apiPath.modification(ORDER_ID, MOD_ID), () => ok(s.modification));
  await mockApi(page, 'GET', apiPath.payments(ORDER_ID), () => ok(s.payments));
  await mockApi(page, 'GET', /^\/api\/orders\/[^/]+\/payments\/[^/]+\/submissions$/, (_r, url) =>
    ok(s.submissions[url.pathname.split('/')[5]] ?? [])
  );
  await mockApi(page, 'GET', apiPath.visits(ORDER_ID), () =>
    ok(
      buildVisitList(
        (s.detail.visits ?? []).map((v) =>
          buildVisitRow({ visitId: v.visitId, serviceDate: v.serviceDate, status: v.status })
        ),
        { orderId: ORDER_ID, orderStatus: s.detail.status }
      )
    )
  );
  await mockApi(page, 'GET', apiPath.modifications(ORDER_ID), ok([]));
}

const disputeBtn = (page: Page) => page.getByTestId('modification-btn-payment-dispute');
const disputeInput = (page: Page) => page.getByTestId('payment-dispute-input-description');
const disputeSubmit = (page: Page) => page.getByTestId('payment-dispute-btn-submit');

test.afterEach(({ page }) => assertNoUnmockedApi(page));

test.describe('TS-024 §2.1 款項爭議申報畫面', () => {
  test('PD-01 / PD-02：飼主由退款區塊連結進協商頁申報，送出後訂單爭議處理中', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const r = refund({ allowedActions: [] });
    const state: OrderMockState = {
      detail: detailOf('OWNER', {
        status: 'IN_PROGRESS',
        payments: [initial, r],
        openModification: {
          modificationId: MOD_ID,
          status: 'AWAITING_REFUND',
          initiatedBy: 'SITTER'
        },
        allowedActions: ['REQUEST_MODIFICATION']
      }),
      modification: refundMod(),
      payments: [initial, r],
      submissions: {}
    };
    // TS 指定從退款區塊的 payment-refund-dispute-link 進入；實作在退款 UNPAID 時不顯示該連結（見下方
    // 「PD-01（退款區塊連結）」與回報），本流程改由「查看進行中的變更」進入協商頁，以驗證後續申報步驟
    await mockOrderApis(page, state);
    const e24 = await mockApi(page, 'POST', apiPath.paymentDisputes(ORDER_ID), () => {
      state.detail = detailOf('OWNER', {
        status: 'DISPUTED',
        payments: [initial, r],
        openModification: {
          modificationId: MOD_ID,
          status: 'AWAITING_REFUND',
          initiatedBy: 'SITTER'
        }
      });
      state.modification = refundMod({ allowedActions: [] });
      return ok({
        orderId: ORDER_ID,
        status: 'DISPUTED',
        adminTaskId: 'task-24'
      } satisfies DisputedResponse);
    });

    await step(
      'PD-01 進協商頁：申報鈕可見；點擊後出現說明欄與送出鈕、無檔案上傳',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await page.getByTestId('owner-order-detail-btn-open-modification').click();
        await expect(page).toHaveURL(new RegExp(`/orders/${ORDER_ID}/modifications/${MOD_ID}$`));
        await disputeBtn(page).click();
        await expect(disputeInput(page)).toBeVisible();
        await expect(disputeSubmit(page)).toBeVisible();
        const section = page.locator('section', { has: disputeInput(page) });
        await expect(section.locator('input[type=file]')).toHaveCount(0);
      }
    );

    await step(
      'PD-02 填「保母遲未退款」送出：E24 恰 1 次；訂單詳情顯示爭議橫幅、無變更與付款動作',
      page,
      async () => {
        await disputeInput(page).fill('保母遲未退款');
        await disputeSubmit(page).click();
        await expect(disputeInput(page)).toHaveCount(0);
        await expect(disputeBtn(page)).toHaveCount(0);
        expect(e24).toHaveLength(1);
        expect(e24[0].body).toEqual({ description: '保母遲未退款' });
        expect(e24[0].idempotencyKey).toBeTruthy();
        await page.getByRole('button', { name: '返回訂單' }).click();
        await expect(page.getByTestId('owner-order-detail-disputed-banner')).toHaveText(
          '訂單爭議處理中，請等候平台處理'
        );
        await expect(page.getByTestId('owner-order-detail-btn-modify')).toHaveCount(0);
        await expect(page.getByTestId('btn-verify-payment')).toHaveCount(0);
        await expect(page.getByTestId('proof-submit-btn')).toHaveCount(0);
        return { e24Body: e24[0].body };
      }
    );
  });

  test('PD-01（退款區塊連結）：退款待匯出（UNPAID）時退款區塊有申報爭議連結並導向協商頁', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const r = refund({ allowedActions: [] });
    await mockOrderApis(page, {
      detail: detailOf('OWNER', {
        status: 'IN_PROGRESS',
        payments: [initial, r],
        openModification: {
          modificationId: MOD_ID,
          status: 'AWAITING_REFUND',
          initiatedBy: 'SITTER'
        }
      }),
      modification: refundMod(),
      payments: [initial, r],
      submissions: {}
    });
    await step(
      'PD-01 飼主在退款區塊點 payment-refund-dispute-link：導向協商頁、申報鈕可見',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(page.getByTestId(`payment-block-${REFUND_ID}`)).toBeVisible();
        const link = page
          .getByTestId(`payment-block-${REFUND_ID}`)
          .getByTestId('payment-refund-dispute-link');
        await expect(link).toBeVisible();
        await link.click();
        await expect(page).toHaveURL(new RegExp(`/orders/${ORDER_ID}/modifications/${MOD_ID}$`));
        await expect(disputeBtn(page)).toBeVisible();
      }
    );
  });

  test('PD-03（待辦畫面）：ADMIN 待辦列表出現該筆款項爭議', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await mockApi(
      page,
      'GET',
      apiPath.adminTasks(),
      ok({
        content: [
          {
            taskId: 'task-24',
            type: 'MODIFICATION_PAYMENT_DISPUTE',
            orderId: ORDER_ID,
            paymentId: REFUND_ID,
            status: 'OPEN',
            createdAt: MOCK_SERVER_TIME
          }
        ],
        page: 0,
        size: 20,
        totalElements: 1
      })
    );
    await step(
      'PD-03 ADMIN 開 /admin/tasks：可見 admin-task-item-{adminTaskId}',
      page,
      async () => {
        await page.goto('/admin/tasks');
        await expect(page.getByTestId('admin-task-item-task-24')).toBeVisible();
      }
    );
  });

  test('PD-04：保母在協商頁申報 → 保母訂單詳情顯示爭議橫幅', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const r = refund({ status: 'SUBMITTED', currentSubmissionId: 'sub-r', allowedActions: [] });
    const state: OrderMockState = {
      detail: detailOf('SITTER', {
        payments: [initial, r],
        openModification: {
          modificationId: MOD_ID,
          status: 'AWAITING_REFUND',
          initiatedBy: 'OWNER'
        }
      }),
      modification: refundMod({ type: 'CANCEL_ALL', initiatedBy: 'OWNER' }),
      payments: [initial, r],
      submissions: { [REFUND_ID]: [buildSubmission({ submissionId: 'sub-r', lastFive: '11111' })] }
    };
    await mockOrderApis(page, state);
    const e24 = await mockApi(page, 'POST', apiPath.paymentDisputes(ORDER_ID), () => {
      state.detail = detailOf('SITTER', { status: 'DISPUTED', payments: [initial, r] });
      state.modification = refundMod({ allowedActions: [] });
      return ok({
        orderId: ORDER_ID,
        status: 'DISPUTED',
        adminTaskId: 'task-24b'
      } satisfies DisputedResponse);
    });
    await step(
      'PD-04 保母協商頁點申報、填「飼主遲未確認」送出 → 保母詳情爭議橫幅',
      page,
      async () => {
        await page.goto(`/orders/${ORDER_ID}/modifications/${MOD_ID}`);
        await disputeBtn(page).click();
        await disputeInput(page).fill('飼主遲未確認');
        await disputeSubmit(page).click();
        await expect(disputeInput(page)).toHaveCount(0);
        await expect(disputeBtn(page)).toHaveCount(0);
        await page.getByRole('button', { name: '返回訂單' }).click();
        await expect(page).toHaveURL(new RegExp(`/sitter/orders/${ORDER_ID}$`));
        await expect(page.getByTestId('sitter-order-detail-disputed-banner')).toBeVisible();
        expect(e24).toHaveLength(1);
        expect(e24[0].body).toEqual({ description: '飼主遲未確認' });
      }
    );
  });

  test('PD-06：補款憑證未滿 72 小時 → 顯示可申報時間', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const submittedAt = addMinutesIso(MOCK_SERVER_TIME, -(72 * 60 - 1));
    const availableAt = addMinutesIso(submittedAt, 72 * 60);
    const supp = buildPayment({
      paymentId: SUPP_ID,
      purpose: 'SUPPLEMENT',
      amount: 500,
      status: 'SUBMITTED',
      currentSubmissionId: 'sub-s',
      accountSnapshot: ACCOUNT,
      allowedActions: []
    });
    await mockOrderApis(page, {
      detail: detailOf('OWNER', {
        payments: [initial, supp],
        openModification: {
          modificationId: MOD_ID,
          status: 'AWAITING_SUPPLEMENT',
          initiatedBy: 'OWNER'
        }
      }),
      modification: refundMod({
        status: 'AWAITING_SUPPLEMENT',
        initiatedBy: 'OWNER',
        diff: 500,
        payment: {
          paymentId: SUPP_ID,
          direction: 'CHARGE',
          purpose: 'SUPPLEMENT',
          amount: 500,
          status: 'SUBMITTED'
        },
        disputeAvailableAt: availableAt,
        allowedActions: []
      }),
      payments: [initial, supp],
      submissions: { [SUPP_ID]: [buildSubmission({ submissionId: 'sub-s', submittedAt })] }
    });
    await step(
      'PD-06 飼主開協商頁：payment-dispute-available-at = s1′ + 72h（台北時間）',
      page,
      async () => {
        await page.goto(`/orders/${ORDER_ID}/modifications/${MOD_ID}`);
        await expect(page.getByTestId('payment-dispute-available-at')).toHaveText(tpe(availableAt));
        return { submittedAt, disputeAvailableAt: availableAt, shown: tpe(availableAt) };
      }
    );
  });

  for (const [id, status, payment] of [
    ['PD-10（REQUESTED）', 'REQUESTED', undefined],
    ['PD-10（QUOTED）', 'QUOTED', undefined],
    [
      'PD-11',
      'AWAITING_SUPPLEMENT',
      {
        paymentId: SUPP_ID,
        direction: 'CHARGE',
        purpose: 'SUPPLEMENT',
        amount: 500,
        status: 'UNPAID'
      }
    ]
  ] as const) {
    test(`${id}：協商頁無申報款項爭議鈕`, async ({ page }) => {
      await mockDemoSession(page, 'client');
      const supp = buildPayment({
        paymentId: SUPP_ID,
        purpose: 'SUPPLEMENT',
        amount: 500,
        accountSnapshot: ACCOUNT,
        allowedActions: ['UPLOAD']
      });
      await mockOrderApis(page, {
        detail: detailOf('OWNER', {
          openModification: { modificationId: MOD_ID, status, initiatedBy: 'OWNER' }
        }),
        modification: refundMod({
          status,
          initiatedBy: 'OWNER',
          ...(payment ? { payment: { ...payment } } : { payment: undefined }),
          allowedActions:
            status === 'QUOTED' ? ['ACCEPT', 'REJECT'] : status === 'REQUESTED' ? ['WITHDRAW'] : []
        }),
        payments: payment ? [initial, supp] : [initial],
        submissions: {}
      });
      await step(
        `${id} 開協商頁（${status}）：modification-btn-payment-dispute 數量 0`,
        page,
        async () => {
          await page.goto(`/orders/${ORDER_ID}/modifications/${MOD_ID}`);
          await expect(page.getByTestId('modification-detail-status')).toBeVisible();
          await expect(disputeBtn(page)).toHaveCount(0);
        }
      );
    });
  }

  test('PD-16：說明留空送出 → 說明欄下方顯示「請填寫爭議說明（500 字以內）」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, {
      detail: detailOf('OWNER', {
        openModification: {
          modificationId: MOD_ID,
          status: 'AWAITING_REFUND',
          initiatedBy: 'SITTER'
        }
      }),
      modification: refundMod(),
      payments: [initial, refund({ allowedActions: [] })],
      submissions: {}
    });
    const e24 = await mockApi(
      page,
      'POST',
      apiPath.paymentDisputes(ORDER_ID),
      errorReply(400, 'VALIDATION_FAILED', { field: 'description' })
    );
    await step(
      'PD-16 打開申報、說明留空按送出：顯示「請填寫爭議說明（500 字以內）」',
      page,
      async () => {
        await page.goto(`/orders/${ORDER_ID}/modifications/${MOD_ID}`);
        await disputeBtn(page).click();
        if (await disputeSubmit(page).isEnabled()) await disputeSubmit(page).click();
        await expect(page.getByText('請填寫爭議說明（500 字以內）')).toBeVisible();
        return { e24Requests: e24.length };
      }
    );
  });
});

test.describe('TS-024 §2.2 爭議凍結、調解結果與協商期間限制畫面', () => {
  test('PF-01：DISPUTED 時保母協商頁無上傳 / 撤回 / 申報、顯示爭議處理中', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const r = refund({ allowedActions: [] });
    await mockOrderApis(page, {
      detail: detailOf('SITTER', {
        status: 'DISPUTED',
        payments: [initial, r],
        openModification: {
          modificationId: MOD_ID,
          status: 'AWAITING_REFUND',
          initiatedBy: 'SITTER'
        }
      }),
      modification: refundMod({ allowedActions: [] }),
      payments: [initial, r],
      submissions: {}
    });
    await step(
      'PF-01 保母開協商頁：無上傳 / 撤回 / 申報按鈕，顯示「訂單爭議處理中，請等候平台處理」',
      page,
      async () => {
        await page.goto(`/orders/${ORDER_ID}/modifications/${MOD_ID}`);
        await expect(page.getByTestId(`payment-block-${REFUND_ID}`)).toBeVisible();
        await expect(page.getByTestId('proof-submit-btn')).toHaveCount(0);
        await expect(page.getByTestId('modification-btn-withdraw')).toHaveCount(0);
        await expect(disputeBtn(page)).toHaveCount(0);
        await expect(page.getByText('訂單爭議處理中，請等候平台處理')).toBeVisible();
      }
    );
  });

  test('PF-03：DISPUTED 時保母訂單詳情仍顯示橫幅、行程可進入服務面板', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, {
      detail: detailOf('SITTER', { status: 'DISPUTED' }),
      modification: refundMod({ allowedActions: [] }),
      payments: [initial],
      submissions: {}
    });
    await step('PF-03 保母開 DISPUTED 訂單：爭議橫幅、行程列可點（進服務面板）', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await expect(page.getByTestId('sitter-order-detail-disputed-banner')).toBeVisible();
      await expect(page.getByTestId('sitter-order-visit-label-visit-1')).toBeVisible();
      await expect(
        page.locator('[role="link"]', { has: page.getByTestId('sitter-order-visit-label-visit-1') })
      ).toHaveCount(1);
    });
  });

  test('PF-06 / PF-09：ADMIN 唯讀頁 → 帳號快照、憑證紀錄（已作廢）、付款區塊無輸入元件', async ({
    page
  }) => {
    await mockDemoSession(page, 'admin');
    const voided = refund({ status: 'VOID', voidedAt: MOCK_SERVER_TIME, allowedActions: [] });
    const adj = refund({
      paymentId: 'payment-adj-24',
      purpose: 'ADMIN_ADJUSTMENT',
      method: 'ADMIN_ADJUSTMENT',
      status: 'VERIFIED',
      verifiedAt: MOCK_SERVER_TIME
    });
    await mockOrderApis(page, {
      detail: detailOf('ADMIN', {
        status: 'COMPLETED',
        payments: [initial, voided, adj],
        adminTasks: [
          {
            taskId: 'task-24',
            type: 'MODIFICATION_PAYMENT_DISPUTE',
            status: 'RESOLVED',
            resolution: 'ADMIN_MEDIATED',
            createdAt: MOCK_SERVER_TIME
          }
        ],
        allowedActions: []
      }),
      modification: refundMod({ allowedActions: [] }),
      payments: [initial, voided, adj],
      submissions: { [REFUND_ID]: [buildSubmission({ submissionId: 'sub-r', voided: true })] }
    });
    await step(
      'PF-06 / PF-09 ADMIN 開訂單：快照、submission-history、退款憑證標示已作廢、付款區塊無輸入',
      page,
      async () => {
        await page.goto(`/admin/orders/${ORDER_ID}`);
        await expect(page.getByTestId('payment-account-snapshot').first()).toBeVisible();
        await expect(page.getByTestId('submission-history').first()).toBeVisible();
        await expect(page.getByTestId('submission-history-item-sub-r')).toContainText('已作廢');
        for (const id of [INIT_ID, REFUND_ID, 'payment-adj-24']) {
          await expect(
            page.getByTestId(`payment-block-${id}`).locator('input, textarea, select')
          ).toHaveCount(0);
        }
      }
    );
  });

  test('PF-21：調解完成後 ADMIN 唯讀頁無調解與作廢入口', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await mockOrderApis(page, {
      detail: detailOf('ADMIN', {
        status: 'COMPLETED',
        adminTasks: [
          {
            taskId: 'task-24',
            type: 'MODIFICATION_PAYMENT_DISPUTE',
            status: 'RESOLVED',
            createdAt: MOCK_SERVER_TIME
          }
        ],
        modifications: [
          {
            modificationId: MOD_ID,
            type: 'CHANGE',
            status: 'REJECTED',
            initiatedBy: 'SITTER',
            createdAt: MOCK_SERVER_TIME
          }
        ],
        allowedActions: []
      }),
      modification: refundMod({ allowedActions: [] }),
      payments: [initial],
      submissions: {}
    });
    await step(
      'PF-21 ADMIN 開已調解訂單：可見變更紀錄與付款、無調解送出與 btn-admin-void',
      page,
      async () => {
        await page.goto(`/admin/orders/${ORDER_ID}`);
        await expect(page.getByTestId(`payment-block-${INIT_ID}`)).toBeVisible();
        await expect(page.getByTestId('admin-order-detail')).toContainText('變更紀錄');
        await expect(page.getByTestId('admin-mediation-btn-submit')).toHaveCount(0);
        await expect(page.getByTestId('btn-admin-void')).toHaveCount(0);
      }
    );
  });

  test('PF-11：ADMIN 讀取從未有待辦的訂單 → 「無權限檢視此訂單」', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await mockApi(page, 'GET', apiPath.adminOrder(ORDER_ID), errorReply(403, 'FORBIDDEN'));
    await step('PF-11 ADMIN 開一般 CONFIRMED 訂單：顯示「無權限檢視此訂單」', page, async () => {
      await page.goto(`/admin/orders/${ORDER_ID}`);
      await expect(page.getByRole('alert')).toContainText('無權限檢視此訂單');
    });
  });

  test('PF-12：待退款變更中 → 無確認結案與回報問題、顯示變更處理中提示', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, {
      detail: detailOf('OWNER', {
        status: 'IN_PROGRESS',
        completionHint: { code: 'MODIFICATION_IN_PROGRESS' },
        openModification: {
          modificationId: MOD_ID,
          status: 'AWAITING_REFUND',
          initiatedBy: 'OWNER'
        }
      }),
      modification: refundMod(),
      payments: [initial],
      submissions: {}
    });
    await step(
      'PF-12 飼主開訂單：無結案 / 回報鈕，提示「訂單變更處理中，完成後才能確認結案」',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(page.getByTestId('owner-order-detail-complete-hint')).toHaveText(
          '訂單變更處理中，完成後才能確認結案'
        );
        await expect(page.getByTestId('owner-order-detail-btn-complete')).toHaveCount(0);
        await expect(page.getByTestId('owner-order-detail-btn-report-issue')).toHaveCount(0);
      }
    );
  });

  test('PF-19：訂閱鎖定保母的預約頁 → 「保母目前暫停接受新預約」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockApi(
      page,
      'GET',
      apiPath.bookingContext(SITTER_ID),
      ok(
        buildBookingContext({
          sitterId: SITTER_ID,
          bookability: 'PAUSED',
          plans: [buildBookingPlan({ planId: 'plan-24' })]
        })
      )
    );
    await mockApi(
      page,
      'GET',
      `/api/sitter/profile/${SITTER_ID}`,
      ok({
        gated: false,
        sitterId: SITTER_ID,
        displayName: '王保母',
        avatarUrl: '',
        bio: '',
        tags: [],
        serviceAreas: [],
        isOpen: true
      })
    );
    await mockApi(page, 'GET', '/api/owner/favorites', ok([]));
    await mockApi(
      page,
      'GET',
      '/api/pets',
      ok({ data: [{ id: 'pet-1', name: '小橘', species: 'CAT' }] })
    );
    await step(
      'PF-19 ownerB 開預約頁：public-booking-unavailable-message 顯示訂閱鎖定文案、送出停用',
      page,
      async () => {
        await page.goto(`/booking/${SITTER_ID}`);
        await expect(page.getByTestId('public-booking-unavailable-message')).toHaveText(
          '保母目前暫停接受新預約'
        );
        await expect(page.getByTestId('public-booking-btn-submit')).toBeDisabled();
      }
    );
  });
});
