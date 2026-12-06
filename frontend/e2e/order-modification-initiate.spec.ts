import { test, expect, type Page } from '@playwright/test';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import {
  apiPath,
  errorReply,
  mockApi,
  mockModification,
  mockModificationHistory,
  mockModificationPreview,
  mockOrderDetail,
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
  buildModificationPreview,
  buildOrderDetail,
  buildOrderGroup,
  buildOrderVisitItem,
  buildVisitList,
  buildVisitRow,
  taipeiDate
} from './support/orderFixtures';
import type { ModificationDetail, OrderDetail } from '../src/api/orderApi';

/**
 * TS-016 訂單變更：發起、報價與協商期限 —— mock 版（只涵蓋畫面行為）。
 *
 * TS-016 整份是旅程型（真後端）；這支只取「畫面預期」欄可在 mock 下驗證的步驟（精靈、協商頁按鈕矩陣、
 * 金額 / 狀態文案、送出的 request body）。狀態轉移、order_logs、通知、排程、權限、冪等、併發
 * 由 journeys/order-modification-initiate.spec.ts 與後端整合測試負責，這裡不假造。
 *
 * 資料對應 TS-016 §1：P 單價 500、V1~V3 = D+3~D+5、毛孩 M1 / M2（M3 不屬本訂單），
 * `D` = fixture serverTime 的 Asia/Taipei 日期（2026-12-01）。
 */

const ORDER = 'order-1';
const MOD = 'mod-1';
const D = taipeiDate(MOCK_SERVER_TIME);
const [V1, V2, V3] = ['visit-v1', 'visit-v2', 'visit-v3'];
const [M1, M2, M3] = ['pet-m1', 'pet-m2', 'pet-m3'];
const P = 'plan-p';

/** SD-FRONTEND-SPEC §6.4.1：`$` 後為 U+00A0 */
const money = (n: number) => `${n < 0 ? '-' : ''}$\u00A0${Math.abs(n).toLocaleString('en-US')}`;
/** Asia/Taipei `YYYY-MM-DD HH:mm` */
const tpe = (iso: string) =>
  new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

const QUOTE_1500 = {
  original: { baseAmount: 1500, totalAmount: 1500 },
  adjustments: [],
  totalAmount: 1500
};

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
    quote: QUOTE_1500,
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
    allowedActions: ['REQUEST_MODIFICATION'],
    ...(role === 'SITTER' ? { sitterTier: 'BASIC', modificationPricingMode: 'SYSTEM_ONLY' } : {}),
    ...overrides
  });
}

/** orderIP：V1 DONE（careLogSubmitted），V2、V3 PENDING，訂單 IN_PROGRESS */
function orderIP(role: 'OWNER' | 'SITTER', overrides: Partial<OrderDetail> = {}) {
  const base = orderDetail(role);
  return orderDetail(role, {
    status: 'IN_PROGRESS',
    visits: base.visits!.map((v) =>
      v.visitId === V1 ? { ...v, status: 'DONE', careLogSubmitted: true } : v
    ),
    ...overrides
  });
}

function visitList(detail: OrderDetail) {
  return buildVisitList(
    detail.visits!.map((v) =>
      v.status === 'DONE'
        ? buildDoneVisitRow({ visitId: v.visitId, serviceDate: v.serviceDate, planId: P })
        : buildVisitRow({ visitId: v.visitId, serviceDate: v.serviceDate, planId: P })
    ),
    { orderId: ORDER, orderStatus: detail.status }
  );
}

/** 訂單詳情頁需要的 E2 + F1 + E18 */
async function mockOrderPage(
  page: Page,
  detail: OrderDetail,
  history: NonNullable<OrderDetail['modifications']> = []
) {
  await mockOrderDetail(page, detail);
  await mockVisits(page, visitList(detail));
  await mockModificationHistory(page, ORDER, history);
}

function mod(overrides: Partial<ModificationDetail> = {}): ModificationDetail {
  return buildModificationDetail({
    modificationId: MOD,
    reason: '提早回國',
    requestedContent: {
      removeVisitIds: [V3],
      addItems: [{ date: addDaysYmd(D, 7), planId: P, dailyCount: 1, petIds: [M1, M2] }]
    },
    expiresAt: addMinutesIso(MOCK_SERVER_TIME, 72 * 60),
    ...overrides
  });
}

const MOD_BUTTONS = [
  'modification-btn-quote',
  'modification-btn-reject',
  'modification-btn-withdraw',
  'modification-btn-accept'
] as const;

/** 只出現 expected 這幾顆動作按鈕，其餘不存在 */
async function expectOnlyButtons(page: Page, expected: readonly string[]) {
  for (const id of MOD_BUTTONS) {
    if (expected.includes(id)) await expect(page.getByTestId(id)).toBeVisible();
    else await expect(page.getByTestId(id)).toHaveCount(0);
  }
}

async function openModificationPage(page: Page, role: 'owner' | 'sitter') {
  await page.goto(`/${role}/orders/${ORDER}`);
  const btn = page.getByTestId(`${role}-order-detail-btn-open-modification`);
  await expect(btn).toBeVisible();
  await btn.click();
  await expect(page).toHaveURL(new RegExp(`/orders/${ORDER}/modifications/${MOD}$`));
  await expect(page.getByTestId('modification-detail-status')).toBeVisible();
}

test.describe('TS-016 訂單變更：發起（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('MI-01 / MI-02 飼主以精靈發起 CHANGE：V1（DONE）不可勾、毛孩預設全選、E17 body 與落地協商頁', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const detail = orderIP('OWNER');
    await mockOrderPage(page, detail);
    await mockModificationPreview(
      page,
      ORDER,
      ok(
        buildModificationPreview({
          removeVisitIds: [V3],
          systemAmount: 1500,
          newTotalAmount: 1500,
          currentTotalAmount: 1500,
          netPaid: 1500,
          diff: 0
        })
      )
    );
    const e17 = await mockApi(
      page,
      'POST',
      apiPath.modifications(ORDER),
      ok(
        {
          modificationId: MOD,
          status: 'REQUESTED',
          initiatedBy: 'OWNER',
          expiresAt: mod().expiresAt
        },
        201
      )
    );

    await step(
      'MI-01 飼主從訂單詳情進精靈：CHANGE / CANCEL_ALL、V2 / V3 可勾、V1 無 checkbox',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER}`);
        await page.getByTestId('owner-order-detail-btn-modify').click();
        await expect(page).toHaveURL(new RegExp(`/orders/${ORDER}/modify$`));
        await expect(page.getByTestId('order-modify-type-CHANGE')).toBeVisible();
        await expect(page.getByTestId('order-modify-type-CANCEL_ALL')).toBeVisible();
        await expect(page.getByTestId(`order-modify-visit-checkbox-${V2}`)).toBeEnabled();
        await expect(page.getByTestId(`order-modify-visit-checkbox-${V3}`)).toBeEnabled();
        const v1 = page.getByTestId(`order-modify-visit-checkbox-${V1}`);
        expect((await v1.count()) === 0 || (await v1.isDisabled())).toBe(true);
        return { e2AllowedActions: detail.allowedActions };
      }
    );

    await step(
      'MI-02 填寫：減少 V3、新增 D+7 / P / 1，毛孩預設 M1、M2 勾選、M3 不存在',
      page,
      async () => {
        await page.getByTestId('order-modify-type-CHANGE').check();
        await page.getByTestId(`order-modify-visit-checkbox-${V3}`).check();
        await page.getByTestId('order-modify-btn-add-item').click();
        await expect(page.getByTestId('order-modify-add-item-0')).toBeVisible();
        await page.getByTestId('order-modify-add-item-0-date').fill(addDaysYmd(D, 7));
        await page.getByTestId('order-modify-add-item-0-plan').selectOption(P);
        await page.getByTestId('order-modify-add-item-0-daily-count').selectOption('1');
        await page.getByTestId('order-modify-input-reason').fill('提早回國');
        await expect(page.getByTestId(`order-modify-add-item-0-pet-checkbox-${M1}`)).toBeChecked();
        await expect(page.getByTestId(`order-modify-add-item-0-pet-checkbox-${M2}`)).toBeChecked();
        await expect(page.getByTestId(`order-modify-add-item-0-pet-checkbox-${M3}`)).toHaveCount(0);
        await expect(page.getByTestId('order-modify-btn-submit')).toBeEnabled();
      }
    );

    await mockModification(page, ORDER, mod({ allowedActions: ['WITHDRAW'] }));
    await mockOrderDetail(
      page,
      orderIP('OWNER', {
        allowedActions: [],
        openModification: { modificationId: MOD, status: 'REQUESTED', initiatedBy: 'OWNER' }
      })
    );

    const sent = await step(
      'MI-02 送出 → 協商頁「待保母報價」、到期時間、飼主只有撤回',
      page,
      async () => {
        await page.getByTestId('order-modify-btn-submit').click();
        await expect(page).toHaveURL(new RegExp(`/orders/${ORDER}/modifications/${MOD}$`));
        await expect(page.getByTestId('modification-detail-status')).toHaveText('待保母報價');
        await expect(page.getByTestId('modification-detail-expires-at')).toHaveText(
          tpe(mod().expiresAt!)
        );
        await expectOnlyButtons(page, ['modification-btn-withdraw']);
        expect(e17).toHaveLength(1);
        expect(e17[0].idempotencyKey).toBeTruthy();
        expect(e17[0].body).toEqual({
          type: 'CHANGE',
          removeVisitIds: [V3],
          addItems: [{ date: addDaysYmd(D, 7), planId: P, dailyCount: 1, petIds: [M1, M2] }],
          reason: '提早回國'
        });
        return { e17Body: e17[0].body, e17Count: e17.length };
      }
    );
    expect(sent.e17Count).toBe(1);
  });

  test('MI-20 / MI-21 雙方訂單詳情：進行中變更入口、報價明細只有原總額與目前總額、申請變更鈕消失', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const open = { modificationId: MOD, status: 'REQUESTED', initiatedBy: 'OWNER' as const };
    await mockOrderPage(page, orderIP('OWNER', { allowedActions: [], openModification: open }));
    await mockModification(page, ORDER, mod({ allowedActions: ['WITHDRAW'] }));

    await step(
      'MI-20 飼主詳情：報價明細 $ 1,500 / $ 1,500、無變更列、無申請變更鈕',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER}`);
        const breakdown = page.getByTestId('owner-order-detail-quote-breakdown');
        await expect(breakdown.getByTestId('order-detail-quote-original-total')).toHaveText(
          money(1500)
        );
        await expect(breakdown.getByTestId('order-detail-quote-current-total')).toHaveText(
          money(1500)
        );
        await expect(page.locator('[data-testid^="order-detail-quote-modification-"]')).toHaveCount(
          0
        );
        await expect(page.getByTestId('owner-order-detail-btn-modify')).toHaveCount(0);
      }
    );
    await step('MI-20 飼主點「查看進行中變更」落地協商頁', page, async () => {
      await page.getByTestId('owner-order-detail-btn-open-modification').click();
      await expect(page).toHaveURL(new RegExp(`/orders/${ORDER}/modifications/${MOD}$`));
      await expect(page.getByTestId('modification-detail-status')).toHaveText('待保母報價');
    });
  });

  test('MI-20 進行中變更入口文案「查看進行中變更」（飼主 / 保母）', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const open = { modificationId: MOD, status: 'REQUESTED', initiatedBy: 'OWNER' as const };
    await mockOrderPage(page, orderIP('SITTER', { allowedActions: [], openModification: open }));
    await step('MI-20 保母詳情入口文案、報價明細與飼主相同', page, async () => {
      await page.goto(`/sitter/orders/${ORDER}`);
      const breakdown = page.getByTestId('owner-order-detail-quote-breakdown');
      await expect(breakdown.getByTestId('order-detail-quote-original-total')).toHaveText(
        money(1500)
      );
      await expect(breakdown.getByTestId('order-detail-quote-current-total')).toHaveText(
        money(1500)
      );
      await expect(page.locator('[data-testid^="order-detail-quote-modification-"]')).toHaveCount(
        0
      );
      await expect(page.getByTestId('sitter-order-detail-btn-modify')).toHaveCount(0);
      // TS-016 §1、MI-20：文案「查看進行中變更」
      await expect(page.getByTestId('sitter-order-detail-btn-open-modification')).toHaveText(
        '查看進行中變更'
      );
    });
  });

  test('MI-05 飼主 CONFIRMED 單選整筆取消送出 → 協商頁', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderPage(page, orderDetail('OWNER'));
    await mockModificationPreview(
      page,
      ORDER,
      ok(
        buildModificationPreview({
          type: 'CANCEL_ALL',
          removeVisitIds: [V1, V2, V3],
          systemAmount: 0,
          newTotalAmount: 0,
          currentTotalAmount: 1500,
          netPaid: 1500,
          diff: -1500
        })
      )
    );
    const e17 = await mockApi(
      page,
      'POST',
      apiPath.modifications(ORDER),
      ok(
        {
          modificationId: MOD,
          status: 'REQUESTED',
          initiatedBy: 'OWNER',
          expiresAt: mod().expiresAt
        },
        201
      )
    );
    await mockModification(
      page,
      ORDER,
      mod({
        type: 'CANCEL_ALL',
        reason: '行程取消',
        requestedContent: {},
        allowedActions: ['WITHDRAW']
      })
    );

    await step('MI-05 選 CANCEL_ALL、原因「行程取消」送出 → 協商頁', page, async () => {
      await page.goto(`/owner/orders/${ORDER}`);
      await page.getByTestId('owner-order-detail-btn-modify').click();
      await page.getByTestId('order-modify-type-CANCEL_ALL').check();
      await page.getByTestId('order-modify-input-reason').fill('行程取消');
      await expect(page.getByTestId('order-modify-btn-submit')).toBeEnabled();
      await page.getByTestId('order-modify-btn-submit').click();
      await expect(page).toHaveURL(new RegExp(`/orders/${ORDER}/modifications/${MOD}$`));
      await expect(page.getByTestId('modification-detail-status')).toHaveText('待保母報價');
      expect(e17).toHaveLength(1);
      expect(e17[0].body).toEqual({ type: 'CANCEL_ALL', reason: '行程取消' });
      return { e17Body: e17[0].body };
    });
  });

  test('MI-07 保母 BASIC 發起：加減欄停用、送出後協商頁「應退款 $ 500」且只有撤回', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderPage(page, orderDetail('SITTER'));
    await mockModificationPreview(
      page,
      ORDER,
      ok(
        buildModificationPreview({
          removeVisitIds: [V3],
          systemAmount: 1000,
          newTotalAmount: 1000,
          currentTotalAmount: 1500,
          netPaid: 1500,
          diff: -500,
          pricingMode: 'SYSTEM_ONLY'
        })
      )
    );
    const e17 = await mockApi(
      page,
      'POST',
      apiPath.modifications(ORDER),
      ok(
        {
          modificationId: MOD,
          status: 'QUOTED',
          initiatedBy: 'SITTER',
          expiresAt: mod().expiresAt,
          systemAmount: 1000,
          newTotalAmount: 1000,
          netPaid: 1500,
          diff: -500
        },
        201
      )
    );

    await step('MI-07 保母精靈：surcharge / discount / adjustment-reason 停用', page, async () => {
      await page.goto(`/sitter/orders/${ORDER}`);
      await page.getByTestId('sitter-order-detail-btn-modify').click();
      await expect(page).toHaveURL(new RegExp(`/orders/${ORDER}/modify$`));
      await page.getByTestId('order-modify-type-CHANGE').check();
      await page.getByTestId(`order-modify-visit-checkbox-${V3}`).check();
      await page.getByTestId('order-modify-input-reason').fill('臨時住院');
      await expect(page.getByTestId('modification-input-surcharge')).toBeDisabled();
      await expect(page.getByTestId('modification-input-discount')).toBeDisabled();
      await expect(page.getByTestId('modification-input-adjustment-reason')).toBeDisabled();
      await expect(page.getByTestId('order-modify-btn-submit')).toBeEnabled();
    });

    await mockModification(
      page,
      ORDER,
      mod({
        status: 'QUOTED',
        initiatedBy: 'SITTER',
        reason: '臨時住院',
        requestedContent: { removeVisitIds: [V3], addItems: [] },
        quotedContent: { removeVisitIds: [V3], addItems: [] },
        systemAmount: 1000,
        newTotalAmount: 1000,
        netPaid: 1500,
        diff: -500,
        allowedActions: ['WITHDRAW']
      })
    );

    await step('MI-07 送出 → 協商頁差額「應退款 $ 500」、保母只有撤回', page, async () => {
      await page.getByTestId('order-modify-btn-submit').click();
      await expect(page).toHaveURL(new RegExp(`/orders/${ORDER}/modifications/${MOD}$`));
      await expect(page.getByTestId('modification-detail-diff')).toContainText(
        `應退款 ${money(500)}`
      );
      await expectOnlyButtons(page, ['modification-btn-withdraw']);
      expect(e17).toHaveLength(1);
      expect(e17[0].body).toEqual({
        type: 'CHANGE',
        removeVisitIds: [V3],
        addItems: [],
        reason: '臨時住院'
      });
      return { e17Body: e17[0].body };
    });
  });

  test('MI-08 飼主看保母發起的 QUOTED：同意 / 拒絕可見、無撤回、差額「應退款 $ 500」', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    await mockOrderPage(
      page,
      orderDetail('OWNER', {
        allowedActions: [],
        openModification: { modificationId: MOD, status: 'QUOTED', initiatedBy: 'SITTER' }
      })
    );
    await mockModification(
      page,
      ORDER,
      mod({
        status: 'QUOTED',
        initiatedBy: 'SITTER',
        reason: '臨時住院',
        requestedContent: { removeVisitIds: [V3], addItems: [] },
        quotedContent: { removeVisitIds: [V3], addItems: [] },
        systemAmount: 1000,
        newTotalAmount: 1000,
        netPaid: 1500,
        diff: -500,
        allowedActions: ['ACCEPT', 'REJECT']
      })
    );
    await step('MI-08 飼主協商頁按鈕與差額', page, async () => {
      await openModificationPage(page, 'owner');
      await expectOnlyButtons(page, ['modification-btn-accept', 'modification-btn-reject']);
      await expect(page.getByTestId('modification-detail-diff')).toContainText(
        `應退款 ${money(500)}`
      );
    });
  });

  test('MI-12 所有行程已開始：飼主詳情沒有申請變更入口', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const base = orderIP('OWNER');
    await mockOrderPage(
      page,
      orderIP('OWNER', {
        allowedActions: [],
        visits: base.visits!.map((v) => ({
          ...v,
          status: v.visitId === V2 ? 'CLOSED_BY_SYSTEM' : 'DONE'
        }))
      })
    );
    await step(
      'MI-12 E2 allowedActions 不含 REQUEST_MODIFICATION → 無 owner-order-detail-btn-modify',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER}`);
        await expect(page.getByTestId('owner-order-detail-quote-breakdown')).toBeVisible();
        await expect(page.getByTestId('owner-order-detail-btn-modify')).toHaveCount(0);
      }
    );
  });

  test('MI-19 精靈新增 V2 日期 / P / 每日 2 次並取消勾選 M2 → E17 addItems[0].petIds=[M1]', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    await mockOrderPage(page, orderDetail('OWNER'));
    await mockModificationPreview(
      page,
      ORDER,
      ok(
        buildModificationPreview({
          systemAmount: 2500,
          newTotalAmount: 2500,
          currentTotalAmount: 1500,
          netPaid: 1500,
          diff: 1000
        })
      )
    );
    const e17 = await mockApi(
      page,
      'POST',
      apiPath.modifications(ORDER),
      ok(
        {
          modificationId: MOD,
          status: 'REQUESTED',
          initiatedBy: 'OWNER',
          expiresAt: mod().expiresAt
        },
        201
      )
    );
    await mockModification(page, ORDER, mod({ reason: '多一次', allowedActions: ['WITHDRAW'] }));

    await step('MI-19 新增一列 V2 日期 / P / 2、取消 M2、原因「多一次」送出', page, async () => {
      await page.goto(`/owner/orders/${ORDER}`);
      await page.getByTestId('owner-order-detail-btn-modify').click();
      await page.getByTestId('order-modify-type-CHANGE').check();
      await page.getByTestId('order-modify-btn-add-item').click();
      await page.getByTestId('order-modify-add-item-0-date').fill(addDaysYmd(D, 4));
      await page.getByTestId('order-modify-add-item-0-plan').selectOption(P);
      await page.getByTestId('order-modify-add-item-0-daily-count').selectOption('2');
      await page.getByTestId(`order-modify-add-item-0-pet-checkbox-${M2}`).uncheck();
      await page.getByTestId('order-modify-input-reason').fill('多一次');
      await expect(page.getByTestId('order-modify-btn-submit')).toBeEnabled();
      await page.getByTestId('order-modify-btn-submit').click();
      await expect(page).toHaveURL(new RegExp(`/orders/${ORDER}/modifications/${MOD}$`));
      await expect(page.getByTestId('modification-detail-status')).toHaveText('待保母報價');
      expect(e17).toHaveLength(1);
      expect((e17[0].body as { addItems: unknown[] }).addItems).toEqual([
        { date: addDaysYmd(D, 4), planId: P, dailyCount: 2, petIds: [M1] }
      ]);
      return { e17Body: e17[0].body };
    });
  });
});

test.describe('TS-016 訂單變更：保母報價與拒絕（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  const sitterOpenDetail = (overrides: Partial<OrderDetail> = {}) =>
    orderIP('SITTER', {
      allowedActions: [],
      openModification: { modificationId: MOD, status: 'REQUESTED', initiatedBy: 'OWNER' },
      ...overrides
    });

  test('MQ-01 / MQ-02 保母 BASIC 報價（內容預填）→ 待飼主回應、到期時間更新、按鈕消失', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderPage(page, sitterOpenDetail());
    const preview = await mockModificationPreview(
      page,
      ORDER,
      ok(
        buildModificationPreview({
          removeVisitIds: [V3],
          systemAmount: 1500,
          newTotalAmount: 1500,
          currentTotalAmount: 1500,
          netPaid: 1500,
          diff: 0,
          pricingMode: 'SYSTEM_ONLY'
        })
      ),
      MOD
    );
    const e0 = addMinutesIso(MOCK_SERVER_TIME, 72 * 60);
    const e1 = addMinutesIso(MOCK_SERVER_TIME, 72 * 60 + 5);
    const quoted = mod({
      status: 'QUOTED',
      quotedContent: mod().requestedContent,
      systemAmount: 1500,
      newTotalAmount: 1500,
      netPaid: 1500,
      diff: 0,
      expiresAt: e1,
      allowedActions: []
    });
    await mockApi(page, 'GET', apiPath.modification(ORDER, MOD), () =>
      ok(e20.length ? quoted : mod({ expiresAt: e0, allowedActions: ['QUOTE', 'REJECT'] }))
    );
    const e20: MockCalls = await mockApi(
      page,
      'POST',
      apiPath.modificationAction(ORDER, MOD, 'quote'),
      ok({
        modificationId: MOD,
        status: 'QUOTED',
        systemAmount: 1500,
        newTotalAmount: 1500,
        netPaid: 1500,
        diff: 0,
        expiresAt: e1
      })
    );

    await step(
      'MQ-01 保母協商頁：原因「提早回國」、無差額、報價 / 拒絕可見、加減欄停用',
      page,
      async () => {
        await openModificationPage(page, 'sitter');
        await expect(page.getByTestId('modification-detail')).toContainText('提早回國');
        await expectOnlyButtons(page, ['modification-btn-quote', 'modification-btn-reject']);
        await expect(page.getByTestId('modification-input-surcharge')).toBeDisabled();
        await expect(page.getByTestId('modification-input-discount')).toBeDisabled();
        await expect(page.getByTestId('modification-input-adjustment-reason')).toBeDisabled();
        await expect(page.getByTestId('modification-quote-preview-diff')).toContainText('無差額');
        await expect(page.getByTestId('modification-btn-quote')).toBeEnabled();
        return { e33Body: preview.at(-1)?.body };
      }
    );

    await step('MQ-02 點送出報價 → 狀態「待飼主回應」、按鈕消失、顯示到期時間', page, async () => {
      await page.getByTestId('modification-btn-quote').click();
      await expect(page.getByTestId('modification-detail-status')).toHaveText('待飼主回應');
      await expectOnlyButtons(page, []);
      await expect(page.getByTestId('modification-detail-expires-at')).toHaveText(tpe(e1));
      await expect(page.getByTestId('modification-detail-diff')).toContainText('無差額');
      expect(e20).toHaveLength(1);
      expect(e20[0].idempotencyKey).toBeTruthy();
      expect(e20[0].body).toEqual({
        removeVisitIds: [V3],
        addItems: mod().requestedContent!.addItems
      });
      return { e20Body: e20[0].body };
    });
  });

  test('MQ-07 保母 PRO 加價 300 + 調整原因 → E20 body 帶加減、差額「應補款 $ 800」', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderPage(
      page,
      sitterOpenDetail({ sitterTier: 'PRO', modificationPricingMode: 'CUSTOM_ALLOWED' })
    );
    const requested = {
      removeVisitIds: [V3],
      addItems: [{ date: addDaysYmd(D, 7), planId: P, dailyCount: 2, petIds: [M1, M2] }]
    };
    const e33 = await mockModificationPreview(
      page,
      ORDER,
      (req) => {
        const b = req.postDataJSON() as { surchargeAmount?: number };
        const s = b.surchargeAmount ?? 0;
        return ok(
          buildModificationPreview({
            removeVisitIds: [V3],
            systemAmount: 2000,
            surchargeAmount: s,
            newTotalAmount: 2000 + s,
            currentTotalAmount: 1500,
            netPaid: 1500,
            diff: 500 + s,
            pricingMode: 'CUSTOM_ALLOWED'
          })
        );
      },
      MOD
    );
    const quotedMod = mod({
      status: 'QUOTED',
      requestedContent: requested,
      quotedContent: requested,
      systemAmount: 2000,
      surchargeAmount: 300,
      adjustmentReason: '節日加成',
      newTotalAmount: 2300,
      netPaid: 1500,
      diff: 800,
      allowedActions: []
    });
    const e20: MockCalls = await mockApi(
      page,
      'POST',
      apiPath.modificationAction(ORDER, MOD, 'quote'),
      ok({
        modificationId: MOD,
        status: 'QUOTED',
        systemAmount: 2000,
        newTotalAmount: 2300,
        netPaid: 1500,
        diff: 800,
        expiresAt: quotedMod.expiresAt
      })
    );
    await mockApi(page, 'GET', apiPath.modification(ORDER, MOD), () =>
      ok(
        e20.length
          ? quotedMod
          : mod({ requestedContent: requested, allowedActions: ['QUOTE', 'REJECT'] })
      )
    );

    await step(
      'MQ-07 填加價 300、調整原因「節日加成」→ 試算差額「應補款 $ 800」',
      page,
      async () => {
        await openModificationPage(page, 'sitter');
        await expect(page.getByTestId('modification-input-surcharge')).toBeEnabled();
        await page.getByTestId('modification-input-surcharge').fill('300');
        await page.getByTestId('modification-input-adjustment-reason').fill('節日加成');
        await expect(page.getByTestId('modification-quote-preview-diff')).toContainText(
          `應補款 ${money(800)}`
        );
        return { lastE33Body: e33.at(-1)?.body };
      }
    );
    await step('MQ-07 送出報價 → 保母頁差額「應補款 $ 800」', page, async () => {
      await page.getByTestId('modification-btn-quote').click();
      await expect(page.getByTestId('modification-detail-status')).toHaveText('待飼主回應');
      await expect(page.getByTestId('modification-detail-diff')).toContainText(
        `應補款 ${money(800)}`
      );
      expect(e20).toHaveLength(1);
      expect(e20[0].body).toMatchObject({ surchargeAmount: 300, adjustmentReason: '節日加成' });
      return { e20Body: e20[0].body };
    });
  });

  for (const c of [
    {
      id: 'MQ-07',
      label: '飼主頁「應補款 $ 800」',
      newTotal: 2300,
      diff: 800,
      text: `應補款 ${money(800)}`
    },
    {
      id: 'MQ-08',
      label: '飼主頁「應退款 $ 1,500」',
      newTotal: 0,
      diff: -1500,
      text: `應退款 ${money(1500)}`
    },
    {
      id: 'MQ-22',
      label: '飼主頁「應補款 $ 998,499」',
      newTotal: 999999,
      diff: 998499,
      text: `應補款 ${money(998499)}`
    }
  ]) {
    test(`${c.id} ${c.label}`, async ({ page }) => {
      await mockDemoSession(page, 'client');
      await mockOrderPage(
        page,
        orderDetail('OWNER', {
          allowedActions: [],
          openModification: { modificationId: MOD, status: 'QUOTED', initiatedBy: 'OWNER' }
        })
      );
      await mockModification(
        page,
        ORDER,
        mod({
          status: 'QUOTED',
          quotedContent: mod().requestedContent,
          newTotalAmount: c.newTotal,
          netPaid: 1500,
          diff: c.diff,
          allowedActions: ['ACCEPT', 'REJECT', 'WITHDRAW']
        })
      );
      await step(`${c.id} ${c.label}`, page, async () => {
        await openModificationPage(page, 'owner');
        await expect(page.getByTestId('modification-detail-diff')).toContainText(c.text);
      });
    });
  }

  test('MQ-09 保母 BASIC 對 CANCEL_ALL 報價（V1 DONE、V2 系統結案）→ 差額「應退款 $ 500」', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const base = orderIP('SITTER');
    await mockOrderPage(
      page,
      sitterOpenDetail({
        visits: base.visits!.map((v) =>
          v.visitId === V2 ? { ...v, status: 'CLOSED_BY_SYSTEM' } : v
        )
      })
    );
    await mockModificationPreview(
      page,
      ORDER,
      ok(
        buildModificationPreview({
          type: 'CANCEL_ALL',
          removeVisitIds: [V3],
          systemAmount: 1000,
          newTotalAmount: 1000,
          currentTotalAmount: 1500,
          netPaid: 1500,
          diff: -500
        })
      ),
      MOD
    );
    const quoted = mod({
      type: 'CANCEL_ALL',
      status: 'QUOTED',
      requestedContent: {},
      quotedContent: { removeVisitIds: [V3], addItems: [] },
      systemAmount: 1000,
      newTotalAmount: 1000,
      netPaid: 1500,
      diff: -500,
      allowedActions: []
    });
    const e20: MockCalls = await mockApi(
      page,
      'POST',
      apiPath.modificationAction(ORDER, MOD, 'quote'),
      ok({
        modificationId: MOD,
        status: 'QUOTED',
        systemAmount: 1000,
        newTotalAmount: 1000,
        netPaid: 1500,
        diff: -500,
        expiresAt: quoted.expiresAt
      })
    );
    await mockApi(page, 'GET', apiPath.modification(ORDER, MOD), () =>
      ok(
        e20.length
          ? quoted
          : mod({ type: 'CANCEL_ALL', requestedContent: {}, allowedActions: ['QUOTE', 'REJECT'] })
      )
    );
    await step('MQ-09 點送出報價 → 「應退款 $ 500」', page, async () => {
      await openModificationPage(page, 'sitter');
      await page.getByTestId('modification-btn-quote').click();
      await expect(page.getByTestId('modification-detail-diff')).toContainText(
        `應退款 ${money(500)}`
      );
      expect(e20).toHaveLength(1);
      expect(e20[0].body).toEqual({});
      return { e20Body: e20[0].body };
    });
  });

  test('MQ-11 報價回 422 MODIFICATION_EMPTY：顯示「此訂單已無可取消的行程，請拒絕此變更」、拒絕仍可用', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderPage(page, sitterOpenDetail());
    await mockModificationPreview(
      page,
      ORDER,
      ok(
        buildModificationPreview({
          type: 'CANCEL_ALL',
          removeVisitIds: [],
          systemAmount: 1500,
          newTotalAmount: 1500,
          diff: 0
        })
      ),
      MOD
    );
    await mockModification(
      page,
      ORDER,
      mod({ type: 'CANCEL_ALL', requestedContent: {}, allowedActions: ['QUOTE', 'REJECT'] })
    );
    const e20 = await mockApi(
      page,
      'POST',
      apiPath.modificationAction(ORDER, MOD, 'quote'),
      errorReply(422, 'MODIFICATION_EMPTY')
    );
    await step('MQ-11 點送出報價 → 422 文案、拒絕鈕可用', page, async () => {
      await openModificationPage(page, 'sitter');
      await page.getByTestId('modification-btn-quote').click();
      await expect.poll(() => e20.length).toBe(1);
      await expect(page.getByTestId('modification-btn-reject')).toBeEnabled();
      await expect(page.getByTestId('modification-detail')).toContainText(
        '此訂單已無可取消的行程，請拒絕此變更'
      );
      return { e20Status: e20[0].status };
    });
  });

  test('MQ-14 PRO 時雙方精靈的日期範圍為方案區間 D+10 ~ D+40；BASIC 時常態開放', async ({
    browser
  }) => {
    const from = addDaysYmd(D, 10);
    const to = addDaysYmd(D, 40);
    const withRange = (d: OrderDetail): OrderDetail => ({
      ...d,
      groups: d.groups!.map((g) => ({ ...g, bookableFrom: from, bookableTo: to }))
    });
    const cases = [
      {
        role: 'sitter' as const,
        detail: withRange(
          orderDetail('SITTER', { sitterTier: 'PRO', modificationPricingMode: 'CUSTOM_ALLOWED' })
        ),
        range: [from, to]
      },
      { role: 'client' as const, detail: withRange(orderDetail('OWNER')), range: [from, to] },
      {
        role: 'sitter' as const,
        detail: orderDetail('SITTER'),
        range: [addDaysYmd(D, 1), addDaysYmd(D, 365)]
      },
      {
        role: 'client' as const,
        detail: orderDetail('OWNER'),
        range: [addDaysYmd(D, 1), addDaysYmd(D, 365)]
      }
    ];
    const measured: Record<string, unknown>[] = [];
    for (const c of cases) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      try {
        await mockDemoSession(page, c.role);
        await mockOrderPage(page, c.detail);
        const tier = c.detail.sitterTier ?? '（飼主）';
        const r = await step(
          `MQ-14 ${c.role === 'sitter' ? '保母' : '飼主'}精靈（${tier}）新增列的日期範圍`,
          page,
          async () => {
            const side = c.role === 'sitter' ? 'sitter' : 'owner';
            await page.goto(`/${side}/orders/${ORDER}`);
            await page.getByTestId(`${side}-order-detail-btn-modify`).click();
            await page.getByTestId('order-modify-btn-add-item').click();
            const date = page.getByTestId('order-modify-add-item-0-date');
            await expect(date).toHaveAttribute('min', c.range[0]);
            await expect(date).toHaveAttribute('max', c.range[1]);
            if (c.role === 'sitter') {
              const enabled = c.detail.modificationPricingMode === 'CUSTOM_ALLOWED';
              await expect(page.getByTestId('modification-input-surcharge')).toBeEnabled({
                enabled
              });
            } else {
              // 飼主精靈不顯示保母等級或計價模式資訊
              await expect(page.getByTestId('modification-input-surcharge')).toHaveCount(0);
              await expect(page.getByTestId('order-modify-wizard')).not.toContainText(
                /專業版|訂閱|BASIC|PRO/
              );
            }
            return {
              role: c.role,
              min: await date.getAttribute('min'),
              max: await date.getAttribute('max')
            };
          }
        );
        measured.push(r);
        assertNoUnmockedApi(page);
      } finally {
        await ctx.close();
      }
    }
    expect(measured).toHaveLength(4);
  });

  test('MQ-17 保母拒絕原因留空 / 空白：即時欄位錯誤「請填寫拒絕原因」、送出停用、不送 E21', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderPage(page, sitterOpenDetail());
    await mockModificationPreview(page, ORDER, ok(buildModificationPreview()), MOD);
    await mockModification(page, ORDER, mod({ allowedActions: ['QUOTE', 'REJECT'] }));
    const e21 = await mockApi(
      page,
      'POST',
      apiPath.modificationAction(ORDER, MOD, 'reject'),
      errorReply(400, 'VALIDATION_FAILED', { field: 'reason' })
    );
    const reasonError = (p: Page) => p.getByTestId('modification-input-reject-reason-error');
    await step('MQ-17 點拒絕、原因留空（不點送出）：欄位錯誤、送出停用', page, async () => {
      await openModificationPage(page, 'sitter');
      await page.getByTestId('modification-btn-reject').click();
      await expect(page.getByTestId('modification-input-reject-reason')).toHaveValue('');
      await expect(reasonError(page)).toHaveText('請填寫拒絕原因');
      await expect(page.getByTestId('modification-btn-reject-confirm')).toBeDisabled();
    });
    await step(
      'MQ-17 原因填 3 個半形空白（不點送出）：欄位錯誤、送出停用、E21 0 次',
      page,
      async () => {
        await page.getByTestId('modification-input-reject-reason').fill('   ');
        await expect(reasonError(page)).toHaveText('請填寫拒絕原因');
        await expect(page.getByTestId('modification-btn-reject-confirm')).toBeDisabled();
        await expect(page.getByTestId('modification-detail-status')).toHaveText('待保母報價');
        expect(e21).toHaveLength(0);
        return { e21Calls: e21.length };
      }
    );
  });

  test('MQ-18 保母填拒絕原因送出 → 唯讀結果：已拒絕、結束時間、拒絕原因', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderPage(page, sitterOpenDetail());
    await mockModificationPreview(page, ORDER, ok(buildModificationPreview()), MOD);
    const endedAt = addMinutesIso(MOCK_SERVER_TIME, 1);
    const e21: MockCalls = await mockApi(
      page,
      'POST',
      apiPath.modificationAction(ORDER, MOD, 'reject'),
      ok({ modificationId: MOD, status: 'REJECTED', endedAt })
    );
    await mockApi(page, 'GET', apiPath.modification(ORDER, MOD), () =>
      ok(
        e21.length
          ? mod({ status: 'REJECTED', endedAt, rejectReason: '當週無法服務', allowedActions: [] })
          : mod({ allowedActions: ['QUOTE', 'REJECT'] })
      )
    );
    await step(
      'MQ-18 填「當週無法服務」確認拒絕 → 已拒絕、結束時間、拒絕原因、無按鈕',
      page,
      async () => {
        await openModificationPage(page, 'sitter');
        await page.getByTestId('modification-btn-reject').click();
        await page.getByTestId('modification-input-reject-reason').fill('當週無法服務');
        await page.getByTestId('modification-btn-reject-confirm').click();
        await expect(page.getByTestId('modification-detail-status')).toHaveText('已拒絕');
        const card = page.getByTestId('modification-detail');
        await expect(card).toContainText(`結束時間${tpe(endedAt)}`);
        await expect(card).toContainText('拒絕原因當週無法服務');
        await expectOnlyButtons(page, []);
        expect(e21).toHaveLength(1);
        expect(e21[0].body).toEqual({ reason: '當週無法服務' });
        return { e21Body: e21[0].body };
      }
    );
  });

  test('MQ-26 PRO 訂閱鎖定：加減欄停用並顯示「訂閱已逾期，變更金額依系統計算」', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderPage(
      page,
      sitterOpenDetail({ sitterTier: 'PRO', modificationPricingMode: 'SYSTEM_ONLY' })
    );
    await mockModificationPreview(page, ORDER, ok(buildModificationPreview()), MOD);
    await mockModification(page, ORDER, mod({ allowedActions: ['QUOTE', 'REJECT'] }));
    await step('MQ-26 保母協商頁加減欄停用 + 鎖定文案', page, async () => {
      await openModificationPage(page, 'sitter');
      await expect(page.getByTestId('modification-input-surcharge')).toBeDisabled();
      await expect(page.getByTestId('modification-input-discount')).toBeDisabled();
      await expect(page.getByTestId('modification-input-adjustment-reason')).toBeDisabled();
      await expect(page.getByTestId('modification-detail')).toContainText(
        '訂閱已逾期，變更金額依系統計算'
      );
    });
  });
});

test.describe('TS-016 訂單變更：撤回、逾時、協商頁（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('MW-01 飼主撤回 REQUESTED → 已撤回唯讀；回訂單詳情入口切換為申請變更', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const endedAt = addMinutesIso(MOCK_SERVER_TIME, 1);
    const e22: MockCalls = await mockApi(
      page,
      'POST',
      apiPath.modificationAction(ORDER, MOD, 'withdraw'),
      ok({ modificationId: MOD, status: 'WITHDRAWN', endedAt })
    );
    await mockApi(page, 'GET', apiPath.order(ORDER), () =>
      ok(
        e22.length
          ? orderDetail('OWNER')
          : orderDetail('OWNER', {
              allowedActions: [],
              openModification: { modificationId: MOD, status: 'REQUESTED', initiatedBy: 'OWNER' }
            })
      )
    );
    await mockVisits(page, visitList(orderDetail('OWNER')));
    await mockApi(page, 'GET', apiPath.modifications(ORDER), () =>
      ok(
        e22.length
          ? [
              {
                modificationId: MOD,
                type: 'CHANGE',
                status: 'WITHDRAWN',
                initiatedBy: 'OWNER',
                reason: '提早回國',
                createdAt: MOCK_SERVER_TIME,
                endedAt
              }
            ]
          : []
      )
    );
    await mockApi(page, 'GET', apiPath.modification(ORDER, MOD), () =>
      ok(
        e22.length
          ? mod({ status: 'WITHDRAWN', endedAt, allowedActions: [] })
          : mod({ allowedActions: ['WITHDRAW'] })
      )
    );
    await step('MW-01 點撤回 → 已撤回、結束時間、無按鈕', page, async () => {
      await openModificationPage(page, 'owner');
      await page.getByTestId('modification-btn-withdraw').click();
      await expect(page.getByTestId('modification-detail-status')).toHaveText('已撤回');
      await expect(page.getByTestId('modification-detail')).toContainText(
        `結束時間${tpe(endedAt)}`
      );
      await expectOnlyButtons(page, []);
      expect(e22).toHaveLength(1);
      expect(e22[0].idempotencyKey).toBeTruthy();
    });
    await step('MW-01 回訂單詳情：查看進行中變更消失、申請變更重新出現', page, async () => {
      await page.getByRole('button', { name: '返回訂單' }).click();
      await expect(page).toHaveURL(new RegExp(`/owner/orders/${ORDER}$`));
      await expect(page.getByTestId('owner-order-detail-btn-modify')).toBeVisible();
      await expect(page.getByTestId('owner-order-detail-btn-open-modification')).toHaveCount(0);
    });
  });

  test('MW-03 保母撤回自己發起的 QUOTED → 唯讀結果', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderPage(
      page,
      orderDetail('SITTER', {
        allowedActions: [],
        openModification: { modificationId: MOD, status: 'QUOTED', initiatedBy: 'SITTER' }
      })
    );
    const endedAt = addMinutesIso(MOCK_SERVER_TIME, 1);
    const sitterMod = {
      status: 'QUOTED',
      initiatedBy: 'SITTER' as const,
      requestedContent: { removeVisitIds: [V3], addItems: [] },
      quotedContent: { removeVisitIds: [V3], addItems: [] },
      newTotalAmount: 1000,
      netPaid: 1500,
      diff: -500
    };
    const e22: MockCalls = await mockApi(
      page,
      'POST',
      apiPath.modificationAction(ORDER, MOD, 'withdraw'),
      ok({ modificationId: MOD, status: 'WITHDRAWN', endedAt })
    );
    await mockApi(page, 'GET', apiPath.modification(ORDER, MOD), () =>
      ok(
        e22.length
          ? mod({ ...sitterMod, status: 'WITHDRAWN', endedAt, allowedActions: [] })
          : mod({ ...sitterMod, allowedActions: ['WITHDRAW'] })
      )
    );
    await step('MW-03 保母點撤回 → 已撤回唯讀', page, async () => {
      await openModificationPage(page, 'sitter');
      await expectOnlyButtons(page, ['modification-btn-withdraw']);
      await page.getByTestId('modification-btn-withdraw').click();
      await expect(page.getByTestId('modification-detail-status')).toHaveText('已撤回');
      await expect(page.getByTestId('modification-detail')).toContainText(
        `結束時間${tpe(endedAt)}`
      );
      await expectOnlyButtons(page, []);
    });
  });

  test('MW-05 系統建立的退款變更：顯示「此退款由系統建立，無法撤回」且無撤回按鈕', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    await mockOrderPage(
      page,
      orderDetail('OWNER', {
        allowedActions: [],
        openModification: { modificationId: MOD, status: 'AWAITING_REFUND', initiatedBy: 'SYSTEM' }
      })
    );
    const payment = {
      paymentId: 'pay-refund',
      direction: 'REFUND' as const,
      purpose: 'MODIFICATION_REFUND',
      amount: 500,
      status: 'UNPAID'
    };
    await mockModification(
      page,
      ORDER,
      mod({
        status: 'AWAITING_REFUND',
        initiatedBy: 'SYSTEM',
        reason: '補款逾期自動退款',
        requestedContent: {},
        quotedContent: { removeVisitIds: [], addItems: [] },
        systemAmount: 1200,
        newTotalAmount: 1200,
        netPaid: 1700,
        diff: -500,
        expiresAt: undefined,
        sourceModificationId: 'mod-source',
        payment,
        allowedActions: []
      })
    );
    await mockApi(
      page,
      'GET',
      apiPath.payments(ORDER),
      ok([{ ...payment, createdAt: MOCK_SERVER_TIME, allowedActions: [] }])
    );
    await mockApi(page, 'GET', apiPath.submissions(ORDER, payment.paymentId), ok([]));
    await step('MW-05 飼主開系統退款協商頁', page, async () => {
      await openModificationPage(page, 'owner');
      await expect(page.getByTestId('modification-detail-status')).toHaveText('待退款');
      await expect(page.getByTestId('modification-btn-withdraw')).toHaveCount(0);
      await expect(page.getByTestId('modification-detail')).toContainText(
        '此退款由系統建立，無法撤回'
      );
    });
  });

  for (const c of [
    { id: 'MW-10', role: 'owner' as const, status: 'REQUESTED' },
    { id: 'MW-10', role: 'sitter' as const, status: 'REQUESTED' },
    { id: 'MW-11', role: 'owner' as const, status: 'QUOTED' }
  ]) {
    test(`${c.id} ${c.role === 'owner' ? '飼主' : '保母'}看已過期未處理的 ${c.status}：無動作按鈕、顯示「此變更請求已逾期」`, async ({
      page
    }) => {
      await mockDemoSession(page, c.role === 'owner' ? 'client' : 'sitter');
      await mockOrderPage(
        page,
        orderDetail(c.role === 'owner' ? 'OWNER' : 'SITTER', {
          allowedActions: [],
          openModification: { modificationId: MOD, status: c.status, initiatedBy: 'OWNER' }
        })
      );
      await mockModification(
        page,
        ORDER,
        mod({
          status: c.status,
          expiresAt: addMinutesIso(MOCK_SERVER_TIME, -1),
          ...(c.status === 'QUOTED'
            ? {
                quotedContent: mod().requestedContent,
                newTotalAmount: 1500,
                netPaid: 1500,
                diff: 0
              }
            : {}),
          allowedActions: []
        })
      );
      await step(`${c.id} ${c.role} 協商頁逾期`, page, async () => {
        await openModificationPage(page, c.role);
        await expect(page.getByTestId('modification-detail-expired-message')).toHaveText(
          '此變更請求已逾期'
        );
        await expectOnlyButtons(page, []);
      });
    });
  }

  const matrix = [
    {
      id: 'MW-12',
      role: 'owner' as const,
      status: 'REQUESTED',
      initiatedBy: 'OWNER' as const,
      actions: ['WITHDRAW'] as const,
      buttons: ['modification-btn-withdraw']
    },
    {
      id: 'MW-12',
      role: 'sitter' as const,
      status: 'REQUESTED',
      initiatedBy: 'OWNER' as const,
      actions: ['QUOTE', 'REJECT'] as const,
      buttons: ['modification-btn-quote', 'modification-btn-reject']
    },
    {
      id: 'MW-13',
      role: 'owner' as const,
      status: 'QUOTED',
      initiatedBy: 'OWNER' as const,
      actions: ['ACCEPT', 'REJECT', 'WITHDRAW'] as const,
      buttons: ['modification-btn-accept', 'modification-btn-reject', 'modification-btn-withdraw']
    },
    {
      id: 'MW-13',
      role: 'sitter' as const,
      status: 'QUOTED',
      initiatedBy: 'OWNER' as const,
      actions: [] as const,
      buttons: []
    },
    {
      id: 'MW-14',
      role: 'owner' as const,
      status: 'QUOTED',
      initiatedBy: 'SITTER' as const,
      actions: ['ACCEPT', 'REJECT'] as const,
      buttons: ['modification-btn-accept', 'modification-btn-reject']
    },
    {
      id: 'MW-14',
      role: 'sitter' as const,
      status: 'QUOTED',
      initiatedBy: 'SITTER' as const,
      actions: ['WITHDRAW'] as const,
      buttons: ['modification-btn-withdraw']
    }
  ];
  for (const c of matrix) {
    test(`${c.id} ${c.initiatedBy} 發起的 ${c.status}，${c.role === 'owner' ? '飼主' : '保母'}看到的按鈕`, async ({
      page
    }) => {
      await mockDemoSession(page, c.role === 'owner' ? 'client' : 'sitter');
      await mockOrderPage(
        page,
        orderDetail(c.role === 'owner' ? 'OWNER' : 'SITTER', {
          allowedActions: [],
          openModification: { modificationId: MOD, status: c.status, initiatedBy: c.initiatedBy }
        })
      );
      if (c.actions.includes('QUOTE' as never))
        await mockModificationPreview(page, ORDER, ok(buildModificationPreview()), MOD);
      await mockModification(
        page,
        ORDER,
        mod({
          status: c.status,
          initiatedBy: c.initiatedBy,
          ...(c.status === 'QUOTED'
            ? {
                quotedContent: mod().requestedContent,
                newTotalAmount: 1500,
                netPaid: 1500,
                diff: 0
              }
            : {}),
          allowedActions: [...c.actions]
        })
      );
      await step(
        `${c.id} ${c.role} 協商頁按鈕 = ${c.buttons.join(', ') || '（無）'}`,
        page,
        async () => {
          await openModificationPage(page, c.role);
          await expectOnlyButtons(page, c.buttons);
          if (c.id === 'MW-13' && c.role === 'sitter') {
            await expect(page.getByTestId('modification-detail-diff')).toBeVisible();
            await expect(page.getByTestId('modification-detail-expires-at')).toBeVisible();
          }
          return { allowedActions: c.actions };
        }
      );
    });
  }

  const terminal = [
    {
      id: 'mod-rej',
      status: 'REJECTED',
      label: '已拒絕',
      initiatedBy: 'OWNER' as const,
      createdAt: addMinutesIso(MOCK_SERVER_TIME, -500),
      rejectReason: '不便'
    },
    {
      id: 'mod-wd',
      status: 'WITHDRAWN',
      label: '已撤回',
      initiatedBy: 'OWNER' as const,
      createdAt: addMinutesIso(MOCK_SERVER_TIME, -400)
    },
    {
      id: 'mod-exp',
      status: 'EXPIRED',
      label: '已逾期',
      initiatedBy: 'OWNER' as const,
      createdAt: addMinutesIso(MOCK_SERVER_TIME, -300)
    },
    {
      id: 'mod-set',
      status: 'SETTLED',
      label: '已生效',
      initiatedBy: 'SITTER' as const,
      createdAt: addMinutesIso(MOCK_SERVER_TIME, -200)
    }
  ];
  const latest = {
    id: 'mod-req',
    status: 'REQUESTED',
    label: '待保母報價',
    initiatedBy: 'OWNER' as const,
    createdAt: addMinutesIso(MOCK_SERVER_TIME, -100)
  };

  test('MW-15 四筆終態變更：雙方協商頁無動作按鈕，顯示狀態、結束時間、金額、原因', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    await mockOrderPage(page, orderDetail('OWNER'));
    for (const t of terminal) {
      const endedAt = addMinutesIso(t.createdAt, 30);
      const quoted = t.status === 'SETTLED' || t.status === 'WITHDRAWN';
      await mockModification(
        page,
        ORDER,
        mod({
          modificationId: t.id,
          status: t.status,
          initiatedBy: t.initiatedBy,
          endedAt,
          rejectReason: t.rejectReason,
          ...(quoted
            ? {
                quotedContent: mod().requestedContent,
                newTotalAmount: 1500,
                netPaid: 1500,
                diff: 0
              }
            : {}),
          allowedActions: []
        })
      );
    }
    for (const t of terminal) {
      await step(`MW-15 飼主開終態變更 ${t.status}`, page, async () => {
        await page.goto(`/orders/${ORDER}/modifications/${t.id}`);
        await expect(page.getByTestId('modification-detail-status')).toHaveText(t.label);
        const card = page.getByTestId('modification-detail');
        await expect(card).toContainText(`結束時間${tpe(addMinutesIso(t.createdAt, 30))}`);
        await expect(card).toContainText('提早回國');
        if (t.status === 'SETTLED' || t.status === 'WITHDRAWN')
          await expect(page.getByTestId('modification-detail-diff')).toContainText(money(1500));
        if (t.rejectReason) await expect(card).toContainText(`拒絕原因${t.rejectReason}`);
        await expectOnlyButtons(page, []);
      });
    }
  });

  test('MW-16 變更歷史 5 筆依 createdAt 倒序、點 EXPIRED 進唯讀明細；無變更的單顯示「尚無變更紀錄」', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const rows = [latest, ...[...terminal].reverse()].map((t) => ({
      modificationId: t.id,
      type: 'CHANGE',
      status: t.status,
      initiatedBy: t.initiatedBy,
      reason: '測試',
      createdAt: t.createdAt
    }));
    await mockOrderPage(
      page,
      orderDetail('OWNER', {
        allowedActions: [],
        openModification: { modificationId: latest.id, status: 'REQUESTED', initiatedBy: 'OWNER' }
      }),
      rows
    );
    await mockModification(
      page,
      ORDER,
      mod({
        modificationId: 'mod-exp',
        status: 'EXPIRED',
        endedAt: addMinutesIso(MOCK_SERVER_TIME, -270),
        allowedActions: []
      })
    );
    await step('MW-16 歷史 5 列，DOM 順序 = E18（createdAt 倒序）', page, async () => {
      await page.goto(`/owner/orders/${ORDER}`);
      const items = page.locator('[data-testid^="modification-history-item-"]');
      await expect(items).toHaveCount(5);
      const ids = await items.evaluateAll((els) =>
        els.map((e) => e.getAttribute('data-testid')!.replace('modification-history-item-', ''))
      );
      expect(ids).toEqual(rows.map((r) => r.modificationId));
      return { domOrder: ids };
    });
    await step('MW-16 點 EXPIRED 那列 → 唯讀明細「已逾期」、無按鈕', page, async () => {
      await page.getByTestId('modification-history-item-mod-exp').click();
      await expect(page).toHaveURL(new RegExp(`/orders/${ORDER}/modifications/mod-exp$`));
      await expect(page.getByTestId('modification-detail-status')).toHaveText('已逾期');
      await expectOnlyButtons(page, []);
    });
  });

  test('MW-16 無變更的 CONFIRMED 單：modification-history-empty「尚無變更紀錄」', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    await mockOrderPage(page, orderDetail('OWNER'));
    await step('MW-16 歷史空狀態', page, async () => {
      await page.goto(`/owner/orders/${ORDER}`);
      await expect(page.getByTestId('modification-history-empty')).toHaveText('尚無變更紀錄');
    });
  });
});
