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
  buildOrderGroup,
  buildOrderList,
  buildOrderVisitItem,
  buildOwnerCareLog,
  buildPayment,
  buildVisitList,
  buildVisitRow,
  taipeiDate,
  taipeiMonth
} from './support/orderFixtures';
import { expectServicePeriod, servicePeriodText } from './support/paymentAssertions';

/**
 * TS-009 訂單結案、服務爭議回報與飼主歷史訂單（mock）。
 * TS-009 整份為旅程型；本檔只放「畫面依 E2 completionHint / allowedActions / disputeWindowEndsAt、F1、E3 回應渲染」
 * 與「前端組 E25 / E26 請求」可在 mock 下驗證的步驟：OC-01、OC-03、OC-05、OC-08~OC-10、OC-14、OC-15、OC-23、
 * OC-31、OC-36、OC-37、OC-39~OC-41、OC-51、OC-53、OC-70~OC-76、OC-80~OC-83。帳務總覽（OC-60~65、OC-84）見 sitter-ledger.spec.ts。
 * 服務期間（PRD-009 BR-27，M41）：畫面只渲染 E2 / E3 / E4 的 firstServiceDate / lastServiceDate，首末日口徑（有效行程、
 * 無有效行程退回原預約首末日）由後端決定，mock 只驗「依 API 值顯示、格式依 SD-FRONTEND-SPEC §6.4.2、不出現「—」」；
 * 口徑本身由 journey 與 SD-ORDER ServicePeriodIntegrationTest 驗。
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

  /** X2：送單 d1 ~ d3，末日行程 V3 於 OC-08 因變更 CANCELLED → E2 首末 = d1、d2（BR-27） */
  const X2 = { d1: D(-1), d2: D(0), d3: D(1) };
  const x2Completed = (role: Role, completedAt: string) =>
    detailOf(role, {
      status: 'COMPLETED',
      completedAt,
      firstServiceDate: X2.d1,
      lastServiceDate: X2.d2,
      groups: [buildOrderGroup({ dates: [X2.d1, X2.d2, X2.d3], unitPrice: 500 })]
    });

  test('OC-14：已結案飼主頁 → 結案時間、服務期間不含已取消末日、行程與日誌可看、無任何操作按鈕', async ({
    page
  }) => {
    const completedAt = addMinutesIso(MOCK_SERVER_TIME, -60);
    await openAs(page, 'OWNER', {
      detail: x2Completed('OWNER', completedAt),
      rows: rowsDone('OWNER', true)
    });
    await mockCareLog(
      page,
      ORDER_ID,
      buildOwnerCareLog({ visitId: V1, visitName: '到府貓咪照護' })
    );
    await step(
      `OC-14 飼主開已結案 X2：已結案、結案時間、服務期間「${servicePeriodText(X2.d1, X2.d2)}」（不含 d3）、行程列、無結案 / 回報 / 變更 / 上傳`,
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(page.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(page.getByTestId('owner-order-detail-completed-at')).toHaveText(
          tpe(completedAt)
        );
        const period = await expectServicePeriod(page, 'OWNER', X2.d1, X2.d2);
        await expect(page.getByTestId(period.testId)).not.toContainText(X2.d3);
        await expect(page.getByTestId(`owner-order-detail-visit-row-${V1}`)).toBeVisible();
        for (const id of [
          ownerIds.complete,
          ownerIds.report,
          'owner-order-detail-btn-modify',
          'proof-submit-btn'
        ]) {
          await expect(page.getByTestId(id)).toHaveCount(0);
        }
        return { servicePeriod: period, firstServiceDate: X2.d1, lastServiceDate: X2.d2 };
      }
    );
    await step('OC-14 點 V1 查看日誌：開啟日誌檢視', page, async () => {
      await page.getByTestId(`owner-order-detail-btn-view-log-${V1}`).click();
      await expect(page.getByTestId('owner-care-log-view')).toBeVisible();
      await expect(page.getByTestId('owner-care-log-visit-name')).toHaveText('到府貓咪照護');
    });
  });

  test('OC-15：已結案保母頁 → 結案時間、服務期間同飼主、無操作按鈕、無預計自動結案時間', async ({
    page
  }) => {
    const completedAt = addMinutesIso(MOCK_SERVER_TIME, -60);
    await openAs(page, 'SITTER', {
      detail: x2Completed('SITTER', completedAt),
      rows: rowsDone('SITTER', true)
    });
    await step(
      `OC-15 保母開已結案 X2：已結案、結案時間同飼主、服務期間「${servicePeriodText(X2.d1, X2.d2)}」、無變更 / 取消、無自動結案時間`,
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await expect(page.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(page.getByTestId('sitter-order-detail-completed-at')).toHaveText(
          tpe(completedAt)
        );
        const period = await expectServicePeriod(page, 'SITTER', X2.d1, X2.d2);
        await expect(page.getByTestId(period.testId)).not.toContainText(X2.d3);
        await expect(page.getByTestId('sitter-order-detail-btn-modify')).toHaveCount(0);
        await expect(page.getByTestId('sitter-order-detail-btn-cancel')).toHaveCount(0);
        await expect(page.getByTestId('sitter-order-detail-auto-complete-at')).toHaveCount(0);
        return { servicePeriod: period };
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
  /**
   * H 組各單送單日期 d1、d2（n=2，各單互不相同以免張冠李戴）。H-PEND / H-PP / H-CANC 無有效行程，
   * E2 / E3 首末 = 原預約首末日（BR-27）；其餘為有效行程首末（皆未取消 = d1、d2）。
   */
  const HD = {
    PEND: [D(10), D(11)],
    PP: [D(12), D(13)],
    CONF: [D(4), D(5)],
    INP: [D(-1), D(0)],
    DISP: [D(-3), D(-2)],
    COMP: [D(-5), D(-4)],
    CANC: [D(14), D(15)]
  } as const;
  const period = (k: keyof typeof HD) => ({
    firstServiceDate: HD[k][0],
    lastServiceDate: HD[k][1]
  });
  const H = {
    PEND: card('h-pend', 'PENDING', period('PEND')),
    PP: card('h-pp', 'PENDING_PAYMENT', { totalAmount: 1000, ...period('PP') }),
    CONF: card('h-conf', 'CONFIRMED', { totalAmount: 1000, ...period('CONF') }),
    INP: card('h-inp', 'IN_PROGRESS', { totalAmount: 1000, ...period('INP') }),
    DISP: card('h-disp', 'DISPUTED', { totalAmount: 1000, ...period('DISP') }),
    CANC: card('h-canc', 'CANCELLED', {
      netPaid: 0,
      terminalAt: addMinutesIso(MOCK_SERVER_TIME, -10),
      ...period('CANC')
    }),
    COMP: card('h-comp', 'COMPLETED', {
      netPaid: 1000,
      terminalAt: addMinutesIso(MOCK_SERVER_TIME, -60),
      ...period('COMP')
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
      'OC-70 / OC-71 歷史分頁：恰 2 張（H-CANC 在前）、無載入更多、卡片內容（含服務期間，H-CANC 為原預約首末日、無「—」）',
      page,
      async () => {
        await page.getByTestId('owner-orders-tab-history').click();
        await expect(page.getByTestId('owner-order-card-h-canc')).toBeVisible();
        expect(await cardIds(page)).toEqual(['h-canc', 'h-comp']);
        await expect(page.getByTestId('owner-orders-history-btn-load-more')).toHaveCount(0);
        const comp = page.getByTestId('owner-order-card-h-comp');
        await expect(comp).toContainText('王保母');
        await expect(comp).toContainText(servicePeriodText(HD.COMP[0], HD.COMP[1]));
        await expect(comp.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(comp).toContainText(tpe(H.COMP.terminalAt!).slice(0, 10));
        await expect(comp).toContainText('$ 1,000');
        const canc = page.getByTestId('owner-order-card-h-canc');
        await expect(canc).toContainText('王保母');
        await expect(canc).toContainText(servicePeriodText(HD.CANC[0], HD.CANC[1]));
        await expect(canc).not.toContainText('—');
        await expect(canc.getByTestId('order-status-badge')).toHaveText('已取消');
        await expect(canc).toContainText(tpe(H.CANC.terminalAt!).slice(0, 10));
        await expect(canc).toContainText('$ 0');
        return {
          'H-COMP': servicePeriodText(HD.COMP[0], HD.COMP[1]),
          'H-CANC': servicePeriodText(HD.CANC[0], HD.CANC[1])
        };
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
    const cases: [
      string,
      keyof typeof HD,
      OrderStatus,
      VisitRow[],
      { rows: number; logs: string[] }
    ][] = [
      ['H-CONF', 'CONF', 'CONFIRMED', pendingRows('OWNER'), { rows: 2, logs: [] }],
      [
        'H-INP',
        'INP',
        'IN_PROGRESS',
        [rowsDone('OWNER', true)[0], pendingRows('OWNER')[1]],
        { rows: 2, logs: [V1] }
      ],
      ['H-DISP', 'DISP', 'DISPUTED', rowsDone('OWNER', true), { rows: 2, logs: [V1, V2] }],
      ['H-COMP', 'COMP', 'COMPLETED', rowsDone('OWNER', true), { rows: 2, logs: [V1, V2] }],
      ['H-PEND', 'PEND', 'PENDING', pendingRows('OWNER'), { rows: 0, logs: [] }],
      ['H-PP', 'PP', 'PENDING_PAYMENT', pendingRows('OWNER'), { rows: 0, logs: [] }],
      ['H-CANC', 'CANC', 'CANCELLED', pendingRows('OWNER'), { rows: 0, logs: [] }]
    ];
    const noValidVisits = ['PENDING', 'PENDING_PAYMENT', 'CANCELLED'];
    for (const [label, key, status, rows, expected] of cases) {
      const [d1, d2] = HD[key];
      await step(
        `OC-76 ${label}（${status}）：行程列 ${expected.rows}、查看日誌 ${expected.logs.join('、') || '無'}、服務期間「${servicePeriodText(d1, d2)}」`,
        page,
        async () => {
          state.detail = detailOf('OWNER', {
            status,
            firstServiceDate: d1,
            lastServiceDate: d2,
            ...(noValidVisits.includes(status) ? { visits: [] } : {}),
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
          await expect(page.getByTestId('owner-order-detail-service-period')).toHaveCount(1);
          const shown = await expectServicePeriod(page, 'OWNER', d1, d2);
          expect(shown.text).not.toContain('—');
          return { servicePeriod: shown };
        }
      );
    }
  });

  test('OC-76（保母）：H-CANC 保母詳情服務期間 = 飼主 H-CANC 同文字（原預約首末日）', async ({
    page
  }) => {
    await openAs(page, 'SITTER', {
      detail: detailOf('SITTER', {
        status: 'CANCELLED',
        cancellation: { cancelledBy: 'OWNER', reasonCode: 'OWNER_WITHDRAWN' },
        payments: [],
        quote: undefined,
        visits: [],
        firstServiceDate: HD.CANC[0],
        lastServiceDate: HD.CANC[1]
      }),
      rows: []
    });
    await step(
      `OC-76 sitterH 開 H-CANC：sitter-order-detail-service-period「${servicePeriodText(HD.CANC[0], HD.CANC[1])}」、不是「—」`,
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await expect(page.getByTestId('order-status-badge')).toHaveAttribute(
          'data-status',
          'CANCELLED'
        );
        await expect(page.getByTestId('sitter-order-detail-service-period')).toHaveCount(1);
        const shown = await expectServicePeriod(page, 'SITTER', HD.CANC[0], HD.CANC[1]);
        expect(shown.text).not.toContain('—');
        return { servicePeriod: shown };
      }
    );
  });
});

test.describe('TS-009 §2.6 服務期間取有效行程首末日（SP1：原首日行程變更取消）', () => {
  /** SP1 送單 d1 ~ d3（n=3）；V1（d1）因 E17 / E23 變更 CANCELLED → 各處首末 = d2、d3（BR-27） */
  const SP = { d1: D(-2), d2: D(-1), d3: D(0) };
  const V3 = 'visit-3';
  const SP_PERIOD = servicePeriodText(SP.d2, SP.d3);
  const spGroups = [buildOrderGroup({ dates: [SP.d1, SP.d2, SP.d3], unitPrice: 500 })];
  const spVisits = [
    buildOrderVisitItem({ visitId: V2, serviceDate: SP.d2 }),
    buildOrderVisitItem({ visitId: V3, serviceDate: SP.d3 })
  ];
  /** F1 含 CANCELLED 行程（SD-FULFILL F1「含 CANCELLED」） */
  const cancelledV1 = (): VisitRow => {
    const row = buildVisitRow({
      visitId: V1,
      serviceDate: SP.d1,
      status: 'CANCELLED',
      cancelledAt: addMinutesIso(MOCK_SERVER_TIME, -600)
    });
    delete row.zombieAt;
    return row;
  };
  const pendingRow = (role: Role, visitId: string, serviceDate: string) =>
    buildVisitRow({ visitId, serviceDate, careLog: role === 'OWNER' ? { submitted: false } : {} });
  const spDetail = (role: Role, overrides: Partial<OrderDetail> = {}) =>
    detailOf(role, {
      status: 'CONFIRMED',
      firstServiceDate: SP.d2,
      lastServiceDate: SP.d3,
      baseAmount: 1500,
      quote: {
        original: { baseAmount: 1500, totalAmount: 1500, quotedAt: MOCK_SERVER_TIME },
        adjustments: [],
        totalAmount: 1500
      },
      groups: spGroups,
      visits: spVisits,
      payments: [
        buildPayment({
          paymentId: 'payment-9',
          amount: 1500,
          status: 'VERIFIED',
          verifiedAt: MOCK_SERVER_TIME
        })
      ],
      ...overrides
    });
  const spCard = (role: Role, overrides: Partial<OrderCardDto> = {}) =>
    buildOrderCard({
      orderId: ORDER_ID,
      status: 'CONFIRMED',
      counterpartName: role === 'OWNER' ? '王保母' : '飼主A',
      firstServiceDate: SP.d2,
      lastServiceDate: SP.d3,
      baseAmount: 1500,
      totalAmount: 1500,
      ...overrides
    });

  /** E3 / E4：只有指定分頁有 SP1，其餘分頁空（本 describe 局部 helper） */
  async function mockList(page: Page, role: Role, tab: string, card: OrderCardDto) {
    return mockApi(
      page,
      'GET',
      role === 'OWNER' ? apiPath.ownerOrders() : apiPath.sitterOrders(),
      (_r, url) =>
        ok(
          buildOrderList(url.searchParams.get('tab') === tab ? [card] : [], {
            serverMonth: SERVER_MONTH
          })
        )
    );
  }
  const SERVER_MONTH = taipeiMonth(MOCK_SERVER_TIME);

  for (const role of ['OWNER', 'SITTER'] as const) {
    const side = role === 'OWNER' ? 'owner' : 'sitter';
    test(`OC-80（${role === 'OWNER' ? '飼主' : '保母'}）：進行中分頁 SP1 卡片服務期間 = d2 ~ d3、不含 d1`, async ({
      page
    }) => {
      await mockDemoSession(page, role === 'OWNER' ? 'client' : 'sitter');
      const calls = await mockList(page, role, 'ACTIVE', spCard(role));
      await step(
        `OC-80 ${side} 開 /${side}/orders 點 ${side}-orders-tab-active：${side}-order-card-{SP1} 含「${SP_PERIOD}」、不含 ${SP.d1}`,
        page,
        async () => {
          await page.goto(`/${side}/orders`);
          await page.getByTestId(`${side}-orders-tab-active`).click();
          const card = page.getByTestId(`${side}-order-card-${ORDER_ID}`);
          await expect(card).toContainText(SP_PERIOD);
          await expect(card).not.toContainText(SP.d1);
          await expect(card.getByTestId('order-status-badge')).toHaveText('已確認');
          expect(calls.some((c) => c.query.tab === 'ACTIVE')).toBe(true);
          return { card: await card.innerText() };
        }
      );
    });
  }

  for (const role of ['OWNER', 'SITTER'] as const) {
    const side = role === 'OWNER' ? 'owner' : 'sitter';
    test(`OC-81（${role === 'OWNER' ? '飼主' : '保母'}）：CONFIRMED 詳情服務期間 = d2 ~ d3`, async ({
      page
    }) => {
      await openAs(page, role, {
        detail: spDetail(role),
        rows: [cancelledV1(), pendingRow(role, V2, SP.d2), pendingRow(role, V3, SP.d3)]
      });
      await step(
        `OC-81 ${side} 開 /${side}/orders/{SP1}：${side}-order-detail-service-period =「${SP_PERIOD}」${role === 'OWNER' ? '、V1 行程列標示已取消、V2 / V3 行程列可見' : ''}`,
        page,
        async () => {
          await page.goto(`/${side}/orders/${ORDER_ID}`);
          await expect(page.getByTestId('order-status-badge')).toHaveAttribute(
            'data-status',
            'CONFIRMED'
          );
          const shown = await expectServicePeriod(page, role, SP.d2, SP.d3);
          await expect(page.getByTestId(shown.testId)).not.toContainText(SP.d1);
          if (role === 'OWNER') {
            await expect(page.getByTestId(`owner-order-detail-visit-row-${V2}`)).toBeVisible();
            await expect(page.getByTestId(`owner-order-detail-visit-row-${V3}`)).toBeVisible();
          }
          // PRD-008 §4 第 1 點：飼主行程清單含 CANCELLED 並標示「已取消」
          if (role === 'OWNER') {
            await expect(page.getByTestId(`owner-order-detail-visit-row-${V1}`)).toBeVisible();
            await expect(page.getByTestId(`owner-order-detail-visit-status-${V1}`)).toHaveText(
              '已取消'
            );
          }
          const v1Rows = await page.getByTestId(`owner-order-detail-visit-row-${V1}`).count();
          return { servicePeriod: shown, ownerV1RowCount: role === 'OWNER' ? v1Rows : undefined };
        }
      );
    });
  }

  test('OC-82（飼主）：確認結案後已結案、結案時間、服務期間仍 d2 ~ d3', async ({ page }) => {
    const rows = [
      cancelledV1(),
      buildDoneVisitRow({ visitId: V2, serviceDate: SP.d2 }, { role: 'OWNER', submitted: true }),
      buildDoneVisitRow({ visitId: V3, serviceDate: SP.d3 }, { role: 'OWNER', submitted: true })
    ];
    const state: OrderMockState = {
      detail: spDetail('OWNER', {
        status: 'IN_PROGRESS',
        disputeWindowEndsAt: addMinutesIso(MOCK_SERVER_TIME, 47 * 60),
        allowedActions: ['COMPLETE', 'REPORT_SERVICE_ISSUE']
      }),
      rows
    };
    await openAs(page, 'OWNER', state);
    const completedAt = addMinutesIso(MOCK_SERVER_TIME, 1);
    const e25 = await mockApi(page, 'POST', apiPath.complete(ORDER_ID), () => {
      state.detail = spDetail('OWNER', { status: 'COMPLETED', completedAt, allowedActions: [] });
      return ok({
        orderId: ORDER_ID,
        status: 'COMPLETED',
        completedAt
      } satisfies CompletedResponse);
    });
    await step('OC-82 飼主開 SP1（IN_PROGRESS）點確認結案：確認框', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(page.getByTestId(ownerIds.complete)).toBeVisible();
      await page.getByTestId(ownerIds.complete).click();
      await expect(page.getByTestId('bottom-sheet-backdrop')).toContainText(
        '確認結案後將無法再回報服務問題，確定要結案嗎？'
      );
    });
    await step(
      `OC-82 點確認後重新整理：已結案、結案時間、owner-order-detail-service-period =「${SP_PERIOD}」`,
      page,
      async () => {
        await page.getByTestId('owner-order-complete-btn-confirm').click();
        await expect(page.getByTestId('owner-order-detail-completed-at')).toHaveText(
          tpe(completedAt)
        );
        await page.reload();
        await expect(page.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(page.getByTestId('owner-order-detail-completed-at')).toHaveText(
          tpe(completedAt)
        );
        const shown = await expectServicePeriod(page, 'OWNER', SP.d2, SP.d3);
        await expect(page.getByTestId(shown.testId)).not.toContainText(SP.d1);
        expect(e25).toHaveLength(1);
        return { servicePeriod: shown, e25Calls: e25.length };
      }
    );
  });

  test('OC-82（保母）：已結案詳情結案時間同飼主、服務期間 d2 ~ d3', async ({ page }) => {
    const completedAt = addMinutesIso(MOCK_SERVER_TIME, 1);
    await openAs(page, 'SITTER', {
      detail: spDetail('SITTER', { status: 'COMPLETED', completedAt }),
      rows: [
        cancelledV1(),
        buildDoneVisitRow({ visitId: V2, serviceDate: SP.d2 }, { role: 'SITTER', submitted: true }),
        buildDoneVisitRow({ visitId: V3, serviceDate: SP.d3 }, { role: 'SITTER', submitted: true })
      ]
    });
    await step(
      `OC-82 保母重新整理 SP1：已結案、sitter-order-detail-completed-at、service-period =「${SP_PERIOD}」`,
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await expect(page.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(page.getByTestId('sitter-order-detail-completed-at')).toHaveText(
          tpe(completedAt)
        );
        const shown = await expectServicePeriod(page, 'SITTER', SP.d2, SP.d3);
        await expect(page.getByTestId(shown.testId)).not.toContainText(SP.d1);
        return { servicePeriod: shown };
      }
    );
  });

  test('OC-83：飼主歷史分頁 SP1 卡片已結案、服務期間 d2 ~ d3、不含 d1', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const calls = await mockList(
      page,
      'OWNER',
      'HISTORY',
      spCard('OWNER', {
        status: 'COMPLETED',
        netPaid: 1500,
        terminalAt: addMinutesIso(MOCK_SERVER_TIME, 1)
      })
    );
    await step(
      `OC-83 /owner/orders 點 owner-orders-tab-history：owner-order-card-{SP1} 已結案、含「${SP_PERIOD}」、不含 ${SP.d1}`,
      page,
      async () => {
        await page.goto('/owner/orders');
        await page.getByTestId('owner-orders-tab-history').click();
        const card = page.getByTestId(`owner-order-card-${ORDER_ID}`);
        await expect(card.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(card).toContainText(SP_PERIOD);
        await expect(card).not.toContainText(SP.d1);
        await expect(card).toContainText('$ 1,500');
        expect(calls.some((c) => c.query.tab === 'HISTORY')).toBe(true);
        return { card: await card.innerText() };
      }
    );
  });
});
