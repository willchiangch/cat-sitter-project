import { test, expect, type Page } from '@playwright/test';
import type { AdminTaskItem, OrderDetail, PaymentView } from '../src/api/orderApi';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import {
  apiPath,
  errorReply,
  mockApi,
  ok,
  orderBusyReply,
  type MockCalls,
  type MockReply
} from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  asAdminPayment,
  buildModificationDetail,
  buildOrderDetail,
  buildOrderVisitItem,
  buildPayment,
  buildSubmission,
  buildVisitList,
  buildVisitRow
} from './support/orderFixtures';

/**
 * TS-020 §2.7（mock 後端）：ADMIN 後台在正式站無法造出的固定時間、空狀態、錯誤回應與舊資料（AU-01 ~ AU-12）。
 * 所有 /api/** 皆以 page.route mock，afterEach 呼叫 assertNoUnmockedApi（SD-FRONTEND-SPEC §4.1）。
 * mock 回應格式依 SD-ORDER §6.1 / §6.3。
 */

const ORDER_ID = 'a2000000-0000-4000-8000-000000000020';
const INITIAL_ID = 'a2000000-0000-4000-8000-000000000001';
const SUB_ID = 'a2000000-0000-4000-8000-000000000011';

const TASK = {
  A: 'a2000000-0000-4000-8000-00000000000a',
  B: 'a2000000-0000-4000-8000-00000000000b',
  C: 'a2000000-0000-4000-8000-00000000000c',
  D: 'a2000000-0000-4000-8000-00000000000d',
  V: 'a2000000-0000-4000-8000-0000000000e1',
  R: 'a2000000-0000-4000-8000-0000000000e2',
  M: 'a2000000-0000-4000-8000-0000000000e3'
};

const task = (
  o: Partial<AdminTaskItem> & Pick<AdminTaskItem, 'taskId' | 'type'>
): AdminTaskItem => ({
  orderId: ORDER_ID,
  status: 'OPEN',
  createdAt: '2026-12-01T02:00:00Z',
  ...o
});

const pageOf = (content: AdminTaskItem[]) => ({
  content,
  page: 0,
  size: 20,
  totalElements: content.length
});

/** E28 依 query `status` 回不同清單 */
const mockTasks = (page: Page, byStatus: Record<'OPEN' | 'RESOLVED', AdminTaskItem[]>) =>
  mockApi(page, 'GET', apiPath.adminTasks(), (_req, url) =>
    ok(pageOf(byStatus[(url.searchParams.get('status') ?? 'OPEN') as 'OPEN' | 'RESOLVED']))
  );

const OPEN_TASKS = [
  task({ taskId: TASK.A, type: 'INITIAL_PAYMENT_UNVERIFIED', createdAt: '2026-12-01T02:00:00Z' }),
  task({ taskId: TASK.B, type: 'SERVICE_DISPUTE', createdAt: '2026-12-02T02:00:00Z' }),
  task({ taskId: TASK.C, type: 'MODIFICATION_PAYMENT_DISPUTE', createdAt: '2026-12-03T02:00:00Z' })
];
const RESOLVED_D = task({
  taskId: TASK.D,
  type: 'INITIAL_PAYMENT_UNVERIFIED',
  status: 'RESOLVED',
  resolution: 'ADMIN_VOIDED',
  createdAt: '2026-11-30T02:00:00Z',
  resolvedAt: '2026-12-01T02:00:00Z'
});

const taskIdsInDom = (page: Page) =>
  page
    .locator('[data-testid^="admin-task-item-"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));

// ---------------- /admin/orders/:orderId ----------------

const verifiedInitial = (o: Partial<PaymentView> = {}) =>
  buildPayment({
    paymentId: INITIAL_ID,
    amount: 1500,
    status: 'VERIFIED',
    verifiedAt: MOCK_SERVER_TIME,
    currentSubmissionId: SUB_ID,
    ...o
  });

const disputedDetail = (o: Partial<OrderDetail> = {}): OrderDetail =>
  buildOrderDetail({
    orderId: ORDER_ID,
    role: 'ADMIN',
    status: 'DISPUTED',
    baseAmount: 1500,
    visits: [
      buildOrderVisitItem({ visitId: 'v-1', serviceDate: '2026-12-04', status: 'DONE' }),
      buildOrderVisitItem({ visitId: 'v-2', serviceDate: '2026-12-05', status: 'PENDING' })
    ],
    // ADMIN 視角：CHARGE 不論狀態皆回快照（SD-ORDER §6.3 E10 快照可見規則，M41）
    payments: [asAdminPayment(verifiedInitial())],
    allowedActions: ['MEDIATE'],
    modifications: [],
    adminTasks: [
      {
        taskId: TASK.C,
        type: 'MODIFICATION_PAYMENT_DISPUTE',
        status: 'OPEN',
        createdAt: '2026-12-03T02:00:00Z'
      }
    ],
    logs: [
      { actionType: 'ORDER_CREATED', operatorRole: 'OWNER', createdAt: '2026-11-28T02:00:00Z' },
      {
        actionType: 'PAYMENT_DISPUTE_OPENED',
        operatorRole: 'OWNER',
        createdAt: '2026-12-03T02:00:00Z'
      }
    ],
    ...o
  });

interface AdminOrderMock {
  detail: OrderDetail;
  payments: PaymentView[];
  e27: MockCalls;
}

/** E27 / E10 / E12 一次接好，回應讀 state（E29 / E16 / E13 由各 test 自行 mock） */
async function mockAdminOrder(page: Page, detail: OrderDetail): Promise<AdminOrderMock> {
  const s = { detail, payments: detail.payments ?? [] } as AdminOrderMock;
  s.e27 = await mockApi(page, 'GET', apiPath.adminOrder(ORDER_ID), () => ok(s.detail));
  await mockApi(page, 'GET', apiPath.payments(ORDER_ID), () => ok(s.payments));
  await mockApi(page, 'GET', apiPath.submissions(ORDER_ID, INITIAL_ID), () =>
    ok([
      buildSubmission({
        submissionId: SUB_ID,
        status: s.payments[0]?.status === 'SUBMITTED' ? 'SUBMITTED' : 'ACCEPTED',
        voided: s.payments[0]?.status === 'VOID'
      })
    ])
  );
  return s;
}

const openAdminOrder = async (page: Page) => {
  await page.goto(`/admin/orders/${ORDER_ID}`);
  await expect(page.getByTestId('admin-order-detail')).toBeVisible();
  await expect(page.getByTestId('order-status-badge')).toBeVisible();
};

/** 填依據（與選填金額）→ 完成調解 → 確認框出現 */
async function openMediationDialog(page: Page, basis: string, amount?: string) {
  await page.getByTestId('admin-mediation-input-basis').fill(basis);
  if (amount !== undefined) await page.getByTestId('admin-mediation-input-amount').fill(amount);
  await expect(page.getByTestId('admin-mediation-btn-submit')).toBeEnabled();
  await page.getByTestId('admin-mediation-btn-submit').click();
  await expect(page.getByTestId('admin-mediation-confirm-dialog-btn-confirm')).toBeVisible();
}

const mediatedDetail = (): OrderDetail =>
  disputedDetail({
    status: 'COMPLETED',
    allowedActions: [],
    completedAt: '2026-12-05T06:30:00Z',
    mediation: {
      outcome: 'COMPLETED',
      mediatedAt: '2026-12-05T06:30:00Z',
      basis: '雙方同意',
      adjustments: []
    }
  });

test.describe('TS-020 §2.7 ADMIN 後台（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('AU-01 / AU-02：待辦清單固定時間、類型文案、已處理分頁與處理結果文案', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    const e28 = await mockTasks(page, { OPEN: OPEN_TASKS, RESOLVED: [RESOLVED_D] });

    await step('AU-01 開 /admin/tasks：依序 T-A、T-B、T-C，類型文案與建立時間', page, async () => {
      await page.goto('/admin/tasks');
      await expect(page.getByTestId(`admin-task-item-${TASK.A}`)).toBeVisible();
      expect(await taskIdsInDom(page)).toEqual([
        `admin-task-item-${TASK.A}`,
        `admin-task-item-${TASK.B}`,
        `admin-task-item-${TASK.C}`
      ]);
      await expect(page.getByTestId(`admin-task-item-${TASK.A}`)).toContainText('首次付款待核對');
      await expect(page.getByTestId(`admin-task-item-${TASK.A}`)).toContainText('2026-12-01 10:00');
      await expect(page.getByTestId(`admin-task-item-${TASK.B}`)).toContainText('服務爭議');
      await expect(page.getByTestId(`admin-task-item-${TASK.C}`)).toContainText('款項爭議');
      await expect(page.getByTestId(`admin-task-item-${TASK.D}`)).toHaveCount(0);
      expect(e28[0].query).toMatchObject({ status: 'OPEN', size: '20' });
      return { e28Query: e28[0].query };
    });

    await step(
      'AU-02 點已處理：只有 T-D，含「平台已作廢」；請求 status=RESOLVED',
      page,
      async () => {
        await page.getByTestId('admin-tasks-tab-resolved').click();
        await expect(page.getByTestId(`admin-task-item-${TASK.D}`)).toContainText('平台已作廢');
        expect(await taskIdsInDom(page)).toEqual([`admin-task-item-${TASK.D}`]);
        await expect(page.getByTestId('admin-tasks-tab-resolved')).toHaveAttribute(
          'aria-selected',
          'true'
        );
        expect(e28.at(-1)?.query).toMatchObject({ status: 'RESOLVED', size: '20' });
        return { e28Query: e28.at(-1)?.query };
      }
    );

    const extra = [
      task({
        taskId: TASK.V,
        type: 'INITIAL_PAYMENT_UNVERIFIED',
        status: 'RESOLVED',
        resolution: 'SITTER_VERIFIED'
      }),
      task({
        taskId: TASK.R,
        type: 'INITIAL_PAYMENT_UNVERIFIED',
        status: 'RESOLVED',
        resolution: 'SITTER_REJECTED'
      }),
      task({
        taskId: TASK.M,
        type: 'SERVICE_DISPUTE',
        status: 'RESOLVED',
        resolution: 'ADMIN_MEDIATED'
      })
    ];
    await mockTasks(page, { OPEN: OPEN_TASKS, RESOLVED: extra });
    await step(
      'AU-02 另 mock 三筆 SITTER_VERIFIED / SITTER_REJECTED / ADMIN_MEDIATED：「保母已確認」「保母已駁回」「平台已調解」',
      page,
      async () => {
        await page.reload();
        await expect(page.getByTestId(`admin-task-item-${TASK.A}`)).toBeVisible();
        await page.getByTestId('admin-tasks-tab-resolved').click();
        await expect(page.getByTestId(`admin-task-item-${TASK.V}`)).toContainText('保母已確認');
        await expect(page.getByTestId(`admin-task-item-${TASK.R}`)).toContainText('保母已駁回');
        await expect(page.getByTestId(`admin-task-item-${TASK.M}`)).toContainText('平台已調解');
      }
    );
  });

  test('AU-03：兩種分頁空狀態文案，翻頁列不渲染', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await mockTasks(page, { OPEN: [], RESOLVED: [] });
    const noPager = async () => {
      for (const id of [
        'admin-tasks-page-indicator',
        'admin-tasks-btn-prev-page',
        'admin-tasks-btn-next-page'
      ]) {
        await expect(page.getByTestId(id)).toHaveCount(0);
      }
    };
    await step('AU-03 待處理空：admin-tasks-empty「目前沒有待辦」', page, async () => {
      await page.goto('/admin/tasks');
      await expect(page.getByTestId('admin-tasks-empty')).toHaveText('目前沒有待辦');
      await noPager();
    });
    await step('AU-03 已處理空：admin-tasks-empty「目前沒有已處理的待辦」', page, async () => {
      await page.getByTestId('admin-tasks-tab-resolved').click();
      await expect(page.getByTestId('admin-tasks-empty')).toHaveText('目前沒有已處理的待辦');
      await noPager();
    });
  });

  test('AU-04：確認框預估結果只依 E27 visits[]（結案 / 取消），取消不呼叫 E29', async ({
    page
  }) => {
    await mockDemoSession(page, 'admin');
    const s = await mockAdminOrder(page, disputedDetail());
    const e29 = await mockApi(page, 'POST', apiPath.mediation(ORDER_ID), ok({}));
    const cases: { label: string; visits: OrderDetail['visits']; outcome: string }[] = [
      {
        label: '(a) CLOSED_BY_SYSTEM + PENDING → 將結案',
        visits: [
          buildOrderVisitItem({
            visitId: 'v-1',
            serviceDate: '2026-12-04',
            status: 'CLOSED_BY_SYSTEM'
          }),
          buildOrderVisitItem({ visitId: 'v-2', serviceDate: '2026-12-05', status: 'PENDING' })
        ],
        outcome: '依目前行程，送出後訂單將結案'
      },
      {
        // E27 visits[] 只列有效行程、不含 CANCELLED（SD-ORDER §11.4），mock 貼近真實契約
        label: '(b) 只有 PENDING → 將取消',
        visits: [
          buildOrderVisitItem({ visitId: 'v-1', serviceDate: '2026-12-04', status: 'PENDING' }),
          buildOrderVisitItem({ visitId: 'v-2', serviceDate: '2026-12-05', status: 'PENDING' })
        ],
        outcome: '依目前行程，送出後訂單將取消'
      },
      {
        label: '(c) DONE → 將結案',
        visits: [
          buildOrderVisitItem({ visitId: 'v-1', serviceDate: '2026-12-04', status: 'DONE' })
        ],
        outcome: '依目前行程，送出後訂單將結案'
      }
    ];
    for (const c of cases) {
      s.detail = disputedDetail({ visits: c.visits });
      // 開確認框斷言預估文案與按取消拆兩步，截圖才看得到 outcome（e2e-cycle 20261227-0347 A3 WRONG_STAGE）
      await step(`AU-04 ${c.label}：確認框預估文案`, page, async () => {
        await openAdminOrder(page);
        await openMediationDialog(page, '測試');
        await expect(page.getByTestId('admin-mediation-confirm-dialog-outcome')).toHaveText(
          c.outcome
        );
        await expect(page.getByTestId('admin-mediation-confirm-dialog-amount')).toHaveCount(0);
        expect(e29).toHaveLength(0);
      });
      await step(`AU-04 ${c.label}：按取消後確認框關閉、未呼叫 E29`, page, async () => {
        await page.getByTestId('admin-mediation-confirm-dialog-btn-cancel').click();
        await expect(page.getByTestId('admin-mediation-confirm-dialog-btn-confirm')).toHaveCount(0);
        await expect(page.getByTestId('admin-mediation-input-basis')).toHaveValue('測試');
        expect(e29).toHaveLength(0);
        return { visits: c.visits?.map((v) => v.status), e29Calls: e29.length };
      });
    }
  });

  test('AU-05：舊資料 mediation 不含 basis → 飼主頁依據顯示「（未記錄）」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const detail = buildOrderDetail({
      orderId: ORDER_ID,
      role: 'OWNER',
      status: 'COMPLETED',
      completedAt: '2026-12-05T06:30:00Z',
      visits: [buildOrderVisitItem({ visitId: 'v-1', serviceDate: '2026-12-04', status: 'DONE' })],
      payments: [verifiedInitial()],
      mediation: {
        outcome: 'COMPLETED',
        mediatedAt: '2026-12-05T06:30:00Z',
        adjustments: [{ paymentId: 'adj-1', amount: 500, source: 'MANUAL' }]
      }
    });
    expect(detail.mediation).not.toHaveProperty('basis');
    await mockApi(page, 'GET', apiPath.order(ORDER_ID), ok(detail));
    await mockApi(page, 'GET', apiPath.payments(ORDER_ID), ok(detail.payments));
    await mockApi(page, 'GET', apiPath.submissions(ORDER_ID, INITIAL_ID), ok([]));
    await mockApi(page, 'GET', apiPath.modifications(ORDER_ID), ok([]));
    await mockApi(
      page,
      'GET',
      apiPath.visits(ORDER_ID),
      ok(
        buildVisitList(
          [buildVisitRow({ visitId: 'v-1', serviceDate: '2026-12-04', status: 'DONE' })],
          { orderId: ORDER_ID, orderStatus: 'COMPLETED' }
        )
      )
    );
    await step('AU-05 開 /owner/orders/{id}：調解結果依據「（未記錄）」', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      const block = page.getByTestId('owner-order-detail-mediation-result');
      await expect(block).toContainText('平台調解結果');
      await expect(block).toContainText('已結案');
      await expect(block).toContainText('2026-12-05 14:30');
      await expect(block).toContainText('$ 500');
      await expect(block).toContainText('（未記錄）');
    });
  });

  test('AU-06：E13 503 → 憑證圖片位置顯示文案，其餘區塊與調解區塊照常', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await mockAdminOrder(page, disputedDetail());
    await mockApi(
      page,
      'GET',
      apiPath.proofUrl(ORDER_ID, INITIAL_ID, SUB_ID),
      errorReply(503, 'STORAGE_UNAVAILABLE')
    );
    await step('AU-06 點檢視憑證：「憑證圖片暫時無法載入，請稍後再試」', page, async () => {
      await openAdminOrder(page);
      const holder = page.getByTestId(`submission-history-image-${SUB_ID}`);
      await holder.getByRole('button', { name: '檢視憑證' }).click();
      await expect(holder).toContainText('憑證圖片暫時無法載入，請稍後再試');
      await expect(page.getByTestId('admin-order-detail')).toBeVisible();
      await expect(page.getByTestId('admin-order-logs')).toBeVisible();
      await expect(page.getByTestId(`payment-block-${INITIAL_ID}`)).toBeVisible();
      await expect(page.getByTestId('admin-mediation-input-basis')).toBeVisible();
      await expect(page.getByTestId('admin-mediation-btn-submit')).toBeVisible();
    });
  });

  test('AU-07：E16 409 PAYMENT_STATE_CONFLICT →「此訂單目前不可作廢」，重抓 E27 後仍保留', async ({
    page
  }) => {
    await mockDemoSession(page, 'admin');
    const submitted = verifiedInitial({ status: 'SUBMITTED', verifiedAt: undefined });
    const s = await mockAdminOrder(
      page,
      disputedDetail({
        status: 'PENDING_PAYMENT',
        visits: [buildOrderVisitItem({ visitId: 'v-1', serviceDate: '2026-12-04' })],
        payments: [submitted],
        allowedActions: ['VOID_INITIAL_PAYMENT'],
        adminTasks: [
          {
            taskId: TASK.A,
            type: 'INITIAL_PAYMENT_UNVERIFIED',
            status: 'OPEN',
            createdAt: '2026-12-01T02:00:00Z'
          }
        ]
      })
    );
    const e16 = await mockApi(
      page,
      'POST',
      apiPath.adminVoid(ORDER_ID, INITIAL_ID),
      errorReply(409, 'PAYMENT_STATE_CONFLICT', { currentStatus: 'VERIFIED' })
    );
    await step('AU-07 開訂單：btn-admin-void 可見', page, async () => {
      await openAdminOrder(page);
      await expect(page.getByTestId('btn-admin-void')).toBeVisible();
    });
    await step(
      'AU-07 作廢送出 → payment-action-error「此訂單目前不可作廢」；E27 第 2 次',
      page,
      async () => {
        const block = page.getByTestId(`payment-block-${INITIAL_ID}`);
        await block.getByTestId('btn-admin-void').click();
        await block.getByTestId('admin-void-input-reason').fill('測試作廢');
        await block.getByTestId('admin-void-btn-confirm').click();
        await expect(block.getByTestId('payment-action-error')).toHaveText('此訂單目前不可作廢');
        await expect.poll(() => s.e27.length).toBeGreaterThanOrEqual(2);
        await expect(page.getByTestId('admin-order-detail')).toBeVisible();
        await expect(block.getByTestId('payment-action-error')).toHaveText('此訂單目前不可作廢');
        expect(e16).toHaveLength(1);
        return { e16Calls: e16.length, e27Calls: s.e27.length };
      }
    );
  });

  test('AU-08：E29 連續兩次 ORDER_BUSY → 同 key 自動重試一次（≥ 1 秒）後「系統忙碌，請稍後再試」', async ({
    page
  }) => {
    await mockDemoSession(page, 'admin');
    await mockAdminOrder(page, disputedDetail());
    const at: number[] = [];
    const busy = (): MockReply => {
      at.push(Date.now());
      return orderBusyReply();
    };
    const e29 = await mockApi(page, 'POST', apiPath.mediation(ORDER_ID), [busy, busy]);
    await step('AU-08 送出 → 確認：第二次失敗後 admin-mediation-error', page, async () => {
      await openAdminOrder(page);
      await openMediationDialog(page, '雙方同意');
      await page.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
      await expect(page.getByTestId('admin-mediation-error')).toHaveText('系統忙碌，請稍後再試');
      expect(e29).toHaveLength(2);
      expect(e29[0].idempotencyKey).toBeTruthy();
      expect(e29[1].idempotencyKey).toBe(e29[0].idempotencyKey);
      expect(at[1] - at[0]).toBeGreaterThanOrEqual(1000);
      return { calls: e29.length, gapMs: at[1] - at[0], sameKey: true };
    });
  });

  test('AU-09：IDEMPOTENCY_IN_PROGRESS 同 key 重試不提示；KEY_REUSED「請重新送出」且下次換 key', async ({
    page
  }) => {
    await mockDemoSession(page, 'admin');
    const s = await mockAdminOrder(page, disputedDetail());
    const e29 = await mockApi(page, 'POST', apiPath.mediation(ORDER_ID), [
      errorReply(409, 'IDEMPOTENCY_IN_PROGRESS'),
      () => {
        s.detail = mediatedDetail();
        return ok({ orderId: ORDER_ID, status: 'COMPLETED', adjustmentPaymentIds: [] });
      }
    ]);
    await step(
      'AU-09 IN_PROGRESS → 200：無 admin-mediation-error、直接進入成功後狀態',
      page,
      async () => {
        await openAdminOrder(page);
        await openMediationDialog(page, '雙方同意');
        await page.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
        await expect(page.getByTestId('admin-order-mediation-result')).toContainText('已結案');
        await expect(page.getByTestId('admin-mediation-btn-submit')).toHaveCount(0);
        await expect(page.getByTestId('admin-mediation-error')).toHaveCount(0);
        expect(e29).toHaveLength(2);
        expect(e29[1].idempotencyKey).toBe(e29[0].idempotencyKey);
        return { calls: e29.length, sameKey: true };
      }
    );

    s.detail = disputedDetail();
    const e29b = await mockApi(page, 'POST', apiPath.mediation(ORDER_ID), [
      errorReply(422, 'IDEMPOTENCY_KEY_REUSED'),
      errorReply(422, 'IDEMPOTENCY_KEY_REUSED')
    ]);
    await step('AU-09 KEY_REUSED：admin-mediation-error「請重新送出」', page, async () => {
      await page.reload();
      await expect(page.getByTestId('admin-mediation-btn-submit')).toBeVisible();
      await openMediationDialog(page, '雙方同意');
      await page.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
      await expect(page.getByTestId('admin-mediation-error')).toHaveText('請重新送出');
      expect(e29b).toHaveLength(1);
    });
    await step('AU-09 再次送出：Idempotency-Key 為新值', page, async () => {
      await page.getByTestId('admin-mediation-btn-submit').click();
      await page.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
      await expect.poll(() => e29b.length).toBe(2);
      await expect(page.getByTestId('admin-mediation-error')).toHaveText('請重新送出');
      expect(e29b[1].idempotencyKey).toBeTruthy();
      expect(e29b[1].idempotencyKey).not.toBe(e29b[0].idempotencyKey);
      return { firstKeyDiffersFromSecond: true };
    });
  });

  test('AU-10：E29 500 INTERNAL_ERROR →「系統錯誤，請稍後再試」，調解區塊仍在、不重抓 E27', async ({
    page
  }) => {
    await mockDemoSession(page, 'admin');
    const s = await mockAdminOrder(page, disputedDetail());
    const e29 = await mockApi(
      page,
      'POST',
      apiPath.mediation(ORDER_ID),
      errorReply(500, 'INTERNAL_ERROR')
    );
    await step('AU-10 送出 → 確認：admin-mediation-error、E27 只 1 次', page, async () => {
      await openAdminOrder(page);
      await openMediationDialog(page, '雙方同意');
      await page.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
      await expect(page.getByTestId('admin-mediation-error')).toHaveText('系統錯誤，請稍後再試');
      await expect(page.getByTestId('admin-mediation-input-basis')).toBeVisible();
      await expect(page.getByTestId('admin-mediation-btn-submit')).toBeVisible();
      expect(e29).toHaveLength(1);
      expect(s.e27).toHaveLength(1);
      return { e27Calls: s.e27.length, e29Calls: e29.length };
    });
  });

  test('AU-11：E29 403 FORBIDDEN →「無權限檢視此訂單」，admin-order-detail 仍在', async ({
    page
  }) => {
    await mockDemoSession(page, 'admin');
    await mockAdminOrder(page, disputedDetail());
    await mockApi(page, 'POST', apiPath.mediation(ORDER_ID), errorReply(403, 'FORBIDDEN'));
    await step('AU-11 送出 → 確認：admin-mediation-error，未改為載入錯誤畫面', page, async () => {
      await openAdminOrder(page);
      await openMediationDialog(page, '雙方同意');
      await page.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
      await expect(page.getByTestId('admin-mediation-error')).toHaveText('無權限檢視此訂單');
      await expect(page.getByTestId('admin-order-detail')).toBeVisible();
      await expect(page.getByTestId('admin-order-error')).toHaveCount(0);
    });
  });

  test('AU-12：調解結束但 diff=0 → 協商頁「無差額」不加「（未執行）」', async ({ page }) => {
    const MOD_ID = 'a2000000-0000-4000-8000-0000000000f1';
    await mockDemoSession(page, 'client');
    const detail = buildOrderDetail({
      orderId: ORDER_ID,
      role: 'OWNER',
      status: 'COMPLETED',
      completedAt: '2026-12-05T06:30:00Z',
      visits: [buildOrderVisitItem({ visitId: 'v-1', serviceDate: '2026-12-04', status: 'DONE' })],
      payments: [verifiedInitial()]
    });
    const mod = buildModificationDetail({
      modificationId: MOD_ID,
      status: 'REJECTED',
      endedReason: 'ADMIN_MEDIATED',
      endedAt: '2026-12-05T06:30:00Z',
      newTotalAmount: 1500,
      netPaid: 1500,
      diff: 0,
      allowedActions: []
    });
    expect(mod).not.toHaveProperty('payment');
    await mockApi(page, 'GET', apiPath.order(ORDER_ID), ok(detail));
    await mockApi(page, 'GET', apiPath.modification(ORDER_ID, MOD_ID), ok(mod));
    await step(
      'AU-12 開 /orders/{id}/modifications/{mid}：平台調解結束；金額卡「無差額」、不含「（未執行）」',
      page,
      async () => {
        await page.goto(`/orders/${ORDER_ID}/modifications/${MOD_ID}`);
        const chip = page.getByTestId('modification-detail-status');
        await expect(chip).toHaveText('平台調解結束');
        await expect(chip).toHaveAttribute('data-status', 'REJECTED');
        await expect(chip).toHaveAttribute('data-ended-reason', 'ADMIN_MEDIATED');
        await expect(chip).toHaveAttribute('data-tone', 'neutral');
        const note = page.getByTestId('modification-detail-mediated-note');
        await expect(note).toHaveText('已取消的行程維持取消，款項以平台調解結果為準');
        const diff = page.getByTestId('modification-detail-diff');
        await expect(diff).toContainText('無差額');
        await expect(diff).not.toContainText('（未執行）');
        return { diff: (await diff.innerText()).replace(/\s+/g, ' ').trim() };
      }
    );
  });
});
