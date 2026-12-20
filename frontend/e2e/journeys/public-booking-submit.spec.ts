import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import type {
  BookingContext,
  BookingQuestion,
  CreateOrderRequest,
  CreateOrderResponse
} from '../../src/api/orderApi';
import { step, apiStep } from '../support/evidence';
import {
  type TestAccount,
  type TrackedCall,
  DEFAULT_PAYOUT_ACCOUNT,
  daysFromNow,
  expectCalls,
  guardTaipeiMidnight,
  money,
  newRunId,
  openBrowserAs,
  orderApi,
  ownerSetup,
  pickBookingDate,
  pollUntil,
  provisionAndLogin,
  rawApi,
  responseBodyOf,
  serverDate,
  sitterSetup,
  trackApiCalls,
  unwrap
} from './helpers';

/**
 * TS-005 §2.3 事前問卷與送出預約（journey，打真後端；Approved 2026-12-20）。
 * 本檔目前只放 PB-96 ~ PB-98（§5-10：預約頁 409 QUESTIONNAIRE_CHANGED 處理屬 SD-ORDER R1 交付，不受 §2.4 R2 閘門影響）。
 * §2.3 其餘步驟（PB-56 ~ PB-95）尚未自動化；其中可在 mock 下驗證的畫面行為已在 e2e/public-booking.spec.ts。
 *
 * 時序（§5-8）：保母端新增題目一律在「飼主頁 E31 已回應」之後、「點送出」之前完成並等到回應，
 * 且點送出前確認頁面沒有重抓 E31（否則頁面已讀到新題目，會變成一般需填流程而不是 409）。
 */

const QN_TEXT = '貓咪每天吃幾餐？';
const QN_ANSWER = '每天餵兩次';
const QO_TEXT = '有其他想告訴保母的事嗎？';
const QUESTIONNAIRE_CHANGED_TEXT = '保母的問卷已更新，請確認後再送出';

interface SubmitParties {
  /** T-add / T-add2：同 S-base，questions=[] */
  sitter: TestAccount;
  p1: string;
  /** owner-O */
  owner: TestAccount;
  pets: Record<string, string>;
  serverTime: string;
}

/** §1 `T-add` / `T-add2`（同 `S-base`、questions=[]）與 `owner-O` */
async function provisionParties(
  request: APIRequestContext,
  sitterAlias: 't-add' | 't-add2'
): Promise<SubmitParties> {
  const runId = newRunId();
  const sitter = await provisionAndLogin(request, {
    alias: sitterAlias,
    roles: ['SITTER'],
    displayName: sitterAlias === 't-add' ? '新增必填題保母' : '新增非必填題保母',
    runId
  });
  const owner = await provisionAndLogin(request, {
    alias: 'owner-o',
    roles: ['OWNER'],
    displayName: '飼主 O',
    runId
  });
  const setup = await sitterSetup(request, {
    userId: sitter.userId,
    tier: 'PRO',
    kycStatus: 'VERIFIED',
    suspended: false,
    profileVisible: true,
    subscriptionExpiresAt: daysFromNow(30),
    payoutAccount: DEFAULT_PAYOUT_ACCOUNT,
    plans: [
      { key: 'P1', title: '到府貓咪照護', unitPrice: 500, petTypes: ['CAT'], active: true },
      { key: 'P2', title: '到府狗狗照護', unitPrice: 800, petTypes: ['DOG'], active: true }
    ],
    questions: [],
    emailPreferences: { ORDER_AFFAIR: true }
  });
  const ownerSet = await ownerSetup(request, {
    userId: owner.userId,
    pets: [
      { key: 'A', name: '貓 A', type: 'CAT' },
      { key: 'B', name: '貓 B', type: 'CAT' },
      { key: 'C', name: '狗 C', type: 'DOG' },
      { key: 'D', name: '貓 D', type: 'CAT', deleted: true }
    ],
    favoriteSitterIds: [],
    emailPreferences: { ORDER_AFFAIR: true }
  });
  const ctx = unwrap(await orderApi.getBookingContext(request, sitter.userId, owner), 'E31');
  return {
    sitter,
    p1: setup.plans.P1,
    owner,
    pets: ownerSet.pets,
    serverTime: ctx.serverTime
  };
}

/** 「無新訂單」的查法（§0）：owner E3 與保母 E4 `tab=EVALUATING` 的 totalElements */
async function evaluatingCounts(request: APIRequestContext, p: SubmitParties) {
  const ownerList = unwrap(
    await orderApi.listOrders(request, p.owner, { tab: 'EVALUATING' }),
    'E3 owner EVALUATING'
  );
  const sitterList = unwrap(
    await orderApi.listOrders(request, p.sitter, { tab: 'EVALUATING' }),
    'E4 sitter EVALUATING'
  );
  return { owner: ownerList.totalElements, sitter: sitterList.totalElements };
}

/** 保母以問卷管理（PRD-004 現行 `POST /api/sitter/questions`，§5-1）新增 1 題啟用中的簡答，回 questionId */
async function sitterAddInputQuestion(
  request: APIRequestContext,
  sitter: TestAccount,
  questionText: string,
  required: boolean
) {
  const res = await rawApi(request, sitter, 'POST', '/api/sitter/questions', {
    questionText,
    answerType: 'INPUT',
    options: [],
    required
  });
  const body = unwrap(res, '問卷管理新增題目') as { data?: { id?: string } };
  const questionId = body.data?.id ?? '';
  expect(questionId, '新增題目回應應含 id').toBeTruthy();
  return { status: res.status, questionId, response: body };
}

/** 開啟 /booking/{sitter}，等頁面 E31 回應後選 P1、D+4（每日 1 次、毛孩維持預設全勾） */
async function openAndPickP1(page: Page, p: SubmitParties, e31Calls: TrackedCall[], d4: string) {
  await page.goto(`/booking/${p.sitter.userId}`);
  await expectCalls(e31Calls, 1, '頁面 E31');
  const ctx = await responseBodyOf<BookingContext>(e31Calls[0]);
  await page.getByTestId(`public-booking-plan-card-${p.p1}-btn-add`).click();
  await expect(page.getByTestId('public-booking-group-0')).toBeVisible();
  await pickBookingDate(page, 0, d4);
  await expect(page.getByTestId('public-booking-estimate-amount')).toHaveText(money(500));
  await expect(page.getByTestId(`public-booking-group-0-pet-checkbox-${p.pets.A}`)).toBeChecked();
  await expect(page.locator('[data-testid^="public-booking-question-"]')).toHaveCount(0);
  await expect(page.getByTestId('public-booking-btn-submit')).toBeEnabled();
  return ctx;
}

const answersOf = (call: TrackedCall) => (call.requestBody as CreateOrderRequest).answers;

test.describe('TS-005 §2.3 事前問卷與送出預約（送單前保母新增題目）', { tag: '@journey' }, () => {
  test.setTimeout(240_000);

  test('PB-96 / PB-97：開頁時無題目、送單前保母新增必填簡答 → 409 渲染問卷、補答後 201', async ({
    browser,
    request
  }) => {
    const p = await provisionParties(request, 't-add');
    guardTaipeiMidnight(p.serverTime);
    const d4 = serverDate(p, 4);
    const page = await openBrowserAs(browser, p.owner);
    const e31Calls = trackApiCalls(page, 'GET', `/api/sitters/${p.sitter.userId}/booking-context`);
    const e1Calls = trackApiCalls(page, 'POST', '/api/orders');

    const ctx = await step(
      'PB-96 開啟 /booking/{T-add}，選 P1、D+4：不出現問卷、試算 $ 500',
      page,
      async () => {
        const c = await openAndPickP1(page, p, e31Calls, d4);
        return {
          d4,
          e31: { bookability: c.bookability, questionnaire: c.questionnaire }
        };
      }
    );

    await apiStep(
      'PB-96 開頁時 E31（owner-O token）：questionnaire.required=false、exemptReason=NO_ACTIVE_QUESTIONS',
      async () => {
        expect(ctx.e31.bookability).toBe('BOOKABLE');
        expect(ctx.e31.questionnaire?.required).toBe(false);
        expect(ctx.e31.questionnaire?.exemptReason).toBe('NO_ACTIVE_QUESTIONS');
        expect(ctx.e31.questionnaire?.questions ?? []).toEqual([]);
        return ctx;
      }
    );

    const before = await apiStep('PB-96 送出前：owner E3 / 保母 E4 評估中筆數', () =>
      evaluatingCounts(request, p)
    );

    // §5-8：E31 已回應（上方 expectCalls）後才由保母新增題目，並等到回應再點送出
    const qn = await apiStep(
      'PB-96 T-add 以問卷管理新增 1 題啟用中的必填簡答 Qn（頁面 E31 回應之後、送出之前）',
      () => sitterAddInputQuestion(request, p.sitter, QN_TEXT, true)
    );

    await step(
      'PB-96 點送出：顯示「保母的問卷已更新，請確認後再送出」、出現必填 Qn、未答時送出停用',
      page,
      async () => {
        // 頁面在送出前沒有重抓 E31（否則已讀到 Qn，不是本情境）
        expect(e31Calls, '點送出前頁面 E31 仍只有開頁那 1 次').toHaveLength(1);
        await expect(page.locator('[data-testid^="public-booking-question-"]')).toHaveCount(0);
        await page.getByTestId('public-booking-btn-submit').click();
        await expect(page.getByText(QUESTIONNAIRE_CHANGED_TEXT)).toBeVisible();
        const question = page.getByTestId(`public-booking-question-${qn.questionId}`);
        await expect(question).toBeVisible();
        await expect(question).toContainText(QN_TEXT);
        await expect(question).toContainText('必填');
        await expect(page.locator('[data-testid^="public-booking-question-"]')).toHaveCount(1);
        await expect(page.getByTestId('public-booking-btn-submit')).toBeDisabled();
        await expect(page).toHaveURL((u) => u.pathname === `/booking/${p.sitter.userId}`);
      }
    );

    await step('PB-96 停留 3 秒：頁面不再自動送出（E1 仍只有 1 次）', page, async () => {
      await expectCalls(e1Calls, 1, '頁面 E1');
      // 觀察視窗 3 秒：期間出現第 2 次 E1 即失敗（TS「停留 3 秒內頁面不再自動送出」）
      const autoResubmit = await page
        .waitForRequest(
          (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/orders',
          {
            timeout: 3000
          }
        )
        .then(() => true)
        .catch(() => false);
      expect(autoResubmit, '409 後 3 秒內不得自動重送 E1').toBe(false);
      expect(e1Calls).toHaveLength(1);
      await expect(page.getByTestId(`public-booking-question-${qn.questionId}`)).toBeVisible();
      await expect(page.getByTestId('public-booking-btn-submit')).toBeDisabled();
      return { e1Count: e1Calls.length, observedMs: 3000 };
    });

    const first = await apiStep(
      'PB-96 頁面 E1 恰 1 次、body 無 answers → 409 QUESTIONNAIRE_CHANGED、payload.questions=[Qn]；無新訂單',
      async () => {
        const call = e1Calls[0];
        expect(call.status).toBe(409);
        const answers = answersOf(call);
        expect(answers === undefined || answers.length === 0, 'body 無 answers 或為空陣列').toBe(
          true
        );
        expect(call.idempotencyKey).toBeTruthy();
        const res = await responseBodyOf<{
          code?: string;
          payload?: { questions?: BookingQuestion[] };
        }>(call);
        expect(res.code).toBe('QUESTIONNAIRE_CHANGED');
        const questions = res.payload?.questions ?? [];
        expect(questions).toHaveLength(1);
        expect(questions[0]).toMatchObject({
          questionId: qn.questionId,
          text: QN_TEXT,
          type: 'INPUT',
          required: true
        });
        const after = await evaluatingCounts(request, p);
        expect(after).toEqual(before);
        return {
          request: call.requestBody,
          idempotencyKey: call.idempotencyKey,
          response: res,
          evaluatingBefore: before,
          evaluatingAfter: after
        };
      }
    );

    let orderId = '';
    await step(
      'PB-97 Qn 填「每天餵兩次」後點送出：導向 /owner/orders/{orderId}',
      page,
      async () => {
        await page
          .getByTestId(`public-booking-question-${qn.questionId}`)
          .getByRole('textbox')
          .fill(QN_ANSWER);
        await expect(page.getByTestId('public-booking-btn-submit')).toBeEnabled();
        await page.getByTestId('public-booking-btn-submit').click();
        await expect(page).toHaveURL(/\/owner\/orders\/[^/]+$/);
        orderId = new URL(page.url()).pathname.split('/').pop() ?? '';
        await expect(page.getByTestId('order-status-badge')).toHaveText('待評估');
        return { orderId };
      }
    );

    await apiStep(
      'PB-97 頁面第 2 次 E1：answers 含 Qn、key 與第 1 次不同 → 201 COMPLETED；E2 無免填原因；E5 answers = [Qn]',
      async () => {
        const [, call] = await expectCalls(e1Calls, 2, '頁面 E1');
        expect(call.status).toBe(201);
        expect(answersOf(call)).toEqual([{ questionId: qn.questionId, value: QN_ANSWER }]);
        expect(call.idempotencyKey).toBeTruthy();
        expect(call.idempotencyKey).not.toBe(first.idempotencyKey);
        const res = await responseBodyOf<CreateOrderResponse>(call);
        expect(res).toMatchObject({
          orderId,
          status: 'PENDING',
          baseAmount: 500,
          questionnaireStatus: 'COMPLETED'
        });
        const detail = unwrap(await orderApi.getOrderDetail(request, p.owner, orderId), 'E2');
        expect(detail.questionnaireStatus).toBe('COMPLETED');
        expect(detail).not.toHaveProperty('questionnaireExemptReason');
        // 跨身分讀（保母讀飼主剛建的單）用 poll
        const evaluation = (
          await pollUntil(
            () => orderApi.getEvaluation(request, p.sitter, orderId),
            (r) => r.ok
          )
        ).body;
        const answers = evaluation.questionnaire?.answers ?? [];
        expect(answers).toHaveLength(1);
        expect(answers[0]).toMatchObject({
          questionId: qn.questionId,
          questionType: 'INPUT',
          answer: QN_ANSWER
        });
        return {
          request: call.requestBody,
          idempotencyKeys: { first: first.idempotencyKey, second: call.idempotencyKey },
          response: res,
          e2: {
            questionnaireStatus: detail.questionnaireStatus,
            questionnaireExemptReason: detail.questionnaireExemptReason
          },
          e5Questionnaire: evaluation.questionnaire
        };
      }
    );
  });

  test('PB-98：送單前保母新增非必填簡答 → 不回 409，直接 201、答案為空', async ({
    browser,
    request
  }) => {
    const p = await provisionParties(request, 't-add2');
    guardTaipeiMidnight(p.serverTime);
    const d4 = serverDate(p, 4);
    const page = await openBrowserAs(browser, p.owner);
    const e31Calls = trackApiCalls(page, 'GET', `/api/sitters/${p.sitter.userId}/booking-context`);
    const e1Calls = trackApiCalls(page, 'POST', '/api/orders');

    await step(
      'PB-98 開啟 /booking/{T-add2}，選 P1、D+4：不出現問卷、試算 $ 500',
      page,
      async () => {
        const c = await openAndPickP1(page, p, e31Calls, d4);
        expect(c.questionnaire?.required).toBe(false);
        expect(c.questionnaire?.exemptReason).toBe('NO_ACTIVE_QUESTIONS');
        return { d4, e31: { bookability: c.bookability, questionnaire: c.questionnaire } };
      }
    );

    // §5-8：E31 已回應後才新增題目，等到回應再點送出
    const qo = await apiStep(
      'PB-98 T-add2 以問卷管理新增 1 題啟用中的非必填簡答 Qo（頁面 E31 回應之後、送出之前）',
      () => sitterAddInputQuestion(request, p.sitter, QO_TEXT, false)
    );

    let orderId = '';
    await step('PB-98 點送出：不出現「保母的問卷已更新」，直接導向訂單詳情', page, async () => {
      expect(e31Calls, '點送出前頁面 E31 仍只有開頁那 1 次').toHaveLength(1);
      await page.getByTestId('public-booking-btn-submit').click();
      await expect(page).toHaveURL(/\/owner\/orders\/[^/]+$/);
      orderId = new URL(page.url()).pathname.split('/').pop() ?? '';
      await expect(page.getByTestId('order-status-badge')).toHaveText('待評估');
      await expect(page.getByText(QUESTIONNAIRE_CHANGED_TEXT)).toHaveCount(0);
      return { orderId };
    });

    await apiStep(
      'PB-98 頁面 E1 恰 1 次、無 answers → 201 COMPLETED；E2 無免填原因；E5 answers = [Qo 空答案]',
      async () => {
        const [call] = await expectCalls(e1Calls, 1, '頁面 E1');
        expect(call.status).toBe(201);
        const answers = answersOf(call);
        expect(answers === undefined || answers.length === 0, 'body 無 answers 或為空陣列').toBe(
          true
        );
        const res = await responseBodyOf<CreateOrderResponse>(call);
        expect(res).toMatchObject({ orderId, status: 'PENDING', questionnaireStatus: 'COMPLETED' });
        const detail = unwrap(await orderApi.getOrderDetail(request, p.owner, orderId), 'E2');
        expect(detail.questionnaireStatus).toBe('COMPLETED');
        expect(detail).not.toHaveProperty('questionnaireExemptReason');
        const evaluation = (
          await pollUntil(
            () => orderApi.getEvaluation(request, p.sitter, orderId),
            (r) => r.ok
          )
        ).body;
        const e5Answers = evaluation.questionnaire?.answers ?? [];
        expect(e5Answers).toHaveLength(1);
        expect(e5Answers[0].questionId).toBe(qo.questionId);
        // 空答案：null 欄位不輸出（§0），也接受空字串 / 空陣列
        const a = e5Answers[0].answer;
        expect(
          a === undefined || a === null || a === '' || (Array.isArray(a) && a.length === 0),
          `Qo 答案應為空，實際 ${JSON.stringify(a)}`
        ).toBe(true);
        return {
          request: call.requestBody,
          idempotencyKey: call.idempotencyKey,
          response: res,
          e2: {
            questionnaireStatus: detail.questionnaireStatus,
            questionnaireExemptReason: detail.questionnaireExemptReason
          },
          e5Questionnaire: evaluation.questionnaire
        };
      }
    );
  });
});
