import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import type { OrderCardDto, OrderDetail } from '../../src/api/orderApi';
import type { VisitRow } from '../../src/api/fulfillApi';
import { step, apiStep } from '../support/evidence';
import { expectServicePeriod, servicePeriodText } from '../support/paymentAssertions';
import {
  type JourneyParties,
  type TestAccount,
  type TrackedCall,
  awaitOrderStatus,
  bootstrapOrder,
  bootstrapParties,
  expectSingleCall,
  forceVisitStatus,
  fulfillApi,
  guardTaipeiMidnight,
  inspectOrder,
  money,
  newRunId,
  openBrowserAs,
  orderApi,
  pollUntil,
  serverDate,
  tpe,
  trackApiCalls,
  unwrap
} from './helpers';

/**
 * TS-009 訂單結案、服務爭議回報與帳務總覽 —— 真後端步驟（CI = 正式站）。
 * 本檔範圍：PRD-009 BR-27 服務期間口徑（2027-01-01，SD-ORDER M41）修訂的步驟
 *   OC-14、OC-15（X2 末日行程變更取消）、OC-60（L1 收款列）、OC-71、OC-76（H 組，無有效行程退回原預約首末日）、
 *   §2.6 OC-80 ~ OC-84（SP1 原首日行程變更取消，CONFIRMED → IN_PROGRESS → COMPLETED）。
 * TS-009 其餘步驟（OC-01 ~ OC-13、OC-16 ~ OC-57、OC-61 ~ OC-68、OC-70、OC-72 ~ OC-75、OC-77）尚未有真後端 spec；
 * 可在 mock 驗的畫面見 e2e/order-completion.spec.ts、e2e/sitter-ledger.spec.ts。
 * 各 test 前置資料以「前置」apiStep 建立（TS §1.3 builder），不冒用其他 OC 步驟編號。
 * M41 部署到正式站後才可對正式站跑。
 *
 * - 每個 test 自己 provision 帳號與訂單，可獨立重跑；清除由 cleanup-e2e-journeys 負責（訂單、變更、行程、日誌、帳號）。
 * - 送單日期一律以 E31 serverTime 為準；d1…dn 依升冪，PERIOD(a, b) = servicePeriodText（SD-FRONTEND-SPEC §6.4.2）。
 * - 跨身分讀寫一律 pollUntil / awaitOrderStatus。
 */

const FEED_PLAN = {
  key: 'feed',
  title: '到府餵食',
  unitPrice: 500,
  petTypes: ['CAT'],
  active: true
};

/** TS §1.1：sitter（PRO、收款帳號、方案 feed 500、Email 偏好開）+ ownerA（飼主A，寵物 1 隻） */
async function setupParties(
  request: APIRequestContext,
  names: { sitter: string; owner: string }
): Promise<JourneyParties> {
  const p = await bootstrapParties(request, {
    runId: newRunId(),
    sitterName: names.sitter,
    ownerName: names.owner,
    sitter: { plans: [FEED_PLAN] }
  });
  guardTaipeiMidnight(p.serverTime);
  return p;
}

/** n 個自 serverDate(offset) 起連續的未來日期（升冪，= d1…dn） */
const datesFrom = (p: JourneyParties, offset: number, n: number) =>
  Array.from({ length: n }, (_, i) => serverDate(p, offset + i));

const sortVisits = (vs: VisitRow[]) =>
  [...vs].sort(
    (a, b) => a.serviceDate.localeCompare(b.serviceDate) || a.sequenceInDay - b.sequenceInDay
  );

async function visitsOf(request: APIRequestContext, a: TestAccount, orderId: string) {
  return sortVisits(unwrap(await fulfillApi.listVisits(request, a, orderId), 'F1').visits);
}

interface MkOrder {
  orderId: string;
  dates: string[];
  /** F1 依 serviceDate 排序的 V1…Vn */
  V: string[];
}

/** TS §1.2 MK-CONFIRMED(owner, sitter, n)：E1（feed × dates × 1 次）→ E6 → E11 → E14 */
async function mkConfirmed(
  request: APIRequestContext,
  p: JourneyParties,
  dates: string[]
): Promise<MkOrder> {
  const o = await bootstrapOrder(request, p, {
    until: 'CONFIRMED',
    groups: [{ planId: p.plans.feed, dates, dailyCount: 1, petIds: [p.pets.cat1] }]
  });
  expect(o.booked).toEqual({ first: dates[0], last: dates[dates.length - 1] });
  const visits = await visitsOf(request, p.owner, o.orderId);
  expect(visits.map((v) => v.serviceDate)).toEqual(dates);
  return { orderId: o.orderId, dates, V: visits.map((v) => v.visitId) };
}

/** TS §1.2 DONE+LOG(Vx) */
const doneLog = async (request: APIRequestContext, visitId: string) =>
  unwrap(
    await forceVisitStatus(request, visitId, { status: 'DONE', careLogSubmitted: true }),
    `FT1 DONE+LOG ${visitId}`
  );

/** TS §1.2 MK-INPROGRESS：MK-CONFIRMED → FT1 V1 IN_PROGRESS */
async function mkInProgress(request: APIRequestContext, p: JourneyParties, dates: string[]) {
  const o = await mkConfirmed(request, p, dates);
  unwrap(await forceVisitStatus(request, o.V[0], { status: 'IN_PROGRESS' }), 'FT1 IN_PROGRESS');
  await awaitOrderStatus(request, p.owner, o.orderId, ['IN_PROGRESS']);
  return o;
}

/** sitter E17（CHANGE、移除 removeVisitIds、加價 500 維持原總額）→ owner E23 → SETTLED（diff=0） */
async function sitterRemoveKeepTotal(
  request: APIRequestContext,
  p: JourneyParties,
  orderId: string,
  removeVisitIds: string[],
  reason: string
) {
  const e17 = unwrap(
    await orderApi.initiateModification(request, p.sitter, orderId, {
      type: 'CHANGE',
      removeVisitIds,
      surchargeAmount: 500,
      adjustmentReason: '維持原總額',
      reason
    }),
    'E17'
  );
  expect(e17).toMatchObject({ status: 'QUOTED', diff: 0 });
  await pollUntil(
    () => orderApi.getModification(request, p.owner, orderId, e17.modificationId),
    (r) => r.ok && r.body.status === 'QUOTED'
  );
  const e23 = unwrap(
    await orderApi.acceptModification(request, p.owner, orderId, e17.modificationId),
    'E23'
  );
  expect(e23.status).toBe('SETTLED');
  return { e17, e23 };
}

/** ownerA E25（API；新 key）→ COMPLETED */
async function completeByApi(request: APIRequestContext, p: JourneyParties, orderId: string) {
  const r = unwrap(await orderApi.completeOrder(request, p.owner, orderId), 'E25');
  expect(r.status).toBe('COMPLETED');
  return awaitOrderStatus(request, p.sitter, orderId, ['COMPLETED']);
}

const periodOf = (d: Pick<OrderDetail | OrderCardDto, 'firstServiceDate' | 'lastServiceDate'>) => ({
  firstServiceDate: d.firstServiceDate,
  lastServiceDate: d.lastServiceDate
});

/** E3 / E4 某分頁中的該筆卡片（跨身分讀取以 poll 等一致） */
async function cardOf(
  request: APIRequestContext,
  a: TestAccount,
  tab: 'ACTIVE' | 'HISTORY',
  orderId: string,
  pred: (c: OrderCardDto) => boolean = () => true
): Promise<OrderCardDto> {
  const res = await pollUntil(
    () => orderApi.listOrders(request, a, { tab }),
    (r) => r.ok && r.body.content.some((c) => c.orderId === orderId && pred(c))
  );
  return res.body.content.find((c) => c.orderId === orderId) as OrderCardDto;
}

async function callBody<T>(call: TrackedCall): Promise<T> {
  await expect.poll(() => call.responseBody !== undefined).toBe(true);
  return call.responseBody as T;
}

const closePages = async (...pages: Page[]) => {
  for (const pg of pages) await pg.context().close();
};

// ============================================================================
// §2.6 SP1：原首日行程因變更取消 → 各處首日 = d2
// ============================================================================

test.describe('TS-009 §2.6 服務期間取有效行程首末日（SP1）', () => {
  test.setTimeout(300_000);

  test('OC-80 ~ OC-84：SP1 原首日 V1 變更取消後，列表卡 / 詳情 / 結案後 / 歷史卡 / 收款列首日皆為 d2', async ({
    request,
    browser
  }) => {
    const p = await setupParties(request, { sitter: '保母S', owner: '飼主A' });
    const [d1, d2, d3] = datesFrom(p, 3, 3);
    const PERIOD = servicePeriodText(d2, d3);
    let sp: MkOrder = { orderId: '', dates: [], V: [] };

    // ---- OC-80 ----
    await apiStep(
      'OC-80 建立 SP1：MK-CONFIRMED n=3 → sitterS E17 移除 V1、加價 500 → ownerA E23；F1 V1 CANCELLED、V2 / V3 PENDING；E3 / E4 ACTIVE 首末 = d2、d3',
      async () => {
        sp = await mkConfirmed(request, p, [d1, d2, d3]);
        const { e17, e23 } = await sitterRemoveKeepTotal(
          request,
          p,
          sp.orderId,
          [sp.V[0]],
          '首日取消'
        );
        const visits = (
          await pollUntil(
            () => fulfillApi.listVisits(request, p.sitter, sp.orderId),
            (r) =>
              r.ok && r.body.visits.some((v) => v.visitId === sp.V[0] && v.status === 'CANCELLED')
          )
        ).body.visits;
        const status = Object.fromEntries(visits.map((v) => [v.visitId, v.status]));
        expect(status).toEqual({
          [sp.V[0]]: 'CANCELLED',
          [sp.V[1]]: 'PENDING',
          [sp.V[2]]: 'PENDING'
        });
        const e3 = await cardOf(request, p.owner, 'ACTIVE', sp.orderId);
        expect(e3).toMatchObject({
          status: 'CONFIRMED',
          firstServiceDate: d2,
          lastServiceDate: d3
        });
        const e4 = await cardOf(
          request,
          p.sitter,
          'ACTIVE',
          sp.orderId,
          (c) => c.firstServiceDate === d2
        );
        expect(e4).toMatchObject({
          status: 'CONFIRMED',
          firstServiceDate: d2,
          lastServiceDate: d3
        });
        return { dates: { d1, d2, d3 }, e17, e23, f1: status, e3, e4 };
      }
    );

    const ownerPage = await openBrowserAs(browser, p.owner);
    const sitterPage = await openBrowserAs(browser, p.sitter);
    await step(
      `OC-80 ownerA /owner/orders 點 owner-orders-tab-active：owner-order-card-{SP1} 含「${PERIOD}」、不含 d1`,
      ownerPage,
      async () => {
        await ownerPage.goto('/owner/orders');
        await ownerPage.getByTestId('owner-orders-tab-active').click();
        const card = ownerPage.getByTestId(`owner-order-card-${sp.orderId}`);
        await expect(card).toContainText(PERIOD);
        await expect(card).not.toContainText(d1);
        return { card: await card.innerText() };
      }
    );
    await step(
      `OC-80 sitterS /sitter/orders 點 sitter-orders-tab-active：sitter-order-card-{SP1} 含「${PERIOD}」、不含 d1`,
      sitterPage,
      async () => {
        await sitterPage.goto('/sitter/orders');
        await sitterPage.getByTestId('sitter-orders-tab-active').click();
        const card = sitterPage.getByTestId(`sitter-order-card-${sp.orderId}`);
        await expect(card).toContainText(PERIOD);
        await expect(card).not.toContainText(d1);
        return { card: await card.innerText() };
      }
    );

    // ---- OC-81 ----
    const [V1, V2, V3] = sp.V;
    await step(
      `OC-81 ownerA 開 /owner/orders/{SP1}：owner-order-detail-service-period =「${PERIOD}」、V1 行程列標示已取消、V2 / V3 可見`,
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${sp.orderId}`);
        await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已確認');
        const shown = await expectServicePeriod(ownerPage, 'OWNER', d2, d3);
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-row-${V2}`)).toBeVisible();
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-row-${V3}`)).toBeVisible();
        // TS OC-81（2027-01-01 修正，PRD-008 §4 第 1 點）：飼主行程清單含 CANCELLED 並標示「已取消」
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-row-${V1}`)).toBeVisible();
        const v1Status = ownerPage.getByTestId(`owner-order-detail-visit-status-${V1}`);
        await expect(v1Status).toHaveAttribute('data-status', 'CANCELLED');
        await expect(v1Status).toHaveText('已取消');
        return {
          servicePeriod: shown,
          v1Status: await v1Status.textContent()
        };
      }
    );
    await step(
      `OC-81 sitterS 開 /sitter/orders/{SP1}：sitter-order-detail-service-period =「${PERIOD}」`,
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${sp.orderId}`);
        await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('已確認');
        return { servicePeriod: await expectServicePeriod(sitterPage, 'SITTER', d2, d3) };
      }
    );
    await apiStep(
      'OC-81 ownerA、sitterS E2：CONFIRMED、firstServiceDate = d2、lastServiceDate = d3；visits[] 只含 V2、V3 且首末 = visits[] 最早 / 最晚 serviceDate',
      async () => {
        const out: Record<string, unknown> = {};
        for (const [label, a] of [
          ['owner', p.owner],
          ['sitter', p.sitter]
        ] as const) {
          const d = unwrap(await orderApi.getOrderDetail(request, a, sp.orderId), `${label} E2`);
          expect(d.status).toBe('CONFIRMED');
          expect(periodOf(d)).toEqual({ firstServiceDate: d2, lastServiceDate: d3 });
          const vs = [...(d.visits ?? [])].sort((x, y) =>
            x.serviceDate.localeCompare(y.serviceDate)
          );
          expect(vs.map((v) => v.visitId).sort()).toEqual([V2, V3].sort());
          expect(vs[0].serviceDate).toBe(d.firstServiceDate);
          expect(vs[vs.length - 1].serviceDate).toBe(d.lastServiceDate);
          out[label] = { ...periodOf(d), visits: vs };
        }
        return out;
      }
    );

    // ---- OC-82 ----
    await apiStep(
      'OC-82 FT1 V2 IN_PROGRESS → E2 IN_PROGRESS → DONE+LOG(V2) → DONE+LOG(V3)',
      async () => {
        unwrap(
          await forceVisitStatus(request, V2, { status: 'IN_PROGRESS' }),
          'FT1 V2 IN_PROGRESS'
        );
        const d = await awaitOrderStatus(request, p.owner, sp.orderId, ['IN_PROGRESS']);
        await doneLog(request, V2);
        await doneLog(request, V3);
        const ready = await pollUntil(
          () => orderApi.getOrderDetail(request, p.owner, sp.orderId),
          (r) => r.ok && (r.body.allowedActions ?? []).includes('COMPLETE')
        );
        return { statusAfterFt1: d.status, allowedActions: ready.body.allowedActions };
      }
    );
    const e25Calls = trackApiCalls(ownerPage, 'POST', `/api/orders/${sp.orderId}/complete`);
    await step('OC-82 ownerA 重新整理詳情點確認結案：確認框', ownerPage, async () => {
      await ownerPage.reload();
      await expect(ownerPage.getByTestId('owner-order-detail-btn-complete')).toBeVisible();
      await ownerPage.getByTestId('owner-order-detail-btn-complete').click();
      await expect(
        ownerPage.getByText('確認結案後將無法再回報服務問題，確定要結案嗎？')
      ).toBeVisible();
    });
    let completedAt = '';
    await step(
      `OC-82 點確認 → 重新整理：已結案、owner-order-detail-completed-at、service-period =「${PERIOD}」（不含 d1）`,
      ownerPage,
      async () => {
        await ownerPage.getByTestId('owner-order-complete-btn-confirm').click();
        await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已結案');
        completedAt = (
          await callBody<{ completedAt: string }>(await expectSingleCall(e25Calls, 'E25', 200))
        ).completedAt;
        await ownerPage.reload();
        await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(ownerPage.getByTestId('owner-order-detail-completed-at')).toHaveText(
          tpe(completedAt)
        );
        const shown = await expectServicePeriod(ownerPage, 'OWNER', d2, d3);
        await expect(ownerPage.getByTestId(shown.testId)).not.toContainText(d1);
        return { completedAt, servicePeriod: shown };
      }
    );
    await step(
      `OC-82 sitterS 重新整理詳情：已結案、sitter-order-detail-completed-at 同飼主、service-period =「${PERIOD}」`,
      sitterPage,
      async () => {
        await awaitOrderStatus(request, p.sitter, sp.orderId, ['COMPLETED']);
        await sitterPage.reload();
        await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(sitterPage.getByTestId('sitter-order-detail-completed-at')).toHaveText(
          tpe(completedAt)
        );
        const shown = await expectServicePeriod(sitterPage, 'SITTER', d2, d3);
        await expect(sitterPage.getByTestId(shown.testId)).not.toContainText(d1);
        return { servicePeriod: shown };
      }
    );
    await apiStep(
      'OC-82 E25 200 COMPLETED；雙方 E2 firstServiceDate = d2、lastServiceDate = d3（不等於下單首日 d1）',
      async () => {
        const call = await expectSingleCall(e25Calls, 'E25', 200);
        const res = await callBody<Record<string, string>>(call);
        expect(res).toMatchObject({ orderId: sp.orderId, status: 'COMPLETED' });
        const out: Record<string, unknown> = { e25: res };
        for (const [label, a] of [
          ['owner', p.owner],
          ['sitter', p.sitter]
        ] as const) {
          const d = await awaitOrderStatus(request, a, sp.orderId, ['COMPLETED']);
          expect(periodOf(d)).toEqual({ firstServiceDate: d2, lastServiceDate: d3 });
          expect(d.firstServiceDate).not.toBe(d1);
          out[label] = { status: d.status, completedAt: d.completedAt, ...periodOf(d) };
        }
        return out;
      }
    );

    // ---- OC-83 ----
    await step(
      `OC-83 ownerA /owner/orders 點 owner-orders-tab-history：owner-order-card-{SP1} 已結案、含「${PERIOD}」、不含 d1`,
      ownerPage,
      async () => {
        await ownerPage.goto('/owner/orders');
        await ownerPage.getByTestId('owner-orders-tab-history').click();
        const card = ownerPage.getByTestId(`owner-order-card-${sp.orderId}`);
        await expect(card.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(card).toContainText(PERIOD);
        await expect(card).not.toContainText(d1);
        return { card: await card.innerText() };
      }
    );
    await apiStep(
      'OC-83 E3 tab=HISTORY 的 SP1：COMPLETED、firstServiceDate = d2、lastServiceDate = d3、netPaid = 1500',
      async () => {
        const c = await cardOf(request, p.owner, 'HISTORY', sp.orderId);
        expect(c).toMatchObject({
          status: 'COMPLETED',
          firstServiceDate: d2,
          lastServiceDate: d3,
          netPaid: 1500
        });
        return c;
      }
    );

    // ---- OC-84 ----
    let serverMonth = '';
    await apiStep(
      'OC-84 E30 month={serverMonth} 的 SP1：COMPLETED、netPaid = 1500、firstServiceDate = d2、lastServiceDate = d3',
      async () => {
        const probe = unwrap(
          await orderApi.getSitterLedger(request, p.sitter, serverDate(p, 0).slice(0, 7)),
          'E30'
        );
        serverMonth = probe.serverMonth;
        const ledger = (
          await pollUntil(
            () => orderApi.getSitterLedger(request, p.sitter, serverMonth),
            (r) => r.ok && r.body.orders.some((o) => o.orderId === sp.orderId)
          )
        ).body;
        const row = ledger.orders.find((o) => o.orderId === sp.orderId);
        expect(row).toMatchObject({
          status: 'COMPLETED',
          netPaid: 1500,
          firstServiceDate: d2,
          lastServiceDate: d3
        });
        return { serverMonth, row };
      }
    );
    await step(
      `OC-84 sitterS 開 /sitter/ledger（預設 serverMonth）：sitter-ledger-item-{SP1} 含「${PERIOD}」、不含 d1、已結案、$ 1,500`,
      sitterPage,
      async () => {
        await sitterPage.goto('/sitter/ledger');
        await expect(sitterPage.getByTestId('sitter-ledger-select-month')).toHaveValue(serverMonth);
        const row = sitterPage.getByTestId(`sitter-ledger-item-${sp.orderId}`);
        await expect(row).toContainText(PERIOD);
        await expect(row).not.toContainText(d1);
        await expect(row.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(row).toContainText(money(1500));
        return { row: await row.innerText() };
      }
    );
    await closePages(ownerPage, sitterPage);
  });
});

// ============================================================================
// §2.1 OC-14 / OC-15：X2 末日行程 V3 變更取消後結案
// ============================================================================

test.describe('TS-009 §2.1 已結案詳情的服務期間（X2）', () => {
  test.setTimeout(300_000);

  test('OC-14 / OC-15：X2 末日 V3 因變更取消並結案 → 雙方詳情服務期間 = d1 ~ d2', async ({
    request,
    browser
  }) => {
    const p = await setupParties(request, { sitter: '保母S', owner: '飼主A' });
    const [d1, d2, d3] = datesFrom(p, 3, 3);
    const PERIOD = servicePeriodText(d1, d2);
    let x2: MkOrder = { orderId: '', dates: [], V: [] };
    let completedAt = '';

    await apiStep(
      '前置 X2（TS §1.3；OC-05 / OC-08 / OC-10 的 API 前置，非該步驟完整驗證）：MK-INPROGRESS n=3 → sitterS E17 移除 V3 加價 500 → ownerA E23 SETTLED → DONE+LOG(V1) → CLOSED(V2) → E25 COMPLETED',
      async () => {
        x2 = await mkInProgress(request, p, [d1, d2, d3]);
        const { e17, e23 } = await sitterRemoveKeepTotal(
          request,
          p,
          x2.orderId,
          [x2.V[2]],
          '少一次到府'
        );
        await doneLog(request, x2.V[0]);
        unwrap(
          await forceVisitStatus(request, x2.V[1], { status: 'CLOSED_BY_SYSTEM' }),
          'FT1 CLOSED V2'
        );
        await pollUntil(
          () => orderApi.getOrderDetail(request, p.owner, x2.orderId),
          (r) => r.ok && (r.body.allowedActions ?? []).includes('COMPLETE')
        );
        const d = await completeByApi(request, p, x2.orderId);
        completedAt = d.completedAt ?? '';
        const f1 = await visitsOf(request, p.sitter, x2.orderId);
        expect(f1.find((v) => v.visitId === x2.V[2])?.status).toBe('CANCELLED');
        return {
          dates: { d1, d2, d3 },
          e17,
          e23,
          completedAt,
          f1: f1.map((v) => ({ visitId: v.visitId, serviceDate: v.serviceDate, status: v.status }))
        };
      }
    );

    const ownerPage = await openBrowserAs(browser, p.owner);
    const [V1] = x2.V;
    await step(
      `OC-14 ownerA 開 /owner/orders/{X2}：已結案、completed-at、service-period =「${PERIOD}」（不含 d3）、V1 行程列、無結案 / 回報 / 變更 / 付款元件`,
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${x2.orderId}`);
        await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(ownerPage.getByTestId('owner-order-detail-completed-at')).toHaveText(
          tpe(completedAt)
        );
        const shown = await expectServicePeriod(ownerPage, 'OWNER', d1, d2);
        await expect(ownerPage.getByTestId(shown.testId)).not.toContainText(d3);
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-row-${V1}`)).toBeVisible();
        for (const id of [
          'owner-order-detail-btn-complete',
          'owner-order-detail-btn-report-issue',
          'owner-order-detail-btn-modify',
          'proof-submit-btn'
        ]) {
          await expect(ownerPage.getByTestId(id)).toHaveCount(0);
        }
        return { servicePeriod: shown };
      }
    );
    await step(
      `OC-14 點 owner-order-detail-btn-view-log-{V1}：owner-care-log-view 可見`,
      ownerPage,
      async () => {
        await ownerPage.getByTestId(`owner-order-detail-btn-view-log-${V1}`).click();
        await expect(ownerPage.getByTestId('owner-care-log-view')).toBeVisible();
      }
    );
    await apiStep(
      'OC-14 ownerA E2：firstServiceDate = d1、lastServiceDate = d2（不是 d3）',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, x2.orderId), 'E2');
        expect(periodOf(d)).toEqual({ firstServiceDate: d1, lastServiceDate: d2 });
        expect(d.lastServiceDate).not.toBe(d3);
        return periodOf(d);
      }
    );

    const sitterPage = await openBrowserAs(browser, p.sitter);
    await step(
      `OC-15 sitterS 開 /sitter/orders/{X2}：已結案、completed-at 同 OC-14、service-period =「${PERIOD}」、無操作按鈕與自動結案時間`,
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${x2.orderId}`);
        await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(sitterPage.getByTestId('sitter-order-detail-completed-at')).toHaveText(
          tpe(completedAt)
        );
        const shown = await expectServicePeriod(sitterPage, 'SITTER', d1, d2);
        for (const id of [
          'sitter-order-detail-btn-modify',
          'sitter-order-detail-btn-cancel',
          'sitter-order-detail-auto-complete-at'
        ]) {
          await expect(sitterPage.getByTestId(id)).toHaveCount(0);
        }
        return { servicePeriod: shown };
      }
    );
    await apiStep(
      'OC-15 sitterS E2：firstServiceDate / lastServiceDate 與 OC-14 相同',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, p.sitter, x2.orderId), 'E2');
        expect(periodOf(d)).toEqual({ firstServiceDate: d1, lastServiceDate: d2 });
        return periodOf(d);
      }
    );
    await closePages(ownerPage, sitterPage);
  });
});

// ============================================================================
// §2.4 OC-60：收款列服務期間（L1 ~ L4）
// ============================================================================

test.describe('TS-009 §2.4 保母帳務總覽（L 組）', () => {
  test.setTimeout(300_000);

  test('OC-60：只列已結案 L1（含服務期間），L2 / L3 / L4 不列', async ({ request, browser }) => {
    const p = await setupParties(request, { sitter: '保母L', owner: '飼主A' });
    const L1d = datesFrom(p, 3, 2);
    let L: Record<'L1' | 'L2' | 'L3' | 'L4', string> = { L1: '', L2: '', L3: '', L4: '' };
    let l1CompletedAt = '';

    await apiStep(
      '前置 L 組（TS §1.3）：L1 MK-INPROGRESS n=2 → DONE+LOG ×2 → E25；L2 E1 → E6 → E8 withdraw；L3 MK-INPROGRESS n=2；L4 MK-INPROGRESS n=2 → DONE+LOG ×2 → E26',
      async () => {
        const l1 = await mkInProgress(request, p, L1d);
        await doneLog(request, l1.V[0]);
        await doneLog(request, l1.V[1]);
        await pollUntil(
          () => orderApi.getOrderDetail(request, p.owner, l1.orderId),
          (r) => r.ok && (r.body.allowedActions ?? []).includes('COMPLETE')
        );
        l1CompletedAt = (await completeByApi(request, p, l1.orderId)).completedAt ?? '';

        const l2 = await bootstrapOrder(request, p, {
          until: 'PENDING_PAYMENT',
          groups: [
            {
              planId: p.plans.feed,
              dates: datesFrom(p, 6, 2),
              dailyCount: 1,
              petIds: [p.pets.cat1]
            }
          ]
        });
        unwrap(
          await orderApi.withdrawOrder(request, p.owner, l2.orderId, {
            expectedStatus: 'PENDING_PAYMENT'
          }),
          'E8 withdraw L2'
        );
        await awaitOrderStatus(request, p.sitter, l2.orderId, ['CANCELLED']);

        const l3 = await mkInProgress(request, p, datesFrom(p, 9, 2));

        const l4 = await mkInProgress(request, p, datesFrom(p, 12, 2));
        await doneLog(request, l4.V[0]);
        await doneLog(request, l4.V[1]);
        await pollUntil(
          () => orderApi.getOrderDetail(request, p.owner, l4.orderId),
          (r) => r.ok && (r.body.allowedActions ?? []).includes('REPORT_SERVICE_ISSUE')
        );
        const e26 = unwrap(
          await orderApi.openServiceDispute(request, p.owner, l4.orderId, '服務爭議'),
          'E26 L4'
        );
        expect(e26.status).toBe('DISPUTED');
        await awaitOrderStatus(request, p.sitter, l4.orderId, ['DISPUTED']);
        L = { L1: l1.orderId, L2: l2.orderId, L3: l3.orderId, L4: l4.orderId };
        return { L, l1Dates: L1d, l1CompletedAt };
      }
    );

    let serverMonth = '';
    await apiStep(
      'OC-60 E30 serverMonth：totalIncome=1000、orders 恰 1 筆 L1（COMPLETED、飼主A、netPaid 1000、terminalAt = completedAt、首末 = L1.d1、L1.d2）；INSPECT(L2) INITIAL VOID',
      async () => {
        const probe = unwrap(
          await orderApi.getSitterLedger(request, p.sitter, serverDate(p, 0).slice(0, 7)),
          'E30'
        );
        serverMonth = probe.serverMonth;
        const ledger = (
          await pollUntil(
            () => orderApi.getSitterLedger(request, p.sitter, serverMonth),
            (r) => r.ok && r.body.orders.some((o) => o.orderId === L.L1)
          )
        ).body;
        expect(ledger.totalIncome).toBe(1000);
        expect(ledger.orders).toHaveLength(1);
        expect(ledger.orders[0]).toMatchObject({
          orderId: L.L1,
          status: 'COMPLETED',
          ownerDisplayName: '飼主A',
          netPaid: 1000,
          firstServiceDate: L1d[0],
          lastServiceDate: L1d[1]
        });
        expect(Date.parse(ledger.orders[0].terminalAt ?? '')).toBe(Date.parse(l1CompletedAt));
        const ins = await inspectOrder(request, L.L2);
        const initial = ins.payments.find((x) => x.purpose === 'INITIAL');
        expect(initial?.status).toBe('VOID');
        return { ledger, l2Initial: initial };
      }
    );

    const sitterPage = await openBrowserAs(browser, p.sitter);
    const PERIOD = servicePeriodText(L1d[0], L1d[1]);
    await step(
      `OC-60 sitterL 開 /sitter/ledger：月份 = serverMonth、總收入 $ 1,000、只有 L1（編號前 8 碼、飼主A、「${PERIOD}」、已結案、結束日、$ 1,000）`,
      sitterPage,
      async () => {
        await sitterPage.goto('/sitter/ledger');
        await expect(sitterPage.getByTestId('sitter-ledger-select-month')).toHaveValue(serverMonth);
        await expect(sitterPage.getByTestId('sitter-ledger-total-income')).toHaveText(money(1000));
        const row = sitterPage.getByTestId(`sitter-ledger-item-${L.L1}`);
        await expect(row).toBeVisible();
        await expect(sitterPage.locator('[data-testid^="sitter-ledger-item-"]')).toHaveCount(1);
        for (const id of [L.L2, L.L3, L.L4]) {
          await expect(sitterPage.getByTestId(`sitter-ledger-item-${id}`)).toHaveCount(0);
        }
        await expect(row).toContainText(`#${L.L1.slice(0, 8).toUpperCase()}`);
        await expect(row).toContainText('飼主A');
        await expect(row).toContainText(PERIOD);
        await expect(row.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(row).toContainText(tpe(l1CompletedAt).slice(0, 10));
        await expect(row).toContainText(money(1000));
        return { row: await row.innerText() };
      }
    );
    await closePages(sitterPage);
  });
});

// ============================================================================
// §2.5 OC-71 / OC-76：H 組（7 種狀態；無有效行程退回原預約首末日）
// ============================================================================

type HKey = 'PEND' | 'PP' | 'CONF' | 'INP' | 'DISP' | 'COMP' | 'CANC';

test.describe('TS-009 §2.5 歷史卡與詳情頁服務期間（H 組）', () => {
  test.setTimeout(420_000);

  test('OC-71 / OC-76：H 組 7 種狀態的歷史卡與詳情服務期間（H-PEND / H-PP / H-CANC 為原預約首末日）', async ({
    request,
    browser
  }) => {
    const p = await setupParties(request, { sitter: '保母H', owner: '飼主H' });
    const H = {} as Record<HKey, MkOrder>;
    const mk = (i: number) => datesFrom(p, 3 + i * 2, 2);
    const groupsOf = (dates: string[]) => [
      { planId: p.plans.feed, dates, dailyCount: 1, petIds: [p.pets.cat1] }
    ];

    await apiStep(
      '前置 H 組（TS §1.3，n=2）：H-PEND（E1）、H-PP（E1 → E6）、H-CONF、H-INP（DONE+LOG V1）、H-DISP（DONE+LOG ×2 → E26）、H-COMP（DONE+LOG ×2 → E25）、最後 H-CANC（E1 → E8 PENDING）',
      async () => {
        for (const [key, i, until] of [
          ['PEND', 0, 'PENDING'],
          ['PP', 1, 'PENDING_PAYMENT']
        ] as const) {
          const dates = mk(i);
          const o = await bootstrapOrder(request, p, { until, groups: groupsOf(dates) });
          H[key] = { orderId: o.orderId, dates, V: [] };
        }
        H.CONF = await mkConfirmed(request, p, mk(2));
        H.INP = await mkConfirmed(request, p, mk(3));
        await doneLog(request, H.INP.V[0]);
        await awaitOrderStatus(request, p.owner, H.INP.orderId, ['IN_PROGRESS']);

        H.DISP = await mkConfirmed(request, p, mk(4));
        await doneLog(request, H.DISP.V[0]);
        await doneLog(request, H.DISP.V[1]);
        await pollUntil(
          () => orderApi.getOrderDetail(request, p.owner, H.DISP.orderId),
          (r) => r.ok && (r.body.allowedActions ?? []).includes('REPORT_SERVICE_ISSUE')
        );
        unwrap(
          await orderApi.openServiceDispute(request, p.owner, H.DISP.orderId, '服務爭議'),
          'E26 H-DISP'
        );
        await awaitOrderStatus(request, p.owner, H.DISP.orderId, ['DISPUTED']);

        H.COMP = await mkConfirmed(request, p, mk(5));
        await doneLog(request, H.COMP.V[0]);
        await doneLog(request, H.COMP.V[1]);
        await pollUntil(
          () => orderApi.getOrderDetail(request, p.owner, H.COMP.orderId),
          (r) => r.ok && (r.body.allowedActions ?? []).includes('COMPLETE')
        );
        await completeByApi(request, p, H.COMP.orderId);

        const cancDates = mk(6);
        const canc = await bootstrapOrder(request, p, {
          until: 'PENDING',
          groups: groupsOf(cancDates)
        });
        unwrap(
          await orderApi.withdrawOrder(request, p.owner, canc.orderId, {
            expectedStatus: 'PENDING'
          }),
          'E8 withdraw H-CANC'
        );
        await awaitOrderStatus(request, p.sitter, canc.orderId, ['CANCELLED']);
        H.CANC = { orderId: canc.orderId, dates: cancDates, V: [] };
        return Object.fromEntries(
          Object.entries(H).map(([k, o]) => [`H-${k}`, { orderId: o.orderId, dates: o.dates }])
        );
      }
    );
    const PERIOD = (k: HKey) => servicePeriodText(H[k].dates[0], H[k].dates[1]);

    // ---- OC-71 ----
    const ownerPage = await openBrowserAs(browser, p.owner);
    await step(
      `OC-71 ownerH 歷史分頁：H-CANC 在 H-COMP 前；保母名稱、服務期間（H-COMP「${PERIOD('COMP')}」、H-CANC 原預約「${PERIOD('CANC')}」、無「—」）、狀態、終態日期、淨額`,
      ownerPage,
      async () => {
        await ownerPage.goto('/owner/orders');
        await ownerPage.getByTestId('owner-orders-tab-history').click();
        const canc = ownerPage.getByTestId(`owner-order-card-${H.CANC.orderId}`);
        const comp = ownerPage.getByTestId(`owner-order-card-${H.COMP.orderId}`);
        await expect(canc).toBeVisible();
        await expect(comp).toBeVisible();
        const ids = await ownerPage
          .locator('[data-testid^="owner-order-card-"]')
          .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
        expect(ids).toEqual([
          `owner-order-card-${H.CANC.orderId}`,
          `owner-order-card-${H.COMP.orderId}`
        ]);
        const e3 = unwrap(await orderApi.listOrders(request, p.owner, { tab: 'HISTORY' }), 'E3');
        const term = Object.fromEntries(e3.content.map((c) => [c.orderId, c.terminalAt ?? '']));
        await expect(comp).toContainText('保母H');
        await expect(comp).toContainText(PERIOD('COMP'));
        await expect(comp.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(comp).toContainText(tpe(term[H.COMP.orderId]).slice(0, 10));
        await expect(comp).toContainText(money(1000));
        await expect(canc).toContainText('保母H');
        await expect(canc).toContainText(PERIOD('CANC'));
        await expect(canc).not.toContainText('—');
        await expect(canc.getByTestId('order-status-badge')).toHaveText('已取消');
        await expect(canc).toContainText(tpe(term[H.CANC.orderId]).slice(0, 10));
        await expect(canc).toContainText(money(0));
        return { order: ids, comp: await comp.innerText(), canc: await canc.innerText() };
      }
    );
    await apiStep(
      'OC-71 E3 tab=HISTORY：content[0] = H-CANC、terminalAt 遞減；H-COMP netPaid 1000、H-CANC 0；首末 = 各自 d1、d2（不為 null）',
      async () => {
        const e3 = unwrap(await orderApi.listOrders(request, p.owner, { tab: 'HISTORY' }), 'E3');
        expect(e3.content.map((c) => c.orderId)).toEqual([H.CANC.orderId, H.COMP.orderId]);
        expect(Date.parse(e3.content[0].terminalAt ?? '')).toBeGreaterThan(
          Date.parse(e3.content[1].terminalAt ?? '')
        );
        const by = Object.fromEntries(e3.content.map((c) => [c.orderId, c]));
        expect(by[H.COMP.orderId]).toMatchObject({
          netPaid: 1000,
          firstServiceDate: H.COMP.dates[0],
          lastServiceDate: H.COMP.dates[1]
        });
        expect(by[H.CANC.orderId]).toMatchObject({
          netPaid: 0,
          firstServiceDate: H.CANC.dates[0],
          lastServiceDate: H.CANC.dates[1]
        });
        return e3.content;
      }
    );

    // ---- OC-76 ----
    const cases: [HKey, string, { rows: number; logs: number[] }][] = [
      ['CONF', 'CONFIRMED', { rows: 2, logs: [] }],
      ['INP', 'IN_PROGRESS', { rows: 2, logs: [0] }],
      ['DISP', 'DISPUTED', { rows: 2, logs: [0, 1] }],
      ['COMP', 'COMPLETED', { rows: 2, logs: [0, 1] }],
      ['PEND', 'PENDING', { rows: 0, logs: [] }],
      ['PP', 'PENDING_PAYMENT', { rows: 0, logs: [] }],
      ['CANC', 'CANCELLED', { rows: 0, logs: [] }]
    ];
    for (const [key, status, expected] of cases) {
      const o = H[key];
      await step(
        `OC-76 ownerH 開 H-${key}（${status}）：行程列 ${expected.rows}、查看日誌 ${expected.logs.map((i) => `V${i + 1}`).join('、') || '無'}、service-period 恰 1 個 =「${PERIOD(key)}」`,
        ownerPage,
        async () => {
          await ownerPage.goto(`/owner/orders/${o.orderId}`);
          await expect(ownerPage.getByTestId('order-status-badge')).toHaveAttribute(
            'data-status',
            status
          );
          const rows = ownerPage.locator('[data-testid^="owner-order-detail-visit-row-"]');
          if (expected.rows) await expect(rows.first()).toBeVisible();
          await expect(rows).toHaveCount(expected.rows);
          await expect(
            ownerPage.locator('[data-testid^="owner-order-detail-btn-view-log-"]')
          ).toHaveCount(expected.logs.length);
          for (const i of expected.logs) {
            await expect(
              ownerPage.getByTestId(`owner-order-detail-btn-view-log-${o.V[i]}`)
            ).toBeVisible();
          }
          await expect(ownerPage.getByTestId('owner-order-detail-service-period')).toHaveCount(1);
          const shown = await expectServicePeriod(ownerPage, 'OWNER', o.dates[0], o.dates[1]);
          expect(shown.text).not.toContain('—');
          return { servicePeriod: shown };
        }
      );
    }
    const sitterPage = await openBrowserAs(browser, p.sitter);
    await step(
      `OC-76 sitterH 開 /sitter/orders/{H-CANC}：sitter-order-detail-service-period = ownerH H-CANC 同文字「${PERIOD('CANC')}」`,
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${H.CANC.orderId}`);
        await expect(sitterPage.getByTestId('order-status-badge')).toHaveAttribute(
          'data-status',
          'CANCELLED'
        );
        const shown = await expectServicePeriod(
          sitterPage,
          'SITTER',
          H.CANC.dates[0],
          H.CANC.dates[1]
        );
        expect(shown.text).not.toContain('—');
        return { servicePeriod: shown };
      }
    );
    await apiStep(
      'OC-76 ownerH 7 次 E2：firstServiceDate / lastServiceDate = 各自 d1、d2（不為 null）；H-CANC visits=[]；sitterH E2 H-CANC 首末相同',
      async () => {
        const out: Record<string, unknown> = {};
        for (const [key] of cases) {
          const o = H[key];
          const d = unwrap(
            await orderApi.getOrderDetail(request, p.owner, o.orderId),
            `E2 H-${key}`
          );
          expect(periodOf(d), `H-${key}`).toEqual({
            firstServiceDate: o.dates[0],
            lastServiceDate: o.dates[1]
          });
          if (key === 'CANC') expect(d.visits ?? []).toEqual([]);
          out[`H-${key}`] = { status: d.status, ...periodOf(d), visits: d.visits ?? [] };
        }
        const s = unwrap(
          await orderApi.getOrderDetail(request, p.sitter, H.CANC.orderId),
          'sitter E2 H-CANC'
        );
        expect(periodOf(s)).toEqual({
          firstServiceDate: H.CANC.dates[0],
          lastServiceDate: H.CANC.dates[1]
        });
        out['sitter H-CANC'] = periodOf(s);
        return out;
      }
    );
    await closePages(ownerPage, sitterPage);
  });
});
