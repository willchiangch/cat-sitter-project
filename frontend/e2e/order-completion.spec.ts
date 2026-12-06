import { test, expect, type Page } from '@playwright/test';
import type {
  CompletedResponse,
  DisputedResponse,
  OrderCardDto,
  OrderDetail,
  OrderStatus,
  PaymentView
} from '../src/api/orderApi';
import type { VisitRow } from '../src/api/fulfillApi';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import { apiPath, mockApi, mockCareLog, ok } from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addDaysYmd,
  addMinutesIso,
  buildDoneVisitRow,
  buildOrderCard,
  buildOrderDetail,
  buildOrderList,
  buildOrderVisitItem,
  buildOwnerCareLog,
  buildPayment,
  buildVisitList,
  buildVisitRow,
  taipeiDate,
  taipeiMonth
} from './support/orderFixtures';

/**
 * TS-009 訂單結案、服務爭議回報與飼主歷史訂單（mock）。
 * TS-009 整份為旅程型；本檔只放「畫面依 E2 completionHint / allowedActions / disputeWindowEndsAt、F1、E3 回應渲染」
 * 與「前端組 E25 / E26 請求」可在 mock 下驗證的步驟：OC-01、OC-03、OC-05、OC-08~OC-10、OC-14、OC-15、OC-23、
 * OC-31、OC-36、OC-37、OC-39~OC-41、OC-51、OC-53、OC-70~OC-76。帳務總覽（OC-60~65）見 sitter-ledger.spec.ts。
 * 狀態轉移、權限、冪等、排程、inspect 由 journey `order-completion.spec.ts`（journeys/）與後端 IT 負責。
 * （取代舊 dispute-and-completion.spec.ts：舊端點 / 舊契約。）
 */

const ORDER_ID = 'a0000009-0000-4000-8000-000000000001';
const TODAY = taipeiDate(MOCK_SERVER_TIME);
const D = (n: number) => addDaysYmd(TODAY, n);
/** ISO → 畫面時間 `YYYY-MM-DD HH:mm`（Asia/Taipei） */
const tpe = (iso: string) =>
  new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

const V1 = 'visit-1';
const V2 = 'visit-2';
const HINT_FINISH = '所有行程完成且保母送出照護日誌後，即可確認結案';
const HINT_MOD = '訂單變更處理中，完成後才能確認結案';

type Role = 'OWNER' | 'SITTER';

const detailOf = (role: Role, overrides: Partial<OrderDetail> = {}): OrderDetail =>
  buildOrderDetail({
    orderId: ORDER_ID,
    role,
    status: 'IN_PROGRESS',
    counterpart:
      role === 'OWNER'
        ? { userId: 'sitter-s', displayName: '王保母' }
        : { userId: 'owner-a', displayName: '飼主A' },
    firstServiceDate: D(-1),
    lastServiceDate: D(0),
    baseAmount: 1000,
    quote: {
      original: { baseAmount: 1000, totalAmount: 1000, quotedAt: MOCK_SERVER_TIME },
      adjustments: [],
      totalAmount: 1000
    },
    visits: [
      buildOrderVisitItem({ visitId: V1, serviceDate: D(-1) }),
      buildOrderVisitItem({ visitId: V2, serviceDate: D(0) })
    ],
    payments: [
      buildPayment({
        paymentId: 'payment-9',
        amount: 1000,
        status: 'VERIFIED',
        verifiedAt: MOCK_SERVER_TIME
      })
    ],
    allowedActions: [],
    ...overrides
  });

const rowsInProgress = (role: Role): VisitRow[] => [
  buildVisitRow({
    visitId: V1,
    serviceDate: D(-1),
    status: 'IN_PROGRESS',
    startedAt: addMinutesIso(MOCK_SERVER_TIME, -30)
  }),
  buildVisitRow({
    visitId: V2,
    serviceDate: D(0),
    status: 'PENDING',
    careLog: role === 'OWNER' ? { submitted: false } : {}
  })
];

const rowsDone = (role: Role, v1Submitted: boolean, v2Submitted = true): VisitRow[] => [
  buildDoneVisitRow({ visitId: V1, serviceDate: D(-1) }, { role, submitted: v1Submitted }),
  buildDoneVisitRow({ visitId: V2, serviceDate: D(0) }, { role, submitted: v2Submitted })
];

interface OrderMockState {
  detail: OrderDetail;
  rows: VisitRow[];
  payments?: PaymentView[];
}

/** 訂單詳情頁的 E2、E10、E12、F1、E18 一次接好，回應讀 state（本檔局部 helper） */
async function mockOrderApis(page: Page, s: OrderMockState) {
  await mockApi(page, 'GET', apiPath.order(ORDER_ID), () => ok(s.detail));
  await mockApi(page, 'GET', apiPath.payments(ORDER_ID), () =>
    ok(s.payments ?? s.detail.payments ?? [])
  );
  await mockApi(page, 'GET', /^\/api\/orders\/[^/]+\/payments\/[^/]+\/submissions$/, ok([]));
  await mockApi(page, 'GET', apiPath.visits(ORDER_ID), () =>
    ok(buildVisitList(s.rows, { orderId: ORDER_ID, orderStatus: s.detail.status }))
  );
  await mockApi(page, 'GET', apiPath.modifications(ORDER_ID), ok([]));
}

const ownerIds = {
  complete: 'owner-order-detail-btn-complete',
  report: 'owner-order-detail-btn-report-issue',
  hint: 'owner-order-detail-complete-hint',
  window: 'owner-order-detail-dispute-window-ends-at',
  openMod: 'owner-order-detail-btn-open-modification'
};

async function openAs(page: Page, role: Role, state: OrderMockState) {
  await mockDemoSession(page, role === 'OWNER' ? 'client' : 'sitter');
  await mockOrderApis(page, state);
}

test.afterEach(({ page }) => assertNoUnmockedApi(page));

test.describe('TS-009 §2.1 飼主確認結案畫面', () => {
  test('OC-01（飼主）：行程未結束 → 無結案 / 回報按鈕、顯示完成條件提示', async ({ page }) => {
    await openAs(page, 'OWNER', {
      detail: detailOf('OWNER', { completionHint: { code: 'VISITS_NOT_FINISHED' } }),
      rows: rowsInProgress('OWNER')
    });
    await step(
      'OC-01 飼主開 X1：提示「所有行程完成且…」、無結案 / 回報 / 視窗時間',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(page.getByTestId(ownerIds.hint)).toHaveText(HINT_FINISH);
        await expect(page.getByTestId(ownerIds.complete)).toHaveCount(0);
        await expect(page.getByTestId(ownerIds.report)).toHaveCount(0);
        await expect(page.getByTestId(ownerIds.window)).toHaveCount(0);
      }
    );
  });

  test('OC-01（保母）：行程未結束 → 無預計自動結案時間', async ({ page }) => {
    await openAs(page, 'SITTER', { detail: detailOf('SITTER'), rows: rowsInProgress('SITTER') });
    await step('OC-01 保母開 X1：無 sitter-order-detail-auto-complete-at', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await expect(page.getByTestId('order-status-badge')).toHaveText('服務進行中');
      await expect(page.getByTestId('sitter-order-detail-auto-complete-at')).toHaveCount(0);
    });
  });

  test('OC-03：行程皆結束但日誌未送出 → 仍無結案鈕、可回報、顯示視窗時間、只有已送出日誌可查看', async ({
    page
  }) => {
    const windowEnds = addMinutesIso(MOCK_SERVER_TIME, 47 * 60);
    await openAs(page, 'OWNER', {
      detail: detailOf('OWNER', {
        completionHint: { code: 'CARE_LOG_PENDING' },
        disputeWindowEndsAt: windowEnds,
        allowedActions: ['REPORT_SERVICE_ISSUE']
      }),
      rows: rowsDone('OWNER', false, true)
    });
    await step(
      'OC-03 飼主重整 X1：提示不變、回報鈕可見、可回報至 {視窗}、V1 無查看日誌、V2 有',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(page.getByTestId(ownerIds.complete)).toHaveCount(0);
        await expect(page.getByTestId(ownerIds.hint)).toHaveText(HINT_FINISH);
        await expect(page.getByTestId(ownerIds.report)).toBeVisible();
        await expect(
          page.locator('.kv-row', { has: page.getByTestId(ownerIds.window) })
        ).toHaveText(`可回報問題至${tpe(windowEnds)}`);
        await expect(page.getByTestId(`owner-order-detail-visit-row-${V1}`)).toBeVisible();
        await expect(page.getByTestId(`owner-order-detail-btn-view-log-${V1}`)).toHaveCount(0);
        await expect(page.getByTestId(`owner-order-detail-btn-view-log-${V2}`)).toBeVisible();
      }
    );
  });

  test('OC-05：有進行中的變更 → 變更處理中提示、可進協商頁、無結案 / 回報 / 視窗', async ({
    page
  }) => {
    await openAs(page, 'OWNER', {
      detail: detailOf('OWNER', {
        completionHint: { code: 'MODIFICATION_IN_PROGRESS' },
        openModification: { modificationId: 'mod-9', status: 'QUOTED', initiatedBy: 'SITTER' }
      }),
      rows: rowsInProgress('OWNER')
    });
    await step(
      'OC-05 飼主開 X2：提示「訂單變更處理中…」、查看進行中變更鈕、無結案 / 回報 / 視窗',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(page.getByTestId(ownerIds.hint)).toHaveText(HINT_MOD);
        await expect(page.getByTestId(ownerIds.complete)).toHaveCount(0);
        await expect(page.getByTestId(ownerIds.report)).toHaveCount(0);
        await expect(page.getByTestId(ownerIds.window)).toHaveCount(0);
        await expect(page.getByTestId(ownerIds.openMod)).toHaveText('查看進行中變更');
      }
    );
  });

  for (const role of ['OWNER', 'SITTER'] as const) {
    test(`OC-08（${role === 'OWNER' ? '飼主' : '保母'}）：結案基準推遲後顯示同一視窗時間`, async ({
      page
    }) => {
      const windowEnds = addMinutesIso(MOCK_SERVER_TIME, 47 * 60 + 30);
      await openAs(page, role, {
        detail: detailOf(role, {
          disputeWindowEndsAt: windowEnds,
          allowedActions: role === 'OWNER' ? ['COMPLETE', 'REPORT_SERVICE_ISSUE'] : []
        }),
        rows: rowsDone(role, true)
      });
      const testId = role === 'OWNER' ? ownerIds.window : 'sitter-order-detail-auto-complete-at';
      await step(`OC-08 ${role} 開 X2：視窗時間 = ${tpe(windowEnds)}`, page, async () => {
        await page.goto(`/${role === 'OWNER' ? 'owner' : 'sitter'}/orders/${ORDER_ID}`);
        await expect(page.getByTestId(testId)).toHaveText(tpe(windowEnds));
        return { disputeWindowEndsAt: windowEnds, shown: tpe(windowEnds) };
      });
    });
  }

  test('OC-09 / OC-10：可結案時顯示確認結案鈕；確認框文字；送出後已結案，E25 恰 1 次無 body', async ({
    page
  }) => {
    const state: OrderMockState = {
      detail: detailOf('OWNER', {
        disputeWindowEndsAt: addMinutesIso(MOCK_SERVER_TIME, 47 * 60),
        allowedActions: ['COMPLETE', 'REPORT_SERVICE_ISSUE']
      }),
      rows: rowsDone('OWNER', true)
    };
    await openAs(page, 'OWNER', state);
    const completedAt = addMinutesIso(MOCK_SERVER_TIME, 1);
    const e25 = await mockApi(page, 'POST', apiPath.complete(ORDER_ID), () => {
      state.detail = detailOf('OWNER', { status: 'COMPLETED', completedAt, allowedActions: [] });
      return ok({
        orderId: ORDER_ID,
        status: 'COMPLETED',
        completedAt
      } satisfies CompletedResponse);
    });
    await step('OC-09 飼主開 X2：確認結案鈕可見、無結案提示', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(page.getByTestId(ownerIds.complete)).toBeVisible();
      await expect(page.getByTestId(ownerIds.hint)).toHaveCount(0);
    });
    await step('OC-10 點確認結案：確認框文字', page, async () => {
      await page.getByTestId(ownerIds.complete).click();
      await expect(page.getByTestId('bottom-sheet-backdrop')).toContainText(
        '確認結案後將無法再回報服務問題，確定要結案嗎？'
      );
    });
    await step(
      'OC-10 點確認：顯示「已結案」與結案時間，E25 恰 1 次、帶 key、無 body',
      page,
      async () => {
        await page.getByTestId('owner-order-complete-btn-confirm').click();
        await expect(page.getByTestId('owner-order-detail-completed-at')).toHaveText(
          tpe(completedAt)
        );
        await expect(page.getByText('已結案').first()).toBeVisible();
        expect(e25).toHaveLength(1);
        expect(e25[0].idempotencyKey).toBeTruthy();
        expect(e25[0].body).toBeUndefined();
        return { e25: { status: e25[0].status, hasKey: !!e25[0].idempotencyKey } };
      }
    );
  });

  test('OC-14：已結案飼主頁 → 結案時間、行程與日誌可看、無任何操作按鈕', async ({ page }) => {
    const completedAt = addMinutesIso(MOCK_SERVER_TIME, -60);
    await openAs(page, 'OWNER', {
      detail: detailOf('OWNER', { status: 'COMPLETED', completedAt }),
      rows: rowsDone('OWNER', true)
    });
    await mockCareLog(
      page,
      ORDER_ID,
      buildOwnerCareLog({ visitId: V1, visitName: '到府貓咪照護' })
    );
    await step(
      'OC-14 飼主開已結案 X2：已結案、結案時間、行程列、無結案 / 回報 / 變更 / 上傳',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(page.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(page.getByTestId('owner-order-detail-completed-at')).toHaveText(
          tpe(completedAt)
        );
        await expect(page.getByTestId(`owner-order-detail-visit-row-${V1}`)).toBeVisible();
        for (const id of [
          ownerIds.complete,
          ownerIds.report,
          'owner-order-detail-btn-modify',
          'proof-submit-btn'
        ]) {
          await expect(page.getByTestId(id)).toHaveCount(0);
        }
      }
    );
    await step('OC-14 點 V1 查看日誌：開啟日誌檢視', page, async () => {
      await page.getByTestId(`owner-order-detail-btn-view-log-${V1}`).click();
      await expect(page.getByTestId('owner-care-log-view')).toBeVisible();
      await expect(page.getByTestId('owner-care-log-visit-name')).toHaveText('到府貓咪照護');
    });
  });

  test('OC-15：已結案保母頁 → 結案時間、無操作按鈕、無預計自動結案時間', async ({ page }) => {
    const completedAt = addMinutesIso(MOCK_SERVER_TIME, -60);
    await openAs(page, 'SITTER', {
      detail: detailOf('SITTER', { status: 'COMPLETED', completedAt }),
      rows: rowsDone('SITTER', true)
    });
    await step(
      'OC-15 保母開已結案 X2：結案時間同飼主、無變更 / 取消、無自動結案時間',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await expect(page.getByTestId('sitter-order-detail-completed-at')).toHaveText(
          tpe(completedAt)
        );
        await expect(page.getByTestId('sitter-order-detail-btn-modify')).toHaveCount(0);
        await expect(page.getByTestId('sitter-order-detail-btn-cancel')).toHaveCount(0);
        await expect(page.getByTestId('sitter-order-detail-auto-complete-at')).toHaveCount(0);
      }
    );
  });

  test('OC-23（飼主）：待退款變更中 → 變更處理中提示、雙方可進協商頁', async ({ page }) => {
    const detail = (role: Role) =>
      detailOf(role, {
        completionHint: role === 'OWNER' ? { code: 'MODIFICATION_IN_PROGRESS' } : undefined,
        openModification: {
          modificationId: 'mod-9',
          status: 'AWAITING_REFUND',
          initiatedBy: 'SITTER'
        }
      });
    await openAs(page, 'OWNER', { detail: detail('OWNER'), rows: rowsDone('OWNER', true) });
    await step(
      'OC-23 飼主開 Y6：無結案鈕、變更處理中提示、查看進行中變更可見、無視窗時間',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(page.getByTestId(ownerIds.complete)).toHaveCount(0);
        await expect(page.getByTestId(ownerIds.hint)).toHaveText(HINT_MOD);
        await expect(page.getByTestId(ownerIds.openMod)).toBeVisible();
        await expect(page.getByTestId(ownerIds.window)).toHaveCount(0);
      }
    );
  });

  test('OC-23（保母）：待退款變更中 → 查看進行中變更可見、無自動結案時間', async ({ page }) => {
    await openAs(page, 'SITTER', {
      detail: detailOf('SITTER', {
        openModification: {
          modificationId: 'mod-9',
          status: 'AWAITING_REFUND',
          initiatedBy: 'SITTER'
        }
      }),
      rows: rowsDone('SITTER', true)
    });
    await step(
      'OC-23 保母開 Y6：sitter-order-detail-btn-open-modification 可見、無自動結案時間',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await expect(page.getByTestId('sitter-order-detail-btn-open-modification')).toBeVisible();
        await expect(page.getByTestId('sitter-order-detail-auto-complete-at')).toHaveCount(0);
      }
    );
  });
});

test.describe('TS-009 §2.2 自動結案畫面', () => {
  for (const role of ['OWNER', 'SITTER'] as const) {
    test(`OC-31 / OC-53（${role === 'OWNER' ? '飼主' : '保母'}）：視窗已過未跑排程 → 「即將自動結案」`, async ({
      page
    }) => {
      await openAs(page, role, {
        detail: detailOf(role, {
          disputeWindowEndsAt: addMinutesIso(MOCK_SERVER_TIME, -1),
          allowedActions: role === 'OWNER' ? ['COMPLETE'] : []
        }),
        rows: rowsDone(role, true)
      });
      await step(
        `OC-31 ${role} 開 Z1：顯示「即將自動結案」${role === 'OWNER' ? '、無回報鈕、結案鈕可見' : ''}`,
        page,
        async () => {
          await page.goto(`/${role === 'OWNER' ? 'owner' : 'sitter'}/orders/${ORDER_ID}`);
          if (role === 'OWNER') {
            await expect(page.getByTestId(ownerIds.window)).toHaveText('即將自動結案');
            await expect(page.getByTestId(ownerIds.report)).toHaveCount(0);
            await expect(page.getByTestId(ownerIds.complete)).toBeVisible();
          } else {
            await expect(page.getByTestId('sitter-order-detail-auto-complete-at')).toHaveText(
              '即將自動結案'
            );
          }
        }
      );
    });
  }

  test('OC-36 / OC-39：日誌逾期 → 自動結案時間提示；視窗過後改「即將自動結案」', async ({
    page
  }) => {
    const autoAt = addMinutesIso(MOCK_SERVER_TIME, 20 * 60);
    const state: OrderMockState = {
      detail: detailOf('OWNER', {
        completionHint: { code: 'CARE_LOG_EXPIRED', autoCompleteAt: autoAt },
        disputeWindowEndsAt: autoAt,
        allowedActions: ['REPORT_SERVICE_ISSUE']
      }),
      rows: rowsDone('OWNER', false, true)
    };
    await openAs(page, 'OWNER', state);
    await step(
      'OC-36 飼主開 Y1：日誌逾期提示含自動結案時間、回報鈕可見、視窗時間相同',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(page.getByTestId(ownerIds.complete)).toHaveCount(0);
        await expect(page.getByTestId(ownerIds.hint)).toHaveText(
          `保母未於期限內送出照護日誌，訂單將於 ${tpe(autoAt)} 自動結案`
        );
        await expect(page.getByTestId(ownerIds.report)).toBeVisible();
        await expect(page.getByTestId(ownerIds.window)).toHaveText(tpe(autoAt));
      }
    );
    await step('OC-39 視窗已過（C8 前）重新整理：提示改為「即將自動結案」', page, async () => {
      const passed = addMinutesIso(MOCK_SERVER_TIME, -1);
      state.detail = detailOf('OWNER', {
        completionHint: { code: 'CARE_LOG_EXPIRED', autoCompleteAt: passed },
        disputeWindowEndsAt: passed,
        allowedActions: []
      });
      await page.reload();
      await expect(page.getByTestId(ownerIds.hint)).toHaveText('即將自動結案');
    });
  });

  test('OC-37：保母頁預計自動結案時間與飼主提示相同', async ({ page }) => {
    const autoAt = addMinutesIso(MOCK_SERVER_TIME, 20 * 60);
    await openAs(page, 'SITTER', {
      detail: detailOf('SITTER', { disputeWindowEndsAt: autoAt }),
      rows: rowsDone('SITTER', false, true)
    });
    await step(
      'OC-37 保母開 Y1：sitter-order-detail-auto-complete-at = OC-36 時間',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await expect(page.getByTestId('sitter-order-detail-auto-complete-at')).toHaveText(
          tpe(autoAt)
        );
      }
    );
  });
});

test.describe('TS-009 §2.3 飼主回報服務問題', () => {
  async function openReportable(page: Page) {
    const state: OrderMockState = {
      detail: detailOf('OWNER', {
        disputeWindowEndsAt: addMinutesIso(MOCK_SERVER_TIME, 40 * 60),
        completionHint: { code: 'CARE_LOG_PENDING' },
        allowedActions: ['REPORT_SERVICE_ISSUE']
      }),
      rows: rowsDone('OWNER', false, true)
    };
    await openAs(page, 'OWNER', state);
    const e26 = await mockApi(page, 'POST', apiPath.serviceDisputes(ORDER_ID), () => {
      state.detail = detailOf('OWNER', { status: 'DISPUTED', allowedActions: [] });
      return ok({
        orderId: ORDER_ID,
        status: 'DISPUTED',
        adminTaskId: 'task-9'
      } satisfies DisputedResponse);
    });
    return { state, e26 };
  }

  const desc = (page: Page) => page.getByTestId('owner-order-dispute-input-description');
  const counter = (page: Page) => page.getByTestId('owner-order-dispute-description-counter');
  const submit = (page: Page) => page.getByTestId('owner-order-dispute-btn-submit');

  test('OC-40 / OC-41：回報表單只有說明欄，送出後爭議處理中', async ({ page }) => {
    const { e26 } = await openReportable(page);
    await step(
      'OC-40 點回報問題：只有說明欄、無檔案上傳；輸入「保母未依約餵藥」後剩餘 493',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await page.getByTestId(ownerIds.report).click();
        await desc(page).fill('保母未依約餵藥');
        await expect(counter(page)).toHaveText('493');
        const form = desc(page).locator('xpath=ancestor::div[contains(@class,"stack")][1]');
        await expect(form.locator('input[type=file]')).toHaveCount(0);
        await expect(form.locator('select, input[type=radio]')).toHaveCount(0);
      }
    );
    await step('OC-40 送出：E26 恰 1 次帶 key、body 只有 description', page, async () => {
      await submit(page).click();
      await expect(page.getByTestId('owner-order-detail-disputed-banner')).toBeVisible();
      expect(e26).toHaveLength(1);
      expect(e26[0].idempotencyKey).toBeTruthy();
      expect(e26[0].body).toEqual({ description: '保母未依約餵藥' });
      return { e26Body: e26[0].body };
    });
    await step(
      'OC-41 飼主頁：爭議橫幅、無結案 / 回報 / 變更 / 上傳，行程與 V2 日誌照常',
      page,
      async () => {
        await expect(page.getByTestId('owner-order-detail-disputed-banner')).toHaveText(
          '訂單爭議處理中，請等候平台處理'
        );
        for (const id of [
          ownerIds.complete,
          ownerIds.report,
          'owner-order-detail-btn-modify',
          'proof-submit-btn'
        ]) {
          await expect(page.getByTestId(id)).toHaveCount(0);
        }
        await expect(page.getByTestId(`owner-order-detail-visit-row-${V1}`)).toBeVisible();
        await expect(page.getByTestId(`owner-order-detail-visit-row-${V2}`)).toBeVisible();
        await expect(page.getByTestId(`owner-order-detail-btn-view-log-${V2}`)).toBeVisible();
      }
    );
  });

  test('OC-41（保母）：爭議中保母頁顯示同一橫幅', async ({ page }) => {
    await openAs(page, 'SITTER', {
      detail: detailOf('SITTER', { status: 'DISPUTED' }),
      rows: rowsDone('SITTER', false, true)
    });
    await step('OC-41 保母開 Y2：sitter-order-detail-disputed-banner 文字相同', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await expect(page.getByTestId('sitter-order-detail-disputed-banner')).toHaveText(
        '訂單爭議處理中，請等候平台處理'
      );
    });
  });

  test('OC-51（剩餘字數）：只輸入空白時剩餘字數為 500（依 strip 後計數）', async ({ page }) => {
    await openReportable(page);
    await step(
      'OC-51 (1) 只輸入全形 + 半形空白：owner-order-dispute-description-counter 顯示 500',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await page.getByTestId(ownerIds.report).click();
        await desc(page).fill('\u3000 ');
        await expect(submit(page)).toBeDisabled();
        await expect(counter(page)).toHaveText('500');
      }
    );
  });

  test('OC-51：說明欄以 code point 計數、不截斷，超過 500 字即時欄位錯誤並停用送出', async ({
    page
  }) => {
    const { e26 } = await openReportable(page);
    await step('OC-51 (1) 只輸入全形 + 半形空白：送出停用', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await page.getByTestId(ownerIds.report).click();
      await desc(page).fill('　 ');
      await expect(submit(page)).toBeDisabled();
    });
    await step('OC-51 (2) 清空後輸入 500 個「🐱」：剩餘 0、送出可按', page, async () => {
      await desc(page).fill('🐱'.repeat(500));
      await expect(counter(page)).toHaveText('0');
      await expect(submit(page)).toBeEnabled();
    });
    await step(
      'OC-51 (3) 再輸入 1 個「🐱」：保留 501 個不截斷、「最多 500 字」、送出停用、未發 E26',
      page,
      async () => {
        await desc(page).press('End');
        await desc(page).pressSequentially('🐱');
        await expect(desc(page)).toHaveValue('🐱'.repeat(501));
        await expect(page.getByTestId('owner-order-dispute-input-description-error')).toHaveText(
          '最多 500 字'
        );
        await expect(submit(page)).toBeDisabled();
        expect(e26).toHaveLength(0);
        return { codePoints: [...(await desc(page).inputValue())].length, e26Calls: e26.length };
      }
    );
    await step(
      'OC-51 (4) 刪除 1 個「🐱」後送出：E26 description 為 500 code point',
      page,
      async () => {
        await desc(page).press('End');
        await desc(page).press('Backspace');
        await expect(desc(page)).toHaveValue('🐱'.repeat(500));
        await expect(page.getByTestId('owner-order-dispute-input-description-error')).toHaveCount(
          0
        );
        await submit(page).click();
        await expect(page.getByTestId('owner-order-detail-disputed-banner')).toBeVisible();
        expect(e26).toHaveLength(1);
        const sent = (e26[0].body as { description: string }).description;
        expect([...sent]).toHaveLength(500);
        return { codePoints: [...sent].length };
      }
    );
  });
});

test.describe('TS-009 §2.5 飼主歷史訂單與行程清單', () => {
  const SERVER_MONTH = taipeiMonth(MOCK_SERVER_TIME);
  const PREV_MONTH = '2026-11';
  const card = (id: string, status: OrderStatus, overrides: Partial<OrderCardDto> = {}) =>
    buildOrderCard({
      orderId: id,
      status,
      counterpartName: '王保母',
      firstServiceDate: D(-3),
      lastServiceDate: D(-2),
      ...overrides
    });
  const H = {
    PEND: card('h-pend', 'PENDING'),
    PP: card('h-pp', 'PENDING_PAYMENT', { totalAmount: 1000 }),
    CONF: card('h-conf', 'CONFIRMED', { totalAmount: 1000 }),
    INP: card('h-inp', 'IN_PROGRESS', { totalAmount: 1000 }),
    DISP: card('h-disp', 'DISPUTED', { totalAmount: 1000 }),
    CANC: card('h-canc', 'CANCELLED', {
      netPaid: 0,
      terminalAt: addMinutesIso(MOCK_SERVER_TIME, -10)
    }),
    COMP: card('h-comp', 'COMPLETED', {
      netPaid: 1000,
      terminalAt: addMinutesIso(MOCK_SERVER_TIME, -60)
    })
  };

  async function mockHistory(page: Page, history: (q: Record<string, string>) => OrderCardDto[]) {
    return mockApi(page, 'GET', apiPath.ownerOrders(), (_r, url) => {
      const q = Object.fromEntries(url.searchParams.entries());
      if (q.tab === 'EVALUATING') return ok(buildOrderList([H.PEND, H.PP]));
      if (q.tab === 'ACTIVE') return ok(buildOrderList([H.CONF, H.INP, H.DISP]));
      const all = history(q);
      const page0 = Number(q.page ?? 0);
      const size = Number(q.size ?? 20);
      return ok(
        buildOrderList(all.slice(page0 * size, page0 * size + size), {
          page: page0,
          size,
          totalElements: all.length,
          serverMonth: SERVER_MONTH
        })
      );
    });
  }

  const cardIds = (page: Page) =>
    page
      .locator('[data-testid^="owner-order-card-"]')
      .evaluateAll((els) =>
        els.map((e) => e.getAttribute('data-testid')!.replace('owner-order-card-', ''))
      );

  test('OC-70 ~ OC-73：三個分頁的訂單、歷史排序與卡片內容、狀態 / 月份篩選', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const e3 = await mockHistory(page, (q) => {
      const list = [H.CANC, H.COMP];
      if (q.month === PREV_MONTH) return [];
      return q.status ? list.filter((c) => c.status === q.status) : list;
    });
    await step('OC-70 評估中分頁：H-PEND、H-PP', page, async () => {
      await page.goto('/owner/orders');
      await page.getByTestId('owner-orders-tab-evaluating').click();
      await expect(page.getByTestId('owner-order-card-h-pend')).toBeVisible();
      expect(await cardIds(page)).toEqual(['h-pend', 'h-pp']);
    });
    await step('OC-70 進行中分頁：H-CONF、H-INP、H-DISP', page, async () => {
      await page.getByTestId('owner-orders-tab-active').click();
      await expect(page.getByTestId('owner-order-card-h-conf')).toBeVisible();
      expect(await cardIds(page)).toEqual(['h-conf', 'h-inp', 'h-disp']);
    });
    await step(
      'OC-70 / OC-71 歷史分頁：恰 2 張（H-CANC 在前）、無載入更多、卡片內容',
      page,
      async () => {
        await page.getByTestId('owner-orders-tab-history').click();
        await expect(page.getByTestId('owner-order-card-h-canc')).toBeVisible();
        expect(await cardIds(page)).toEqual(['h-canc', 'h-comp']);
        await expect(page.getByTestId('owner-orders-history-btn-load-more')).toHaveCount(0);
        const comp = page.getByTestId('owner-order-card-h-comp');
        await expect(comp).toContainText('王保母');
        await expect(comp).toContainText(`${D(-3)} ~ ${D(-2)}`);
        await expect(comp.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(comp).toContainText(tpe(H.COMP.terminalAt!).slice(0, 10));
        await expect(comp).toContainText('$ 1,000');
        const canc = page.getByTestId('owner-order-card-h-canc');
        await expect(canc.getByTestId('order-status-badge')).toHaveText('已取消');
        await expect(canc).toContainText('$ 0');
      }
    );
    await step('OC-72 狀態選「已結案」：只剩 H-COMP，請求帶 status=COMPLETED', page, async () => {
      await page.getByTestId('owner-orders-history-filter-status').selectOption('COMPLETED');
      await expect(page.getByTestId('owner-order-card-h-canc')).toHaveCount(0);
      expect(await cardIds(page)).toEqual(['h-comp']);
      expect(e3.some((c) => c.query.tab === 'HISTORY' && c.query.status === 'COMPLETED')).toBe(
        true
      );
    });
    await step('OC-73 狀態「全部」、月份選當月：H-CANC 在 H-COMP 前', page, async () => {
      await page.getByTestId('owner-orders-history-filter-status').selectOption('');
      await page.getByTestId('owner-orders-history-select-month').selectOption(SERVER_MONTH);
      await expect(page.getByTestId('owner-order-card-h-comp')).toBeVisible();
      expect(await cardIds(page)).toEqual(['h-canc', 'h-comp']);
      expect(e3.some((c) => c.query.month === SERVER_MONTH && !c.query.status)).toBe(true);
    });
    await step(
      'OC-73 狀態「已取消」、月份上個月：無卡片、「沒有符合條件的訂單」',
      page,
      async () => {
        await page.getByTestId('owner-orders-history-filter-status').selectOption('CANCELLED');
        await page.getByTestId('owner-orders-history-select-month').selectOption(PREV_MONTH);
        await expect(page.getByTestId('owner-orders-history-empty')).toHaveText(
          '沒有符合條件的訂單'
        );
        expect(e3.some((c) => c.query.status === 'CANCELLED' && c.query.month === PREV_MONTH)).toBe(
          true
        );
      }
    );
  });

  test('OC-74：沒有歷史訂單 → 「尚無歷史訂單」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockHistory(page, () => []);
    await step('OC-74 ownerB 開歷史分頁：「尚無歷史訂單」', page, async () => {
      await page.goto('/owner/orders');
      await page.getByTestId('owner-orders-tab-history').click();
      await expect(page.getByTestId('owner-orders-history-empty')).toHaveText('尚無歷史訂單');
    });
  });

  test('OC-75：歷史 25 筆 → 首批 20、載入更多後 25 且無重複', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const all = Array.from({ length: 25 }, (_, i) =>
      card(`h25-${String(i).padStart(2, '0')}`, 'CANCELLED', {
        netPaid: 0,
        terminalAt: addMinutesIso(MOCK_SERVER_TIME, -i)
      })
    );
    const e3 = await mockHistory(page, () => all);
    await step('OC-75 開歷史分頁：首批 20 張、第一張為最後取消、載入更多可見', page, async () => {
      await page.goto('/owner/orders');
      await page.getByTestId('owner-orders-tab-history').click();
      await expect(page.locator('[data-testid^="owner-order-card-"]')).toHaveCount(20);
      expect((await cardIds(page))[0]).toBe('h25-00');
      await expect(page.getByTestId('owner-orders-history-btn-load-more')).toBeVisible();
    });
    await step('OC-75 點載入更多：共 25 張、無重複、按鈕消失', page, async () => {
      await page.getByTestId('owner-orders-history-btn-load-more').click();
      await expect(page.locator('[data-testid^="owner-order-card-"]')).toHaveCount(25);
      const ids = await cardIds(page);
      expect(new Set(ids).size).toBe(25);
      await expect(page.getByTestId('owner-orders-history-btn-load-more')).toHaveCount(0);
      const pages = e3
        .filter((c) => c.query.tab === 'HISTORY')
        .map((c) => `${c.query.page}/${c.query.size}`);
      expect(pages).toEqual(['0/20', '1/20']);
      return { requests: pages };
    });
  });

  test('OC-76：各狀態訂單詳情的行程列與查看日誌', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const state: OrderMockState = { detail: detailOf('OWNER'), rows: [] };
    await mockOrderApis(page, state);
    const pendingRows = (role: Role) => [
      buildVisitRow({
        visitId: V1,
        serviceDate: D(-1),
        careLog: role === 'OWNER' ? { submitted: false } : {}
      }),
      buildVisitRow({
        visitId: V2,
        serviceDate: D(0),
        careLog: role === 'OWNER' ? { submitted: false } : {}
      })
    ];
    const cases: [string, OrderStatus, VisitRow[], { rows: number; logs: string[] }][] = [
      ['H-CONF', 'CONFIRMED', pendingRows('OWNER'), { rows: 2, logs: [] }],
      [
        'H-INP',
        'IN_PROGRESS',
        [rowsDone('OWNER', true)[0], pendingRows('OWNER')[1]],
        { rows: 2, logs: [V1] }
      ],
      ['H-DISP', 'DISPUTED', rowsDone('OWNER', true), { rows: 2, logs: [V1, V2] }],
      ['H-COMP', 'COMPLETED', rowsDone('OWNER', true), { rows: 2, logs: [V1, V2] }],
      ['H-PEND', 'PENDING', pendingRows('OWNER'), { rows: 0, logs: [] }],
      ['H-PP', 'PENDING_PAYMENT', pendingRows('OWNER'), { rows: 0, logs: [] }],
      ['H-CANC', 'CANCELLED', pendingRows('OWNER'), { rows: 0, logs: [] }]
    ];
    for (const [label, status, rows, expected] of cases) {
      await step(
        `OC-76 ${label}（${status}）：行程列 ${expected.rows}、查看日誌 ${expected.logs.join('、') || '無'}`,
        page,
        async () => {
          state.detail = detailOf('OWNER', {
            status,
            ...(status === 'COMPLETED' ? { completedAt: MOCK_SERVER_TIME } : {}),
            ...(status === 'CANCELLED'
              ? { cancellation: { cancelledBy: 'OWNER', reasonCode: 'OWNER_WITHDRAWN' } }
              : {}),
            ...(status === 'PENDING' ? { payments: [], quote: undefined } : {})
          });
          state.rows = rows;
          await page.goto(`/owner/orders/${ORDER_ID}`);
          await expect(page.getByTestId('order-status-badge')).toHaveAttribute(
            'data-status',
            status
          );
          const visitRows = page.locator('[data-testid^="owner-order-detail-visit-row-"]');
          if (expected.rows) await expect(visitRows.first()).toBeVisible();
          await expect(visitRows).toHaveCount(expected.rows);
          await expect(
            page.locator('[data-testid^="owner-order-detail-btn-view-log-"]')
          ).toHaveCount(expected.logs.length);
          for (const v of expected.logs) {
            await expect(page.getByTestId(`owner-order-detail-btn-view-log-${v}`)).toBeVisible();
          }
        }
      );
    }
  });
});
