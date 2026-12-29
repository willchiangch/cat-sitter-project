import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import type { ModificationAddItem, PaymentView, SubmissionItem } from '../../src/api/orderApi';
import { step, apiStep } from '../support/evidence';
import { addDaysYmd, taipeiDate } from '../support/orderFixtures';
import {
  type ApiResult,
  type CronResult,
  type JourneyParties,
  type OrderInspection,
  type TestAccount,
  type TrackedCall,
  awaitEmailSuppressed,
  awaitInspect,
  awaitNotification,
  awaitOrderStatus,
  bootstrapParties,
  businessLogs,
  countLogs,
  countNotifications,
  expectApiError,
  expectSingleCall,
  fulfillApi,
  guardTaipeiMidnight,
  inspectOrder,
  money,
  newIdempotencyKey,
  newRunId,
  openBrowserAs,
  orderApi,
  pngUpload,
  pollUntil,
  provisionAndLogin,
  runCron,
  shiftOrderTime,
  sitterSetup,
  tpe,
  trackApiCalls,
  unwrap,
  findAdminTask
} from './helpers';

/**
 * TS-JOURNEY-04：訂單變更協商全流程（Approved 2026-11-22）。打真後端（CI = 正式站）。
 * T1 主線 + 退款分支（J4-01–J4-21，同一張單接續）、T2 逾時分支（J4-22–J4-26）、T3 爭議分支（J4-27–J4-33）；
 * §3 J4-E01–E10 依 TS 註明的時機插入。
 */

const H = 3600_000;
const SLACK_MS = 1000;

interface J4Parties extends JourneyParties {
  P: string;
  M1: string;
  M2: string;
  D: string;
}

interface J4Order {
  orderId: string;
  V1: string;
  V2: string;
  V3: string;
  initialPaymentId: string;
}

/** §1 owner（M1、M2）+ sitter（PRO、方案 P 500 CAT 無區間、defaultTasks 餵乾糧 / 換貓砂、無題目） */
async function setupJ4(request: APIRequestContext): Promise<J4Parties> {
  const parties = await bootstrapParties(request, {
    runId: newRunId(),
    sitterName: '保母J4',
    ownerName: '飼主J4',
    sitter: {
      plans: [
        {
          key: 'P',
          title: '到府照護',
          unitPrice: 500,
          petTypes: ['CAT'],
          active: true,
          defaultTasks: ['餵乾糧', '換貓砂']
        }
      ],
      questions: []
    },
    owner: {
      pets: [
        { key: 'M1', name: '咪一', type: 'CAT' },
        { key: 'M2', name: '咪二', type: 'CAT' }
      ]
    }
  });
  return {
    ...parties,
    P: parties.plans.P,
    M1: parties.pets.M1,
    M2: parties.pets.M2,
    D: taipeiDate(parties.serverTime)
  };
}

/** §1 order：E1（D+3..D+5、M1+M2、1500）→ E6 原價 → E11（12345、PNG）→ E14；F1 依 serviceDate 取 V1–V3 */
async function mkOrder(request: APIRequestContext, p: J4Parties): Promise<J4Order> {
  const { owner, sitter } = p;
  const created = unwrap(
    await orderApi.createOrder(request, owner, {
      sitterId: sitter.userId,
      groups: [
        {
          planId: p.P,
          dates: [addDaysYmd(p.D, 3), addDaysYmd(p.D, 4), addDaysYmd(p.D, 5)],
          dailyCount: 1,
          petIds: [p.M1, p.M2]
        }
      ],
      expectedAmount: 1500
    }),
    'E1'
  );
  const orderId = created.orderId;
  await awaitOrderStatus(request, sitter, orderId, ['PENDING']);
  const q = unwrap(
    await orderApi.quoteOrder(request, sitter, orderId, { expectedAmount: 1500 }),
    'E6'
  );
  const paymentId = q.payment?.paymentId ?? '';
  await awaitOrderStatus(request, owner, orderId, ['PENDING_PAYMENT']);
  const sub = unwrap(
    await orderApi.submitPaymentProof(request, owner, orderId, paymentId, {
      lastFive: '12345',
      file: pngUpload()
    }),
    'E11'
  );
  unwrap(
    await orderApi.verifyPayment(request, sitter, orderId, paymentId, sub.submissionId),
    'E14'
  );
  const d = await awaitOrderStatus(request, owner, orderId, ['CONFIRMED']);
  expect(d.quote?.totalAmount).toBe(1500);
  expect(d.netPaid).toBe(1500);
  const visits = [
    ...unwrap(await fulfillApi.listVisits(request, owner, orderId), 'F1').visits
  ].sort((a, b) => a.serviceDate.localeCompare(b.serviceDate));
  return {
    orderId,
    V1: visits[0].visitId,
    V2: visits[1].visitId,
    V3: visits[2].visitId,
    initialPaymentId: paymentId
  };
}

const addItem = (p: J4Parties, offset: number): ModificationAddItem => ({
  date: addDaysYmd(p.D, offset),
  planId: p.P,
  dailyCount: 1,
  petIds: [p.M1, p.M2]
});

const serverMs = async (request: APIRequestContext, a: TestAccount, orderId: string) =>
  Date.parse(unwrap(await orderApi.getOrderDetail(request, a, orderId), 'E2').serverTime);

const expectBetween = (iso: string | undefined, lo: number, hi: number, label: string) => {
  const v = Date.parse(iso ?? '');
  expect(v, `${label} ≥ 下界`).toBeGreaterThanOrEqual(lo - SLACK_MS);
  expect(v, `${label} ≤ 上界`).toBeLessThanOrEqual(hi + SLACK_MS);
};

async function callBody<T>(call: TrackedCall): Promise<T> {
  await expect.poll(() => call.responseBody !== undefined).toBe(true);
  return call.responseBody as T;
}

const cronCounts = (r: ApiResult<CronResult>) => ({
  processed: r.body?.processed,
  skipped: r.body?.skipped,
  failed: r.body?.failed
});

const statusAndCode = (r: ApiResult) => ({ status: r.status, code: r.error?.code });

const modPath = (orderId: string, modId: string) => `/orders/${orderId}/modifications/${modId}`;

/** 協商頁上所有動作按鈕 */
const MOD_ACTION_IDS = [
  'modification-btn-accept',
  'modification-btn-reject',
  'modification-btn-withdraw',
  'modification-btn-quote'
];

async function expectNoModActions(page: Page) {
  for (const id of MOD_ACTION_IDS) await expect(page.getByTestId(id)).toHaveCount(0);
}

/** 憑證 <img>：點「檢視憑證」後圖片載入完成 */
async function viewProof(scope: ReturnType<Page['getByTestId']>, submissionId: string) {
  const box = scope.getByTestId(`submission-history-image-${submissionId}`);
  await box.getByRole('button', { name: '檢視憑證' }).click();
  await expect
    .poll(() =>
      box
        .locator('img')
        .evaluate(
          (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0
        )
    )
    .toBe(true);
}

const pick = (p: PaymentView) => ({
  status: p.status,
  amount: p.amount,
  currentSubmissionId: p.currentSubmissionId,
  verifiedAt: p.verifiedAt
});
const pickSub = (s: SubmissionItem) => ({
  submissionId: s.submissionId,
  lastFive: s.lastFive,
  submittedAt: s.submittedAt,
  reviewedAt: s.reviewedAt,
  verifiedAt: s.verifiedAt
});

/** 「同一步驟只斷言本步新增的列」：before / after inspect 的 log 與通知差 */
const logDelta = (before: OrderInspection, after: OrderInspection, t: string) =>
  countLogs(after, t) - countLogs(before, t);
const notiDelta = (before: OrderInspection, after: OrderInspection, t: string) =>
  countNotifications(after, t) - countNotifications(before, t);

test.describe('TS-JOURNEY-04 訂單變更協商全流程', { tag: '@journey' }, () => {
  // T1（主線 + 退款分支同一張單）在正式站實測約 380–430s：E2 單次 2–2.7s × 約 52 次是主要耗時，
  // 加上 SD-NOTIFY 前端每頁多打的 NA4 / kyc summary。420s 已用到 90% 以上（e2e-cycle 20261217 F5
  // J4-21 斷言途中被 test timeout 中斷），放寬到 600s。長期依 TS-JOURNEY-04 §5 把 T1 拆成兩個 test（需先改 TS）。
  test.setTimeout(600_000);

  test('T1 主線（增加行程補款 → SETTLED）+ 退款分支（減少行程退款 → SETTLED）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision owner / sitter（§1）', () => setupJ4(request));
    guardTaipeiMidnight(p.serverTime);
    const { owner, sitter, D } = p;
    const extra = await apiStep('前置：provision ownerB / admin', async () => {
      const runId = newRunId();
      const ownerB = await provisionAndLogin(request, {
        alias: 'ownerb',
        roles: ['OWNER'],
        displayName: '飼主J4B',
        runId
      });
      const admin = await provisionAndLogin(request, {
        alias: 'admin',
        roles: ['ADMIN'],
        displayName: '管理員J4',
        runId
      });
      return { ownerB, admin };
    });
    const o = await apiStep('前置：建 order（CONFIRMED、1500）', () => mkOrder(request, p));
    const { orderId, V1, V2, V3 } = o;
    const S0 = await apiStep('前置：快照 S0（E10 INITIAL、E12 INITIAL）', async () => {
      const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
      const subs = unwrap(
        await orderApi.listSubmissions(request, owner, orderId, o.initialPaymentId),
        'E12'
      );
      return { initial: pick(pays[0]), submissions: subs.map(pickSub) };
    });

    const ownerPage = await openBrowserAs(browser, owner);
    const sitterPage = await openBrowserAs(browser, sitter);

    // ---- J4-01 ----
    await step('J4-01 飼主詳情點申請變更：導向精靈，兩種類型、V1–V3 可勾', ownerPage, async () => {
      await ownerPage.goto(`/owner/orders/${orderId}`);
      await expect(ownerPage.getByTestId('owner-order-detail-btn-open-modification')).toHaveCount(
        0
      );
      await expect(
        ownerPage.locator('[data-testid^="order-detail-quote-modification-"]')
      ).toHaveCount(0);
      await ownerPage.getByTestId('owner-order-detail-btn-modify').click();
      await expect(ownerPage).toHaveURL((u) => u.pathname === `/orders/${orderId}/modify`);
      await expect(ownerPage.getByTestId('order-modify-type-CHANGE')).toBeVisible();
      await expect(ownerPage.getByTestId('order-modify-type-CANCEL_ALL')).toBeVisible();
      for (const v of [V1, V2, V3]) {
        await expect(ownerPage.getByTestId(`order-modify-visit-checkbox-${v}`)).toBeEnabled();
      }
    });
    await apiStep(
      'J4-01 E2 CONFIRMED、可申請變更、無 openModification / adjustments、OWNER 不輸出 SITTER 欄位',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.status).toBe('CONFIRMED');
        expect(d.allowedActions).toContain('REQUEST_MODIFICATION');
        expect(d).not.toHaveProperty('openModification');
        expect(d.quote?.adjustments ?? []).toEqual([]);
        expect(d).not.toHaveProperty('sitterTier');
        expect(d).not.toHaveProperty('modificationPricingMode');
        return d;
      }
    );

    // ---- J4-02 ----
    let ins = await inspectOrder(request, orderId);
    const e17Calls = trackApiCalls(ownerPage, 'POST', `/api/orders/${orderId}/modifications`);
    let t0 = await serverMs(request, owner, orderId);
    let mod = '';
    await step(
      'J4-02 新增一列 D+7 / P / 1 次（毛孩預設全選）、原因「多請一天」送出：導向協商頁，只有撤回',
      ownerPage,
      async () => {
        await ownerPage.getByTestId('order-modify-type-CHANGE').check();
        await ownerPage.getByTestId('order-modify-btn-add-item').click();
        const row = ownerPage.getByTestId('order-modify-add-item-0');
        await expect(row).toBeVisible();
        await ownerPage.getByTestId('order-modify-add-item-0-date').fill(addDaysYmd(D, 7));
        await ownerPage.getByTestId('order-modify-add-item-0-plan').selectOption(p.P);
        await ownerPage.getByTestId('order-modify-add-item-0-daily-count').selectOption('1');
        await expect(
          ownerPage.getByTestId(`order-modify-add-item-0-pet-checkbox-${p.M1}`)
        ).toBeChecked();
        await expect(
          ownerPage.getByTestId(`order-modify-add-item-0-pet-checkbox-${p.M2}`)
        ).toBeChecked();
        await ownerPage.getByTestId('order-modify-input-reason').fill('多請一天');
        await expect(ownerPage.getByTestId('order-modify-btn-submit')).toBeEnabled();
        await ownerPage.getByTestId('order-modify-btn-submit').click();
        await expect(ownerPage).toHaveURL(/\/orders\/[^/]+\/modifications\/[^/]+$/);
        mod = ownerPage.url().split('/').pop() ?? '';
        await expect(ownerPage.getByTestId('modification-btn-withdraw')).toBeVisible();
        for (const id of [
          'modification-btn-accept',
          'modification-btn-reject',
          'modification-btn-quote'
        ]) {
          await expect(ownerPage.getByTestId(id)).toHaveCount(0);
        }
        const e17 = await callBody<{ expiresAt: string }>(
          await expectSingleCall(e17Calls, 'E17', 201)
        );
        await expect(ownerPage.getByTestId('modification-detail-expires-at')).toHaveText(
          tpe(e17.expiresAt)
        );
        return { modificationId: mod };
      }
    );
    let t1 = await serverMs(request, owner, orderId);
    await apiStep(
      'J4-02 頁面 E17 恰一次 201 REQUESTED / OWNER、無金額欄位、expiresAt ∈ [t0+72h, t1+72h]；E19 requestedContent',
      async () => {
        const call = await expectSingleCall(e17Calls, 'E17', 201);
        expect(call.idempotencyKey).toBeTruthy();
        const res = await callBody<Record<string, unknown>>(call);
        expect(res).toMatchObject({
          modificationId: mod,
          status: 'REQUESTED',
          initiatedBy: 'OWNER'
        });
        for (const k of ['systemAmount', 'newTotalAmount', 'diff'])
          expect(res).not.toHaveProperty(k);
        expectBetween(res.expiresAt as string, t0 + 72 * H, t1 + 72 * H, 'expiresAt');
        const m = unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19');
        expect(m.requestedContent?.removeVisitIds ?? []).toEqual([]);
        expect(m.requestedContent?.addItems).toHaveLength(1);
        expect(m.requestedContent?.addItems?.[0]).toMatchObject({
          date: addDaysYmd(D, 7),
          planId: p.P,
          dailyCount: 1
        });
        expect([...(m.requestedContent?.addItems?.[0].petIds ?? [])].sort()).toEqual(
          [p.M1, p.M2].sort()
        );
        return { request: call.requestBody, response: res, e19: m };
      }
    );

    await apiStep(
      'J4-03 E2 openModification REQUESTED、總額 1500；F1 無 D+7；E10 只有 INITIAL；MODIFICATION_REQUESTED log / 通知；保母通知',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.status).toBe('CONFIRMED');
        expect(d.openModification).toEqual({
          modificationId: mod,
          status: 'REQUESTED',
          initiatedBy: 'OWNER'
        });
        expect(d.quote?.totalAmount).toBe(1500);
        const f1 = unwrap(await fulfillApi.listVisits(request, owner, orderId), 'F1').visits;
        expect(f1.map((v) => v.visitId).sort()).toEqual([V1, V2, V3].sort());
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays.map((x) => x.purpose)).toEqual(['INITIAL']);
        const after = await awaitEmailSuppressed(request, orderId, ['MODIFICATION_REQUESTED']);
        expect(logDelta(ins, after, 'MODIFICATION_REQUESTED')).toBe(1);
        const log = after.orderLogs.find((l) => l.actionType === 'MODIFICATION_REQUESTED');
        expect(log).toMatchObject({
          operatorRole: 'OWNER',
          payload: { modificationId: mod, reason: '多請一天' }
        });
        expect(notiDelta(ins, after, 'MODIFICATION_REQUESTED')).toBe(1);
        expect(after.notifications.find((n) => n.type === 'MODIFICATION_REQUESTED')).toMatchObject({
          recipientRole: 'SITTER',
          mandatory: false,
          emailStatus: 'SUPPRESSED_TEST'
        });
        const n = await awaitNotification(request, sitter, {
          type: 'MODIFICATION_REQUESTED',
          role: 'SITTER',
          predicate: (x) => x.linkPath.includes(mod)
        });
        expect(`${n.title}${n.content}`).toContain('飼主提出訂單變更');
        expect(n.linkPath).toBe(modPath(orderId, mod));
        return { openModification: d.openModification, log, notification: n };
      }
    );

    // ---- J4-04 ----
    await step(
      'J4-04 保母詳情點「查看進行中變更」：期望內容、原因、應補款 $ 500、可報價 / 拒絕、加減欄可輸入',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${orderId}`);
        await sitterPage.getByTestId('sitter-order-detail-btn-open-modification').click();
        await expect(sitterPage).toHaveURL((u) => u.pathname === modPath(orderId, mod));
        const page = sitterPage.getByTestId('modification-detail');
        await expect(page).toContainText(addDaysYmd(D, 7));
        await expect(page).toContainText('× 1');
        await expect(page).toContainText('多請一天');
        // TS J4-04（2026-12-05 修訂）：差額取 E33 試算
        await expect(sitterPage.getByTestId('modification-quote-preview-diff')).toContainText(
          `應補款 ${money(500)}`
        );
        await expect(sitterPage.getByTestId('modification-btn-quote')).toBeVisible();
        await expect(sitterPage.getByTestId('modification-btn-reject')).toBeVisible();
        for (const id of [
          'modification-input-surcharge',
          'modification-input-discount',
          'modification-input-adjustment-reason'
        ]) {
          await expect(sitterPage.getByTestId(id)).toBeEditable();
        }
      }
    );
    const e0 = await apiStep(
      'J4-04 E2（SITTER）openModification / PRO / CUSTOM_ALLOWED；E19（SITTER）REQUESTED、[QUOTE, REJECT]',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, sitter, orderId), 'E2');
        expect(d.openModification?.modificationId).toBe(mod);
        expect(d.sitterTier).toBe('PRO');
        expect(d.modificationPricingMode).toBe('CUSTOM_ALLOWED');
        const m = unwrap(await orderApi.getModification(request, sitter, orderId, mod), 'E19');
        expect(m.status).toBe('REQUESTED');
        expect([...(m.allowedActions ?? [])].sort()).toEqual(['QUOTE', 'REJECT']);
        return m.expiresAt ?? '';
      }
    );

    // ---- J4-05 ----
    ins = await inspectOrder(request, orderId);
    const e20Calls = trackApiCalls(
      sitterPage,
      'POST',
      `/api/orders/${orderId}/modifications/${mod}/quote`
    );
    t0 = await serverMs(request, owner, orderId);
    await step(
      'J4-05 加價 300、原因「節日加成」送出報價：動作鈕消失、應補款 $ 800、回應期限',
      sitterPage,
      async () => {
        await sitterPage.getByTestId('modification-input-surcharge').fill('300');
        await sitterPage.getByTestId('modification-input-adjustment-reason').fill('節日加成');
        await expect(sitterPage.getByTestId('modification-btn-quote')).toBeEnabled();
        await sitterPage.getByTestId('modification-btn-quote').click();
        await expect(sitterPage.getByTestId('modification-btn-quote')).toHaveCount(0);
        await expect(sitterPage.getByTestId('modification-btn-reject')).toHaveCount(0);
        await expect(sitterPage.getByTestId('modification-btn-withdraw')).toHaveCount(0);
        await expect(sitterPage.getByTestId('modification-detail-diff')).toContainText(
          `應補款 ${money(800)}`
        );
        await expect(sitterPage.getByTestId('modification-detail-expires-at')).toBeVisible();
      }
    );
    t1 = await serverMs(request, owner, orderId);
    await apiStep(
      'J4-05 頁面 E20 恰一次 200 QUOTED（2000 / 2300 / 1500 / 800）、expiresAt 重算 > e0；E19；MODIFICATION_QUOTED log / 通知',
      async () => {
        const call = await expectSingleCall(e20Calls, 'E20', 200);
        expect(call.idempotencyKey).toBeTruthy();
        const res = await callBody<Record<string, unknown>>(call);
        expect(res).toMatchObject({
          status: 'QUOTED',
          systemAmount: 2000,
          newTotalAmount: 2300,
          netPaid: 1500,
          diff: 800
        });
        expectBetween(res.expiresAt as string, t0 + 72 * H, t1 + 72 * H, 'expiresAt');
        expect(Date.parse(res.expiresAt as string)).toBeGreaterThan(Date.parse(e0));
        const m = unwrap(await orderApi.getModification(request, sitter, orderId, mod), 'E19');
        expect(m).toMatchObject({
          surchargeAmount: 300,
          adjustmentReason: '節日加成',
          allowedActions: []
        });
        const after = await awaitInspect(
          request,
          orderId,
          (i) => notiDelta(ins, i, 'MODIFICATION_QUOTED') >= 1
        );
        expect(logDelta(ins, after, 'MODIFICATION_QUOTED')).toBe(1);
        expect(after.orderLogs.find((l) => l.actionType === 'MODIFICATION_QUOTED')).toMatchObject({
          operatorRole: 'SITTER',
          payload: { newTotalAmount: 2300, diff: 800 }
        });
        expect(notiDelta(ins, after, 'MODIFICATION_QUOTED')).toBe(1);
        expect(
          after.notifications.find((n) => n.type === 'MODIFICATION_QUOTED')?.recipientRole
        ).toBe('OWNER');
        const n = await awaitNotification(request, owner, {
          type: 'MODIFICATION_QUOTED',
          role: 'OWNER',
          predicate: (x) => x.linkPath.includes(mod)
        });
        expect(`${n.title}${n.content}`).toContain('保母已回覆變更報價');
        return { response: res, e19: m, notification: n };
      }
    );

    // ---- J4-06 + E01 / E02 / E07 ----
    await step(
      'J4-06 飼主詳情點「查看進行中變更」：新內容、應補款 $ 800、期限、可同意 / 拒絕 / 撤回',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${orderId}`);
        await ownerPage.getByTestId('owner-order-detail-btn-open-modification').click();
        await expect(ownerPage).toHaveURL((u) => u.pathname === modPath(orderId, mod));
        await expect(ownerPage.getByTestId('modification-detail')).toContainText(addDaysYmd(D, 7));
        await expect(ownerPage.getByTestId('modification-detail-diff')).toContainText(
          `應補款 ${money(800)}`
        );
        await expect(ownerPage.getByTestId('modification-detail-expires-at')).toBeVisible();
        for (const id of [
          'modification-btn-accept',
          'modification-btn-reject',
          'modification-btn-withdraw'
        ]) {
          await expect(ownerPage.getByTestId(id)).toBeVisible();
        }
      }
    );
    await apiStep(
      'J4-06 MODIFICATION_QUOTED 通知連結 = 協商頁；E19（OWNER）[ACCEPT, REJECT, WITHDRAW]',
      async () => {
        const n = await awaitNotification(request, owner, {
          type: 'MODIFICATION_QUOTED',
          role: 'OWNER',
          predicate: (x) => x.linkPath.includes(mod)
        });
        expect(n.linkPath).toBe(modPath(orderId, mod));
        const m = unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19');
        expect([...(m.allowedActions ?? [])].sort()).toEqual(['ACCEPT', 'REJECT', 'WITHDRAW']);
        return { linkPath: n.linkPath, allowedActions: m.allowedActions };
      }
    );
    await apiStep('J4-E01 ownerB E23、E21 → 403 FORBIDDEN；仍 QUOTED、無 SUPPLEMENT', async () => {
      const a = await orderApi.acceptModification(request, extra.ownerB, orderId, mod);
      const b = await orderApi.rejectModification(request, extra.ownerB, orderId, mod);
      for (const r of [a, b]) expectApiError(r, 403, 'FORBIDDEN');
      expect(
        unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19').status
      ).toBe('QUOTED');
      const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
      expect(pays.some((x) => x.purpose === 'SUPPLEMENT')).toBe(false);
      return [statusAndCode(a), statusAndCode(b)];
    });
    await apiStep(
      'J4-E02 sitter（SITTER）、admin 呼叫 E23 → 403 ROLE_MISMATCH；仍 QUOTED',
      async () => {
        const a = await orderApi.acceptModification(request, sitter, orderId, mod);
        const b = await orderApi.acceptModification(request, extra.admin, orderId, mod);
        for (const r of [a, b]) expectApiError(r, 403, 'ROLE_MISMATCH');
        expect(
          unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19').status
        ).toBe('QUOTED');
        return [statusAndCode(a), statusAndCode(b)];
      }
    );
    await apiStep(
      'J4-E07 sitter E21（不想做）、E20（不帶加減）→ 409 MODIFICATION_STATE_CONFLICT；仍 QUOTED 2300',
      async () => {
        const a = await orderApi.rejectModification(request, sitter, orderId, mod, '不想做');
        const m0 = unwrap(await orderApi.getModification(request, sitter, orderId, mod), 'E19');
        const b = await orderApi.quoteModification(request, sitter, orderId, mod, {
          removeVisitIds: m0.requestedContent?.removeVisitIds ?? [],
          addItems: m0.requestedContent?.addItems ?? []
        });
        for (const r of [a, b]) expectApiError(r, 409, 'MODIFICATION_STATE_CONFLICT');
        const m = unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19');
        expect(m).toMatchObject({ status: 'QUOTED', newTotalAmount: 2300 });
        return [a.error, b.error];
      }
    );

    // ---- J4-07 同意 ----
    ins = await inspectOrder(request, orderId);
    const e23Calls = trackApiCalls(
      ownerPage,
      'POST',
      `/api/orders/${orderId}/modifications/${mod}/accept`
    );
    t0 = await serverMs(request, owner, orderId);
    let suppId = '';
    await step(
      'J4-07 點同意變更：動作鈕消失、待補款、出現補款區塊（待付款）',
      ownerPage,
      async () => {
        await ownerPage.getByTestId('modification-btn-accept').click();
        await expect(ownerPage.getByTestId('modification-detail-status')).toHaveText('待補款');
        for (const id of [
          'modification-btn-accept',
          'modification-btn-reject',
          'modification-btn-withdraw'
        ]) {
          await expect(ownerPage.getByTestId(id)).toHaveCount(0);
        }
        const res = await callBody<{ payment: { paymentId: string } }>(
          await expectSingleCall(e23Calls, 'E23', 200)
        );
        suppId = res.payment.paymentId;
        await expect(
          ownerPage.getByTestId(`payment-block-${suppId}`).getByTestId('payment-status')
        ).toHaveText('待付款');
        return { supplementPaymentId: suppId };
      }
    );
    t1 = await serverMs(request, owner, orderId);
    const accepted = await apiStep(
      'J4-07 頁面 E23 恰一次（K_acc）200 AWAITING_SUPPLEMENT；F1 / E2 / E10 / inspect / 通知',
      async () => {
        const call = await expectSingleCall(e23Calls, 'E23', 200);
        expect(call.idempotencyKey).toBeTruthy();
        const res = await callBody<{
          status: string;
          payment: {
            paymentId: string;
            direction: string;
            purpose: string;
            amount: number;
            dueAt: string;
          };
        }>(call);
        expect(res).toMatchObject({
          status: 'AWAITING_SUPPLEMENT',
          netPaid: 1500,
          diff: 800,
          payment: { direction: 'CHARGE', purpose: 'SUPPLEMENT', amount: 800 },
          orderStatus: 'CONFIRMED',
          totalAmount: 1500
        });
        expectBetween(res.payment.dueAt, t0 + 72 * H, t1 + 72 * H, 'payment.dueAt');
        const f1 = unwrap(await fulfillApi.listVisits(request, owner, orderId), 'F1').visits;
        expect(f1.map((v) => v.visitId).sort()).toEqual([V1, V2, V3].sort());
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.quote?.totalAmount).toBe(1500);
        expect(d.openModification?.status).toBe('AWAITING_SUPPLEMENT');
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays.map((x) => x.purpose)).toEqual(['INITIAL', 'SUPPLEMENT']);
        expect(pays[1]).toMatchObject({ paymentId: suppId, status: 'UNPAID' });
        const snap = pays[1].accountSnapshot;
        expect(
          snap?.bankCode && snap.branch && snap.accountNumber && snap.accountName
        ).toBeTruthy();
        const after = await awaitInspect(
          request,
          orderId,
          (i) =>
            notiDelta(ins, i, 'SUPPLEMENT_REQUIRED') >= 1 &&
            notiDelta(ins, i, 'MODIFICATION_ACCEPTED_SUPPLEMENT') >= 1
        );
        expect(after.payments.find((x) => x.paymentId === suppId)).toMatchObject({
          direction: 'CHARGE',
          purpose: 'SUPPLEMENT',
          amount: 800
        });
        expect(logDelta(ins, after, 'MODIFICATION_ACCEPTED')).toBe(1);
        expect(
          after.orderLogs.find((l) => l.actionType === 'MODIFICATION_ACCEPTED')?.payload
        ).toMatchObject({
          branch: 'AWAITING_SUPPLEMENT',
          agreedNetPaid: 1500,
          agreedDiff: 800,
          cancelledVisitIds: [],
          paymentId: suppId
        });
        expect(notiDelta(ins, after, 'SUPPLEMENT_REQUIRED')).toBe(1);
        expect(
          after.notifications.find((n) => n.type === 'SUPPLEMENT_REQUIRED')?.recipientRole
        ).toBe('OWNER');
        expect(notiDelta(ins, after, 'MODIFICATION_ACCEPTED_SUPPLEMENT')).toBe(1);
        expect(
          after.notifications.find((n) => n.type === 'MODIFICATION_ACCEPTED_SUPPLEMENT')
            ?.recipientRole
        ).toBe('SITTER');
        const n = await awaitNotification(request, owner, {
          type: 'SUPPLEMENT_REQUIRED',
          role: 'OWNER',
          predicate: (x) => x.linkPath.includes(orderId)
        });
        expect(n.content).toContain('800');
        expect(n.content).toContain(`請於 ${tpe(res.payment.dueAt)} 前完成`);
        return {
          key: call.idempotencyKey as string,
          response: res,
          dueAt: res.payment.dueAt,
          notification: n
        };
      }
    );

    await apiStep(
      'J4-08 以 K_acc 回放 E23 → 200 同 body、不重複；新 key → 409 MODIFICATION_STATE_CONFLICT',
      async () => {
        const before = await inspectOrder(request, orderId);
        const replay = await orderApi.acceptModification(
          request,
          owner,
          orderId,
          mod,
          accepted.key
        );
        expect(replay.status).toBe(200);
        expect(replay.body).toEqual(accepted.response);
        let pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays.filter((x) => x.purpose === 'SUPPLEMENT')).toHaveLength(1);
        const after = await inspectOrder(request, orderId);
        expect(countLogs(after, 'MODIFICATION_ACCEPTED')).toBe(
          countLogs(before, 'MODIFICATION_ACCEPTED')
        );
        expect(countNotifications(after, 'SUPPLEMENT_REQUIRED')).toBe(
          countNotifications(before, 'SUPPLEMENT_REQUIRED')
        );
        const fresh = await orderApi.acceptModification(request, owner, orderId, mod);
        expectApiError(fresh, 409, 'MODIFICATION_STATE_CONFLICT');
        pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays.filter((x) => x.purpose === 'SUPPLEMENT')).toHaveLength(1);
        return { replay: replay.body, fresh: fresh.error };
      }
    );

    await step(
      'J4-09 協商頁補款區塊：$ 800、期限、帳號快照；無 $ 2,300 應付、無總額、無退款、無確認收款',
      ownerPage,
      async () => {
        const block = ownerPage.getByTestId(`payment-block-${suppId}`);
        await expect(block.getByTestId('payment-amount')).toHaveText(money(800));
        await expect(block.getByTestId('payment-due-at')).toContainText(
          `請於 ${tpe(accepted.dueAt)} 前完成`
        );
        await expect(block.getByTestId('payment-account-snapshot')).toBeVisible();
        await expect(block).not.toContainText(money(2300));
        await expect(ownerPage.getByTestId('order-total-amount')).toHaveCount(0);
        await expect(ownerPage.getByTestId('payment-refund-dispute-link')).toHaveCount(0);
        await expect(ownerPage.getByTestId('btn-verify-payment')).toHaveCount(0);
      }
    );
    await step('J4-09 飼主詳情：沒有申請變更按鈕', ownerPage, async () => {
      await ownerPage.goto(`/owner/orders/${orderId}`);
      await expect(ownerPage.getByTestId('owner-order-detail-btn-open-modification')).toBeVisible();
      await expect(ownerPage.getByTestId('owner-order-detail-btn-modify')).toHaveCount(0);
    });
    await apiStep('J4-09 E2 不含 REQUEST_MODIFICATION', async () => {
      const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
      expect(d.allowedActions ?? []).not.toContain('REQUEST_MODIFICATION');
      return d.allowedActions;
    });
    await apiStep(
      'J4-E09 AWAITING_SUPPLEMENT 時 owner / sitter E17 → 409 MODIFICATION_IN_PROGRESS；E18 仍 1 列',
      async () => {
        const a = await orderApi.initiateModification(request, owner, orderId, {
          type: 'CHANGE',
          addItems: [addItem(p, 8)],
          reason: '測試'
        });
        const b = await orderApi.initiateModification(request, sitter, orderId, {
          type: 'CHANGE',
          removeVisitIds: [V3],
          reason: '測試'
        });
        for (const r of [a, b]) expectApiError(r, 409, 'MODIFICATION_IN_PROGRESS');
        expect(
          unwrap(await orderApi.listModifications(request, owner, orderId), 'E18')
        ).toHaveLength(1);
        return [a.error, b.error];
      }
    );

    // ---- J4-10 補款上傳 ----
    ins = await inspectOrder(request, orderId);
    const e11Calls = trackApiCalls(
      ownerPage,
      'POST',
      `/api/orders/${orderId}/payments/${suppId}/submissions`
    );
    let suppSub = '';
    await step('J4-10 補款區塊上傳憑證（54321）：憑證列出現', ownerPage, async () => {
      await ownerPage.goto(modPath(orderId, mod));
      const block = ownerPage.getByTestId(`payment-block-${suppId}`);
      await block.getByTestId('proof-disclaimer-checkbox').check();
      await block.getByTestId('proof-last5-input').fill('54321');
      await block.getByTestId('proof-file-input').setInputFiles(pngUpload());
      await block.getByTestId('proof-submit-btn').click();
      await expect(block.getByTestId('payment-status')).toHaveText('待核對');
      suppSub = (
        await callBody<{ submissionId: string }>(await expectSingleCall(e11Calls, 'E11', 201))
      ).submissionId;
      await expect(block.getByTestId(`submission-history-item-${suppSub}`)).toContainText('54321');
    });
    await apiStep(
      'J4-10 頁面 E11 恰一次 201 SUBMITTED；E10 補款 SUBMITTED、INITIAL 不變；log / 通知',
      async () => {
        const call = await expectSingleCall(e11Calls, 'E11', 201);
        expect(call.idempotencyKey).toBeTruthy();
        expect((await callBody<{ paymentStatus: string }>(call)).paymentStatus).toBe('SUBMITTED');
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays.find((x) => x.paymentId === suppId)?.status).toBe('SUBMITTED');
        expect(pick(pays[0])).toEqual(S0.initial);
        const after = await awaitInspect(
          request,
          orderId,
          (i) => notiDelta(ins, i, 'PAYMENT_PROOF_SUBMITTED') >= 1
        );
        expect(logDelta(ins, after, 'PAYMENT_PROOF_SUBMITTED')).toBe(1);
        const log = businessLogs(after)
          .filter((l) => l.actionType === 'PAYMENT_PROOF_SUBMITTED')
          .pop();
        expect(log).toMatchObject({
          operatorRole: 'OWNER',
          payload: { purpose: 'SUPPLEMENT', lastFive: '54321' }
        });
        expect(notiDelta(ins, after, 'PAYMENT_PROOF_SUBMITTED')).toBe(1);
        expect(
          after.notifications.filter((n) => n.type === 'PAYMENT_PROOF_SUBMITTED').pop()
            ?.recipientRole
        ).toBe('SITTER');
        return { e10: pays, log };
      }
    );

    // ---- J4-11 保母核對補款 ----
    await apiStep(
      'J4-11 前置：sitter-setup upsert 方案 P defaultTasks = 餵乾糧、換貓砂、梳毛（供 J4-13）',
      () =>
        sitterSetup(request, {
          userId: sitter.userId,
          plans: [{ key: 'P', defaultTasks: ['餵乾糧', '換貓砂', '梳毛'] }]
        })
    );
    await apiStep(
      'J4-E03 補款 SUBMITTED 時 sitter E11、owner E14 → 403 FORBIDDEN；仍 SUBMITTED、1 筆憑證',
      async () => {
        const a = await orderApi.submitPaymentProof(request, sitter, orderId, suppId, {
          lastFive: '11111',
          file: pngUpload()
        });
        const b = await orderApi.verifyPayment(request, owner, orderId, suppId, suppSub);
        for (const r of [a, b]) expectApiError(r, 403, 'FORBIDDEN');
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays.find((x) => x.paymentId === suppId)?.status).toBe('SUBMITTED');
        expect(
          unwrap(await orderApi.listSubmissions(request, owner, orderId, suppId), 'E12')
        ).toHaveLength(1);
        return [statusAndCode(a), statusAndCode(b)];
      }
    );
    ins = await inspectOrder(request, orderId);
    const e14Calls = trackApiCalls(
      sitterPage,
      'POST',
      `/api/orders/${orderId}/payments/${suppId}/verify`
    );
    await step(
      'J4-11 保母協商頁補款區塊：$ 800（非 $ 2,300）、憑證圖載入、54321',
      sitterPage,
      async () => {
        await sitterPage.goto(modPath(orderId, mod));
        const block = sitterPage.getByTestId(`payment-block-${suppId}`);
        await expect(block.getByTestId('payment-amount')).toHaveText(money(800));
        await expect(block.getByTestId(`submission-history-item-${suppSub}`)).toContainText(
          '54321'
        );
        await viewProof(block, suppSub);
      }
    );
    t0 = await serverMs(request, owner, orderId);
    await step(
      'J4-11 點確認收款：變更已生效（已生效、已確認），無動作按鈕',
      sitterPage,
      async () => {
        const block = sitterPage.getByTestId(`payment-block-${suppId}`);
        await block.getByTestId('btn-verify-payment').click();
        await expect(sitterPage.getByTestId('modification-detail-status')).toHaveText('已生效');
        await expect(block.getByTestId('payment-status')).toHaveText('已確認');
        await expect(sitterPage.getByTestId('modification-detail-result-message')).toHaveText(
          '變更已生效'
        );
        await expectNoModActions(sitterPage);
        await expect(sitterPage.getByTestId('btn-verify-payment')).toHaveCount(0);
      }
    );
    t1 = await serverMs(request, owner, orderId);
    await apiStep(
      'J4-11 頁面 E14 恰一次 200 VERIFIED、modification SETTLED、CONFIRMED',
      async () => {
        const call = await expectSingleCall(e14Calls, 'E14', 200);
        expect(call.idempotencyKey).toBeTruthy();
        const res = await callBody<Record<string, unknown>>(call);
        expect(res).toMatchObject({
          paymentStatus: 'VERIFIED',
          modification: { modificationId: mod, status: 'SETTLED' },
          orderStatus: 'CONFIRMED'
        });
        return res;
      }
    );

    const { N1 } = await apiStep(
      'J4-12 E19 SETTLED；F1 新行程 N1；E2 adjustments 1 列、總額 2300；E10 補款 VERIFIED；log / 通知',
      async () => {
        const m = unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19');
        expect(m.status).toBe('SETTLED');
        expectBetween(m.endedAt, t0, t1, 'endedAt');
        const f1 = unwrap(await fulfillApi.listVisits(request, owner, orderId), 'F1').visits;
        expect(f1).toHaveLength(4);
        const n1 = f1.find((v) => ![V1, V2, V3].includes(v.visitId));
        expect(n1).toMatchObject({ serviceDate: addDaysYmd(D, 7), planId: p.P, status: 'PENDING' });
        expect(
          f1.filter((v) => [V1, V2, V3].includes(v.visitId)).every((v) => v.status === 'PENDING')
        ).toBe(true);
        const after = await awaitInspect(
          request,
          orderId,
          (i) => notiDelta(ins, i, 'SUPPLEMENT_VERIFIED') >= 2
        );
        expect(after.fulfill.visits.find((v) => v.visitId === n1?.visitId)).toMatchObject({
          serviceDate: addDaysYmd(D, 7),
          planId: p.P,
          status: 'PENDING'
        });
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.status).toBe('CONFIRMED');
        expect(d.quote?.original.totalAmount).toBe(1500);
        expect(d.quote?.adjustments).toHaveLength(1);
        expect(d.quote?.adjustments?.[0]).toMatchObject({
          modificationId: mod,
          kind: 'SETTLED',
          type: 'CHANGE',
          removedVisitDates: [],
          totalBefore: 1500,
          totalAfter: 2300,
          amountChange: 800
        });
        expect(d.quote?.adjustments?.[0].addedItems).toEqual([
          expect.objectContaining({ date: addDaysYmd(D, 7), dailyCount: 1 })
        ]);
        expect(d.quote?.adjustments?.[0].effectiveAt).toBe(m.endedAt);
        expect(d.quote?.totalAmount).toBe(2300);
        expect(after.totalAmount).toBe(2300);
        expect(d.netPaid).toBe(2300);
        expect(d).not.toHaveProperty('openModification');
        expect(d.allowedActions).toContain('REQUEST_MODIFICATION');
        expect(after).not.toHaveProperty('completionBasisAt');
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        const supp = pays.find((x) => x.paymentId === suppId);
        expect(supp?.status).toBe('VERIFIED');
        expectBetween(supp?.verifiedAt, t0, t1, 'verifiedAt');
        const pvDelta = logDelta(ins, after, 'PAYMENT_VERIFIED');
        expect(pvDelta).toBe(1);
        expect(
          businessLogs(after)
            .filter((l) => l.actionType === 'PAYMENT_VERIFIED')
            .pop()
        ).toMatchObject({
          operatorRole: 'SITTER',
          payload: { purpose: 'SUPPLEMENT', modificationId: mod, newTotalAmount: 2300 }
        });
        expect(countLogs(after, 'ORDER_STARTED')).toBe(0);
        const sv = after.notifications.filter((n) => n.type === 'SUPPLEMENT_VERIFIED');
        const svRecipients = sv.map((n) => n.recipientRole).sort();
        expect(svRecipients).toEqual(['OWNER', 'SITTER']);
        const svDelta = notiDelta(ins, after, 'SUPPLEMENT_VERIFIED');
        expect(svDelta).toBe(2);
        const orderActivatedDelta = notiDelta(ins, after, 'ORDER_ACTIVATED');
        expect(orderActivatedDelta).toBe(0);
        const emails = await awaitEmailSuppressed(request, orderId, ['SUPPLEMENT_VERIFIED']);
        const svEmails = emails.notifications
          .filter((n) => n.type === 'SUPPLEMENT_VERIFIED')
          .map((n) => ({ recipientRole: n.recipientRole, emailStatus: n.emailStatus }));
        expect(svEmails.every((n) => n.emailStatus === 'SUPPRESSED_TEST')).toBe(true);
        const n = await awaitNotification(request, owner, {
          type: 'SUPPLEMENT_VERIFIED',
          role: 'OWNER',
          predicate: (x) => x.linkPath.includes(orderId)
        });
        expect(n.content).toContain('補款已確認，變更已生效');
        // 回傳斷言過的欄位當證據（acceptance 20261217-round2 A3：只回 ID 無法驗收）
        return {
          N1: n1?.visitId ?? '',
          modification: { status: m.status, endedAt: m.endedAt },
          n1,
          order: {
            status: d.status,
            quote: d.quote,
            netPaid: d.netPaid,
            inspectTotalAmount: after.totalAmount
          },
          supplement: { status: supp?.status, verifiedAt: supp?.verifiedAt },
          logDelta: { PAYMENT_VERIFIED: pvDelta },
          notifications: {
            SUPPLEMENT_VERIFIED: {
              delta: svDelta,
              recipients: svRecipients,
              emails: svEmails
            },
            ORDER_ACTIVATED: { delta: orderActivatedDelta }
          },
          ownerNotification: { type: n.type, content: n.content, linkPath: n.linkPath }
        };
      }
    );

    await step(
      'J4-13 飼主詳情：報價明細三段（$ 1,500 / 變更 +800 含 D+7 / $ 2,300）、4 個行程、N1 待執行',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${orderId}`);
        await expect(ownerPage.getByTestId('order-detail-quote-original-total')).toHaveText(
          money(1500)
        );
        const rows = ownerPage.locator('[data-testid^="order-detail-quote-modification-"]');
        await expect(rows).toHaveCount(1);
        const row = ownerPage.getByTestId(`order-detail-quote-modification-${mod}`);
        await expect(row).toContainText(addDaysYmd(D, 7));
        await expect(row).toContainText(money(800));
        await expect(ownerPage.getByTestId('order-detail-quote-current-total')).toHaveText(
          money(2300)
        );
        await expect(ownerPage.getByTestId('owner-order-detail-btn-open-modification')).toHaveCount(
          0
        );
        for (const v of [V1, V2, V3, N1]) {
          await expect(ownerPage.getByTestId(`owner-order-detail-visit-row-${v}`)).toBeVisible();
        }
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-status-${N1}`)).toHaveText(
          '待執行'
        );
        await expect(ownerPage.getByTestId('owner-order-detail')).not.toContainText(
          /PENDING|CONFIRMED|SETTLED|VERIFIED/
        );
      }
    );
    await step(
      'J4-13 保母詳情：報價明細同、N1 為 D+7 待執行、無查看進行中變更',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${orderId}`);
        await expect(sitterPage.getByTestId('order-detail-quote-original-total')).toHaveText(
          money(1500)
        );
        await expect(
          sitterPage.locator('[data-testid^="order-detail-quote-modification-"]')
        ).toHaveCount(1);
        await expect(
          sitterPage.getByTestId(`order-detail-quote-modification-${mod}`)
        ).toContainText(money(800));
        await expect(sitterPage.getByTestId('order-detail-quote-current-total')).toHaveText(
          money(2300)
        );
        await expect(
          sitterPage.getByTestId('sitter-order-detail-btn-open-modification')
        ).toHaveCount(0);
        await expect(sitterPage.getByTestId(`sitter-order-visit-date-${N1}`)).toHaveText(
          addDaysYmd(D, 7)
        );
        await expect(sitterPage.getByTestId(`sitter-order-visit-status-${N1}`)).toHaveText(
          '待執行'
        );
        await expect(sitterPage.getByTestId('sitter-order-detail')).not.toContainText(
          /PENDING|CONFIRMED|SETTLED|VERIFIED/
        );
      }
    );
    await apiStep(
      'J4-13 首次付款不被覆寫（E10 / E12 INITIAL = S0）；補款憑證；N1 檢核項 3 項、V1 仍 2 項',
      async () => {
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pick(pays.find((x) => x.purpose === 'INITIAL') as PaymentView)).toEqual(S0.initial);
        const subs0 = unwrap(
          await orderApi.listSubmissions(request, owner, orderId, o.initialPaymentId),
          'E12'
        );
        expect(subs0.map(pickSub)).toEqual(S0.submissions);
        expect(subs0[0].lastFive).toBe('12345');
        const subsS = unwrap(
          await orderApi.listSubmissions(request, owner, orderId, suppId),
          'E12'
        );
        expect(subsS).toHaveLength(1);
        expect(subsS[0]).toMatchObject({ lastFive: '54321', status: 'ACCEPTED' });
        const ins13 = await inspectOrder(request, orderId);
        const items = (vid: string) =>
          ins13.fulfill.checklistItems
            .filter((c) => c.visitId === vid)
            .sort((a, b) => a.sortOrder - b.sortOrder);
        expect(items(N1).map((c) => c.title)).toEqual(['餵乾糧', '換貓砂', '梳毛']);
        expect(items(N1).every((c) => !c.isCompleted && c.createdSource === 'SYSTEM')).toBe(true);
        expect(items(V1).map((c) => c.title)).toEqual(['餵乾糧', '換貓砂']);
        return {
          initial: pays[0],
          supplementSubmissions: subsS,
          n1Items: items(N1),
          v1Items: items(V1)
        };
      }
    );

    // ---- §2.2 退款分支 ----
    ins = await inspectOrder(request, orderId);
    const e17sCalls = trackApiCalls(sitterPage, 'POST', `/api/orders/${orderId}/modifications`);
    t0 = await serverMs(request, owner, orderId);
    let mod2 = '';
    // O1（acceptance 20261217-round2）：報價內容的減少目標一律顯示「日期 方案名稱」，同意後也不得退回 visitId 前綴
    const n1RemovedLabel = `減少：${addDaysYmd(D, 7)} 到府照護`;
    const expectN1RemovedLabel = async (page: Page) => {
      const removed = page.getByTestId('modification-detail-quoted-content-removed');
      await expect(removed).toHaveText(n1RemovedLabel);
      await expect(removed).not.toContainText(N1.slice(0, 8));
    };
    await step(
      'J4-14 保母提出變更：四個行程可勾、勾 N1、原因「該日無法服務」送出 → 應退款 $ 800、只有撤回',
      sitterPage,
      async () => {
        await sitterPage.getByTestId('sitter-order-detail-btn-modify').click();
        await expect(sitterPage).toHaveURL((u) => u.pathname === `/orders/${orderId}/modify`);
        await sitterPage.getByTestId('order-modify-type-CHANGE').check();
        for (const v of [V1, V2, V3, N1]) {
          await expect(sitterPage.getByTestId(`order-modify-visit-checkbox-${v}`)).toBeEnabled();
        }
        await sitterPage.getByTestId(`order-modify-visit-checkbox-${N1}`).check();
        await sitterPage.getByTestId('order-modify-input-reason').fill('該日無法服務');
        await expect(sitterPage.getByTestId('order-modify-btn-submit')).toBeEnabled();
        await sitterPage.getByTestId('order-modify-btn-submit').click();
        await expect(sitterPage).toHaveURL(/\/orders\/[^/]+\/modifications\/[^/]+$/);
        mod2 = sitterPage.url().split('/').pop() ?? '';
        await expect(sitterPage.getByTestId('modification-detail-diff')).toContainText(
          `應退款 ${money(800)}`
        );
        await expectN1RemovedLabel(sitterPage);
        await expect(sitterPage.getByTestId('modification-btn-withdraw')).toBeVisible();
        for (const id of [
          'modification-btn-accept',
          'modification-btn-reject',
          'modification-btn-quote'
        ]) {
          await expect(sitterPage.getByTestId(id)).toHaveCount(0);
        }
        return { modificationId: mod2 };
      }
    );
    t1 = await serverMs(request, owner, orderId);
    await apiStep(
      'J4-14 頁面 E17 恰一次 201 QUOTED / SITTER（1500 / 1500 / 2300 / −800）；E18 2 列；MODIFICATION_PROPOSED',
      async () => {
        const call = await expectSingleCall(e17sCalls, 'E17', 201);
        expect(call.idempotencyKey).toBeTruthy();
        const res = await callBody<Record<string, unknown>>(call);
        expect(res).toMatchObject({
          modificationId: mod2,
          status: 'QUOTED',
          initiatedBy: 'SITTER',
          systemAmount: 1500,
          newTotalAmount: 1500,
          netPaid: 2300,
          diff: -800
        });
        expectBetween(res.expiresAt as string, t0 + 72 * H, t1 + 72 * H, 'expiresAt');
        const list = unwrap(await orderApi.listModifications(request, owner, orderId), 'E18');
        expect(list.map((m) => m.modificationId)).toEqual([mod2, mod]);
        const after = await awaitInspect(
          request,
          orderId,
          (i) => notiDelta(ins, i, 'MODIFICATION_PROPOSED') >= 1
        );
        expect(logDelta(ins, after, 'MODIFICATION_PROPOSED')).toBe(1);
        expect(after.orderLogs.find((l) => l.actionType === 'MODIFICATION_PROPOSED')).toMatchObject(
          {
            operatorRole: 'SITTER',
            payload: { diff: -800 }
          }
        );
        expect(notiDelta(ins, after, 'MODIFICATION_PROPOSED')).toBe(1);
        expect(
          after.notifications.find((n) => n.type === 'MODIFICATION_PROPOSED')?.recipientRole
        ).toBe('OWNER');
        return { response: res, e18: list };
      }
    );

    await step('J4-15 飼主開協商頁：應退款 $ 800、可同意 / 拒絕、無撤回', ownerPage, async () => {
      await ownerPage.goto(modPath(orderId, mod2));
      await expect(ownerPage.getByTestId('modification-detail-diff')).toContainText(
        `應退款 ${money(800)}`
      );
      await expectN1RemovedLabel(ownerPage);
      await expect(ownerPage.getByTestId('modification-btn-accept')).toBeVisible();
      await expect(ownerPage.getByTestId('modification-btn-reject')).toBeVisible();
      await expect(ownerPage.getByTestId('modification-btn-withdraw')).toHaveCount(0);
    });
    await apiStep('J4-15 E19（OWNER）[ACCEPT, REJECT]', async () => {
      const m = unwrap(await orderApi.getModification(request, owner, orderId, mod2), 'E19');
      expect([...(m.allowedActions ?? [])].sort()).toEqual(['ACCEPT', 'REJECT']);
      return m.allowedActions;
    });
    await apiStep('J4-E06 owner E22（保母發起的 QUOTED）→ 403 FORBIDDEN；仍 QUOTED', async () => {
      const r = await orderApi.withdrawModification(request, owner, orderId, mod2);
      expectApiError(r, 403, 'FORBIDDEN');
      expect(
        unwrap(await orderApi.getModification(request, owner, orderId, mod2), 'E19').status
      ).toBe('QUOTED');
      return statusAndCode(r);
    });

    ins = await inspectOrder(request, orderId);
    const e23rCalls = trackApiCalls(
      ownerPage,
      'POST',
      `/api/orders/${orderId}/modifications/${mod2}/accept`
    );
    let refundId = '';
    await step(
      'J4-16 點同意：動作鈕消失、出現退款區塊、無確認收款、無補款區塊',
      ownerPage,
      async () => {
        await ownerPage.getByTestId('modification-btn-accept').click();
        await expect(ownerPage.getByTestId('modification-detail-status')).toHaveText('待退款');
        for (const id of ['modification-btn-accept', 'modification-btn-reject']) {
          await expect(ownerPage.getByTestId(id)).toHaveCount(0);
        }
        const res = await callBody<{ payment: { paymentId: string } }>(
          await expectSingleCall(e23rCalls, 'E23', 200)
        );
        refundId = res.payment.paymentId;
        await expect(ownerPage.getByTestId(`payment-block-${refundId}`)).toBeVisible();
        await expect(ownerPage.getByTestId('btn-verify-payment')).toHaveCount(0);
        await expect(ownerPage.getByTestId(`payment-block-${suppId}`)).toHaveCount(0);
        // N1 已 CANCELLED、不在 E2 visits[]：仍顯示日期 + 方案名稱（取 E19 removeVisits）
        await expectN1RemovedLabel(ownerPage);
      }
    );
    await apiStep(
      'J4-16 E23 200 AWAITING_REFUND（REFUND 800、無 dueAt）；N1 CANCELLED；E10 退款 UNPAID 無快照；log / REFUND_REQUIRED',
      async () => {
        const call = await expectSingleCall(e23rCalls, 'E23', 200);
        expect(call.idempotencyKey).toBeTruthy();
        const res = await callBody<{ payment: Record<string, unknown> }>(call);
        expect(res).toMatchObject({
          status: 'AWAITING_REFUND',
          netPaid: 2300,
          diff: -800,
          payment: { direction: 'REFUND', purpose: 'MODIFICATION_REFUND', amount: 800 },
          orderStatus: 'CONFIRMED',
          totalAmount: 2300
        });
        expect(res.payment).not.toHaveProperty('dueAt');
        const f1 = unwrap(await fulfillApi.listVisits(request, owner, orderId), 'F1').visits;
        expect(f1.find((v) => v.visitId === N1)?.status).toBe('CANCELLED');
        expect(
          f1.filter((v) => [V1, V2, V3].includes(v.visitId)).every((v) => v.status === 'PENDING')
        ).toBe(true);
        expect(unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2').status).toBe(
          'CONFIRMED'
        );
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        const refund = pays.find((x) => x.purpose === 'MODIFICATION_REFUND');
        expect(refund?.status).toBe('UNPAID');
        expect(refund).not.toHaveProperty('accountSnapshot');
        const after = await awaitInspect(
          request,
          orderId,
          (i) => notiDelta(ins, i, 'REFUND_REQUIRED') >= 1
        );
        expect(logDelta(ins, after, 'MODIFICATION_ACCEPTED')).toBe(1);
        expect(
          businessLogs(after)
            .filter((l) => l.actionType === 'MODIFICATION_ACCEPTED')
            .pop()?.payload
        ).toMatchObject({
          branch: 'AWAITING_REFUND',
          cancelledVisitIds: [N1],
          agreedDiff: -800
        });
        expect(countLogs(after, 'ORDER_STARTED')).toBe(0);
        expect(after.fulfill.visits.find((v) => v.visitId === N1)?.cancelledAt).toBeTruthy();
        expect(notiDelta(ins, after, 'REFUND_REQUIRED')).toBe(1);
        expect(after.notifications.find((n) => n.type === 'REFUND_REQUIRED')?.recipientRole).toBe(
          'SITTER'
        );
        const n = await awaitNotification(request, sitter, {
          type: 'REFUND_REQUIRED',
          role: 'SITTER',
          predicate: (x) => x.linkPath.includes(orderId)
        });
        for (const t of ['請退還', '800', '上傳退款憑證']) expect(n.content).toContain(t);
        return { response: res, refund, notification: n };
      }
    );

    await step(
      'J4-17 飼主詳情：N1 已取消、時間「—」；報價明細仍 1 列、$ 2,300；退款區塊無確認、有爭議連結',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${orderId}`);
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-row-${N1}`)).toBeVisible();
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-status-${N1}`)).toHaveText(
          '已取消'
        );
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-started-at-${N1}`)).toHaveText(
          '—'
        );
        await expect(
          ownerPage.getByTestId(`owner-order-detail-visit-completed-at-${N1}`)
        ).toHaveText('—');
        await expect(
          ownerPage.locator('[data-testid^="order-detail-quote-modification-"]')
        ).toHaveCount(1);
        await expect(ownerPage.getByTestId('order-detail-quote-current-total')).toHaveText(
          money(2300)
        );
        const block = ownerPage.getByTestId(`payment-block-${refundId}`);
        await expect(block.getByTestId('btn-verify-payment')).toHaveCount(0);
        await expect(block.getByTestId('payment-refund-dispute-link')).toBeVisible();
      }
    );
    await step('J4-17 保母詳情：N1 已取消', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${orderId}`);
      await expect(sitterPage.getByTestId(`sitter-order-visit-status-${N1}`)).toHaveText('已取消');
    });
    await apiStep('J4-17 F1（OWNER）N1 CANCELLED', async () => {
      const f1 = unwrap(await fulfillApi.listVisits(request, owner, orderId), 'F1').visits;
      expect(f1.find((v) => v.visitId === N1)?.status).toBe('CANCELLED');
      return f1;
    });
    await apiStep('J4-E04（前半）退款 UNPAID 時 owner E11 → 403 FORBIDDEN', async () => {
      const r = await orderApi.submitPaymentProof(request, owner, orderId, refundId, {
        lastFive: '33333',
        file: pngUpload()
      });
      expectApiError(r, 403, 'FORBIDDEN');
      const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
      expect(pays.find((x) => x.paymentId === refundId)?.status).toBe('UNPAID');
      return statusAndCode(r);
    });
    await apiStep(
      'J4-E05 退款 UNPAID 時 owner E14（隨機 submissionId）→ 409 PAYMENT_STATE_CONFLICT；仍 AWAITING_REFUND',
      async () => {
        const r = await orderApi.verifyPayment(
          request,
          owner,
          orderId,
          refundId,
          newIdempotencyKey()
        );
        expectApiError(r, 409, 'PAYMENT_STATE_CONFLICT');
        expect(
          unwrap(await orderApi.getModification(request, owner, orderId, mod2), 'E19').status
        ).toBe('AWAITING_REFUND');
        return statusAndCode(r);
      }
    );

    await step(
      'J4-18 保母協商頁退款區塊：$ 800、提示 1 個「退款帳號請與飼主自行聯繫」、無飼主句、無快照與期限、尚未上傳憑證',
      sitterPage,
      async () => {
        await sitterPage.goto(modPath(orderId, mod2));
        const block = sitterPage.getByTestId(`payment-block-${refundId}`);
        await expect(block).toBeVisible();
        await expect(block.getByTestId('payment-amount')).toHaveText(money(800));
        const hint = block.getByTestId('payment-refund-account-hint');
        await expect(hint).toHaveCount(1);
        await expect(hint).toHaveText('退款帳號請與飼主自行聯繫');
        await expect(block).not.toContainText('請將退款帳號提供給保母');
        await expect(block.getByTestId('payment-account-snapshot')).toHaveCount(0);
        await expect(block.getByTestId('payment-due-at')).toHaveCount(0);
        await expect(block.getByTestId('submission-history')).toContainText('尚未上傳憑證');
      }
    );
    await step(
      'J4-18 飼主協商頁退款區塊：提示 1 個「請將退款帳號提供給保母」、無保母句、無快照',
      ownerPage,
      async () => {
        await ownerPage.goto(modPath(orderId, mod2));
        const block = ownerPage.getByTestId(`payment-block-${refundId}`);
        await expect(block).toBeVisible();
        const hint = block.getByTestId('payment-refund-account-hint');
        await expect(hint).toHaveCount(1);
        await expect(hint).toHaveText('請將退款帳號提供給保母');
        await expect(block).not.toContainText('退款帳號請與飼主自行聯繫');
        await expect(block.getByTestId('payment-account-snapshot')).toHaveCount(0);
      }
    );
    await apiStep(
      'J4-18 sitter E10 退款：allowedActions=["UPLOAD"]、無 dueAt / accountSnapshot；owner E10 MODIFICATION_REFUND UNPAID、無 accountSnapshot',
      async () => {
        const pays = unwrap(await orderApi.listPayments(request, sitter, orderId), 'E10');
        const refund = pays.find((x) => x.paymentId === refundId);
        expect(refund?.allowedActions).toEqual(['UPLOAD']);
        expect(refund).not.toHaveProperty('dueAt');
        expect(refund).not.toHaveProperty('accountSnapshot');
        const ownerPays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        const ownerRefund = ownerPays.find((x) => x.paymentId === refundId);
        expect(ownerRefund).toMatchObject({ purpose: 'MODIFICATION_REFUND', status: 'UNPAID' });
        expect(ownerRefund).not.toHaveProperty('accountSnapshot');
        return { sitter: refund, owner: ownerRefund };
      }
    );

    ins = await inspectOrder(request, orderId);
    const e11rCalls = trackApiCalls(
      sitterPage,
      'POST',
      `/api/orders/${orderId}/payments/${refundId}/submissions`
    );
    let refundSub = '';
    await step('J4-19 保母上傳退款憑證（22222）：憑證列出現', sitterPage, async () => {
      const block = sitterPage.getByTestId(`payment-block-${refundId}`);
      await block.getByTestId('proof-disclaimer-checkbox').check();
      await block.getByTestId('proof-last5-input').fill('22222');
      await block.getByTestId('proof-file-input').setInputFiles(pngUpload());
      await block.getByTestId('proof-submit-btn').click();
      await expect(block.getByTestId('payment-status')).toHaveText('待核對');
      refundSub = (
        await callBody<{ submissionId: string }>(await expectSingleCall(e11rCalls, 'E11', 201))
      ).submissionId;
      await expect(block.getByTestId(`submission-history-item-${refundSub}`)).toContainText(
        '22222'
      );
    });
    await apiStep(
      'J4-19 頁面 E11 恰一次 201 SUBMITTED；PAYMENT_PROOF_SUBMITTED（SITTER、MODIFICATION_REFUND）→ OWNER',
      async () => {
        const call = await expectSingleCall(e11rCalls, 'E11', 201);
        expect((await callBody<{ paymentStatus: string }>(call)).paymentStatus).toBe('SUBMITTED');
        const after = await awaitInspect(
          request,
          orderId,
          (i) => notiDelta(ins, i, 'PAYMENT_PROOF_SUBMITTED') >= 1
        );
        expect(logDelta(ins, after, 'PAYMENT_PROOF_SUBMITTED')).toBe(1);
        expect(
          businessLogs(after)
            .filter((l) => l.actionType === 'PAYMENT_PROOF_SUBMITTED')
            .pop()
        ).toMatchObject({
          operatorRole: 'SITTER',
          payload: { purpose: 'MODIFICATION_REFUND' }
        });
        expect(
          after.notifications.filter((n) => n.type === 'PAYMENT_PROOF_SUBMITTED').pop()
            ?.recipientRole
        ).toBe('OWNER');
        return { response: call.responseBody };
      }
    );
    await apiStep(
      'J4-E04（後半）退款 SUBMITTED 時 sitter E14、owner E15 → 403 FORBIDDEN；狀態不變',
      async () => {
        const a = await orderApi.verifyPayment(request, sitter, orderId, refundId, refundSub);
        const b = await orderApi.rejectPayment(request, owner, orderId, refundId, {
          submissionId: refundSub,
          reason: '金額不對'
        });
        for (const r of [a, b]) expectApiError(r, 403, 'FORBIDDEN');
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays.find((x) => x.paymentId === refundId)?.status).toBe('SUBMITTED');
        return [statusAndCode(a), statusAndCode(b)];
      }
    );

    ins = await inspectOrder(request, orderId);
    const e14rCalls = trackApiCalls(
      ownerPage,
      'POST',
      `/api/orders/${orderId}/payments/${refundId}/verify`
    );
    await step(
      'J4-20 飼主協商頁退款區塊：上傳後出現確認收到退款、憑證圖載入、無駁回、有爭議連結',
      ownerPage,
      async () => {
        await ownerPage.goto(modPath(orderId, mod2));
        const block = ownerPage.getByTestId(`payment-block-${refundId}`);
        await expect(block.getByTestId('btn-verify-payment')).toBeVisible();
        await expect(block.getByTestId(`submission-history-item-${refundSub}`)).toContainText(
          '22222'
        );
        await viewProof(block, refundSub);
        await expect(block.getByTestId('btn-reject-payment')).toHaveCount(0);
        await expect(block.getByTestId('payment-refund-dispute-link')).toBeVisible();
      }
    );
    t0 = await serverMs(request, owner, orderId);
    await step('J4-20 點確認收到退款：唯讀「變更已完成」結果', ownerPage, async () => {
      await ownerPage
        .getByTestId(`payment-block-${refundId}`)
        .getByTestId('btn-verify-payment')
        .click();
      await expect(ownerPage.getByTestId('modification-detail-status')).toHaveText('已生效');
      await expect(ownerPage.getByTestId('modification-detail-result-message')).toHaveText(
        '變更已完成'
      );
      await expectNoModActions(ownerPage);
      await expect(ownerPage.getByTestId('btn-verify-payment')).toHaveCount(0);
      await expectN1RemovedLabel(ownerPage);
    });
    t1 = await serverMs(request, owner, orderId);
    await apiStep('J4-20 頁面 E14 恰一次 200 VERIFIED、SETTLED、CONFIRMED', async () => {
      const call = await expectSingleCall(e14rCalls, 'E14', 200);
      const res = await callBody<Record<string, unknown>>(call);
      expect(res).toMatchObject({
        paymentStatus: 'VERIFIED',
        modification: { status: 'SETTLED' },
        orderStatus: 'CONFIRMED'
      });
      return res;
    });

    const { e18 } = await apiStep(
      'J4-21 E19 SETTLED；E2 adjustments 2 列、總額 1500；F1；E10 三筆 VERIFIED；E18；log / REFUND_VERIFIED ×2',
      async () => {
        const m = unwrap(await orderApi.getModification(request, owner, orderId, mod2), 'E19');
        expect(m.status).toBe('SETTLED');
        expectBetween(m.endedAt, t0, t1, 'endedAt');
        const after = await awaitInspect(
          request,
          orderId,
          (i) => notiDelta(ins, i, 'REFUND_VERIFIED') >= 2
        );
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.status).toBe('CONFIRMED');
        expect(d.quote?.adjustments).toHaveLength(2);
        expect(d.quote?.adjustments?.[1]).toMatchObject({
          kind: 'SETTLED',
          removedVisitDates: [addDaysYmd(D, 7)],
          totalBefore: 2300,
          totalAfter: 1500,
          amountChange: -800
        });
        expect(d.quote?.totalAmount).toBe(1500);
        expect(after.totalAmount).toBe(1500);
        expect(d.netPaid).toBe(1500);
        const f1 = unwrap(await fulfillApi.listVisits(request, owner, orderId), 'F1').visits;
        expect(
          f1.filter((v) => [V1, V2, V3].includes(v.visitId)).every((v) => v.status === 'PENDING')
        ).toBe(true);
        expect(f1.find((v) => v.visitId === N1)?.status).toBe('CANCELLED');
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        const payRows = pays.map((x) => `${x.purpose}:${x.amount}:${x.status}`);
        expect(payRows).toEqual([
          'INITIAL:1500:VERIFIED',
          'SUPPLEMENT:800:VERIFIED',
          'MODIFICATION_REFUND:800:VERIFIED'
        ]);
        const list = unwrap(await orderApi.listModifications(request, owner, orderId), 'E18');
        expect(list).toHaveLength(2);
        expect(list.every((x) => x.status === 'SETTLED')).toBe(true);
        const pvDelta = logDelta(ins, after, 'PAYMENT_VERIFIED');
        expect(pvDelta).toBe(1);
        expect(
          businessLogs(after)
            .filter((l) => l.actionType === 'PAYMENT_VERIFIED')
            .pop()
        ).toMatchObject({
          operatorRole: 'OWNER',
          payload: { purpose: 'MODIFICATION_REFUND', newTotalAmount: 1500 }
        });
        const cancelledByModLogs = countLogs(after, 'ORDER_CANCELLED_BY_MODIFICATION');
        expect(cancelledByModLogs).toBe(0);
        const rvRecipients = after.notifications
          .filter((n) => n.type === 'REFUND_VERIFIED')
          .map((n) => n.recipientRole)
          .sort();
        expect(rvRecipients).toEqual(['OWNER', 'SITTER']);
        const rvDelta = notiDelta(ins, after, 'REFUND_VERIFIED');
        expect(rvDelta).toBe(2);
        const n = await awaitNotification(request, owner, {
          type: 'REFUND_VERIFIED',
          role: 'OWNER',
          predicate: (x) => x.linkPath.includes(orderId)
        });
        expect(n.content).toContain('退款已確認，變更已完成');
        // 回傳斷言過的欄位當證據（acceptance 20261217-round2 A3：只回 ID 無法驗收）
        return {
          e18: list.map((x) => x.modificationId),
          modification: { status: m.status, endedAt: m.endedAt },
          order: {
            status: d.status,
            adjustments: d.quote?.adjustments,
            totalAmount: d.quote?.totalAmount,
            inspectTotalAmount: after.totalAmount,
            netPaid: d.netPaid
          },
          refund: pays.find((x) => x.purpose === 'MODIFICATION_REFUND'),
          payments: payRows,
          visits: f1.map((v) => ({ visitId: v.visitId, status: v.status })),
          modifications: list.map((x) => ({ modificationId: x.modificationId, status: x.status })),
          logDelta: {
            PAYMENT_VERIFIED: pvDelta,
            ORDER_CANCELLED_BY_MODIFICATION: cancelledByModLogs
          },
          notifications: {
            REFUND_VERIFIED: {
              delta: rvDelta,
              recipients: rvRecipients
            }
          },
          ownerNotification: { type: n.type, content: n.content, linkPath: n.linkPath }
        };
      }
    );
    await step(
      'J4-21 飼主詳情：報價明細兩列（+800、−800 含 D+7）、$ 1,500；變更歷史 2 筆依 E18 順序',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${orderId}`);
        const rows = ownerPage.locator('[data-testid^="order-detail-quote-modification-"]');
        await expect(rows).toHaveCount(2);
        expect(
          await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
        ).toEqual([
          `order-detail-quote-modification-${mod}`,
          `order-detail-quote-modification-${mod2}`
        ]);
        await expect(ownerPage.getByTestId(`order-detail-quote-modification-${mod}`)).toContainText(
          money(800)
        );
        const r2 = ownerPage.getByTestId(`order-detail-quote-modification-${mod2}`);
        await expect(r2).toContainText(money(-800));
        await expect(r2).toContainText(addDaysYmd(D, 7));
        await expect(ownerPage.getByTestId('order-detail-quote-current-total')).toHaveText(
          money(1500)
        );
        const hist = ownerPage.locator('[data-testid^="modification-history-item-"]');
        await expect(hist).toHaveCount(2);
        expect(
          await hist.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
        ).toEqual(e18.map((id) => `modification-history-item-${id}`));
      }
    );
    await step('J4-21 點較早那筆歷史：唯讀明細（已生效、無動作按鈕）', ownerPage, async () => {
      await ownerPage.getByTestId(`modification-history-item-${mod}`).click();
      await expect(ownerPage).toHaveURL((u) => u.pathname === modPath(orderId, mod));
      await expect(ownerPage.getByTestId('modification-detail-status')).toHaveText('已生效');
      await expectNoModActions(ownerPage);
    });

    await sitterPage.context().close();
    await ownerPage.context().close();
  });

  test('T2 逾時分支：已報價的變更過期（shift-time + C5 帶 orderId）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision owner / sitter（§1）', () => setupJ4(request));
    guardTaipeiMidnight(p.serverTime);
    const { owner, sitter } = p;
    const o = await apiStep('前置：建 order（CONFIRMED、1500）', () => mkOrder(request, p));
    const { orderId, V1, V2, V3 } = o;
    const mod = await apiStep(
      '前置：REQ(新增 D+7 一次) → QUOTE()（2000、+500、QUOTED）',
      async () => {
        const r = unwrap(
          await orderApi.initiateModification(request, owner, orderId, {
            type: 'CHANGE',
            addItems: [addItem(p, 7)],
            reason: '測試'
          }),
          'E17'
        );
        const m = unwrap(
          await orderApi.getModification(request, sitter, orderId, r.modificationId),
          'E19'
        );
        const q = unwrap(
          await orderApi.quoteModification(request, sitter, orderId, r.modificationId, {
            removeVisitIds: m.requestedContent?.removeVisitIds ?? [],
            addItems: m.requestedContent?.addItems ?? []
          }),
          'E20'
        );
        expect(q).toMatchObject({ status: 'QUOTED', newTotalAmount: 2000, diff: 500 });
        return r.modificationId;
      }
    );

    const e1 = await apiStep(
      'J4-22 SHIFT_MOD(−4321) → e1 = e0 − 4321 分；仍 QUOTED、雙方 allowedActions=[]；TEST_TIME_SHIFTED 1 筆',
      async () => {
        const e0 =
          unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19').expiresAt ??
          '';
        const r = await shiftOrderTime(request, orderId, {
          target: 'MODIFICATION_EXPIRES_AT',
          modificationId: mod,
          minutes: -(72 * 60 + 1)
        });
        expect(r.status).toBe(200);
        const mo = unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19');
        const ms = unwrap(await orderApi.getModification(request, sitter, orderId, mod), 'E19');
        expect(Date.parse(mo.expiresAt ?? '')).toBe(Date.parse(e0) - 4321 * 60_000);
        for (const m of [mo, ms]) {
          expect(m.status).toBe('QUOTED');
          expect(m.allowedActions ?? []).toEqual([]);
        }
        expect(countLogs(await inspectOrder(request, orderId), 'TEST_TIME_SHIFTED')).toBe(1);
        return mo.expiresAt ?? '';
      }
    );

    const ownerPage = await openBrowserAs(browser, owner);
    const sitterPage = await openBrowserAs(browser, sitter);
    for (const [who, pg] of [
      ['飼主', ownerPage],
      ['保母', sitterPage]
    ] as const) {
      await step(`J4-23 ${who}開協商頁：無任何動作按鈕、「此變更請求已逾期」`, pg, async () => {
        await pg.goto(modPath(orderId, mod));
        await expectNoModActions(pg);
        await expect(pg.getByTestId('modification-detail-expired-message')).toHaveText(
          '此變更請求已逾期'
        );
      });
    }
    await apiStep(
      'J4-23 owner E23 / E21 / E22 → 409 DEADLINE_PASSED（MODIFICATION_EXPIRES_AT、deadlineAt=e1）；資料不變',
      async () => {
        const rs = [
          await orderApi.acceptModification(request, owner, orderId, mod),
          await orderApi.rejectModification(request, owner, orderId, mod),
          await orderApi.withdrawModification(request, owner, orderId, mod)
        ];
        for (const r of rs) {
          expectApiError(r, 409, 'DEADLINE_PASSED', { deadline: 'MODIFICATION_EXPIRES_AT' });
          expect(Date.parse(String(r.error?.payload?.deadlineAt))).toBe(Date.parse(e1));
        }
        expect(
          unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19').status
        ).toBe('QUOTED');
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays.map((x) => x.purpose)).toEqual(['INITIAL']);
        const f1 = unwrap(await fulfillApi.listVisits(request, owner, orderId), 'F1').visits;
        expect(f1.map((v) => v.visitId).sort()).toEqual([V1, V2, V3].sort());
        return rs.map((r) => r.error);
      }
    );

    const ins24 = await inspectOrder(request, orderId);
    const c5At = await serverMs(request, owner, orderId);
    const c5 = await apiStep(
      'J4-24 C5 → 1 / 0 / 0；E19 EXPIRED；總額不變；MODIFICATION_EXPIRED log / 通知 ×2',
      async () => {
        const r = await runCron(request, 'C5', orderId);
        expect(r.status).toBe(200);
        expect(cronCounts(r)).toEqual({ processed: 1, skipped: 0, failed: 0 });
        const m = unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19');
        expect(m.status).toBe('EXPIRED');
        expect(Date.parse(m.endedAt ?? '')).toBeGreaterThanOrEqual(c5At - SLACK_MS);
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.status).toBe('CONFIRMED');
        expect(d.quote?.adjustments ?? []).toEqual([]);
        expect(d.quote?.totalAmount).toBe(1500);
        expect(d).not.toHaveProperty('openModification');
        const f1 = unwrap(await fulfillApi.listVisits(request, owner, orderId), 'F1').visits;
        expect(f1).toHaveLength(3);
        expect(f1.every((v) => v.status === 'PENDING')).toBe(true);
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays.map((x) => x.purpose)).toEqual(['INITIAL']);
        const after = await awaitInspect(
          request,
          orderId,
          (i) => notiDelta(ins24, i, 'MODIFICATION_EXPIRED') >= 2
        );
        expect(logDelta(ins24, after, 'MODIFICATION_EXPIRED')).toBe(1);
        const log = after.orderLogs.find((l) => l.actionType === 'MODIFICATION_EXPIRED');
        expect(log).toMatchObject({ operatorRole: 'SYSTEM', payload: { fromStatus: 'QUOTED' } });
        expect(Date.parse(String(log?.payload?.expiresAt))).toBe(Date.parse(e1));
        expect(
          after.notifications
            .filter((n) => n.type === 'MODIFICATION_EXPIRED')
            .map((n) => n.recipientRole)
            .sort()
        ).toEqual(['OWNER', 'SITTER']);
        const n = await awaitNotification(request, owner, {
          type: 'MODIFICATION_EXPIRED',
          role: 'OWNER',
          predicate: (x) => x.linkPath.includes(orderId)
        });
        expect(`${n.title}${n.content}`).toContain('變更請求已逾期');
        return { c5: r.body, endedAt: m.endedAt ?? '', log };
      }
    );
    await step('J4-24 協商頁重新整理：唯讀「已逾期」與結束時間', ownerPage, async () => {
      await ownerPage.reload();
      await expect(ownerPage.getByTestId('modification-detail-status')).toHaveText('已逾期');
      await expect(ownerPage.getByTestId('modification-detail')).toContainText('結束時間');
      await expect(ownerPage.getByTestId('modification-detail')).toContainText(tpe(c5.endedAt));
      await expectNoModActions(ownerPage);
    });
    await step('J4-24 訂單詳情：無查看進行中變更、無報價調整列', ownerPage, async () => {
      await ownerPage.goto(`/owner/orders/${orderId}`);
      await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已確認');
      await expect(ownerPage.getByTestId('owner-order-detail-btn-open-modification')).toHaveCount(
        0
      );
      await expect(
        ownerPage.locator('[data-testid^="order-detail-quote-modification-"]')
      ).toHaveCount(0);
    });

    await apiStep('J4-25 再跑 C5 → 0 / 0 / 0；endedAt 不變；log 1、通知 2', async () => {
      const r = await runCron(request, 'C5', orderId);
      expect(cronCounts(r)).toEqual({ processed: 0, skipped: 0, failed: 0 });
      expect(
        unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19').endedAt
      ).toBe(c5.endedAt);
      const ins = await inspectOrder(request, orderId);
      expect(countLogs(ins, 'MODIFICATION_EXPIRED')).toBe(1);
      expect(countNotifications(ins, 'MODIFICATION_EXPIRED')).toBe(2);
      return r.body;
    });

    const e17Calls = trackApiCalls(ownerPage, 'POST', `/api/orders/${orderId}/modifications`);
    await step(
      'J4-26 申請變更可見；勾 V3、原因「行程縮短」送出 → 新協商頁',
      ownerPage,
      async () => {
        await expect(ownerPage.getByTestId('owner-order-detail-btn-modify')).toBeVisible();
        await ownerPage.getByTestId('owner-order-detail-btn-modify').click();
        await ownerPage.getByTestId('order-modify-type-CHANGE').check();
        await ownerPage.getByTestId(`order-modify-visit-checkbox-${V3}`).check();
        await ownerPage.getByTestId('order-modify-input-reason').fill('行程縮短');
        await expect(ownerPage.getByTestId('order-modify-btn-submit')).toBeEnabled();
        await ownerPage.getByTestId('order-modify-btn-submit').click();
        await expect(ownerPage).toHaveURL(/\/orders\/[^/]+\/modifications\/[^/]+$/);
        expect(ownerPage.url()).not.toContain(mod);
      }
    );
    await apiStep('J4-26 E17 201 REQUESTED；E18 依序 REQUESTED、EXPIRED', async () => {
      const call = await expectSingleCall(e17Calls, 'E17', 201);
      const res = await callBody<{ status: string }>(call);
      expect(res.status).toBe('REQUESTED');
      const list = unwrap(await orderApi.listModifications(request, owner, orderId), 'E18');
      expect(list.map((m) => m.status)).toEqual(['REQUESTED', 'EXPIRED']);
      return { response: res, e18: list };
    });

    await sitterPage.context().close();
    await ownerPage.context().close();
  });

  test('T3 爭議分支：待退款時飼主申報款項爭議 → DISPUTED 凍結 → ADMIN 調解', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision owner / sitter（§1）', () => setupJ4(request));
    guardTaipeiMidnight(p.serverTime);
    const { owner, sitter, D } = p;
    const extra = await apiStep('前置：provision ownerB / admin', async () => {
      const runId = newRunId();
      return {
        ownerB: await provisionAndLogin(request, {
          alias: 'ownerb',
          roles: ['OWNER'],
          displayName: '飼主J4B',
          runId
        }),
        admin: await provisionAndLogin(request, {
          alias: 'admin',
          roles: ['ADMIN'],
          displayName: '管理員J4',
          runId
        })
      };
    });
    const o = await apiStep('前置：建 order（CONFIRMED、1500）', () => mkOrder(request, p));
    const { orderId, V1, V2, V3 } = o;
    const { mod, R } = await apiStep(
      '前置：PROPOSE(減少 V3)（1000、−500）→ ACCEPT → AWAITING_REFUND、R 500 UNPAID、V3 CANCELLED',
      async () => {
        const r = unwrap(
          await orderApi.initiateModification(request, sitter, orderId, {
            type: 'CHANGE',
            removeVisitIds: [V3],
            reason: '測試'
          }),
          'E17'
        );
        expect(r).toMatchObject({ status: 'QUOTED', newTotalAmount: 1000, diff: -500 });
        const a = unwrap(
          await orderApi.acceptModification(request, owner, orderId, r.modificationId),
          'E23'
        );
        expect(a.status).toBe('AWAITING_REFUND');
        expect(a.payment).toMatchObject({ direction: 'REFUND', amount: 500 });
        const f1 = unwrap(await fulfillApi.listVisits(request, owner, orderId), 'F1').visits;
        expect(f1.find((v) => v.visitId === V3)?.status).toBe('CANCELLED');
        return { mod: r.modificationId, R: a.payment?.paymentId ?? '' };
      }
    );

    await apiStep(
      'J4-E08 ownerB E24 → 403 FORBIDDEN；admin E24 → 403 ROLE_MISMATCH；無待辦、仍 CONFIRMED',
      async () => {
        const a = await orderApi.openPaymentDispute(request, extra.ownerB, orderId, '越權');
        expectApiError(a, 403, 'FORBIDDEN');
        const b = await orderApi.openPaymentDispute(request, extra.admin, orderId, '越權');
        expectApiError(b, 403, 'ROLE_MISMATCH');
        expect((await inspectOrder(request, orderId)).adminTasks).toEqual([]);
        expect(unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2').status).toBe(
          'CONFIRMED'
        );
        return [statusAndCode(a), statusAndCode(b)];
      }
    );
    await apiStep('J4-E10 admin E27（CONFIRMED、從未有待辦）→ 403 FORBIDDEN', async () => {
      const r = await orderApi.getAdminOrder(request, extra.admin, orderId);
      expectApiError(r, 403, 'FORBIDDEN');
      return statusAndCode(r);
    });

    const ownerPage = await openBrowserAs(browser, owner);
    await step(
      'J4-27 飼主詳情退款區塊點「申報款項爭議」連結 → 協商頁可申報；表單無檔案欄位',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${orderId}`);
        const block = ownerPage.getByTestId(`payment-block-${R}`);
        await expect(block.getByTestId('btn-verify-payment')).toHaveCount(0);
        await block.getByTestId('payment-refund-dispute-link').click();
        await expect(ownerPage).toHaveURL((u) => u.pathname === modPath(orderId, mod));
        await expect(ownerPage.getByTestId('modification-btn-payment-dispute')).toBeVisible();
        await ownerPage.getByTestId('modification-btn-payment-dispute').click();
        await expect(ownerPage.getByTestId('payment-dispute-input-description')).toBeVisible();
        await expect(ownerPage.getByTestId('payment-dispute-btn-submit')).toBeVisible();
        await expect(ownerPage.locator('input[type=file]')).toHaveCount(0);
      }
    );
    await apiStep(
      'J4-27 E19（OWNER）AWAITING_REFUND 含 PAYMENT_DISPUTE；E2 含 PAYMENT_DISPUTE',
      async () => {
        const m = unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19');
        expect(m.status).toBe('AWAITING_REFUND');
        expect(m.allowedActions).toContain('PAYMENT_DISPUTE');
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.allowedActions).toContain('PAYMENT_DISPUTE');
        return { e19: m.allowedActions, e2: d.allowedActions };
      }
    );

    const insBefore = await inspectOrder(request, orderId);
    const e24Calls = trackApiCalls(ownerPage, 'POST', `/api/orders/${orderId}/payment-disputes`);
    await step(
      'J4-28 填「保母遲未退款」送出 → 訂單詳情爭議橫幅、無申請變更、退款無確認',
      ownerPage,
      async () => {
        await ownerPage.getByTestId('payment-dispute-input-description').fill('保母遲未退款');
        await ownerPage.getByTestId('payment-dispute-btn-submit').click();
        await expect(ownerPage).toHaveURL((u) => u.pathname === `/owner/orders/${orderId}`);
        await expect(ownerPage.getByTestId('owner-order-detail-disputed-banner')).toHaveText(
          '訂單爭議處理中，請等候平台處理'
        );
        await expect(ownerPage.getByTestId('owner-order-detail-btn-modify')).toHaveCount(0);
        await expect(
          ownerPage.getByTestId(`payment-block-${R}`).getByTestId('btn-verify-payment')
        ).toHaveCount(0);
      }
    );
    const adminTaskId = await apiStep(
      'J4-28 頁面 E24 恰一次 200 DISPUTED + adminTaskId；E2 DISPUTED 無 disputeWindowEndsAt；E19 / E10 不變',
      async () => {
        const call = await expectSingleCall(e24Calls, 'E24', 200);
        expect(call.idempotencyKey).toBeTruthy();
        const res = await callBody<{ status: string; adminTaskId: string }>(call);
        expect(res.status).toBe('DISPUTED');
        expect(res.adminTaskId).toBeTruthy();
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.status).toBe('DISPUTED');
        expect(d).not.toHaveProperty('disputeWindowEndsAt');
        expect(
          unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19').status
        ).toBe('AWAITING_REFUND');
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        expect(pays.find((x) => x.paymentId === R)?.status).toBe('UNPAID');
        return res.adminTaskId;
      }
    );

    await apiStep(
      'J4-29 inspect 待辦 OPEN；E28 含該筆（orderId、paymentId=R）；PAYMENT_DISPUTE_OPENED log / 通知只給保母',
      async () => {
        const after = await awaitInspect(
          request,
          orderId,
          (i) => notiDelta(insBefore, i, 'PAYMENT_DISPUTE_OPENED') >= 1
        );
        expect(after.adminTasks).toHaveLength(1);
        expect(after.adminTasks[0]).toMatchObject({
          taskId: adminTaskId,
          type: 'MODIFICATION_PAYMENT_DISPUTE',
          status: 'OPEN'
        });
        const task = await pollUntil(
          () =>
            findAdminTask(
              request,
              extra.admin,
              { type: 'MODIFICATION_PAYMENT_DISPUTE', status: 'OPEN' },
              (t) => t.taskId === adminTaskId
            ),
          (t) => t !== undefined
        );
        expect(task).toMatchObject({ orderId, paymentId: R });
        expect(logDelta(insBefore, after, 'PAYMENT_DISPUTE_OPENED')).toBe(1);
        expect(
          after.orderLogs.find((l) => l.actionType === 'PAYMENT_DISPUTE_OPENED')
        ).toMatchObject({
          operatorRole: 'OWNER',
          payload: { description: '保母遲未退款', modificationId: mod, paymentId: R, adminTaskId }
        });
        const tally = (i: OrderInspection) => {
          const m = new Map<string, number>();
          for (const n of i.notifications) {
            const k = `${n.type}:${n.recipientRole}`;
            m.set(k, (m.get(k) ?? 0) + 1);
          }
          return m;
        };
        const pre = tally(insBefore);
        const added = [...tally(after)].flatMap(([k, c]) => Array(c - (pre.get(k) ?? 0)).fill(k));
        expect(added).toEqual(['PAYMENT_DISPUTE_OPENED:SITTER']);
        expect(after.notifications.filter((n) => n.recipientRole === 'ADMIN')).toHaveLength(0);
        const n = await awaitNotification(request, sitter, {
          type: 'PAYMENT_DISPUTE_OPENED',
          role: 'SITTER',
          predicate: (x) => x.linkPath.includes(orderId)
        });
        expect(`${n.title}${n.content}`).toContain('訂單已進入爭議處理');
        return { adminTasks: after.adminTasks, task, notification: n };
      }
    );
    const adminPage = await openBrowserAs(browser, extra.admin);
    await step('J4-29 admin /admin/tasks：出現該待辦', adminPage, async () => {
      await adminPage.goto('/admin/tasks');
      await expect(adminPage.getByTestId(`admin-task-item-${adminTaskId}`)).toBeVisible();
    });

    const snap = await apiStep('J4-30 快照 E19、E10、E12（R）', async () => ({
      e19: unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19'),
      e10: unwrap(await orderApi.listPayments(request, owner, orderId), 'E10'),
      e12: unwrap(await orderApi.listSubmissions(request, owner, orderId, R), 'E12')
    }));
    const sitterPage = await openBrowserAs(browser, sitter);
    await step('J4-30 保母協商頁：無上傳 / 撤回 / 申報、爭議提示', sitterPage, async () => {
      await sitterPage.goto(modPath(orderId, mod));
      await expect(sitterPage.getByTestId('modification-detail-disputed-banner')).toHaveText(
        '訂單爭議處理中，請等候平台處理'
      );
      for (const id of [
        'proof-submit-btn',
        'modification-btn-withdraw',
        'modification-btn-payment-dispute'
      ]) {
        await expect(sitterPage.getByTestId(id)).toHaveCount(0);
      }
    });
    await step('J4-30 保母訂單詳情：爭議橫幅', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${orderId}`);
      await expect(sitterPage.getByTestId('sitter-order-detail-disputed-banner')).toBeVisible();
    });
    await apiStep(
      'J4-30 sitter E11 / E22、owner E17 / E24 → 皆 409 ORDER_STATE_CONFLICT（DISPUTED）；快照不變',
      async () => {
        const rs = [
          await orderApi.submitPaymentProof(request, sitter, orderId, R, {
            lastFive: '44444',
            file: pngUpload()
          }),
          await orderApi.withdrawModification(request, sitter, orderId, mod),
          await orderApi.initiateModification(request, owner, orderId, {
            type: 'CHANGE',
            addItems: [addItem(p, 8)],
            reason: '測試'
          }),
          await orderApi.openPaymentDispute(request, owner, orderId, '再次申報')
        ];
        for (const r of rs)
          expectApiError(r, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'DISPUTED' });
        expect(unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19')).toEqual(
          snap.e19
        );
        expect(unwrap(await orderApi.listPayments(request, owner, orderId), 'E10')).toEqual(
          snap.e10
        );
        expect(unwrap(await orderApi.listSubmissions(request, owner, orderId, R), 'E12')).toEqual(
          snap.e12
        );
        const ins = await inspectOrder(request, orderId);
        expect(ins.adminTasks).toHaveLength(1);
        expect(ins.adminTasks[0].status).toBe('OPEN');
        return rs.map((r) => r.error);
      }
    );

    const T0 = await apiStep(
      'J4-31 admin E27 200：DISPUTED、變更 / 付款 / 待辦 / log、可 MEDIATE',
      async () => {
        const d = unwrap(await orderApi.getAdminOrder(request, extra.admin, orderId), 'E27');
        expect(d.status).toBe('DISPUTED');
        expect(d.modifications?.find((m) => m.modificationId === mod)?.status).toBe(
          'AWAITING_REFUND'
        );
        expect(d.payments?.find((x) => x.paymentId === R)?.status).toBe('UNPAID');
        expect(d.adminTasks?.find((t) => t.taskId === adminTaskId)?.status).toBe('OPEN');
        expect((d.logs ?? []).map((l) => l.actionType)).toContain('PAYMENT_DISPUTE_OPENED');
        expect(d.allowedActions).toContain('MEDIATE');
        return d.quote?.totalAmount ?? 0;
      }
    );
    await step(
      'J4-31 admin /admin/orders/{order}：顯示變更與付款資訊、無可編輯變更或付款金額的輸入',
      adminPage,
      async () => {
        await adminPage.goto(`/admin/orders/${orderId}`);
        const view = adminPage.getByTestId('admin-order-detail');
        await expect(view).toContainText('變更紀錄');
        await expect(adminPage.getByTestId(`payment-block-${R}`)).toBeVisible();
        await expect(adminPage.locator('[data-testid^="modification-input-"]')).toHaveCount(0);
        await expect(adminPage.locator('[data-testid^="payment-block-"] input')).toHaveCount(0);
      }
    );

    const t0 = await serverMs(request, owner, orderId);
    const insMed = await inspectOrder(request, orderId);
    await apiStep(
      'J4-32 E29 { basis }（無調整款）→ 200 CANCELLED、無調整款；變更 REJECTED、R VOID、行程全取消；總額不變；待辦 RESOLVED；ORDER_MEDIATED',
      async () => {
        // 2026-12-24 起頂層 basis 必填（PRD-020 BR-9、SD-ORDER E29）；不送 adjustment = 不登記調解退款
        const r = await orderApi.adminMediate(request, extra.admin, orderId, {
          basis: '雙方同意取消變更'
        });
        expect(r.status).toBe(200);
        expect(r.body).toMatchObject({ status: 'CANCELLED', adjustmentPaymentIds: [] });
        const t1 = await serverMs(request, owner, orderId);
        const m = unwrap(await orderApi.getModification(request, owner, orderId, mod), 'E19');
        expect(m.status).toBe('REJECTED');
        expectBetween(m.endedAt, t0, t1, 'endedAt');
        const pays = unwrap(await orderApi.listPayments(request, owner, orderId), 'E10');
        const rp = pays.find((x) => x.paymentId === R);
        expect(rp?.status).toBe('VOID');
        expect(rp?.voidedAt).toBeTruthy();
        expect(pays.find((x) => x.purpose === 'INITIAL')?.status).toBe('VERIFIED');
        expect(pays.some((x) => x.purpose === 'ADMIN_ADJUSTMENT')).toBe(false);
        const f1 = unwrap(await fulfillApi.listVisits(request, owner, orderId), 'F1').visits;
        expect(
          f1.filter((v) => [V1, V2, V3].includes(v.visitId)).every((v) => v.status === 'CANCELLED')
        ).toBe(true);
        const after = await awaitInspect(
          request,
          orderId,
          (i) => notiDelta(insMed, i, 'ORDER_MEDIATED') >= 2
        );
        const d = unwrap(await orderApi.getOrderDetail(request, owner, orderId), 'E2');
        expect(d.quote?.totalAmount).toBe(T0);
        expect(after.totalAmount).toBe(T0);
        expect(d.quote?.adjustments ?? []).toEqual([]);
        expect(d.netPaid).toBe(1500);
        expect(d.cancellation).toMatchObject({
          cancelledBy: 'ADMIN',
          reasonCode: 'ADMIN_MEDIATED'
        });
        const a = unwrap(await orderApi.getAdminOrder(request, extra.admin, orderId), 'E27');
        expect(a.status).toBe('CANCELLED');
        expect(a.adminTasks?.find((t) => t.taskId === adminTaskId)?.status).toBe('RESOLVED');
        expect((a.logs ?? []).map((l) => l.actionType)).toContain('ORDER_MEDIATED');
        const task = after.adminTasks.find((x) => x.taskId === adminTaskId);
        expect(task).toMatchObject({ status: 'RESOLVED', resolution: 'ADMIN_MEDIATED' });
        expectBetween(task?.resolvedAt, t0, t1, 'resolvedAt');
        const stillOpen = await findAdminTask(
          request,
          extra.admin,
          { type: 'MODIFICATION_PAYMENT_DISPUTE', status: 'OPEN' },
          (x) => x.orderId === orderId
        );
        expect(stillOpen).toBeUndefined();
        // TS J4-32「E28 OPEN 不再含此單」不分類型：本單所有待辦由 inspect 確認無 OPEN
        expect(after.adminTasks.filter((x) => x.status === 'OPEN')).toEqual([]);
        expect(logDelta(insMed, after, 'ORDER_MEDIATED')).toBe(1);
        const log = after.orderLogs.find((l) => l.actionType === 'ORDER_MEDIATED');
        expect(log?.operatorRole).toBe('ADMIN');
        expect(log?.payload).toMatchObject({ outcome: 'CANCELLED' });
        expect(log?.payload?.rejectedModificationIds).toContain(mod);
        expect(log?.payload?.resolvedAdminTaskIds).toContain(adminTaskId);
        expect(notiDelta(insMed, after, 'ORDER_MEDIATED')).toBe(2);
        return { e29: r.body, e19: m, e2: d, e27: a, adminTask: task, log };
      }
    );

    await step(
      'J4-33 飼主詳情：已取消、無申請變更 / 查看進行中變更 / 爭議橫幅、無報價調整列',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${orderId}`);
        await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已取消');
        for (const id of [
          'owner-order-detail-btn-modify',
          'owner-order-detail-btn-open-modification',
          'owner-order-detail-disputed-banner'
        ]) {
          await expect(ownerPage.getByTestId(id)).toHaveCount(0);
        }
        await expect(
          ownerPage.locator('[data-testid^="order-detail-quote-modification-"]')
        ).toHaveCount(0);
      }
    );
    await apiStep(
      'J4-33 owner E17（新增 D+8）→ 409 ORDER_STATE_CONFLICT（CANCELLED）；E18 仍 1 列',
      async () => {
        const r = await orderApi.initiateModification(request, owner, orderId, {
          type: 'CHANGE',
          addItems: [addItem(p, 8)],
          reason: '測試'
        });
        expectApiError(r, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'CANCELLED' });
        expect(
          unwrap(await orderApi.listModifications(request, owner, orderId), 'E18')
        ).toHaveLength(1);
        return { e17: r.error, D };
      }
    );

    await adminPage.context().close();
    await sitterPage.context().close();
    await ownerPage.context().close();
  });
});
