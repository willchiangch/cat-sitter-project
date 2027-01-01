import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { test, expect, type Page } from '@playwright/test';
import type {
  ModificationDetail,
  OrderDetail,
  PaymentView,
  SubmissionItem
} from '../src/api/orderApi';
import type { VisitList } from '../src/api/fulfillApi';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import {
  apiPath,
  deadlinePassedReply,
  errorReply,
  mockApi,
  mockProofUrl,
  ok,
  stateConflictReply
} from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addDaysYmd,
  addMinutesIso,
  buildModificationDetail,
  buildOrderDetail,
  buildOrderVisitItem,
  asAdminPayment,
  buildPayment,
  buildSubmission,
  buildVisitList,
  buildVisitRow,
  taipeiDate
} from './support/orderFixtures';
import { expectSnapshotFour } from './support/paymentAssertions';

/**
 * TS-007 線下付款憑證上傳與核對（mock）。
 * TS-007 整份為旅程型；本檔依 SD-ORDER §8.4 M30 改寫為「只驗畫面」的 mock spec：付款區塊依 E10 / E12 回應渲染、
 * 前端組 E11 / E14 / E15 / E16 請求、錯誤碼文案。覆蓋 P-02、P-04、P-05、P-05a、P-05b、P-05g、P-07、P-11、P-17、P-19、P-23、P-38、P-39、
 * PV-02、PV-06、PV-07、PV-09、PV-12、PV-13、PV-15、PV-28、PV-31、PV-34~36、PS-01、PS-02、PS-09、PS-12、PS-13、
 * PS-16、PS-17、PS-22、PS-23、PS-26、PS-30。退款帳號提示與收款帳號快照可見規則（M41）的真實後端步驟
 * （P-03a ~ P-03e、P-05 ~ P-05f、P-07a、P-07b、PV-07a、PV-29a、PV-35、PV-35a）在 journeys/offline-payment.spec.ts；
 * mock 的 CHARGE VERIFIED / VOID 只有 ADMIN 頁帶快照（asAdminPayment），當事人頁不帶（SD-ORDER E10，M41）；其餘狀態轉移、權限、冪等、競爭、排程、通知與 inspect 由後端 IT 負責。
 */

const ORDER_ID = 'a0000007-0000-4000-8000-000000000001';
const PAY_ID = 'payment-init';
const REFUND_ID = 'payment-refund';
const SUPP_ID = 'payment-supp';
const MOD_ID = 'mod-7';
const TODAY = taipeiDate(MOCK_SERVER_TIME);
const D = (n: number) => addDaysYmd(TODAY, n);
const TPE0 = (ymd: string) => `${addDaysYmd(ymd, -1)}T16:00:00Z`;
const F = D(7);
const ACCOUNT_X = {
  bankCode: '812',
  branch: '台北分行',
  accountNumber: '12345678901',
  accountName: '王小明'
};

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'journeys/fixtures');

/** 產生真的 PNG（RGB 雜訊，zlib 壓不太動 → 檔案大小約 w × h × 3） */
function makePng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc((width * 3 + 1) * height);
  let seed = 7;
  for (let i = 0; i < raw.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = i % (width * 3 + 1) === 0 ? 0 : seed & 0xff;
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/** 約 2 MB PNG（P-17） */
const PNG_2MB = { name: 'proof.png', mimeType: 'image/png', buffer: makePng(820, 820) };
/** 6 MB JPEG：fixture JPEG 後面填充（TS-007 §1「6 MB JPEG 以填充產生」） */
const JPEG_6MB = {
  name: 'big.jpg',
  mimeType: 'image/jpeg',
  buffer: Buffer.concat([
    fs.readFileSync(path.join(FIXTURES, 'report-photo.jpg')),
    Buffer.alloc(6 * 1024 * 1024)
  ])
};

const QUOTE = {
  original: { baseAmount: 3000, totalAmount: 3000, quotedAt: MOCK_SERVER_TIME },
  adjustments: [],
  totalAmount: 3000
};

const VISITS = [0, 1, 2, 3, 4].map((i) =>
  buildOrderVisitItem({ visitId: `visit-${i + 1}`, serviceDate: addDaysYmd(F, i) })
);

/**
 * INITIAL（當事人視角）：快照依 buildPayment 預設的 M41 可見規則——UNPAID / SUBMITTED 帶 X、VERIFIED / VOID 不帶
 * （SD-ORDER §6.3 E10）。ADMIN 頁請包 asAdminPayment（CHARGE 不論狀態皆帶 X）。
 */
const initial = (overrides: Partial<PaymentView> = {}): PaymentView =>
  buildPayment({
    paymentId: PAY_ID,
    amount: 3000,
    status: 'UNPAID',
    dueAt: TPE0(addDaysYmd(F, -1)),
    escalateAt: addMinutesIso(TPE0(F), 120),
    ...overrides
  });

const detailOf = (role: 'OWNER' | 'SITTER' | 'ADMIN', overrides: Partial<OrderDetail> = {}) =>
  buildOrderDetail({
    orderId: ORDER_ID,
    role,
    status: 'PENDING_PAYMENT',
    counterpart:
      role === 'OWNER'
        ? { userId: 'sitter-7', displayName: '測試保母' }
        : { userId: 'owner-7', displayName: '林飼主' },
    firstServiceDate: F,
    lastServiceDate: addDaysYmd(F, 4),
    baseAmount: 3000,
    quote: QUOTE,
    visits: VISITS,
    payments: [initial()],
    allowedActions: [],
    ...overrides
  });

interface OrderMockState {
  detail: OrderDetail;
  payments: PaymentView[];
  submissions: Record<string, SubmissionItem[]>;
  modification?: ModificationDetail;
}

const visitListOf = (detail: OrderDetail): VisitList =>
  buildVisitList(
    (detail.visits ?? []).map((v) =>
      buildVisitRow({ visitId: v.visitId, serviceDate: v.serviceDate, status: v.status })
    ),
    { orderId: detail.orderId, orderStatus: detail.status }
  );

/** 訂單 / 協商 / ADMIN 頁會打的 E2、E27、E19、E10、E12、F1、E18 一次接好，回應讀 state（本檔局部 helper） */
async function mockOrderApis(page: Page, s: OrderMockState) {
  await mockApi(page, 'GET', apiPath.order(ORDER_ID), () => ok(s.detail));
  await mockApi(page, 'GET', apiPath.adminOrder(ORDER_ID), () => ok(s.detail));
  await mockApi(page, 'GET', apiPath.payments(ORDER_ID), () => ok(s.payments));
  await mockApi(page, 'GET', /^\/api\/orders\/[^/]+\/payments\/[^/]+\/submissions$/, (_r, url) =>
    ok(s.submissions[url.pathname.split('/')[5]] ?? [])
  );
  await mockApi(page, 'GET', apiPath.visits(ORDER_ID), () => ok(visitListOf(s.detail)));
  await mockApi(page, 'GET', apiPath.modifications(ORDER_ID), ok([]));
  await mockApi(page, 'GET', apiPath.modification(ORDER_ID, MOD_ID), () =>
    s.modification ? ok(s.modification) : errorReply(404, 'NOT_FOUND')
  );
}

const block = (page: Page, paymentId: string) => page.getByTestId(`payment-block-${paymentId}`);
const badge = (page: Page) => page.getByTestId('order-status-badge').first();

const HINT_SITTER = '退款帳號請與飼主自行聯繫';
const HINT_OWNER = '請將退款帳號提供給保母';
const R1_ID = 'payment-refund-r1';
const R2_ID = 'payment-refund-r2';

/** MODIFICATION_REFUND（無帳號快照、無期限） */
const refundPayment = (overrides: Partial<PaymentView> = {}): PaymentView => {
  const p = buildPayment({
    paymentId: REFUND_ID,
    direction: 'REFUND',
    purpose: 'MODIFICATION_REFUND',
    amount: 1200,
    status: 'UNPAID',
    ...overrides
  });
  delete p.accountSnapshot;
  delete p.dueAt;
  return p;
};

/** O_REFUND：變更 AWAITING_REFUND、退款 UNPAID 尚無 submission（P-05 / P-05a / P-05b） */
const refundUnpaidState = (role: 'OWNER' | 'SITTER'): OrderMockState => {
  const refund = refundPayment({ allowedActions: role === 'SITTER' ? ['UPLOAD'] : [] });
  const payments = [initial({ status: 'VERIFIED', verifiedAt: MOCK_SERVER_TIME }), refund];
  return {
    detail: detailOf(role, {
      status: 'CONFIRMED',
      payments,
      openModification: { modificationId: MOD_ID, status: 'AWAITING_REFUND', initiatedBy: 'OWNER' }
    }),
    payments,
    submissions: {},
    modification: buildModificationDetail({
      modificationId: MOD_ID,
      status: 'AWAITING_REFUND',
      newTotalAmount: 1800,
      netPaid: 3000,
      diff: -1200,
      payment: {
        paymentId: REFUND_ID,
        direction: 'REFUND',
        purpose: 'MODIFICATION_REFUND',
        amount: 1200,
        status: 'UNPAID'
      }
    })
  };
};

/** P-05g：INITIAL VERIFIED + R1 MODIFICATION_REFUND VERIFIED（1 筆 ACCEPTED）+ R2 MODIFICATION_REFUND VOID（1 筆 SUBMITTED） */
const verifiedVoidState = (role: 'OWNER' | 'SITTER' | 'ADMIN'): OrderMockState => {
  const init = initial({ status: 'VERIFIED', verifiedAt: MOCK_SERVER_TIME });
  const payments = [
    role === 'ADMIN' ? asAdminPayment(init) : init,
    refundPayment({
      paymentId: R1_ID,
      amount: 600,
      status: 'VERIFIED',
      verifiedAt: MOCK_SERVER_TIME,
      currentSubmissionId: 'sub-r1'
    }),
    refundPayment({
      paymentId: R2_ID,
      amount: 600,
      status: 'VOID',
      voidedAt: MOCK_SERVER_TIME,
      currentSubmissionId: 'sub-r2'
    })
  ];
  return {
    detail: detailOf(role, { status: role === 'ADMIN' ? 'CANCELLED' : 'CONFIRMED', payments }),
    payments,
    submissions: {
      [R1_ID]: [
        buildSubmission({
          submissionId: 'sub-r1',
          status: 'ACCEPTED',
          lastFive: '54321',
          verifiedAt: MOCK_SERVER_TIME
        })
      ],
      [R2_ID]: [buildSubmission({ submissionId: 'sub-r2', lastFive: '11111' })]
    }
  };
};

/** R1、R2 容器可見後，兩容器內提示數量 0、兩句皆不出現 */
async function expectNoHint(page: Page) {
  const counts: Record<string, number> = {};
  for (const id of [R1_ID, R2_ID]) {
    const b = block(page, id);
    await expect(b).toBeVisible();
    await expect(b.getByTestId('payment-refund-account-hint')).toHaveCount(0);
    await expect(b).not.toContainText(HINT_SITTER);
    await expect(b).not.toContainText(HINT_OWNER);
    counts[id] = await b.getByTestId('payment-refund-account-hint').count();
  }
  return { hintCount: counts };
}

test.afterEach(({ page }) => assertNoUnmockedApi(page));

test.describe('TS-007 §2.1 付款頁與上傳憑證', () => {
  test('P-02：付款區塊只顯示 payment 金額、報價時收款帳號快照、付款期限', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, {
      detail: detailOf('OWNER'),
      payments: [initial({ allowedActions: ['UPLOAD'] })],
      submissions: {}
    });
    await step(
      'P-02 飼主開訂單定位 payment-block：$ 3,000、帳號 X、期限、無訂單總額、尚未上傳憑證',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        const b = block(page, PAY_ID);
        await expect(b.getByTestId('payment-amount')).toHaveText('$ 3,000');
        const snap = b.getByTestId('payment-account-snapshot');
        for (const v of Object.values(ACCOUNT_X)) await expect(snap).toContainText(v);
        await expect(snap).not.toContainText('98765432100');
        await expect(snap).not.toContainText('李大華');
        await expect(b.getByTestId('payment-due-at')).toContainText(`${addDaysYmd(F, -1)} 00:00`);
        await expect(page.getByTestId('order-total-amount')).toHaveCount(0);
        await expect(b).not.toContainText('總額');
        await expect(b).not.toContainText('差額');
        await expect(page.getByTestId('order-detail-quote-original-total')).toHaveText('$ 3,000');
        await expect(page.getByTestId('order-detail-quote-current-total')).toHaveText('$ 3,000');
        await expect(page.locator('[data-testid^="order-detail-quote-modification-"]')).toHaveCount(
          0
        );
        await expect(b.getByTestId('submission-history')).toContainText('尚未上傳憑證');
      }
    );
  });

  test('P-04：評估中尚無 payment → 不顯示付款區塊', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, {
      detail: detailOf('OWNER', {
        status: 'PENDING',
        quote: undefined,
        payments: [],
        allowedActions: ['WITHDRAW']
      }),
      payments: [],
      submissions: {}
    });
    await step('P-04 飼主開評估中訂單：無 payment-amount、無 proof-submit-btn', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(badge(page)).toHaveText('待評估');
      await expect(page.getByTestId('payment-amount')).toHaveCount(0);
      await expect(page.getByTestId('proof-submit-btn')).toHaveCount(0);
    });
  });

  test('P-05：保母退款區塊（提示 1 個保母句、無飼主句、無帳號快照與期限、免責與後五碼標籤）', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, refundUnpaidState('SITTER'));
    await step(
      'P-05 保母開訂單定位退款區塊：$ 1,200、提示「退款帳號請與飼主自行聯繫」、無快照與期限、未勾免責送出停用',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        const b = block(page, REFUND_ID);
        await expect(b).toBeVisible();
        await expect(b.getByTestId('payment-amount')).toHaveText('$ 1,200');
        const hint = b.getByTestId('payment-refund-account-hint');
        await expect(hint).toHaveCount(1);
        await expect(hint).toHaveText(HINT_SITTER);
        await expect(b).not.toContainText(HINT_OWNER);
        await expect(b.getByTestId('payment-account-snapshot')).toHaveCount(0);
        await expect(b.getByTestId('payment-due-at')).toHaveCount(0);
        await expect(b.getByTestId('submission-history')).toContainText('尚未上傳憑證');
        await expect(b.getByTestId('proof-disclaimer-checkbox').locator('..')).toHaveText(
          '我瞭解平台不代管此筆線下款項，此筆交易風險由飼主與保母雙方自行承擔'
        );
        await expect(b.getByLabel('您匯出帳戶的後五碼')).toHaveAttribute(
          'data-testid',
          'proof-last5-input'
        );
        await expect(b.getByTestId('proof-submit-btn')).toBeDisabled();
      }
    );
  });

  test('P-05a：保母協商頁只列該變更的退款 payment、提示保母句', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, refundUnpaidState('SITTER'));
    await step(
      'P-05a 保母訂單頁點開協商頁：payment-block 恰 1 個為退款、$ 1,200、提示保母句、無飼主句、送出停用',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await page.getByTestId('sitter-order-detail-btn-open-modification').click();
        await expect(page).toHaveURL(new RegExp(`/orders/${ORDER_ID}/modifications/${MOD_ID}$`));
        const b = block(page, REFUND_ID);
        await expect(b).toBeVisible();
        const blocks = page.locator('[data-testid^="payment-block-"]');
        await expect(blocks).toHaveCount(1);
        await expect(blocks.first()).toHaveAttribute('data-testid', `payment-block-${REFUND_ID}`);
        await expect(b.getByTestId('payment-amount')).toHaveText('$ 1,200');
        const hint = b.getByTestId('payment-refund-account-hint');
        await expect(hint).toHaveCount(1);
        await expect(hint).toHaveText(HINT_SITTER);
        await expect(b).not.toContainText(HINT_OWNER);
        await expect(b.getByTestId('submission-history')).toContainText('尚未上傳憑證');
        await expect(b.getByTestId('proof-submit-btn')).toBeVisible();
        await expect(b.getByTestId('proof-submit-btn')).toBeDisabled();
      }
    );
  });

  test('P-05b：飼主訂單頁與協商頁退款區塊提示飼主句、無輸入與聯絡入口、無上傳表單', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, refundUnpaidState('OWNER'));
    const expectOwnerBlock = async () => {
      const b = block(page, REFUND_ID);
      await expect(b).toBeVisible();
      const hint = b.getByTestId('payment-refund-account-hint');
      await expect(hint).toHaveCount(1);
      await expect(hint).toHaveText(HINT_OWNER);
      await expect(b).not.toContainText(HINT_SITTER);
      await expect(hint.locator('a, button, input')).toHaveCount(0);
      for (const id of [
        'payment-account-snapshot',
        'proof-disclaimer-checkbox',
        'proof-last5-input',
        'proof-file-input',
        'proof-submit-btn',
        'btn-verify-payment'
      ])
        await expect(b.getByTestId(id)).toHaveCount(0);
    };
    await step(
      'P-05b 飼主開訂單定位退款區塊：提示「請將退款帳號提供給保母」、無保母句、無輸入 / 聯絡入口、無上傳表單與確認鈕',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expectOwnerBlock();
      }
    );
    await step('P-05b 飼主點開協商頁：同一退款區塊斷言相同', page, async () => {
      await page.getByTestId('owner-order-detail-btn-open-modification').click();
      await expect(page).toHaveURL(new RegExp(`/orders/${ORDER_ID}/modifications/${MOD_ID}$`));
      await expectOwnerBlock();
    });
  });

  for (const [role, session, path] of [
    ['OWNER', 'client', '/owner/orders'],
    ['SITTER', 'sitter', '/sitter/orders']
  ] as const) {
    test(`P-05g（${role}）：退款 VERIFIED / VOID 不顯示提示；對照組 R1 UNPAID 顯示`, async ({
      page
    }) => {
      await mockDemoSession(page, session);
      const state = verifiedVoidState(role);
      await mockOrderApis(page, state);
      await step(
        `P-05g ${role} 開 CONFIRMED 訂單：R1（VERIFIED）、R2（VOID）容器皆可見、提示數量 0、兩句皆不出現`,
        page,
        async () => {
          await page.goto(`${path}/${ORDER_ID}`);
          return expectNoHint(page);
        }
      );
      await step(
        `P-05g ${role} 對照組：R1 改 UNPAID 重新載入 → R1 提示 1 個「${role === 'OWNER' ? HINT_OWNER : HINT_SITTER}」`,
        page,
        async () => {
          state.payments = state.payments.map((x) =>
            x.paymentId === R1_ID ? { ...x, status: 'UNPAID', verifiedAt: undefined } : x
          );
          state.submissions = { ...state.submissions, [R1_ID]: [] };
          await page.reload();
          const b = block(page, R1_ID);
          await expect(b).toBeVisible();
          const hint = b.getByTestId('payment-refund-account-hint');
          await expect(hint).toHaveCount(1);
          await expect(hint).toHaveText(role === 'OWNER' ? HINT_OWNER : HINT_SITTER);
          await expect(block(page, R2_ID).getByTestId('payment-refund-account-hint')).toHaveCount(
            0
          );
        }
      );
    });
  }

  test('P-05g（ADMIN）：CANCELLED 訂單退款 VERIFIED / VOID 不顯示提示', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await mockOrderApis(page, verifiedVoidState('ADMIN'));
    await step(
      'P-05g ADMIN 開訂單：R1（VERIFIED）、R2（VOID）容器皆可見、提示數量 0、兩句皆不出現',
      page,
      async () => {
        await page.goto(`/admin/orders/${ORDER_ID}`);
        await expect(page.getByTestId('admin-order-detail')).toBeVisible();
        return expectNoHint(page);
      }
    );
  });

  test('P-07：ADMIN_ADJUSTMENT 退款已確認 → 無上傳元件', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const adj = buildPayment({
      paymentId: 'payment-adj',
      direction: 'REFUND',
      purpose: 'ADMIN_ADJUSTMENT',
      method: 'ADMIN_ADJUSTMENT',
      amount: 1200,
      status: 'VERIFIED',
      verifiedAt: MOCK_SERVER_TIME,
      allowedActions: []
    });
    delete adj.accountSnapshot;
    await mockOrderApis(page, {
      detail: detailOf('SITTER', {
        status: 'COMPLETED',
        payments: [initial({ status: 'VERIFIED' }), adj]
      }),
      payments: [initial({ status: 'VERIFIED' }), adj],
      submissions: {}
    });
    await step(
      'P-07 保母開訂單定位 ADMIN_ADJUSTMENT 區塊：無 proof-file-input、proof-submit-btn',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        const b = block(page, 'payment-adj');
        await expect(b.getByTestId('payment-amount')).toHaveText('$ 1,200');
        await expect(b.getByTestId('proof-file-input')).toHaveCount(0);
        await expect(b.getByTestId('proof-submit-btn')).toHaveCount(0);
      }
    );
  });

  test('P-11：非當事人開訂單 → 「無權限操作此訂單」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockApi(page, 'GET', apiPath.order(ORDER_ID), errorReply(403, 'FORBIDDEN'));
    await step('P-11 owner2 開他人訂單：顯示「無權限操作此訂單」', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(page.getByRole('alert')).toContainText('無權限操作此訂單');
    });
  });

  test('P-17 / P-19：未勾免責停用送出；勾選後上傳 PNG，E11 恰 1 次帶 key，紀錄出現該筆', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const state: OrderMockState = {
      detail: detailOf('OWNER', { allowedActions: ['WITHDRAW'] }),
      payments: [initial({ allowedActions: ['UPLOAD'] })],
      submissions: {}
    };
    await mockOrderApis(page, state);
    const e11 = await mockApi(page, 'POST', apiPath.submissions(ORDER_ID, PAY_ID), () => {
      state.payments = [initial({ status: 'SUBMITTED', currentSubmissionId: 'sub-x' })];
      state.detail = detailOf('OWNER', { payments: state.payments });
      state.submissions = {
        [PAY_ID]: [buildSubmission({ submissionId: 'sub-x', lastFive: '12345' })]
      };
      return ok(
        {
          submissionId: 'sub-x',
          paymentId: PAY_ID,
          paymentStatus: 'SUBMITTED',
          submittedAt: MOCK_SERVER_TIME
        },
        201
      );
    });
    const b = block(page, PAY_ID);

    await step('P-19 不勾免責、填 12345、選 PNG：送出鈕停用', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await b.getByTestId('proof-last5-input').fill('12345');
      await b.getByTestId('proof-file-input').setInputFiles(PNG_2MB);
      await expect(b.getByTestId('proof-submit-btn')).toBeDisabled();
      expect(e11).toHaveLength(0);
      return { pngBytes: PNG_2MB.buffer.length };
    });

    await step(
      'P-17 勾免責送出：上傳表單消失、紀錄出現 submission-history-item（後五碼 12345）',
      page,
      async () => {
        await b.getByTestId('proof-disclaimer-checkbox').check();
        await b.getByTestId('proof-submit-btn').click();
        await expect(b.getByTestId('submission-history-item-sub-x')).toContainText('12345');
        await expect(b.getByTestId('proof-submit-btn')).toHaveCount(0);
        await expect(b.getByTestId('payment-status')).toHaveText('待核對');
        expect(e11).toHaveLength(1);
        expect(e11[0].idempotencyKey).toBeTruthy();
        expect(e11[0].contentType).toContain('multipart/form-data');
        return { e11: { status: e11[0].status, contentType: e11[0].contentType?.split(';')[0] } };
      }
    );
  });

  test('P-23：選 6 MB JPEG → 「憑證圖片需小於 5MB」且不送出 E11', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, {
      detail: detailOf('OWNER'),
      payments: [initial({ allowedActions: ['UPLOAD'] })],
      submissions: {}
    });
    const e11 = await mockApi(
      page,
      'POST',
      apiPath.submissions(ORDER_ID, PAY_ID),
      errorReply(422, 'PROOF_FILE_TOO_LARGE', { maxBytes: 5242880 })
    );
    await step(
      'P-23 勾免責、填 12345、選 6 MB JPEG 送出：顯示「憑證圖片需小於 5MB」、E11 請求數 0',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        const b = block(page, PAY_ID);
        await b.getByTestId('proof-disclaimer-checkbox').check();
        await b.getByTestId('proof-last5-input').fill('12345');
        await b.getByTestId('proof-file-input').setInputFiles(JPEG_6MB);
        const submit = b.getByTestId('proof-submit-btn');
        if (await submit.isEnabled()) await submit.click();
        await expect(b.getByText('憑證圖片需小於 5MB')).toBeVisible();
        expect(e11).toHaveLength(0);
        return { fileBytes: JPEG_6MB.buffer.length, e11Requests: e11.length };
      }
    );
  });

  test('P-38：付款期限已過上傳 → 「已超過付款期限」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, {
      detail: detailOf('OWNER'),
      payments: [initial({ allowedActions: ['UPLOAD'] })],
      submissions: {}
    });
    const dueAt = addMinutesIso(MOCK_SERVER_TIME, -1);
    const e11 = await mockApi(
      page,
      'POST',
      apiPath.submissions(ORDER_ID, PAY_ID),
      deadlinePassedReply('PAYMENT_DUE_AT', dueAt)
    );
    await step('P-38 勾免責、填 12345、選 PNG 送出：顯示「已超過付款期限」', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      const b = block(page, PAY_ID);
      await b.getByTestId('proof-disclaimer-checkbox').check();
      await b.getByTestId('proof-last5-input').fill('12345');
      await b.getByTestId('proof-file-input').setInputFiles(PNG_2MB);
      await b.getByTestId('proof-submit-btn').click();
      await expect(b.getByRole('alert')).toHaveText('已超過付款期限');
      await expect(badge(page)).toHaveText('待付款');
      expect(e11).toHaveLength(1);
    });
  });

  test('P-39：已確認訂單 INITIAL 區塊無上傳元件', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const verified = initial({ status: 'VERIFIED', verifiedAt: MOCK_SERVER_TIME });
    await mockOrderApis(page, {
      detail: detailOf('OWNER', { status: 'CONFIRMED', payments: [verified] }),
      payments: [verified],
      submissions: { [PAY_ID]: [buildSubmission({ submissionId: 'sub-x', status: 'ACCEPTED' })] }
    });
    await step(
      'P-39 開已確認訂單：INITIAL 區塊無 proof-file-input、proof-submit-btn',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        const b = block(page, PAY_ID);
        await expect(b.getByTestId('payment-status')).toHaveText('已確認');
        await expect(b.getByTestId('proof-file-input')).toHaveCount(0);
        await expect(b.getByTestId('proof-submit-btn')).toHaveCount(0);
      }
    );
  });
});

test.describe('TS-007 §2.2 收款方確認 / 駁回與憑證檢視', () => {
  const submittedState = (): OrderMockState => {
    const p = initial({
      status: 'SUBMITTED',
      currentSubmissionId: 'sub-x',
      allowedActions: ['VERIFY', 'REJECT']
    });
    return {
      detail: detailOf('SITTER', { payments: [p], allowedActions: [] }),
      payments: [p],
      submissions: { [PAY_ID]: [buildSubmission({ submissionId: 'sub-x', lastFive: '12345' })] }
    };
  };

  test('PV-02：保母點確認收款 → 付款與訂單變為已確認，E14 帶 submissionId', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const state = submittedState();
    await mockOrderApis(page, state);
    const e14 = await mockApi(page, 'POST', apiPath.verifyPayment(ORDER_ID, PAY_ID), () => {
      const p = initial({ status: 'VERIFIED', verifiedAt: MOCK_SERVER_TIME });
      state.payments = [p];
      state.detail = detailOf('SITTER', { status: 'CONFIRMED', payments: [p] });
      state.submissions = {
        [PAY_ID]: [
          buildSubmission({
            submissionId: 'sub-x',
            status: 'ACCEPTED',
            reviewedAt: MOCK_SERVER_TIME
          })
        ]
      };
      return ok({ paymentId: PAY_ID, paymentStatus: 'VERIFIED', orderStatus: 'CONFIRMED' });
    });
    await step(
      'PV-02 點 btn-verify-payment：付款「已確認」、徽章「已確認」、E14 恰 1 次',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await block(page, PAY_ID).getByTestId('btn-verify-payment').click();
        await expect(block(page, PAY_ID).getByTestId('payment-status')).toHaveText('已確認');
        await expect(badge(page)).toHaveText('已確認');
        expect(e14).toHaveLength(1);
        expect(e14[0].body).toEqual({ submissionId: 'sub-x' });
        expect(e14[0].idempotencyKey).toBeTruthy();
        return { e14Body: e14[0].body };
      }
    );
  });

  test('PV-07 / PS-16：未逾期駁回不跳確認框、紀錄顯示駁回原因', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const state = submittedState();
    await mockOrderApis(page, state);
    const e15 = await mockApi(page, 'POST', apiPath.rejectPayment(ORDER_ID, PAY_ID), () => {
      state.payments = [initial({ allowedActions: [] })];
      state.detail = detailOf('SITTER', { payments: state.payments });
      state.submissions = {
        [PAY_ID]: [
          buildSubmission({
            submissionId: 'sub-x',
            status: 'REJECTED',
            rejectReason: '金額不符',
            reviewedAt: MOCK_SERVER_TIME
          })
        ]
      };
      return ok({
        paymentId: PAY_ID,
        paymentStatus: 'UNPAID',
        submissionId: 'sub-x',
        submissionStatus: 'REJECTED'
      });
    });
    await step(
      'PV-07 點駁回（未過期限）：不出現逾期確認框，填「金額不符」送出後紀錄顯示「已駁回：金額不符」',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        const b = block(page, PAY_ID);
        await b.getByTestId('btn-reject-payment').click();
        await expect(page.getByTestId('reject-overdue-dialog')).toHaveCount(0);
        await b.getByTestId('reject-reason-input').fill('金額不符');
        await b.getByTestId('reject-submit-btn').click();
        await expect(b.getByTestId('submission-history-item-sub-x')).toContainText(
          '已駁回：金額不符'
        );
        expect(e15).toHaveLength(1);
        expect(e15[0].body).toEqual({ submissionId: 'sub-x', reason: '金額不符' });
        return { e15Body: e15[0].body };
      }
    );
    await step('PS-16 未逾期駁回：reject-overdue-dialog 數量 0（同 PV-07）', page, async () => {
      await expect(page.getByTestId('reject-overdue-dialog')).toHaveCount(0);
    });
  });

  test('PV-09：飼主重傳後紀錄依時間由新到舊（Y 待核對在上、X 已駁回在下）', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const x = buildSubmission({
      submissionId: 'sub-x',
      status: 'REJECTED',
      rejectReason: '金額不符',
      reviewedAt: MOCK_SERVER_TIME,
      submittedAt: addMinutesIso(MOCK_SERVER_TIME, -60)
    });
    const state: OrderMockState = {
      detail: detailOf('OWNER'),
      payments: [initial({ allowedActions: ['UPLOAD'] })],
      submissions: { [PAY_ID]: [x] }
    };
    await mockOrderApis(page, state);
    const e11 = await mockApi(page, 'POST', apiPath.submissions(ORDER_ID, PAY_ID), () => {
      state.payments = [initial({ status: 'SUBMITTED', currentSubmissionId: 'sub-y' })];
      state.submissions = {
        [PAY_ID]: [buildSubmission({ submissionId: 'sub-y', lastFive: '67890' }), x]
      };
      return ok(
        {
          submissionId: 'sub-y',
          paymentId: PAY_ID,
          paymentStatus: 'SUBMITTED',
          submittedAt: MOCK_SERVER_TIME
        },
        201
      );
    });
    await step('PV-09 再上傳 67890：Y（待核對）在上、X（已駁回：金額不符）在下', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      const b = block(page, PAY_ID);
      await b.getByTestId('proof-disclaimer-checkbox').check();
      await b.getByTestId('proof-last5-input').fill('67890');
      await b.getByTestId('proof-file-input').setInputFiles(PNG_2MB);
      await b.getByTestId('proof-submit-btn').click();
      const items = b.locator('[data-testid^="submission-history-item-"]');
      await expect(items).toHaveCount(2);
      await expect(items.nth(0)).toHaveAttribute('data-testid', 'submission-history-item-sub-y');
      await expect(items.nth(0)).toContainText('待核對');
      await expect(items.nth(1)).toHaveAttribute('data-testid', 'submission-history-item-sub-x');
      await expect(items.nth(1)).toContainText('已駁回：金額不符');
      expect(e11).toHaveLength(1);
    });
  });

  test('PV-12 / PV-13：補款逾期後駁回 → 確認框文案、取消不送出；確認後送出駁回', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const supp = buildPayment({
      paymentId: SUPP_ID,
      purpose: 'SUPPLEMENT',
      amount: 600,
      status: 'SUBMITTED',
      dueAt: addMinutesIso(MOCK_SERVER_TIME, -1),
      currentSubmissionId: 'sub-s',
      accountSnapshot: ACCOUNT_X,
      allowedActions: ['VERIFY', 'REJECT']
    });
    const state: OrderMockState = {
      detail: detailOf('SITTER', {
        status: 'IN_PROGRESS',
        payments: [initial({ status: 'VERIFIED' }), supp],
        openModification: {
          modificationId: MOD_ID,
          status: 'AWAITING_SUPPLEMENT',
          initiatedBy: 'OWNER'
        }
      }),
      payments: [initial({ status: 'VERIFIED' }), supp],
      submissions: { [SUPP_ID]: [buildSubmission({ submissionId: 'sub-s', lastFive: '24680' })] },
      modification: buildModificationDetail({
        modificationId: MOD_ID,
        status: 'AWAITING_SUPPLEMENT',
        newTotalAmount: 3600,
        netPaid: 3000,
        diff: 600,
        payment: {
          paymentId: SUPP_ID,
          direction: 'CHARGE',
          purpose: 'SUPPLEMENT',
          amount: 600,
          status: 'SUBMITTED'
        }
      })
    };
    await mockOrderApis(page, state);
    const e15 = await mockApi(page, 'POST', apiPath.rejectPayment(ORDER_ID, SUPP_ID), () =>
      ok({
        paymentId: SUPP_ID,
        paymentStatus: 'UNPAID',
        submissionId: 'sub-s',
        submissionStatus: 'REJECTED'
      })
    );
    const dialog = page.getByTestId('reject-overdue-dialog');
    await step(
      'PV-12 協商頁補款區塊點駁回：逾期確認框文案；點取消後關閉、未送出',
      page,
      async () => {
        await page.goto(`/orders/${ORDER_ID}/modifications/${MOD_ID}`);
        await block(page, SUPP_ID).getByTestId('btn-reject-payment').click();
        await expect(dialog).toContainText(
          '已過補款期限，駁回後新增的行程將不會生效（已減少的行程維持取消）'
        );
        await page.getByTestId('reject-overdue-dialog-btn-cancel').click();
        await expect(dialog).toHaveCount(0);
        expect(e15).toHaveLength(0);
      }
    );
    await step('PV-13 再點駁回 → 確認 → 填「未收到款項」送出：E15 恰 1 次', page, async () => {
      await block(page, SUPP_ID).getByTestId('btn-reject-payment').click();
      await page.getByTestId('reject-overdue-dialog-btn-confirm').click();
      await block(page, SUPP_ID).getByTestId('reject-reason-input').fill('未收到款項');
      await block(page, SUPP_ID).getByTestId('reject-submit-btn').click();
      await expect(block(page, SUPP_ID).getByTestId('reject-reason-input')).toHaveCount(0);
      expect(e15).toHaveLength(1);
      expect(e15[0].body).toEqual({ submissionId: 'sub-s', reason: '未收到款項' });
      return { e15Body: e15[0].body };
    });
  });

  test('PV-06 / PV-15：飼主退款區塊只有確認收到退款與爭議連結；連結進協商頁；確認後已確認', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const refund = buildPayment({
      paymentId: REFUND_ID,
      direction: 'REFUND',
      purpose: 'MODIFICATION_REFUND',
      amount: 1200,
      status: 'SUBMITTED',
      currentSubmissionId: 'sub-r',
      allowedActions: ['VERIFY']
    });
    delete refund.accountSnapshot;
    delete refund.dueAt;
    const state: OrderMockState = {
      detail: detailOf('OWNER', {
        status: 'CONFIRMED',
        payments: [initial({ status: 'VERIFIED' }), refund],
        openModification: {
          modificationId: MOD_ID,
          status: 'AWAITING_REFUND',
          initiatedBy: 'OWNER'
        }
      }),
      payments: [initial({ status: 'VERIFIED' }), refund],
      submissions: { [REFUND_ID]: [buildSubmission({ submissionId: 'sub-r', lastFive: '54321' })] },
      modification: buildModificationDetail({
        modificationId: MOD_ID,
        status: 'AWAITING_REFUND',
        newTotalAmount: 1800,
        netPaid: 3000,
        diff: -1200,
        payment: {
          paymentId: REFUND_ID,
          direction: 'REFUND',
          purpose: 'MODIFICATION_REFUND',
          amount: 1200,
          status: 'SUBMITTED'
        },
        allowedActions: ['PAYMENT_DISPUTE']
      })
    };
    await mockOrderApis(page, state);
    const e14 = await mockApi(page, 'POST', apiPath.verifyPayment(ORDER_ID, REFUND_ID), () => {
      const verified = {
        ...refund,
        status: 'VERIFIED',
        verifiedAt: MOCK_SERVER_TIME,
        allowedActions: []
      };
      state.payments = [initial({ status: 'VERIFIED' }), verified];
      state.detail = detailOf('OWNER', { status: 'CONFIRMED', payments: state.payments });
      return ok({
        paymentId: REFUND_ID,
        paymentStatus: 'VERIFIED',
        orderStatus: 'CONFIRMED',
        modification: { modificationId: MOD_ID, status: 'SETTLED' }
      });
    });
    await step('PV-15 退款區塊：只有「確認收到退款」與爭議連結、無駁回鈕', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      const b = block(page, REFUND_ID);
      await expect(b.getByTestId('btn-verify-payment')).toBeVisible();
      await expect(b.getByTestId('payment-refund-dispute-link')).toHaveText(
        '如有異議，請申報款項爭議'
      );
      await expect(b.getByTestId('btn-reject-payment')).toHaveCount(0);
    });
    await step(
      'PV-15 點爭議連結：導向協商頁且可見 modification-btn-payment-dispute',
      page,
      async () => {
        await block(page, REFUND_ID).getByTestId('payment-refund-dispute-link').click();
        await expect(page).toHaveURL(new RegExp(`/orders/${ORDER_ID}/modifications/${MOD_ID}$`));
        await expect(page.getByTestId('modification-btn-payment-dispute')).toBeVisible();
      }
    );
    await step('PV-06 回訂單點「確認收到退款」：退款已確認、主狀態仍已確認', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await block(page, REFUND_ID).getByTestId('btn-verify-payment').click();
      await expect(block(page, REFUND_ID).getByTestId('payment-status')).toHaveText('已確認');
      await expect(badge(page)).toHaveText('已確認');
      expect(e14).toHaveLength(1);
      expect(e14[0].body).toEqual({ submissionId: 'sub-r' });
    });
  });

  test('PV-06（按鈕文字）：退款確認鈕文字為「確認收到退款」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const refund = buildPayment({
      paymentId: REFUND_ID,
      direction: 'REFUND',
      purpose: 'MODIFICATION_REFUND',
      amount: 1200,
      status: 'SUBMITTED',
      currentSubmissionId: 'sub-r',
      allowedActions: ['VERIFY']
    });
    delete refund.accountSnapshot;
    await mockOrderApis(page, {
      detail: detailOf('OWNER', {
        status: 'CONFIRMED',
        payments: [initial({ status: 'VERIFIED' }), refund]
      }),
      payments: [initial({ status: 'VERIFIED' }), refund],
      submissions: { [REFUND_ID]: [buildSubmission({ submissionId: 'sub-r', lastFive: '54321' })] }
    });
    await step('PV-06 退款區塊 btn-verify-payment 文字「確認收到退款」', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(block(page, REFUND_ID).getByTestId('btn-verify-payment')).toHaveText(
        '確認收到退款'
      );
    });
  });

  test('PV-28：畫面過期的確認收款 → 「付款狀態已變更，請重新整理」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderApis(page, submittedState());
    const e14 = await mockApi(
      page,
      'POST',
      apiPath.verifyPayment(ORDER_ID, PAY_ID),
      stateConflictReply('PAYMENT_STATE_CONFLICT', 'SUBMITTED')
    );
    await step(
      'PV-28 停在 X 時點確認收款：E14 body submissionId=X → 提示重新整理',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await block(page, PAY_ID).getByTestId('btn-verify-payment').click();
        await expect(block(page, PAY_ID).getByRole('alert')).toHaveText(
          '付款狀態已變更，請重新整理'
        );
        expect(e14).toHaveLength(1);
        expect(e14[0].body).toEqual({ submissionId: 'sub-x' });
      }
    );
  });

  test('PV-31：點檢視憑證 → 以 E13 簽名網址載入圖片', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const p = initial({ status: 'SUBMITTED', currentSubmissionId: 'sub-y' });
    await mockOrderApis(page, {
      detail: detailOf('OWNER', { payments: [p] }),
      payments: [p],
      submissions: { [PAY_ID]: [buildSubmission({ submissionId: 'sub-y', lastFive: '67890' })] }
    });
    const e13 = await mockProofUrl(page, ORDER_ID, PAY_ID, 'sub-y');
    await step(
      'PV-31 點 submission-history-image-{Y} 的檢視憑證：圖片載入完成（naturalWidth > 0）',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        const holder = page.getByTestId('submission-history-image-sub-y');
        await holder.getByRole('button', { name: '檢視憑證' }).click();
        const img = holder.locator('img');
        await expect(img).toBeVisible();
        await expect
          .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth))
          .toBeGreaterThan(0);
        const src = await img.getAttribute('src');
        expect(src).toContain('storage.googleapis.com');
        expect(src).toContain('X-Goog-Expires=300');
        expect(e13).toHaveLength(1);
        return {
          host: new URL(src!).host,
          expires: new URL(src!).searchParams.get('X-Goog-Expires')
        };
      }
    );
  });
});

test.describe('TS-007 §2.2 / §2.3 ADMIN 畫面', () => {
  const escalatedState = (allowed: OrderDetail['allowedActions']): OrderMockState => {
    const p = initial({ status: 'SUBMITTED', currentSubmissionId: 'sub-x' });
    return {
      detail: detailOf('ADMIN', {
        payments: [p],
        allowedActions: allowed,
        adminTasks: [
          {
            taskId: 'task-7',
            type: 'INITIAL_PAYMENT_UNVERIFIED',
            status: 'OPEN',
            createdAt: MOCK_SERVER_TIME
          }
        ]
      }),
      payments: [p],
      submissions: { [PAY_ID]: [buildSubmission({ submissionId: 'sub-x', lastFive: '12345' })] }
    };
  };

  test('PV-34 / PS-22 / PS-30 / PS-23：ADMIN 唯讀帳號快照與憑證、無確認收款；作廢後飼主看到已作廢', async ({
    page
  }) => {
    await mockDemoSession(page, 'admin');
    const state = escalatedState(['VOID_INITIAL_PAYMENT']);
    await mockOrderApis(page, state);
    await mockProofUrl(page, ORDER_ID, PAY_ID, 'sub-x');
    const e16 = await mockApi(page, 'POST', apiPath.adminVoid(ORDER_ID, PAY_ID), () => {
      const voided = asAdminPayment(initial({ status: 'VOID', voidedAt: MOCK_SERVER_TIME }));
      state.payments = [voided];
      state.submissions = { [PAY_ID]: [buildSubmission({ submissionId: 'sub-x', voided: true })] };
      state.detail = detailOf('ADMIN', {
        status: 'CANCELLED',
        payments: [voided],
        cancellation: { cancelledBy: 'ADMIN', reasonCode: 'ADMIN_VOIDED', reason: '雙方說法不一致' }
      });
      return ok({
        orderId: ORDER_ID,
        status: 'CANCELLED',
        cancelledBy: 'ADMIN',
        paymentStatus: 'VOID'
      });
    });

    await step(
      'PV-34 ADMIN 開訂單：帳號快照 X 四欄、區塊內無可編輯輸入、可見憑證紀錄',
      page,
      async () => {
        await page.goto(`/admin/orders/${ORDER_ID}`);
        const b = block(page, PAY_ID);
        const snap = b.getByTestId('payment-account-snapshot');
        for (const v of Object.values(ACCOUNT_X)) await expect(snap).toContainText(v);
        await expect(snap.locator('input, textarea, select, button')).toHaveCount(0);
        await expect(b.getByTestId('submission-history')).toBeVisible();
      }
    );

    await step(
      'PS-22 / PS-30 可見憑證圖片、無 btn-verify-payment；作廢填原因確認：E16 恰 1 次',
      page,
      async () => {
        const b = block(page, PAY_ID);
        await b
          .getByTestId('submission-history-image-sub-x')
          .getByRole('button', { name: '檢視憑證' })
          .click();
        await expect(b.getByTestId('submission-history-image-sub-x').locator('img')).toBeVisible();
        await expect(page.getByTestId('btn-verify-payment')).toHaveCount(0);
        await b.getByTestId('btn-admin-void').click();
        await b.getByTestId('admin-void-input-reason').fill('雙方說法不一致');
        await b.getByTestId('admin-void-btn-confirm').click();
        await expect(badge(page)).toHaveText('已取消');
        expect(e16).toHaveLength(1);
        expect(e16[0].body).toEqual({ reason: '雙方說法不一致' });
        expect(e16[0].idempotencyKey).toBeTruthy();
        return { e16Body: e16[0].body };
      }
    );
  });

  test('PS-23：作廢後飼主頁憑證標示「已作廢」且圖片可載入', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const voided = initial({ status: 'VOID', voidedAt: MOCK_SERVER_TIME });
    await mockOrderApis(page, {
      detail: detailOf('OWNER', {
        status: 'CANCELLED',
        payments: [voided],
        cancellation: { cancelledBy: 'ADMIN', reasonCode: 'ADMIN_VOIDED', reason: '雙方說法不一致' }
      }),
      payments: [voided],
      submissions: { [PAY_ID]: [buildSubmission({ submissionId: 'sub-x', voided: true })] }
    });
    await mockProofUrl(page, ORDER_ID, PAY_ID, 'sub-x');
    await step(
      'PS-23 飼主開訂單：submission-history-item 標示「已作廢」、圖片可載入',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(page.getByTestId('submission-history-item-sub-x')).toContainText('已作廢');
        const holder = page.getByTestId('submission-history-image-sub-x');
        await holder.getByRole('button', { name: '檢視憑證' }).click();
        await expect
          .poll(() => holder.locator('img').evaluate((el) => (el as HTMLImageElement).naturalWidth))
          .toBeGreaterThan(0);
      }
    );
  });

  test('PV-35：待辦已處理後 ADMIN 唯讀頁無作廢入口', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    const verified = asAdminPayment(initial({ status: 'VERIFIED', verifiedAt: MOCK_SERVER_TIME }));
    await mockOrderApis(page, {
      detail: detailOf('ADMIN', {
        status: 'CONFIRMED',
        payments: [verified],
        allowedActions: [],
        adminTasks: [
          {
            taskId: 'task-7',
            type: 'INITIAL_PAYMENT_UNVERIFIED',
            status: 'RESOLVED',
            resolution: 'SITTER_VERIFIED',
            createdAt: MOCK_SERVER_TIME
          }
        ]
      }),
      payments: [verified],
      submissions: { [PAY_ID]: [buildSubmission({ submissionId: 'sub-x', status: 'ACCEPTED' })] }
    });
    await step(
      'PV-35 ADMIN 開已處理訂單（INITIAL VERIFIED）：快照四欄、憑證紀錄可見、btn-admin-void 數量 0',
      page,
      async () => {
        await page.goto(`/admin/orders/${ORDER_ID}`);
        const snap = await expectSnapshotFour(block(page, PAY_ID));
        await expect(page.getByTestId('submission-history')).toBeVisible();
        await expect(page.getByTestId('btn-admin-void')).toHaveCount(0);
        return snap;
      }
    );
  });

  test('PV-36：ADMIN 讀取範圍外訂單 → 「無權限檢視此訂單」', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await mockApi(page, 'GET', apiPath.adminOrder(ORDER_ID), errorReply(403, 'FORBIDDEN'));
    await step('PV-36 ADMIN 開從未有待辦的訂單：顯示「無權限檢視此訂單」', page, async () => {
      await page.goto(`/admin/orders/${ORDER_ID}`);
      await expect(page.getByRole('alert')).toContainText('無權限檢視此訂單');
    });
  });

  test('PS-17：ADMIN 待辦列表可見該訂單的升級待辦', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await mockApi(
      page,
      'GET',
      apiPath.adminTasks(),
      ok({
        content: [
          {
            taskId: 'task-7',
            type: 'INITIAL_PAYMENT_UNVERIFIED',
            orderId: ORDER_ID,
            paymentId: PAY_ID,
            status: 'OPEN',
            createdAt: MOCK_SERVER_TIME
          }
        ],
        page: 0,
        size: 20,
        totalElements: 1
      })
    );
    await step('PS-17 ADMIN 開 /admin/tasks：可見 admin-task-item-{taskId}', page, async () => {
      await page.goto('/admin/tasks');
      await expect(page.getByTestId('admin-task-item-task-7')).toContainText(
        ORDER_ID.slice(0, 8).toUpperCase()
      );
    });
  });

  test('PS-26：待辦已處理後在舊畫面作廢 → 「此待辦已處理，無法作廢」', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await mockOrderApis(page, escalatedState(['VOID_INITIAL_PAYMENT']));
    await mockApi(page, 'POST', apiPath.adminVoid(ORDER_ID, PAY_ID), errorReply(403, 'FORBIDDEN'));
    await step(
      'PS-26 舊畫面點作廢 → 填原因確認：顯示「此待辦已處理，無法作廢」',
      page,
      async () => {
        await page.goto(`/admin/orders/${ORDER_ID}`);
        const b = block(page, PAY_ID);
        await b.getByTestId('btn-admin-void').click();
        await b.getByTestId('admin-void-input-reason').fill('雙方說法不一致');
        await b.getByTestId('admin-void-btn-confirm').click();
        await expect(b.getByRole('alert')).toHaveText('此待辦已處理，無法作廢');
      }
    );
  });
});

test.describe('TS-007 §2.3 付款期限與逾期畫面', () => {
  test('PS-01：一般單付款期限 = 首日前一天 00:00', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderApis(page, {
      detail: detailOf('OWNER'),
      payments: [initial({ allowedActions: ['UPLOAD'] })],
      submissions: {}
    });
    await step('PS-01 開訂單：payment-due-at「請於 {F − 1} 00:00 前完成付款」', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(page.getByTestId('payment-due-at')).toHaveText(
        `請於 ${addDaysYmd(F, -1)} 00:00 前完成付款`
      );
      return { dueAt: initial().dueAt };
    });
  });

  test('PS-02：緊急單付款期限 = dueAt 的台北時間', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const dueAt = addMinutesIso(MOCK_SERVER_TIME, 120); // quotedAt + 2h > 明天 00:00 − 24h
    await mockOrderApis(page, {
      detail: detailOf('OWNER', { firstServiceDate: D(1), lastServiceDate: D(1) }),
      payments: [initial({ amount: 600, dueAt, allowedActions: ['UPLOAD'] })],
      submissions: {}
    });
    await step('PS-02 開緊急單：payment-due-at 為 dueAt 台北時間（今天 12:00）', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(page.getByTestId('payment-due-at')).toHaveText(`請於 ${D(0)} 12:00 前完成付款`);
      return { dueAt };
    });
  });

  test('PS-09：首次付款逾期取消 → 徽章「已取消」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const voided = initial({ status: 'VOID', voidedAt: MOCK_SERVER_TIME });
    await mockOrderApis(page, {
      detail: detailOf('OWNER', {
        status: 'CANCELLED',
        payments: [voided],
        visits: VISITS.map((v) => ({ ...v, status: 'CANCELLED' })),
        cancellation: { cancelledBy: 'SYSTEM', reasonCode: 'PAYMENT_EXPIRED' }
      }),
      payments: [voided],
      submissions: {}
    });
    await step('PS-09 飼主開訂單：order-status-badge「已取消」、付款已作廢', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(badge(page)).toHaveText('已取消');
      await expect(block(page, PAY_ID).getByTestId('payment-status')).toHaveText('已作廢');
    });
  });

  test('PS-12 / PS-13：首次付款逾期後駁回 → 確認框文案、取消不送出；確認後送出駁回', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const p = initial({
      status: 'SUBMITTED',
      dueAt: addMinutesIso(MOCK_SERVER_TIME, -1),
      currentSubmissionId: 'sub-x',
      allowedActions: ['VERIFY', 'REJECT']
    });
    await mockOrderApis(page, {
      detail: detailOf('SITTER', { payments: [p] }),
      payments: [p],
      submissions: { [PAY_ID]: [buildSubmission({ submissionId: 'sub-x' })] }
    });
    const e15 = await mockApi(page, 'POST', apiPath.rejectPayment(ORDER_ID, PAY_ID), () =>
      ok({
        paymentId: PAY_ID,
        paymentStatus: 'UNPAID',
        submissionId: 'sub-x',
        submissionStatus: 'REJECTED'
      })
    );
    const dialog = page.getByTestId('reject-overdue-dialog');
    await step(
      'PS-12 點駁回：確認框「已過付款期限，駁回後訂單將被取消」；取消後關閉、未送出',
      page,
      async () => {
        await page.goto(`/sitter/orders/${ORDER_ID}`);
        await block(page, PAY_ID).getByTestId('btn-reject-payment').click();
        await expect(dialog).toContainText('已過付款期限，駁回後訂單將被取消');
        await page.getByTestId('reject-overdue-dialog-btn-cancel').click();
        await expect(dialog).toHaveCount(0);
        expect(e15).toHaveLength(0);
      }
    );
    await step('PS-13 再點駁回 → 確認 → 填「查無入帳」送出：E15 恰 1 次', page, async () => {
      await block(page, PAY_ID).getByTestId('btn-reject-payment').click();
      await page.getByTestId('reject-overdue-dialog-btn-confirm').click();
      await block(page, PAY_ID).getByTestId('reject-reason-input').fill('查無入帳');
      await block(page, PAY_ID).getByTestId('reject-submit-btn').click();
      await expect(block(page, PAY_ID).getByTestId('reject-reason-input')).toHaveCount(0);
      expect(e15).toHaveLength(1);
      expect(e15[0].body).toEqual({ submissionId: 'sub-x', reason: '查無入帳' });
    });
  });
});
