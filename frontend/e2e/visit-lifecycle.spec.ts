import { test, expect, type Page } from '@playwright/test';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession, unsignedJwt } from './support/mockSession';
import {
  apiPath,
  errorReply,
  mockApi,
  mockCareLog,
  mockModificationHistory,
  mockOrderDetail,
  mockVisits,
  ok,
  type MockCalls
} from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addDaysYmd,
  addMinutesIso,
  buildDashboardCard,
  buildOrderDetail,
  buildOrderVisitItem,
  buildSitterCareLog,
  buildVisitDetail,
  buildVisitList,
  buildVisitRow,
  taipeiDate
} from './support/orderFixtures';
import type { ChecklistItem, DashboardCard, VisitDetail, VisitRow } from '../src/api/fulfillApi';
import type { OrderDetail } from '../src/api/orderApi';

/**
 * TS-008 行程生命週期 —— mock 版（只涵蓋畫面行為）。
 *
 * TS-008 整份是旅程型；這支只驗「畫面預期」欄：保母 / 飼主「行程」頁、服務面板開始鈕三態、
 * 結束確認框、409 衝突文案（未重新整理面板，且點擊後不重抓 F2）、訂單詳情行程區塊、行程命名。
 * 行程狀態轉移、O9、排程（C7 / FC1）、order_logs、通知、權限、冪等回放由 journeys/visit-lifecycle.spec.ts 與後端整合測試負責。
 *
 * `D0` = fixture serverTime 的 Asia/Taipei 日期（2026-12-01）。
 */

const A = 'order-a';
const D0 = taipeiDate(MOCK_SERVER_TIME);
const P1 = 'plan-p1';
const P2 = 'plan-p2';
const OWNER = { userId: 'owner-1', displayName: '林飼主' };
const SITTER_ID = 'sitter-1';
const PET = { petId: 'pet-1', name: '咪咪' };

const tpe = (iso: string) =>
  new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
/** ZA(d) = d 00:00 Asia/Taipei + 72h（UTC ISO） */
const za = (ymd: string) => `${addDaysYmd(ymd, 2)}T16:00:00Z`;

const tasks = (visitId: string, titles: string[], completed = 0): VisitRow['checklist'] => {
  const items: ChecklistItem[] = titles.map((title, i) => ({
    itemId: `${visitId}-i${i + 1}`,
    title,
    sortOrder: i,
    isCompleted: i < completed,
    ...(i < completed ? { checkedAt: MOCK_SERVER_TIME } : {}),
    createdSource: 'SYSTEM'
  }));
  return { total: items.length, completed, items };
};
const FEED_TASKS = ['餵乾糧', '換貓砂', '清水碗'];

function visit(overrides: Partial<VisitDetail> & { visitId: string }): VisitDetail {
  const base = buildVisitDetail({
    orderId: A,
    planId: P1,
    name: '到府餵食',
    serviceDate: D0,
    owner: OWNER,
    pets: [PET],
    orderStatus: 'CONFIRMED',
    zombieAt: za(D0),
    dateReached: true,
    allowedActions: ['START', 'RENAME', 'EDIT_CHECKLIST'],
    checklist: tasks(overrides.visitId, FEED_TASKS),
    ...overrides
  });
  if (base.status !== 'PENDING') delete base.zombieAt;
  return base;
}

/** 面板 F2：依 `state()` 回不同內容，回傳 GET 次數 */
async function mockPanel(page: Page, detail: () => VisitDetail): Promise<MockCalls> {
  const d = detail();
  return mockApi(page, 'GET', apiPath.visit(d.orderId, d.visitId), () => ok(detail()));
}

async function openPanel(page: Page, v: { orderId?: string; visitId: string }) {
  await page.goto(`/sitter/orders/${v.orderId ?? A}/visits/${v.visitId}`);
  await expect(page.getByTestId('sitter-visit-panel-status')).toBeVisible();
}

const startedAt = addMinutesIso(MOCK_SERVER_TIME, -1);
const completedAt = MOCK_SERVER_TIME;

test.describe('TS-008 開始與結束（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('V-01 ~ V-03 保母行程頁 → 服務面板 → 開始行程', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const V1 = 'v1';
    const V3 = 'v3';
    await mockApi(
      page,
      'GET',
      apiPath.sitterDashboard(),
      ok({
        today: [
          buildDashboardCard({
            visitId: V1,
            orderId: A,
            name: '到府餵食',
            counterpart: OWNER,
            pets: [PET],
            zombieAt: za(D0)
          }),
          buildDashboardCard({
            visitId: V3,
            orderId: A,
            name: '陪玩',
            counterpart: OWNER,
            pets: [PET],
            zombieAt: za(D0)
          })
        ],
        overdue: []
      })
    );
    let f3: MockCalls = [];
    const f2 = await mockPanel(page, () =>
      f3.length
        ? visit({
            visitId: V1,
            status: 'IN_PROGRESS',
            startedAt,
            orderStatus: 'IN_PROGRESS',
            allowedActions: ['COMPLETE', 'RENAME', 'EDIT_CHECKLIST', 'CHECK_ITEM', 'EDIT_CARE_LOG']
          })
        : visit({ visitId: V1 })
    );
    await mockCareLog(
      page,
      A,
      buildSitterCareLog({
        visitId: V1,
        visitName: '到府餵食',
        serviceDate: D0,
        deadlineAt: undefined,
        submittable: false
      })
    );
    f3 = await mockApi(
      page,
      'POST',
      apiPath.visitAction(A, V1, 'start'),
      ok({ visitId: V1, status: 'IN_PROGRESS', orderStatus: 'IN_PROGRESS', startedAt })
    );

    await step(
      'V-01 /sitter/visits：今日行程依序 V1、V3，皆「待執行」，無待處理區',
      page,
      async () => {
        await page.goto('/sitter/visits');
        const cards = page
          .getByTestId('sitter-dashboard-section-today')
          .locator('[data-testid^="sitter-dashboard-visit-card-"]');
        await expect(cards).toHaveCount(2);
        await expect
          .poll(() => cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid'))))
          .toEqual([`sitter-dashboard-visit-card-${V1}`, `sitter-dashboard-visit-card-${V3}`]);
        await expect(page.getByTestId(`sitter-dashboard-visit-status-${V1}`)).toHaveText('待執行');
        await expect(page.getByTestId(`sitter-dashboard-visit-status-${V3}`)).toHaveText('待執行');
        await expect(page.getByTestId(`sitter-dashboard-visit-card-${V1}`)).toContainText(
          '到府餵食'
        );
        await expect(page.getByTestId(`sitter-dashboard-visit-card-${V3}`)).toContainText('陪玩');
        await expect(page.getByTestId('sitter-dashboard-section-overdue')).toHaveCount(0);
      }
    );
    await step(
      'V-02 點進入服務面板：名稱、日期、飼主、毛孩、待執行、開始可按、無提示',
      page,
      async () => {
        await page.getByTestId(`sitter-dashboard-visit-btn-open-${V1}`).click();
        await expect(page).toHaveURL(new RegExp(`/sitter/orders/${A}/visits/${V1}$`));
        const panel = page.getByTestId('sitter-visit-panel');
        await expect(panel).toContainText('到府餵食');
        await expect(panel).toContainText(D0);
        await expect(panel).toContainText(OWNER.displayName);
        await expect(panel).toContainText('咪咪');
        await expect(page.getByTestId('sitter-visit-panel-status')).toHaveText('待執行');
        await expect(page.getByTestId('sitter-visit-panel-btn-start')).toBeEnabled();
        await expect(page.getByTestId('sitter-visit-panel-date-not-reached-message')).toHaveCount(
          0
        );
        await expect(page.getByTestId('sitter-visit-panel-deadline-passed-message')).toHaveCount(0);
      }
    );
    await step(
      'V-03 點開始行程 → 執行中、開始時間、結束鈕出現（F3 恰一次、帶 Idempotency-Key）',
      page,
      async () => {
        await page.getByTestId('sitter-visit-panel-btn-start').click();
        await expect(page.getByTestId('sitter-visit-panel-status')).toHaveText('執行中');
        await expect(page.getByTestId('sitter-visit-panel')).toContainText(
          `開始時間${tpe(startedAt)}`
        );
        await expect(page.getByTestId('sitter-visit-panel-btn-complete')).toBeVisible();
        await expect(page.getByTestId('sitter-visit-panel-btn-start')).toHaveCount(0);
        expect(f3).toHaveLength(1);
        expect(f3[0].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
        return { f3Calls: f3.length, f2Calls: f2.length };
      }
    );
  });

  test('V-07 行程日期未到：開始鈕停用、顯示「行程日期為 {D+1}，當天才能開始」', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const V2 = 'v2';
    await mockPanel(page, () =>
      visit({
        visitId: V2,
        serviceDate: addDaysYmd(D0, 1),
        zombieAt: za(addDaysYmd(D0, 1)),
        dateReached: false,
        allowedActions: ['RENAME', 'EDIT_CHECKLIST']
      })
    );
    await step('V-07 V2 面板', page, async () => {
      await openPanel(page, { visitId: V2 });
      await expect(page.getByTestId('sitter-visit-panel-btn-start')).toBeDisabled();
      await expect(page.getByTestId('sitter-visit-panel-date-not-reached-message')).toHaveText(
        `行程日期為 ${addDaysYmd(D0, 1)}，當天才能開始`
      );
      await expect(page.getByTestId('sitter-visit-panel-deadline-passed-message')).toHaveCount(0);
    });
  });

  test('V-10 / V-11 / V-44 結束確認框（尚有 3 項未打勾）→ 確認 → 已完工、結束時間、日誌期限', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const V1 = 'v1';
    let f4: MockCalls = [];
    const deadline = addMinutesIso(completedAt, 24 * 60);
    await mockPanel(page, () =>
      f4.length
        ? visit({
            visitId: V1,
            status: 'DONE',
            startedAt,
            completedAt,
            completionSource: 'SITTER',
            orderStatus: 'IN_PROGRESS',
            careLog: { deadlineAt: deadline, expired: false },
            allowedActions: ['RENAME', 'EDIT_CARE_LOG', 'SUBMIT_CARE_LOG']
          })
        : visit({
            visitId: V1,
            status: 'IN_PROGRESS',
            startedAt,
            orderStatus: 'IN_PROGRESS',
            allowedActions: ['COMPLETE', 'RENAME', 'EDIT_CHECKLIST', 'CHECK_ITEM', 'EDIT_CARE_LOG']
          })
    );
    await mockApi(page, 'GET', apiPath.careLog(A, V1), () =>
      ok(
        buildSitterCareLog({
          visitId: V1,
          visitName: '到府餵食',
          serviceDate: D0,
          ...(f4.length ? { deadlineAt: deadline, submittable: true } : { deadlineAt: undefined })
        })
      )
    );
    f4 = await mockApi(
      page,
      'POST',
      apiPath.visitAction(A, V1, 'complete'),
      ok({
        visitId: V1,
        status: 'DONE',
        completionSource: 'SITTER',
        completedAt,
        careLogDeadlineAt: deadline
      })
    );

    await step(
      'V-10 點結束行程 → 確認框含 24 小時日誌提醒與「尚有 3 項未打勾（不影響結束）」',
      page,
      async () => {
        await openPanel(page, { visitId: V1 });
        await page.getByTestId('sitter-visit-panel-btn-complete').click();
        const dialog = page.getByTestId('sitter-visit-panel-complete-dialog');
        await expect(dialog).toContainText(
          '結束後無法再開始此行程。請於結束後 24 小時內送出照護日誌，逾時日誌將無法送出。'
        );
        await expect(dialog).toContainText('尚有 3 項未打勾（不影響結束）');
        expect(f4).toHaveLength(0);
      }
    );
    await step(
      'V-11 / V-44 確認 → 已完工、結束時間、「請於 completedAt+24h 前送出」，無「系統自動結束」',
      page,
      async () => {
        await page.getByTestId('sitter-visit-panel-btn-complete-confirm').click();
        await expect(page.getByTestId('sitter-visit-panel-status')).toHaveText('已完工');
        await expect(page.getByTestId('sitter-visit-panel')).toContainText(
          `結束時間${tpe(completedAt)}`
        );
        await expect(page.getByTestId('sitter-care-log-deadline')).toHaveText(
          `請於 ${tpe(deadline)} 前送出`
        );
        await expect(page.getByTestId('sitter-visit-panel-auto-completed-label')).toHaveCount(0);
        expect(f4).toHaveLength(1);
        expect(f4[0].idempotencyKey).toBeTruthy();
        return { f4Calls: f4.length };
      }
    );
  });

  for (const c of [
    { id: 'V-14', label: 'V3 無檢核項', checklist: tasks('v3', []) },
    { id: 'V-16', label: '3 項全部已勾', checklist: tasks('v2', FEED_TASKS, 3) }
  ]) {
    test(`${c.id} ${c.label}：結束確認框含 24 小時提醒、不含「尚有」`, async ({ page }) => {
      await mockDemoSession(page, 'sitter');
      await mockPanel(page, () =>
        visit({
          visitId: 'vx',
          status: 'IN_PROGRESS',
          startedAt,
          orderStatus: 'IN_PROGRESS',
          checklist: c.checklist,
          allowedActions: ['COMPLETE', 'EDIT_CHECKLIST', 'CHECK_ITEM', 'EDIT_CARE_LOG']
        })
      );
      await mockCareLog(page, A, buildSitterCareLog({ visitId: 'vx', deadlineAt: undefined }));
      await step(`${c.id} 點結束行程看確認框`, page, async () => {
        await openPanel(page, { visitId: 'vx' });
        await page.getByTestId('sitter-visit-panel-btn-complete').click();
        const dialog = page.getByTestId('sitter-visit-panel-complete-dialog');
        await expect(dialog).toContainText('24 小時內送出照護日誌');
        await expect(dialog).not.toContainText('尚有');
      });
    });
  }

  const conflicts = [
    {
      id: 'V-15',
      action: 'start' as const,
      status: 'PENDING',
      payload: { currentVisitStatus: 'IN_PROGRESS' },
      code: 'VISIT_STATE_CONFLICT',
      text: '此行程已開始'
    },
    {
      id: 'V-17',
      action: 'complete' as const,
      status: 'IN_PROGRESS',
      payload: { currentVisitStatus: 'DONE', completionSource: 'SITTER' },
      code: 'VISIT_STATE_CONFLICT',
      text: '此行程已結束'
    },
    {
      id: 'V-33',
      action: 'start' as const,
      status: 'PENDING',
      payload: { currentVisitStatus: 'CLOSED_BY_SYSTEM' },
      code: 'VISIT_STATE_CONFLICT',
      text: '此行程已由系統關閉'
    },
    {
      id: 'V-40',
      action: 'complete' as const,
      status: 'IN_PROGRESS',
      payload: { currentVisitStatus: 'DONE', completionSource: 'SYSTEM' },
      code: 'VISIT_STATE_CONFLICT',
      text: '此行程已由系統自動結束'
    },
    {
      id: 'V-52',
      action: 'start' as const,
      status: 'PENDING',
      payload: { currentVisitStatus: 'CANCELLED' },
      code: 'VISIT_STATE_CONFLICT',
      text: '此行程已取消'
    },
    {
      id: 'V-64',
      action: 'start' as const,
      status: 'PENDING',
      payload: { currentStatus: 'CANCELLED' },
      code: 'ORDER_STATE_CONFLICT',
      text: '訂單狀態已變更，請重新整理'
    }
  ];
  for (const c of conflicts) {
    test(`${c.id} 未重新整理的面板按${c.action === 'start' ? '開始' : '結束'} → 409「${c.text}」，期間不重抓 F2`, async ({
      page
    }) => {
      await mockDemoSession(page, 'sitter');
      const inProgress = c.status === 'IN_PROGRESS';
      const f2 = await mockPanel(page, () =>
        visit({
          visitId: 'vs',
          status: c.status,
          ...(inProgress
            ? {
                startedAt,
                orderStatus: 'IN_PROGRESS',
                allowedActions: ['COMPLETE', 'EDIT_CHECKLIST', 'CHECK_ITEM', 'EDIT_CARE_LOG']
              }
            : {})
        })
      );
      if (inProgress)
        await mockCareLog(page, A, buildSitterCareLog({ visitId: 'vs', deadlineAt: undefined }));
      const call = await mockApi(
        page,
        'POST',
        apiPath.visitAction(A, 'vs', c.action),
        errorReply(409, c.code, c.payload)
      );
      await step(`${c.id} 面板顯示「${c.text}」`, page, async () => {
        await openPanel(page, { visitId: 'vs' });
        const before = f2.length;
        if (c.action === 'start') {
          await page.getByTestId('sitter-visit-panel-btn-start').click();
        } else {
          await page.getByTestId('sitter-visit-panel-btn-complete').click();
          await page.getByTestId('sitter-visit-panel-btn-complete-confirm').click();
        }
        await expect(page.getByTestId('sitter-visit-panel').getByRole('alert')).toHaveText(c.text);
        expect(call).toHaveLength(1);
        expect(f2.length).toBe(before);
        return {
          response: { status: call[0].status, code: c.code, payload: c.payload },
          f2CallsDuringClick: f2.length - before
        };
      });
    });
  }

  test('V-19 / V-21 / V-22 殭屍期限：已過 → 開始停用與提示；未過 → 可開始', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const VB1 = 'vb1';
    const VB2 = 'vb2';
    await mockPanel(page, () =>
      visit({
        visitId: VB2,
        name: '陪玩',
        planId: P2,
        serviceDate: addDaysYmd(D0, -3),
        zombieAt: za(addDaysYmd(D0, -3)),
        zombieDeadlinePassed: true,
        allowedActions: ['RENAME', 'EDIT_CHECKLIST']
      })
    );
    let f3: MockCalls = [];
    await mockPanel(page, () =>
      f3.length
        ? visit({
            visitId: VB1,
            serviceDate: addDaysYmd(D0, -2),
            status: 'IN_PROGRESS',
            startedAt,
            orderStatus: 'IN_PROGRESS',
            allowedActions: ['COMPLETE', 'EDIT_CHECKLIST', 'CHECK_ITEM', 'EDIT_CARE_LOG']
          })
        : visit({ visitId: VB1, serviceDate: addDaysYmd(D0, -2), zombieAt: za(addDaysYmd(D0, -2)) })
    );
    await mockCareLog(page, A, buildSitterCareLog({ visitId: VB1, deadlineAt: undefined }));
    f3 = await mockApi(
      page,
      'POST',
      apiPath.visitAction(A, VB1, 'start'),
      ok({ visitId: VB1, status: 'IN_PROGRESS', orderStatus: 'IN_PROGRESS', startedAt })
    );
    await step(
      'V-19 VB2（D-3）面板：開始停用、「此行程已超過可開始期限，系統將自動關閉」',
      page,
      async () => {
        await openPanel(page, { visitId: VB2 });
        await expect(page.getByTestId('sitter-visit-panel-btn-start')).toBeDisabled();
        await expect(page.getByTestId('sitter-visit-panel-deadline-passed-message')).toHaveText(
          '此行程已超過可開始期限，系統將自動關閉'
        );
        await expect(page.getByTestId('sitter-visit-panel-date-not-reached-message')).toHaveCount(
          0
        );
      }
    );
    await step('V-21 VB1（D-2）面板：開始可按、無期限提示', page, async () => {
      await openPanel(page, { visitId: VB1 });
      await expect(page.getByTestId('sitter-visit-panel-btn-start')).toBeEnabled();
      await expect(page.getByTestId('sitter-visit-panel-deadline-passed-message')).toHaveCount(0);
    });
    await step('V-22 VB1 點開始 → 執行中', page, async () => {
      await page.getByTestId('sitter-visit-panel-btn-start').click();
      await expect(page.getByTestId('sitter-visit-panel-status')).toHaveText('執行中');
      expect(f3).toHaveLength(1);
    });
  });

  test('V-41 系統逾時結束後重新整理：已完工、「系統自動結束」、日誌送出鈕可按', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const VT = 'vt';
    const deadline = addMinutesIso(completedAt, 24 * 60);
    await mockPanel(page, () =>
      visit({
        visitId: VT,
        status: 'DONE',
        startedAt: addMinutesIso(MOCK_SERVER_TIME, -24 * 60 - 10),
        completedAt,
        completionSource: 'SYSTEM',
        orderStatus: 'IN_PROGRESS',
        careLog: { status: 'DRAFT', deadlineAt: deadline, expired: false },
        allowedActions: ['RENAME', 'EDIT_CARE_LOG', 'SUBMIT_CARE_LOG']
      })
    );
    await mockCareLog(
      page,
      A,
      buildSitterCareLog({
        visitId: VT,
        careLogId: 'cl-vt',
        status: 'DRAFT',
        text: '今天正常',
        deadlineAt: deadline,
        submittable: true
      })
    );
    await step('V-41 VT 面板', page, async () => {
      await openPanel(page, { visitId: VT });
      await expect(page.getByTestId('sitter-visit-panel-status')).toContainText('已完工');
      await expect(page.getByTestId('sitter-visit-panel-auto-completed-label')).toHaveText(
        '系統自動結束'
      );
      await expect(page.getByTestId('sitter-care-log-btn-submit')).toBeEnabled();
    });
  });

  test('V-57 訂單 DISPUTED 時仍可開始行程', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    let f3: MockCalls = [];
    await mockPanel(page, () =>
      f3.length
        ? visit({
            visitId: 'vm6',
            name: '陪玩',
            planId: P2,
            status: 'IN_PROGRESS',
            startedAt,
            orderStatus: 'DISPUTED',
            allowedActions: ['COMPLETE', 'EDIT_CHECKLIST', 'CHECK_ITEM', 'EDIT_CARE_LOG']
          })
        : visit({ visitId: 'vm6', name: '陪玩', planId: P2, orderStatus: 'DISPUTED' })
    );
    await mockCareLog(page, A, buildSitterCareLog({ visitId: 'vm6', deadlineAt: undefined }));
    f3 = await mockApi(
      page,
      'POST',
      apiPath.visitAction(A, 'vm6', 'start'),
      ok({ visitId: 'vm6', status: 'IN_PROGRESS', orderStatus: 'DISPUTED', startedAt })
    );
    await step('V-57 VM6 點開始 → 執行中', page, async () => {
      await openPanel(page, { visitId: 'vm6' });
      await page.getByTestId('sitter-visit-panel-btn-start').click();
      await expect(page.getByTestId('sitter-visit-panel-status')).toHaveText('執行中');
      expect(f3).toHaveLength(1);
    });
  });
});

test.describe('TS-008 訂單詳情行程區塊（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  const order = (
    role: 'OWNER' | 'SITTER' | 'ADMIN',
    status: OrderDetail['status'],
    overrides: Partial<OrderDetail> = {}
  ) =>
    buildOrderDetail({
      orderId: A,
      role,
      status,
      counterpart: role === 'OWNER' ? { userId: SITTER_ID, displayName: '王保母' } : OWNER,
      payments: [],
      allowedActions: [],
      ...overrides
    });

  const sitterRows = [
    {
      id: 'V-26',
      status: 'PENDING_PAYMENT' as const,
      rows: [{ visitId: 'vp', name: '到府餵食', status: 'PENDING', label: '待執行' }]
    },
    {
      id: 'V-55',
      status: 'IN_PROGRESS' as const,
      rows: [{ visitId: 'vm2', name: '到府餵食', status: 'CANCELLED', label: '已取消' }]
    },
    {
      id: 'V-75',
      status: 'PENDING' as const,
      rows: [
        { visitId: 'vn1', name: '到府餵食 第 1 次', status: 'PENDING', label: '待執行' },
        { visitId: 'vn2', name: '到府餵食 第 2 次', status: 'PENDING', label: '待執行' },
        { visitId: 'vn3', name: '陪玩', status: 'PENDING', label: '待執行' }
      ]
    }
  ];
  for (const c of sitterRows) {
    test(`${c.id} 保母訂單詳情（${c.status}）行程區塊`, async ({ page }) => {
      await mockDemoSession(page, 'sitter');
      await mockOrderDetail(page, order('SITTER', c.status));
      if (c.status === 'PENDING')
        await mockApi(
          page,
          'GET',
          apiPath.evaluation(A),
          ok({
            orderId: A,
            status: 'PENDING',
            reviewExpiresAt: `${addDaysYmd(D0, 1)}T16:00:00Z`,
            baseAmount: 1300,
            owner: { displayName: OWNER.displayName },
            isRegularOwner: false,
            groups: [],
            questionnaire: { status: 'COMPLETED', answers: [] },
            precheck: {
              subscriptionLocked: false,
              quotaReached: false,
              payoutAccountMissing: false,
              reviewExpired: false,
              planAllowsAdjustment: true
            },
            serverTime: MOCK_SERVER_TIME
          })
        );
      if (!['PENDING', 'PENDING_PAYMENT'].includes(c.status))
        await mockModificationHistory(page, A, []);
      await mockVisits(
        page,
        buildVisitList(
          c.rows.map((r) =>
            buildVisitRow({ visitId: r.visitId, name: r.name, status: r.status, serviceDate: D0 })
          ),
          { orderId: A, orderStatus: c.status }
        )
      );
      await step(
        `${c.id} 行程列標籤 / 日期 / 狀態，點行程列${c.status === 'IN_PROGRESS' ? '' : '不'}進服務面板`,
        page,
        async () => {
          await page.goto(`/sitter/orders/${A}`);
          for (const r of c.rows) {
            await expect(page.getByTestId(`sitter-order-visit-label-${r.visitId}`)).toHaveText(
              r.name
            );
            await expect(page.getByTestId(`sitter-order-visit-date-${r.visitId}`)).toHaveText(D0);
            await expect(page.getByTestId(`sitter-order-visit-status-${r.visitId}`)).toHaveText(
              r.label
            );
          }
          if (c.status !== 'IN_PROGRESS') {
            await page.getByTestId(`sitter-order-visit-label-${c.rows[0].visitId}`).click();
            await expect(page).toHaveURL(new RegExp(`/sitter/orders/${A}$`));
            await expect(page.getByTestId('sitter-visit-panel')).toHaveCount(0);
          }
        }
      );
    });
  }

  test('V-76 飼主訂單 PENDING：不顯示行程區塊', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderDetail(page, order('OWNER', 'PENDING'));
    await step('V-76 無 owner-order-detail-visit-row-*', page, async () => {
      await page.goto(`/owner/orders/${A}`);
      await expect(page.getByTestId('owner-order-detail-quote-breakdown')).toBeVisible();
      await expect(page.locator('[data-testid^="owner-order-detail-visit-row-"]')).toHaveCount(0);
    });
  });

  test('V-42 / V-54 / V-74 飼主訂單詳情行程狀態：5 種狀態文字、開始 / 結束時間、系統自動結束只在 VH2', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    await mockOrderDetail(page, order('OWNER', 'IN_PROGRESS'));
    await mockModificationHistory(page, A, []);
    const m0 = '2026-12-01T01:00:00Z';
    const rows: VisitRow[] = [
      buildVisitRow({
        visitId: 'vh1',
        serviceDate: addDaysYmd(D0, 1),
        status: 'DONE',
        startedAt: addMinutesIso(m0, -300),
        completedAt: addMinutesIso(m0, -180),
        completionSource: 'SITTER',
        careLog: { submitted: false },
        zombieAt: undefined
      }),
      buildVisitRow({
        visitId: 'vh2',
        serviceDate: addDaysYmd(D0, 2),
        status: 'DONE',
        startedAt: addMinutesIso(m0, -120),
        completedAt: addMinutesIso(m0, -60),
        completionSource: 'SYSTEM',
        careLog: { submitted: false },
        zombieAt: undefined
      }),
      buildVisitRow({
        visitId: 'vh3',
        serviceDate: addDaysYmd(D0, 3),
        status: 'CLOSED_BY_SYSTEM',
        closedAt: m0,
        careLog: { submitted: false },
        zombieAt: undefined
      }),
      buildVisitRow({
        visitId: 'vh4',
        serviceDate: addDaysYmd(D0, 4),
        status: 'PENDING',
        careLog: { submitted: false }
      }),
      buildVisitRow({
        visitId: 'vh5',
        serviceDate: addDaysYmd(D0, 5),
        status: 'CANCELLED',
        cancelledAt: m0,
        careLog: { submitted: false },
        zombieAt: undefined
      })
    ];
    await mockVisits(page, buildVisitList(rows, { orderId: A, orderStatus: 'IN_PROGRESS' }));
    await step(
      'V-74 5 列狀態「已完工」「已完工」「系統結案」「待執行」「已取消」，VH1 時間、VH4 / VH5 開始結束「—」',
      page,
      async () => {
        await page.goto(`/owner/orders/${A}`);
        const labels = ['已完工', '已完工', '系統結案', '待執行', '已取消'];
        for (const [i, r] of rows.entries()) {
          await expect(page.getByTestId(`owner-order-detail-visit-row-${r.visitId}`)).toBeVisible();
          await expect(page.getByTestId(`owner-order-detail-visit-status-${r.visitId}`)).toHaveText(
            labels[i]
          );
        }
        await expect(page.getByTestId('owner-order-detail-visit-started-at-vh1')).toContainText(
          tpe(addMinutesIso(m0, -300))
        );
        await expect(page.getByTestId('owner-order-detail-visit-completed-at-vh1')).toContainText(
          tpe(addMinutesIso(m0, -180))
        );
        const auto = page.locator('[data-testid^="owner-order-detail-visit-auto-completed-"]');
        await expect(auto).toHaveCount(1);
        await expect(page.getByTestId('owner-order-detail-visit-auto-completed-vh2')).toHaveText(
          '系統自動結束'
        );
        await expect(page.getByTestId('owner-order-detail')).not.toContainText(
          /\b(PENDING|IN_PROGRESS|DONE|CLOSED_BY_SYSTEM|CANCELLED)\b/
        );
        for (const id of ['vh4', 'vh5']) {
          await expect(page.getByTestId(`owner-order-detail-visit-started-at-${id}`)).toHaveText(
            '—'
          );
          await expect(page.getByTestId(`owner-order-detail-visit-completed-at-${id}`)).toHaveText(
            '—'
          );
        }
      }
    );
  });

  // 2026-12-24 起 ADMIN 行程區塊改以 E27 `visits[]` 唯讀列出（日期、方案、狀態），不另呼叫 F1、不展開檢核項
  // （SD-ORDER §9.1 Q-3、`admin-order-visit-{visitId}`）
  test('V-58 ADMIN 訂單詳情行程區塊唯讀：無開始 / 結束 / 命名 / 檢核項編輯元素', async ({
    page
  }) => {
    await mockDemoSession(page, 'admin');
    const base = order('ADMIN', 'DISPUTED', { modifications: [], adminTasks: [], logs: [] });
    const planId = base.groups![0].planId;
    await mockApi(
      page,
      'GET',
      apiPath.adminOrder(A),
      ok({
        ...base,
        visits: [
          buildOrderVisitItem({
            visitId: 'vm3',
            serviceDate: D0,
            planId,
            status: 'IN_PROGRESS',
            careLogSubmitted: false
          })
        ]
      })
    );
    await mockApi(page, 'GET', apiPath.payments(A), ok([]));
    await step('V-58 /admin/orders/{M} 行程區塊', page, async () => {
      await page.goto(`/admin/orders/${A}`);
      const row = page.getByTestId('admin-order-visit-vm3');
      await expect(row).toBeVisible();
      await expect(row).toContainText(D0);
      await expect(row).toContainText(base.groups![0].planTitle);
      await expect(row).toContainText('執行中');
      await expect(page.getByTestId('admin-order-visit-vm3-care-log-link')).toHaveCount(0);
      for (const sel of [
        'sitter-visit-panel-btn-start',
        'sitter-visit-panel-btn-complete',
        'sitter-visit-panel-btn-edit-name',
        'sitter-visit-panel-checklist-input-new'
      ])
        await expect(page.getByTestId(sel)).toHaveCount(0);
      await expect(row.locator('input, textarea, button, [draggable="true"]')).toHaveCount(0);
    });
  });
});

test.describe('TS-008 保母 / 飼主「行程」頁（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  const card = (o: Partial<DashboardCard> & { visitId: string }) =>
    buildDashboardCard({
      orderId: 'order-y',
      counterpart: OWNER,
      pets: [PET],
      zombieAt: za(D0),
      ...o
    });

  test('V-65 ~ V-68 保母行程頁：今日 VY1、VX1、VX2，待處理 VW6、VW7；注意事項連結與進入面板', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    // 登入回可解碼的 JWT，useCurrentUser 才取得 sitter.userId（V-67 連結路徑）
    await page.route('**/api/auth/login', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accessToken: unsignedJwt({ userId: SITTER_ID, role: 'SITTER' }),
          refreshToken: 'mock-refresh'
        })
      })
    );
    const today = [
      card({ visitId: 'vy1', name: '到府餵食' }),
      card({
        visitId: 'vx1',
        orderId: 'order-x',
        name: '到府餵食 第 1 次',
        status: 'DONE',
        completionSource: 'SITTER',
        zombieAt: undefined
      }),
      card({ visitId: 'vx2', orderId: 'order-x', name: '到府餵食 第 2 次' })
    ];
    const overdue = [
      card({
        visitId: 'vw6',
        orderId: 'order-w',
        serviceDate: addDaysYmd(D0, -2),
        zombieAt: za(addDaysYmd(D0, -2))
      }),
      card({
        visitId: 'vw7',
        orderId: 'order-w',
        name: '陪玩',
        serviceDate: addDaysYmd(D0, -1),
        status: 'IN_PROGRESS',
        zombieAt: undefined
      })
    ];
    await mockApi(page, 'GET', apiPath.sitterDashboard(), ok({ today, overdue }));
    await mockApi(
      page,
      'GET',
      `/api/care-notes/${SITTER_ID}/${OWNER.userId}`,
      errorReply(404, 'NOT_FOUND')
    );
    await mockApi(page, 'GET', `/api/care-media/${SITTER_ID}/${OWNER.userId}`, ok([]));
    await mockApi(page, 'GET', '/api/care-notes/templates', ok([]));
    await mockPanel(page, () => visit({ visitId: 'vy1', orderId: 'order-y' }));

    await step(
      'V-65 今日行程依序 VY1、VX1、VX2：名稱、狀態、按鈕、注意事項、飼主與毛孩',
      page,
      async () => {
        await page.goto('/sitter/visits');
        const cards = page
          .getByTestId('sitter-dashboard-section-today')
          .locator('[data-testid^="sitter-dashboard-visit-card-"]');
        await expect
          .poll(() => cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid'))))
          .toEqual(today.map((c) => `sitter-dashboard-visit-card-${c.visitId}`));
        const expected = [
          ['vy1', '到府餵食', '待執行'],
          ['vx1', '到府餵食 第 1 次', '已完工'],
          ['vx2', '到府餵食 第 2 次', '待執行']
        ];
        for (const [id, name, status] of expected) {
          await expect(page.getByTestId(`sitter-dashboard-visit-card-${id}`)).toContainText(name);
          await expect(page.getByTestId(`sitter-dashboard-visit-status-${id}`)).toHaveText(status);
          await expect(page.getByTestId(`sitter-dashboard-visit-btn-open-${id}`)).toBeVisible();
          await expect(
            page.getByTestId(`sitter-dashboard-visit-link-pet-notes-${id}`)
          ).toBeVisible();
          await expect(page.getByTestId(`sitter-dashboard-visit-card-${id}`)).toContainText(
            OWNER.displayName
          );
          await expect(page.getByTestId(`sitter-dashboard-visit-card-${id}`)).toContainText('咪咪');
        }
      }
    );
    await step(
      'V-66 待處理依序 VW6、VW7；VW6「系統將於 {D+1} 00:00 關閉」、VW7「執行中」',
      page,
      async () => {
        const cards = page
          .getByTestId('sitter-dashboard-section-overdue')
          .locator('[data-testid^="sitter-dashboard-visit-card-"]');
        await expect
          .poll(() => cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid'))))
          .toEqual(['sitter-dashboard-visit-card-vw6', 'sitter-dashboard-visit-card-vw7']);
        await expect(page.getByTestId('sitter-dashboard-visit-card-vw6')).toContainText(
          `系統將於 ${addDaysYmd(D0, 1)} 00:00 關閉`
        );
        await expect(page.getByTestId('sitter-dashboard-visit-status-vw7')).toHaveText('執行中');
      }
    );
    await step('V-67 點 VY1 注意事項 → /care-notes/manage/{sitter}/{owner}', page, async () => {
      await page.getByTestId('sitter-dashboard-visit-link-pet-notes-vy1').click();
      await expect(page).toHaveURL(new RegExp(`/care-notes/manage/${SITTER_ID}/${OWNER.userId}$`));
      await expect(page.getByTestId('sitter-dashboard-section-today')).toHaveCount(0);
    });
    await step('V-68 返回後點 VY1 進入服務面板', page, async () => {
      await page.goBack();
      await page.getByTestId('sitter-dashboard-visit-btn-open-vy1').click();
      await expect(page).toHaveURL(new RegExp('/sitter/orders/order-y/visits/vy1$'));
      await expect(page.getByTestId('sitter-visit-panel')).toBeVisible();
    });
  });

  test('V-69 待處理卡已過殭屍期限：顯示「已超過可開始期限，系統將自動關閉」；關閉後只剩 VW7', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const vw6 = card({
      visitId: 'vw6',
      orderId: 'order-w',
      serviceDate: addDaysYmd(D0, -3),
      zombieAt: za(addDaysYmd(D0, -3)),
      zombieDeadlinePassed: true
    });
    const vw7 = card({
      visitId: 'vw7',
      orderId: 'order-w',
      name: '陪玩',
      serviceDate: addDaysYmd(D0, -1),
      status: 'IN_PROGRESS',
      zombieAt: undefined
    });
    let closed = false;
    await mockApi(page, 'GET', apiPath.sitterDashboard(), () =>
      ok({ today: [], overdue: closed ? [vw7] : [vw6, vw7] })
    );
    await step('V-69 第一次：VW6 已超過期限提示、無「系統將於」', page, async () => {
      await page.goto('/sitter/visits');
      await expect(page.getByTestId('sitter-dashboard-visit-deadline-passed-vw6')).toHaveText(
        '已超過可開始期限，系統將自動關閉'
      );
      await expect(page.getByTestId('sitter-dashboard-visit-card-vw6')).not.toContainText(
        '系統將於'
      );
    });
    closed = true;
    await step('V-69 第二次（C7 已關閉 VW6）：待處理只剩 VW7', page, async () => {
      await page.reload();
      const cards = page
        .getByTestId('sitter-dashboard-section-overdue')
        .locator('[data-testid^="sitter-dashboard-visit-card-"]');
      await expect(cards).toHaveCount(1);
      await expect(page.getByTestId('sitter-dashboard-visit-card-vw7')).toBeVisible();
    });
  });

  test('V-70 / V-71 飼主行程頁：依序 VY1、VX1、VX2，點 VY1 進訂單詳情', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const sitter = { userId: SITTER_ID, displayName: '王保母' };
    const today = [
      card({ visitId: 'vy1', name: '到府餵食', counterpart: sitter }),
      card({
        visitId: 'vx1',
        orderId: 'order-x',
        name: '到府餵食 第 1 次',
        status: 'DONE',
        counterpart: sitter
      }),
      card({ visitId: 'vx2', orderId: 'order-x', name: '到府餵食 第 2 次', counterpart: sitter })
    ];
    await mockApi(page, 'GET', apiPath.ownerToday(), ok({ today }));
    await mockOrderDetail(
      page,
      buildOrderDetail({
        orderId: 'order-y',
        role: 'OWNER',
        status: 'CONFIRMED',
        counterpart: sitter,
        allowedActions: []
      })
    );
    await mockModificationHistory(page, 'order-y', []);
    await mockVisits(
      page,
      buildVisitList(
        [buildVisitRow({ visitId: 'vy1', serviceDate: D0, careLog: { submitted: false } })],
        { orderId: 'order-y' }
      )
    );
    await step('V-70 卡片依序、各顯示保母名稱 / 行程名稱 / 狀態', page, async () => {
      await page.goto('/owner/visits');
      const cards = page.locator('[data-testid^="owner-dashboard-visit-card-"]');
      await expect
        .poll(() => cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid'))))
        .toEqual(today.map((c) => `owner-dashboard-visit-card-${c.visitId}`));
      for (const [i, c] of today.entries()) {
        const el = page.getByTestId(`owner-dashboard-visit-card-${c.visitId}`);
        await expect(el).toContainText('王保母');
        await expect(el).toContainText(c.name);
        await expect(el).toContainText(i === 1 ? '已完工' : '待執行');
      }
    });
    await step('V-71 點 VY1 → /owner/orders/{Y}', page, async () => {
      await page.getByTestId('owner-dashboard-visit-card-vy1').click();
      await expect(page).toHaveURL(new RegExp('/owner/orders/order-y$'));
      await expect(page.getByTestId('owner-order-detail')).toBeVisible();
    });
  });

  test('V-72 保母無任何訂單：「今天沒有行程」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.sitterDashboard(), ok({ today: [], overdue: [] }));
    await step('V-72 sitter-dashboard-empty', page, async () => {
      await page.goto('/sitter/visits');
      await expect(page.getByTestId('sitter-dashboard-empty')).toHaveText('今天沒有行程');
      await expect(page.locator('[data-testid^="sitter-dashboard-visit-card-"]')).toHaveCount(0);
    });
  });

  test('V-73 飼主無任何訂單：「今天沒有保母到府行程」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockApi(page, 'GET', apiPath.ownerToday(), ok({ today: [] }));
    await step('V-73 owner-dashboard-empty', page, async () => {
      await page.goto('/owner/visits');
      await expect(page.getByTestId('owner-dashboard-empty')).toHaveText('今天沒有保母到府行程');
    });
  });
});

test.describe('TS-008 行程命名（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  const vn2 = (o: Partial<VisitDetail> = {}) =>
    visit({
      visitId: 'vn2',
      name: '貓咪到府 第 2 次',
      defaultName: '貓咪到府 第 2 次',
      sequenceInDay: 2,
      slotsInDay: 2,
      status: 'IN_PROGRESS',
      startedAt,
      orderStatus: 'IN_PROGRESS',
      allowedActions: ['COMPLETE', 'RENAME', 'EDIT_CHECKLIST', 'CHECK_ITEM', 'EDIT_CARE_LOG'],
      ...o
    });

  test('V-79 / V-82 命名：去全形 / 半形空白存「晚上服務」（F5 不帶 key）；清空回預設名稱', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    let f5: MockCalls = [];
    const current = () => {
      const last = f5.at(-1)?.body as { name?: string } | undefined;
      return last?.name ? vn2({ name: last.name, customName: last.name }) : vn2();
    };
    await mockPanel(page, current);
    await mockCareLog(page, A, buildSitterCareLog({ visitId: 'vn2', deadlineAt: undefined }));
    f5 = await mockApi(page, 'PUT', apiPath.visitAction(A, 'vn2', 'name'), (req) => {
      const name = (req.postDataJSON() as { name: string }).name;
      return ok(
        name
          ? { visitId: 'vn2', name, customName: name }
          : { visitId: 'vn2', name: '貓咪到府 第 2 次' }
      );
    });
    await step('V-79 輸入「\\u3000晚上服務  」儲存 → 面板名稱「晚上服務」', page, async () => {
      await openPanel(page, { visitId: 'vn2' });
      await page.getByTestId('sitter-visit-panel-btn-edit-name').click();
      await page.getByTestId('sitter-visit-panel-input-name').fill('　晚上服務  ');
      await page.getByTestId('sitter-visit-panel-btn-save-name').click();
      await expect(page.getByTestId('sitter-visit-panel').locator('h2')).toHaveText('晚上服務');
      expect(f5).toHaveLength(1);
      expect(f5[0].idempotencyKey).toBeUndefined();
      expect(f5[0].body).toEqual({ name: '晚上服務' });
      return { f5Body: f5[0].body };
    });
    await step('V-82 再編輯、清空後儲存 → 回到「貓咪到府 第 2 次」', page, async () => {
      await page.getByTestId('sitter-visit-panel-btn-edit-name').click();
      await page.getByTestId('sitter-visit-panel-input-name').fill('');
      await page.getByTestId('sitter-visit-panel-btn-save-name').click();
      await expect(page.getByTestId('sitter-visit-panel').locator('h2')).toHaveText(
        '貓咪到府 第 2 次'
      );
      expect(f5).toHaveLength(2);
      return { f5Body: f5[1].body };
    });
  });

  test('V-79 命名輸入框 placeholder 為預設名稱「貓咪到府 第 2 次」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockPanel(page, () => vn2());
    await mockCareLog(page, A, buildSitterCareLog({ visitId: 'vn2', deadlineAt: undefined }));
    await step('V-79 placeholder', page, async () => {
      await openPanel(page, { visitId: 'vn2' });
      await page.getByTestId('sitter-visit-panel-btn-edit-name').click();
      await expect(page.getByTestId('sitter-visit-panel-input-name')).toHaveAttribute(
        'placeholder',
        '貓咪到府 第 2 次'
      );
    });
  });

  test('V-83 每日 1 次的行程名稱「陪玩」（無「第 n 次」）', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockPanel(page, () =>
      visit({
        visitId: 'vn3',
        name: '陪玩',
        planId: P2,
        slotsInDay: 1,
        checklist: tasks('vn3', [])
      })
    );
    await step('V-83 VN3 面板名稱', page, async () => {
      await openPanel(page, { visitId: 'vn3' });
      await expect(page.getByTestId('sitter-visit-panel').locator('h2')).toHaveText('陪玩');
    });
  });

  test('V-85 名稱輸入 21 字：不截斷、欄位錯誤「名稱最多 20 字」、儲存鈕停用、未送 F5', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockPanel(page, () => vn2());
    const f5 = await mockApi(page, 'PUT', apiPath.visitAction(A, 'vn2', 'name'), ok({}));
    await mockCareLog(page, A, buildSitterCareLog({ visitId: 'vn2', deadlineAt: undefined }));
    await step('V-85 輸入 21 字', page, async () => {
      await openPanel(page, { visitId: 'vn2' });
      await page.getByTestId('sitter-visit-panel-btn-edit-name').click();
      await page
        .getByTestId('sitter-visit-panel-input-name')
        .fill('一二三四五六七八九十一二三四五六七八九十一');
      const value = await page.getByTestId('sitter-visit-panel-input-name').inputValue();
      expect([...value]).toHaveLength(21);
      await expect(page.getByTestId('sitter-visit-panel-input-name-error')).toHaveText(
        '名稱最多 20 字'
      );
      await expect(page.getByTestId('sitter-visit-panel-btn-save-name')).toBeDisabled();
      expect(f5).toHaveLength(0);
      return { inputLength: [...value].length, f5Calls: f5.length };
    });
  });

  test('V-86 超過日誌編輯期限命名 → 409 DEADLINE_PASSED「已超過可編輯期限」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const vnCompleted = addMinutesIso(MOCK_SERVER_TIME, -24 * 60 - 1);
    await mockPanel(page, () =>
      visit({
        visitId: 'vn1',
        name: '早上服務',
        customName: '早上服務',
        status: 'DONE',
        startedAt: addMinutesIso(vnCompleted, -60),
        completedAt: vnCompleted,
        completionSource: 'SITTER',
        orderStatus: 'IN_PROGRESS',
        careLog: { deadlineAt: addMinutesIso(vnCompleted, 24 * 60), expired: true },
        allowedActions: ['RENAME']
      })
    );
    await mockCareLog(
      page,
      A,
      buildSitterCareLog({
        visitId: 'vn1',
        deadlineAt: addMinutesIso(vnCompleted, 24 * 60),
        expired: true,
        editable: false
      })
    );
    const f5 = await mockApi(
      page,
      'PUT',
      apiPath.visitAction(A, 'vn1', 'name'),
      errorReply(409, 'DEADLINE_PASSED', {
        deadline: 'CARE_LOG_EDIT_ENDS_AT',
        deadlineAt: addMinutesIso(vnCompleted, 24 * 60)
      })
    );
    await step('V-86 改名「早上二」儲存 → 「已超過可編輯期限」', page, async () => {
      await openPanel(page, { visitId: 'vn1' });
      await page.getByTestId('sitter-visit-panel-btn-edit-name').click();
      await page.getByTestId('sitter-visit-panel-input-name').fill('早上二');
      await page.getByTestId('sitter-visit-panel-btn-save-name').click();
      await expect(page.getByTestId('sitter-visit-panel').getByRole('alert')).toHaveText(
        '已超過可編輯期限'
      );
      expect(f5).toHaveLength(1);
    });
  });

  test('V-87 訂閱鎖定不擋：依序開始、命名「早上服務」、結束', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    let f3: MockCalls = [];
    let f5: MockCalls = [];
    let f4: MockCalls = [];
    const deadline = addMinutesIso(completedAt, 24 * 60);
    await mockPanel(page, () => {
      const name = f5.length ? { name: '早上服務', customName: '早上服務' } : {};
      if (f4.length)
        return visit({
          visitId: 'vl',
          ...name,
          status: 'DONE',
          startedAt,
          completedAt,
          completionSource: 'SITTER',
          orderStatus: 'IN_PROGRESS',
          careLog: { deadlineAt: deadline },
          allowedActions: ['RENAME', 'EDIT_CARE_LOG']
        });
      if (f3.length)
        return visit({
          visitId: 'vl',
          ...name,
          status: 'IN_PROGRESS',
          startedAt,
          orderStatus: 'IN_PROGRESS',
          allowedActions: ['COMPLETE', 'RENAME', 'EDIT_CHECKLIST', 'CHECK_ITEM', 'EDIT_CARE_LOG']
        });
      return visit({ visitId: 'vl' });
    });
    await mockCareLog(page, A, buildSitterCareLog({ visitId: 'vl', deadlineAt: undefined }));
    f3 = await mockApi(
      page,
      'POST',
      apiPath.visitAction(A, 'vl', 'start'),
      ok({ visitId: 'vl', status: 'IN_PROGRESS', orderStatus: 'IN_PROGRESS', startedAt })
    );
    f5 = await mockApi(
      page,
      'PUT',
      apiPath.visitAction(A, 'vl', 'name'),
      ok({ visitId: 'vl', name: '早上服務', customName: '早上服務' })
    );
    f4 = await mockApi(
      page,
      'POST',
      apiPath.visitAction(A, 'vl', 'complete'),
      ok({
        visitId: 'vl',
        status: 'DONE',
        completionSource: 'SITTER',
        completedAt,
        careLogDeadlineAt: deadline
      })
    );
    await step('V-87 開始 → 執行中', page, async () => {
      await openPanel(page, { visitId: 'vl' });
      await page.getByTestId('sitter-visit-panel-btn-start').click();
      await expect(page.getByTestId('sitter-visit-panel-status')).toHaveText('執行中');
    });
    await step('V-87 命名「早上服務」', page, async () => {
      await page.getByTestId('sitter-visit-panel-btn-edit-name').click();
      await page.getByTestId('sitter-visit-panel-input-name').fill('早上服務');
      await page.getByTestId('sitter-visit-panel-btn-save-name').click();
      await expect(page.getByTestId('sitter-visit-panel').locator('h2')).toHaveText('早上服務');
    });
    await step('V-87 結束 → 已完工', page, async () => {
      await page.getByTestId('sitter-visit-panel-btn-complete').click();
      await page.getByTestId('sitter-visit-panel-btn-complete-confirm').click();
      await expect(page.getByTestId('sitter-visit-panel-status')).toHaveText('已完工');
      return { f3: f3.length, f5: f5.length, f4: f4.length };
    });
  });
});
