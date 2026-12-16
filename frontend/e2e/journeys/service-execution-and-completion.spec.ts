import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import type { CareLogView, ChecklistItem, VisitRow } from '../../src/api/fulfillApi';
import { step, apiStep } from '../support/evidence';
import { addDaysYmd, taipeiDate } from '../support/orderFixtures';
import {
  type ApiResult,
  type CronResult,
  type JourneyParties,
  type OrderInspection,
  type TestAccount,
  type TrackedCall,
  apiAuthed,
  awaitEmailSuppressed,
  awaitInspect,
  awaitNotification,
  bootstrapOrder,
  bootstrapParties,
  businessLogs,
  countLogs,
  countNotifications,
  expectApiError,
  expectSignedCareLogMedia,
  expectSingleCall,
  fulfillApi,
  guardTaipeiMidnight,
  inspectOrder,
  makeNoisePng,
  money,
  newIdempotencyKey,
  newRunId,
  openBrowserAs,
  orderApi,
  pollUntil,
  provisionAndLogin,
  runCron,
  shiftDisputeWindow,
  shiftVisitTime,
  taipeiMidnightMs,
  tpe,
  trackApiCalls,
  unwrap,
  findAdminTask
} from './helpers';

/**
 * TS-JOURNEY-03：服務執行到結案（Approved 2026-11-22）。打真後端（CI = 正式站、真 GCS 直傳）。
 * 主線所有行程與日誌轉移都走正式端點；時間只用 FT2 平移、SHIFT-BASIS 平移結案基準，排程一律帶 `?orderId=`。
 * test：§2.1 主線（訂單 J，含 §3 J3-E1–E6）、§2.2 回報問題（JB）、§2.3 自動結案（JC）、§2.4 系統出口（JD）。
 */

const H = 3600_000;
const SLACK_MS = 1000;

interface J3Parties extends JourneyParties {
  planId: string;
  petId: string;
  D0: string;
}

/** §1.3 sitter（保母J3，PRO，方案 P1 到府餵食 500、三項 SOP、可預約涵蓋 D0–D+30）+ owner（飼主J3，咪咪） */
async function setupJ3(request: APIRequestContext): Promise<J3Parties> {
  const runId = newRunId();
  const localToday = taipeiDate(new Date().toISOString());
  const parties = await bootstrapParties(request, {
    runId,
    sitterName: '保母J3',
    ownerName: '飼主J3',
    sitter: {
      plans: [
        {
          key: 'P1',
          title: '到府餵食',
          unitPrice: 500,
          petTypes: ['CAT'],
          active: true,
          defaultTasks: ['餵乾糧', '換貓砂', '清水碗'],
          // 涵蓋 D0–D+30（前後各多 1 天，避免執行機與伺服器跨日誤差）
          bookableFrom: addDaysYmd(localToday, -1),
          bookableTo: addDaysYmd(localToday, 31)
        }
      ]
    },
    owner: { pets: [{ key: 'PET1', name: '咪咪', type: 'CAT' }] }
  });
  return {
    ...parties,
    planId: parties.plans.P1,
    petId: parties.pets.PET1,
    D0: taipeiDate(parties.serverTime)
  };
}

const sortVisits = (vs: VisitRow[]) =>
  [...vs].sort(
    (a, b) => a.serviceDate.localeCompare(b.serviceDate) || a.sequenceInDay - b.sequenceInDay
  );

async function visitsOf(request: APIRequestContext, a: TestAccount, orderId: string) {
  return sortVisits(unwrap(await fulfillApi.listVisits(request, a, orderId), 'F1').visits);
}

/**
 * §1.4 MK-CONFIRMED(groups) → 平移日期(第一個行程, shiftDays)（同 orderItem 整群組一起移）。
 * 回傳依 serviceDate、sequenceInDay 排序的行程。
 */
async function mkConfirmed(
  request: APIRequestContext,
  p: J3Parties,
  dates: string[],
  dailyCount: number,
  shiftDays: number
) {
  const order = await bootstrapOrder(request, p, {
    until: 'CONFIRMED',
    groups: [{ planId: p.planId, dates, dailyCount, petIds: [p.petId] }]
  });
  const before = await visitsOf(request, p.sitter, order.orderId);
  unwrap(
    await shiftVisitTime(request, before[0].visitId, { target: 'SERVICE_DATE', days: shiftDays }),
    'FT2 SERVICE_DATE'
  );
  const target = addDaysYmd(before[0].serviceDate, shiftDays);
  const visits = sortVisits(
    (
      await pollUntil(
        () => fulfillApi.listVisits(request, p.sitter, order.orderId),
        (r) => r.ok && r.body.visits.some((v) => v.serviceDate === target)
      )
    ).body.visits
  );
  return { orderId: order.orderId, visits };
}

const serverMs = async (request: APIRequestContext, a: TestAccount, orderId: string) =>
  Date.parse(unwrap(await orderApi.getOrderDetail(request, a, orderId), 'E2').serverTime);

const expectBetween = (iso: string | undefined, t0: number, t1: number, label: string) => {
  const v = Date.parse(iso ?? '');
  expect(v, `${label} ≥ t0`).toBeGreaterThanOrEqual(t0 - SLACK_MS);
  expect(v, `${label} ≤ t1`).toBeLessThanOrEqual(t1 + SLACK_MS);
};

const isoPlus = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
const sameInstant = (a: string | undefined, b: string | undefined) =>
  expect(a ? new Date(a).toISOString() : a).toBe(b ? new Date(b).toISOString() : b);

/** ZA(d) = d 日 00:00 Asia/Taipei + 72h */
const za = (ymd: string) => new Date(taipeiMidnightMs(ymd) + 72 * H).toISOString();

const cronCounts = (r: ApiResult<CronResult>) => ({
  processed: r.body?.processed,
  skipped: r.body?.skipped,
  failed: r.body?.failed
});

async function callBody<T>(call: TrackedCall): Promise<T> {
  await expect.poll(() => call.responseBody !== undefined).toBe(true);
  return call.responseBody as T;
}

/** 行程、日誌、檢核項、log 筆數指紋（§3 每步後確認不變） */
const fingerprint = (i: OrderInspection) => ({
  visits: i.fulfill.visits.map((v) => `${v.visitId}:${v.status}`).sort(),
  careLogs: i.fulfill.careLogs.map((c) => `${c.visitId}:${c.status}`).sort(),
  checklist: i.fulfill.checklistItems.map((c) => `${c.itemId}:${c.isCompleted}`).sort(),
  logs: businessLogs(i).length
});

const visitPanel = (page: Page) => page.getByTestId('sitter-visit-panel');

/** 送出日誌：點 sitter-care-log-btn-submit → 確認框「確認送出」 */
async function submitCareLogUI(page: Page) {
  await page.getByTestId('sitter-care-log-btn-submit').click();
  await page.getByRole('button', { name: '確認送出' }).click();
  await expect(page.getByTestId('sitter-care-log-input-text')).toHaveCount(0);
}

async function expectCareLogReadOnly(page: Page) {
  for (const id of [
    'sitter-care-log-input-text',
    'sitter-care-log-btn-save',
    'sitter-care-log-btn-submit',
    'sitter-care-log-btn-upload'
  ]) {
    await expect(page.getByTestId(id)).toHaveCount(0);
  }
  await expect(page.locator('[data-testid^="sitter-care-log-btn-delete-media-"]')).toHaveCount(0);
}

const COMPLETE_HINT = '所有行程完成且保母送出照護日誌後，即可確認結案';
const careLogNotice = (d: string, name: string) =>
  `${d} ${name} 的照護日誌已由保母回報，快來看看毛孩的近況吧！`;

test.describe('TS-JOURNEY-03 服務執行到結案', { tag: '@journey' }, () => {
  test.setTimeout(420_000);

  test('§2.1 主線：開始 → SOP → 結束 → 照片 + 日誌 → 飼主查看 → 第二行程 → 飼主確認結案（訂單 J）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision sitter / owner（§1.3）', () => setupJ3(request));
    guardTaipeiMidnight(p.serverTime);
    const { sitter, owner, D0 } = p;
    const extra = await apiStep('前置：provision sitterB / ownerB / admin（越權用）', async () => {
      const runId = newRunId();
      return {
        sitterB: await provisionAndLogin(request, {
          alias: 'sitterb',
          roles: ['SITTER'],
          displayName: '保母J3B',
          runId
        }),
        ownerB: await provisionAndLogin(request, {
          alias: 'ownerb',
          roles: ['OWNER'],
          displayName: '飼主J3B',
          runId
        }),
        admin: await provisionAndLogin(request, {
          alias: 'admin',
          roles: ['ADMIN'],
          displayName: '管理員J3',
          runId
        })
      };
    });
    const { orderId: J, visits } = await apiStep(
      '前置：MK-CONFIRMED P1 [D+1] × 每日 2 次（$ 1,000）→ 平移日期(V1, −1)',
      () => mkConfirmed(request, p, [addDaysYmd(D0, 1)], 2, -1)
    );
    const [V1, V2] = visits.map((v) => v.visitId);
    expect(visits.map((v) => v.serviceDate)).toEqual([D0, D0]);

    const sitterPage = await openBrowserAs(browser, sitter);
    const ownerPage = await openBrowserAs(browser, owner);

    await step(
      'J3-01 保母 /sitter/visits：今日依序 V1、V2「待執行」，無待處理區',
      sitterPage,
      async () => {
        await sitterPage.goto('/sitter/visits');
        const today = sitterPage.getByTestId('sitter-dashboard-section-today');
        const cards = today.locator('[data-testid^="sitter-dashboard-visit-card-"]');
        await expect(cards).toHaveCount(2);
        expect(
          await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
        ).toEqual([`sitter-dashboard-visit-card-${V1}`, `sitter-dashboard-visit-card-${V2}`]);
        await expect(sitterPage.getByTestId(`sitter-dashboard-visit-card-${V1}`)).toContainText(
          '到府餵食 第 1 次'
        );
        await expect(sitterPage.getByTestId(`sitter-dashboard-visit-card-${V2}`)).toContainText(
          '到府餵食 第 2 次'
        );
        for (const v of [V1, V2]) {
          await expect(sitterPage.getByTestId(`sitter-dashboard-visit-status-${v}`)).toHaveText(
            '待執行'
          );
        }
        await expect(sitterPage.getByTestId('sitter-dashboard-section-overdue')).toHaveCount(0);
      }
    );
    await apiStep('J3-01 F6：today = [V1, V2]、overdue = []', async () => {
      const f6 = unwrap(await fulfillApi.getSitterDashboard(request, sitter), 'F6');
      expect(f6.today.map((c) => c.visitId)).toEqual([V1, V2]);
      expect(f6.overdue).toEqual([]);
      return f6;
    });

    let items: ChecklistItem[] = [];
    await step(
      'J3-02 點開 V1：服務面板（名稱、日期、飼主、毛孩、待執行、可開始、3 項 SOP 停用、無日誌編輯）',
      sitterPage,
      async () => {
        await sitterPage.getByTestId(`sitter-dashboard-visit-btn-open-${V1}`).click();
        await expect(sitterPage).toHaveURL(
          (u) => u.pathname === `/sitter/orders/${J}/visits/${V1}`
        );
        const panel = visitPanel(sitterPage);
        for (const t of ['到府餵食 第 1 次', D0, '飼主J3', '咪咪'])
          await expect(panel).toContainText(t);
        await expect(sitterPage.getByTestId('sitter-visit-panel-status')).toHaveText('待執行');
        await expect(sitterPage.getByTestId('sitter-visit-panel-btn-start')).toBeEnabled();
        const rows = sitterPage
          .getByTestId('sitter-visit-panel-checklist')
          .locator('[data-testid^="sitter-visit-panel-checklist-item-"]');
        await expect(rows).toHaveCount(3);
        await expect(rows).toContainText(['餵乾糧', '換貓砂', '清水碗']);
        await expect(
          sitterPage.locator('[data-testid^="sitter-visit-panel-checklist-check-"]')
        ).toHaveCount(3);
        for (const c of await sitterPage
          .locator('[data-testid^="sitter-visit-panel-checklist-check-"]')
          .all()) {
          await expect(c).toBeDisabled();
        }
        await expect(
          sitterPage.getByTestId('sitter-visit-panel-checklist-pending-hint')
        ).toHaveText('開始行程後才能打勾');
        await expect(sitterPage.getByTestId('sitter-care-log-btn-save')).toHaveCount(0);
        await expect(sitterPage.getByTestId('sitter-care-log-input-text')).toHaveCount(0);
      }
    );
    await apiStep(
      'J3-02 F2 PENDING / dateReached / 可 START；F8 3 項 SYSTEM 未完成（I1–I3）',
      async () => {
        const f2 = unwrap(await fulfillApi.getVisit(request, sitter, J, V1), 'F2');
        expect(f2).toMatchObject({
          status: 'PENDING',
          dateReached: true,
          zombieDeadlinePassed: false
        });
        expect(f2.allowedActions).toContain('START');
        for (const a of ['CHECK_ITEM', 'EDIT_CARE_LOG', 'SUBMIT_CARE_LOG']) {
          expect(f2.allowedActions).not.toContain(a);
        }
        const f8 = unwrap(await fulfillApi.getChecklist(request, sitter, J, V1), 'F8');
        items = [...f8.items].sort((a, b) => a.sortOrder - b.sortOrder);
        expect(items.map((i) => i.title)).toEqual(['餵乾糧', '換貓砂', '清水碗']);
        expect(items.every((i) => !i.isCompleted && i.createdSource === 'SYSTEM')).toBe(true);
        return { f2, f8 };
      }
    );
    const [I1, I2, I3] = items.map((i) => i.itemId);

    await step(
      'J3-03 飼主訂單頁：V1、V2 待執行、時間「—」、V1 檢核項 3 項未勾、無查看日誌與結案區塊',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${J}`);
        for (const v of [V1, V2]) {
          await expect(ownerPage.getByTestId(`owner-order-detail-visit-row-${v}`)).toBeVisible();
          await expect(ownerPage.getByTestId(`owner-order-detail-visit-status-${v}`)).toHaveText(
            '待執行'
          );
          await expect(
            ownerPage.getByTestId(`owner-order-detail-visit-started-at-${v}`)
          ).toHaveText('—');
          await expect(
            ownerPage.getByTestId(`owner-order-detail-visit-completed-at-${v}`)
          ).toHaveText('—');
        }
        await ownerPage
          .getByTestId(`owner-order-detail-visit-row-${V1}`)
          .getByRole('button', { name: /檢核項/ })
          .click();
        const list = ownerPage.getByTestId(`owner-order-detail-visit-checklist-${V1}`);
        for (const id of [I1, I2, I3]) {
          await expect(
            list.getByTestId(`owner-order-detail-visit-checklist-item-${id}`)
          ).toHaveAttribute('data-checked', 'false');
        }
        await expect(
          ownerPage.locator('[data-testid^="owner-order-detail-btn-view-log-"]')
        ).toHaveCount(0);
        for (const id of [
          'owner-order-detail-btn-complete',
          'owner-order-detail-complete-hint',
          'owner-order-detail-btn-report-issue'
        ]) {
          await expect(ownerPage.getByTestId(id)).toHaveCount(0);
        }
      }
    );
    await apiStep(
      'J3-03 E2 CONFIRMED、無 completionHint / disputeWindowEndsAt；F1（OWNER）careLog 只有 submitted=false',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, owner, J), 'E2');
        expect(d.status).toBe('CONFIRMED');
        expect(d).not.toHaveProperty('completionHint');
        expect(d).not.toHaveProperty('disputeWindowEndsAt');
        const f1 = await visitsOf(request, owner, J);
        expect(f1.map((v) => v.careLog)).toEqual([{ submitted: false }, { submitted: false }]);
        return { e2: d, f1 };
      }
    );

    // ---- J3-04 開始行程 ----
    let ins = await inspectOrder(request, J);
    const f3Calls = trackApiCalls(sitterPage, 'POST', `/api/orders/${J}/visits/${V1}/start`);
    let t0 = await serverMs(request, owner, J);
    let startedAt = '';
    await step(
      'J3-04 點開始行程：執行中、開始時間、可結束、SOP 可勾、日誌可編輯、送出停用',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${J}/visits/${V1}`);
        await sitterPage.getByTestId('sitter-visit-panel-btn-start').click();
        await expect(sitterPage.getByTestId('sitter-visit-panel-status')).toHaveText('執行中');
        startedAt = (
          await callBody<{ startedAt: string }>(await expectSingleCall(f3Calls, 'F3', 200))
        ).startedAt;
        await expect(visitPanel(sitterPage)).toContainText('開始時間');
        await expect(visitPanel(sitterPage)).toContainText(tpe(startedAt));
        await expect(sitterPage.getByTestId('sitter-visit-panel-btn-complete')).toBeVisible();
        await expect(
          sitterPage.getByTestId(`sitter-visit-panel-checklist-check-${I1}`)
        ).toBeEnabled();
        await expect(sitterPage.getByTestId('sitter-care-log-input-text')).toBeVisible();
        await expect(sitterPage.getByTestId('sitter-care-log-btn-save')).toBeVisible();
        await expect(sitterPage.getByTestId('sitter-care-log-btn-submit')).toBeDisabled();
        await expect(visitPanel(sitterPage)).toContainText('行程結束後才能送出');
      }
    );
    let t1 = await serverMs(request, owner, J);
    await apiStep(
      'J3-04 頁面 F3 恰 1 次（key）→ IN_PROGRESS；E2 IN_PROGRESS；ORDER_STARTED +1、無 VISIT_STARTED、通知 +0',
      async () => {
        const call = await expectSingleCall(f3Calls, 'F3', 200);
        expect(call.idempotencyKey).toBeTruthy();
        const res = await callBody<Record<string, string>>(call);
        expect(res).toMatchObject({ status: 'IN_PROGRESS', orderStatus: 'IN_PROGRESS' });
        expectBetween(res.startedAt, t0, t1, 'startedAt');
        const d = unwrap(await orderApi.getOrderDetail(request, owner, J), 'E2');
        expect(d.status).toBe('IN_PROGRESS');
        const after = await inspectOrder(request, J);
        const started = after.orderLogs.filter((l) => l.actionType === 'ORDER_STARTED');
        expect(started).toHaveLength(1);
        expect(started[0].operatorRole).toBe('SITTER');
        expect(started[0].payload).toMatchObject({ visitId: V1, cause: 'STARTED' });
        expect(countLogs(after, 'VISIT_STARTED')).toBe(0);
        expect(after.notifications.length).toBe(ins.notifications.length);
        return { response: res, orderStarted: started[0] };
      }
    );

    await step(
      'J3-05 飼主重新整理詳情：V1 執行中 + 開始時間、V2 待執行、結案提示、無結案 / 回報',
      ownerPage,
      async () => {
        await ownerPage.reload();
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-status-${V1}`)).toHaveText(
          '執行中'
        );
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-started-at-${V1}`)).toHaveText(
          tpe(startedAt)
        );
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-status-${V2}`)).toHaveText(
          '待執行'
        );
        await expect(ownerPage.getByTestId('owner-order-detail-complete-hint')).toHaveText(
          COMPLETE_HINT
        );
        for (const id of [
          'owner-order-detail-btn-complete',
          'owner-order-detail-btn-report-issue',
          'owner-order-detail-dispute-window-ends-at'
        ]) {
          await expect(ownerPage.getByTestId(id)).toHaveCount(0);
        }
      }
    );
    await step(
      'J3-05 飼主 /owner/visits：依序 V1（保母J3、執行中）、V2（待執行）',
      ownerPage,
      async () => {
        await ownerPage.goto('/owner/visits');
        const cards = ownerPage.locator('[data-testid^="owner-dashboard-visit-card-"]');
        await expect(cards).toHaveCount(2);
        expect(
          await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
        ).toEqual([`owner-dashboard-visit-card-${V1}`, `owner-dashboard-visit-card-${V2}`]);
        const c1 = ownerPage.getByTestId(`owner-dashboard-visit-card-${V1}`);
        for (const t of ['保母J3', '到府餵食 第 1 次', '執行中']) await expect(c1).toContainText(t);
        await expect(ownerPage.getByTestId(`owner-dashboard-visit-card-${V2}`)).toContainText(
          '待執行'
        );
      }
    );
    await apiStep(
      'J3-05 E2 completionHint VISITS_NOT_FINISHED、不可 COMPLETE / REPORT；F7 today = [V1, V2]',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, owner, J), 'E2');
        expect(d.completionHint?.code).toBe('VISITS_NOT_FINISHED');
        expect(d.allowedActions ?? []).not.toContain('COMPLETE');
        expect(d.allowedActions ?? []).not.toContain('REPORT_SERVICE_ISSUE');
        const f7 = unwrap(await fulfillApi.getOwnerToday(request, owner), 'F7');
        expect(f7.today.map((c) => c.visitId)).toEqual([V1, V2]);
        return { completionHint: d.completionHint, f7 };
      }
    );

    // ---- J3-06 SOP 打勾 ----
    ins = await inspectOrder(request, J);
    const f12Calls = trackApiCalls(
      sitterPage,
      'PUT',
      new RegExp(`^/api/orders/${J}/visits/${V1}/checklist/items/[^/]+/check$`)
    );
    t0 = await serverMs(request, owner, J);
    await step('J3-06 依序勾 I1、I2：顯示打勾時間，I3 無', sitterPage, async () => {
      await sitterPage.getByTestId(`sitter-visit-panel-checklist-check-${I1}`).click();
      await expect(
        sitterPage.getByTestId(`sitter-visit-panel-checklist-checked-at-${I1}`)
      ).toBeVisible();
      await sitterPage.getByTestId(`sitter-visit-panel-checklist-check-${I2}`).click();
      await expect(
        sitterPage.getByTestId(`sitter-visit-panel-checklist-checked-at-${I2}`)
      ).toBeVisible();
      await expect.poll(() => f12Calls.filter((c) => c.responseBody !== undefined).length).toBe(2);
      for (const [id, call] of [
        [I1, f12Calls[0]],
        [I2, f12Calls[1]]
      ] as const) {
        const body = call.responseBody as { checkedAt: string };
        await expect(
          sitterPage.getByTestId(`sitter-visit-panel-checklist-checked-at-${id}`)
        ).toHaveText(tpe(body.checkedAt));
      }
      await expect(
        sitterPage.getByTestId(`sitter-visit-panel-checklist-checked-at-${I3}`)
      ).toHaveCount(0);
    });
    t1 = await serverMs(request, owner, J);
    await apiStep(
      'J3-06 頁面 F12 兩次（無 key、checked=true）→ 200；updatedBy=sitter；log / 通知 +0',
      async () => {
        expect(f12Calls).toHaveLength(2);
        for (const c of f12Calls) {
          expect(c.status).toBe(200);
          expect(c.idempotencyKey).toBeUndefined();
          expect(c.requestBody).toEqual({ checked: true });
          const b = c.responseBody as { isCompleted: boolean; checkedAt: string };
          expect(b.isCompleted).toBe(true);
          expectBetween(b.checkedAt, t0, t1, 'checkedAt');
        }
        const after = await inspectOrder(request, J);
        for (const id of [I1, I2]) {
          expect(after.fulfill.checklistItems.find((c) => c.itemId === id)?.updatedBy).toBe(
            sitter.userId
          );
        }
        expect(businessLogs(after).length).toBe(businessLogs(ins).length);
        expect(after.notifications.length).toBe(ins.notifications.length);
        return f12Calls.map((c) => ({
          path: c.path,
          body: c.requestBody,
          response: c.responseBody
        }));
      }
    );

    // ---- J3-07 暫存草稿 ----
    ins = await inspectOrder(request, J);
    const f14Calls = trackApiCalls(
      sitterPage,
      'PUT',
      `/api/orders/${J}/visits/${V1}/care-log/draft`
    );
    await step(
      'J3-07 日誌標頭「到府餵食 第 1 次」；輸入「乾乾吃完半碗」暫存：6 / 1000、送出仍停用',
      sitterPage,
      async () => {
        await expect(visitPanel(sitterPage).getByText('到府餵食 第 1 次').first()).toBeVisible();
        await sitterPage.getByTestId('sitter-care-log-input-text').fill('乾乾吃完半碗');
        await sitterPage.getByTestId('sitter-care-log-btn-save').click();
        await expect(sitterPage.getByText('已暫存草稿')).toBeVisible();
        await expect(sitterPage.getByTestId('sitter-care-log-text-counter')).toHaveText('6 / 1000');
        await expect(sitterPage.getByTestId('sitter-care-log-btn-submit')).toBeDisabled();
      }
    );
    const careLogId = await apiStep(
      'J3-07 F14 200 DRAFT；inspect careLogs V1 1 筆 DRAFT；log / 通知 +0',
      async () => {
        const call = await expectSingleCall(f14Calls, 'F14', 200);
        const res = await callBody<{ careLogId: string; status: string; text: string }>(call);
        expect(res).toMatchObject({ status: 'DRAFT', text: '乾乾吃完半碗' });
        expect(res.careLogId).toBeTruthy();
        const after = await inspectOrder(request, J);
        const logs = after.fulfill.careLogs.filter((c) => c.visitId === V1);
        expect(logs).toHaveLength(1);
        expect(logs[0].status).toBe('DRAFT');
        expect(businessLogs(after).length).toBe(businessLogs(ins).length);
        expect(after.notifications.length).toBe(ins.notifications.length);
        return res.careLogId;
      }
    );

    await step(
      'J3-08 點結束行程：確認框文案與「尚有 1 項未打勾（不影響結束）」',
      sitterPage,
      async () => {
        await sitterPage.getByTestId('sitter-visit-panel-btn-complete').click();
        const dlg = sitterPage.getByTestId('sitter-visit-panel-complete-dialog');
        await expect(dlg).toContainText(
          '結束後無法再開始此行程。請於結束後 24 小時內送出照護日誌，逾時日誌將無法送出。'
        );
        await expect(dlg).toContainText('尚有 1 項未打勾（不影響結束）');
      }
    );
    await apiStep('J3-08 F2 checklist 3 / 2、careLog DRAFT', async () => {
      const f2 = unwrap(await fulfillApi.getVisit(request, sitter, J, V1), 'F2');
      expect(f2.checklist).toMatchObject({ total: 3, completed: 2 });
      expect(f2.careLog?.status).toBe('DRAFT');
      return {
        checklist: { total: f2.checklist?.total, completed: f2.checklist?.completed },
        careLog: f2.careLog
      };
    });

    ins = await inspectOrder(request, J);
    const f4Calls = trackApiCalls(sitterPage, 'POST', `/api/orders/${J}/visits/${V1}/complete`);
    t0 = await serverMs(request, owner, J);
    let v1CompletedAt = '';
    await step(
      'J3-09 確認結束：已完工、結束時間、日誌可送出期限；結束鈕消失',
      sitterPage,
      async () => {
        await sitterPage.getByTestId('sitter-visit-panel-btn-complete-confirm').click();
        await expect(sitterPage.getByTestId('sitter-visit-panel-status')).toHaveText('已完工');
        v1CompletedAt = (
          await callBody<{ completedAt: string }>(await expectSingleCall(f4Calls, 'F4', 200))
        ).completedAt;
        await expect(visitPanel(sitterPage)).toContainText('結束時間');
        await expect(visitPanel(sitterPage)).toContainText(tpe(v1CompletedAt));
        await expect(visitPanel(sitterPage)).toContainText(
          `請於 ${tpe(isoPlus(v1CompletedAt, 24 * H))} 前送出`
        );
        await expect(sitterPage.getByTestId('sitter-visit-panel-btn-complete')).toHaveCount(0);
      }
    );
    t1 = await serverMs(request, owner, J);
    await apiStep(
      'J3-09 頁面 F4 恰 1 次（key）→ DONE / SITTER、期限 +24h；E2 仍 IN_PROGRESS；VISIT_COMPLETED +1；無 completionBasisAt',
      async () => {
        const call = await expectSingleCall(f4Calls, 'F4', 200);
        expect(call.idempotencyKey).toBeTruthy();
        const res = await callBody<Record<string, string>>(call);
        expect(res).toMatchObject({ status: 'DONE', completionSource: 'SITTER' });
        expectBetween(res.completedAt, t0, t1, 'completedAt');
        sameInstant(res.careLogDeadlineAt, isoPlus(res.completedAt, 24 * H));
        expect(unwrap(await orderApi.getOrderDetail(request, owner, J), 'E2').status).toBe(
          'IN_PROGRESS'
        );
        const after = await inspectOrder(request, J);
        const vc = after.orderLogs.filter((l) => l.actionType === 'VISIT_COMPLETED');
        expect(vc).toHaveLength(1);
        expect(vc[0].operatorRole).toBe('SITTER');
        expect(vc[0].payload).toMatchObject({ visitId: V1 });
        expect(after).not.toHaveProperty('completionBasisAt');
        expect(after.notifications.length).toBe(ins.notifications.length);
        return { response: res, visitCompleted: vc[0] };
      }
    );

    await step(
      'J3-10 V1 面板：檢核項唯讀（I1、I2 已勾 + 時間、I3 未勾）、送出可按、日誌期限',
      sitterPage,
      async () => {
        for (const c of await sitterPage
          .locator('[data-testid^="sitter-visit-panel-checklist-check-"]')
          .all()) {
          await expect(c).toBeDisabled();
        }
        await expect(
          sitterPage.getByTestId(`sitter-visit-panel-checklist-check-${I1}`)
        ).toBeChecked();
        await expect(
          sitterPage.getByTestId(`sitter-visit-panel-checklist-check-${I2}`)
        ).toBeChecked();
        await expect(
          sitterPage.getByTestId(`sitter-visit-panel-checklist-checked-at-${I1}`)
        ).toBeVisible();
        await expect(
          sitterPage.getByTestId(`sitter-visit-panel-checklist-checked-at-${I2}`)
        ).toBeVisible();
        await expect(
          sitterPage.getByTestId(`sitter-visit-panel-checklist-check-${I3}`)
        ).not.toBeChecked();
        await expect(sitterPage.getByTestId('sitter-care-log-btn-submit')).toBeEnabled();
        await expect(sitterPage.getByTestId('sitter-care-log-deadline')).toHaveText(
          `請於 ${tpe(isoPlus(v1CompletedAt, 24 * H))} 前送出`
        );
      }
    );
    await apiStep(
      'J3-10 F12 I3 → 409 VISIT_STATE_CONFLICT（DONE / SITTER）；F8 I3 未完成；F13 期限 / 可編輯 / 可送出',
      async () => {
        const r = await fulfillApi.checkChecklistItem(request, sitter, J, V1, I3, true);
        expectApiError(r, 409, 'VISIT_STATE_CONFLICT', {
          currentVisitStatus: 'DONE',
          completionSource: 'SITTER'
        });
        const f8 = unwrap(await fulfillApi.getChecklist(request, sitter, J, V1), 'F8');
        expect(f8.items.find((i) => i.itemId === I3)?.isCompleted).toBe(false);
        const f13 = unwrap(await fulfillApi.getCareLog(request, sitter, J, V1), 'F13');
        sameInstant(f13.deadlineAt, isoPlus(v1CompletedAt, 24 * H));
        expect(f13).toMatchObject({ editable: true, submittable: true });
        return { f12: r.error, f13 };
      }
    );

    // ---- J3-11 上傳照片（不暫存文字）----
    ins = await inspectOrder(request, J);
    const mediaBase = `/api/orders/${J}/visits/${V1}/care-log/media-uploads`;
    const f16Calls = trackApiCalls(sitterPage, 'POST', mediaBase);
    const f17Calls = trackApiCalls(sitterPage, 'GET', new RegExp(`^${mediaBase}/[^/]+/target$`));
    const f18Calls = trackApiCalls(sitterPage, 'POST', new RegExp(`^${mediaBase}/[^/]+/complete$`));
    // 直傳 PUT 到 storage.googleapis.com：物件鍵含 orderId（`{planTier}/{date}/{orderId}/{uploadId}.ext`）
    const putCalls = trackApiCalls(sitterPage, 'PUT', new RegExp(`^/(?!api/).*/${J}/`));
    let mediaId = '';
    await step(
      'J3-11 改文字（不暫存）並上傳約 500 KB 照片「睡午覺」：媒體 1 筆、額度 1 / 10、文字保留',
      sitterPage,
      async () => {
        await sitterPage.getByTestId('sitter-care-log-input-text').fill('乾乾吃完一碗，已換貓砂');
        await sitterPage.getByTestId('sitter-care-log-input-file').setInputFiles({
          name: 'jpg500.png',
          mimeType: 'image/png',
          buffer: makeNoisePng(410, 410)
        });
        await sitterPage.getByTestId('sitter-care-log-input-caption').fill('睡午覺');
        await expect(sitterPage.getByTestId('sitter-care-log-btn-upload')).toBeEnabled();
        await sitterPage.getByTestId('sitter-care-log-btn-upload').click();
        // F16 → F17 → GCS PUT → F18 → F13 重抓串接，正式站實測點擊到列表出現約 11–12 秒，
        // 先等 F18 回 201 這個完成條件，再斷言列表（F13 重抓約 2 秒）
        await expect
          .poll(() => f18Calls.filter((c) => c.status === 201).length, {
            message: 'F18 應回 201',
            timeout: 15_000
          })
          .toBe(1);
        const item = sitterPage.locator('[data-testid^="sitter-care-log-media-item-"]');
        await expect(item).toHaveCount(1);
        await expect(item).toContainText('睡午覺');
        mediaId = ((await item.getAttribute('data-testid')) ?? '').replace(
          'sitter-care-log-media-item-',
          ''
        );
        await expect(sitterPage.getByTestId('sitter-care-log-quota')).toHaveText(
          '照片 1 / 10　影片 0 / 2'
        );
        await expect(sitterPage.getByTestId('sitter-care-log-input-text')).toHaveValue(
          '乾乾吃完一碗，已換貓砂'
        );
        return { mediaId };
      }
    );
    await apiStep(
      'J3-11 F16 → F17 → PUT（GCS）→ F18；inspect 槽位 COMPLETED、media 1、MEDIA_UPLOADED；F13 文字未被覆蓋',
      async () => {
        const f16 = await expectSingleCall(f16Calls, 'F16', 201);
        expect(f16.idempotencyKey).toBeTruthy();
        const req = f16.requestBody as {
          file: { mediaType: string; contentType: string; sizeBytes: number; sha256: string };
          caption: string;
        };
        expect(req.file.mediaType).toBe('IMAGE');
        expect(req.file.contentType).toBe('image/webp');
        expect(req.file.sizeBytes).toBeLessThan(1048576);
        expect(req.file.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(req.caption).toBe('睡午覺');
        const slot = await callBody<{ uploadId: string; receivedAt: string; expiresAt: string }>(
          f16
        );
        expect(slot.uploadId && slot.receivedAt && slot.expiresAt).toBeTruthy();
        const f17 = await expectSingleCall(f17Calls, 'F17', 200);
        const target = await callBody<{
          alreadyCompleted: boolean;
          method: string;
          uploadUrl: string;
          headers: Record<string, string>;
        }>(f17);
        expect(target.alreadyCompleted).toBe(false);
        expect(target.method).toBe('PUT');
        expect(target.headers['x-goog-content-length-range']).toBe(
          `${req.file.sizeBytes},${req.file.sizeBytes}`
        );
        const uploadHost = new URL(target.uploadUrl).host;
        expect(uploadHost).toBe('storage.googleapis.com');
        await expect.poll(() => putCalls.length).toBe(1);
        expect(putCalls[0].status).toBeGreaterThanOrEqual(200);
        expect(putCalls[0].status).toBeLessThan(300);
        const f18 = await expectSingleCall(f18Calls, 'F18', 201);
        const created = await callBody<Record<string, unknown>>(f18);
        expect(created).toMatchObject({
          mediaType: 'IMAGE',
          caption: '睡午覺',
          careLogId,
          quota: { imageUsed: 1, imageLimit: 10 }
        });
        const after = await inspectOrder(request, J);
        expect(after.fulfill.uploads.find((u) => u.uploadId === slot.uploadId)?.status).toBe(
          'COMPLETED'
        );
        expect(after.fulfill.media.filter((m) => m.visitId === V1)).toHaveLength(1);
        expect(countLogs(after, 'MEDIA_UPLOADED') - countLogs(ins, 'MEDIA_UPLOADED')).toBe(1);
        const mu = after.orderLogs.find((l) => l.actionType === 'MEDIA_UPLOADED');
        expect(mu?.payload).toMatchObject({
          visitId: V1,
          uploadId: slot.uploadId,
          mediaId: created.mediaId,
          mediaType: 'IMAGE',
          sizeBytes: req.file.sizeBytes,
          careLogCreated: false
        });
        expect(mu?.payload?.objectKey).toBeTruthy();
        const f13 = unwrap(await fulfillApi.getCareLog(request, sitter, J, V1), 'F13');
        expect(f13.text).toBe('乾乾吃完半碗');
        return {
          f16: { request: req, response: slot },
          f17: {
            alreadyCompleted: target.alreadyCompleted,
            method: target.method,
            uploadHost,
            headers: target.headers
          },
          put: { status: putCalls[0].status, path: putCalls[0].path },
          f18: created,
          mediaUploaded: mu
        };
      }
    );

    await step('J3-12 飼主重新整理：V1 無查看日誌', ownerPage, async () => {
      await ownerPage.goto(`/owner/orders/${J}`);
      await expect(ownerPage.getByTestId(`owner-order-detail-visit-row-${V1}`)).toBeVisible();
      await expect(ownerPage.getByTestId(`owner-order-detail-btn-view-log-${V1}`)).toHaveCount(0);
    });
    await apiStep(
      'J3-12 OWNER F13 V1 → 404 NOT_FOUND（草稿不給飼主）；無 CARE_LOG_SUBMITTED 通知',
      async () => {
        const r = await fulfillApi.getCareLog(request, owner, J, V1);
        expectApiError(r, 404, 'NOT_FOUND');
        expect(countNotifications(await inspectOrder(request, J), 'CARE_LOG_SUBMITTED')).toBe(0);
        return r.error;
      }
    );

    // ---- J3-13 送出日誌 ----
    ins = await inspectOrder(request, J);
    const f15Calls = trackApiCalls(
      sitterPage,
      'POST',
      `/api/orders/${J}/visits/${V1}/care-log/submit`
    );
    await step('J3-13 送出日誌：面板轉唯讀，顯示文字與照片', sitterPage, async () => {
      await submitCareLogUI(sitterPage);
      await expectCareLogReadOnly(sitterPage);
      await expect(sitterPage.getByTestId('sitter-care-log-text')).toHaveText(
        '乾乾吃完一碗，已換貓砂'
      );
      await expect(sitterPage.getByTestId(`sitter-care-log-media-item-${mediaId}`)).toBeVisible();
    });
    const submitted = await apiStep(
      'J3-13 頁面 F15 恰 1 次（K3）→ SUBMITTED；CARE_LOG_SUBMITTED log / 通知（Email 應寄）',
      async () => {
        const call = await expectSingleCall(f15Calls, 'F15', 200);
        expect(call.idempotencyKey).toBeTruthy();
        expect(call.requestBody).toEqual({ text: '乾乾吃完一碗，已換貓砂' });
        const res = await callBody<{ careLogId: string; status: string; submittedAt: string }>(
          call
        );
        expect(res).toMatchObject({ careLogId, status: 'SUBMITTED' });
        expect(res.submittedAt).toBeTruthy();
        const after = await awaitEmailSuppressed(request, J, ['CARE_LOG_SUBMITTED']);
        expect(after.fulfill.careLogs.find((c) => c.visitId === V1)?.status).toBe('SUBMITTED');
        const logs = after.orderLogs.filter((l) => l.actionType === 'CARE_LOG_SUBMITTED');
        expect(logs).toHaveLength(1);
        expect(logs[0].payload).toMatchObject({
          visitId: V1,
          textLength: 11,
          imageCount: 1,
          videoCount: 0
        });
        const n = after.notifications.filter((x) => x.type === 'CARE_LOG_SUBMITTED');
        expect(n).toHaveLength(1);
        expect(n[0]).toMatchObject({
          recipientUserId: owner.userId,
          recipientRole: 'OWNER',
          mandatory: false,
          emailStatus: 'SUPPRESSED_TEST'
        });
        return {
          key: call.idempotencyKey as string,
          response: res,
          log: logs[0],
          notification: n[0]
        };
      }
    );

    await apiStep('J3-14 以 K3 + 相同 body 重送 F15 → 200 同 body；log / 通知仍各 1', async () => {
      const r = await fulfillApi.submitCareLog(
        request,
        sitter,
        J,
        V1,
        '乾乾吃完一碗，已換貓砂',
        submitted.key
      );
      expect(r.status).toBe(200);
      expect(r.body).toEqual(submitted.response);
      const after = await inspectOrder(request, J);
      expect(countLogs(after, 'CARE_LOG_SUBMITTED')).toBe(1);
      expect(countNotifications(after, 'CARE_LOG_SUBMITTED')).toBe(1);
      return r.body;
    });

    const notiV1 = await apiStep('J3-15 [NOTI] 飼主通知內容與連結', async () => {
      const n = await awaitNotification(request, owner, {
        type: 'CARE_LOG_SUBMITTED',
        role: 'OWNER',
        predicate: (x) => x.linkPath.includes(V1)
      });
      expect(n.content).toBe(careLogNotice(D0, '到府餵食 第 1 次'));
      expect(n.linkPath).toBe(`/orders/${J}/visits/${V1}/care-log`);
      return n;
    });
    // 通知中心依對象彙整（SD-NOTIFY §9.1）：日誌通知的對象是保母，直接開該對象的第二層
    await step('J3-15 飼主開通知中心點該則通知：導向日誌頁', ownerPage, async () => {
      await ownerPage.goto(`/owner/notifications/${sitter.userId}`);
      const item = ownerPage.getByTestId(`notification-item-${notiV1.id}`);
      await expect(item).toBeVisible();
      await item.click();
      await expect(ownerPage).toHaveURL((u) => u.pathname === `/orders/${J}/visits/${V1}/care-log`);
      await expect(ownerPage.getByTestId('owner-care-log-view')).toBeVisible();
    });

    await step(
      'J3-16 日誌頁：名稱、文字、1 張照片已載入 +「睡午覺」、送出時間、無編輯元素',
      ownerPage,
      async () => {
        const view = ownerPage.getByTestId('owner-care-log-view');
        await expect(ownerPage.getByTestId('owner-care-log-visit-name')).toHaveText(
          '到府餵食 第 1 次'
        );
        await expect(view).toContainText('乾乾吃完一碗，已換貓砂');
        await expect(view).toContainText('睡午覺');
        await expect(view).toContainText(tpe(submitted.response.submittedAt));
        const img = view.locator('img');
        await expect(img).toHaveCount(1);
        await expect
          .poll(() =>
            img.evaluate(
              (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0
            )
          )
          .toBe(true);
        await expect(view.locator('input, textarea, select')).toHaveCount(0);
      }
    );
    await expectSignedCareLogMedia(
      ownerPage.getByTestId('owner-care-log-view').locator('img'),
      J,
      'J3-16 日誌照片為私有物件簽名網址、去 query 403'
    );
    await apiStep(
      'J3-16 F13（OWNER）200：無保母欄位、media[0].url 含 X-Goog-Expires=900',
      async () => {
        const f13 = unwrap(await fulfillApi.getCareLog(request, owner, J, V1), 'F13');
        for (const k of ['status', 'editable', 'quota', 'submittable', 'expired']) {
          expect(f13).not.toHaveProperty(k);
        }
        const url = new URL(f13.media[0].url ?? '');
        expect(url.searchParams.get('X-Goog-Expires')).toBe('900');
        return {
          ...f13,
          media: f13.media.map((m) => ({
            ...m,
            url: `${url.origin}${url.pathname}?X-Goog-Expires=900&…`
          }))
        };
      }
    );

    await step(
      'J3-17 飼主詳情：V1 已完工 + 時間 + 查看日誌、V2 待執行；檢核項圖示唯讀；提示不變',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${J}`);
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-status-${V1}`)).toHaveText(
          '已完工'
        );
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-started-at-${V1}`)).toHaveText(
          tpe(startedAt)
        );
        await expect(
          ownerPage.getByTestId(`owner-order-detail-visit-completed-at-${V1}`)
        ).toHaveText(tpe(v1CompletedAt));
        await expect(ownerPage.getByTestId(`owner-order-detail-btn-view-log-${V1}`)).toBeVisible();
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-status-${V2}`)).toHaveText(
          '待執行'
        );
        await expect(ownerPage.getByTestId(`owner-order-detail-btn-view-log-${V2}`)).toHaveCount(0);
        await ownerPage
          .getByTestId(`owner-order-detail-visit-row-${V1}`)
          .getByRole('button', { name: /檢核項/ })
          .click();
        const l1 = ownerPage.getByTestId(`owner-order-detail-visit-checklist-${V1}`);
        for (const [id, v] of [
          [I1, 'true'],
          [I2, 'true'],
          [I3, 'false']
        ] as const) {
          await expect(
            l1.getByTestId(`owner-order-detail-visit-checklist-item-${id}`)
          ).toHaveAttribute('data-checked', v);
        }
        await expect(l1.locator('input, button, textarea')).toHaveCount(0);
        await ownerPage
          .getByTestId(`owner-order-detail-visit-row-${V2}`)
          .getByRole('button', { name: /檢核項/ })
          .click();
        const l2 = ownerPage.getByTestId(`owner-order-detail-visit-checklist-${V2}`);
        const v2Items = l2.locator('[data-testid^="owner-order-detail-visit-checklist-item-"]');
        await expect(v2Items).toHaveCount(3);
        for (const el of await v2Items.all())
          await expect(el).toHaveAttribute('data-checked', 'false');
        await expect(l2.locator('input, button, textarea')).toHaveCount(0);
        await expect(ownerPage.getByTestId('owner-order-detail-complete-hint')).toHaveText(
          COMPLETE_HINT
        );
      }
    );
    await apiStep(
      'J3-17 E2 visits[V1] careLogSubmitted=true、completedAt 同 J3-09；VISITS_NOT_FINISHED',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, owner, J), 'E2');
        const v1 = d.visits?.find((v) => v.visitId === V1);
        expect(v1?.careLogSubmitted).toBe(true);
        sameInstant(v1?.completedAt, v1CompletedAt);
        expect(d.completionHint?.code).toBe('VISITS_NOT_FINISHED');
        return { visits: d.visits, completionHint: d.completionHint };
      }
    );

    // ---- §3 權限與例外（J3-17 之後、J3-18 之前）----
    const fp0 = fingerprint(await inspectOrder(request, J));
    const v2Items = unwrap(await fulfillApi.getChecklist(request, sitter, J, V2), 'F8').items;
    const v2I1 = [...v2Items].sort((a, b) => a.sortOrder - b.sortOrder)[0].itemId;
    const expectUnchanged = async () =>
      expect(fingerprint(await inspectOrder(request, J))).toEqual(fp0);

    await apiStep(
      'J3-E1 sitterB 對 V2 送 F3、F12、F14 → 皆 403 FORBIDDEN；V2 仍 PENDING',
      async () => {
        const a = await fulfillApi.startVisit(request, extra.sitterB, J, V2);
        const b = await fulfillApi.checkChecklistItem(request, extra.sitterB, J, V2, v2I1, true);
        const c = await fulfillApi.saveCareLogDraft(request, extra.sitterB, J, V2, '越權');
        for (const r of [a, b, c]) expectApiError(r, 403, 'FORBIDDEN');
        await expectUnchanged();
        return [a.error, b.error, c.error];
      }
    );
    await apiStep('J3-E2 ownerB：F13 V1 → 404 NOT_FOUND；E25 → 403 FORBIDDEN', async () => {
      const a = await fulfillApi.getCareLog(request, extra.ownerB, J, V1);
      expectApiError(a, 404, 'NOT_FOUND');
      const b = await orderApi.completeOrder(request, extra.ownerB, J);
      expectApiError(b, 403, 'FORBIDDEN');
      await expectUnchanged();
      return [a.error, b.error];
    });
    await apiStep('J3-E3 owner F3 / F15、sitter E25 / E26 → 皆 403 ROLE_MISMATCH', async () => {
      const rs = [
        await fulfillApi.startVisit(request, owner, J, V2),
        await fulfillApi.submitCareLog(request, owner, J, V1, '越權'),
        await orderApi.completeOrder(request, sitter, J),
        await orderApi.openServiceDispute(request, sitter, J, '越權')
      ];
      for (const r of rs) expectApiError(r, 403, 'ROLE_MISMATCH');
      await expectUnchanged();
      return rs.map((r) => r.error);
    });
    await apiStep('J3-E4 不帶 token：F13 V1、E25 → 401 UNAUTHENTICATED', async () => {
      const a = await request.get(`/api/orders/${J}/visits/${V1}/care-log`);
      const b = await request.post(`/api/orders/${J}/complete`, {
        headers: { 'Idempotency-Key': newIdempotencyKey() }
      });
      const out = [];
      for (const r of [a, b]) {
        expect(r.status()).toBe(401);
        const body = (await r.json()) as { code?: string };
        expect(body.code).toBe('UNAUTHENTICATED');
        out.push({ status: r.status(), code: body.code });
      }
      await expectUnchanged();
      return out;
    });
    await apiStep(
      'J3-E5 admin（訂單 J 從未有待辦）：F1、E27 → 403 FORBIDDEN；F13 → 404 NOT_FOUND',
      async () => {
        const a = await fulfillApi.listVisits(request, extra.admin, J);
        expectApiError(a, 403, 'FORBIDDEN');
        const b = await orderApi.getAdminOrder(request, extra.admin, J);
        expectApiError(b, 403, 'FORBIDDEN');
        const c = await fulfillApi.getCareLog(request, extra.admin, J, V1);
        expectApiError(c, 404, 'NOT_FOUND');
        await expectUnchanged();
        return [a.error, b.error, c.error];
      }
    );
    await apiStep(
      'J3-E6 owner token、不帶 X-Internal-Secret 呼叫 C7、FC1、C8 → 皆 403 FORBIDDEN',
      async () => {
        const out = [];
        for (const path of [
          'visits/zombie',
          'visits/in-progress-timeout',
          'orders/auto-complete'
        ]) {
          const r = await request.post(`/api/internal/cron/${path}?orderId=${J}`, {
            headers: apiAuthed(owner)
          });
          expect(r.status()).toBe(403);
          const body = (await r.json().catch(() => ({}))) as { code?: string };
          expect(body.code).toBe('FORBIDDEN');
          out.push({ path, status: r.status(), code: body.code });
        }
        await expectUnchanged();
        return out;
      }
    );

    // ---- J3-18 第二行程 ----
    ins = await inspectOrder(request, J);
    const f3v2 = trackApiCalls(sitterPage, 'POST', `/api/orders/${J}/visits/${V2}/start`);
    await step('J3-18 保母訂單頁：V1 已完工、V2 待執行 D0；點 V2 進面板', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${J}`);
      await expect(sitterPage.getByTestId(`sitter-order-visit-status-${V1}`)).toHaveText('已完工');
      await expect(sitterPage.getByTestId(`sitter-order-visit-status-${V2}`)).toHaveText('待執行');
      await expect(sitterPage.getByTestId(`sitter-order-visit-date-${V2}`)).toHaveText(D0);
      await expect(sitterPage.getByTestId(`sitter-order-visit-label-${V2}`)).toHaveText(
        '到府餵食 第 2 次'
      );
      await sitterPage.getByTestId(`sitter-order-visit-label-${V2}`).click();
      await expect(sitterPage).toHaveURL((u) => u.pathname === `/sitter/orders/${J}/visits/${V2}`);
    });
    await step('J3-18 V2 開始行程：執行中', sitterPage, async () => {
      await sitterPage.getByTestId('sitter-visit-panel-btn-start').click();
      await expect(sitterPage.getByTestId('sitter-visit-panel-status')).toHaveText('執行中');
    });
    await apiStep(
      'J3-18 F3 200 IN_PROGRESS；VISIT_STARTED +1（V2），ORDER_STARTED 仍 1',
      async () => {
        const call = await expectSingleCall(f3v2, 'F3', 200);
        expect((await callBody<{ orderStatus: string }>(call)).orderStatus).toBe('IN_PROGRESS');
        const after = await inspectOrder(request, J);
        const vs = after.orderLogs.filter((l) => l.actionType === 'VISIT_STARTED');
        expect(vs).toHaveLength(1);
        expect(vs[0]).toMatchObject({ operatorRole: 'SITTER', payload: { visitId: V2 } });
        expect(countLogs(after, 'ORDER_STARTED')).toBe(1);
        return vs[0];
      }
    );

    const f4v2 = trackApiCalls(sitterPage, 'POST', `/api/orders/${J}/visits/${V2}/complete`);
    await step(
      'J3-19 V2 不打勾直接結束：確認框「尚有 3 項未打勾」→ 已完工',
      sitterPage,
      async () => {
        await sitterPage.getByTestId('sitter-visit-panel-btn-complete').click();
        await expect(sitterPage.getByTestId('sitter-visit-panel-complete-dialog')).toContainText(
          '尚有 3 項未打勾（不影響結束）'
        );
        await sitterPage.getByTestId('sitter-visit-panel-btn-complete-confirm').click();
        await expect(sitterPage.getByTestId('sitter-visit-panel-status')).toHaveText('已完工');
      }
    );
    const v2CompletedAt = await apiStep(
      'J3-19 F4 200 DONE；completionBasisAt = max(V1, V2 completedAt) + 24h',
      async () => {
        const res = await callBody<{ status: string; completedAt: string }>(
          await expectSingleCall(f4v2, 'F4', 200)
        );
        expect(res.status).toBe('DONE');
        const after = await awaitInspect(request, J, (i) => !!i.completionBasisAt);
        const maxDone = Math.max(Date.parse(v1CompletedAt), Date.parse(res.completedAt));
        sameInstant(after.completionBasisAt, new Date(maxDone + 24 * H).toISOString());
        sameInstant(after.completionBasisAt, isoPlus(res.completedAt, 24 * H));
        return res.completedAt;
      }
    );

    const basisJ = (await inspectOrder(request, J)).completionBasisAt ?? '';
    const windowEndJ = isoPlus(basisJ, 48 * H);
    await step(
      'J3-20 飼主：無確認結案、提示、可回報問題、回報期限；V2 無查看日誌',
      ownerPage,
      async () => {
        await ownerPage.reload();
        await expect(ownerPage.getByTestId('owner-order-detail-btn-complete')).toHaveCount(0);
        await expect(ownerPage.getByTestId('owner-order-detail-complete-hint')).toHaveText(
          COMPLETE_HINT
        );
        await expect(ownerPage.getByTestId('owner-order-detail-btn-report-issue')).toBeVisible();
        await expect(ownerPage.getByText('可回報問題至')).toBeVisible();
        await expect(ownerPage.getByTestId('owner-order-detail-dispute-window-ends-at')).toHaveText(
          tpe(windowEndJ)
        );
        await expect(ownerPage.getByTestId(`owner-order-detail-btn-view-log-${V2}`)).toHaveCount(0);
      }
    );
    await step('J3-20 保母訂單頁：預計自動結案時間同一時間', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${J}`);
      await expect(sitterPage.getByTestId('sitter-order-detail-auto-complete-at')).toHaveText(
        tpe(windowEndJ)
      );
    });
    await apiStep(
      'J3-20 E2 CARE_LOG_PENDING、disputeWindowEndsAt = basis + 48h、可回報不可結案；E25 → 409 VISITS_NOT_FINISHED',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, owner, J), 'E2');
        expect(d.completionHint?.code).toBe('CARE_LOG_PENDING');
        sameInstant(d.disputeWindowEndsAt, windowEndJ);
        expect(d.visits?.find((v) => v.visitId === V2)?.careLogSubmitted).toBe(false);
        expect(d.allowedActions).toContain('REPORT_SERVICE_ISSUE');
        expect(d.allowedActions ?? []).not.toContain('COMPLETE');
        const r = await orderApi.completeOrder(request, owner, J);
        expectApiError(r, 409, 'VISITS_NOT_FINISHED');
        expect(unwrap(await orderApi.getOrderDetail(request, owner, J), 'E2').status).toBe(
          'IN_PROGRESS'
        );
        return {
          completionHint: d.completionHint,
          disputeWindowEndsAt: d.disputeWindowEndsAt,
          e25: r.error
        };
      }
    );

    const f15v2 = trackApiCalls(
      sitterPage,
      'POST',
      `/api/orders/${J}/visits/${V2}/care-log/submit`
    );
    await step(
      'J3-21 V2 面板（從未暫存）輸入「第二次服務完成」直接送出：轉唯讀',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${J}/visits/${V2}`);
        await sitterPage.getByTestId('sitter-care-log-input-text').fill('第二次服務完成');
        await submitCareLogUI(sitterPage);
        await expectCareLogReadOnly(sitterPage);
      }
    );
    await apiStep(
      'J3-21 F15 200 SUBMITTED；careLogs V2 SUBMITTED；CARE_LOG_SUBMITTED log / 通知累計 2；[NOTI] V2 內容',
      async () => {
        const res = await callBody<{ status: string }>(await expectSingleCall(f15v2, 'F15', 200));
        expect(res.status).toBe('SUBMITTED');
        const after = await awaitInspect(
          request,
          J,
          (i) => countNotifications(i, 'CARE_LOG_SUBMITTED') >= 2
        );
        expect(after.fulfill.careLogs.find((c) => c.visitId === V2)?.status).toBe('SUBMITTED');
        expect(countLogs(after, 'CARE_LOG_SUBMITTED')).toBe(2);
        expect(countNotifications(after, 'CARE_LOG_SUBMITTED')).toBe(2);
        const n = await awaitNotification(request, owner, {
          type: 'CARE_LOG_SUBMITTED',
          role: 'OWNER',
          predicate: (x) => x.linkPath.includes(V2)
        });
        expect(n.content).toBe(careLogNotice(D0, '到府餵食 第 2 次'));
        return { response: res, notification: n };
      }
    );

    await step(
      'J3-22 飼主：確認結案可見、無提示、仍可回報、V1 / V2 皆有查看日誌',
      ownerPage,
      async () => {
        await ownerPage.reload();
        await expect(ownerPage.getByTestId('owner-order-detail-btn-complete')).toBeVisible();
        await expect(ownerPage.getByTestId('owner-order-detail-complete-hint')).toHaveCount(0);
        await expect(ownerPage.getByTestId('owner-order-detail-btn-report-issue')).toBeVisible();
        for (const v of [V1, V2]) {
          await expect(ownerPage.getByTestId(`owner-order-detail-btn-view-log-${v}`)).toBeVisible();
        }
      }
    );
    await apiStep('J3-22 E2 無 completionHint、可 COMPLETE 與 REPORT_SERVICE_ISSUE', async () => {
      const d = unwrap(await orderApi.getOrderDetail(request, owner, J), 'E2');
      expect(d).not.toHaveProperty('completionHint');
      expect(d.allowedActions).toEqual(
        expect.arrayContaining(['COMPLETE', 'REPORT_SERVICE_ISSUE'])
      );
      return d.allowedActions;
    });

    ins = await inspectOrder(request, J);
    const e25Calls = trackApiCalls(ownerPage, 'POST', `/api/orders/${J}/complete`);
    await step('J3-23 點確認結案：確認框文案', ownerPage, async () => {
      await ownerPage.getByTestId('owner-order-detail-btn-complete').click();
      await expect(
        ownerPage.getByText('確認結案後將無法再回報服務問題，確定要結案嗎？')
      ).toBeVisible();
    });
    let completedAt = '';
    await step('J3-23 確認：已結案、結案時間', ownerPage, async () => {
      await ownerPage.getByTestId('owner-order-complete-btn-confirm').click();
      await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已結案');
      completedAt = (
        await callBody<{ completedAt: string }>(await expectSingleCall(e25Calls, 'E25', 200))
      ).completedAt;
      await expect(ownerPage.getByTestId('owner-order-detail-completed-at')).toHaveText(
        tpe(completedAt)
      );
    });
    await apiStep(
      'J3-23 頁面 E25 恰 1 次（key、無 body）→ COMPLETED；ORDER_COMPLETED（OWNER）、ORDER_COMPLETED_BY_OWNER → SITTER（Email 應寄）',
      async () => {
        const call = await expectSingleCall(e25Calls, 'E25', 200);
        expect(call.idempotencyKey).toBeTruthy();
        expect(call.requestBody ?? null).toBeNull();
        const res = await callBody<Record<string, string>>(call);
        expect(res).toMatchObject({ orderId: J, status: 'COMPLETED' });
        expect(Date.parse(res.completedAt)).toBeLessThan(Date.parse(v2CompletedAt) + 24 * H);
        const after = await awaitEmailSuppressed(request, J, ['ORDER_COMPLETED_BY_OWNER']);
        const oc = after.orderLogs.filter((l) => l.actionType === 'ORDER_COMPLETED');
        expect(oc).toHaveLength(1);
        expect(oc[0]).toMatchObject({ operatorRole: 'OWNER', payload: { completedBy: 'OWNER' } });
        const n = after.notifications.filter((x) => x.type === 'ORDER_COMPLETED_BY_OWNER');
        expect(n).toHaveLength(1);
        expect(n[0]).toMatchObject({
          recipientUserId: sitter.userId,
          recipientRole: 'SITTER',
          mandatory: false,
          emailStatus: 'SUPPRESSED_TEST'
        });
        expect(countNotifications(after, 'ORDER_AUTO_COMPLETED')).toBe(0);
        expect(
          after.notifications.filter(
            (x) =>
              /^ORDER_(COMPLETED|AUTO_COMPLETED)/.test(x.type ?? '') && x.recipientRole !== 'SITTER'
          )
        ).toHaveLength(0);
        return { response: res, log: oc[0], notification: n[0] };
      }
    );

    await step('J3-24 飼主點 V2 查看日誌：「第二次服務完成」', ownerPage, async () => {
      await ownerPage.getByTestId(`owner-order-detail-btn-view-log-${V2}`).click();
      await expect(ownerPage.getByTestId('owner-care-log-view')).toContainText('第二次服務完成');
    });
    await step(
      'J3-24 飼主詳情（已結案）：行程與查看日誌照常、無結案 / 回報 / 變更 / 付款元件、報價明細 $ 1,000',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${J}`);
        await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已結案');
        for (const v of [V1, V2]) {
          await expect(ownerPage.getByTestId(`owner-order-detail-visit-row-${v}`)).toBeVisible();
          await expect(ownerPage.getByTestId(`owner-order-detail-btn-view-log-${v}`)).toBeVisible();
        }
        for (const id of [
          'owner-order-detail-btn-complete',
          'owner-order-detail-btn-report-issue',
          'owner-order-detail-btn-modify',
          'owner-order-detail-btn-open-modification'
        ]) {
          await expect(ownerPage.getByTestId(id)).toHaveCount(0);
        }
        // TS J3-24「無付款元件」：OwnerOrderDetail 有 payments 即渲染付款區塊（已知不符，soft 標記）
        await expect(ownerPage.locator('[data-testid^="payment-block-"]')).toHaveCount(0);
        await expect(ownerPage.getByTestId('order-detail-quote-original-total')).toHaveText(
          money(1000)
        );
        await expect(ownerPage.getByTestId('order-detail-quote-current-total')).toHaveText(
          money(1000)
        );
        await expect(
          ownerPage.locator('[data-testid^="order-detail-quote-modification-"]')
        ).toHaveCount(0);
      }
    );
    await step('J3-24 飼主列表：歷史分頁有 J、進行中分頁沒有', ownerPage, async () => {
      await ownerPage.goto('/owner/orders');
      await ownerPage.getByTestId('owner-orders-tab-history').click();
      await expect(ownerPage.getByTestId(`owner-order-card-${J}`)).toBeVisible();
      await ownerPage.getByTestId('owner-orders-tab-active').click();
      await expect(ownerPage.getByTestId('owner-orders-tab-active')).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await expect(ownerPage.getByTestId(`owner-order-card-${J}`)).toHaveCount(0);
    });
    await step(
      'J3-24 保母詳情：已結案、結案時間同飼主、無操作按鈕 / 自動結案時間 / 進行中變更、報價明細 $ 1,000',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${J}`);
        await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(sitterPage.getByTestId('sitter-order-detail-completed-at')).toHaveText(
          tpe(completedAt)
        );
        for (const id of [
          'sitter-order-detail-auto-complete-at',
          'sitter-order-detail-btn-open-modification',
          'sitter-order-detail-btn-modify',
          'sitter-order-detail-btn-cancel',
          'sitter-order-eval-btn-decline',
          'btn-verify-payment',
          'btn-reject-payment'
        ]) {
          await expect(sitterPage.getByTestId(id)).toHaveCount(0);
        }
        await expect(sitterPage.getByTestId('order-detail-quote-original-total')).toHaveText(
          money(1000)
        );
        await expect(sitterPage.getByTestId('order-detail-quote-current-total')).toHaveText(
          money(1000)
        );
        await expect(
          sitterPage.locator('[data-testid^="order-detail-quote-modification-"]')
        ).toHaveCount(0);
      }
    );
    await apiStep(
      'J3-24 E3 HISTORY 含 J、ACTIVE 不含；雙方 E2 quote 1000、adjustments []',
      async () => {
        const hist = unwrap(await orderApi.listOrders(request, owner, { tab: 'HISTORY' }), 'E3');
        expect(hist.content.map((c) => c.orderId)).toContain(J);
        const act = unwrap(await orderApi.listOrders(request, owner, { tab: 'ACTIVE' }), 'E3');
        expect(act.content.map((c) => c.orderId)).not.toContain(J);
        const quotes = [];
        for (const a of [owner, sitter]) {
          const d = unwrap(await orderApi.getOrderDetail(request, a, J), 'E2');
          expect(d.quote?.original.totalAmount).toBe(1000);
          expect(d.quote?.adjustments ?? []).toEqual([]);
          expect(d.quote?.totalAmount).toBe(1000);
          quotes.push(d.quote);
        }
        return quotes;
      }
    );

    await apiStep(
      'J3-25 結案後 F14、F12、E25 → 皆 409 ORDER_STATE_CONFLICT（COMPLETED）；資料不變',
      async () => {
        const before = await inspectOrder(request, J);
        const rs = [
          await fulfillApi.saveCareLogDraft(request, sitter, J, V1, '結案後補寫'),
          await fulfillApi.checkChecklistItem(request, sitter, J, V2, v2I1, true),
          await orderApi.completeOrder(request, owner, J)
        ];
        for (const r of rs)
          expectApiError(r, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'COMPLETED' });
        sameInstant(
          unwrap(await orderApi.getOrderDetail(request, owner, J), 'E2').completedAt,
          completedAt
        );
        const after = await inspectOrder(request, J);
        expect(after.orderLogs.length).toBe(before.orderLogs.length);
        expect(after.notifications.length).toBe(before.notifications.length);
        return rs.map((r) => r.error);
      }
    );

    await apiStep(
      'J3-26 inspect 總斷言：業務 log 序列、J3-04 後通知、行程 / 日誌 / 媒體 / 槽位',
      async () => {
        const all = await inspectOrder(request, J);
        const logs = businessLogs(all);
        const startIdx = logs.findIndex((l) => l.actionType === 'ORDER_STARTED');
        const phase = logs.slice(startIdx);
        expect(phase.map((l) => `${l.actionType}:${String(l.payload?.visitId ?? '')}`)).toEqual([
          `ORDER_STARTED:${V1}`,
          `VISIT_COMPLETED:${V1}`,
          `MEDIA_UPLOADED:${V1}`,
          `CARE_LOG_SUBMITTED:${V1}`,
          `VISIT_STARTED:${V2}`,
          `VISIT_COMPLETED:${V2}`,
          `CARE_LOG_SUBMITTED:${V2}`,
          'ORDER_COMPLETED:'
        ]);
        const since = Date.parse(logs[startIdx].createdAt);
        const later = all.notifications.filter((n) => Date.parse(n.createdAt) >= since);
        expect(later.map((n) => `${n.type}:${n.recipientRole}`).sort()).toEqual(
          [
            'CARE_LOG_SUBMITTED:OWNER',
            'CARE_LOG_SUBMITTED:OWNER',
            'ORDER_COMPLETED_BY_OWNER:SITTER'
          ].sort()
        );
        expect(
          all.fulfill.visits.every((v) => v.status === 'DONE' && v.completionSource === 'SITTER')
        ).toBe(true);
        expect(all.fulfill.careLogs.every((c) => c.status === 'SUBMITTED')).toBe(true);
        expect(all.fulfill.media).toHaveLength(1);
        expect(all.fulfill.uploads).toHaveLength(1);
        expect(all.fulfill.uploads[0].status).toBe('COMPLETED');
        return { logs: phase, notifications: later, fulfill: all.fulfill };
      }
    );

    await sitterPage.context().close();
    await ownerPage.context().close();
  });

  test('§2.2 分支：飼主回報問題（O13 → DISPUTED，訂單 JB）', async ({ request, browser }) => {
    const p = await apiStep('前置：provision sitter / owner（§1.3）', () => setupJ3(request));
    guardTaipeiMidnight(p.serverTime);
    const { sitter, owner, D0 } = p;
    const admin = await apiStep('前置：provision admin', () =>
      provisionAndLogin(request, { alias: 'admin', roles: ['ADMIN'], displayName: '管理員J3' })
    );
    const { orderId: JB, visits } = await apiStep(
      '前置：MK-CONFIRMED P1 [D+1] × 2 → 平移日期(VB1, −1)',
      () => mkConfirmed(request, p, [addDaysYmd(D0, 1)], 2, -1)
    );
    const [VB1, VB2] = visits.map((v) => v.visitId);

    await apiStep(
      'J3-30 前置（正式端點）：F3/F4/F14 VB1、F3/F4/F15 VB2；E2 CARE_LOG_PENDING、可回報',
      async () => {
        unwrap(await fulfillApi.startVisit(request, sitter, JB, VB1), 'F3 VB1');
        unwrap(await fulfillApi.completeVisit(request, sitter, JB, VB1), 'F4 VB1');
        unwrap(
          await fulfillApi.saveCareLogDraft(request, sitter, JB, VB1, '草稿未送出'),
          'F14 VB1'
        );
        unwrap(await fulfillApi.startVisit(request, sitter, JB, VB2), 'F3 VB2');
        unwrap(await fulfillApi.completeVisit(request, sitter, JB, VB2), 'F4 VB2');
        unwrap(await fulfillApi.submitCareLog(request, sitter, JB, VB2, 'VB2 已送出'), 'F15 VB2');
        const d = unwrap(await orderApi.getOrderDetail(request, owner, JB), 'E2');
        expect(d.status).toBe('IN_PROGRESS');
        expect(d.completionHint?.code).toBe('CARE_LOG_PENDING');
        expect(d.allowedActions).toContain('REPORT_SERVICE_ISSUE');
        return {
          status: d.status,
          completionHint: d.completionHint,
          allowedActions: d.allowedActions
        };
      }
    );

    const ownerPage = await openBrowserAs(browser, owner);
    const e26Calls = trackApiCalls(ownerPage, 'POST', `/api/orders/${JB}/service-disputes`);
    await step(
      'J3-31 點回報問題：只有說明欄（無類別、無檔案）、輸入後剩餘 493',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${JB}`);
        await ownerPage.getByTestId('owner-order-detail-btn-report-issue').click();
        await expect(ownerPage.getByTestId('owner-order-dispute-input-description')).toBeVisible();
        await expect(ownerPage.locator('input[type=radio]')).toHaveCount(0);
        await expect(ownerPage.locator('input[type=file]')).toHaveCount(0);
        await ownerPage.getByTestId('owner-order-dispute-input-description').fill('保母未依約餵藥');
        await expect(
          ownerPage.getByTestId('owner-order-dispute-description-counter')
        ).toContainText('493');
      }
    );
    let adminTaskId = '';
    await step(
      'J3-31 送出：爭議橫幅、結案 / 回報按鈕消失、VB2 查看日誌照常',
      ownerPage,
      async () => {
        await ownerPage.getByTestId('owner-order-dispute-btn-submit').click();
        await expect(ownerPage.getByTestId('owner-order-detail-disputed-banner')).toHaveText(
          '訂單爭議處理中，請等候平台處理'
        );
        await expect(ownerPage.getByTestId('owner-order-detail-btn-complete')).toHaveCount(0);
        await expect(ownerPage.getByTestId('owner-order-detail-btn-report-issue')).toHaveCount(0);
        await expect(ownerPage.getByTestId(`owner-order-detail-btn-view-log-${VB2}`)).toBeVisible();
      }
    );
    await apiStep(
      'J3-31 頁面 E26 恰 1 次（key、body 只有 description）→ DISPUTED + adminTaskId',
      async () => {
        const call = await expectSingleCall(e26Calls, 'E26', 200);
        expect(call.idempotencyKey).toBeTruthy();
        expect(call.requestBody).toEqual({ description: '保母未依約餵藥' });
        const res = await callBody<{ orderId: string; status: string; adminTaskId: string }>(call);
        expect(res).toMatchObject({ orderId: JB, status: 'DISPUTED' });
        expect(res.adminTaskId).toBeTruthy();
        adminTaskId = res.adminTaskId;
        return res;
      }
    );

    await apiStep(
      'J3-32 E28 含待辦 OPEN；inspect adminTasks、SERVICE_DISPUTE_OPENED log / 通知（只給保母，Email 應寄）',
      async () => {
        const task = await pollUntil(
          () =>
            findAdminTask(
              request,
              admin,
              { type: 'SERVICE_DISPUTE', status: 'OPEN' },
              (t) => t.taskId === adminTaskId
            ),
          (t) => t !== undefined
        );
        expect(task).toMatchObject({
          taskId: adminTaskId,
          type: 'SERVICE_DISPUTE',
          orderId: JB,
          status: 'OPEN'
        });
        const ins = await awaitEmailSuppressed(request, JB, ['SERVICE_DISPUTE_OPENED']);
        expect(ins.adminTasks).toHaveLength(1);
        expect(ins.adminTasks[0]).toMatchObject({
          taskId: adminTaskId,
          type: 'SERVICE_DISPUTE',
          status: 'OPEN'
        });
        const log = ins.orderLogs.filter((l) => l.actionType === 'SERVICE_DISPUTE_OPENED');
        expect(log).toHaveLength(1);
        expect(log[0]).toMatchObject({
          operatorRole: 'OWNER',
          payload: { description: '保母未依約餵藥', adminTaskId }
        });
        const n = ins.notifications.filter((x) => x.type === 'SERVICE_DISPUTE_OPENED');
        expect(n).toHaveLength(1);
        expect(n[0]).toMatchObject({
          recipientUserId: sitter.userId,
          emailStatus: 'SUPPRESSED_TEST'
        });
        return { task, adminTasks: ins.adminTasks, log: log[0], notifications: n };
      }
    );

    const sitterPage = await openBrowserAs(browser, sitter);
    await step('J3-33 保母詳情：爭議橫幅、無預計自動結案時間', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${JB}`);
      await expect(sitterPage.getByTestId('sitter-order-detail-disputed-banner')).toHaveText(
        '訂單爭議處理中，請等候平台處理'
      );
      await expect(sitterPage.getByTestId('sitter-order-detail-auto-complete-at')).toHaveCount(0);
    });
    await apiStep('J3-33 E2（SITTER）DISPUTED', async () => {
      const d = unwrap(await orderApi.getOrderDetail(request, sitter, JB), 'E2');
      expect(d.status).toBe('DISPUTED');
      return { status: d.status };
    });

    const before34 = await inspectOrder(request, JB);
    await step(
      'J3-34 DISPUTED 期間 VB1 補寫「爭議中補寫完成」送出：轉唯讀',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${JB}/visits/${VB1}`);
        await expect(sitterPage.getByTestId('sitter-care-log-input-text')).toHaveValue(
          '草稿未送出'
        );
        await sitterPage.getByTestId('sitter-care-log-input-text').fill('爭議中補寫完成');
        await submitCareLogUI(sitterPage);
        await expectCareLogReadOnly(sitterPage);
      }
    );
    await apiStep('J3-34 careLogs VB1 SUBMITTED；CARE_LOG_SUBMITTED 通知 +1（OWNER）', async () => {
      const after = await awaitInspect(
        request,
        JB,
        (i) =>
          countNotifications(i, 'CARE_LOG_SUBMITTED') >
          countNotifications(before34, 'CARE_LOG_SUBMITTED')
      );
      expect(after.fulfill.careLogs.find((c) => c.visitId === VB1)?.status).toBe('SUBMITTED');
      expect(
        countNotifications(after, 'CARE_LOG_SUBMITTED', owner.userId) -
          countNotifications(before34, 'CARE_LOG_SUBMITTED', owner.userId)
      ).toBe(1);
      return after.fulfill.careLogs;
    });

    await step('J3-35 飼主重新整理：爭議橫幅、VB1 / VB2 查看日誌', ownerPage, async () => {
      await ownerPage.reload();
      await expect(ownerPage.getByTestId('owner-order-detail-disputed-banner')).toBeVisible();
      for (const v of [VB1, VB2]) {
        await expect(ownerPage.getByTestId(`owner-order-detail-btn-view-log-${v}`)).toBeVisible();
      }
    });
    await step('J3-35 點 VB1 查看日誌：「爭議中補寫完成」', ownerPage, async () => {
      await ownerPage.getByTestId(`owner-order-detail-btn-view-log-${VB1}`).click();
      await expect(ownerPage.getByTestId('owner-care-log-view')).toContainText('爭議中補寫完成');
    });

    await apiStep('J3-36 admin F1、F13 VB1 → 200（F1 careLog 只含 submitted）', async () => {
      const f1 = unwrap(await fulfillApi.listVisits(request, admin, JB), 'F1');
      // SD-FULFILL F1：OWNER / ADMIN 的 careLog 只含 submitted 與 deadlineAt（使用者 2026-11-22 決定）
      for (const v of f1.visits)
        expect(Object.keys(v.careLog ?? {}).sort()).toEqual(['deadlineAt', 'submitted']);
      const f13 = unwrap(await fulfillApi.getCareLog(request, admin, JB, VB1), 'F13');
      return {
        f1: f1.visits.map((v) => ({ visitId: v.visitId, careLog: v.careLog })),
        f13Text: f13.text
      };
    });
    const adminPage = await openBrowserAs(browser, admin);
    await step('J3-36 admin 開日誌頁：顯示 VB1 文字、無編輯元素', adminPage, async () => {
      await adminPage.goto(`/orders/${JB}/visits/${VB1}/care-log`);
      const view = adminPage.getByTestId('owner-care-log-view');
      await expect(view).toContainText('爭議中補寫完成');
      await expect(view.locator('input, textarea, select')).toHaveCount(0);
    });

    await apiStep(
      'J3-37 SHIFT-WINDOW(JB, −60 分) → C8 → 0 / 0 / 0；仍 DISPUTED、無結案 log / 通知',
      async () => {
        const shift = await shiftDisputeWindow(request, owner, JB, -60);
        const c8 = await runCron(request, 'C8', JB);
        expect(c8.status).toBe(200);
        expect(cronCounts(c8)).toEqual({ processed: 0, skipped: 0, failed: 0 });
        expect(unwrap(await orderApi.getOrderDetail(request, owner, JB), 'E2').status).toBe(
          'DISPUTED'
        );
        const ins = await inspectOrder(request, JB);
        expect(countLogs(ins, 'ORDER_COMPLETED')).toBe(0);
        expect(countNotifications(ins, 'ORDER_AUTO_COMPLETED')).toBe(0);
        return { shift, c8: c8.body };
      }
    );

    await apiStep(
      'J3-38 新 key E26「再回報」、E25 → 409 ORDER_STATE_CONFLICT（DISPUTED）；待辦仍 1 筆 OPEN',
      async () => {
        const a = await orderApi.openServiceDispute(request, owner, JB, '再回報');
        const b = await orderApi.completeOrder(request, owner, JB);
        for (const r of [a, b])
          expectApiError(r, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'DISPUTED' });
        const ins = await inspectOrder(request, JB);
        expect(ins.adminTasks).toHaveLength(1);
        expect(ins.adminTasks[0].status).toBe('OPEN');
        return { e26: a.error, e25: b.error, adminTasks: ins.adminTasks };
      }
    );

    await adminPage.context().close();
    await sitterPage.context().close();
    await ownerPage.context().close();
  });

  test('§2.3 分支：無人操作自動結案（O12，日誌逾期未送出，訂單 JC）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision sitter / owner（§1.3）', () => setupJ3(request));
    guardTaipeiMidnight(p.serverTime);
    const { sitter, owner, D0 } = p;
    const { orderId: JC, visits } = await apiStep(
      '前置：MK-CONFIRMED P1 [D+1] × 2 → 平移日期(VC1, −1)',
      () => mkConfirmed(request, p, [addDaysYmd(D0, 1)], 2, -1)
    );
    const [VC1, VC2] = visits.map((v) => v.visitId);

    const j340 = await apiStep(
      'J3-40 前置：VC1 走完並送出、VC2 結束 + 草稿 → FT2 COMPLETED_AT −1441；F13 VC2 逾期；CARE_LOG_EXPIRED',
      async () => {
        unwrap(await fulfillApi.startVisit(request, sitter, JC, VC1), 'F3 VC1');
        const c1 = unwrap(await fulfillApi.completeVisit(request, sitter, JC, VC1), 'F4 VC1');
        unwrap(await fulfillApi.submitCareLog(request, sitter, JC, VC1, 'VC1 已送出'), 'F15 VC1');
        unwrap(await fulfillApi.startVisit(request, sitter, JC, VC2), 'F3 VC2');
        unwrap(await fulfillApi.completeVisit(request, sitter, JC, VC2), 'F4 VC2');
        unwrap(
          await fulfillApi.saveCareLogDraft(request, sitter, JC, VC2, 'VC2 草稿未送出'),
          'F14 VC2'
        );
        unwrap(
          await shiftVisitTime(request, VC2, { target: 'COMPLETED_AT', minutes: -1441 }),
          'FT2'
        );
        const f13 = unwrap(await fulfillApi.getCareLog(request, sitter, JC, VC2), 'F13');
        expect(f13).toMatchObject({ expired: true, editable: false, submittable: false });
        const ins = await inspectOrder(request, JC);
        expect(ins.fulfill.careLogs.find((c) => c.visitId === VC2)?.status).toBe('DRAFT');
        sameInstant(ins.completionBasisAt, isoPlus(c1.completedAt, 24 * H));
        const d = unwrap(await orderApi.getOrderDetail(request, owner, JC), 'E2');
        expect(d.completionHint?.code).toBe('CARE_LOG_EXPIRED');
        const windowEnd = isoPlus(ins.completionBasisAt ?? '', 48 * H);
        sameInstant(d.completionHint?.autoCompleteAt, windowEnd);
        sameInstant(d.disputeWindowEndsAt, windowEnd);
        return {
          f13,
          completionBasisAt: ins.completionBasisAt,
          completionHint: d.completionHint,
          windowEnd,
          deadlineAt: f13.deadlineAt
        };
      }
    );

    const ownerPage = await openBrowserAs(browser, owner);
    const sitterPage = await openBrowserAs(browser, sitter);
    await step(
      'J3-41 飼主：無確認結案、逾期提示含自動結案時間、可回報、回報期限相同；VC1 有、VC2 無查看日誌',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${JC}`);
        await expect(ownerPage.getByTestId('owner-order-detail-btn-complete')).toHaveCount(0);
        await expect(ownerPage.getByTestId('owner-order-detail-complete-hint')).toHaveText(
          `保母未於期限內送出照護日誌，訂單將於 ${tpe(j340.windowEnd)} 自動結案`
        );
        await expect(ownerPage.getByTestId('owner-order-detail-btn-report-issue')).toBeVisible();
        await expect(ownerPage.getByTestId('owner-order-detail-dispute-window-ends-at')).toHaveText(
          tpe(j340.windowEnd)
        );
        await expect(ownerPage.getByTestId(`owner-order-detail-btn-view-log-${VC1}`)).toBeVisible();
        await expect(ownerPage.getByTestId(`owner-order-detail-btn-view-log-${VC2}`)).toHaveCount(
          0
        );
      }
    );
    await step('J3-41 保母：預計自動結案時間相同', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${JC}`);
      await expect(sitterPage.getByTestId('sitter-order-detail-auto-complete-at')).toHaveText(
        tpe(j340.windowEnd)
      );
    });

    await step(
      'J3-42 VC2 面板：「已逾期，未送出」、名稱與草稿文字、無輸入與按鈕',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${JC}/visits/${VC2}`);
        await expect(sitterPage.getByTestId('sitter-care-log-status')).toHaveText('已逾期，未送出');
        await expect(visitPanel(sitterPage)).toContainText('到府餵食 第 2 次');
        await expect(sitterPage.getByTestId('sitter-care-log-text')).toHaveText('VC2 草稿未送出');
        await expectCareLogReadOnly(sitterPage);
        await expect(sitterPage.getByTestId('sitter-care-log-input-file')).toHaveCount(0);
      }
    );
    await apiStep(
      'J3-42 F15 VC2「補送」→ 409 DEADLINE_PASSED（CARE_LOG_EDIT_ENDS_AT）；仍 DRAFT',
      async () => {
        const r = await fulfillApi.submitCareLog(request, sitter, JC, VC2, '補送');
        expectApiError(r, 409, 'DEADLINE_PASSED', { deadline: 'CARE_LOG_EDIT_ENDS_AT' });
        sameInstant(r.error?.payload?.deadlineAt as string, j340.deadlineAt);
        expect(
          (await inspectOrder(request, JC)).fulfill.careLogs.find((c) => c.visitId === VC2)?.status
        ).toBe('DRAFT');
        return r.error;
      }
    );

    await apiStep('J3-43 owner E25 → 409 VISITS_NOT_FINISHED', async () => {
      const r = await orderApi.completeOrder(request, owner, JC);
      expectApiError(r, 409, 'VISITS_NOT_FINISHED');
      return r.error;
    });

    await apiStep('J3-44 SHIFT-WINDOW(JC, +10 分) → C8 → 0 / 0 / 0；仍 IN_PROGRESS', async () => {
      const shift = await shiftDisputeWindow(request, owner, JC, 10);
      const c8 = await runCron(request, 'C8', JC);
      expect(c8.status).toBe(200);
      expect(cronCounts(c8)).toEqual({ processed: 0, skipped: 0, failed: 0 });
      expect(unwrap(await orderApi.getOrderDetail(request, owner, JC), 'E2').status).toBe(
        'IN_PROGRESS'
      );
      expect(countLogs(await inspectOrder(request, JC), 'ORDER_COMPLETED')).toBe(0);
      return { shift, c8: c8.body };
    });

    await apiStep('J3-45 SHIFT-WINDOW(JC, −1 分)（不跑 C8）', () =>
      shiftDisputeWindow(request, owner, JC, -1)
    );
    await step('J3-45 飼主：提示與回報期限皆「即將自動結案」、無回報問題', ownerPage, async () => {
      await ownerPage.reload();
      await expect(ownerPage.getByTestId('owner-order-detail-complete-hint')).toHaveText(
        '即將自動結案'
      );
      await expect(ownerPage.getByTestId('owner-order-detail-dispute-window-ends-at')).toHaveText(
        '即將自動結案'
      );
      await expect(ownerPage.getByTestId('owner-order-detail-btn-report-issue')).toHaveCount(0);
    });
    await step('J3-45 保母：預計自動結案時間「即將自動結案」', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${JC}`);
      await expect(sitterPage.getByTestId('sitter-order-detail-auto-complete-at')).toHaveText(
        '即將自動結案'
      );
    });
    await apiStep(
      'J3-45 E2 serverTime ≥ disputeWindowEndsAt、不可回報；E26 → 409 DEADLINE_PASSED（DISPUTE_WINDOW_ENDS_AT）；無待辦',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, owner, JC), 'E2');
        expect(Date.parse(d.serverTime)).toBeGreaterThanOrEqual(
          Date.parse(d.disputeWindowEndsAt ?? '')
        );
        expect(d.allowedActions ?? []).not.toContain('REPORT_SERVICE_ISSUE');
        const r = await orderApi.openServiceDispute(request, owner, JC, '逾期回報');
        expectApiError(r, 409, 'DEADLINE_PASSED', { deadline: 'DISPUTE_WINDOW_ENDS_AT' });
        const ins = await inspectOrder(request, JC);
        sameInstant(
          r.error?.payload?.deadlineAt as string,
          isoPlus(ins.completionBasisAt ?? '', 48 * H)
        );
        expect(unwrap(await orderApi.getOrderDetail(request, owner, JC), 'E2').status).toBe(
          'IN_PROGRESS'
        );
        expect(ins.adminTasks).toEqual([]);
        return {
          serverTime: d.serverTime,
          disputeWindowEndsAt: d.disputeWindowEndsAt,
          e26: r.error
        };
      }
    );

    const c8 = await apiStep(
      'J3-46 C8 → 1 / 0 / 0；COMPLETED（completedAt 在 C8 執行區間）；ORDER_COMPLETED（SYSTEM）、ORDER_AUTO_COMPLETED ×2（Email 應寄）',
      async () => {
        const r = await runCron(request, 'C8', JC);
        expect(r.status).toBe(200);
        expect(cronCounts(r)).toEqual({ processed: 1, skipped: 0, failed: 0 });
        const d = await pollUntil(
          () => orderApi.getOrderDetail(request, owner, JC),
          (x) => x.ok && x.body.status === 'COMPLETED'
        );
        const at = Date.parse(d.body.completedAt ?? '');
        expect(at).toBeGreaterThanOrEqual(Date.parse(r.body.startedAt) - SLACK_MS);
        expect(at).toBeLessThanOrEqual(Date.parse(r.body.finishedAt) + SLACK_MS);
        const ins = await awaitEmailSuppressed(request, JC, ['ORDER_AUTO_COMPLETED']);
        const oc = ins.orderLogs.filter((l) => l.actionType === 'ORDER_COMPLETED');
        expect(oc).toHaveLength(1);
        expect(oc[0]).toMatchObject({ operatorRole: 'SYSTEM', payload: { completedBy: 'SYSTEM' } });
        const auto = ins.notifications.filter((n) => n.type === 'ORDER_AUTO_COMPLETED');
        expect(auto.map((n) => `${n.recipientUserId}:${n.recipientRole}`).sort()).toEqual(
          [`${owner.userId}:OWNER`, `${sitter.userId}:SITTER`].sort()
        );
        expect(auto.every((n) => !n.mandatory && n.emailStatus === 'SUPPRESSED_TEST')).toBe(true);
        expect(countNotifications(ins, 'ORDER_COMPLETED_BY_OWNER')).toBe(0);
        expect(ins.notifications.filter((n) => n.recipientRole === 'ADMIN')).toHaveLength(0);
        expect(ins.fulfill.careLogs.find((c) => c.visitId === VC2)?.status).toBe('DRAFT');
        return {
          c8: r.body,
          completedAt: d.body.completedAt ?? '',
          log: oc[0],
          notifications: auto
        };
      }
    );
    await step('J3-46 飼主重新整理：已結案', ownerPage, async () => {
      await ownerPage.reload();
      await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已結案');
    });

    await apiStep('J3-47 再跑 C8 → 0 / 0 / 0；completedAt 不變、log / 通知筆數不變', async () => {
      const r = await runCron(request, 'C8', JC);
      expect(cronCounts(r)).toEqual({ processed: 0, skipped: 0, failed: 0 });
      sameInstant(
        unwrap(await orderApi.getOrderDetail(request, owner, JC), 'E2').completedAt,
        c8.completedAt
      );
      const ins = await inspectOrder(request, JC);
      expect(countLogs(ins, 'ORDER_COMPLETED')).toBe(1);
      expect(countNotifications(ins, 'ORDER_AUTO_COMPLETED')).toBe(2);
      return r.body;
    });

    await apiStep(
      'J3-48 sitter F14 VC2 → 409 ORDER_STATE_CONFLICT（COMPLETED）；owner F13 VC2 → 404；CARE_LOG_SUBMITTED 通知只有 VC1',
      async () => {
        const a = await fulfillApi.saveCareLogDraft(request, sitter, JC, VC2, '結案後補寫');
        expectApiError(a, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'COMPLETED' });
        const b = await fulfillApi.getCareLog(request, owner, JC, VC2);
        expectApiError(b, 404, 'NOT_FOUND');
        expect(countNotifications(await inspectOrder(request, JC), 'CARE_LOG_SUBMITTED')).toBe(1);
        return { f14: a.error, f13: b.error };
      }
    );
    await step('J3-48 飼主詳情：已結案、VC1 有、VC2 無查看日誌', ownerPage, async () => {
      await ownerPage.goto(`/owner/orders/${JC}`);
      await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已結案');
      await expect(ownerPage.getByTestId(`owner-order-detail-btn-view-log-${VC1}`)).toBeVisible();
      await expect(ownerPage.getByTestId(`owner-order-detail-btn-view-log-${VC2}`)).toHaveCount(0);
    });

    await sitterPage.context().close();
    await ownerPage.context().close();
  });

  test('§2.4 分支：系統出口 C7 殭屍關閉 + FC1 逾時結束，訂單仍能結案（訂單 JD）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision sitter / owner（§1.3）', () => setupJ3(request));
    guardTaipeiMidnight(p.serverTime);
    const { sitter, owner, D0 } = p;
    const { orderId: JD, visits } = await apiStep(
      '前置：MK-CONFIRMED P1 [D+1, D+2] × 1 → 平移日期(VD1, −4)',
      () => mkConfirmed(request, p, [addDaysYmd(D0, 1), addDaysYmd(D0, 2)], 1, -4)
    );
    const [VD1, VD2] = visits.map((v) => v.visitId);
    const Dm3 = addDaysYmd(D0, -3);
    const Dm2 = addDaysYmd(D0, -2);
    expect(visits.map((v) => v.serviceDate)).toEqual([Dm3, Dm2]);

    const sitterPage = await openBrowserAs(browser, sitter);
    const ownerPage = await openBrowserAs(browser, owner);

    await step(
      'J3-50 保母 /sitter/visits：今日無卡片；待處理依序 VD1（已超過可開始期限）、VD2（系統將於 … 關閉）',
      sitterPage,
      async () => {
        await sitterPage.goto('/sitter/visits');
        // 先等待處理區 2 張卡片出現（載入完成的同步點），evaluateAll 是一次性讀取、不會重試；
        // 「今日 0 張」在元素不存在時會立刻通過，不能當同步點
        const cards = sitterPage
          .getByTestId('sitter-dashboard-section-overdue')
          .locator('[data-testid^="sitter-dashboard-visit-card-"]');
        await expect(cards).toHaveCount(2);
        await expect(sitterPage.getByTestId('sitter-dashboard-section-today')).toBeVisible();
        await expect(
          sitterPage
            .getByTestId('sitter-dashboard-section-today')
            .locator('[data-testid^="sitter-dashboard-visit-card-"]')
        ).toHaveCount(0);
        expect(
          await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
        ).toEqual([`sitter-dashboard-visit-card-${VD1}`, `sitter-dashboard-visit-card-${VD2}`]);
        for (const v of [VD1, VD2]) {
          await expect(sitterPage.getByTestId(`sitter-dashboard-visit-status-${v}`)).toHaveText(
            '待執行'
          );
        }
        await expect(
          sitterPage.getByTestId(`sitter-dashboard-visit-deadline-passed-${VD1}`)
        ).toHaveText('已超過可開始期限，系統將自動關閉');
        await expect(
          sitterPage.getByTestId(`sitter-dashboard-visit-card-${VD1}`)
        ).not.toContainText('系統將於');
        await expect(sitterPage.getByTestId(`sitter-dashboard-visit-card-${VD2}`)).toContainText(
          `系統將於 ${tpe(za(Dm2))} 關閉`
        );
        await expect(
          sitterPage.getByTestId(`sitter-dashboard-visit-deadline-passed-${VD2}`)
        ).toHaveCount(0);
      }
    );
    await apiStep(
      'J3-50 F6 today=[]、overdue=[VD1, VD2]；zombieAt / zombieDeadlinePassed',
      async () => {
        const f6 = unwrap(await fulfillApi.getSitterDashboard(request, sitter), 'F6');
        expect(f6.today).toEqual([]);
        expect(f6.overdue.map((c) => c.visitId)).toEqual([VD1, VD2]);
        sameInstant(f6.overdue[0].zombieAt, za(Dm3));
        expect(f6.overdue[0].zombieDeadlinePassed).toBe(true);
        sameInstant(f6.overdue[1].zombieAt, za(Dm2));
        expect(f6.overdue[1].zombieDeadlinePassed).toBe(false);
        return f6;
      }
    );

    await step(
      'J3-51 開 VD1 面板：開始停用、「此行程已超過可開始期限，系統將自動關閉」',
      sitterPage,
      async () => {
        await sitterPage.getByTestId(`sitter-dashboard-visit-btn-open-${VD1}`).click();
        await expect(sitterPage).toHaveURL(
          (u) => u.pathname === `/sitter/orders/${JD}/visits/${VD1}`
        );
        await expect(sitterPage.getByTestId('sitter-visit-panel-btn-start')).toBeDisabled();
        await expect(
          sitterPage.getByTestId('sitter-visit-panel-deadline-passed-message')
        ).toHaveText('此行程已超過可開始期限，系統將自動關閉');
      }
    );
    await apiStep(
      'J3-51 F2 zombieDeadlinePassed、無 START；F3 → 409 DEADLINE_PASSED（VISIT_ZOMBIE_AT）；仍 CONFIRMED',
      async () => {
        const f2 = unwrap(await fulfillApi.getVisit(request, sitter, JD, VD1), 'F2');
        expect(f2.zombieDeadlinePassed).toBe(true);
        expect(f2.allowedActions).not.toContain('START');
        const r = await fulfillApi.startVisit(request, sitter, JD, VD1);
        expectApiError(r, 409, 'DEADLINE_PASSED', { deadline: 'VISIT_ZOMBIE_AT' });
        sameInstant(r.error?.payload?.deadlineAt as string, za(Dm3));
        expect(unwrap(await orderApi.getOrderDetail(request, owner, JD), 'E2').status).toBe(
          'CONFIRMED'
        );
        return {
          f2: { zombieDeadlinePassed: f2.zombieDeadlinePassed, allowedActions: f2.allowedActions },
          f3: r.error
        };
      }
    );

    await apiStep(
      'J3-52 C7 → 1 / 0 / 0；VD1 CLOSED_BY_SYSTEM、VD2 PENDING；IN_PROGRESS；log / 通知（Email 應寄）；[NOTI] 文案',
      async () => {
        const before = await inspectOrder(request, JD);
        const t0 = await serverMs(request, owner, JD);
        const c7 = await runCron(request, 'C7', JD);
        const t1 = await serverMs(request, owner, JD);
        expect(c7.status).toBe(200);
        expect(cronCounts(c7)).toEqual({ processed: 1, skipped: 0, failed: 0 });
        const ins = await awaitEmailSuppressed(request, JD, [
          'VISIT_CLOSED_BY_SYSTEM_SITTER',
          'VISIT_CLOSED_BY_SYSTEM_OWNER'
        ]);
        const vd1 = ins.fulfill.visits.find((v) => v.visitId === VD1);
        const vd2 = ins.fulfill.visits.find((v) => v.visitId === VD2);
        expect(vd1).toMatchObject({ status: 'CLOSED_BY_SYSTEM', serviceDate: Dm3 });
        expectBetween(vd1?.closedAt, t0, t1, 'closedAt');
        expect(vd2).toMatchObject({ status: 'PENDING', serviceDate: Dm2 });
        expect(ins.status).toBe('IN_PROGRESS');
        expect(
          countLogs(ins, 'VISITS_CLOSED_BY_SYSTEM') - countLogs(before, 'VISITS_CLOSED_BY_SYSTEM')
        ).toBe(1);
        expect(
          ins.orderLogs.find((l) => l.actionType === 'VISITS_CLOSED_BY_SYSTEM')?.payload
        ).toMatchObject({
          visitIds: [VD1]
        });
        const os = ins.orderLogs.filter((l) => l.actionType === 'ORDER_STARTED');
        expect(os).toHaveLength(1);
        expect(os[0]).toMatchObject({
          operatorRole: 'SYSTEM',
          payload: { visitId: VD1, cause: 'CLOSED_BY_SYSTEM' }
        });
        const ns = ins.notifications.filter((n) => n.type === 'VISIT_CLOSED_BY_SYSTEM_SITTER');
        const no = ins.notifications.filter((n) => n.type === 'VISIT_CLOSED_BY_SYSTEM_OWNER');
        expect(ns).toHaveLength(1);
        expect(no).toHaveLength(1);
        expect(ns[0]).toMatchObject({ recipientRole: 'SITTER', mandatory: false });
        expect(no[0]).toMatchObject({ recipientRole: 'OWNER', mandatory: false });
        const s = await awaitNotification(request, sitter, {
          type: 'VISIT_CLOSED_BY_SYSTEM_SITTER',
          role: 'SITTER',
          predicate: (n) => n.linkPath.includes(JD)
        });
        expect(s.content).toBe(`${Dm3} 到府餵食 未於期限內開始，已由系統關閉`);
        expect(s.linkPath).toBe(`/sitter/orders/${JD}`);
        const o = await awaitNotification(request, owner, {
          type: 'VISIT_CLOSED_BY_SYSTEM_OWNER',
          role: 'OWNER',
          predicate: (n) => n.linkPath.includes(JD)
        });
        expect(o.content).toBe(`保母未於期限內開始 ${Dm3} 到府餵食，系統已關閉此行程`);
        expect(o.linkPath).toBe(`/owner/orders/${JD}`);
        return {
          c7: c7.body,
          visits: ins.fulfill.visits,
          orderStarted: os[0],
          notifications: [...ns, ...no],
          sitterNoti: s,
          ownerNoti: o
        };
      }
    );

    await step('J3-53 飼主詳情：VD1 系統結案、VD2 待執行、結案提示', ownerPage, async () => {
      await ownerPage.goto(`/owner/orders/${JD}`);
      await expect(ownerPage.getByTestId(`owner-order-detail-visit-status-${VD1}`)).toHaveText(
        '系統結案'
      );
      await expect(ownerPage.getByTestId(`owner-order-detail-visit-status-${VD2}`)).toHaveText(
        '待執行'
      );
      await expect(ownerPage.getByTestId('owner-order-detail-complete-hint')).toHaveText(
        COMPLETE_HINT
      );
    });
    await apiStep('J3-53 E2 completionHint VISITS_NOT_FINISHED', async () => {
      const d = unwrap(await orderApi.getOrderDetail(request, owner, JD), 'E2');
      expect(d.completionHint?.code).toBe('VISITS_NOT_FINISHED');
      return d.completionHint;
    });

    const f3Calls = trackApiCalls(sitterPage, 'POST', `/api/orders/${JD}/visits/${VD2}/start`);
    await step('J3-54 保母重新整理 /sitter/visits：待處理只剩 VD2', sitterPage, async () => {
      await sitterPage.goto('/sitter/visits');
      const cards = sitterPage
        .getByTestId('sitter-dashboard-section-overdue')
        .locator('[data-testid^="sitter-dashboard-visit-card-"]');
      await expect(cards).toHaveCount(1);
      await expect(sitterPage.getByTestId(`sitter-dashboard-visit-card-${VD2}`)).toBeVisible();
    });
    await apiStep('J3-54 F6 overdue = [VD2]', async () => {
      const f6 = unwrap(await fulfillApi.getSitterDashboard(request, sitter), 'F6');
      expect(f6.overdue.map((c) => c.visitId)).toEqual([VD2]);
      return f6;
    });
    await step('J3-54 開 VD2 面板並開始：執行中', sitterPage, async () => {
      await sitterPage.getByTestId(`sitter-dashboard-visit-btn-open-${VD2}`).click();
      await sitterPage.getByTestId('sitter-visit-panel-btn-start').click();
      await expect(sitterPage.getByTestId('sitter-visit-panel-status')).toHaveText('執行中');
    });
    await apiStep(
      'J3-54 F3 200 IN_PROGRESS；VISIT_STARTED +1、ORDER_STARTED 仍只有 SYSTEM 1 列',
      async () => {
        const res = await callBody<{ orderStatus: string }>(
          await expectSingleCall(f3Calls, 'F3', 200)
        );
        expect(res.orderStatus).toBe('IN_PROGRESS');
        const ins = await inspectOrder(request, JD);
        const vs = ins.orderLogs.filter((l) => l.actionType === 'VISIT_STARTED');
        expect(vs).toHaveLength(1);
        expect(vs[0].payload).toMatchObject({ visitId: VD2 });
        const os = ins.orderLogs.filter((l) => l.actionType === 'ORDER_STARTED');
        expect(os).toHaveLength(1);
        expect(os[0].operatorRole).toBe('SYSTEM');
        return { f3: res, visitStarted: vs[0] };
      }
    );

    let vd2CompletedAt = '';
    await apiStep(
      'J3-55 面板不重整；FT2 STARTED_AT −1450 → FC1 → 1 / 0 / 0；VD2 DONE / SYSTEM；log / 通知；[NOTI]',
      async () => {
        const before = await inspectOrder(request, JD);
        unwrap(await shiftVisitTime(request, VD2, { target: 'STARTED_AT', minutes: -1450 }), 'FT2');
        const t0 = await serverMs(request, owner, JD);
        const fc1 = await runCron(request, 'FC1', JD);
        const t1 = await serverMs(request, owner, JD);
        expect(fc1.status).toBe(200);
        expect(cronCounts(fc1)).toEqual({ processed: 1, skipped: 0, failed: 0 });
        const ins = await awaitInspect(
          request,
          JD,
          (i) => countNotifications(i, 'VISIT_AUTO_COMPLETED') > 0
        );
        const vd2 = ins.fulfill.visits.find((v) => v.visitId === VD2);
        expect(vd2).toMatchObject({ status: 'DONE', completionSource: 'SYSTEM' });
        expectBetween(vd2?.completedAt, t0, t1, 'completedAt');
        vd2CompletedAt = vd2?.completedAt ?? '';
        const ac = ins.orderLogs.filter((l) => l.actionType === 'VISIT_AUTO_COMPLETED');
        expect(ac).toHaveLength(1);
        expect(ac[0].operatorRole).toBe('SYSTEM');
        expect(ac[0].payload).toMatchObject({ visitId: VD2 });
        expect(ac[0].payload?.startedAt).toBeTruthy();
        expect(ac[0].payload?.completedAt).toBeTruthy();
        const n = ins.notifications.filter((x) => x.type === 'VISIT_AUTO_COMPLETED');
        expect(n).toHaveLength(1);
        expect(n[0]).toMatchObject({ recipientRole: 'SITTER', mandatory: false });
        expect(
          ins.notifications.filter((x) => x.recipientRole === 'OWNER').length -
            before.notifications.filter((x) => x.recipientRole === 'OWNER').length
        ).toBe(0);
        sameInstant(ins.completionBasisAt, isoPlus(vd2CompletedAt, 24 * H));
        const s = await awaitNotification(request, sitter, {
          type: 'VISIT_AUTO_COMPLETED',
          role: 'SITTER',
          predicate: (x) => x.linkPath.includes(VD2)
        });
        expect(s.content).toBe(
          `${Dm2} 到府餵食 開始後超過 24 小時未結束，系統已自動結束。請於 ${tpe(isoPlus(vd2CompletedAt, 24 * H))} 前送出照護日誌`
        );
        expect(s.linkPath).toBe(`/sitter/orders/${JD}/visits/${VD2}`);
        return { fc1: fc1.body, visit: vd2, log: ac[0], notification: n[0], sitterNoti: s };
      }
    );

    const f4Calls = trackApiCalls(sitterPage, 'POST', `/api/orders/${JD}/visits/${VD2}/complete`);
    const f2Calls = trackApiCalls(sitterPage, 'GET', `/api/orders/${JD}/visits/${VD2}`);
    let f2Before = 0;
    await step(
      'J3-56 在未重整面板點結束 → 確認：「此行程已由系統自動結束」',
      sitterPage,
      async () => {
        await sitterPage.getByTestId('sitter-visit-panel-btn-complete').click();
        f2Before = f2Calls.length;
        await sitterPage.getByTestId('sitter-visit-panel-btn-complete-confirm').click();
        await expect(sitterPage.getByText('此行程已由系統自動結束')).toBeVisible();
        expect(f2Calls.length - f2Before).toBe(0);
      }
    );
    await apiStep(
      'J3-56 頁面 F4 → 409 VISIT_STATE_CONFLICT（DONE / SYSTEM）；點擊到文案之間未送 F2',
      async () => {
        const call = await expectSingleCall(f4Calls, 'F4', 409);
        const err = await callBody<{ code: string; payload: Record<string, unknown> }>(call);
        expect(err.code).toBe('VISIT_STATE_CONFLICT');
        expect(err.payload).toMatchObject({
          currentVisitStatus: 'DONE',
          completionSource: 'SYSTEM'
        });
        return { f4: err, f2RequestsBetween: f2Calls.length - f2Before };
      }
    );

    let f13Before: CareLogView | undefined;
    await step('J3-57 重整 VD2 面板：已完工 + 系統自動結束、日誌期限', sitterPage, async () => {
      await sitterPage.reload();
      await expect(sitterPage.getByTestId('sitter-visit-panel-status')).toContainText('已完工');
      await expect(sitterPage.getByTestId('sitter-visit-panel-auto-completed-label')).toHaveText(
        '系統自動結束'
      );
      await expect(sitterPage.getByTestId('sitter-care-log-deadline')).toHaveText(
        `請於 ${tpe(isoPlus(vd2CompletedAt, 24 * H))} 前送出`
      );
      f13Before = unwrap(await fulfillApi.getCareLog(request, sitter, JD, VD2), 'F13');
    });
    const f15Calls = trackApiCalls(
      sitterPage,
      'POST',
      `/api/orders/${JD}/visits/${VD2}/care-log/submit`
    );
    await step('J3-57 輸入「忘記按結束，補送日誌」送出：轉唯讀', sitterPage, async () => {
      await sitterPage.getByTestId('sitter-care-log-input-text').fill('忘記按結束，補送日誌');
      await submitCareLogUI(sitterPage);
      await expectCareLogReadOnly(sitterPage);
    });
    await apiStep(
      'J3-57 F13 VD2 deadlineAt = completedAt + 24h、submittable；F15 200 SUBMITTED',
      async () => {
        sameInstant(f13Before?.deadlineAt, isoPlus(vd2CompletedAt, 24 * H));
        expect(f13Before?.submittable).toBe(true);
        const res = await callBody<{ status: string }>(
          await expectSingleCall(f15Calls, 'F15', 200)
        );
        expect(res.status).toBe('SUBMITTED');
        return {
          f13: { deadlineAt: f13Before?.deadlineAt, submittable: f13Before?.submittable },
          f15: res
        };
      }
    );

    await step(
      'J3-58 飼主重整：VD1 系統結案；VD2 已完工 + 系統自動結束 + 查看日誌；可確認結案、無提示',
      ownerPage,
      async () => {
        await ownerPage.reload();
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-status-${VD1}`)).toHaveText(
          '系統結案'
        );
        await expect(ownerPage.getByTestId(`owner-order-detail-visit-status-${VD2}`)).toHaveText(
          '已完工'
        );
        await expect(
          ownerPage.getByTestId(`owner-order-detail-visit-auto-completed-${VD2}`)
        ).toHaveText('系統自動結束');
        await expect(ownerPage.getByTestId(`owner-order-detail-btn-view-log-${VD2}`)).toBeVisible();
        await expect(ownerPage.getByTestId('owner-order-detail-btn-complete')).toBeVisible();
        await expect(ownerPage.getByTestId('owner-order-detail-complete-hint')).toHaveCount(0);
      }
    );
    await apiStep('J3-58 E2 無 completionHint、可 COMPLETE', async () => {
      const d = unwrap(await orderApi.getOrderDetail(request, owner, JD), 'E2');
      expect(d).not.toHaveProperty('completionHint');
      expect(d.allowedActions).toContain('COMPLETE');
      return d.allowedActions;
    });

    const e25Calls = trackApiCalls(ownerPage, 'POST', `/api/orders/${JD}/complete`);
    await step('J3-59 確認結案 → 已結案', ownerPage, async () => {
      await ownerPage.getByTestId('owner-order-detail-btn-complete').click();
      await ownerPage.getByTestId('owner-order-complete-btn-confirm').click();
      await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已結案');
    });
    await apiStep(
      'J3-59 E25 200 COMPLETED；ORDER_COMPLETED（OWNER）+1；ORDER_COMPLETED_BY_OWNER（SITTER）+1',
      async () => {
        const res = await callBody<{ status: string }>(
          await expectSingleCall(e25Calls, 'E25', 200)
        );
        expect(res.status).toBe('COMPLETED');
        const ins = await awaitInspect(
          request,
          JD,
          (i) => countNotifications(i, 'ORDER_COMPLETED_BY_OWNER') > 0
        );
        const oc = ins.orderLogs.filter((l) => l.actionType === 'ORDER_COMPLETED');
        expect(oc).toHaveLength(1);
        expect(oc[0].operatorRole).toBe('OWNER');
        const n = ins.notifications.filter((x) => x.type === 'ORDER_COMPLETED_BY_OWNER');
        expect(n).toHaveLength(1);
        expect(n[0].recipientRole).toBe('SITTER');
        return { response: res, log: oc[0], notification: n[0] };
      }
    );

    await apiStep('J3-60 再跑 C7、FC1 → 0 / 0 / 0；業務 log 序列與通知恰各 1', async () => {
      const c7 = await runCron(request, 'C7', JD);
      const fc1 = await runCron(request, 'FC1', JD);
      expect(cronCounts(c7)).toEqual({ processed: 0, skipped: 0, failed: 0 });
      expect(cronCounts(fc1)).toEqual({ processed: 0, skipped: 0, failed: 0 });
      const ins = await inspectOrder(request, JD);
      const logs = businessLogs(ins);
      const startIdx = logs.findIndex((l) =>
        ['VISITS_CLOSED_BY_SYSTEM', 'ORDER_STARTED'].includes(l.actionType)
      );
      const phase = logs.slice(startIdx).map((l) => l.actionType);
      expect(phase.slice(0, 2).sort()).toEqual(['ORDER_STARTED', 'VISITS_CLOSED_BY_SYSTEM']);
      expect(phase.slice(2)).toEqual([
        'VISIT_STARTED',
        'VISIT_AUTO_COMPLETED',
        'CARE_LOG_SUBMITTED',
        'ORDER_COMPLETED'
      ]);
      // 通知與業務 log 同交易寫入但時間戳來源不同，可能早於 log 數微秒；容許 1 秒
      const since = Date.parse(logs[startIdx].createdAt) - 1000;
      const later = ins.notifications
        .filter((n) => Date.parse(n.createdAt) >= since)
        .map((n) => n.type ?? '');
      expect(later.sort()).toEqual(
        [
          'VISIT_CLOSED_BY_SYSTEM_SITTER',
          'VISIT_CLOSED_BY_SYSTEM_OWNER',
          'VISIT_AUTO_COMPLETED',
          'CARE_LOG_SUBMITTED',
          'ORDER_COMPLETED_BY_OWNER'
        ].sort()
      );
      return { c7: c7.body, fc1: fc1.body, logs: phase, notifications: later };
    });

    await sitterPage.context().close();
    await ownerPage.context().close();
  });
});
