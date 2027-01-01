import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import type { OrderDetail, PaymentView } from '../../src/api/orderApi';
import { step, apiStep } from '../support/evidence';
import { addDaysYmd } from '../support/orderFixtures';
import {
  expectApiNoSnapshot,
  expectApiSnapshot,
  expectServicePeriod,
  expectSnapshotFour,
  expectSnapshotZero,
  paymentOf
} from '../support/paymentAssertions';
import {
  type JourneyParties,
  type TestAccount,
  awaitInspect,
  awaitOrderStatus,
  bootstrapOrder,
  bootstrapParties,
  forceVisitStatus,
  fulfillApi,
  guardTaipeiMidnight,
  inspectOrder,
  money,
  newRunId,
  openBrowserAs,
  orderApi,
  pngUpload,
  pollUntil,
  provisionAndLogin,
  runCron,
  serverDate,
  shiftOrderTime,
  unwrap
} from './helpers';

/**
 * TS-007 線下付款憑證上傳與核對 —— 真實後端步驟。打真後端（CI = 正式站）。
 * - 退款帳號提示（PRD-007 AC-1.2、SD-ORDER §9.2 / M40）：P-05、P-05a ~ P-05f、P-07a。
 * - 收款帳號快照可見規則（PRD-007 BR-2、SD-ORDER §6.3 E10 / M41）：P-03a ~ P-03e、P-07a（INITIAL）、PV-07a、PV-29a、
 *   PV-35、PV-35a；服務期間（PRD-009 BR-27）：P-07b。M41 部署到正式站後才可對正式站跑。
 * P-05g（VERIFIED / VOID 三方 mock）與其餘畫面步驟在 e2e/offline-payment.spec.ts（mock）。
 *
 * - 每個 test 自己 provision 帳號與訂單（TS §1.1 / §1.2 builder），可獨立重跑；清除由 cleanup-e2e-journeys 負責。
 * - 退款提示與快照一律限定在 `payment-block-{paymentId}` 內，計數前先斷言該容器可見（SD-ORDER §9.2、TS §5 第 6、7 點）。
 * - API「無快照」以 `not.toHaveProperty('accountSnapshot')` 斷言，不用 toBeNull（SD-ORDER E10，R8-3）。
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
  /** O_PENDING 送單時的原預約首末日（F、F+4） */
  booked: { first: string; last: string };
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
  return {
    orderId: o.orderId,
    initialId: o.paymentId ?? '',
    mod: m.modificationId,
    R,
    booked: o.booked
  };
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

const refundOf = paymentOf;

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

/** ADMIN 唯讀：付款區塊內無可編輯輸入框、快照內無按鈕、無「編輯」按鈕（PRD-007 AC-2.7） */
async function expectAdminReadOnlyBlock(block: Locator) {
  await expect(block.locator('input, textarea, select')).toHaveCount(0);
  await expect(
    block.getByTestId('payment-account-snapshot').locator('input, textarea, select, button')
  ).toHaveCount(0);
  await expect(block.getByRole('button', { name: /編輯/ })).toHaveCount(0);
}

// ---------------- TS §1.2 CHARGE builder（M41 快照可見規則用） ----------------

interface ChargeOrder {
  orderId: string;
  /** INITIAL paymentId */
  P: string;
  /** INITIAL submission X（O_SUB 起；O_PP / O_EXP 為空字串） */
  X: string;
  booked: { first: string; last: string };
}

interface SuppOrder extends ChargeOrder {
  mod: string;
  /** SUPPLEMENT paymentId */
  S: string;
}

const paymentIs = (pays: PaymentView[], id: string, status: string) =>
  pays.some((x) => x.paymentId === id && x.status === status);

/** 「把期限移到 serverTime − 1 分」所需的 shift-time minutes（TS §1.2） */
const minutesToPast = (deadlineIso: string, serverTimeIso: string) =>
  -(Math.max(0, Math.ceil((Date.parse(deadlineIso) - Date.parse(serverTimeIso)) / 60_000)) + 1);

const serverNow = async (request: APIRequestContext, p: Parties, orderId: string) =>
  unwrap(await orderApi.getOrderDetail(request, p.owner, orderId), 'E2').serverTime;

/** O_PENDING → O_PP：owner E1（F ~ F+4、3000）→ sitter E6 原價 */
async function mkPP(request: APIRequestContext, p: Parties): Promise<ChargeOrder> {
  const F = serverDate(p, 7);
  const o = await bootstrapOrder(request, p, {
    until: 'PENDING_PAYMENT',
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
  expect(o.booked).toEqual({ first: F, last: addDaysYmd(F, 4) });
  return { orderId: o.orderId, P: o.paymentId ?? '', X: '', booked: o.booked };
}

/** O_SUB：O_PP → owner E11（12345、約 200 KB PNG） */
async function mkSub(request: APIRequestContext, p: Parties): Promise<ChargeOrder> {
  const o = await mkPP(request, p);
  const sub = unwrap(
    await orderApi.submitPaymentProof(request, p.owner, o.orderId, o.P, {
      lastFive: '12345',
      file: pngUpload()
    }),
    'E11 INITIAL'
  );
  expect(sub.paymentStatus).toBe('SUBMITTED');
  await pollUntil(
    () => orderApi.listPayments(request, p.sitter, o.orderId),
    (r) => r.ok && paymentIs(r.body, o.P, 'SUBMITTED')
  );
  return { ...o, X: sub.submissionId };
}

/** O_CONF：O_SUB → sitter E14 */
async function mkConf(request: APIRequestContext, p: Parties): Promise<ChargeOrder> {
  const o = await mkSub(request, p);
  const r = unwrap(await orderApi.verifyPayment(request, p.sitter, o.orderId, o.P, o.X), 'E14');
  expect(r.paymentStatus).toBe('VERIFIED');
  await awaitOrderStatus(request, p.owner, o.orderId, ['CONFIRMED']);
  await awaitOrderStatus(request, p.sitter, o.orderId, ['CONFIRMED']);
  return o;
}

/** O_ESC：O_SUB → shift-time ESCALATE_AT 至 serverTime − 1 分 → C4（processed=1）→ OPEN INITIAL_PAYMENT_UNVERIFIED */
async function mkEsc(request: APIRequestContext, p: Parties): Promise<ChargeOrder> {
  const o = await mkSub(request, p);
  const esc = (await inspectOrder(request, o.orderId)).payments.find(
    (x) => x.paymentId === o.P
  )?.escalateAt;
  expect(esc, 'INITIAL escalateAt').toBeTruthy();
  unwrap(
    await shiftOrderTime(request, o.orderId, {
      target: 'ESCALATE_AT',
      paymentId: o.P,
      minutes: minutesToPast(esc ?? '', await serverNow(request, p, o.orderId))
    }),
    'shift-time ESCALATE_AT'
  );
  expect(unwrap(await runCron(request, 'C4', o.orderId), 'C4').processed).toBe(1);
  await awaitInspect(request, o.orderId, (i) =>
    i.adminTasks.some((t) => t.type === 'INITIAL_PAYMENT_UNVERIFIED' && t.status === 'OPEN')
  );
  return o;
}

/** O_V16：O_ESC → admin E16（測試作廢）→ CANCELLED（ADMIN）、INITIAL VOID */
async function mkV16(request: APIRequestContext, p: Parties): Promise<ChargeOrder> {
  const o = await mkEsc(request, p);
  const r = unwrap(
    await orderApi.adminVoidPayment(request, p.admin, o.orderId, o.P, '測試作廢'),
    'E16'
  );
  expect(r).toMatchObject({ status: 'CANCELLED', cancelledBy: 'ADMIN', paymentStatus: 'VOID' });
  await awaitOrderStatus(request, p.owner, o.orderId, ['CANCELLED']);
  await awaitOrderStatus(request, p.sitter, o.orderId, ['CANCELLED']);
  return o;
}

/** O_EXP：O_PP → shift-time PAYMENT_DUE_AT 至 serverTime − 1 分 → C3（processed=1）→ CANCELLED（SYSTEM） */
async function mkExp(request: APIRequestContext, p: Parties): Promise<ChargeOrder> {
  const o = await mkPP(request, p);
  const dueAt = paymentOf(
    unwrap(await orderApi.listPayments(request, p.owner, o.orderId), 'E10'),
    o.P
  ).dueAt;
  expect(dueAt, 'INITIAL dueAt').toBeTruthy();
  unwrap(
    await shiftOrderTime(request, o.orderId, {
      target: 'PAYMENT_DUE_AT',
      paymentId: o.P,
      minutes: minutesToPast(dueAt ?? '', await serverNow(request, p, o.orderId))
    }),
    'shift-time PAYMENT_DUE_AT'
  );
  expect(unwrap(await runCron(request, 'C3', o.orderId), 'C3').processed).toBe(1);
  await awaitOrderStatus(request, p.owner, o.orderId, ['CANCELLED']);
  await awaitOrderStatus(request, p.sitter, o.orderId, ['CANCELLED']);
  return o;
}

/**
 * O_SUPP：O_CONF → FT1 首個行程 IN_PROGRESS（O9）→ owner E17 新增 F+5「多加一天」→ sitter E20 同內容 → owner E23
 * → AWAITING_SUPPLEMENT、SUPPLEMENT 600 UNPAID
 */
async function mkSupp(request: APIRequestContext, p: Parties): Promise<SuppOrder> {
  const o = await mkConf(request, p);
  const visits = [...unwrap(await fulfillApi.listVisits(request, p.owner, o.orderId), 'F1').visits]
    .sort((a, b) => a.serviceDate.localeCompare(b.serviceDate))
    .map((v) => v.visitId);
  unwrap(await forceVisitStatus(request, visits[0], { status: 'IN_PROGRESS' }), 'FT1 IN_PROGRESS');
  await awaitOrderStatus(request, p.owner, o.orderId, ['IN_PROGRESS']);
  await awaitOrderStatus(request, p.sitter, o.orderId, ['IN_PROGRESS']);
  const addItems = [
    {
      date: addDaysYmd(o.booked.first, 5),
      planId: p.plans.p1,
      dailyCount: 1,
      petIds: [p.pets.cat1]
    }
  ];
  const m = unwrap(
    await orderApi.initiateModification(request, p.owner, o.orderId, {
      type: 'CHANGE',
      addItems,
      reason: '多加一天'
    }),
    'E17'
  );
  await pollUntil(
    () => orderApi.getModification(request, p.sitter, o.orderId, m.modificationId),
    (r) => r.ok
  );
  unwrap(
    await orderApi.quoteModification(request, p.sitter, o.orderId, m.modificationId, {
      removeVisitIds: [],
      addItems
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
  expect(a.status).toBe('AWAITING_SUPPLEMENT');
  expect(a.payment).toMatchObject({ direction: 'CHARGE', purpose: 'SUPPLEMENT', amount: 600 });
  const S = a.payment?.paymentId ?? '';
  await pollUntil(
    () => orderApi.listPayments(request, p.sitter, o.orderId),
    (r) => r.ok && paymentIs(r.body, S, 'UNPAID')
  );
  return { ...o, mod: m.modificationId, S };
}

/** O_SUPP_EXP：O_SUPP → shift-time PAYMENT_DUE_AT（補款）至 serverTime − 1 分 → C6（processed=1）→ 補款 VOID、變更 EXPIRED */
async function mkSuppExp(request: APIRequestContext, p: Parties): Promise<SuppOrder> {
  const o = await mkSupp(request, p);
  const dueAt = paymentOf(
    unwrap(await orderApi.listPayments(request, p.owner, o.orderId), 'E10'),
    o.S
  ).dueAt;
  expect(dueAt, 'SUPPLEMENT dueAt').toBeTruthy();
  unwrap(
    await shiftOrderTime(request, o.orderId, {
      target: 'PAYMENT_DUE_AT',
      paymentId: o.S,
      minutes: minutesToPast(dueAt ?? '', await serverNow(request, p, o.orderId))
    }),
    'shift-time PAYMENT_DUE_AT 補款'
  );
  expect(unwrap(await runCron(request, 'C6', o.orderId), 'C6').processed).toBe(1);
  for (const a of [p.owner, p.sitter])
    await pollUntil(
      () => orderApi.getModification(request, a, o.orderId, o.mod),
      (r) => r.ok && r.body.status === 'EXPIRED'
    );
  return o;
}

/** O_DISP_SS：O_SUPP → owner E11 補款（24680）→ shift-time SUBMISSION_AT −4321 分 → owner E24「保母遲未核對補款」 */
async function mkDispSS(request: APIRequestContext, p: Parties): Promise<SuppOrder> {
  const o = await mkSupp(request, p);
  const sub = unwrap(
    await orderApi.submitPaymentProof(request, p.owner, o.orderId, o.S, {
      lastFive: '24680',
      file: pngUpload()
    }),
    'E11 補款'
  );
  expect(sub.paymentStatus).toBe('SUBMITTED');
  await pollUntil(
    () => orderApi.listPayments(request, p.sitter, o.orderId),
    (r) => r.ok && paymentIs(r.body, o.S, 'SUBMITTED')
  );
  unwrap(
    await shiftOrderTime(request, o.orderId, {
      target: 'SUBMISSION_AT',
      submissionId: sub.submissionId,
      minutes: -4321
    }),
    'shift-time SUBMISSION_AT'
  );
  await dispute(request, p, p.owner, o.orderId, '保母遲未核對補款');
  return o;
}

/** owner / sitter 各讀 E10（回傳 [label, payments]） */
async function partyPayments(request: APIRequestContext, p: Parties, orderId: string) {
  return [
    ['owner', unwrap(await orderApi.listPayments(request, p.owner, orderId), 'owner E10')],
    ['sitter', unwrap(await orderApi.listPayments(request, p.sitter, orderId), 'sitter E10')]
  ] as const;
}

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
    const expectP07a = async (page: Page, admin: boolean) => {
      const originalBlock = blockOf(page, o.R);
      const original = await expectNoHint(originalBlock);
      await expect(originalBlock.getByTestId('payment-account-snapshot')).toHaveCount(0);
      const adj = blockOf(page, adjId);
      const adjHint = await expectNoHint(adj);
      await expect(adj.getByTestId('payment-account-snapshot')).toHaveCount(0);
      await expect(adj.getByTestId('payment-status')).toHaveText('已確認');
      for (const id of ['proof-file-input', 'proof-submit-btn', 'btn-verify-payment'])
        await expect(adj.getByTestId(id)).toHaveCount(0);
      const init = blockOf(page, o.initialId);
      const initial = admin ? await expectSnapshotFour(init) : await expectSnapshotZero(init);
      if (admin) await expectAdminReadOnlyBlock(init);
      return { original, adjustment: adjHint, initial };
    };
    await step(
      'P-07a 保母開訂單：原退款（VOID）與調解退款可見、提示與快照 0；調解退款已確認、無上傳 / 確認元件；INITIAL（VERIFIED）快照為 0',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${o.orderId}`);
        return expectP07a(sitterPage, false);
      }
    );
    await step(
      'P-07a 飼主開訂單：原退款（VOID）與調解退款可見、提示與快照 0；調解退款已確認、無上傳 / 確認元件；INITIAL（VERIFIED）快照為 0',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o.orderId}`);
        return expectP07a(ownerPage, false);
      }
    );
    await step(
      'P-07a ADMIN 開訂單：原退款（VOID）與調解退款可見、提示與快照 0；調解退款已確認、無上傳 / 確認元件；INITIAL 快照四欄、無可編輯元件',
      adminPage,
      async () => {
        await adminOpen(adminPage, o.orderId);
        return expectP07a(adminPage, true);
      }
    );
    await apiStep(
      'P-07a owner / sitter E10、admin E27 / E10：原退款 VOID 有 voidedAt、調解退款 ADMIN_ADJUSTMENT VERIFIED 1200，兩筆皆無 accountSnapshot；INITIAL VERIFIED 當事人無快照、ADMIN = X',
      async () => {
        const out: Record<string, unknown> = {};
        const sources: [string, boolean, () => Promise<PaymentView[]>][] = [
          [
            'owner E10',
            false,
            async () => unwrap(await orderApi.listPayments(request, p.owner, o.orderId), 'E10')
          ],
          [
            'sitter E10',
            false,
            async () => unwrap(await orderApi.listPayments(request, p.sitter, o.orderId), 'E10')
          ],
          [
            'admin E27',
            true,
            async () => (await adminDetail(request, p.admin, o.orderId)).payments ?? []
          ],
          [
            'admin E10',
            true,
            async () => unwrap(await orderApi.listPayments(request, p.admin, o.orderId), 'E10')
          ]
        ];
        for (const [label, admin, read] of sources) {
          const pays = await read();
          const orig = expectApiNoSnapshot(refundOf(pays, o.R));
          expect(orig).toMatchObject({ purpose: 'MODIFICATION_REFUND', status: 'VOID' });
          expect(orig.voidedAt).toBeTruthy();
          const adj = expectApiNoSnapshot(refundOf(pays, adjId));
          expect(adj).toMatchObject({
            purpose: 'ADMIN_ADJUSTMENT',
            method: 'ADMIN_ADJUSTMENT',
            status: 'VERIFIED',
            amount: 1200
          });
          const init = paymentOf(pays, o.initialId);
          expect(init).toMatchObject({ purpose: 'INITIAL', status: 'VERIFIED' });
          if (admin) expectApiSnapshot(init);
          else expectApiNoSnapshot(init);
          out[label] = { original: orig, adjustment: adj, initial: init };
        }
        return out;
      }
    );

    // ---- P-07b ----
    const { first: F, last: F4 } = o.booked;
    expect(F4).toBe(addDaysYmd(F, 4));
    await step(
      `P-07b 保母頁服務期間 = 原預約首末日「${F} ~ ${F4}」（無有效行程）`,
      sitterPage,
      () => expectServicePeriod(sitterPage, 'SITTER', F, F4)
    );
    await step(`P-07b 飼主頁服務期間 = 原預約首末日「${F} ~ ${F4}」（無有效行程）`, ownerPage, () =>
      expectServicePeriod(ownerPage, 'OWNER', F, F4)
    );
    await step(
      `P-07b ADMIN 頁服務期間 = 原預約首末日「${F} ~ ${F4}」（無有效行程）`,
      adminPage,
      () => expectServicePeriod(adminPage, 'ADMIN', F, F4)
    );
    await apiStep(
      'P-07b owner / sitter E2、admin E27 firstServiceDate = F、lastServiceDate = F+4；E2 visits 為空；inspect fulfill.visits 5 筆皆 CANCELLED',
      async () => {
        const out: Record<string, unknown> = {};
        for (const [label, d] of [
          ['owner E2', unwrap(await orderApi.getOrderDetail(request, p.owner, o.orderId), 'E2')],
          ['sitter E2', unwrap(await orderApi.getOrderDetail(request, p.sitter, o.orderId), 'E2')],
          ['admin E27', await adminDetail(request, p.admin, o.orderId)]
        ] as const) {
          expect(d.firstServiceDate, label).toBe(F);
          expect(d.lastServiceDate, label).toBe(F4);
          if (label !== 'admin E27') expect(d.visits ?? [], label).toHaveLength(0);
          out[label] = {
            firstServiceDate: d.firstServiceDate,
            lastServiceDate: d.lastServiceDate,
            visits: d.visits ?? []
          };
        }
        const ins = await inspectOrder(request, o.orderId);
        const visits = [...ins.fulfill.visits].sort((a, b) =>
          a.serviceDate.localeCompare(b.serviceDate)
        );
        expect(visits.map((v) => v.serviceDate)).toEqual(
          [0, 1, 2, 3, 4].map((i) => addDaysYmd(F, i))
        );
        expect(visits.every((v) => v.status === 'CANCELLED')).toBe(true);
        out.inspectVisits = visits.map((v) => ({ serviceDate: v.serviceDate, status: v.status }));
        return out;
      }
    );

    // ---- PV-35（O_ADJ 部分）----
    await apiStep(
      'PV-35 O_ADJ（調解後終態、曾有 MODIFICATION_PAYMENT_DISPUTE 待辦）admin E27 200',
      async () => {
        const r = await orderApi.getAdminOrder(request, p.admin, o.orderId);
        expect(r.status).toBe(200);
        const d = r.body as OrderDetail;
        expect(d.status).toBe('CANCELLED');
        expect((d.adminTasks ?? []).some((t) => t.type === 'MODIFICATION_PAYMENT_DISPUTE')).toBe(
          true
        );
        return { httpStatus: r.status, status: d.status, adminTasks: d.adminTasks };
      }
    );

    for (const pg of [sitterPage, ownerPage, adminPage]) await pg.context().close();
  });
});

test.describe('TS-007 收款帳號快照可見規則（真實後端，M41）', { tag: '@journey' }, () => {
  test.setTimeout(300_000);

  test('P-03a（O_SUB，SUBMITTED 雙方四欄）+ PV-07a（駁回回 UNPAID 後快照恢復）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision sitter / owner / admin', () => setupParties(request));
    guardTaipeiMidnight(p.serverTime);
    const o = await apiStep('前置：O_SUB（O_PP → owner E11 12345、約 200 KB PNG）', () =>
      mkSub(request, p)
    );
    const sitterPage = await openBrowserAs(browser, p.sitter);
    const ownerPage = await openBrowserAs(browser, p.owner);

    // ---- P-03a ----
    const expectP03a = async (page: Page) => {
      const b = blockOf(page, o.P);
      const snap = await expectSnapshotFour(b);
      await expect(b.getByTestId('payment-status')).toHaveText('待核對');
      return snap;
    };
    await step(
      'P-03a 飼主開訂單：INITIAL 區塊快照四欄、付款狀態「待核對」',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o.orderId}`);
        return expectP03a(ownerPage);
      }
    );
    await step(
      'P-03a 保母開訂單：INITIAL 區塊快照四欄、付款狀態「待核對」',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${o.orderId}`);
        return expectP03a(sitterPage);
      }
    );
    await apiStep(
      'P-03a owner / sitter E10 INITIAL SUBMITTED、accountSnapshot = X；E2 PENDING_PAYMENT',
      async () => {
        const out: Record<string, unknown> = {};
        for (const [label, pays] of await partyPayments(request, p, o.orderId)) {
          const init = expectApiSnapshot(paymentOf(pays, o.P));
          expect(init).toMatchObject({ purpose: 'INITIAL', status: 'SUBMITTED' });
          out[label] = init;
        }
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, o.orderId), 'E2');
        expect(d.status).toBe('PENDING_PAYMENT');
        return { ...out, orderStatus: d.status };
      }
    );

    // ---- PV-07（前置）→ PV-07a ----
    await apiStep(
      '前置：PV-07 sitter E15 駁回 X（金額不符）→ payment UNPAID、X REJECTED',
      async () => {
        const r = unwrap(
          await orderApi.rejectPayment(request, p.sitter, o.orderId, o.P, {
            submissionId: o.X,
            reason: '金額不符'
          }),
          'E15'
        );
        expect(r).toMatchObject({ paymentStatus: 'UNPAID', submissionStatus: 'REJECTED' });
        await pollUntil(
          () => orderApi.listPayments(request, p.owner, o.orderId),
          (x) => x.ok && paymentIs(x.body, o.P, 'UNPAID')
        );
        return r;
      }
    );
    await step(
      'PV-07a 飼主重新開啟訂單：INITIAL 快照四欄、上傳表單可見、未勾免責送出停用',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o.orderId}`);
        const b = blockOf(ownerPage, o.P);
        const snap = await expectSnapshotFour(b);
        await expect(b.getByTestId(`submission-history-item-${o.X}`)).toContainText(
          '已駁回：金額不符'
        );
        await expect(b.getByTestId('proof-submit-btn')).toBeVisible();
        await expect(b.getByTestId('proof-disclaimer-checkbox')).not.toBeChecked();
        await expect(b.getByTestId('proof-submit-btn')).toBeDisabled();
        return snap;
      }
    );
    await apiStep(
      'PV-07a owner E10 INITIAL UNPAID、accountSnapshot = X、allowedActions=["UPLOAD"]；sitter E10 同筆 accountSnapshot = X',
      async () => {
        const owner = expectApiSnapshot(
          paymentOf(unwrap(await orderApi.listPayments(request, p.owner, o.orderId), 'E10'), o.P)
        );
        expect(owner.status).toBe('UNPAID');
        expect(owner.allowedActions).toEqual(['UPLOAD']);
        const sitter = expectApiSnapshot(
          paymentOf(unwrap(await orderApi.listPayments(request, p.sitter, o.orderId), 'E10'), o.P)
        );
        return { owner, sitter };
      }
    );

    for (const pg of [sitterPage, ownerPage]) await pg.context().close();
  });

  test('P-03b（O_CONF，VERIFIED 雙方快照 0）', async ({ request, browser }) => {
    const p = await apiStep('前置：provision sitter / owner / admin', () => setupParties(request));
    guardTaipeiMidnight(p.serverTime);
    const o = await apiStep('前置：O_CONF（O_SUB → sitter E14）', () => mkConf(request, p));
    await apiStep(
      'P-03b 前置：owner E2 status=CONFIRMED（非 COMPLETED，飼主頁渲染付款區塊）',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, o.orderId), 'E2');
        expect(d.status).toBe('CONFIRMED');
        return { status: d.status };
      }
    );
    const sitterPage = await openBrowserAs(browser, p.sitter);
    const ownerPage = await openBrowserAs(browser, p.owner);

    const expectP03b = async (page: Page) => {
      const b = blockOf(page, o.P);
      const snap = await expectSnapshotZero(b);
      await expect(b.getByTestId('payment-amount')).toHaveText(money(3000));
      await expect(b.getByTestId('payment-status')).toHaveText('已確認');
      await expect(b.getByTestId(`submission-history-item-${o.X}`)).toBeVisible();
      return snap;
    };
    await step(
      'P-03b 飼主開訂單：INITIAL 快照為 0、$ 3,000、已確認、憑證紀錄 X 仍可見',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o.orderId}`);
        return expectP03b(ownerPage);
      }
    );
    await step(
      'P-03b 保母開訂單：INITIAL 快照為 0、$ 3,000、已確認、憑證紀錄 X 仍可見',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${o.orderId}`);
        return expectP03b(sitterPage);
      }
    );
    await apiStep(
      'P-03b owner / sitter E10 INITIAL VERIFIED、3000、有 verifiedAt、不含 accountSnapshot；E12 200 1 筆 ACCEPTED',
      async () => {
        const out: Record<string, unknown> = {};
        for (const [label, pays] of await partyPayments(request, p, o.orderId)) {
          const init = expectApiNoSnapshot(paymentOf(pays, o.P));
          expect(init).toMatchObject({ status: 'VERIFIED', amount: 3000 });
          expect(init.verifiedAt).toBeTruthy();
          const subs = unwrap(
            await orderApi.listSubmissions(
              request,
              label === 'owner' ? p.owner : p.sitter,
              o.orderId,
              o.P
            ),
            'E12'
          );
          expect(subs).toHaveLength(1);
          expect(subs[0]).toMatchObject({ submissionId: o.X, status: 'ACCEPTED' });
          out[label] = { payment: init, submissions: subs };
        }
        return out;
      }
    );

    for (const pg of [sitterPage, ownerPage]) await pg.context().close();
  });

  test('P-03c（O_V16，當事人 VOID 快照 0）+ PV-35a（ADMIN 看同筆 VOID 仍四欄）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision sitter / owner / admin', () => setupParties(request));
    guardTaipeiMidnight(p.serverTime);
    const o = await apiStep(
      '前置：O_V16（O_ESC：O_SUB → shift ESCALATE_AT → C4 → admin E16 測試作廢）',
      () => mkV16(request, p)
    );
    const sitterPage = await openBrowserAs(browser, p.sitter);
    const ownerPage = await openBrowserAs(browser, p.owner);
    const adminPage = await openBrowserAs(browser, p.admin);

    // ---- P-03c ----
    const expectP03c = async (page: Page) => {
      const b = blockOf(page, o.P);
      const snap = await expectSnapshotZero(b);
      await expect(b.getByTestId('payment-status')).toHaveText('已作廢');
      await expect(b.getByTestId(`submission-history-item-${o.X}`)).toContainText('已作廢');
      return snap;
    };
    await step(
      'P-03c 飼主開訂單：INITIAL 快照為 0、已作廢、憑證 X 標示已作廢',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o.orderId}`);
        return expectP03c(ownerPage);
      }
    );
    await step(
      'P-03c 保母開訂單：INITIAL 快照為 0、已作廢、憑證 X 標示已作廢',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${o.orderId}`);
        return expectP03c(sitterPage);
      }
    );
    await apiStep(
      'P-03c E2 CANCELLED（cancelledBy=ADMIN）；owner / sitter E10 INITIAL VOID、有 voidedAt、不含 accountSnapshot；E12 200、X voided=true',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, o.orderId), 'E2');
        expect(d.status).toBe('CANCELLED');
        expect(d.cancellation?.cancelledBy).toBe('ADMIN');
        const out: Record<string, unknown> = { status: d.status, cancellation: d.cancellation };
        for (const [label, pays] of await partyPayments(request, p, o.orderId)) {
          const init = expectApiNoSnapshot(paymentOf(pays, o.P));
          expect(init.status).toBe('VOID');
          expect(init.voidedAt).toBeTruthy();
          const subs = unwrap(
            await orderApi.listSubmissions(
              request,
              label === 'owner' ? p.owner : p.sitter,
              o.orderId,
              o.P
            ),
            'E12'
          );
          expect(subs.find((x) => x.submissionId === o.X)?.voided).toBe(true);
          out[label] = { payment: init, submissions: subs };
        }
        return out;
      }
    );

    // ---- PV-35a ----
    await step(
      'PV-35a ADMIN 開 O_V16：INITIAL 快照四欄、已作廢、憑證 X 標示已作廢、btn-admin-void 數量 0',
      adminPage,
      async () => {
        await adminOpen(adminPage, o.orderId);
        const b = blockOf(adminPage, o.P);
        const snap = await expectSnapshotFour(b);
        await expectAdminReadOnlyBlock(b);
        await expect(b.getByTestId('payment-status')).toHaveText('已作廢');
        await expect(b.getByTestId(`submission-history-item-${o.X}`)).toContainText('已作廢');
        await expect(adminPage.getByTestId('btn-admin-void')).toHaveCount(0);
        return snap;
      }
    );
    await apiStep(
      'PV-35a admin E10 INITIAL VOID、有 voidedAt、accountSnapshot = X；E12 200；E27 CANCELLED、payments[0] 快照 X、待辦 RESOLVED / ADMIN_VOIDED、allowedActions=[]',
      async () => {
        const e10 = expectApiSnapshot(
          paymentOf(unwrap(await orderApi.listPayments(request, p.admin, o.orderId), 'E10'), o.P)
        );
        expect(e10.status).toBe('VOID');
        expect(e10.voidedAt).toBeTruthy();
        const e12 = unwrap(
          await orderApi.listSubmissions(request, p.admin, o.orderId, o.P),
          'admin E12'
        );
        const d = await adminDetail(request, p.admin, o.orderId);
        expect(d.status).toBe('CANCELLED');
        expect(d.payments?.[0]?.paymentId).toBe(o.P);
        expectApiSnapshot(d.payments?.[0]);
        expect(d.adminTasks?.[0]).toMatchObject({ status: 'RESOLVED', resolution: 'ADMIN_VOIDED' });
        expect(d.allowedActions ?? []).toEqual([]);
        return {
          e10,
          e12,
          e27: { status: d.status, payments: d.payments, adminTasks: d.adminTasks }
        };
      }
    );

    for (const pg of [sitterPage, ownerPage, adminPage]) await pg.context().close();
  });

  test('PV-35（O_ESC → 保母確認：ADMIN 唯讀四欄、無作廢入口；當事人同筆快照 0）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision sitter / owner / admin', () => setupParties(request));
    guardTaipeiMidnight(p.serverTime);
    const o = await apiStep('前置：O_ESC（O_SUB → shift ESCALATE_AT → C4 → OPEN 待辦）', () =>
      mkEsc(request, p)
    );
    await apiStep(
      '前置：sitter E14 確認 X → 待辦 RESOLVED、訂單 CONFIRMED、INITIAL VERIFIED',
      async () => {
        const r = unwrap(
          await orderApi.verifyPayment(request, p.sitter, o.orderId, o.P, o.X),
          'E14'
        );
        expect(r.paymentStatus).toBe('VERIFIED');
        await awaitOrderStatus(request, p.owner, o.orderId, ['CONFIRMED']);
        await pollUntil(
          () => orderApi.getAdminOrder(request, p.admin, o.orderId),
          (x) => x.ok && x.body.adminTasks?.[0]?.status === 'RESOLVED'
        );
        return r;
      }
    );
    const sitterPage = await openBrowserAs(browser, p.sitter);
    const ownerPage = await openBrowserAs(browser, p.owner);
    const adminPage = await openBrowserAs(browser, p.admin);

    await step(
      'PV-35 ADMIN 開訂單：INITIAL 快照四欄、無可編輯元件、submission-history 可見、btn-admin-void 數量 0',
      adminPage,
      async () => {
        await adminOpen(adminPage, o.orderId);
        const b = blockOf(adminPage, o.P);
        const snap = await expectSnapshotFour(b);
        await expectAdminReadOnlyBlock(b);
        await expect(b.getByTestId('submission-history')).toBeVisible();
        await expect(adminPage.getByTestId('btn-admin-void')).toHaveCount(0);
        return snap;
      }
    );
    await step('PV-35 對照：飼主開訂單，同一 INITIAL 區塊快照為 0', ownerPage, async () => {
      await ownerPage.goto(`/owner/orders/${o.orderId}`);
      return expectSnapshotZero(blockOf(ownerPage, o.P));
    });
    await step('PV-35 對照：保母開訂單，同一 INITIAL 區塊快照為 0', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${o.orderId}`);
      return expectSnapshotZero(blockOf(sitterPage, o.P));
    });
    await apiStep(
      'PV-35 admin E10 INITIAL VERIFIED 快照 X、E12 / E13 / E27 200（payments[0] 快照 X、待辦 RESOLVED / SITTER_VERIFIED、無 VOID_INITIAL_PAYMENT）；owner / sitter E10 不含 accountSnapshot',
      async () => {
        const e10 = expectApiSnapshot(
          paymentOf(unwrap(await orderApi.listPayments(request, p.admin, o.orderId), 'E10'), o.P)
        );
        expect(e10.status).toBe('VERIFIED');
        const e12 = await orderApi.listSubmissions(request, p.admin, o.orderId, o.P);
        expect(e12.status).toBe(200);
        const e13 = await orderApi.getProofUrl(request, p.admin, o.orderId, o.P, o.X);
        expect(e13.status).toBe(200);
        const d = await adminDetail(request, p.admin, o.orderId);
        expect(d.payments?.[0]?.paymentId).toBe(o.P);
        expectApiSnapshot(d.payments?.[0]);
        expect(d.adminTasks?.[0]).toMatchObject({
          status: 'RESOLVED',
          resolution: 'SITTER_VERIFIED'
        });
        expect(d.allowedActions ?? []).not.toContain('VOID_INITIAL_PAYMENT');
        const parties: Record<string, unknown> = {};
        for (const [label, pays] of await partyPayments(request, p, o.orderId))
          parties[label] = expectApiNoSnapshot(paymentOf(pays, o.P));
        return {
          e10,
          e12: e12.status,
          e13: e13.status,
          e27: { adminTasks: d.adminTasks, allowedActions: d.allowedActions },
          parties
        };
      }
    );

    for (const pg of [sitterPage, ownerPage, adminPage]) await pg.context().close();
  });

  test('P-03d（O_EXP，付款逾期作廢 VOID 雙方快照 0）', async ({ request, browser }) => {
    const p = await apiStep('前置：provision sitter / owner / admin', () => setupParties(request));
    guardTaipeiMidnight(p.serverTime);
    const o = await apiStep('前置：O_EXP（O_PP → shift PAYMENT_DUE_AT → C3）', () =>
      mkExp(request, p)
    );
    const sitterPage = await openBrowserAs(browser, p.sitter);
    const ownerPage = await openBrowserAs(browser, p.owner);

    const expectP03d = async (page: Page) => {
      const b = blockOf(page, o.P);
      const snap = await expectSnapshotZero(b);
      await expect(b.getByTestId('payment-status')).toHaveText('已作廢');
      await expect(b.getByTestId('submission-history')).toContainText('尚未上傳憑證');
      await expect(b.getByTestId('proof-submit-btn')).toHaveCount(0);
      return snap;
    };
    await step(
      'P-03d 飼主開訂單：INITIAL 快照為 0、已作廢、尚未上傳憑證、無送出鈕',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o.orderId}`);
        return expectP03d(ownerPage);
      }
    );
    await step(
      'P-03d 保母開訂單：INITIAL 快照為 0、已作廢、尚未上傳憑證、無送出鈕',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${o.orderId}`);
        return expectP03d(sitterPage);
      }
    );
    await apiStep(
      'P-03d E2 CANCELLED（cancelledBy=SYSTEM）；owner / sitter E10 INITIAL VOID、有 voidedAt、不含 accountSnapshot',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, o.orderId), 'E2');
        expect(d.status).toBe('CANCELLED');
        expect(d.cancellation?.cancelledBy).toBe('SYSTEM');
        const out: Record<string, unknown> = { status: d.status, cancellation: d.cancellation };
        for (const [label, pays] of await partyPayments(request, p, o.orderId)) {
          const init = expectApiNoSnapshot(paymentOf(pays, o.P));
          expect(init.status).toBe('VOID');
          expect(init.voidedAt).toBeTruthy();
          out[label] = init;
        }
        return out;
      }
    );

    for (const pg of [sitterPage, ownerPage]) await pg.context().close();
  });

  test('P-03e（O_SUPP_EXP，補款逾時 VOID：訂單頁與協商頁雙方快照 0）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision sitter / owner / admin', () => setupParties(request));
    guardTaipeiMidnight(p.serverTime);
    const o = await apiStep(
      '前置：O_SUPP_EXP（O_CONF → FT1 IN_PROGRESS → E17 / E20 / E23 補款 600 → shift PAYMENT_DUE_AT → C6）',
      () => mkSuppExp(request, p)
    );
    const sitterPage = await openBrowserAs(browser, p.sitter);
    const ownerPage = await openBrowserAs(browser, p.owner);

    const expectDetail = async (page: Page) => {
      const supp = blockOf(page, o.S);
      const s = await expectSnapshotZero(supp);
      await expect(supp.getByTestId('payment-status')).toHaveText('已作廢');
      const init = await expectSnapshotZero(blockOf(page, o.P));
      return { supplement: s, initial: init };
    };
    const expectModPage = async (page: Page) => {
      await expect(page).toHaveURL(new RegExp(`/orders/${o.orderId}/modifications/${o.mod}$`));
      const supp = blockOf(page, o.S);
      const s = await expectSnapshotZero(supp);
      await expect(supp.getByTestId('payment-status')).toHaveText('已作廢');
      const blocks = page.locator('[data-testid^="payment-block-"]');
      await expect(blocks).toHaveCount(1);
      await expect(blocks.first()).toHaveAttribute('data-testid', `payment-block-${o.S}`);
      return { supplement: s, blockCount: await blocks.count() };
    };
    await step(
      'P-03e 飼主開訂單：補款（VOID）與 INITIAL（VERIFIED）快照皆為 0、補款已作廢',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o.orderId}`);
        return expectDetail(ownerPage);
      }
    );
    await step(
      'P-03e 保母開訂單：補款（VOID）與 INITIAL（VERIFIED）快照皆為 0、補款已作廢',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${o.orderId}`);
        return expectDetail(sitterPage);
      }
    );
    await step('P-03e 飼主開協商頁：只列補款 1 個區塊、快照為 0、已作廢', ownerPage, async () => {
      await ownerPage.goto(`/orders/${o.orderId}/modifications/${o.mod}`);
      return expectModPage(ownerPage);
    });
    await step('P-03e 保母開協商頁：只列補款 1 個區塊、快照為 0、已作廢', sitterPage, async () => {
      await sitterPage.goto(`/orders/${o.orderId}/modifications/${o.mod}`);
      return expectModPage(sitterPage);
    });
    await apiStep(
      'P-03e E2 IN_PROGRESS；E19 EXPIRED、payment = 補款；owner / sitter E10 補款 SUPPLEMENT 600 VOID 有 voidedAt、INITIAL VERIFIED，兩筆皆不含 accountSnapshot',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, o.orderId), 'E2');
        expect(d.status).toBe('IN_PROGRESS');
        const m = unwrap(await orderApi.getModification(request, p.owner, o.orderId, o.mod), 'E19');
        expect(m.status).toBe('EXPIRED');
        expect(m.payment?.paymentId).toBe(o.S);
        const out: Record<string, unknown> = { status: d.status, modification: m.status };
        for (const [label, pays] of await partyPayments(request, p, o.orderId)) {
          const supp = expectApiNoSnapshot(paymentOf(pays, o.S));
          expect(supp).toMatchObject({ purpose: 'SUPPLEMENT', amount: 600, status: 'VOID' });
          expect(supp.voidedAt).toBeTruthy();
          const init = expectApiNoSnapshot(paymentOf(pays, o.P));
          expect(init.status).toBe('VERIFIED');
          out[label] = { supplement: supp, initial: init };
        }
        return out;
      }
    );

    for (const pg of [sitterPage, ownerPage]) await pg.context().close();
  });

  test('PV-29a（O_DISP_SS，DISPUTED + 補款 SUBMITTED：訂單頁與協商頁雙方四欄）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision sitter / owner / admin', () => setupParties(request));
    guardTaipeiMidnight(p.serverTime);
    const o = await apiStep(
      '前置：O_DISP_SS（O_SUPP → owner E11 補款 24680 → shift SUBMISSION_AT −4321 → owner E24）',
      () => mkDispSS(request, p)
    );
    const sitterPage = await openBrowserAs(browser, p.sitter);
    const ownerPage = await openBrowserAs(browser, p.owner);

    const expectSupp = async (page: Page) => {
      const b = blockOf(page, o.S);
      const snap = await expectSnapshotFour(b);
      await expect(b.getByTestId('payment-status')).toHaveText('待核對');
      return snap;
    };
    await step('PV-29a 飼主開 DISPUTED 訂單：補款區塊快照四欄、待核對', ownerPage, async () => {
      await ownerPage.goto(`/owner/orders/${o.orderId}`);
      return expectSupp(ownerPage);
    });
    await step('PV-29a 保母開 DISPUTED 訂單：補款區塊快照四欄、待核對', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${o.orderId}`);
      return expectSupp(sitterPage);
    });
    await step('PV-29a 飼主開協商頁：補款區塊快照四欄、待核對', ownerPage, async () => {
      await ownerPage.goto(`/orders/${o.orderId}/modifications/${o.mod}`);
      return expectSupp(ownerPage);
    });
    await step('PV-29a 保母開協商頁：補款區塊快照四欄、待核對', sitterPage, async () => {
      await sitterPage.goto(`/orders/${o.orderId}/modifications/${o.mod}`);
      return expectSupp(sitterPage);
    });
    await apiStep(
      'PV-29a E2 DISPUTED；owner / sitter E10 補款 SUPPLEMENT SUBMITTED、accountSnapshot = X',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, o.orderId), 'E2');
        expect(d.status).toBe('DISPUTED');
        const out: Record<string, unknown> = { status: d.status };
        for (const [label, pays] of await partyPayments(request, p, o.orderId)) {
          const supp = expectApiSnapshot(paymentOf(pays, o.S));
          expect(supp).toMatchObject({ purpose: 'SUPPLEMENT', status: 'SUBMITTED' });
          out[label] = supp;
        }
        return out;
      }
    );

    for (const pg of [sitterPage, ownerPage]) await pg.context().close();
  });
});
