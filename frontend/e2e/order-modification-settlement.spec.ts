import { test, expect, type Page } from '@playwright/test';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import {
  apiPath,
  deadlinePassedReply,
  errorReply,
  mockApi,
  mockModification,
  mockProofUrl,
  mockVisits,
  ok,
  type MockCalls
} from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addDaysYmd,
  addMinutesIso,
  buildDoneVisitRow,
  buildModificationDetail,
  buildOrderDetail,
  buildOrderGroup,
  buildOrderVisitItem,
  buildPayment,
  buildSubmission,
  buildVisitList,
  buildVisitRow,
  taipeiDate
} from './support/orderFixtures';
import type {
  ModificationDetail,
  OrderDetail,
  OrderQuote,
  PaymentView,
  SubmissionItem
} from '../src/api/orderApi';

/**
 * TS-023 訂單變更：飼主回應、補款、退款與結清 —— mock 版（只涵蓋畫面行為）。
 *
 * TS-023 整份是旅程型；這支只驗「畫面預期」欄：協商頁按鈕與狀態文字、補款 / 退款區塊、
 * 憑證上傳 / 確認的 UI 流程、訂單詳情報價明細三段、錯誤碼文案。資料轉移、付款紀錄、order_logs、
 * 通知、排程（C2 / C5 / C6）、併發與冪等由 journeys/order-modification-settlement.spec.ts 與後端整合測試負責。
 */

const ORDER = 'order-1';
const MOD = 'mod-1';
const D = taipeiDate(MOCK_SERVER_TIME);
const [V1, V2, V3] = ['visit-v1', 'visit-v2', 'visit-v3'];
const [M1, M2] = ['pet-m1', 'pet-m2'];
const P = 'plan-p';
const SUP = 'pay-sup';
const REF = 'pay-refund';

const money = (n: number) => `${n < 0 ? '-' : ''}$\u00A0${Math.abs(n).toLocaleString('en-US')}`;
const tpe = (iso: string) =>
  new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

/** 1×1 PNG（付款憑證檔，TS「PNG 檔」） */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64'
);

const quote = (original: number, adjustments: OrderQuote['adjustments'] = []): OrderQuote => ({
  original: { baseAmount: 1500, totalAmount: original },
  adjustments,
  totalAmount: adjustments.length ? adjustments[adjustments.length - 1].totalAfter : original
});

function orderDetail(role: 'OWNER' | 'SITTER', overrides: Partial<OrderDetail> = {}): OrderDetail {
  return buildOrderDetail({
    orderId: ORDER,
    role,
    status: 'CONFIRMED',
    counterpart:
      role === 'OWNER'
        ? { userId: 'sitter-1', displayName: '王保母' }
        : { userId: 'owner-1', displayName: '林飼主' },
    firstServiceDate: addDaysYmd(D, 3),
    lastServiceDate: addDaysYmd(D, 5),
    baseAmount: 1500,
    quote: quote(1500),
    netPaid: 1500,
    groups: [
      buildOrderGroup({
        planId: P,
        planTitle: '到府貓咪照護',
        unitPrice: 500,
        dates: [addDaysYmd(D, 3), addDaysYmd(D, 4), addDaysYmd(D, 5)],
        pets: [
          { petId: M1, name: '小橘', type: 'CAT', deleted: false },
          { petId: M2, name: '小黑', type: 'CAT', deleted: false }
        ]
      })
    ],
    visits: [
      buildOrderVisitItem({ visitId: V1, serviceDate: addDaysYmd(D, 3), planId: P }),
      buildOrderVisitItem({ visitId: V2, serviceDate: addDaysYmd(D, 4), planId: P }),
      buildOrderVisitItem({ visitId: V3, serviceDate: addDaysYmd(D, 5), planId: P })
    ],
    payments: [],
    allowedActions: [],
    ...overrides
  });
}

function visitList(detail: OrderDetail) {
  return buildVisitList(
    detail.visits!.map((v) =>
      v.status === 'DONE'
        ? buildDoneVisitRow({ visitId: v.visitId, serviceDate: v.serviceDate, planId: P })
        : buildVisitRow({
            visitId: v.visitId,
            serviceDate: v.serviceDate,
            planId: P,
            status: v.status
          })
    ),
    { orderId: ORDER, orderStatus: detail.status }
  );
}

function mod(overrides: Partial<ModificationDetail> = {}): ModificationDetail {
  const content = {
    removeVisitIds: [V3],
    addItems: [{ date: addDaysYmd(D, 7), planId: P, dailyCount: 1, petIds: [M1, M2] }]
  };
  return buildModificationDetail({
    modificationId: MOD,
    status: 'QUOTED',
    reason: '測試',
    requestedContent: content,
    quotedContent: content,
    systemAmount: 1500,
    newTotalAmount: 1500,
    netPaid: 1500,
    diff: 0,
    expiresAt: addMinutesIso(MOCK_SERVER_TIME, 72 * 60),
    allowedActions: ['ACCEPT', 'REJECT', 'WITHDRAW'],
    ...overrides
  });
}

const MOD_BUTTONS = [
  'modification-btn-quote',
  'modification-btn-reject',
  'modification-btn-withdraw',
  'modification-btn-accept'
] as const;

async function expectOnlyButtons(page: Page, expected: readonly string[]) {
  for (const id of MOD_BUTTONS) {
    if (expected.includes(id)) await expect(page.getByTestId(id)).toBeVisible();
    else await expect(page.getByTestId(id)).toHaveCount(0);
  }
}

/** 訂單詳情（E2 動態）+ F1 + E18 */
async function mockOrderPage(
  page: Page,
  detail: () => OrderDetail,
  history: () => NonNullable<OrderDetail['modifications']> = () => []
) {
  await mockApi(page, 'GET', apiPath.order(ORDER), () => ok(detail()));
  await mockVisits(page, visitList(detail()));
  await mockApi(page, 'GET', apiPath.modifications(ORDER), () => ok(history()));
}

async function openModificationPage(page: Page, role: 'owner' | 'sitter') {
  await page.goto(`/${role}/orders/${ORDER}`);
  await page.getByTestId(`${role}-order-detail-btn-open-modification`).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${ORDER}/modifications/${MOD}$`));
  await expect(page.getByTestId('modification-detail-status')).toBeVisible();
}

/** 報價明細三段斷言 */
async function expectBreakdown(
  page: Page,
  original: number,
  rows: { id: string; change: number; text?: string }[],
  current: number
) {
  const box = page.getByTestId('owner-order-detail-quote-breakdown');
  await expect(box.getByTestId('order-detail-quote-original-total')).toHaveText(money(original));
  await expect(box.locator('[data-testid^="order-detail-quote-modification-"]')).toHaveCount(
    rows.length
  );
  for (const r of rows) {
    const row = box.getByTestId(`order-detail-quote-modification-${r.id}`);
    await expect(row).toContainText(money(r.change));
    if (r.text) await expect(row).toContainText(r.text);
  }
  await expect(box.getByTestId('order-detail-quote-current-total')).toHaveText(money(current));
}

const open = (status: string, initiatedBy: 'OWNER' | 'SITTER' | 'SYSTEM' = 'OWNER') => ({
  openModification: { modificationId: MOD, status, initiatedBy }
});

test.describe('TS-023 子模組 1：飼主同意與拒絕（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('SA-01 / SA-02 飼主同意差額 0 的 QUOTED → 已生效；雙方報價明細無變更列', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    let e23: MockCalls = [];
    await mockOrderPage(page, () =>
      e23.length
        ? orderDetail('OWNER', { status: 'IN_PROGRESS' })
        : orderDetail('OWNER', { status: 'IN_PROGRESS', ...open('QUOTED') })
    );
    const endedAt = addMinutesIso(MOCK_SERVER_TIME, 1);
    e23 = await mockApi(
      page,
      'POST',
      apiPath.modificationAction(ORDER, MOD, 'accept'),
      ok({
        modificationId: MOD,
        status: 'SETTLED',
        netPaid: 1500,
        diff: 0,
        orderStatus: 'IN_PROGRESS',
        totalAmount: 1500
      })
    );
    await mockApi(page, 'GET', apiPath.modification(ORDER, MOD), () =>
      ok(e23.length ? mod({ status: 'SETTLED', endedAt, allowedActions: [] }) : mod())
    );

    await step(
      'SA-01 飼主點「查看進行中變更」→ 待飼主回應、新內容、無差額、三顆按鈕',
      page,
      async () => {
        await openModificationPage(page, 'owner');
        await expect(page.getByTestId('modification-detail-status')).toHaveText('待飼主回應');
        const card = page.getByTestId('modification-detail');
        await expect(card).toContainText(`減少：${addDaysYmd(D, 5)}`);
        await expect(card).toContainText(`新增：${addDaysYmd(D, 7)}`);
        await expect(page.getByTestId('modification-detail-diff')).toContainText('無差額');
        await expect(page.getByTestId('modification-detail-expires-at')).toBeVisible();
        await expectOnlyButtons(page, [
          'modification-btn-accept',
          'modification-btn-reject',
          'modification-btn-withdraw'
        ]);
      }
    );
    await step('SA-02 點同意 → 已生效、按鈕消失（E23 恰一次）', page, async () => {
      await page.getByTestId('modification-btn-accept').click();
      await expect(page.getByTestId('modification-detail-status')).toHaveText('已生效');
      await expectOnlyButtons(page, []);
      expect(e23).toHaveLength(1);
      expect(e23[0].idempotencyKey).toBeTruthy();
      return { e23Calls: e23.length };
    });
    await step(
      'SA-02 回訂單詳情：入口消失、報價明細 $ 1,500 / 無變更列 / $ 1,500',
      page,
      async () => {
        await page.getByRole('button', { name: '返回訂單' }).click();
        await expect(page.getByTestId('owner-order-detail-btn-open-modification')).toHaveCount(0);
        await expectBreakdown(page, 1500, [], 1500);
      }
    );
  });

  test('SA-01 進行中變更入口文案「查看進行中變更」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderPage(page, () => orderDetail('OWNER', open('QUOTED')));
    await step('SA-01 owner-order-detail-btn-open-modification 文案', page, async () => {
      await page.goto(`/owner/orders/${ORDER}`);
      await expect(page.getByTestId('owner-order-detail-btn-open-modification')).toHaveText(
        '查看進行中變更'
      );
    });
  });

  test('SA-02 保母訂單詳情報價明細與飼主相同（差額 0 不列）', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderPage(page, () => orderDetail('SITTER', { status: 'IN_PROGRESS' }));
    await step('SA-02 保母詳情 $ 1,500 / 無變更列 / $ 1,500', page, async () => {
      await page.goto(`/sitter/orders/${ORDER}`);
      await expectBreakdown(page, 1500, [], 1500);
    });
  });

  test('SA-03 / SA-04 同意差額 +500 → 待補款、補款區塊 $ 500 / 期限 / 收款帳號，無 $ 2,000 應付金額', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const dueAt = addMinutesIso(MOCK_SERVER_TIME, 72 * 60);
    const supplement = buildPayment({
      paymentId: SUP,
      purpose: 'SUPPLEMENT',
      amount: 500,
      status: 'UNPAID',
      dueAt,
      allowedActions: ['UPLOAD']
    });
    const initial = buildPayment({
      paymentId: 'pay-init',
      amount: 1500,
      status: 'VERIFIED',
      currentSubmissionId: 'sub-init'
    });
    const content = {
      removeVisitIds: [V3],
      addItems: [{ date: addDaysYmd(D, 7), planId: P, dailyCount: 2, petIds: [M1, M2] }]
    };
    let accepted: MockCalls = [];
    await mockOrderPage(page, () =>
      orderDetail('OWNER', {
        ...open(accepted.length ? 'AWAITING_SUPPLEMENT' : 'QUOTED'),
        payments: accepted.length ? [initial, supplement] : [initial]
      })
    );
    await mockApi(page, 'GET', apiPath.payments(ORDER), () =>
      ok(accepted.length ? [initial, supplement] : [initial])
    );
    await mockApi(page, 'GET', apiPath.submissions(ORDER, SUP), ok([]));
    await mockApi(
      page,
      'GET',
      apiPath.submissions(ORDER, 'pay-init'),
      ok([buildSubmission({ submissionId: 'sub-init', status: 'ACCEPTED' })])
    );
    const payRef = {
      paymentId: SUP,
      direction: 'CHARGE' as const,
      purpose: 'SUPPLEMENT',
      amount: 500,
      status: 'UNPAID',
      dueAt
    };
    accepted = await mockApi(
      page,
      'POST',
      apiPath.modificationAction(ORDER, MOD, 'accept'),
      ok({
        modificationId: MOD,
        status: 'AWAITING_SUPPLEMENT',
        netPaid: 1500,
        diff: 500,
        payment: payRef,
        orderStatus: 'CONFIRMED',
        totalAmount: 1500
      })
    );
    const calls = accepted;
    await mockApi(page, 'GET', apiPath.modification(ORDER, MOD), () =>
      ok(
        calls.length
          ? mod({
              status: 'AWAITING_SUPPLEMENT',
              requestedContent: content,
              quotedContent: content,
              systemAmount: 2000,
              newTotalAmount: 2000,
              diff: 500,
              payment: payRef,
              allowedActions: []
            })
          : mod({
              requestedContent: content,
              quotedContent: content,
              systemAmount: 2000,
              newTotalAmount: 2000,
              diff: 500
            })
      )
    );

    await step('SA-03 點同意 → 待補款、出現補款區塊（待付款）', page, async () => {
      await openModificationPage(page, 'owner');
      await page.getByTestId('modification-btn-accept').click();
      await expect(page.getByTestId('modification-detail-status')).toHaveText('待補款');
      const block = page.getByTestId(`payment-block-${SUP}`);
      await expect(block).toBeVisible();
      await expect(block.getByTestId('payment-status')).toHaveText('待付款');
      expect(calls).toHaveLength(1);
    });
    await step(
      'SA-04 補款區塊：$ 500、期限、收款帳號；無 $ 2,000 應付金額、無 order-total-amount',
      page,
      async () => {
        const block = page.getByTestId(`payment-block-${SUP}`);
        await expect(block.getByTestId('payment-amount')).toHaveText(money(500));
        await expect(block.getByTestId('payment-due-at')).toContainText(
          `請於 ${tpe(dueAt)} 前完成`
        );
        await expect(block.getByTestId('payment-account-snapshot')).toBeVisible();
        await expect(
          page.getByTestId('payment-amount').filter({ hasText: money(2000) })
        ).toHaveCount(0);
        await expect(page.getByTestId('order-total-amount')).toHaveCount(0);
      }
    );
    await step('SA-03 訂單詳情報價明細尚無變更列（未生效）', page, async () => {
      await page.getByRole('button', { name: '返回訂單' }).click();
      await expectBreakdown(page, 1500, [], 1500);
    });
  });

  test('SA-06 同意保母發起的減少 → 飼主頁待退款、應退款 $ 500、無確認鈕、無補款區塊', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const content = { removeVisitIds: [V3], addItems: [] };
    const refund = buildPayment({
      paymentId: REF,
      direction: 'REFUND',
      purpose: 'MODIFICATION_REFUND',
      amount: 500,
      status: 'UNPAID',
      dueAt: undefined,
      accountSnapshot: undefined,
      allowedActions: []
    });
    delete refund.dueAt;
    delete refund.accountSnapshot;
    const payRef = {
      paymentId: REF,
      direction: 'REFUND' as const,
      purpose: 'MODIFICATION_REFUND',
      amount: 500,
      status: 'UNPAID'
    };
    let calls: MockCalls = [];
    await mockOrderPage(page, () =>
      orderDetail('OWNER', open(calls.length ? 'AWAITING_REFUND' : 'QUOTED', 'SITTER'))
    );
    await mockApi(page, 'GET', apiPath.payments(ORDER), ok([refund]));
    await mockApi(page, 'GET', apiPath.submissions(ORDER, REF), ok([]));
    calls = await mockApi(
      page,
      'POST',
      apiPath.modificationAction(ORDER, MOD, 'accept'),
      ok({
        modificationId: MOD,
        status: 'AWAITING_REFUND',
        netPaid: 1500,
        diff: -500,
        payment: payRef,
        orderStatus: 'CONFIRMED',
        totalAmount: 1500
      })
    );
    await mockApi(page, 'GET', apiPath.modification(ORDER, MOD), () =>
      ok(
        calls.length
          ? mod({
              status: 'AWAITING_REFUND',
              initiatedBy: 'SITTER',
              requestedContent: content,
              quotedContent: content,
              systemAmount: 1000,
              newTotalAmount: 1000,
              diff: -500,
              payment: payRef,
              allowedActions: []
            })
          : mod({
              initiatedBy: 'SITTER',
              requestedContent: content,
              quotedContent: content,
              systemAmount: 1000,
              newTotalAmount: 1000,
              diff: -500,
              allowedActions: ['ACCEPT', 'REJECT']
            })
      )
    );
    await step(
      'SA-06 點同意 → 待退款、應退款 $ 500、退款提示「請將退款帳號提供給保母」、無 btn-verify-payment、無補款區塊',
      page,
      async () => {
        await openModificationPage(page, 'owner');
        await page.getByTestId('modification-btn-accept').click();
        await expect(page.getByTestId('modification-detail-status')).toHaveText('待退款');
        await expect(page.getByTestId('modification-detail-diff')).toContainText(
          `應退款 ${money(500)}`
        );
        const block = page.getByTestId(`payment-block-${REF}`);
        await expect(block).toBeVisible();
        const hint = block.getByTestId('payment-refund-account-hint');
        await expect(hint).toHaveCount(1);
        await expect(hint).toHaveText('請將退款帳號提供給保母');
        await expect(block).not.toContainText('退款帳號請與飼主自行聯繫');
        await expect(block.getByTestId('payment-account-snapshot')).toHaveCount(0);
        await expect(page.getByTestId('btn-verify-payment')).toHaveCount(0);
        await expect(page.getByText('補款', { exact: true })).toHaveCount(0);
        expect(calls).toHaveLength(1);
      }
    );
  });

  test('SA-06 保母頁退款區塊：提示「退款帳號請與飼主自行聯繫」、無飼主句、不顯示收款帳號', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const payRef = {
      paymentId: REF,
      direction: 'REFUND' as const,
      purpose: 'MODIFICATION_REFUND',
      amount: 500,
      status: 'UNPAID'
    };
    const refund = buildPayment({
      paymentId: REF,
      direction: 'REFUND',
      purpose: 'MODIFICATION_REFUND',
      amount: 500,
      allowedActions: ['UPLOAD']
    });
    delete refund.dueAt;
    delete refund.accountSnapshot;
    await mockOrderPage(page, () => orderDetail('SITTER', open('AWAITING_REFUND', 'SITTER')));
    await mockApi(page, 'GET', apiPath.payments(ORDER), ok([refund]));
    await mockApi(page, 'GET', apiPath.submissions(ORDER, REF), ok([]));
    await mockModification(
      page,
      ORDER,
      mod({
        status: 'AWAITING_REFUND',
        initiatedBy: 'SITTER',
        newTotalAmount: 1000,
        diff: -500,
        payment: payRef,
        allowedActions: []
      })
    );
    await step(
      'SA-06 保母協商頁退款區塊：提示 1 個「退款帳號請與飼主自行聯繫」、無飼主句、無帳號快照',
      page,
      async () => {
        await openModificationPage(page, 'sitter');
        const block = page.getByTestId(`payment-block-${REF}`);
        await expect(block).toBeVisible();
        const hint = block.getByTestId('payment-refund-account-hint');
        await expect(hint).toHaveCount(1);
        await expect(hint).toHaveText('退款帳號請與飼主自行聯繫');
        await expect(block).not.toContainText('請將退款帳號提供給保母');
        await expect(block.getByTestId('payment-account-snapshot')).toHaveCount(0);
      }
    );
  });

  test('SA-07 同意時部分行程已開始（409 VISIT_ALREADY_STARTED）→「部分行程已開始，請重新協商」', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    await mockOrderPage(page, () => orderDetail('OWNER', open('QUOTED')));
    await mockModification(
      page,
      ORDER,
      mod({
        requestedContent: { removeVisitIds: [V2, V3], addItems: [] },
        quotedContent: { removeVisitIds: [V2, V3], addItems: [] },
        newTotalAmount: 500,
        diff: -1000
      })
    );
    const e23 = await mockApi(
      page,
      'POST',
      apiPath.modificationAction(ORDER, MOD, 'accept'),
      errorReply(409, 'VISIT_ALREADY_STARTED', { visitIds: [V2] })
    );
    await step('SA-07 點同意 → 文案、狀態仍待飼主回應', page, async () => {
      await openModificationPage(page, 'owner');
      await page.getByTestId('modification-btn-accept').click();
      await expect(page.getByRole('alert')).toHaveText('部分行程已開始，請重新協商');
      await expect(page.getByTestId('modification-detail-status')).toHaveText('待飼主回應');
      expect(e23).toHaveLength(1);
      return { e23Status: e23[0].status };
    });
  });

  test('SA-11 飼主拒絕 QUOTED → 已拒絕與結束時間；之後從變更歷史回到同一唯讀明細', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const endedAt = addMinutesIso(MOCK_SERVER_TIME, 1);
    let calls: MockCalls = [];
    await mockOrderPage(
      page,
      () =>
        calls.length
          ? orderDetail('OWNER', { allowedActions: ['REQUEST_MODIFICATION'] })
          : orderDetail('OWNER', open('QUOTED')),
      () =>
        calls.length
          ? [
              {
                modificationId: MOD,
                type: 'CHANGE',
                status: 'REJECTED',
                initiatedBy: 'OWNER',
                reason: '測試',
                createdAt: MOCK_SERVER_TIME,
                endedAt
              }
            ]
          : []
    );
    calls = await mockApi(
      page,
      'POST',
      apiPath.modificationAction(ORDER, MOD, 'reject'),
      ok({ modificationId: MOD, status: 'REJECTED', endedAt })
    );
    await mockApi(page, 'GET', apiPath.modification(ORDER, MOD), () =>
      ok(
        calls.length
          ? mod({ status: 'REJECTED', endedAt, allowedActions: [] })
          : mod({
              requestedContent: { removeVisitIds: [V3], addItems: [] },
              quotedContent: { removeVisitIds: [V3], addItems: [] },
              newTotalAmount: 1000,
              diff: -500
            })
      )
    );
    await step('SA-11 點拒絕 → 已拒絕、結束時間', page, async () => {
      await openModificationPage(page, 'owner');
      await page.getByTestId('modification-btn-reject').click();
      await expect(page.getByTestId('modification-detail-status')).toHaveText('已拒絕');
      await expect(page.getByTestId('modification-detail')).toContainText(
        `結束時間${tpe(endedAt)}`
      );
      await expectOnlyButtons(page, []);
      expect(calls).toHaveLength(1);
      return { e21Body: calls[0].body ?? null };
    });
    await step('SA-11 訂單詳情點 modification-history-item → 同一唯讀明細', page, async () => {
      await page.getByRole('button', { name: '返回訂單' }).click();
      await page.getByTestId(`modification-history-item-${MOD}`).click();
      await expect(page).toHaveURL(new RegExp(`/orders/${ORDER}/modifications/${MOD}$`));
      await expect(page.getByTestId('modification-detail-status')).toHaveText('已拒絕');
      await expectOnlyButtons(page, []);
    });
  });

  test('SA-14 QUOTED 已過期：飼主協商頁無按鈕、顯示「此變更請求已逾期」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderPage(page, () => orderDetail('OWNER', open('QUOTED')));
    await mockModification(
      page,
      ORDER,
      mod({ expiresAt: addMinutesIso(MOCK_SERVER_TIME, -1), allowedActions: [] })
    );
    await step('SA-14 協商頁逾期', page, async () => {
      await openModificationPage(page, 'owner');
      await expect(page.getByTestId('modification-detail-expired-message')).toHaveText(
        '此變更請求已逾期'
      );
      await expectOnlyButtons(page, []);
    });
  });
});

test.describe('TS-023 子模組 2：補款（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  const dueAt = addMinutesIso(MOCK_SERVER_TIME, 72 * 60);
  const supRef = {
    paymentId: SUP,
    direction: 'CHARGE' as const,
    purpose: 'SUPPLEMENT',
    amount: 500,
    status: 'UNPAID',
    dueAt
  };
  const supMod = (overrides: Partial<ModificationDetail> = {}) =>
    mod({
      status: 'AWAITING_SUPPLEMENT',
      newTotalAmount: 2000,
      systemAmount: 2000,
      diff: 500,
      payment: supRef,
      allowedActions: [],
      ...overrides
    });

  test('SS-01 飼主在補款區塊上傳憑證 → submission-history 出現 54321（待核對）、付款「待核對」', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    await mockOrderPage(page, () => orderDetail('OWNER', open('AWAITING_SUPPLEMENT')));
    await mockModification(page, ORDER, supMod());
    const sub = buildSubmission({
      submissionId: 'sub-sup',
      lastFive: '54321',
      status: 'SUBMITTED'
    });
    let e11: MockCalls = [];
    await mockApi(page, 'GET', apiPath.payments(ORDER), () =>
      ok([
        e11.length
          ? buildPayment({
              paymentId: SUP,
              purpose: 'SUPPLEMENT',
              amount: 500,
              status: 'SUBMITTED',
              dueAt,
              currentSubmissionId: 'sub-sup',
              allowedActions: []
            })
          : buildPayment({
              paymentId: SUP,
              purpose: 'SUPPLEMENT',
              amount: 500,
              status: 'UNPAID',
              dueAt,
              allowedActions: ['UPLOAD']
            })
      ])
    );
    await mockApi(page, 'GET', apiPath.submissions(ORDER, SUP), () => ok(e11.length ? [sub] : []));
    e11 = await mockApi(
      page,
      'POST',
      apiPath.submissions(ORDER, SUP),
      ok(
        { submissionId: 'sub-sup', paymentStatus: 'SUBMITTED', submittedAt: MOCK_SERVER_TIME },
        201
      )
    );
    const calls = e11;
    await step('SS-01 勾聲明、後五碼 54321、選 PNG、送出', page, async () => {
      await openModificationPage(page, 'owner');
      const block = page.getByTestId(`payment-block-${SUP}`);
      await block.getByTestId('proof-disclaimer-checkbox').check();
      await block.getByTestId('proof-last5-input').fill('54321');
      await block
        .getByTestId('proof-file-input')
        .setInputFiles({ name: 'proof.png', mimeType: 'image/png', buffer: PNG });
      await block.getByTestId('proof-submit-btn').click();
      await expect.poll(() => calls.length).toBe(1);
      const item = block.getByTestId('submission-history-item-sub-sup');
      await expect(item).toContainText('後五碼 54321');
      await expect(item).toContainText('待核對');
      await expect(block.getByTestId('payment-status')).toHaveText('待核對');
      expect(calls[0].contentType).toContain('multipart/form-data');
      expect(calls[0].idempotencyKey).toBeTruthy();
      return { e11ContentType: calls[0].contentType };
    });
  });

  test('SS-02 保母核對補款 → 已生效、付款已確認；雙方報價明細 $ 1,500 / +$ 500 列 / $ 2,000', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    let e14: MockCalls = [];
    const adj = [
      {
        modificationId: MOD,
        kind: 'SETTLED',
        effectiveAt: MOCK_SERVER_TIME,
        removedVisitDates: [addDaysYmd(D, 5)],
        addedItems: [{ date: addDaysYmd(D, 7), planTitle: '到府貓咪照護', dailyCount: 2 }],
        totalBefore: 1500,
        totalAfter: 2000,
        amountChange: 500
      }
    ];
    await mockOrderPage(page, () =>
      e14.length
        ? orderDetail('SITTER', { quote: quote(1500, adj), netPaid: 2000 })
        : orderDetail('SITTER', open('AWAITING_SUPPLEMENT'))
    );
    const sub: SubmissionItem = buildSubmission({
      submissionId: 'sub-sup',
      lastFive: '54321',
      status: 'SUBMITTED'
    });
    await mockApi(page, 'GET', apiPath.payments(ORDER), () =>
      ok([
        buildPayment({
          paymentId: SUP,
          purpose: 'SUPPLEMENT',
          amount: 500,
          status: e14.length ? 'VERIFIED' : 'SUBMITTED',
          dueAt,
          currentSubmissionId: 'sub-sup',
          allowedActions: e14.length ? [] : ['VERIFY', 'REJECT']
        })
      ])
    );
    await mockApi(page, 'GET', apiPath.submissions(ORDER, SUP), () =>
      ok([{ ...sub, status: e14.length ? 'ACCEPTED' : 'SUBMITTED' }])
    );
    await mockProofUrl(page, ORDER, SUP, 'sub-sup');
    e14 = await mockApi(
      page,
      'POST',
      apiPath.verifyPayment(ORDER, SUP),
      ok({
        paymentId: SUP,
        paymentStatus: 'VERIFIED',
        modification: { modificationId: MOD, status: 'SETTLED' },
        orderStatus: 'CONFIRMED'
      })
    );
    await mockApi(page, 'GET', apiPath.modification(ORDER, MOD), () =>
      ok(
        e14.length
          ? supMod({
              status: 'SETTLED',
              endedAt: MOCK_SERVER_TIME,
              payment: { ...supRef, status: 'VERIFIED' }
            })
          : supMod({ payment: { ...supRef, status: 'SUBMITTED' } })
      )
    );
    await step('SS-02 核對區：$ 500、憑證圖已載入、後五碼 54321', page, async () => {
      await openModificationPage(page, 'sitter');
      const block = page.getByTestId(`payment-block-${SUP}`);
      await expect(block.getByTestId('payment-amount')).toHaveText(money(500));
      await expect(block.getByTestId('submission-history-item-sub-sup')).toContainText(
        '後五碼 54321'
      );
      const img = block.getByTestId('submission-history-image-sub-sup');
      await img.getByRole('button', { name: '檢視憑證' }).click();
      await expect(img.locator('img')).toBeVisible();
      const naturalWidth = await img
        .locator('img')
        .evaluate((el) => (el as HTMLImageElement).naturalWidth);
      expect(naturalWidth).toBeGreaterThan(0);
      return { naturalWidth };
    });
    await step('SS-02 點確認收款 → 已生效、付款已確認', page, async () => {
      await page.getByTestId('btn-verify-payment').click();
      await expect(
        page.getByTestId(`payment-block-${SUP}`).getByTestId('payment-status')
      ).toHaveText('已確認');
      expect(e14).toHaveLength(1);
      expect(e14[0].body).toEqual({ submissionId: 'sub-sup' });
      return { e14Body: e14[0].body };
    });
    await step('SS-02 保母訂單詳情報價明細三段', page, async () => {
      await page.getByRole('button', { name: '返回訂單' }).click();
      await expectBreakdown(page, 1500, [{ id: MOD, change: 500, text: addDaysYmd(D, 7) }], 2000);
    });
  });

  test('SS-04 / SS-05 補款逾時：明細 $ 1,700 / 只列 V3 日期 -$ 500 / $ 1,200；系統退款變更差額「應退款 $ 500」', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const adj = [
      {
        modificationId: MOD,
        kind: 'SUPPLEMENT_EXPIRED',
        effectiveAt: MOCK_SERVER_TIME,
        removedVisitDates: [addDaysYmd(D, 5)],
        totalBefore: 1700,
        totalAfter: 1200,
        amountChange: -500
      }
    ];
    const sysRef = {
      paymentId: REF,
      direction: 'REFUND' as const,
      purpose: 'MODIFICATION_REFUND',
      amount: 500,
      status: 'UNPAID'
    };
    await mockOrderPage(page, () =>
      orderDetail('OWNER', {
        quote: {
          original: {
            baseAmount: 1500,
            surchargeAmount: 200,
            pricingNotes: '加價',
            totalAmount: 1700
          },
          adjustments: adj,
          totalAmount: 1200
        },
        netPaid: 1700,
        openModification: {
          modificationId: 'mod-sys',
          status: 'AWAITING_REFUND',
          initiatedBy: 'SYSTEM'
        }
      })
    );
    await mockModification(
      page,
      ORDER,
      mod({
        modificationId: 'mod-sys',
        status: 'AWAITING_REFUND',
        initiatedBy: 'SYSTEM',
        reason: '補款逾期自動退款',
        requestedContent: {},
        quotedContent: { removeVisitIds: [], addItems: [] },
        systemAmount: 1200,
        newTotalAmount: 1200,
        surchargeAmount: 0,
        discountAmount: 0,
        netPaid: 1700,
        diff: -500,
        expiresAt: undefined,
        sourceModificationId: MOD,
        payment: sysRef,
        allowedActions: []
      })
    );
    const refund = buildPayment({
      paymentId: REF,
      direction: 'REFUND',
      purpose: 'MODIFICATION_REFUND',
      amount: 500,
      allowedActions: []
    });
    delete refund.dueAt;
    delete refund.accountSnapshot;
    await mockApi(page, 'GET', apiPath.payments(ORDER), ok([refund]));
    await mockApi(page, 'GET', apiPath.submissions(ORDER, REF), ok([]));
    await step(
      'SS-04 飼主詳情報價明細：$ 1,700 / 原變更列只列 V3 日期 -$ 500 / $ 1,200；系統退款不列',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER}`);
        await expectBreakdown(
          page,
          1700,
          [{ id: MOD, change: -500, text: addDaysYmd(D, 5) }],
          1200
        );
        await expect(page.getByTestId(`order-detail-quote-modification-${MOD}`)).not.toContainText(
          addDaysYmd(D, 7)
        );
        await expect(page.getByTestId('order-detail-quote-modification-mod-sys')).toHaveCount(0);
      }
    );
    await step('SS-05 飼主開系統退款協商頁：差額「應退款 $ 500」', page, async () => {
      await page.getByTestId('owner-order-detail-btn-open-modification').click();
      await expect(page).toHaveURL(new RegExp(`/orders/${ORDER}/modifications/mod-sys$`));
      await expect(page.getByTestId('modification-detail-status')).toHaveText('待退款');
      await expect(page.getByTestId('modification-detail-diff')).toContainText(
        `應退款 ${money(500)}`
      );
    });
  });

  test('SS-06 純新增補款逾時：明細只有 $ 1,500 / $ 1,500，無變更列', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderPage(page, () =>
      orderDetail('OWNER', { allowedActions: ['REQUEST_MODIFICATION'] })
    );
    await step('SS-06 報價明細無變更列', page, async () => {
      await page.goto(`/owner/orders/${ORDER}`);
      await expectBreakdown(page, 1500, [], 1500);
    });
  });

  test('SS-10 補款已過期：飼主重新上傳回 DEADLINE_PASSED → 顯示「補款期限已過」', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const d1 = addMinutesIso(MOCK_SERVER_TIME, -1);
    await mockOrderPage(page, () => orderDetail('OWNER', open('AWAITING_SUPPLEMENT')));
    await mockModification(page, ORDER, supMod({ payment: { ...supRef, dueAt: d1 } }));
    await mockApi(
      page,
      'GET',
      apiPath.payments(ORDER),
      ok([
        buildPayment({
          paymentId: SUP,
          purpose: 'SUPPLEMENT',
          amount: 500,
          status: 'UNPAID',
          dueAt: d1,
          allowedActions: ['UPLOAD']
        })
      ])
    );
    await mockApi(
      page,
      'GET',
      apiPath.submissions(ORDER, SUP),
      ok([
        buildSubmission({
          submissionId: 'sub-old',
          lastFive: '54321',
          status: 'REJECTED',
          rejectReason: '金額不符'
        })
      ])
    );
    const e11 = await mockApi(
      page,
      'POST',
      apiPath.submissions(ORDER, SUP),
      deadlinePassedReply('PAYMENT_DUE_AT', d1)
    );
    await step('SS-10 飼主補款區塊重新上傳 → 「補款期限已過」', page, async () => {
      await openModificationPage(page, 'owner');
      const block = page.getByTestId(`payment-block-${SUP}`);
      await block.getByTestId('proof-disclaimer-checkbox').check();
      await block.getByTestId('proof-last5-input').fill('54321');
      await block
        .getByTestId('proof-file-input')
        .setInputFiles({ name: 'proof.png', mimeType: 'image/png', buffer: PNG });
      await block.getByTestId('proof-submit-btn').click();
      await expect.poll(() => e11.length).toBe(1);
      await expect(block.getByRole('alert')).toHaveText('補款期限已過');
      return { e11Status: e11[0].status };
    });
  });

  test('SS-10 保母駁回已過期的補款憑證：先跳逾期確認框，再填原因送出', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const d1 = addMinutesIso(MOCK_SERVER_TIME, -1);
    await mockOrderPage(page, () => orderDetail('SITTER', open('AWAITING_SUPPLEMENT')));
    await mockModification(
      page,
      ORDER,
      supMod({ payment: { ...supRef, dueAt: d1, status: 'SUBMITTED' } })
    );
    let e15: MockCalls = [];
    await mockApi(page, 'GET', apiPath.payments(ORDER), () =>
      ok([
        buildPayment({
          paymentId: SUP,
          purpose: 'SUPPLEMENT',
          amount: 500,
          status: e15.length ? 'UNPAID' : 'SUBMITTED',
          dueAt: d1,
          currentSubmissionId: e15.length ? undefined : 'sub-sup',
          allowedActions: e15.length ? [] : ['VERIFY', 'REJECT']
        })
      ])
    );
    await mockApi(page, 'GET', apiPath.submissions(ORDER, SUP), () =>
      ok([
        buildSubmission({
          submissionId: 'sub-sup',
          lastFive: '54321',
          status: e15.length ? 'REJECTED' : 'SUBMITTED',
          ...(e15.length ? { rejectReason: '金額不符' } : {})
        })
      ])
    );
    e15 = await mockApi(
      page,
      'POST',
      apiPath.rejectPayment(ORDER, SUP),
      ok({ paymentId: SUP, paymentStatus: 'UNPAID', submissionId: 'sub-sup' })
    );
    await step('SS-10 點駁回 → 逾期確認框 → 填「金額不符」送出', page, async () => {
      await openModificationPage(page, 'sitter');
      const block = page.getByTestId(`payment-block-${SUP}`);
      await block.getByTestId('btn-reject-payment').click();
      await expect(page.getByTestId('reject-overdue-dialog')).toBeVisible();
      await page.getByTestId('reject-overdue-dialog-btn-confirm').click();
      await block.getByTestId('reject-reason-input').fill('金額不符');
      await block.getByTestId('reject-submit-btn').click();
      await expect.poll(() => e15.length).toBe(1);
      await expect(block.getByTestId('payment-status')).toHaveText('待付款');
      await expect(block.getByTestId('submission-history-item-sub-sup')).toContainText('已駁回');
      expect(e15[0].body).toEqual({ submissionId: 'sub-sup', reason: '金額不符' });
      return { e15Body: e15[0].body };
    });
  });

  test('SS-11 兩次調整：明細 A（-$ 500）、B（-$ 500）兩列，目前總額 $ 500', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const adj = [
      {
        modificationId: 'mod-a',
        kind: 'SETTLED',
        effectiveAt: addMinutesIso(MOCK_SERVER_TIME, -60),
        removedVisitDates: [addDaysYmd(D, 4)],
        totalBefore: 1500,
        totalAfter: 1000,
        amountChange: -500
      },
      {
        modificationId: 'mod-b',
        kind: 'SUPPLEMENT_EXPIRED',
        effectiveAt: MOCK_SERVER_TIME,
        removedVisitDates: [addDaysYmd(D, 5)],
        totalBefore: 1000,
        totalAfter: 500,
        amountChange: -500
      }
    ];
    await mockOrderPage(page, () =>
      orderDetail('OWNER', { quote: quote(1500, adj), netPaid: 1000 })
    );
    await step('SS-11 報價明細兩列依 effectiveAt 正序', page, async () => {
      await page.goto(`/owner/orders/${ORDER}`);
      await expectBreakdown(
        page,
        1500,
        [
          { id: 'mod-a', change: -500 },
          { id: 'mod-b', change: -500 }
        ],
        500
      );
      const ids = await page
        .locator('[data-testid^="order-detail-quote-modification-"]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
      expect(ids).toEqual([
        'order-detail-quote-modification-mod-a',
        'order-detail-quote-modification-mod-b'
      ]);
      return { order: ids };
    });
  });
});

test.describe('TS-023 子模組 3：退款與結清（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  const refRef = {
    paymentId: REF,
    direction: 'REFUND' as const,
    purpose: 'MODIFICATION_REFUND',
    amount: 500,
    status: 'UNPAID'
  };
  const refundMod = (overrides: Partial<ModificationDetail> = {}) =>
    mod({
      status: 'AWAITING_REFUND',
      initiatedBy: 'SITTER',
      requestedContent: { removeVisitIds: [V3], addItems: [] },
      quotedContent: { removeVisitIds: [V3], addItems: [] },
      systemAmount: 1000,
      newTotalAmount: 1000,
      diff: -500,
      payment: refRef,
      allowedActions: [],
      ...overrides
    });
  const refundPayment = (overrides: Partial<PaymentView> = {}) => {
    const p = buildPayment({
      paymentId: REF,
      direction: 'REFUND',
      purpose: 'MODIFICATION_REFUND',
      amount: 500,
      status: 'UNPAID',
      allowedActions: [],
      ...overrides
    });
    delete p.dueAt;
    delete p.accountSnapshot;
    return p;
  };

  test('SR-01 保母在退款區塊上傳退款憑證 → submission-history 出現一筆', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderPage(page, () => orderDetail('SITTER', open('AWAITING_REFUND', 'SITTER')));
    await mockModification(page, ORDER, refundMod());
    let e11: MockCalls = [];
    await mockApi(page, 'GET', apiPath.payments(ORDER), () =>
      ok([
        e11.length
          ? refundPayment({ status: 'SUBMITTED', currentSubmissionId: 'sub-ref' })
          : refundPayment({ allowedActions: ['UPLOAD'] })
      ])
    );
    await mockApi(page, 'GET', apiPath.submissions(ORDER, REF), () =>
      ok(e11.length ? [buildSubmission({ submissionId: 'sub-ref', lastFive: '22222' })] : [])
    );
    e11 = await mockApi(
      page,
      'POST',
      apiPath.submissions(ORDER, REF),
      ok(
        { submissionId: 'sub-ref', paymentStatus: 'SUBMITTED', submittedAt: MOCK_SERVER_TIME },
        201
      )
    );
    await step('SR-01 勾聲明、22222、選檔、送出', page, async () => {
      await openModificationPage(page, 'sitter');
      const block = page.getByTestId(`payment-block-${REF}`);
      await block.getByTestId('proof-disclaimer-checkbox').check();
      await block.getByTestId('proof-last5-input').fill('22222');
      await block
        .getByTestId('proof-file-input')
        .setInputFiles({ name: 'proof.png', mimeType: 'image/png', buffer: PNG });
      await block.getByTestId('proof-submit-btn').click();
      await expect.poll(() => e11.length).toBe(1);
      await expect(block.getByTestId('submission-history-item-sub-ref')).toContainText(
        '後五碼 22222'
      );
    });
  });

  test('SR-02 飼主確認收到退款：上傳前無確認鈕、上傳後才有；確認後已生效；明細 $ 1,500 / -$ 500 / $ 1,000', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const state = { uploaded: false };
    let e14: MockCalls = [];
    const verified = () => e14.length > 0;
    const adj = [
      {
        modificationId: MOD,
        kind: 'SETTLED',
        effectiveAt: MOCK_SERVER_TIME,
        removedVisitDates: [addDaysYmd(D, 5)],
        totalBefore: 1500,
        totalAfter: 1000,
        amountChange: -500
      }
    ];
    await mockOrderPage(page, () =>
      verified()
        ? orderDetail('OWNER', { quote: quote(1500, adj), netPaid: 1000 })
        : orderDetail('OWNER', open('AWAITING_REFUND', 'SITTER'))
    );
    await mockApi(page, 'GET', apiPath.payments(ORDER), () =>
      ok([
        verified()
          ? refundPayment({ status: 'VERIFIED', currentSubmissionId: 'sub-ref' })
          : state.uploaded
            ? refundPayment({
                status: 'SUBMITTED',
                currentSubmissionId: 'sub-ref',
                allowedActions: ['VERIFY']
              })
            : refundPayment()
      ])
    );
    await mockApi(page, 'GET', apiPath.submissions(ORDER, REF), () =>
      ok(
        state.uploaded
          ? [
              buildSubmission({
                submissionId: 'sub-ref',
                lastFive: '22222',
                status: verified() ? 'ACCEPTED' : 'SUBMITTED'
              })
            ]
          : []
      )
    );
    e14 = await mockApi(
      page,
      'POST',
      apiPath.verifyPayment(ORDER, REF),
      ok({
        paymentId: REF,
        paymentStatus: 'VERIFIED',
        modification: { modificationId: MOD, status: 'SETTLED' },
        orderStatus: 'CONFIRMED'
      })
    );
    await mockApi(page, 'GET', apiPath.modification(ORDER, MOD), () =>
      ok(
        e14.length
          ? refundMod({
              status: 'SETTLED',
              endedAt: MOCK_SERVER_TIME,
              payment: { ...refRef, status: 'VERIFIED' }
            })
          : refundMod()
      )
    );
    await step('SR-02 保母上傳前：飼主協商頁沒有 btn-verify-payment', page, async () => {
      await openModificationPage(page, 'owner');
      await expect(page.getByTestId(`payment-block-${REF}`)).toBeVisible();
      await expect(page.getByTestId('btn-verify-payment')).toHaveCount(0);
    });
    state.uploaded = true;
    await step(
      'SR-02 保母上傳後重新開啟：出現 btn-verify-payment，點擊 → 已生效',
      page,
      async () => {
        await page.reload();
        await expect(page.getByTestId('btn-verify-payment')).toBeVisible();
        await page.getByTestId('btn-verify-payment').click();
        await expect.poll(() => e14.length).toBe(1);
        await expect(page.getByTestId('modification-detail-status')).toHaveText('已生效');
        return { e14Body: e14[0].body };
      }
    );
    await step('SR-02 訂單詳情報價明細 $ 1,500 / -$ 500 / $ 1,000', page, async () => {
      await page.getByRole('button', { name: '返回訂單' }).click();
      await expectBreakdown(page, 1500, [{ id: MOD, change: -500 }], 1000);
    });
  });

  test('SR-03 退款尚未上傳：飼主協商頁無確認鈕，有款項爭議入口 payment-refund-dispute-link', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    await mockOrderPage(page, () => orderDetail('OWNER', open('AWAITING_REFUND', 'SITTER')));
    await mockModification(page, ORDER, refundMod({ allowedActions: [] }));
    await mockApi(page, 'GET', apiPath.payments(ORDER), ok([refundPayment()]));
    await mockApi(page, 'GET', apiPath.submissions(ORDER, REF), ok([]));
    await step(
      'SR-03 飼主協商頁：無 btn-verify-payment、有 payment-refund-dispute-link',
      page,
      async () => {
        await openModificationPage(page, 'owner');
        await expect(page.getByTestId(`payment-block-${REF}`)).toBeVisible();
        await expect(page.getByTestId('btn-verify-payment')).toHaveCount(0);
        await expect(page.getByTestId('payment-refund-dispute-link')).toBeVisible();
      }
    );
  });

  test('SR-04 變更結清後訂單取消：顯示 owner-order-detail-cancel-result，明細 $ 1,500 / -$ 1,200 / $ 300', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const adj = [
      {
        modificationId: MOD,
        kind: 'SETTLED',
        effectiveAt: MOCK_SERVER_TIME,
        removedVisitDates: [addDaysYmd(D, 3), addDaysYmd(D, 4), addDaysYmd(D, 5)],
        totalBefore: 1500,
        totalAfter: 300,
        amountChange: -1200
      }
    ];
    const cancelled = orderDetail('OWNER', {
      status: 'CANCELLED',
      quote: quote(1500, adj),
      netPaid: 300,
      cancellation: {
        cancelledBy: 'SYSTEM',
        reasonCode: 'MODIFICATION',
        cancelledAt: MOCK_SERVER_TIME
      }
    });
    await mockOrderPage(page, () => cancelled);
    await step('SR-04 已取消結果 + 報價明細仍顯示', page, async () => {
      await page.goto(`/owner/orders/${ORDER}`);
      await expect(page.getByTestId('owner-order-detail-cancel-result')).toBeVisible();
      await expectBreakdown(page, 1500, [{ id: MOD, change: -1200 }], 300);
    });
  });

  test('SR-07 系統退款變更：協商頁顯示「此退款由系統建立，無法撤回」、無撤回按鈕', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderPage(page, () => orderDetail('SITTER', open('AWAITING_REFUND', 'SYSTEM')));
    await mockModification(
      page,
      ORDER,
      refundMod({
        initiatedBy: 'SYSTEM',
        reason: '補款逾期自動退款',
        sourceModificationId: 'mod-src'
      })
    );
    await mockApi(
      page,
      'GET',
      apiPath.payments(ORDER),
      ok([refundPayment({ allowedActions: ['UPLOAD'] })])
    );
    await mockApi(page, 'GET', apiPath.submissions(ORDER, REF), ok([]));
    await step('SR-07 保母開系統退款協商頁', page, async () => {
      await openModificationPage(page, 'sitter');
      await expect(page.getByTestId('modification-btn-withdraw')).toHaveCount(0);
      await expect(page.getByTestId('modification-detail')).toContainText(
        '此退款由系統建立，無法撤回'
      );
    });
  });

  test('SR-08 系統退款結清後：明細只有 1 列（SUPPLEMENT_EXPIRED 500 → 0）、目前總額 $ 0', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const adj = [
      {
        modificationId: MOD,
        kind: 'SUPPLEMENT_EXPIRED',
        effectiveAt: MOCK_SERVER_TIME,
        removedVisitDates: [addDaysYmd(D, 3)],
        totalBefore: 500,
        totalAfter: 0,
        amountChange: -500
      }
    ];
    await mockOrderPage(page, () =>
      orderDetail('OWNER', {
        status: 'CANCELLED',
        quote: {
          original: {
            baseAmount: 1500,
            discountAmount: 1000,
            pricingNotes: '折扣',
            totalAmount: 500
          },
          adjustments: adj,
          totalAmount: 0
        },
        netPaid: 0,
        cancellation: {
          cancelledBy: 'SYSTEM',
          reasonCode: 'MODIFICATION',
          cancelledAt: MOCK_SERVER_TIME
        }
      })
    );
    await step('SR-08 報價明細 1 列、目前總額 $ 0', page, async () => {
      await page.goto(`/owner/orders/${ORDER}`);
      await expectBreakdown(page, 500, [{ id: MOD, change: -500 }], 0);
    });
  });
});
