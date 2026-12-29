import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import type { OrderDetail, PaymentView } from '../../src/api/orderApi';
import { step, apiStep } from '../support/evidence';
import { addDaysYmd } from '../support/orderFixtures';
import {
  type JourneyParties,
  type TestAccount,
  awaitOrderStatus,
  bootstrapOrder,
  bootstrapParties,
  fulfillApi,
  guardTaipeiMidnight,
  money,
  newRunId,
  openBrowserAs,
  orderApi,
  pngUpload,
  pollUntil,
  provisionAndLogin,
  serverDate,
  unwrap
} from './helpers';

/**
 * TS-007 線下付款憑證上傳與核對 —— 退款帳號提示（PRD-007 AC-1.2、SD-ORDER §9.2 / M40）的真實後端步驟。
 * 打真後端（CI = 正式站）。覆蓋 P-05、P-05a ~ P-05f、P-07a；P-05g（VERIFIED / VOID 三方 mock）與其餘畫面步驟在
 * e2e/offline-payment.spec.ts（mock）。
 *
 * - 每個 test 自己 provision 帳號與訂單（TS §1.1 / §1.2 builder），可獨立重跑；清除由 cleanup-e2e-journeys 負責。
 * - 退款提示一律限定在 `payment-block-{paymentId}` 內，計數前先斷言該容器可見（SD-ORDER §9.2、TS §5 第 6 點）。
 * - 跨身分讀寫一律 pollUntil / awaitOrderStatus。
 */

const HINT_SITTER = '退款帳號請與飼主自行聯繫';
const HINT_OWNER = '請將退款帳號提供給保母';

interface Parties extends JourneyParties {
  admin: TestAccount;
}

/** TS §1.1：sitter（PRO、收款帳號 X、方案 p1 600）、owner（小橘）、admin */
async function setupParties(request: APIRequestContext): Promise<Parties> {
  const runId = newRunId();
  const parties = await bootstrapParties(request, {
    runId,
    sitterName: '測試保母',
    ownerName: '林飼主'
  });
  const admin = await provisionAndLogin(request, {
    alias: 'admin',
    roles: ['ADMIN'],
    displayName: '管理員',
    runId
  });
  return { ...parties, admin };
}

interface RefundOrder {
  orderId: string;
  initialId: string;
  mod: string;
  /** MODIFICATION_REFUND paymentId */
  R: string;
}

/** O_CONF（F = 台北今天 + 7，F ~ F+4、3000）→ O_REFUND（owner E17 減少最後 2 個行程 → sitter E20 原內容 → owner E23） */
async function mkRefund(request: APIRequestContext, p: Parties): Promise<RefundOrder> {
  const F = serverDate(p, 7);
  const o = await bootstrapOrder(request, p, {
    until: 'CONFIRMED',
    groups: [
      {
        planId: p.plans.p1,
        dates: [0, 1, 2, 3, 4].map((i) => addDaysYmd(F, i)),
        dailyCount: 1,
        petIds: [p.pets.cat1]
      }
    ]
  });
  expect(o.baseAmount).toBe(3000);
  const visits = [...unwrap(await fulfillApi.listVisits(request, p.owner, o.orderId), 'F1').visits]
    .sort((a, b) => a.serviceDate.localeCompare(b.serviceDate))
    .map((v) => v.visitId);
  expect(visits).toHaveLength(5);
  const m = unwrap(
    await orderApi.initiateModification(request, p.owner, o.orderId, {
      type: 'CHANGE',
      removeVisitIds: visits.slice(3),
      reason: '少去兩天'
    }),
    'E17'
  );
  const detail = await pollUntil(
    () => orderApi.getModification(request, p.sitter, o.orderId, m.modificationId),
    (r) => r.ok
  );
  unwrap(
    await orderApi.quoteModification(request, p.sitter, o.orderId, m.modificationId, {
      removeVisitIds: detail.body.requestedContent?.removeVisitIds ?? [],
      addItems: detail.body.requestedContent?.addItems ?? []
    }),
    'E20'
  );
  await pollUntil(
    () => orderApi.getModification(request, p.owner, o.orderId, m.modificationId),
    (r) => r.ok && r.body.status === 'QUOTED'
  );
  const a = unwrap(
    await orderApi.acceptModification(request, p.owner, o.orderId, m.modificationId),
    'E23'
  );
  expect(a.status).toBe('AWAITING_REFUND');
  expect(a.payment).toMatchObject({
    direction: 'REFUND',
    purpose: 'MODIFICATION_REFUND',
    amount: 1200
  });
  const R = a.payment?.paymentId ?? '';
  await pollUntil(
    () => orderApi.listPayments(request, p.sitter, o.orderId),
    (r) => r.ok && r.body.some((x) => x.paymentId === R && x.status === 'UNPAID')
  );
  return { orderId: o.orderId, initialId: o.paymentId ?? '', mod: m.modificationId, R };
}

/** O_REFUND_SUB：sitter E11 對退款上傳（54321） */
async function submitRefund(request: APIRequestContext, p: Parties, o: RefundOrder) {
  const sub = unwrap(
    await orderApi.submitPaymentProof(request, p.sitter, o.orderId, o.R, {
      lastFive: '54321',
      file: pngUpload()
    }),
    'E11 退款'
  );
  expect(sub.paymentStatus).toBe('SUBMITTED');
  await pollUntil(
    () => orderApi.listPayments(request, p.owner, o.orderId),
    (r) => r.ok && r.body.some((x) => x.paymentId === o.R && x.status === 'SUBMITTED')
  );
  return sub.submissionId;
}

/** E24 → DISPUTED（雙方可讀一致） */
async function dispute(
  request: APIRequestContext,
  p: Parties,
  by: TestAccount,
  orderId: string,
  text: string
) {
  const r = unwrap(await orderApi.openPaymentDispute(request, by, orderId, text), 'E24');
  expect(r.status).toBe('DISPUTED');
  await awaitOrderStatus(request, p.owner, orderId, ['DISPUTED']);
  await awaitOrderStatus(request, p.sitter, orderId, ['DISPUTED']);
}

const refundOf = (pays: PaymentView[], id: string) => {
  const r = pays.find((x) => x.paymentId === id);
  expect(r, `payment ${id}`).toBeTruthy();
  return r as PaymentView;
};

const blockOf = (page: Page, paymentId: string) => page.getByTestId(`payment-block-${paymentId}`);

/** 容器可見後：提示恰 1 個、文字為 expected、容器內不含另一句 */
async function expectHint(block: Locator, expected: string) {
  await expect(block).toBeVisible();
  const hint = block.getByTestId('payment-refund-account-hint');
  await expect(hint).toHaveCount(1);
  await expect(hint).toHaveText(expected);
  await expect(block).not.toContainText(expected === HINT_SITTER ? HINT_OWNER : HINT_SITTER);
  return { hintCount: await hint.count(), hint: await hint.innerText() };
}

/** 容器可見後：提示數量 0、兩句皆不出現 */
async function expectNoHint(block: Locator) {
  await expect(block).toBeVisible();
  await expect(block.getByTestId('payment-refund-account-hint')).toHaveCount(0);
  await expect(block).not.toContainText(HINT_SITTER);
  await expect(block).not.toContainText(HINT_OWNER);
  return { hintCount: await block.getByTestId('payment-refund-account-hint').count() };
}

/** ADMIN 開 /admin/orders/{O}：等 admin-order-detail 可見 */
async function adminOpen(page: Page, orderId: string) {
  await page.goto(`/admin/orders/${orderId}`);
  await expect(page.getByTestId('admin-order-detail')).toBeVisible();
}

const adminDetail = async (request: APIRequestContext, admin: TestAccount, orderId: string) =>
  unwrap(await orderApi.getAdminOrder(request, admin, orderId), 'E27') as OrderDetail;

test.describe('TS-007 退款帳號提示（真實後端）', { tag: '@journey' }, () => {
  test.setTimeout(300_000);

  test('P-05、P-05a、P-05b（O_REFUND）+ P-05d、P-05c（O_DISP_RU，退款 UNPAID）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision sitter / owner / admin', () => setupParties(request));
    guardTaipeiMidnight(p.serverTime);
    const o = await apiStep(
      '前置：O_REFUND（O_CONF → owner E17 減少最後 2 個行程 → sitter E20 → owner E23）',
      () => mkRefund(request, p)
    );
    const sitterPage = await openBrowserAs(browser, p.sitter);
    const ownerPage = await openBrowserAs(browser, p.owner);
    const adminPage = await openBrowserAs(browser, p.admin);

    // ---- P-05 ----
    await step(
      'P-05 保母開訂單定位退款區塊：$ 1,200、提示「退款帳號請與飼主自行聯繫」、無快照與期限、尚未上傳憑證、免責與後五碼標籤、未勾免責送出停用',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${o.orderId}`);
        const b = blockOf(sitterPage, o.R);
        const hint = await expectHint(b, HINT_SITTER);
        await expect(b.getByTestId('payment-amount')).toHaveText(money(1200));
        await expect(b.getByTestId('payment-account-snapshot')).toHaveCount(0);
        await expect(b.getByTestId('payment-due-at')).toHaveCount(0);
        await expect(b.getByTestId('submission-history')).toContainText('尚未上傳憑證');
        await expect(b.getByTestId('proof-disclaimer-checkbox').locator('..')).toHaveText(
          '我瞭解平台不代管此筆線下款項，此筆交易風險由飼主與保母雙方自行承擔'
        );
        await expect(b.getByLabel('您匯出帳戶的後五碼')).toHaveAttribute(
          'data-testid',
          'proof-last5-input'
        );
        await expect(b.getByTestId('proof-submit-btn')).toBeDisabled();
        return hint;
      }
    );
    await apiStep(
      'P-05 sitter E2 role=SITTER；E10 退款 REFUND / MODIFICATION_REFUND / 1200 / UNPAID、無 accountSnapshot / dueAt、allowedActions=["UPLOAD"]',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, p.sitter, o.orderId), 'E2');
        expect(d.role).toBe('SITTER');
        const r = refundOf(
          unwrap(await orderApi.listPayments(request, p.sitter, o.orderId), 'E10'),
          o.R
        );
        expect(r).toMatchObject({
          direction: 'REFUND',
          purpose: 'MODIFICATION_REFUND',
          amount: 1200,
          status: 'UNPAID'
        });
        expect(r).not.toHaveProperty('accountSnapshot');
        expect(r).not.toHaveProperty('dueAt');
        expect(r.allowedActions).toEqual(['UPLOAD']);
        return { role: d.role, refund: r };
      }
    );

    // ---- P-05a ----
    await step(
      'P-05a 保母點開協商頁：payment-block 恰 1 個為退款、$ 1,200、提示保母句、尚未上傳憑證、未勾免責送出停用',
      sitterPage,
      async () => {
        await sitterPage.getByTestId('sitter-order-detail-btn-open-modification').click();
        await expect(sitterPage).toHaveURL(
          new RegExp(`/orders/${o.orderId}/modifications/${o.mod}$`)
        );
        const b = blockOf(sitterPage, o.R);
        const hint = await expectHint(b, HINT_SITTER);
        const blocks = sitterPage.locator('[data-testid^="payment-block-"]');
        await expect(blocks).toHaveCount(1);
        await expect(blocks.first()).toHaveAttribute('data-testid', `payment-block-${o.R}`);
        await expect(blockOf(sitterPage, o.initialId)).toHaveCount(0);
        await expect(b.getByTestId('payment-amount')).toHaveText(money(1200));
        await expect(b.getByTestId('submission-history')).toContainText('尚未上傳憑證');
        await expect(b.getByTestId('proof-submit-btn')).toBeVisible();
        await expect(b.getByTestId('proof-submit-btn')).toBeDisabled();
        return hint;
      }
    );
    await apiStep('P-05a sitter E19 status=AWAITING_REFUND、payment.paymentId = 退款', async () => {
      const m = unwrap(await orderApi.getModification(request, p.sitter, o.orderId, o.mod), 'E19');
      expect(m.status).toBe('AWAITING_REFUND');
      expect(m.payment?.paymentId).toBe(o.R);
      return { status: m.status, payment: m.payment };
    });

    // ---- P-05b ----
    const expectOwnerBlock = async () => {
      const b = blockOf(ownerPage, o.R);
      const hint = await expectHint(b, HINT_OWNER);
      await expect(
        b.getByTestId('payment-refund-account-hint').locator('a, button, input')
      ).toHaveCount(0);
      for (const id of [
        'payment-account-snapshot',
        'proof-disclaimer-checkbox',
        'proof-last5-input',
        'proof-file-input',
        'proof-submit-btn',
        'btn-verify-payment'
      ])
        await expect(b.getByTestId(id)).toHaveCount(0);
      return hint;
    };
    await step(
      'P-05b 飼主開訂單定位退款區塊：提示「請將退款帳號提供給保母」、無保母句、提示內無 a / button / input、無快照與上傳表單、無確認鈕',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o.orderId}`);
        return expectOwnerBlock();
      }
    );
    await step('P-05b 飼主點開協商頁：同一退款區塊斷言相同', ownerPage, async () => {
      await ownerPage.getByTestId('owner-order-detail-btn-open-modification').click();
      await expect(ownerPage).toHaveURL(new RegExp(`/orders/${o.orderId}/modifications/${o.mod}$`));
      return expectOwnerBlock();
    });
    await apiStep(
      'P-05b owner E2 role=OWNER；E10 退款 MODIFICATION_REFUND / UNPAID、無 accountSnapshot',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, o.orderId), 'E2');
        expect(d.role).toBe('OWNER');
        const r = refundOf(
          unwrap(await orderApi.listPayments(request, p.owner, o.orderId), 'E10'),
          o.R
        );
        expect(r).toMatchObject({ purpose: 'MODIFICATION_REFUND', status: 'UNPAID' });
        expect(r).not.toHaveProperty('accountSnapshot');
        return { role: d.role, refund: r };
      }
    );

    // ---- O_DISP_RU ----
    await apiStep('前置：O_DISP_RU（owner E24「保母遲未退款」→ DISPUTED、退款 UNPAID）', () =>
      dispute(request, p, p.owner, o.orderId, '保母遲未退款')
    );

    // ---- P-05d ----
    await step(
      'P-05d 保母開 DISPUTED 訂單：退款區塊提示 1 個「退款帳號請與飼主自行聯繫」',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${o.orderId}`);
        return expectHint(blockOf(sitterPage, o.R), HINT_SITTER);
      }
    );
    await step(
      'P-05d 飼主開 DISPUTED 訂單：退款區塊提示 1 個「請將退款帳號提供給保母」',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o.orderId}`);
        return expectHint(blockOf(ownerPage, o.R), HINT_OWNER);
      }
    );
    await apiStep('P-05d E2 status=DISPUTED；E10 退款 UNPAID（sitter / owner）', async () => {
      const out: Record<string, unknown> = {};
      for (const [label, a] of [
        ['sitter', p.sitter],
        ['owner', p.owner]
      ] as const) {
        const d = unwrap(await orderApi.getOrderDetail(request, a, o.orderId), 'E2');
        expect(d.status).toBe('DISPUTED');
        const r = refundOf(unwrap(await orderApi.listPayments(request, a, o.orderId), 'E10'), o.R);
        expect(r.status).toBe('UNPAID');
        out[label] = { status: d.status, refundStatus: r.status };
      }
      return out;
    });

    // ---- P-05c（UNPAID）----
    await step(
      'P-05c ADMIN 開 O_DISP_RU：admin-order-detail 與退款區塊可見、提示數量 0、兩句皆不出現',
      adminPage,
      async () => {
        await adminOpen(adminPage, o.orderId);
        return expectNoHint(blockOf(adminPage, o.R));
      }
    );
    await apiStep(
      'P-05c E27（O_DISP_RU）200、role=ADMIN、退款 MODIFICATION_REFUND / UNPAID',
      async () => {
        const d = await adminDetail(request, p.admin, o.orderId);
        expect(d.role).toBe('ADMIN');
        const r = refundOf(d.payments ?? [], o.R);
        expect(r).toMatchObject({ purpose: 'MODIFICATION_REFUND', status: 'UNPAID' });
        return { role: d.role, status: d.status, refund: r };
      }
    );

    for (const pg of [sitterPage, ownerPage, adminPage]) await pg.context().close();
  });

  test('P-05e（O_REFUND_SUB，退款 SUBMITTED）+ P-05f（飼主確認後 VERIFIED）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision sitter / owner / admin', () => setupParties(request));
    guardTaipeiMidnight(p.serverTime);
    const o = await apiStep('前置：O_REFUND', () => mkRefund(request, p));
    const sub = await apiStep('前置：O_REFUND_SUB（sitter E11 退款 54321）', () =>
      submitRefund(request, p, o)
    );
    const sitterPage = await openBrowserAs(browser, p.sitter);
    const ownerPage = await openBrowserAs(browser, p.owner);

    // ---- P-05e ----
    await step(
      'P-05e 保母開訂單：退款 SUBMITTED 仍提示保母句、憑證紀錄 1 筆 54321、無上傳表單',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${o.orderId}`);
        const b = blockOf(sitterPage, o.R);
        const hint = await expectHint(b, HINT_SITTER);
        const hist = b.getByTestId('submission-history');
        await expect(hist.locator('[data-testid^="submission-history-item-"]')).toHaveCount(1);
        await expect(hist.getByTestId(`submission-history-item-${sub}`)).toContainText('54321');
        await expect(hist).not.toContainText('尚未上傳憑證');
        await expect(b.getByTestId('proof-submit-btn')).toHaveCount(0);
        return hint;
      }
    );
    await step(
      'P-05e 飼主開訂單：退款 SUBMITTED 仍提示飼主句、憑證紀錄 1 筆 54321、可見確認收到退款',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o.orderId}`);
        const b = blockOf(ownerPage, o.R);
        const hint = await expectHint(b, HINT_OWNER);
        const hist = b.getByTestId('submission-history');
        await expect(hist.locator('[data-testid^="submission-history-item-"]')).toHaveCount(1);
        await expect(hist.getByTestId(`submission-history-item-${sub}`)).toContainText('54321');
        await expect(hist).not.toContainText('尚未上傳憑證');
        await expect(b.getByTestId('btn-verify-payment')).toBeVisible();
        return hint;
      }
    );
    await apiStep('P-05e E10 退款 SUBMITTED、currentSubmissionId = 該 submission', async () => {
      const r = refundOf(
        unwrap(await orderApi.listPayments(request, p.owner, o.orderId), 'E10'),
        o.R
      );
      expect(r.status).toBe('SUBMITTED');
      expect(r.currentSubmissionId).toBe(sub);
      return r;
    });

    // ---- P-05f ----
    await apiStep('P-05f 前置：owner E14 確認退款 → 200 paymentStatus=VERIFIED', async () => {
      const r = unwrap(
        await orderApi.verifyPayment(request, p.owner, o.orderId, o.R, sub),
        'E14 退款'
      );
      expect(r.paymentStatus).toBe('VERIFIED');
      await pollUntil(
        () => orderApi.listPayments(request, p.sitter, o.orderId),
        (x) => x.ok && x.body.some((y) => y.paymentId === o.R && y.status === 'VERIFIED')
      );
      return r;
    });
    await step(
      'P-05f 保母開訂單：退款 VERIFIED 容器可見、提示數量 0、無確認鈕與上傳鈕',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${o.orderId}`);
        const b = blockOf(sitterPage, o.R);
        const res = await expectNoHint(b);
        await expect(b.getByTestId('btn-verify-payment')).toHaveCount(0);
        await expect(b.getByTestId('proof-submit-btn')).toHaveCount(0);
        return res;
      }
    );
    await step(
      'P-05f 飼主開訂單：退款 VERIFIED 容器可見、提示數量 0、無確認鈕與上傳鈕',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o.orderId}`);
        const b = blockOf(ownerPage, o.R);
        const res = await expectNoHint(b);
        await expect(b.getByTestId('btn-verify-payment')).toHaveCount(0);
        await expect(b.getByTestId('proof-submit-btn')).toHaveCount(0);
        return res;
      }
    );
    await apiStep('P-05f E2 status=CONFIRMED；E10 退款 VERIFIED、有 verifiedAt', async () => {
      const d = await awaitOrderStatus(request, p.owner, o.orderId, ['CONFIRMED']);
      const r = refundOf(
        unwrap(await orderApi.listPayments(request, p.owner, o.orderId), 'E10'),
        o.R
      );
      expect(r.status).toBe('VERIFIED');
      expect(r.verifiedAt).toBeTruthy();
      return { status: d.status, refund: r };
    });

    for (const pg of [sitterPage, ownerPage]) await pg.context().close();
  });

  test('P-05c（O_DISP_RS，退款 SUBMITTED）+ P-07a（O_ADJ：調解作廢 VOID 與 ADMIN_ADJUSTMENT）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision sitter / owner / admin', () => setupParties(request));
    guardTaipeiMidnight(p.serverTime);
    const o = await apiStep('前置：O_REFUND', () => mkRefund(request, p));
    await apiStep('前置：O_REFUND_SUB（sitter E11 退款 54321）', () => submitRefund(request, p, o));
    await apiStep('前置：O_DISP_RS（sitter E24「飼主遲未確認」→ DISPUTED、退款 SUBMITTED）', () =>
      dispute(request, p, p.sitter, o.orderId, '飼主遲未確認')
    );
    const sitterPage = await openBrowserAs(browser, p.sitter);
    const ownerPage = await openBrowserAs(browser, p.owner);
    const adminPage = await openBrowserAs(browser, p.admin);

    // ---- P-05c（SUBMITTED）----
    await step(
      'P-05c ADMIN 開 O_DISP_RS：admin-order-detail 與退款區塊可見、提示數量 0、兩句皆不出現',
      adminPage,
      async () => {
        await adminOpen(adminPage, o.orderId);
        return expectNoHint(blockOf(adminPage, o.R));
      }
    );
    await apiStep(
      'P-05c E27（O_DISP_RS）200、role=ADMIN、退款 MODIFICATION_REFUND / SUBMITTED',
      async () => {
        const d = await adminDetail(request, p.admin, o.orderId);
        expect(d.role).toBe('ADMIN');
        const r = refundOf(d.payments ?? [], o.R);
        expect(r).toMatchObject({ purpose: 'MODIFICATION_REFUND', status: 'SUBMITTED' });
        return { role: d.role, status: d.status, refund: r };
      }
    );

    // ---- O_ADJ ----
    const adjId = await apiStep(
      '前置：O_ADJ（admin E29 basis=已匯出退款補登、退款 exported=true）→ CANCELLED、ADMIN_ADJUSTMENT 1 筆',
      async () => {
        const r = unwrap(
          await orderApi.adminMediate(request, p.admin, o.orderId, {
            basis: '已匯出退款補登',
            refundDecisions: [{ paymentId: o.R, exported: true }]
          }),
          'E29'
        );
        expect(r.adjustmentPaymentIds).toHaveLength(1);
        return r.adjustmentPaymentIds[0];
      }
    );

    // ---- P-07a ----
    await apiStep(
      'P-07a 前置：owner E2 status=CANCELLED（O17，行程皆未開始；COMPLETED 判失敗）',
      async () => {
        const d = await pollUntil(
          () => orderApi.getOrderDetail(request, p.owner, o.orderId),
          (r) => r.ok && r.body.status !== 'DISPUTED'
        );
        expect(d.body.status).toBe('CANCELLED');
        await awaitOrderStatus(request, p.sitter, o.orderId, ['CANCELLED']);
        return { status: d.body.status };
      }
    );
    const expectP07a = async (page: Page) => {
      const original = await expectNoHint(blockOf(page, o.R));
      const adj = blockOf(page, adjId);
      const adjHint = await expectNoHint(adj);
      await expect(adj.getByTestId('payment-status')).toHaveText('已確認');
      for (const id of ['proof-file-input', 'proof-submit-btn', 'btn-verify-payment'])
        await expect(adj.getByTestId(id)).toHaveCount(0);
      return { original, adjustment: adjHint };
    };
    await step(
      'P-07a 保母開訂單：原退款（VOID）與調解退款容器皆可見、提示數量 0；調解退款已確認、無上傳 / 確認元件',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${o.orderId}`);
        return expectP07a(sitterPage);
      }
    );
    await step(
      'P-07a 飼主開訂單：原退款（VOID）與調解退款容器皆可見、提示數量 0；調解退款已確認、無上傳 / 確認元件',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o.orderId}`);
        return expectP07a(ownerPage);
      }
    );
    await step(
      'P-07a ADMIN 開訂單：原退款（VOID）與調解退款容器皆可見、提示數量 0；調解退款已確認、無上傳 / 確認元件',
      adminPage,
      async () => {
        await adminOpen(adminPage, o.orderId);
        return expectP07a(adminPage);
      }
    );
    await apiStep(
      'P-07a owner / sitter E10 與 admin E27：原退款 MODIFICATION_REFUND VOID 有 voidedAt；調解退款 ADMIN_ADJUSTMENT / ADMIN_ADJUSTMENT / VERIFIED / 1200',
      async () => {
        const out: Record<string, unknown> = {};
        const sources: [string, () => Promise<PaymentView[]>][] = [
          [
            'owner E10',
            async () => unwrap(await orderApi.listPayments(request, p.owner, o.orderId), 'E10')
          ],
          [
            'sitter E10',
            async () => unwrap(await orderApi.listPayments(request, p.sitter, o.orderId), 'E10')
          ],
          ['admin E27', async () => (await adminDetail(request, p.admin, o.orderId)).payments ?? []]
        ];
        for (const [label, read] of sources) {
          const pays = await read();
          const orig = refundOf(pays, o.R);
          expect(orig).toMatchObject({ purpose: 'MODIFICATION_REFUND', status: 'VOID' });
          expect(orig.voidedAt).toBeTruthy();
          const adj = refundOf(pays, adjId);
          expect(adj).toMatchObject({
            purpose: 'ADMIN_ADJUSTMENT',
            method: 'ADMIN_ADJUSTMENT',
            status: 'VERIFIED',
            amount: 1200
          });
          out[label] = { original: orig, adjustment: adj };
        }
        return out;
      }
    );

    for (const pg of [sitterPage, ownerPage, adminPage]) await pg.context().close();
  });
});
