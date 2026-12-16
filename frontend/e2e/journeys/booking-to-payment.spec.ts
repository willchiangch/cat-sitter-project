import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import type { CreateOrderRequest, OrderDetail } from '../../src/api/orderApi';
import { step, apiStep } from '../support/evidence';
import { addDaysYmd, taipeiDate } from '../support/orderFixtures';
import {
  type ApiResult,
  type OrderInspection,
  type TestAccount,
  type TrackedCall,
  DEFAULT_PAYOUT_ACCOUNT,
  apiAuthed,
  awaitEmailSuppressed,
  awaitInspect,
  awaitNotification,
  awaitOrderStatus,
  businessLogs,
  countLogs,
  countNotifications,
  countTransitions,
  expectApiError,
  expectLoginRedirectToBooking,
  expectSignedPaymentProof,
  expectSingleCall,
  guardTaipeiMidnight,
  inspectOrder,
  money,
  newIdempotencyKey,
  newRunId,
  openBrowserAs,
  orderApi,
  ownerSetup,
  pngUpload,
  pollUntil,
  provisionAndLogin,
  sitterSetup,
  submitLoginForm,
  taipeiMidnightMs,
  tpe,
  trackApiCalls,
  trackDocumentNavigations,
  unwrap
} from './helpers';

/**
 * TS-JOURNEY-02：預約到付款成立（Approved 2026-11-22）。打真後端（CI = 正式站），帳號一律 `@e2e-journey.test`。
 * §2.1 主線一個 test（含 §3 插入的 J2-E1–E6）；§2.2–§2.5 各一個 test，各自 provision、各自建單。
 * 步驟標籤以 TS 步驟 ID 開頭（J2-xx / J2-Ex）。
 */

const Q1_TEXT = '貓咪每天吃幾餐？';
const Q1_ANSWER = '早晚各一餐';

interface SitterCtx {
  account: TestAccount;
  planId: string;
  questionId: string;
}

interface J2Parties {
  sitter: SitterCtx;
  owner: TestAccount;
  cat1: string;
  sitterB?: SitterCtx;
  owner2?: TestAccount;
  sitterNoPay?: SitterCtx;
  serverTime: string;
  /** F = serverTime 台北今天 + 7 天 */
  F: string;
}

/** §1.1 sitter-setup（sitter / sitterB / sitterNoPay 共用；sitterNoPay 不設收款帳號） */
async function provisionSitter(
  request: APIRequestContext,
  runId: string,
  alias: string,
  displayName: string,
  withPayout = true
): Promise<SitterCtx> {
  const account = await provisionAndLogin(request, {
    alias,
    roles: ['SITTER'],
    displayName,
    runId
  });
  const setup = await sitterSetup(request, {
    userId: account.userId,
    tier: 'PRO',
    kycStatus: 'VERIFIED',
    profileVisible: true,
    subscriptionExpiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
    suspended: false,
    ...(withPayout ? { payoutAccount: DEFAULT_PAYOUT_ACCOUNT } : { clearPayoutAccount: true }),
    plans: [{ key: 'p1', title: '到府貓咪照護', unitPrice: 600, petTypes: ['CAT'], active: true }],
    questions: [{ key: 'q1', type: 'INPUT', text: Q1_TEXT, required: true, active: true }],
    emailPreferences: { ORDER_AFFAIR: true }
  });
  return { account, planId: setup.plans.p1, questionId: setup.questions.q1 };
}

async function setupParties(
  request: APIRequestContext,
  opts: { sitterB?: boolean; owner2?: boolean; sitterNoPay?: boolean } = {}
): Promise<J2Parties> {
  const runId = newRunId();
  const sitter = await provisionSitter(request, runId, 'sitter', '旅程保母');
  const owner = await provisionAndLogin(request, {
    alias: 'owner',
    roles: ['OWNER'],
    displayName: '旅程飼主',
    runId
  });
  const ownerSet = await ownerSetup(request, {
    userId: owner.userId,
    pets: [{ key: 'cat1', name: '小橘', type: 'CAT' }],
    favoriteSitterIds: [],
    emailPreferences: { ORDER_AFFAIR: true }
  });
  const parties: J2Parties = {
    sitter,
    owner,
    cat1: ownerSet.pets.cat1,
    serverTime: '',
    F: ''
  };
  if (opts.sitterB) parties.sitterB = await provisionSitter(request, runId, 'sitterb', '他人保母');
  if (opts.sitterNoPay) {
    parties.sitterNoPay = await provisionSitter(request, runId, 'sitternopay', '新手保母', false);
  }
  if (opts.owner2) {
    const owner2 = await provisionAndLogin(request, {
      alias: 'owner2',
      roles: ['OWNER'],
      displayName: '他人飼主',
      runId
    });
    await ownerSetup(request, {
      userId: owner2.userId,
      pets: [{ key: 'cat1', name: '小黑', type: 'CAT' }],
      favoriteSitterIds: [],
      emailPreferences: { ORDER_AFFAIR: true }
    });
    parties.owner2 = owner2;
  }
  const ctx = unwrap(await orderApi.getBookingContext(request, sitter.account.userId), 'E31');
  parties.serverTime = ctx.serverTime;
  parties.F = addDaysYmd(taipeiDate(ctx.serverTime), 7);
  return parties;
}

const datesOf = (F: string) => [F, addDaysYmd(F, 1), addDaysYmd(F, 2)];

const createBody = (p: J2Parties, s: SitterCtx): CreateOrderRequest => ({
  sitterId: s.account.userId,
  groups: [{ planId: s.planId, dates: datesOf(p.F), dailyCount: 1, petIds: [p.cat1] }],
  answers: [{ questionId: s.questionId, value: Q1_ANSWER }],
  expectedAmount: 1800
});

/** §1.2 apiPending(s) */
async function apiPending(request: APIRequestContext, p: J2Parties, s: SitterCtx) {
  const created = unwrap(await orderApi.createOrder(request, p.owner, createBody(p, s)), 'E1');
  expect(created.status).toBe('PENDING');
  expect(created.baseAmount).toBe(1800);
  await awaitOrderStatus(request, s.account, created.orderId, ['PENDING']);
  return { orderId: created.orderId };
}

/** §1.2 apiQuoted(s)：原價報價 */
async function apiQuoted(request: APIRequestContext, p: J2Parties, s: SitterCtx) {
  const { orderId } = await apiPending(request, p, s);
  const quoted = unwrap(
    await orderApi.quoteOrder(request, s.account, orderId, { expectedAmount: 1800 }),
    'E6'
  );
  expect(quoted.payment?.amount).toBe(1800);
  await awaitOrderStatus(request, p.owner, orderId, ['PENDING_PAYMENT']);
  return { orderId, paymentId: quoted.payment?.paymentId ?? '' };
}

/** §1.2 apiSubmitted(s, lastFive)：E11 multipart（spec 產生約 200 KB PNG） */
async function apiSubmitted(
  request: APIRequestContext,
  p: J2Parties,
  s: SitterCtx,
  lastFive: string
) {
  const q = await apiQuoted(request, p, s);
  const sub = unwrap(
    await orderApi.submitPaymentProof(request, p.owner, q.orderId, q.paymentId, {
      lastFive,
      file: pngUpload()
    }),
    'E11'
  );
  return { ...q, submissionId: sub.submissionId };
}

/** 頁面請求的回應 JSON 是非同步填入的：先等到有值 */
async function callBody<T>(call: TrackedCall): Promise<T> {
  await expect.poll(() => call.responseBody !== undefined).toBe(true);
  return call.responseBody as T;
}

/** 群組 i 的月曆翻到 ymd 所在月份（必要時往後翻） */
async function showDate(page: Page, i: number, ymd: string) {
  const btn = page.getByTestId(`public-booking-group-${i}-date-${ymd}`);
  for (let n = 0; n < 14 && (await btn.count()) === 0; n++) {
    await page
      .getByTestId(`public-booking-group-${i}`)
      .getByRole('button', { name: '下個月' })
      .click();
  }
  return btn;
}

async function pickDate(page: Page, i: number, ymd: string) {
  const btn = await showDate(page, i, ymd);
  await btn.click();
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
}

const isoEq = (actual: string | undefined, expectedMs: number) =>
  expect(actual ? new Date(actual).toISOString() : actual).toBe(new Date(expectedMs).toISOString());

const statusAndCode = (r: ApiResult) => ({ status: r.status, code: r.error?.code });

test.describe('TS-JOURNEY-02 預約到付款成立', { tag: '@journey' }, () => {
  test.setTimeout(300_000);

  test('§2.1 主線：匿名瀏覽 → 登入送單 → PRO 調價報價 → 上傳憑證 → 核對成立', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision sitter / sitterB / owner / owner2（§1.1）', () =>
      setupParties(request, { sitterB: true, owner2: true })
    );
    guardTaipeiMidnight(p.serverTime);
    const sitter = p.sitter;
    const sitterB = p.sitterB!;
    const owner = p.owner;
    const owner2 = p.owner2!;
    const sitterId = sitter.account.userId;
    const F = p.F;
    const dates = datesOf(F);

    await apiStep(
      'J2-E1 不帶 Authorization 打 E1 → 401 UNAUTHENTICATED，保母評估中 0 筆',
      async () => {
        const res = await request.post('/api/orders', {
          headers: { 'Idempotency-Key': newIdempotencyKey() },
          data: createBody(p, sitter)
        });
        expect(res.status()).toBe(401);
        const body = (await res.json()) as { code?: string };
        expect(body.code).toBe('UNAUTHENTICATED');
        const list = unwrap(
          await orderApi.listOrders(request, sitter.account, { tab: 'EVALUATING' }),
          'E4'
        );
        expect(list.totalElements).toBe(0);
        return { status: res.status(), body, sitterEvaluating: list.totalElements };
      }
    );

    // ---- J2-01 匿名 ----
    const ownerContext = await browser.newContext();
    const page = await ownerContext.newPage();
    const e31Calls = trackApiCalls(page, 'GET', `/api/sitters/${sitterId}/booking-context`);
    const e1Calls = trackApiCalls(page, 'POST', '/api/orders');

    await step(
      'J2-01 匿名開 /booking/{sitter}：1 張方案卡、選 F–F+2 每日 1 次、試算 $ 1,800、無毛孩與問卷',
      page,
      async () => {
        await page.goto(`/booking/${sitterId}`);
        await expect(page.getByTestId(`public-booking-plan-card-${sitter.planId}`)).toBeVisible();
        await expect(
          page.locator('[data-testid^="public-booking-plan-card-"][data-testid$="-btn-add"]')
        ).toHaveCount(1);
        await page.getByTestId(`public-booking-plan-card-${sitter.planId}-btn-add`).click();
        await expect(page.getByTestId('public-booking-group-0')).toBeVisible();
        for (const d of dates) await pickDate(page, 0, d);
        await page.getByTestId('public-booking-group-0-daily-count').selectOption('1');
        await expect(page.getByTestId('public-booking-estimate-amount')).toHaveText(money(1800));
        await expect(page.getByText('最終總額由保母評估後確認')).toBeVisible();
        await expect(
          page.locator('[data-testid^="public-booking-group-0-pet-checkbox-"]')
        ).toHaveCount(0);
        await expect(page.locator('[data-testid^="public-booking-question-"]')).toHaveCount(0);
        await expect(page.getByTestId('public-booking-unavailable-message')).toHaveCount(0);
        return { e31Authorization: e31Calls.map((c) => c.hasAuthorization) };
      }
    );

    await apiStep('J2-01 E31（無 token）：BOOKABLE、1 個方案 600、無 questionnaire', async () => {
      const ctx = unwrap(await orderApi.getBookingContext(request, sitterId), 'E31');
      expect(ctx.bookability).toBe('BOOKABLE');
      expect(ctx.plans).toHaveLength(1);
      expect(ctx.plans?.[0].unitPrice).toBe(600);
      expect(ctx).not.toHaveProperty('questionnaire');
      expect(ctx.serverTime).toBeTruthy();
      expect(e31Calls.length).toBeGreaterThan(0);
      expect(e31Calls.every((c) => !c.hasAuthorization)).toBe(true);
      return { ctx, F };
    });

    // ---- J2-02 送出 → 登入 → 回預約頁 ----
    await step('J2-02 匿名點送出：導向登入頁並帶 redirect', page, async () => {
      await page.getByTestId('public-booking-btn-submit').click();
      await expectLoginRedirectToBooking(page, sitterId);
      expect(e1Calls).toHaveLength(0);
    });

    await step(
      'J2-02 以 owner 登入：回到預約頁，群組與 F–F+2 保留、試算 $ 1,800、cat1 已勾、q1 必填、送出停用',
      page,
      async () => {
        await submitLoginForm(page, owner.email, owner.password);
        await expect(page).toHaveURL((u) => u.pathname === `/booking/${sitterId}`);
        await expect(page.getByTestId('public-booking-group-0')).toBeVisible();
        await expect(page.getByTestId('public-booking-group-0-plan')).toHaveValue(sitter.planId);
        for (const d of dates) {
          await expect(await showDate(page, 0, d)).toHaveAttribute('aria-pressed', 'true');
        }
        await expect(page.getByTestId('public-booking-estimate-amount')).toHaveText(money(1800));
        await expect(
          page.getByTestId(`public-booking-group-0-pet-checkbox-${p.cat1}`)
        ).toBeChecked();
        const q1 = page.getByTestId(`public-booking-question-${sitter.questionId}`);
        await expect(q1).toContainText(Q1_TEXT);
        await expect(q1).toContainText('必填');
        await expect(page.getByTestId('public-booking-btn-submit')).toBeDisabled();
        expect(e1Calls).toHaveLength(0);
      }
    );

    await apiStep(
      'J2-02 E31（owner token）：questionnaire.required=true、含 q1；E1 請求數 0',
      async () => {
        const ctx = unwrap(await orderApi.getBookingContext(request, sitterId, owner), 'E31');
        expect(ctx.questionnaire?.required).toBe(true);
        expect((ctx.questionnaire?.questions ?? []).map((q) => q.questionId)).toContain(
          sitter.questionId
        );
        expect(e1Calls).toHaveLength(0);
        return { questionnaire: ctx.questionnaire, e1Requests: e1Calls.length };
      }
    );

    await step(
      'J2-03 填 q1「早晚各一餐」：回覆期限 F 00:00、無緊急提示、送出可按',
      page,
      async () => {
        await page
          .getByTestId(`public-booking-question-${sitter.questionId}`)
          .getByRole('textbox')
          .fill(Q1_ANSWER);
        await expect(page.getByTestId('public-booking-review-expires-at')).toHaveText(
          `保母需於 ${F.replace(/-/g, '/')} 00:00 前回覆，逾時將自動取消`
        );
        await expect(page.getByTestId('public-booking-urgent-hint')).toHaveCount(0);
        await expect(page.getByTestId('public-booking-btn-submit')).toBeEnabled();
      }
    );

    let orderId = '';
    await step(
      'J2-04 點送出：導向 /owner/orders/{O}、待評估、無付款區塊、可撤回',
      page,
      async () => {
        await page.getByTestId('public-booking-btn-submit').click();
        await expect(page).toHaveURL(/\/owner\/orders\/[^/]+$/);
        orderId = page.url().split('/').pop() ?? '';
        await expect(page.getByTestId('order-status-badge')).toHaveText('待評估');
        await expect(page.getByTestId('payment-amount')).toHaveCount(0);
        await expect(page.getByTestId('proof-submit-btn')).toHaveCount(0);
        await expect(page.getByTestId('owner-order-detail-btn-withdraw')).toBeVisible();
        return { orderId };
      }
    );

    const e1 = await apiStep(
      'J2-04 頁面發出的 E1 恰 1 次（key、body、201 回應）；E2 / E10',
      async () => {
        const call = await expectSingleCall(e1Calls, 'E1', 201);
        expect(call.idempotencyKey).toBeTruthy();
        expect(call.requestBody).toEqual(createBody(p, sitter));
        expect(call.requestBody).not.toHaveProperty('ownerId');
        const res = await callBody<Record<string, unknown>>(call);
        expect(res).toMatchObject({
          orderId,
          status: 'PENDING',
          baseAmount: 1800,
          questionnaireStatus: 'COMPLETED'
        });
        isoEq(res.reviewExpiresAt as string, taipeiMidnightMs(F));
        const detail = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(detail.status).toBe('PENDING');
        expect(detail.payments ?? []).toEqual([]);
        expect(detail).not.toHaveProperty('quote');
        expect(detail.allowedActions).toContain('WITHDRAW');
        const payments = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(payments).toEqual([]);
        return {
          key: call.idempotencyKey as string,
          body: call.requestBody as CreateOrderRequest,
          evidence: { request: call.requestBody, response: res, e2: detail, e10: payments }
        };
      }
    );

    await apiStep(
      'J2-05 inspect：ORDER_CREATED、NEW_BOOKING_REQUEST（Email 應寄）、3 個 PENDING 行程；通知、我的最愛、列表',
      async () => {
        const ins = await awaitEmailSuppressed(request, orderId, ['NEW_BOOKING_REQUEST']);
        const created = ins.orderLogs.filter((l) => l.actionType === 'ORDER_CREATED');
        expect(created).toHaveLength(1);
        expect(created[0]).toMatchObject({ operatorRole: 'OWNER', operatorUserId: owner.userId });
        expect(created[0].payload).toMatchObject({
          baseAmount: 1800,
          groupCount: 1,
          visitCount: 3,
          questionnaireStatus: 'COMPLETED'
        });
        expect(created[0].payload).not.toHaveProperty('questionnaireExemptReason');
        const nbr = ins.notifications.filter((n) => n.type === 'NEW_BOOKING_REQUEST');
        expect(nbr).toHaveLength(1);
        expect(nbr[0]).toMatchObject({
          recipientUserId: sitterId,
          recipientRole: 'SITTER',
          mandatory: false,
          emailStatus: 'SUPPRESSED_TEST'
        });
        const visits = [...ins.fulfill.visits].sort((a, b) =>
          a.serviceDate.localeCompare(b.serviceDate)
        );
        expect(visits.map((v) => v.serviceDate)).toEqual(dates);
        expect(visits.every((v) => v.planId === sitter.planId && v.status === 'PENDING')).toBe(
          true
        );
        const noti = await awaitNotification(request, sitter.account, {
          type: 'NEW_BOOKING_REQUEST',
          role: 'SITTER',
          predicate: (n) => n.linkPath.includes(orderId)
        });
        expect(noti.title).toBe('新預約申請');
        expect(noti.linkPath).toBe(`/sitter/orders/${orderId}`);
        const favRes = await request.get('/api/owner/favorites', { headers: apiAuthed(owner) });
        expect(favRes.ok()).toBe(true);
        const favJson = (await favRes.json()) as unknown;
        const favorites = (
          Array.isArray(favJson) ? favJson : ((favJson as { data?: unknown[] }).data ?? [])
        ) as { sitterId: string }[];
        expect(favorites.filter((f) => f.sitterId === sitterId)).toHaveLength(1);
        const e3 = await pollUntil(
          () => orderApi.listOrders(request, owner, { tab: 'EVALUATING' }),
          (r) => r.ok && r.body.totalElements === 1
        );
        const e4 = await pollUntil(
          () => orderApi.listOrders(request, sitter.account, { tab: 'EVALUATING' }),
          (r) => r.ok && r.body.totalElements === 1
        );
        return {
          orderLogs: ins.orderLogs,
          notifications: ins.notifications,
          visits,
          sitterNotification: noti,
          favorites,
          e3Total: e3.body.totalElements,
          e4Total: e4.body.totalElements
        };
      }
    );

    await apiStep('J2-E2 同 key + 同 body 重送 E1 → 201 同 orderId，不建第二張', async () => {
      const replay = await orderApi.createOrder(request, owner, e1.body, e1.key);
      expect(replay.status).toBe(201);
      expect(replay.body.orderId).toBe(orderId);
      const e3 = unwrap(await orderApi.listOrders(request, owner, { tab: 'EVALUATING' }), 'E3');
      expect(e3.totalElements).toBe(1);
      const ins = await inspectOrder(request, orderId);
      expect(countLogs(ins, 'ORDER_CREATED')).toBe(1);
      expect(countNotifications(ins, 'NEW_BOOKING_REQUEST')).toBe(1);
      return { replay: replay.body, e3Total: e3.totalElements };
    });

    await apiStep('J2-E3 sitterB 呼叫 E5、E6 → 皆 403 FORBIDDEN，訂單不變', async () => {
      const e5 = await orderApi.getEvaluation(request, sitterB.account, orderId);
      expectApiError(e5, 403, 'FORBIDDEN');
      const e6 = await orderApi.quoteOrder(request, sitterB.account, orderId, {
        expectedAmount: 1800
      });
      expectApiError(e6, 403, 'FORBIDDEN');
      const detail = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
      expect(detail.status).toBe('PENDING');
      expect(unwrap(await orderApi.listPayments(request, owner, orderId), 'E10')).toEqual([]);
      expect(countLogs(await inspectOrder(request, orderId), 'ORDER_QUOTED')).toBe(0);
      return { e5: statusAndCode(e5), e6: statusAndCode(e6), status: detail.status };
    });

    // ---- J2-06 保母評估 ----
    const sitterPage = await openBrowserAs(browser, sitter.account);
    const sitterNav = trackDocumentNavigations(sitterPage);
    await step(
      'J2-06 保母從評估中分頁點進訂單：行程、方案、單價、問卷答案、可報價 / 婉拒',
      sitterPage,
      async () => {
        await sitterPage.goto('/sitter/orders');
        await sitterPage.getByTestId('sitter-orders-tab-evaluating').click();
        await sitterPage.getByTestId(`sitter-order-card-${orderId}`).click();
        await expect(sitterPage).toHaveURL((u) => u.pathname === `/sitter/orders/${orderId}`);
        const detail = sitterPage.getByTestId('sitter-order-detail');
        for (const d of dates) await expect(detail).toContainText(d);
        await expect(detail).toContainText('每日 1 次');
        await expect(detail).toContainText('到府貓咪照護');
        await expect(detail).toContainText(money(600));
        await expect(detail).toContainText(money(1800));
        await expect(detail).toContainText('旅程飼主');
        await expect(sitterPage.getByTestId(`sitter-order-eval-pet-${p.cat1}`)).toBeVisible();
        await expect(sitterPage.getByTestId('sitter-order-eval-review-expires-at')).toContainText(
          `${F} 00:00`
        );
        const answers = sitterPage.getByTestId('sitter-order-eval-questionnaire-answers');
        await expect(answers).toContainText(Q1_TEXT);
        await expect(answers).toContainText(Q1_ANSWER);
        await expect(answers.locator('button, input, textarea, select')).toHaveCount(0);
        await expect(sitterPage.getByTestId('sitter-order-eval-regular-badge')).toHaveCount(0);
        await expect(sitterPage.getByTestId('sitter-order-eval-precheck-banner')).toHaveCount(0);
        for (const id of [
          'sitter-order-eval-btn-quote-original',
          'sitter-order-eval-btn-quote-adjust',
          'sitter-order-eval-btn-decline'
        ]) {
          await expect(sitterPage.getByTestId(id)).toBeEnabled();
        }
        await expect(sitterPage.getByTestId(/checklist/)).toHaveCount(0);
      }
    );

    await apiStep('J2-06 E4 評估中含 {O}；E5 200（問卷、precheck 全 false、可調價）', async () => {
      const e4 = unwrap(
        await orderApi.listOrders(request, sitter.account, { tab: 'EVALUATING' }),
        'E4'
      );
      expect(e4.content.map((c) => c.orderId)).toContain(orderId);
      const ev = unwrap(await orderApi.getEvaluation(request, sitter.account, orderId), 'E5');
      expect(ev).toMatchObject({
        status: 'PENDING',
        baseAmount: 1800,
        owner: { displayName: '旅程飼主' },
        isRegularOwner: false,
        questionnaire: { status: 'COMPLETED' },
        precheck: {
          subscriptionLocked: false,
          quotaReached: false,
          payoutAccountMissing: false,
          reviewExpired: false,
          planAllowsAdjustment: true
        }
      });
      expect(ev.groups?.[0].unitPrice).toBe(600);
      expect(ev.groups?.[0].pets[0].petId).toBe(p.cat1);
      expect(ev.questionnaire?.answers).toHaveLength(1);
      expect(ev.questionnaire?.answers?.[0]).toMatchObject({
        questionText: Q1_TEXT,
        answer: Q1_ANSWER
      });
      return ev;
    });

    // ---- J2-07 PRO 調價報價 ----
    const e6Calls = trackApiCalls(sitterPage, 'POST', `/api/orders/${orderId}/quote`);
    const navBeforeQuote = sitterNav.count;
    await step(
      'J2-07 調價：加價 300、折扣 100、原因；送出後原頁就地渲染為待付款、報價鈕消失、不 reload',
      sitterPage,
      async () => {
        await sitterPage.getByTestId('sitter-order-eval-btn-quote-adjust').click();
        await sitterPage.getByTestId('sitter-order-eval-input-surcharge').fill('300');
        await sitterPage.getByTestId('sitter-order-eval-input-discount').fill('100');
        await sitterPage
          .getByTestId('sitter-order-eval-input-pricing-notes')
          .fill('車馬費；首次優惠');
        await expect(sitterPage.getByText(/飼主會看到/)).toBeVisible();
        await sitterPage.getByTestId('sitter-order-eval-btn-quote-submit').click();
        await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('待付款');
        for (const id of [
          'sitter-order-eval-btn-quote-original',
          'sitter-order-eval-btn-quote-adjust',
          'sitter-order-eval-btn-quote-submit',
          'sitter-order-eval-input-surcharge',
          'sitter-order-eval-input-discount'
        ]) {
          await expect(sitterPage.getByTestId(id)).toHaveCount(0);
        }
        await expect(sitterPage).toHaveURL((u) => u.pathname === `/sitter/orders/${orderId}`);
        expect(sitterNav.count - navBeforeQuote).toBe(0);
        return { documentNavigations: sitterNav.count - navBeforeQuote };
      }
    );

    const quote = await apiStep(
      'J2-07 頁面發出的 E6 恰 1 次（key、body）；回應 2000、dueAt / escalateAt 依 baseline §5',
      async () => {
        const call = await expectSingleCall(e6Calls, 'E6', 200);
        expect(call.idempotencyKey).toBeTruthy();
        expect(call.requestBody).toEqual({
          expectedAmount: 1800,
          surchargeAmount: 300,
          discountAmount: 100,
          pricingNotes: '車馬費；首次優惠'
        });
        expect(call.requestBody).not.toHaveProperty('sitterId');
        const res = await callBody<{
          status: string;
          totalAmount: number;
          quotedAt: string;
          payment: { paymentId: string; amount: number; dueAt: string; escalateAt: string };
        }>(call);
        expect(res).toMatchObject({
          status: 'PENDING_PAYMENT',
          baseAmount: 1800,
          surchargeAmount: 300,
          discountAmount: 100,
          totalAmount: 2000,
          payment: { amount: 2000 }
        });
        expect(res.quotedAt).toBeTruthy();
        const f0 = taipeiMidnightMs(F);
        const due = Math.max(f0 - 24 * 3600_000, Date.parse(res.quotedAt) + 2 * 3600_000);
        const esc = Math.max(f0, due) + 2 * 3600_000;
        isoEq(res.payment.dueAt, due);
        isoEq(res.payment.escalateAt, esc);
        isoEq(res.payment.dueAt, Date.parse(`${addDaysYmd(F, -2)}T16:00:00Z`));
        isoEq(res.payment.escalateAt, Date.parse(`${addDaysYmd(F, -1)}T18:00:00Z`));
        return {
          paymentId: res.payment.paymentId,
          dueAt: res.payment.dueAt,
          evidence: { request: call.requestBody, response: res }
        };
      }
    );
    const P = quote.paymentId;

    await apiStep(
      'J2-08 inspect：ORDER_QUOTED、QUOTE_SENT（Email 應寄）、INITIAL UNPAID；飼主通知內文',
      async () => {
        const ins = await awaitEmailSuppressed(request, orderId, ['QUOTE_SENT']);
        const quoted = ins.orderLogs.filter((l) => l.actionType === 'ORDER_QUOTED');
        expect(quoted).toHaveLength(1);
        expect(quoted[0]).toMatchObject({ operatorRole: 'SITTER', operatorUserId: sitterId });
        expect(quoted[0].payload).toMatchObject({
          baseAmount: 1800,
          surchargeAmount: 300,
          discountAmount: 100,
          totalAmount: 2000,
          pricingNotes: '車馬費；首次優惠',
          paymentId: P,
          reminderMerged: false
        });
        expect(countNotifications(ins, 'QUOTE_SENT')).toBe(1);
        expect(countNotifications(ins, 'QUOTE_SENT_WITH_PAYMENT_REMINDER')).toBe(0);
        expect(ins.notifications.find((n) => n.type === 'QUOTE_SENT')).toMatchObject({
          recipientUserId: owner.userId,
          mandatory: false,
          emailStatus: 'SUPPRESSED_TEST'
        });
        expect(ins.payments).toHaveLength(1);
        expect(ins.payments[0]).toMatchObject({
          paymentId: P,
          direction: 'CHARGE',
          purpose: 'INITIAL',
          amount: 2000,
          status: 'UNPAID'
        });
        expect(ins.payments[0].remindAt).toBeTruthy();
        expect(ins.payments[0]).not.toHaveProperty('remindedAt');
        expect(ins.totalAmount).toBe(2000);
        const noti = await awaitNotification(request, owner, {
          type: 'QUOTE_SENT',
          role: 'OWNER',
          predicate: (n) => n.linkPath.includes(orderId)
        });
        expect(noti.content).toBe(`保母已報價 $ 2,000，請於 ${tpe(quote.dueAt)} 前完成付款`);
        expect(noti.linkPath).toBe(`/owner/orders/${orderId}`);
        return { orderLogs: quoted, payments: ins.payments, ownerNotification: noti };
      }
    );

    await step(
      'J2-09 goBack 回列表（不 reload）：卡片已為待付款、仍在評估中分頁；再點進訂單無報價元件，報價明細 $ 2,000',
      sitterPage,
      async () => {
        const before = sitterNav.count;
        await sitterPage.goBack();
        await expect(sitterPage).toHaveURL((u) => u.pathname === '/sitter/orders');
        await expect(sitterPage.getByTestId('sitter-orders-tab-evaluating')).toHaveAttribute(
          'aria-selected',
          'true'
        );
        const card = sitterPage.getByTestId(`sitter-order-card-${orderId}`);
        await expect(card.getByTestId('order-status-badge')).toHaveText('待付款');
        expect(sitterNav.count - before).toBe(0);
        await card.click();
        await expect(sitterPage).toHaveURL((u) => u.pathname === `/sitter/orders/${orderId}`);
        await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('待付款');
        for (const id of [
          'sitter-order-eval-btn-quote-original',
          'sitter-order-eval-btn-quote-adjust',
          'sitter-order-eval-btn-quote-submit',
          'sitter-order-eval-input-surcharge',
          'sitter-order-eval-input-discount',
          'sitter-order-eval-input-pricing-notes'
        ]) {
          await expect(sitterPage.getByTestId(id)).toHaveCount(0);
        }
        const breakdown = sitterPage.getByTestId('owner-order-detail-quote-breakdown');
        await expect(breakdown.getByTestId('order-detail-quote-original-total')).toContainText(
          money(2000)
        );
        await expect(breakdown.getByTestId('order-detail-quote-current-total')).toHaveText(
          money(2000)
        );
        await expect(
          sitterPage.locator('[data-testid^="order-detail-quote-modification-"]')
        ).toHaveCount(0);
        return { documentNavigationsOnGoBack: sitterNav.count - before };
      }
    );

    await apiStep(
      'J2-09 sitter E2 報價明細與 SITTER 專屬欄位；新 key E6 → 409；E10 / ORDER_QUOTED 不變',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, sitter.account, orderId), 'E2');
        expect(d.quote?.original.totalAmount).toBe(2000);
        expect(d.quote?.adjustments ?? []).toEqual([]);
        expect(d.quote?.totalAmount).toBe(2000);
        expect(d.sitterTier).toBe('PRO');
        expect(d.modificationPricingMode).toBe('CUSTOM_ALLOWED');
        expect(d.groups?.[0]).not.toHaveProperty('bookableFrom');
        expect(d.groups?.[0]).not.toHaveProperty('bookableTo');
        const e6 = await orderApi.quoteOrder(request, sitter.account, orderId, {
          expectedAmount: 1800
        });
        expectApiError(e6, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'PENDING_PAYMENT' });
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays).toHaveLength(1);
        expect(pays[0]).toMatchObject({ paymentId: P, amount: 2000 });
        expect(countLogs(await inspectOrder(request, orderId), 'ORDER_QUOTED')).toBe(1);
        return { quote: d.quote, sitterTier: d.sitterTier, e6: e6.error, e10: pays };
      }
    );

    // ---- J2-10 飼主看付款區塊 ----
    await step(
      'J2-10 飼主訂單頁：報價明細三段、付款區塊 $ 2,000 待付款、帳號快照、期限、尚未上傳憑證',
      page,
      async () => {
        await page.goto(`/owner/orders/${orderId}`);
        const breakdown = page.getByTestId('owner-order-detail-quote-breakdown');
        await expect(breakdown).toContainText(money(1800));
        await expect(breakdown).toContainText(money(300));
        await expect(breakdown).toContainText(money(100));
        await expect(breakdown).toContainText('原因：車馬費；首次優惠');
        await expect(breakdown.getByTestId('order-detail-quote-original-total')).toContainText(
          money(2000)
        );
        await expect(page.locator('[data-testid^="order-detail-quote-modification-"]')).toHaveCount(
          0
        );
        await expect(breakdown.getByTestId('order-detail-quote-current-total')).toHaveText(
          money(2000)
        );
        const block = page.getByTestId(`payment-block-${P}`);
        await expect(block.getByTestId('payment-amount')).toHaveText(money(2000));
        await expect(block.getByTestId('payment-status')).toHaveText('待付款');
        const snap = block.getByTestId('payment-account-snapshot');
        for (const v of ['812', '台北分行', '12345678901', '王小明']) {
          await expect(snap).toContainText(v);
        }
        await expect(block.getByTestId('payment-due-at')).toContainText(tpe(quote.dueAt));
        await expect(block.getByTestId('submission-history')).toContainText('尚未上傳憑證');
        await expect(block).not.toContainText('總額');
        await expect(page.getByTestId('order-total-amount')).toHaveCount(0);
        await expect(page.getByTestId('owner-order-detail-btn-withdraw')).toBeVisible();
      }
    );

    await apiStep(
      'J2-10 owner E2 quote.original / 無 SITTER 欄位 / 可撤回；E10 INITIAL UNPAID 快照、只能 UPLOAD',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.status).toBe('PENDING_PAYMENT');
        expect(d.baseAmount).toBe(1800);
        expect(d.quote?.original).toEqual({
          baseAmount: 1800,
          surchargeAmount: 300,
          discountAmount: 100,
          pricingNotes: '車馬費；首次優惠',
          totalAmount: 2000,
          quotedAt: expect.any(String)
        });
        expect(d.quote?.adjustments ?? []).toEqual([]);
        expect(d.quote?.totalAmount).toBe(2000);
        expect(d).not.toHaveProperty('sitterTier');
        expect(d).not.toHaveProperty('modificationPricingMode');
        expect(d.groups?.[0]).not.toHaveProperty('bookableFrom');
        expect(d.groups?.[0]).not.toHaveProperty('bookableTo');
        expect(d.allowedActions).toContain('WITHDRAW');
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays).toHaveLength(1);
        expect(pays[0]).toMatchObject({
          direction: 'CHARGE',
          purpose: 'INITIAL',
          method: 'OFFLINE_TRANSFER',
          amount: 2000,
          status: 'UNPAID',
          accountSnapshot: DEFAULT_PAYOUT_ACCOUNT,
          allowedActions: ['UPLOAD']
        });
        expect(pays[0]).not.toHaveProperty('currentSubmissionId');
        return { e2: d, e10: pays };
      }
    );

    // ---- J2-E4 owner2 越權 ----
    await apiStep('J2-E4 owner2 呼叫 E2、E10、E11 → 皆 403 FORBIDDEN', async () => {
      const e2 = await orderApi.getOrderDetail(request, owner2, orderId);
      expectApiError(e2, 403, 'FORBIDDEN');
      const e10 = await orderApi.listPayments(request, owner2, orderId);
      expectApiError(e10, 403, 'FORBIDDEN');
      const e11 = await orderApi.submitPaymentProof(request, owner2, orderId, P, {
        lastFive: '99999',
        file: pngUpload()
      });
      expectApiError(e11, 403, 'FORBIDDEN');
      return { e2: statusAndCode(e2), e10: statusAndCode(e10), e11: statusAndCode(e11) };
    });
    const owner2Page = await openBrowserAs(browser, owner2);
    await step(
      'J2-E4 owner2 以 UI 開啟 /owner/orders/{O}：顯示「無權限操作此訂單」',
      owner2Page,
      async () => {
        await owner2Page.goto(`/owner/orders/${orderId}`);
        await expect(owner2Page.getByText('無權限操作此訂單')).toBeVisible();
      }
    );
    await apiStep('J2-E4 越權後資料不變：owner E10 仍 UNPAID、E12 []', async () => {
      const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
      expect(pays[0].status).toBe('UNPAID');
      const subs = unwrap(await orderApi.listSubmissions(request, owner, orderId, P), 'E12');
      expect(subs).toEqual([]);
      return { e10: pays, e12: subs };
    });
    await owner2Page.context().close();

    // ---- J2-11 飼主上傳憑證 ----
    const e11Calls = trackApiCalls(
      page,
      'POST',
      `/api/orders/${orderId}/payments/${P}/submissions`
    );
    let X = '';
    await step(
      'J2-11 飼主上傳憑證（後五碼 12345、約 200 KB PNG）：待核對、憑證列出現、訂單仍待付款',
      page,
      async () => {
        const block = page.getByTestId(`payment-block-${P}`);
        await block.getByTestId('proof-disclaimer-checkbox').check();
        await block.getByTestId('proof-last5-input').fill('12345');
        await block.getByTestId('proof-file-input').setInputFiles(pngUpload());
        await block.getByTestId('proof-submit-btn').click();
        await expect(block.getByTestId('proof-submit-btn')).toHaveCount(0);
        await expect(block.getByTestId('payment-status')).toHaveText('待核對');
        await expect.poll(() => e11Calls.length).toBe(1);
        X = (await callBody<{ submissionId: string }>(e11Calls[0])).submissionId;
        const item = block.getByTestId(`submission-history-item-${X}`);
        await expect(item).toContainText('12345');
        await expect(item).toContainText('待核對');
        await expect(page.getByTestId('order-status-badge')).toHaveText('待付款');
        return { submissionId: X };
      }
    );
    await step('J2-11 reload 後撤回鈕消失、顯示無法撤回說明', page, async () => {
      await page.reload();
      await expect(page.getByTestId('order-status-badge')).toHaveText('待付款');
      await expect(page.getByTestId('owner-order-detail-btn-withdraw')).toHaveCount(0);
      await expect(page.getByTestId('owner-order-detail-withdraw-blocked-message')).toHaveText(
        '已上傳付款憑證，無法撤回；如需取消請與保母聯繫'
      );
    });
    await apiStep(
      'J2-11 頁面發出的 E11 恰 1 次（multipart、key）；E10 SUBMITTED、E12 1 筆、E2 不可撤回',
      async () => {
        const call = await expectSingleCall(e11Calls, 'E11', 201);
        expect(call.idempotencyKey).toBeTruthy();
        const res = await callBody<Record<string, unknown>>(call);
        expect(res).toMatchObject({ submissionId: X, paymentId: P, paymentStatus: 'SUBMITTED' });
        expect(res.submittedAt).toBeTruthy();
        expect(res).not.toHaveProperty('url');
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays[0]).toMatchObject({ status: 'SUBMITTED', currentSubmissionId: X });
        const subs = unwrap(await orderApi.listSubmissions(request, owner, orderId, P), 'E12');
        expect(subs).toHaveLength(1);
        expect(subs[0]).toMatchObject({ status: 'SUBMITTED', lastFive: '12345' });
        expect(subs[0].disclaimerAgreedAt).toBeTruthy();
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.status).toBe('PENDING_PAYMENT');
        expect(d.allowedActions ?? []).not.toContain('WITHDRAW');
        return { response: res, e10: pays, e12: subs, allowedActions: d.allowedActions };
      }
    );

    await apiStep(
      'J2-12 inspect：PAYMENT_PROOF_SUBMITTED log 與通知（Email 應寄）；保母通知連結',
      async () => {
        const ins = await awaitEmailSuppressed(request, orderId, ['PAYMENT_PROOF_SUBMITTED']);
        const logs = ins.orderLogs.filter((l) => l.actionType === 'PAYMENT_PROOF_SUBMITTED');
        expect(logs).toHaveLength(1);
        expect(logs[0].operatorRole).toBe('OWNER');
        expect(logs[0].payload).toMatchObject({
          paymentId: P,
          purpose: 'INITIAL',
          submissionId: X,
          lastFive: '12345'
        });
        const n = ins.notifications.filter((x) => x.type === 'PAYMENT_PROOF_SUBMITTED');
        expect(n).toHaveLength(1);
        expect(n[0]).toMatchObject({
          recipientUserId: sitterId,
          recipientRole: 'SITTER',
          mandatory: false,
          emailStatus: 'SUPPRESSED_TEST'
        });
        const noti = await awaitNotification(request, sitter.account, {
          type: 'PAYMENT_PROOF_SUBMITTED',
          role: 'SITTER',
          predicate: (x) => x.linkPath.includes(orderId)
        });
        expect(noti.linkPath).toBe(`/sitter/orders/${orderId}`);
        return { logs, notifications: n, sitterNotification: noti };
      }
    );

    await apiStep(
      'J2-E5 已上傳後 owner E8、sitter E9 → 409 PAYMENT_ALREADY_SUBMITTED，資料不變',
      async () => {
        const e8 = await orderApi.withdrawOrder(request, owner, orderId, {
          expectedStatus: 'PENDING_PAYMENT'
        });
        expectApiError(e8, 409, 'PAYMENT_ALREADY_SUBMITTED');
        const e9 = await orderApi.sitterCancelOrder(request, sitter.account, orderId, '臨時有事');
        expectApiError(e9, 409, 'PAYMENT_ALREADY_SUBMITTED');
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.status).toBe('PENDING_PAYMENT');
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays[0].status).toBe('SUBMITTED');
        const ins = await inspectOrder(request, orderId);
        expect(ins.fulfill.visits.every((v) => v.status === 'PENDING')).toBe(true);
        for (const t of ['ORDER_WITHDRAWN', 'ORDER_CANCELLED_BY_SITTER']) {
          expect(countLogs(ins, t)).toBe(0);
        }
        expect(
          ins.notifications.filter((n) =>
            /^(BOOKING_WITHDRAWN|SITTER_CANCELLED)/.test(n.type ?? '')
          )
        ).toHaveLength(0);
        return { e8: statusAndCode(e8), e9: statusAndCode(e9) };
      }
    );

    await apiStep('J2-E6 owner E14、sitterB E14 → 皆 403 FORBIDDEN，仍 SUBMITTED', async () => {
      const a = await orderApi.verifyPayment(request, owner, orderId, P, X);
      expectApiError(a, 403, 'FORBIDDEN');
      const b = await orderApi.verifyPayment(request, sitterB.account, orderId, P, X);
      expectApiError(b, 403, 'FORBIDDEN');
      const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
      expect(pays[0].status).toBe('SUBMITTED');
      expect(countLogs(await inspectOrder(request, orderId), 'PAYMENT_VERIFIED')).toBe(0);
      return { owner: statusAndCode(a), sitterB: statusAndCode(b) };
    });

    // ---- J2-13 保母檢視憑證 ----
    await step(
      'J2-13 保母訂單頁：付款 $ 2,000、憑證圖載入、可確認 / 駁回、取消鈕不出現並提示先核對',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${orderId}`);
        const block = sitterPage.getByTestId(`payment-block-${P}`);
        await expect(block.getByTestId('payment-amount')).toHaveText(money(2000));
        await expect(block.getByTestId(`submission-history-item-${X}`)).toContainText('12345');
        await block
          .getByTestId(`submission-history-image-${X}`)
          .getByRole('button', { name: '檢視憑證' })
          .click();
        await expect(
          block.getByTestId(`submission-history-image-${X}`).locator('img')
        ).toBeVisible();
        await expect(block.getByTestId('btn-verify-payment')).toBeEnabled();
        await expect(block.getByTestId('btn-reject-payment')).toBeEnabled();
        await expect(sitterPage.getByTestId('sitter-order-detail-btn-cancel')).toHaveCount(0);
        await expect(sitterPage.getByTestId('sitter-order-cancel-blocked-message')).toHaveText(
          '飼主已上傳付款憑證，請先核對或駁回'
        );
        await expect(sitterPage.getByTestId('sitter-order-cancel-blocked-link')).toBeVisible();
      }
    );
    await expectSignedPaymentProof(
      sitterPage.getByTestId(`payment-block-${P}`),
      X,
      'J2-13 憑證 <img> 為私有物件簽名網址、naturalWidth > 0、去 query 403'
    );
    await apiStep(
      'J2-13 E13 簽名網址（storage.googleapis.com、payment-proofs/、X-Goog-Expires=300）；去 query 403；E10 / E2 動作',
      async () => {
        const r = unwrap(await orderApi.getProofUrl(request, sitter.account, orderId, P, X), 'E13');
        const url = new URL(r.url);
        expect(url.host).toBe('storage.googleapis.com');
        expect(url.pathname).toContain('payment-proofs/');
        expect(url.searchParams.get('X-Goog-Expires')).toBe('300');
        expect(r.expiresAt).toBeTruthy();
        const unsigned = await request.get(`${url.origin}${url.pathname}`);
        expect(unsigned.status()).toBe(403);
        const pays = unwrap(await orderApi.listPayments(request, sitter.account, orderId), 'E10');
        expect(pays[0].allowedActions).toEqual(expect.arrayContaining(['VERIFY', 'REJECT']));
        const d = unwrap(await orderApi.getOrderDetail(request, sitter.account, orderId), 'E2');
        expect(d.allowedActions ?? []).not.toContain('SITTER_CANCEL');
        return {
          proofUrl: {
            host: url.host,
            path: url.pathname,
            expires: url.searchParams.get('X-Goog-Expires')
          },
          expiresAt: r.expiresAt,
          unsignedStatus: unsigned.status(),
          paymentActions: pays[0].allowedActions,
          orderActions: d.allowedActions
        };
      }
    );

    // ---- J2-14 保母確認 ----
    const e14Calls = trackApiCalls(
      sitterPage,
      'POST',
      `/api/orders/${orderId}/payments/${P}/verify`
    );
    const navBeforeVerify = sitterNav.count;
    await step(
      'J2-14 點確認收款：付款 / 憑證已確認、訂單已確認、按鈕消失、不 reload',
      sitterPage,
      async () => {
        const block = sitterPage.getByTestId(`payment-block-${P}`);
        await block.getByTestId('btn-verify-payment').click();
        await expect(block.getByTestId('payment-status')).toHaveText('已確認');
        await expect(block.getByTestId(`submission-history-item-${X}`)).toContainText('已確認');
        await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('已確認');
        await expect(block.getByTestId('btn-verify-payment')).toHaveCount(0);
        await expect(block.getByTestId('btn-reject-payment')).toHaveCount(0);
        expect(sitterNav.count - navBeforeVerify).toBe(0);
      }
    );
    await apiStep(
      'J2-14 頁面發出的 E14 恰 1 次（key、body）；E10 VERIFIED、E12 ACCEPTED',
      async () => {
        const call = await expectSingleCall(e14Calls, 'E14', 200);
        expect(call.idempotencyKey).toBeTruthy();
        expect(call.requestBody).toEqual({ submissionId: X });
        const res = await callBody<Record<string, unknown>>(call);
        expect(res).toEqual({ paymentId: P, paymentStatus: 'VERIFIED', orderStatus: 'CONFIRMED' });
        const pays = unwrap(await orderApi.listPayments(request, sitter.account, orderId), 'E10');
        expect(pays[0].status).toBe('VERIFIED');
        expect(pays[0].verifiedAt).toBeTruthy();
        const subs = unwrap(
          await orderApi.listSubmissions(request, sitter.account, orderId, P),
          'E12'
        );
        expect(subs[0].status).toBe('ACCEPTED');
        expect(subs[0].verifiedAt).toBe(subs[0].reviewedAt);
        return { response: res, e10: pays, e12: subs };
      }
    );

    await apiStep(
      'J2-15 inspect：PAYMENT_VERIFIED（transitions）、ORDER_ACTIVATED ×2（Email 應寄）；雙方通知；列表分頁',
      async () => {
        const ins = await awaitEmailSuppressed(request, orderId, ['ORDER_ACTIVATED']);
        const v = ins.orderLogs.filter((l) => l.actionType === 'PAYMENT_VERIFIED');
        expect(v).toHaveLength(1);
        expect(v[0].operatorRole).toBe('SITTER');
        expect(v[0].payload).toMatchObject({ purpose: 'INITIAL', submissionId: X, amount: 2000 });
        expect(v[0].payload?.confirmedAt).toBeTruthy();
        expect(countTransitions(v[0], 'PAYMENT', 'SUBMITTED', 'VERIFIED')).toBe(1);
        expect(countTransitions(v[0], 'SUBMISSION', 'SUBMITTED', 'ACCEPTED')).toBe(1);
        expect(countTransitions(v[0], 'ORDER', 'PENDING_PAYMENT', 'CONFIRMED')).toBe(1);
        const act = ins.notifications.filter((n) => n.type === 'ORDER_ACTIVATED');
        expect(act).toHaveLength(2);
        expect(act.map((n) => n.recipientUserId).sort()).toEqual([owner.userId, sitterId].sort());
        expect(act.every((n) => !n.mandatory && n.emailStatus === 'SUPPRESSED_TEST')).toBe(true);
        expect(ins.payments[0].status).toBe('VERIFIED');
        expect(ins.payments[0].verifiedAt).toBeTruthy();
        const no = await awaitNotification(request, owner, {
          type: 'ORDER_ACTIVATED',
          role: 'OWNER',
          predicate: (n) => n.linkPath.includes(orderId)
        });
        const ns = await awaitNotification(request, sitter.account, {
          type: 'ORDER_ACTIVATED',
          role: 'SITTER',
          predicate: (n) => n.linkPath.includes(orderId)
        });
        expect(`${no.title}${no.content}`).toContain('訂單啟動成功');
        expect(`${ns.title}${ns.content}`).toContain('訂單啟動成功');
        for (const acc of [owner, sitter.account]) {
          const active = unwrap(
            await orderApi.listOrders(request, acc, { tab: 'ACTIVE' }),
            'E3/E4'
          );
          expect(active.content.map((c) => c.orderId)).toContain(orderId);
          const ev = unwrap(
            await orderApi.listOrders(request, acc, { tab: 'EVALUATING' }),
            'E3/E4'
          );
          expect(ev.content.map((c) => c.orderId)).not.toContain(orderId);
        }
        return { paymentVerified: v[0], orderActivated: act, ownerNoti: no, sitterNoti: ns };
      }
    );

    await step(
      'J2-16 飼主頁：已確認、無撤回 / 上傳、有申請變更、無查看進行中變更',
      page,
      async () => {
        await page.goto(`/owner/orders/${orderId}`);
        await expect(page.getByTestId('order-status-badge')).toHaveText('已確認');
        await expect(page.getByTestId('owner-order-detail-btn-withdraw')).toHaveCount(0);
        await expect(page.getByTestId('owner-order-detail-withdraw-blocked-message')).toHaveCount(
          0
        );
        await expect(page.getByTestId('proof-submit-btn')).toHaveCount(0);
        await expect(page.getByTestId('owner-order-detail-btn-modify')).toBeVisible();
        await expect(page.getByTestId('owner-order-detail-btn-open-modification')).toHaveCount(0);
      }
    );
    await apiStep(
      'J2-16 owner E8、sitter E9 → 409 ORDER_STATE_CONFLICT（CONFIRMED）；E2 可申請變更',
      async () => {
        const e8 = await orderApi.withdrawOrder(request, owner, orderId, {
          expectedStatus: 'CONFIRMED'
        });
        expectApiError(e8, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'CONFIRMED' });
        const e9 = await orderApi.sitterCancelOrder(request, sitter.account, orderId, '臨時有事');
        expectApiError(e9, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'CONFIRMED' });
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.status).toBe('CONFIRMED');
        expect(d.allowedActions).toContain('REQUEST_MODIFICATION');
        expect(d.allowedActions ?? []).not.toContain('WITHDRAW');
        return { e8: e8.error, e9: e9.error, allowedActions: d.allowedActions };
      }
    );
    await step('J2-16 保母頁：取消鈕不出現', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${orderId}`);
      await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('已確認');
      await expect(sitterPage.getByTestId('sitter-order-detail-btn-cancel')).toHaveCount(0);
    });

    await apiStep(
      'J2-17 旅程總斷言：4 筆業務 log、通知計數、CONFIRMED 2000、3 個 PENDING 行程',
      async () => {
        const ins = await inspectOrder(request, orderId);
        const logs = businessLogs(ins);
        expect(logs.map((l) => l.actionType)).toEqual([
          'ORDER_CREATED',
          'ORDER_QUOTED',
          'PAYMENT_PROOF_SUBMITTED',
          'PAYMENT_VERIFIED'
        ]);
        expect(logs.map((l) => l.operatorRole)).toEqual(['OWNER', 'SITTER', 'OWNER', 'SITTER']);
        const counts = Object.fromEntries(
          [...new Set(ins.notifications.map((n) => n.type ?? ''))].map((t) => [
            t,
            countNotifications(ins, t)
          ])
        );
        expect(counts).toEqual({
          NEW_BOOKING_REQUEST: 1,
          QUOTE_SENT: 1,
          PAYMENT_PROOF_SUBMITTED: 1,
          ORDER_ACTIVATED: 2
        });
        expect(ins.status).toBe('CONFIRMED');
        expect(ins.totalAmount).toBe(2000);
        expect(ins.fulfill.visits).toHaveLength(3);
        expect(ins.fulfill.visits.every((v) => v.status === 'PENDING')).toBe(true);
        return { logs, notificationCounts: counts };
      }
    );

    await sitterPage.context().close();
    await ownerContext.close();
  });

  test('§2.2 分支 R：保母駁回 → 飼主重新上傳 → 保母確認', async ({ request, browser }) => {
    const p = await apiStep('前置：provision sitter / owner', () => setupParties(request));
    guardTaipeiMidnight(p.serverTime);
    const { sitter, owner } = p;
    const {
      orderId,
      paymentId: P,
      submissionId: X
    } = await apiStep('前置：apiSubmitted(sitter, "11111")', () =>
      apiSubmitted(request, p, sitter, '11111')
    );

    const sitterPage = await openBrowserAs(browser, sitter.account);
    const e15Calls = trackApiCalls(
      sitterPage,
      'POST',
      `/api/orders/${orderId}/payments/${P}/reject`
    );
    await step(
      'J2-21 保母駁回「金額不符」：無逾期確認框、憑證顯示已駁回、付款回到待付款',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${orderId}`);
        const block = sitterPage.getByTestId(`payment-block-${P}`);
        await block.getByTestId('btn-reject-payment').click();
        await expect(sitterPage.getByTestId('reject-overdue-dialog')).toHaveCount(0);
        await block.getByTestId('reject-reason-input').fill('金額不符');
        await block.getByTestId('reject-submit-btn').click();
        await expect(block.getByTestId(`submission-history-item-${X}`)).toContainText(
          '已駁回：金額不符'
        );
        await expect(block.getByTestId('payment-status')).toHaveText('待付款');
      }
    );
    await step('J2-21 reload 後出現取消鈕、無「請先核對」提示', sitterPage, async () => {
      await sitterPage.reload();
      await expect(sitterPage.getByTestId('sitter-order-detail-btn-cancel')).toBeVisible();
      await expect(sitterPage.getByTestId('sitter-order-cancel-blocked-message')).toHaveCount(0);
    });
    await apiStep(
      'J2-21 頁面發出的 E15 恰 1 次（key、body）；E12 駁回紀錄；E2 可 SITTER_CANCEL',
      async () => {
        const call = await expectSingleCall(e15Calls, 'E15', 200);
        expect(call.idempotencyKey).toBeTruthy();
        expect(call.requestBody).toEqual({ submissionId: X, reason: '金額不符' });
        const res = await callBody<Record<string, unknown>>(call);
        expect(res).toEqual({
          paymentId: P,
          paymentStatus: 'UNPAID',
          submissionId: X,
          submissionStatus: 'REJECTED'
        });
        const subs = unwrap(
          await orderApi.listSubmissions(request, sitter.account, orderId, P),
          'E12'
        );
        const x = subs.find((s) => s.submissionId === X);
        expect(x?.rejectReason).toBe('金額不符');
        expect(x?.reviewedAt).toBeTruthy();
        expect(x).not.toHaveProperty('verifiedAt');
        const d = unwrap(await orderApi.getOrderDetail(request, sitter.account, orderId), 'E2');
        expect(d.status).toBe('PENDING_PAYMENT');
        expect(d.allowedActions).toContain('SITTER_CANCEL');
        return { response: res, e12: subs, allowedActions: d.allowedActions };
      }
    );

    await apiStep(
      'J2-22 inspect：PAYMENT_REJECTED log 與通知（mandatory、Email 應寄）；飼主通知含原因',
      async () => {
        const ins = await awaitEmailSuppressed(request, orderId, ['PAYMENT_REJECTED']);
        const logs = ins.orderLogs.filter((l) => l.actionType === 'PAYMENT_REJECTED');
        expect(logs).toHaveLength(1);
        expect(logs[0].operatorRole).toBe('SITTER');
        expect(logs[0].payload).toMatchObject({
          submissionId: X,
          reason: '金額不符',
          afterDueAt: false
        });
        const n = ins.notifications.filter((x) => x.type === 'PAYMENT_REJECTED');
        expect(n).toHaveLength(1);
        expect(n[0]).toMatchObject({
          recipientUserId: owner.userId,
          mandatory: true,
          emailStatus: 'SUPPRESSED_TEST'
        });
        const noti = await awaitNotification(request, owner, {
          type: 'PAYMENT_REJECTED',
          role: 'OWNER',
          predicate: (x) => x.linkPath.includes(orderId)
        });
        expect(noti.content).toContain('金額不符');
        return { logs, notifications: n, ownerNotification: noti };
      }
    );

    const ownerPage = await openBrowserAs(browser, owner);
    const e11Calls = trackApiCalls(
      ownerPage,
      'POST',
      `/api/orders/${orderId}/payments/${P}/submissions`
    );
    let Y = '';
    await step('J2-23 送出前：上傳表單重新出現、X 顯示已駁回', ownerPage, async () => {
      await ownerPage.goto(`/owner/orders/${orderId}`);
      const block = ownerPage.getByTestId(`payment-block-${P}`);
      await expect(block.getByTestId('proof-submit-btn')).toBeVisible();
      await expect(block.getByTestId(`submission-history-item-${X}`)).toContainText(
        '已駁回：金額不符'
      );
    });
    await step(
      'J2-23 重新上傳（67890）：憑證列由新到舊 Y（待核對）、X（已駁回）',
      ownerPage,
      async () => {
        const block = ownerPage.getByTestId(`payment-block-${P}`);
        await block.getByTestId('proof-disclaimer-checkbox').check();
        await block.getByTestId('proof-last5-input').fill('67890');
        await block.getByTestId('proof-file-input').setInputFiles(pngUpload());
        await block.getByTestId('proof-submit-btn').click();
        await expect(block.getByTestId('payment-status')).toHaveText('待核對');
        await expect.poll(() => e11Calls.length).toBe(1);
        Y = (await callBody<{ submissionId: string }>(e11Calls[0])).submissionId;
        await expect(block.getByTestId(`submission-history-item-${Y}`)).toContainText('待核對');
        const items = block.locator('[data-testid^="submission-history-item-"]');
        await expect(items).toHaveCount(2);
        const order = await items.evaluateAll((els) =>
          els.map((e) => e.getAttribute('data-testid'))
        );
        expect(order).toEqual([`submission-history-item-${Y}`, `submission-history-item-${X}`]);
        return { submissionIds: [Y, X] };
      }
    );
    await apiStep(
      'J2-23 頁面 E11 恰 1 次 → 201；E12 倒序 [Y, X]；E10 SUBMITTED、current=Y',
      async () => {
        const call = await expectSingleCall(e11Calls, 'E11', 201);
        expect(call.idempotencyKey).toBeTruthy();
        const subs = unwrap(await orderApi.listSubmissions(request, owner, orderId, P), 'E12');
        expect(subs.map((s) => s.submissionId)).toEqual([Y, X]);
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays[0]).toMatchObject({ status: 'SUBMITTED', currentSubmissionId: Y });
        return { e12: subs, e10: pays };
      }
    );

    const e14Calls = trackApiCalls(
      sitterPage,
      'POST',
      `/api/orders/${orderId}/payments/${P}/verify`
    );
    await step('J2-24 保母檢視 Y 憑證後確認：訂單已確認', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${orderId}`);
      const block = sitterPage.getByTestId(`payment-block-${P}`);
      await block
        .getByTestId(`submission-history-image-${Y}`)
        .getByRole('button', { name: '檢視憑證' })
        .click();
      await expect
        .poll(() =>
          block
            .getByTestId(`submission-history-image-${Y}`)
            .locator('img')
            .evaluate(
              (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0
            )
        )
        .toBe(true);
      await block.getByTestId('btn-verify-payment').click();
      await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('已確認');
    });
    await apiStep(
      'J2-24 E14 body Y → CONFIRMED；E12 Y ACCEPTED、X 仍 REJECTED；log 序列與 ORDER_ACTIVATED ×2',
      async () => {
        const call = await expectSingleCall(e14Calls, 'E14', 200);
        expect(call.requestBody).toEqual({ submissionId: Y });
        const res = await callBody<{ orderStatus: string }>(call);
        expect(res.orderStatus).toBe('CONFIRMED');
        const subs = unwrap(await orderApi.listSubmissions(request, owner, orderId, P), 'E12');
        expect(subs.find((s) => s.submissionId === Y)?.status).toBe('ACCEPTED');
        expect(subs.find((s) => s.submissionId === X)).toMatchObject({
          status: 'REJECTED',
          rejectReason: '金額不符'
        });
        const ins = await awaitInspect(
          request,
          orderId,
          (i) => countNotifications(i, 'ORDER_ACTIVATED') >= 2
        );
        const logs = businessLogs(ins);
        expect(logs.map((l) => l.actionType)).toEqual([
          'ORDER_CREATED',
          'ORDER_QUOTED',
          'PAYMENT_PROOF_SUBMITTED',
          'PAYMENT_REJECTED',
          'PAYMENT_PROOF_SUBMITTED',
          'PAYMENT_VERIFIED'
        ]);
        expect(logs[logs.length - 1].payload).toMatchObject({ submissionId: Y });
        expect(countNotifications(ins, 'ORDER_ACTIVATED')).toBe(2);
        return { response: res, e12: subs, logs: logs.map((l) => l.actionType) };
      }
    );

    await sitterPage.context().close();
    await ownerPage.context().close();
  });

  test('§2.3 分支 W：報價後付款前飼主撤回（O6）', async ({ request, browser }) => {
    const p = await apiStep('前置：provision sitter / owner / owner2', () =>
      setupParties(request, { owner2: true })
    );
    guardTaipeiMidnight(p.serverTime);
    const { sitter, owner } = p;
    const owner2 = p.owner2!;
    const { orderId, paymentId: P } = await apiStep('前置：apiQuoted(sitter)', () =>
      apiQuoted(request, p, sitter)
    );

    await apiStep(
      'J2-E7 owner2 E8 → 403 FORBIDDEN；sitter（SITTER）E8 → 403 ROLE_MISMATCH；資料不變',
      async () => {
        const a = await orderApi.withdrawOrder(request, owner2, orderId, {
          expectedStatus: 'PENDING_PAYMENT'
        });
        expectApiError(a, 403, 'FORBIDDEN');
        const b = await orderApi.withdrawOrder(request, sitter.account, orderId, {
          expectedStatus: 'PENDING_PAYMENT'
        });
        expectApiError(b, 403, 'ROLE_MISMATCH');
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.status).toBe('PENDING_PAYMENT');
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays[0].status).toBe('UNPAID');
        return { owner2: statusAndCode(a), sitter: statusAndCode(b) };
      }
    );

    const ownerPage = await openBrowserAs(browser, owner);
    const e8Calls = trackApiCalls(ownerPage, 'POST', `/api/orders/${orderId}/withdraw`);
    await step('J2-31 撤回前可見報價明細與付款區塊', ownerPage, async () => {
      await ownerPage.goto(`/owner/orders/${orderId}`);
      await expect(ownerPage.getByTestId('owner-order-detail-quote-breakdown')).toBeVisible();
      await expect(ownerPage.getByTestId(`payment-block-${P}`)).toBeVisible();
    });
    await step(
      'J2-31 撤回「改日期重下」：已取消、付款已作廢、撤回與上傳消失',
      ownerPage,
      async () => {
        await ownerPage.getByTestId('owner-order-detail-btn-withdraw').click();
        await ownerPage.getByTestId('owner-order-withdraw-input-reason').fill('改日期重下');
        await ownerPage.getByTestId('owner-order-withdraw-btn-confirm').click();
        await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已取消');
        await expect(
          ownerPage.getByTestId(`payment-block-${P}`).getByTestId('payment-status')
        ).toHaveText('已作廢');
        await expect(ownerPage.getByTestId('owner-order-detail-btn-withdraw')).toHaveCount(0);
        await expect(ownerPage.getByTestId('proof-submit-btn')).toHaveCount(0);
      }
    );
    await apiStep('J2-31 頁面發出的 E8 恰 1 次（key、body）→ 200 CANCELLED / OWNER', async () => {
      const call = await expectSingleCall(e8Calls, 'E8', 200);
      expect(call.idempotencyKey).toBeTruthy();
      expect(call.requestBody).toEqual({ expectedStatus: 'PENDING_PAYMENT', reason: '改日期重下' });
      const res = await callBody<Record<string, unknown>>(call);
      expect(res).toEqual({ orderId, status: 'CANCELLED', cancelledBy: 'OWNER' });
      return { request: call.requestBody, response: res };
    });

    await apiStep(
      'J2-32 E2 cancellation、行程全取消；E10 VOID；inspect ORDER_WITHDRAWN（transitions）與通知',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.status).toBe('CANCELLED');
        expect(d.cancellation).toMatchObject({
          cancelledBy: 'OWNER',
          reasonCode: 'OWNER_WITHDRAWN',
          reason: '改日期重下'
        });
        expect(d.cancellation?.cancelledAt).toBeTruthy();
        // SD-ORDER E2：visits[] 只列有效行程，不含 CANCELLED；3 筆取消改由 inspect 證明
        expect(d.visits ?? []).toEqual([]);
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays[0].status).toBe('VOID');
        expect(pays[0].voidedAt).toBeTruthy();
        const ins = await awaitInspect(
          request,
          orderId,
          (i) =>
            countNotifications(i, 'BOOKING_WITHDRAWN') > 0 &&
            countNotifications(i, 'BOOKING_WITHDRAWN_SELF') > 0
        );
        const w = ins.orderLogs.filter((l) => l.actionType === 'ORDER_WITHDRAWN');
        expect(w).toHaveLength(1);
        expect(w[0].operatorRole).toBe('OWNER');
        expect(w[0].payload).toMatchObject({ fromStatus: 'PENDING_PAYMENT', reason: '改日期重下' });
        expect(countTransitions(w[0], 'ORDER', 'PENDING_PAYMENT', 'CANCELLED')).toBe(1);
        expect(countTransitions(w[0], 'PAYMENT', 'UNPAID', 'VOID')).toBe(1);
        expect(countTransitions(w[0], 'VISIT', 'PENDING', 'CANCELLED')).toBe(3);
        expect(ins.fulfill.visits).toHaveLength(3);
        expect(ins.fulfill.visits.every((v) => v.status === 'CANCELLED')).toBe(true);
        expect(ins.payments[0].voidedAt).toBeTruthy();
        const bw = ins.notifications.filter((n) => n.type === 'BOOKING_WITHDRAWN');
        const bws = ins.notifications.filter((n) => n.type === 'BOOKING_WITHDRAWN_SELF');
        expect(bw).toHaveLength(1);
        expect(bws).toHaveLength(1);
        expect(bw[0]).toMatchObject({ recipientUserId: sitter.account.userId, mandatory: false });
        expect(bws[0]).toMatchObject({ recipientUserId: owner.userId, mandatory: false });
        const noti = await awaitNotification(request, sitter.account, {
          type: 'BOOKING_WITHDRAWN',
          role: 'SITTER',
          predicate: (n) => n.linkPath.includes(orderId)
        });
        expect(noti.title).toBe('飼主已撤回預約');
        expect(noti.content).toContain(`（${p.F}）`);
        expect(noti.content).toContain('原因：改日期重下');
        return {
          e2: d,
          e10: pays,
          withdrawn: w[0],
          inspectVisits: ins.fulfill.visits,
          notifications: [...bw, ...bws],
          sitterNoti: noti
        };
      }
    );

    const sitterPage = await openBrowserAs(browser, sitter.account);
    await step('J2-33 保母列表：歷史分頁有 {O}、評估中沒有', sitterPage, async () => {
      await sitterPage.goto('/sitter/orders');
      await sitterPage.getByTestId('sitter-orders-tab-history').click();
      await expect(sitterPage.getByTestId(`sitter-order-card-${orderId}`)).toBeVisible();
      await sitterPage.getByTestId('sitter-orders-tab-evaluating').click();
      await expect(sitterPage.getByTestId('sitter-orders-tab-evaluating')).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await expect(sitterPage.getByTestId(`sitter-order-card-${orderId}`)).toHaveCount(0);
    });
    await step('J2-33 保母訂單頁：無報價 / 取消 / 確認收款', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${orderId}`);
      await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('已取消');
      for (const id of [
        'sitter-order-eval-btn-quote-original',
        'sitter-order-detail-btn-cancel',
        'btn-verify-payment'
      ]) {
        await expect(sitterPage.getByTestId(id)).toHaveCount(0);
      }
    });
    await apiStep(
      'J2-33 E4 分頁；E9 → 409（CANCELLED）；E11 → 409 PAYMENT_STATE_CONFLICT（VOID）；無新 log',
      async () => {
        const hist = unwrap(
          await orderApi.listOrders(request, sitter.account, { tab: 'HISTORY' }),
          'E4'
        );
        expect(hist.content.map((c) => c.orderId)).toContain(orderId);
        const ev = unwrap(
          await orderApi.listOrders(request, sitter.account, { tab: 'EVALUATING' }),
          'E4'
        );
        expect(ev.content.map((c) => c.orderId)).not.toContain(orderId);
        const e9 = await orderApi.sitterCancelOrder(request, sitter.account, orderId, '臨時有事');
        expectApiError(e9, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'CANCELLED' });
        const e11 = await orderApi.submitPaymentProof(request, owner, orderId, P, {
          lastFive: '12345',
          file: pngUpload()
        });
        expectApiError(e11, 409, 'PAYMENT_STATE_CONFLICT', { currentStatus: 'VOID' });
        const subs = unwrap(await orderApi.listSubmissions(request, owner, orderId, P), 'E12');
        expect(subs).toEqual([]);
        const ins = await inspectOrder(request, orderId);
        expect(countLogs(ins, 'PAYMENT_PROOF_SUBMITTED')).toBe(0);
        expect(countLogs(ins, 'ORDER_CANCELLED_BY_SITTER')).toBe(0);
        return { e9: e9.error, e11: e11.error, e12: subs };
      }
    );

    await sitterPage.context().close();
    await ownerPage.context().close();
  });

  test('§2.4 分支 D：保母婉拒（O3 SITTER）', async ({ request, browser }) => {
    const p = await apiStep('前置：provision sitter / sitterB / owner', () =>
      setupParties(request, { sitterB: true })
    );
    guardTaipeiMidnight(p.serverTime);
    const { sitter, owner } = p;
    const sitterB = p.sitterB!;
    const { orderId } = await apiStep('前置：apiPending(sitter)', () =>
      apiPending(request, p, sitter)
    );

    await apiStep('J2-E8 sitterB E7 → 403 FORBIDDEN；仍 PENDING、無婉拒 log / 通知', async () => {
      const r = await orderApi.declineOrder(request, sitterB.account, orderId, '檔期已滿');
      expectApiError(r, 403, 'FORBIDDEN');
      const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
      expect(d.status).toBe('PENDING');
      const ins = await inspectOrder(request, orderId);
      expect(countLogs(ins, 'ORDER_REJECTED')).toBe(0);
      expect(
        ins.notifications.filter((n) => (n.type ?? '').startsWith('BOOKING_DECLINED'))
      ).toHaveLength(0);
      return statusAndCode(r);
    });

    const sitterPage = await openBrowserAs(browser, sitter.account);
    const e7Calls = trackApiCalls(sitterPage, 'POST', `/api/orders/${orderId}/decline`);
    await step(
      'J2-41 開婉拒對話框：快速原因 1–4、提示文字；空白時確認停用；快速帶入「檔期已滿」可編輯',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${orderId}`);
        await sitterPage.getByTestId('sitter-order-eval-btn-decline').click();
        const input = sitterPage.getByTestId('sitter-order-decline-input-reason');
        await expect(input).toBeVisible();
        const labels = ['檔期已滿', '超出服務範圍', '無法照顧此類毛孩', '其他'];
        for (const [i, l] of labels.entries()) {
          await expect(
            sitterPage.getByTestId(`sitter-order-decline-btn-quick-reason-${i + 1}`)
          ).toHaveText(l);
        }
        await expect(sitterPage.getByText('婉拒後飼主將收到通知，含您填寫的原因')).toBeVisible();
        await expect(sitterPage.getByTestId('sitter-order-decline-btn-confirm')).toBeDisabled();
        await sitterPage.getByTestId('sitter-order-decline-btn-quick-reason-1').click();
        await expect(input).toHaveValue('檔期已滿');
        await expect(input).toBeEditable();
        expect(e7Calls).toHaveLength(0);
        return { e7Requests: e7Calls.length };
      }
    );
    await step('J2-42 確認婉拒：對話框改顯示轉介入口；不轉介，關閉對話框', sitterPage, async () => {
      await sitterPage.getByTestId('sitter-order-decline-btn-confirm').click();
      await expect(sitterPage.getByTestId('sitter-order-decline-btn-referral')).toHaveText(
        '轉介信任圈夥伴'
      );
      await sitterPage.getByRole('button', { name: '關閉' }).click();
      await expect(sitterPage.getByTestId('sitter-order-decline-btn-referral')).toHaveCount(0);
    });
    await apiStep('J2-42 頁面發出的 E7 恰 1 次（key、body）→ 200 CANCELLED / SITTER', async () => {
      const call = await expectSingleCall(e7Calls, 'E7', 200);
      expect(call.idempotencyKey).toBeTruthy();
      expect(call.requestBody).toEqual({ reason: '檔期已滿' });
      const res = await callBody<Record<string, unknown>>(call);
      expect(res).toEqual({ orderId, status: 'CANCELLED', cancelledBy: 'SITTER' });
      return { request: call.requestBody, response: res };
    });

    await apiStep(
      'J2-43 E2 cancellation、行程取消、無 payment；inspect ORDER_REJECTED 與雙方通知',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.status).toBe('CANCELLED');
        expect(d.cancellation).toMatchObject({
          cancelledBy: 'SITTER',
          reasonCode: 'SITTER_DECLINED',
          reason: '檔期已滿'
        });
        // SD-ORDER E2：visits[] 只列有效行程，不含 CANCELLED；3 筆取消改由 inspect 證明
        expect(d.visits ?? []).toEqual([]);
        expect(d.payments ?? []).toEqual([]);
        expect(
          unwrap(await orderApi.listPayments(request, sitter.account, orderId), 'E10')
        ).toEqual([]);
        const ins = await awaitInspect(
          request,
          orderId,
          (i) =>
            countNotifications(i, 'BOOKING_DECLINED') > 0 &&
            countNotifications(i, 'BOOKING_DECLINED_SELF') > 0
        );
        const r = ins.orderLogs.filter((l) => l.actionType === 'ORDER_REJECTED');
        expect(r).toHaveLength(1);
        expect(r[0].operatorRole).toBe('SITTER');
        expect(r[0].payload).toMatchObject({ reason: '檔期已滿' });
        expect(countTransitions(r[0], 'ORDER', 'PENDING', 'CANCELLED')).toBe(1);
        expect(countTransitions(r[0], 'VISIT', 'PENDING', 'CANCELLED')).toBe(3);
        expect(ins.fulfill.visits).toHaveLength(3);
        expect(ins.fulfill.visits.every((v) => v.status === 'CANCELLED')).toBe(true);
        const bd = ins.notifications.filter((n) => n.type === 'BOOKING_DECLINED');
        const bds = ins.notifications.filter((n) => n.type === 'BOOKING_DECLINED_SELF');
        expect(bd).toHaveLength(1);
        expect(bds).toHaveLength(1);
        expect(bd[0]).toMatchObject({ recipientUserId: owner.userId, mandatory: false });
        expect(bds[0]).toMatchObject({ recipientUserId: sitter.account.userId, mandatory: false });
        const no = await awaitNotification(request, owner, {
          type: 'BOOKING_DECLINED',
          role: 'OWNER',
          predicate: (n) => n.linkPath.includes(orderId)
        });
        expect(no.content).toContain('預約已婉拒');
        expect(no.content).toContain('檔期已滿');
        expect(no.linkPath).toBe(`/owner/orders/${orderId}`);
        const ns = await awaitNotification(request, sitter.account, {
          type: 'BOOKING_DECLINED_SELF',
          role: 'SITTER',
          predicate: (n) => n.linkPath.includes(orderId)
        });
        expect(ns.content).toContain('您已婉拒 旅程飼主 的預約');
        return {
          e2: d,
          rejected: r[0],
          inspectVisits: ins.fulfill.visits,
          ownerNoti: no,
          sitterNoti: ns
        };
      }
    );

    const ownerPage = await openBrowserAs(browser, owner);
    await step(
      'J2-44 飼主頁：已取消、「保母已婉拒此預約」含原因、無撤回與付款區塊',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${orderId}`);
        await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已取消');
        const result = ownerPage.getByTestId('owner-order-detail-cancel-result');
        await expect(result).toContainText('保母已婉拒此預約');
        await expect(result).toContainText('檔期已滿');
        await expect(ownerPage.getByTestId('owner-order-detail-btn-withdraw')).toHaveCount(0);
        await expect(ownerPage.locator('[data-testid^="payment-block-"]')).toHaveCount(0);
      }
    );
    await apiStep(
      'J2-44 owner E8 → 409 ORDER_STATE_CONFLICT（CANCELLED）；cancelledBy 仍 SITTER',
      async () => {
        const r = await orderApi.withdrawOrder(request, owner, orderId, {
          expectedStatus: 'PENDING'
        });
        expectApiError(r, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'CANCELLED' });
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.cancellation?.cancelledBy).toBe('SITTER');
        return { e8: r.error, cancellation: d.cancellation };
      }
    );

    await step('J2-45 保母歷史分頁點進訂單：無報價 / 婉拒 / 轉介', sitterPage, async () => {
      await sitterPage.goto('/sitter/orders');
      await sitterPage.getByTestId('sitter-orders-tab-history').click();
      await sitterPage.getByTestId(`sitter-order-card-${orderId}`).click();
      await expect(sitterPage).toHaveURL((u) => u.pathname === `/sitter/orders/${orderId}`);
      await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('已取消');
      for (const id of [
        'sitter-order-eval-btn-quote-original',
        'sitter-order-eval-btn-quote-adjust',
        'sitter-order-eval-btn-decline',
        'sitter-order-decline-btn-referral'
      ]) {
        await expect(sitterPage.getByTestId(id)).toHaveCount(0);
      }
    });
    await apiStep(
      'J2-45 E4 分頁；E2 不含 DECLINE / QUOTE；E6 → 409（CANCELLED）；無 ORDER_QUOTED',
      async () => {
        const hist = unwrap(
          await orderApi.listOrders(request, sitter.account, { tab: 'HISTORY' }),
          'E4'
        );
        expect(hist.content.map((c) => c.orderId)).toContain(orderId);
        const ev = unwrap(
          await orderApi.listOrders(request, sitter.account, { tab: 'EVALUATING' }),
          'E4'
        );
        expect(ev.content.map((c) => c.orderId)).not.toContain(orderId);
        const d: OrderDetail = unwrap(
          await orderApi.getOrderDetail(request, sitter.account, orderId),
          'E2'
        );
        expect(d.allowedActions ?? []).not.toContain('DECLINE');
        expect(d.allowedActions ?? []).not.toContain('QUOTE');
        const e6 = await orderApi.quoteOrder(request, sitter.account, orderId, {
          expectedAmount: 1800
        });
        expectApiError(e6, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'CANCELLED' });
        const ins: OrderInspection = await inspectOrder(request, orderId);
        expect(countLogs(ins, 'ORDER_QUOTED')).toBe(0);
        return { allowedActions: d.allowedActions, e6: e6.error };
      }
    );

    await sitterPage.context().close();
    await ownerPage.context().close();
  });

  // TS-JOURNEY-02 §2.5 / §5-1：收款帳號 API、「收款帳號頁」路由與 testid 屬 SD-SUPPLY（尚未撰寫），
  // TS 明定 SD-SUPPLY 核准前以 test.fixme 保留（J2-51–J2-54）。
  test.fixme('§2.5 分支 A：收款帳號未設定 → 設定 → 報價（J2-51–J2-54，待 SD-SUPPLY 核准）', async () => {});
});
