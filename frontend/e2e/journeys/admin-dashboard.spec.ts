import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import type {
  AdminTaskItem,
  MediationRequest,
  ModificationDetail,
  ModificationSummary,
  OrderDetail,
  PaymentView
} from '../../src/api/orderApi';
import { step, apiStep } from '../support/evidence';
import { addDaysYmd, taipeiDate } from '../support/orderFixtures';
import {
  bookedPeriod,
  expectApiNoSnapshot,
  expectApiSnapshot,
  expectServicePeriod,
  expectSnapshotFour,
  expectSnapshotZero,
  paymentOf
} from '../support/paymentAssertions';
import {
  type ApiResult,
  type InspectNotification,
  type JourneyParties,
  type OrderInspection,
  type TestAccount,
  type TrackedCall,
  awaitInspect,
  awaitNotification,
  awaitOrderStatus,
  bootstrapParties,
  codePoints,
  countLogs,
  countNotifications,
  DEFAULT_PAYOUT_ACCOUNT,
  expectApiError,
  expectSingleCall,
  forceVisitStatus,
  fulfillApi,
  guardTaipeiMidnight,
  inspectOrder,
  money,
  newIdempotencyKey,
  newRunId,
  openBrowserAs,
  orderApi,
  ownerSetup,
  pngUpload,
  pollUntil,
  provisionAndLogin,
  rawApi,
  runCron,
  runEmailDispatch,
  shiftOrderTime,
  shiftVisitTime,
  sitterSetup,
  tpe,
  trackApiCalls,
  unwrap
} from './helpers';

/**
 * TS-020：ADMIN 後台：待辦、訂單唯讀、作廢與爭議調解（Approved 2027-01-01，M41 回寫）。打真後端（CI = 正式站）。
 * §2.1 AN、§2.2 AT、§2.3 AO、§2.4 AV、§2.5 AM、§2.6 AR（含 §2.6.1 AR-09 ~ AR-25、AR-31 ~ AR-33，§2.6.2 AR-26 ~ AR-30）、§3 AE（共 95 步）；§2.7 AU 在 e2e/admin-dashboard-ui.spec.ts（mock）。
 * AR-15、AR-17、AR-18、AR-22 ~ AR-25、AR-30 依賴 SD-ORDER M40 前端（退款帳號提示、「（未執行）」、服務期間），M40 未部署前跑正式站必失敗。
 * AR-23 ~ AR-25、AR-31 ~ AR-33 依賴 SD-ORDER M41（E10 / E27 快照可見規則、E2 / E27 服務期間口徑、三個服務期間 testid），M41 前後端部署前跑正式站必失敗。
 *
 * - 每個 test 自己 provision 帳號與訂單（§1），可獨立重跑；清除由 cleanup-e2e-journeys 負責（§1.3 末）。
 * - ADMIN session 暫用 provisionAndLogin 密碼登入（TS §0、§5 Q-1，待 SD-IDENTITY R2）。
 * - E28 為全站清單：一律先以 API 逐頁找到目標所在頁，再在畫面以下一頁鈕逐頁翻，每次等頁碼更新（TS Q-5）。
 * - 跨身分讀寫一律 pollUntil / awaitInspect；「資料不變」比對 fingerprint（TS §0）。
 */

// ============================================================================
// 共用：帳號、造單程序（TS §1.2）
// ============================================================================

interface Parties extends JourneyParties {
  P: string;
  M1: string;
  M2: string;
  /** D = serverTime 換算的 Asia/Taipei 日期 */
  D: string;
}

const PLAN_TITLE = '到府照護';

const sitterBase = (orderAffairEmail: boolean) => ({
  tier: 'ULTIMATE' as const,
  subscriptionExpiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
  suspended: false,
  kycStatus: 'VERIFIED' as const,
  profileVisible: true,
  payoutAccount: DEFAULT_PAYOUT_ACCOUNT,
  plans: [{ key: 'P', title: PLAN_TITLE, unitPrice: 500, petTypes: ['CAT'], active: true }],
  questions: [],
  emailPreferences: { ORDER_AFFAIR: orderAffairEmail }
});

/** §1.1 ownerA（M1、M2、ORDER_AFFAIR 關）/ sitterA（ULTIMATE、方案 P 500、ORDER_AFFAIR 開）；ownerQ / sitterQ 兩者皆關 */
async function setupParties(
  request: APIRequestContext,
  opts: { owner: string; sitter: string; ownerEmail: boolean; sitterEmail: boolean }
): Promise<Parties> {
  const parties = await bootstrapParties(request, {
    runId: newRunId(),
    ownerAlias: opts.owner,
    sitterAlias: opts.sitter,
    ownerName: `飼主${opts.owner}`,
    sitterName: `保母${opts.sitter}`,
    sitter: sitterBase(opts.sitterEmail),
    owner: {
      pets: [
        { key: 'M1', name: '咪一', type: 'CAT' },
        { key: 'M2', name: '咪二', type: 'CAT' }
      ],
      emailPreferences: { ORDER_AFFAIR: opts.ownerEmail }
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

/** 同一位 ownerA 再配一位保母（sitterL / sitterU，設定同 sitterA） */
async function addSitter(request: APIRequestContext, base: Parties, alias: string) {
  const sitter = await provisionAndLogin(request, {
    alias,
    roles: ['SITTER'],
    displayName: `保母${alias}`
  });
  const setup = await sitterSetup(request, { userId: sitter.userId, ...sitterBase(true) });
  return { ...base, sitter, plans: setup.plans, P: setup.plans.P } as Parties;
}

const provisionAdmin = (request: APIRequestContext, alias: string) =>
  provisionAndLogin(request, { alias, roles: ['ADMIN'], displayName: `管理員${alias}` });

interface Order {
  orderId: string;
  initialId: string;
  initialSub: string;
  /** 依 serviceDate 排序的行程 id（V1、V2…） */
  V: string[];
  /** E1 送出的原預約首末日（PRD-009 BR-27 無有效行程時的服務期間；送單時記錄，不以當下日期重算） */
  booked: { first: string; last: string };
}

const sortedVisits = async (request: APIRequestContext, a: TestAccount, orderId: string) =>
  [...unwrap(await fulfillApi.listVisits(request, a, orderId), 'F1').visits].sort((x, y) =>
    x.serviceDate.localeCompare(y.serviceDate)
  );

/** E1（P、D+3 起連續 n 天、M1、500×n）→ E6 原價 → E11（INITIAL、12345、PNG）；回 PENDING_PAYMENT 的單 */
async function mkPendingPayment(request: APIRequestContext, p: Parties, n: number) {
  const dates = Array.from({ length: n }, (_, i) => addDaysYmd(p.D, 3 + i));
  const created = unwrap(
    await orderApi.createOrder(request, p.owner, {
      sitterId: p.sitter.userId,
      groups: [{ planId: p.P, dates, dailyCount: 1, petIds: [p.M1] }],
      expectedAmount: 500 * n
    }),
    'E1'
  );
  const orderId = created.orderId;
  await awaitOrderStatus(request, p.sitter, orderId, ['PENDING']);
  const q = unwrap(
    await orderApi.quoteOrder(request, p.sitter, orderId, { expectedAmount: 500 * n }),
    'E6'
  );
  const initialId = q.payment?.paymentId ?? '';
  await awaitOrderStatus(request, p.owner, orderId, ['PENDING_PAYMENT']);
  const sub = unwrap(
    await orderApi.submitPaymentProof(request, p.owner, orderId, initialId, {
      lastFive: '12345',
      file: pngUpload()
    }),
    'E11 INITIAL'
  );
  return {
    orderId,
    initialId,
    initialSub: sub.submissionId,
    booked: bookedPeriod([{ dates }])
  };
}

/** §1.2 MK-CONFIRMED(o, s, n) */
async function mkConfirmed(request: APIRequestContext, p: Parties, n: number): Promise<Order> {
  const o = await mkPendingPayment(request, p, n);
  unwrap(
    await orderApi.verifyPayment(request, p.sitter, o.orderId, o.initialId, o.initialSub),
    'E14'
  );
  const d = await awaitOrderStatus(request, p.owner, o.orderId, ['CONFIRMED']);
  expect(d.netPaid).toBe(500 * n);
  const visits = await sortedVisits(request, p.owner, o.orderId);
  expect(visits).toHaveLength(n);
  return { ...o, V: visits.map((v) => v.visitId) };
}

interface EscOrder {
  orderId: string;
  initialId: string;
  initialSub: string;
  taskId: string;
}

/** §1.2 MK-ESC(o, s)：E1（n=2）→ E6 → E11 → SHIFT ESCALATE_AT 使其已過 → C4 ?orderId → OPEN 待辦 */
async function mkEsc(request: APIRequestContext, p: Parties): Promise<EscOrder> {
  const o = await mkPendingPayment(request, p, 2);
  const ins = await inspectOrder(request, o.orderId);
  const esc = Date.parse(ins.payments.find((x) => x.purpose === 'INITIAL')?.escalateAt ?? '');
  const now = Date.parse(
    unwrap(await orderApi.getOrderDetail(request, p.owner, o.orderId), 'E2').serverTime
  );
  const minutes = -(Math.max(0, Math.ceil((esc - now) / 60_000)) + 1);
  unwrap(
    await shiftOrderTime(request, o.orderId, {
      target: 'ESCALATE_AT',
      paymentId: o.initialId,
      minutes
    }),
    'SHIFT ESCALATE_AT'
  );
  unwrap(await runCron(request, 'C4', o.orderId), 'C4');
  const after = await awaitInspect(request, o.orderId, (i) =>
    i.adminTasks.some((t) => t.type === 'INITIAL_PAYMENT_UNVERIFIED' && t.status === 'OPEN')
  );
  expect(after.status).toBe('PENDING_PAYMENT');
  expect(after.payments.find((x) => x.paymentId === o.initialId)?.status).toBe('SUBMITTED');
  return { ...o, taskId: after.adminTasks[0].taskId };
}

/** §1.2 DONE+LOG(V) */
const doneLog = async (request: APIRequestContext, visitId: string) =>
  unwrap(
    await forceVisitStatus(request, visitId, { status: 'DONE', careLogSubmitted: true }),
    `FT1 DONE ${visitId}`
  );

/** §1.2 TODAY(V)：FT2 SERVICE_DATE，使 V 的 serviceDate = D（同群組一起平移） */
async function today(request: APIRequestContext, p: Parties, orderId: string, visitId: string) {
  const v = (await sortedVisits(request, p.owner, orderId)).find((x) => x.visitId === visitId);
  const days = Math.round((Date.parse(p.D) - Date.parse(v?.serviceDate ?? '')) / 86400_000);
  unwrap(
    await shiftVisitTime(request, visitId, { target: 'SERVICE_DATE', days }),
    'FT2 SERVICE_DATE'
  );
  const after = (await sortedVisits(request, p.owner, orderId)).find((x) => x.visitId === visitId);
  expect(after?.serviceDate).toBe(p.D);
}

/** §1.2 REFUND_WAIT(o, s, Vs)：s E17 減少 Vs → o E23 → AWAITING_REFUND、R UNPAID */
async function refundWait(request: APIRequestContext, p: Parties, orderId: string, vs: string[]) {
  const m = unwrap(
    await orderApi.initiateModification(request, p.sitter, orderId, {
      type: 'CHANGE',
      removeVisitIds: vs,
      reason: '測試'
    }),
    'E17'
  );
  expect(m.status).toBe('QUOTED');
  const a = unwrap(
    await orderApi.acceptModification(request, p.owner, orderId, m.modificationId),
    'E23'
  );
  expect(a.status).toBe('AWAITING_REFUND');
  expect(a.payment).toMatchObject({ direction: 'REFUND', amount: 500 * vs.length });
  return { mod: m.modificationId, R: a.payment?.paymentId ?? '' };
}

/** §1.2 DISPUTE(role, text)：E24 → DISPUTED、1 筆 MODIFICATION_PAYMENT_DISPUTE OPEN */
async function dispute(
  request: APIRequestContext,
  p: Parties,
  by: TestAccount,
  orderId: string,
  text: string
) {
  const r = unwrap(await orderApi.openPaymentDispute(request, by, orderId, text), 'E24');
  expect(r.status).toBe('DISPUTED');
  await awaitOrderStatus(request, p.owner, orderId, ['DISPUTED']);
  return r.adminTaskId;
}

interface O15Order extends Order {
  mod: string;
  R: string;
  taskId: string;
}

/** §1.3 M-O15（M-VAL / M-IDEM / T-C / M-O15' / M-L / M-U 同）：n=3 → DONE+LOG(V1) → REFUND_WAIT(V3) → DISPUTE(owner) */
async function mkO15(
  request: APIRequestContext,
  p: Parties,
  text = '保母遲未退款'
): Promise<O15Order> {
  const o = await mkConfirmed(request, p, 3);
  await doneLog(request, o.V[0]);
  const { mod, R } = await refundWait(request, p, o.orderId, [o.V[2]]);
  const taskId = await dispute(request, p, p.owner, o.orderId, text);
  return { ...o, mod, R, taskId };
}

/** §1.3 M-O13 / T-B：n=2 → DONE+LOG(V1, V2) → SVC_DISPUTE */
async function mkO13(request: APIRequestContext, p: Parties) {
  const o = await mkConfirmed(request, p, 2);
  await doneLog(request, o.V[0]);
  await doneLog(request, o.V[1]);
  await awaitOrderStatus(request, p.owner, o.orderId, ['IN_PROGRESS']);
  const r = unwrap(
    await orderApi.openServiceDispute(request, p.owner, o.orderId, '服務品質爭議'),
    'E26'
  );
  expect(r.status).toBe('DISPUTED');
  await awaitOrderStatus(request, p.owner, o.orderId, ['DISPUTED']);
  return { ...o, taskId: r.adminTaskId };
}

/** §1.3 M-O17 / M-O17N：n=4 → REFUND_WAIT(V3, V4) → DISPUTE(owner) */
async function mkO17(request: APIRequestContext, p: Parties): Promise<O15Order> {
  const o = await mkConfirmed(request, p, 4);
  const { mod, R } = await refundWait(request, p, o.orderId, [o.V[2], o.V[3]]);
  const taskId = await dispute(request, p, p.owner, o.orderId, '保母遲未退款');
  return { ...o, mod, R, taskId };
}

// ============================================================================
// 共用：資料不變、證據小工具
// ============================================================================

/** TS §0「資料不變」比對欄位 */
const fingerprint = (i: OrderInspection) => ({
  status: i.status,
  totalAmount: i.totalAmount,
  payments: i.payments.map((x) => `${x.paymentId}:${x.status}:${x.amount}`).sort(),
  adminTasks: i.adminTasks.map((t) => `${t.taskId}:${t.status}:${t.resolution ?? ''}`).sort(),
  orderLogs: i.orderLogs.length,
  notifications: i.notifications.length,
  visits: i.fulfill.visits.map((v) => `${v.visitId}:${v.status}`).sort()
});

/** 連續兩次 inspect 指紋相同才回傳（通知 AFTER_COMMIT 寫入、跨實例讀取，避免把前一步尾巴算進「不變」） */
async function stableInspect(request: APIRequestContext, orderId: string) {
  let prev = '';
  return pollUntil(
    () => inspectOrder(request, orderId),
    (i) => {
      const cur = JSON.stringify(fingerprint(i));
      const same = cur === prev;
      prev = cur;
      return same;
    }
  );
}

/** 「資料不變」：inspect 指紋 + E18 變更狀態與步驟前相同 */
async function expectUnchanged(
  request: APIRequestContext,
  owner: TestAccount,
  orderId: string,
  before: OrderInspection,
  beforeMods?: string[]
) {
  const after = await inspectOrder(request, orderId);
  expect(fingerprint(after), `${orderId} inspect 資料不變`).toEqual(fingerprint(before));
  const mods = (unwrap(await orderApi.listModifications(request, owner, orderId), 'E18') ?? []).map(
    (m) => `${m.modificationId}:${m.status}`
  );
  if (beforeMods) expect(mods, 'E18 變更不變').toEqual(beforeMods);
  return { fingerprint: fingerprint(after), modifications: mods };
}

const modStates = async (request: APIRequestContext, owner: TestAccount, orderId: string) =>
  unwrap(await orderApi.listModifications(request, owner, orderId), 'E18').map(
    (m) => `${m.modificationId}:${m.status}`
  );

const logDelta = (b: OrderInspection, a: OrderInspection, t: string) =>
  countLogs(a, t) - countLogs(b, t);

const lastLog = (i: OrderInspection, t: string) =>
  [...i.orderLogs].reverse().find((l) => l.actionType === t);

const statusAndCode = (r: ApiResult) => ({
  status: r.status,
  code: r.error?.code,
  payload: r.error?.payload
});

/** 403 / 401 回應只含錯誤格式鍵（SD-GLOBAL-SPEC §2.6），不含任何資料鍵 */
const ERROR_KEYS = ['code', 'message', 'payload', 'traceId', 'timestamp'];
const DATA_KEYS = ['status', 'payments', 'content', 'visits', 'quote', 'orderId'];
function expectErrorShapeOnly(r: ApiResult, label: string) {
  const body = JSON.parse(r.raw || '{}') as Record<string, unknown>;
  for (const k of Object.keys(body)) expect(ERROR_KEYS, `${label} 回應鍵 ${k}`).toContain(k);
  for (const k of DATA_KEYS) expect(body, `${label} 不含資料鍵 ${k}`).not.toHaveProperty(k);
  return Object.keys(body);
}

const cats = (n: number) => '貓'.repeat(n);

const sorted = (xs: unknown) => [...((xs as string[] | undefined) ?? [])].sort();

/** §1.2 ADMIN_OPEN(order)：開 /admin/orders/{order}，等 admin-order-detail 可見且 E27 回應已收到 */
async function adminOpen(page: Page, orderId: string) {
  const calls = trackApiCalls(page, 'GET', `/api/admin/orders/${orderId}`);
  await page.goto(`/admin/orders/${orderId}`);
  await expect(page.getByTestId('admin-order-detail')).toBeVisible();
  await expect(page.getByTestId('order-status-badge')).toBeVisible();
  await expect
    .poll(() => calls.some((c) => c.status === 200 && c.responseBody !== undefined))
    .toBe(true);
  const detail = calls.find((c) => c.status === 200)?.responseBody as OrderDetail;
  return { detail, calls };
}

async function responseOf<T>(call: TrackedCall): Promise<T> {
  await expect.poll(() => call.responseBody !== undefined).toBe(true);
  return call.responseBody as T;
}

/** 調解區塊填值（金額空字串 = 不登記） */
async function fillMediation(
  page: Page,
  o: { basis: string; amount?: string; refunds?: Record<string, boolean> }
) {
  for (const [paymentId, exported] of Object.entries(o.refunds ?? {})) {
    await page
      .getByTestId(`admin-mediation-refund-${paymentId}-${exported ? 'exported' : 'not-exported'}`)
      .check();
  }
  await page.getByTestId('admin-mediation-input-amount').fill(o.amount ?? '');
  await page.getByTestId('admin-mediation-input-basis').fill(o.basis);
}

/** 按「完成調解」→ 確認框出現 */
async function openMediationDialog(page: Page) {
  await expect(page.getByTestId('admin-mediation-btn-submit')).toBeEnabled();
  await page.getByTestId('admin-mediation-btn-submit').click();
  await expect(page.getByTestId('admin-mediation-confirm-dialog')).toBeVisible();
}

const OUTCOME_COMPLETED = '依目前行程，送出後訂單將結案';
const OUTCOME_CANCELLED = '依目前行程，送出後訂單將取消';
const VISIT_LABEL: Record<string, string> = {
  PENDING: '待執行',
  IN_PROGRESS: '執行中',
  DONE: '已完工',
  CANCELLED: '已取消'
};

/** UI 作廢：btn-admin-void → 原因 → 確定 */
async function uiVoid(page: Page, paymentId: string, reason: string) {
  const block = page.getByTestId(`payment-block-${paymentId}`);
  await block.getByTestId('btn-admin-void').click();
  await block.getByTestId('admin-void-input-reason').fill(reason);
  await expect(block.getByTestId('admin-void-btn-confirm')).toBeEnabled();
  await block.getByTestId('admin-void-btn-confirm').click();
}

/** 調解結果區塊內容（AR-05 / AR-07 / AR-08 共用） */
async function expectMediationBlock(
  page: Page,
  testId: string,
  m: { outcome: string; mediatedAt: string; lines: string[]; basis: string }
) {
  const block = page.getByTestId(testId);
  await expect(block).toContainText('平台調解結果');
  await expect(block).toContainText(m.outcome);
  await expect(block).toContainText(tpe(m.mediatedAt));
  for (const line of m.lines) await expect(block).toContainText(line);
  await expect(block).toContainText(m.basis);
  await expect(block.locator('button')).toHaveCount(0);
  return (await block.innerText()).replace(/\s+/g, ' ').trim();
}

// ============================================================================
// §2.6.1 調解結束的變更顯示（AC-3.6）共用斷言
// ============================================================================

const MEDIATED_LABEL = '平台調解結束';
const MEDIATED_NOTE = '已取消的行程維持取消，款項以平台調解結果為準';

const chipAttrs = (chip: Locator) =>
  chip.evaluate((el) => ({
    text: el.textContent,
    status: el.getAttribute('data-status'),
    endedReason: el.getAttribute('data-ended-reason'),
    tone: el.getAttribute('data-tone')
  }));

/** 「調解結束」狀態元素 + 說明元素（TS §2.6.1 共用斷言；不斷言 computed color） */
async function expectMediatedStatus(chip: Locator, note: Locator) {
  await expect(chip).toHaveText(MEDIATED_LABEL);
  await expect(chip).toHaveAttribute('data-status', 'REJECTED');
  await expect(chip).toHaveAttribute('data-ended-reason', 'ADMIN_MEDIATED');
  await expect(chip).toHaveAttribute('data-tone', 'neutral');
  await expect(note).toHaveCount(1);
  await expect(note).toHaveText(MEDIATED_NOTE);
  return { chip: await chipAttrs(chip), note: await note.textContent() };
}

/** 「一般拒絕」狀態元素：已拒絕、danger、無 data-ended-reason；說明元素數量 0 */
async function expectPlainRejected(chip: Locator, note: Locator) {
  await expect(chip).toHaveText('已拒絕');
  await expect(chip).toHaveAttribute('data-status', 'REJECTED');
  await expect(chip).toHaveAttribute('data-tone', 'danger');
  expect(await chip.getAttribute('data-ended-reason')).toBeNull();
  await expect(note).toHaveCount(0);
  return { chip: await chipAttrs(chip), noteCount: await note.count() };
}

/** 變更歷史區：mediated 列「調解結束」、列文字不含「已拒絕」；plain 列「一般拒絕」（AR-13 / AR-14 / AR-17 / AR-20） */
async function expectHistoryRows(page: Page, mediated: string, plain?: string) {
  const row = page.getByTestId(`modification-history-item-${mediated}`);
  await expect(row).toBeVisible();
  const mediatedRow = await expectMediatedStatus(
    page.getByTestId(`modification-history-status-${mediated}`),
    page.getByTestId(`modification-history-mediated-note-${mediated}`)
  );
  await expect(row).not.toContainText('已拒絕');
  let plainRow: Awaited<ReturnType<typeof expectPlainRejected>> | undefined;
  if (plain) {
    await expect(page.getByTestId(`modification-history-item-${plain}`)).toBeVisible();
    plainRow = await expectPlainRejected(
      page.getByTestId(`modification-history-status-${plain}`),
      page.getByTestId(`modification-history-mediated-note-${plain}`)
    );
  }
  await row.scrollIntoViewIfNeeded();
  return { mediated: mediatedRow, plain: plainRow };
}

/** 協商頁「無動作按鈕」（TS §2.6.1 共用斷言） */
const NO_ACTION_SELECTORS = [
  '[data-testid^="modification-btn-"]',
  '[data-testid="modification-input-reject-reason"]',
  '[data-testid="payment-dispute-btn-submit"]',
  '[data-testid="payment-refund-dispute-link"]',
  '[data-testid="proof-submit-btn"]',
  '[data-testid="btn-verify-payment"]',
  '[data-testid="btn-reject-payment"]'
];
async function expectNoModificationActions(page: Page) {
  const counts: Record<string, number> = {};
  for (const sel of NO_ACTION_SELECTORS) {
    await expect(page.locator(sel), `${sel} 數量 0`).toHaveCount(0);
    counts[sel] = await page.locator(sel).count();
  }
  return counts;
}

/** 頁面發出的 GET 最近一次 200 回應（E18 / E19） */
async function okResponseOf<T>(calls: TrackedCall[], label: string): Promise<T> {
  const done = () => calls.filter((c) => c.status === 200 && c.responseBody !== undefined);
  await expect.poll(() => done().length, { message: `${label} 應回 200` }).toBeGreaterThan(0);
  return done()[done().length - 1].responseBody as T;
}

/** 協商頁（AR-15 / AR-16 / AR-18 / AR-19）：點歷史列 → URL、狀態、說明、無動作按鈕、頁面 E19 回應 */
async function openModificationFromHistory(
  page: Page,
  orderId: string,
  modId: string,
  mediated: boolean
) {
  const e19 = trackApiCalls(page, 'GET', `/api/orders/${orderId}/modifications/${modId}`);
  await page.getByTestId(`modification-history-item-${modId}`).click();
  await expect(page).toHaveURL((u) => u.pathname === `/orders/${orderId}/modifications/${modId}`);
  const chip = page.getByTestId('modification-detail-status');
  const note = page.getByTestId('modification-detail-mediated-note');
  await expect(chip).toBeVisible();
  const status = mediated
    ? await expectMediatedStatus(chip, note)
    : await expectPlainRejected(chip, note);
  const buttons = await expectNoModificationActions(page);
  const res = await okResponseOf<ModificationDetail>(e19, 'E19');
  if (mediated) {
    expect(res).toMatchObject({ endedReason: 'ADMIN_MEDIATED', allowedActions: [] });
  } else {
    expect(res).not.toHaveProperty('endedReason');
  }
  await chip.scrollIntoViewIfNeeded();
  return {
    url: new URL(page.url()).pathname,
    status,
    buttons,
    e19: { status: res.status, endedReason: res.endedReason, allowedActions: res.allowedActions },
    e19Body: res
  };
}

// ============================================================================
// §2.6.1 差額加註 / 退款提示（AC-3.7、PRD-007 AC-1.2）共用斷言
// ============================================================================

const NOT_EXECUTED = '（未執行）';
const HINT_SITTER = '退款帳號請與飼主自行聯繫';
const HINT_OWNER = '請將退款帳號提供給保母';

/**
 * 協商頁金額卡：「差額加註」（mediated=true，`{diffText}（未執行）`）或「差額不加註」（`{diffText}` 且不含「（未執行）」）；
 * amounts 為卡內須出現的金額（新總額、已收淨額）
 */
async function expectDiffCard(
  page: Page,
  o: { diffText: string; mediated: boolean; amounts?: string[]; absent?: string[] }
) {
  const card = page.getByTestId('modification-detail-diff');
  await expect(card).toBeVisible();
  if (o.mediated) {
    await expect(card).toContainText(`${o.diffText}${NOT_EXECUTED}`);
  } else {
    await expect(card).toContainText(o.diffText);
    await expect(card).not.toContainText(NOT_EXECUTED);
  }
  for (const a of o.amounts ?? []) await expect(card).toContainText(a);
  for (const a of o.absent ?? []) await expect(card).not.toContainText(a);
  await card.scrollIntoViewIfNeeded();
  return (await card.innerText()).replace(/\s+/g, ' ').trim();
}

/** 「退款提示為 0」：先斷言 payment-block-{id} 可見，再斷言其內 testid 與兩種文案皆 0（區塊不可見即失敗） */
async function expectNoRefundHint(page: Page, paymentId: string) {
  const block = page.getByTestId(`payment-block-${paymentId}`);
  await expect(block).toBeVisible();
  await expect(block.getByTestId('payment-refund-account-hint')).toHaveCount(0);
  await expect(block.getByText(HINT_SITTER)).toHaveCount(0);
  await expect(block.getByText(HINT_OWNER)).toHaveCount(0);
  return {
    paymentId,
    blockVisible: await block.isVisible(),
    hintCount: await block.getByTestId('payment-refund-account-hint').count(),
    status: await block.getByTestId('payment-status').getAttribute('data-status')
  };
}

/**
 * §2.6.1「快照四欄」（ADMIN，PRD-007 AC-2.7）：payment-block-{id} 可見、其內 payment-account-snapshot 含保母
 * payoutAccount 四值；區塊內無 input、無編輯按鈕
 */
async function expectAdminSnapshotFour(page: Page, paymentId: string) {
  const block = page.getByTestId(`payment-block-${paymentId}`);
  const snap = await expectSnapshotFour(block, DEFAULT_PAYOUT_ACCOUNT);
  await expect(block.locator('input')).toHaveCount(0);
  await expect(block.getByRole('button', { name: /編輯|修改/ })).toHaveCount(0);
  await block.scrollIntoViewIfNeeded();
  return { paymentId, ...snap, inputCount: await block.locator('input').count() };
}

/** §2.6.1「快照為 0」（當事人看 CHARGE VERIFIED / VOID）：payment-block-{id} 先可見，其內快照 0、不含帳號與戶名 */
async function expectPartySnapshotZero(page: Page, paymentId: string) {
  const block = page.getByTestId(`payment-block-${paymentId}`);
  const res = await expectSnapshotZero(block, DEFAULT_PAYOUT_ACCOUNT);
  await block.scrollIntoViewIfNeeded();
  return { paymentId, ...res };
}

const payBrief = (x: PaymentView | undefined) =>
  x && {
    paymentId: x.paymentId,
    purpose: x.purpose,
    method: x.method,
    status: x.status,
    amount: x.amount
  };

/** 協商頁（AR-24 / AR-25 / AR-27 / AR-28 / AR-30）：goto 後等 modification-detail-diff 可見，回頁面 E19 回應 */
async function gotoModification(page: Page, orderId: string, modId: string) {
  const e19 = trackApiCalls(page, 'GET', `/api/orders/${orderId}/modifications/${modId}`);
  await page.goto(`/orders/${orderId}/modifications/${modId}`);
  await expect(page.getByTestId('modification-detail-status')).toBeVisible();
  await expect(page.getByTestId('modification-detail-diff')).toBeVisible();
  return okResponseOf<ModificationDetail>(e19, 'E19');
}

const modAmounts = (m: ModificationDetail) => ({
  status: m.status,
  hasEndedReason: Object.prototype.hasOwnProperty.call(m, 'endedReason'),
  endedReason: m.endedReason,
  newTotalAmount: m.newTotalAmount,
  netPaid: m.netPaid,
  diff: m.diff,
  paymentId: m.payment?.paymentId,
  allowedActions: m.allowedActions
});

const pickMod = (m: ModificationSummary | undefined) =>
  m && {
    status: m.status,
    endedReason: m.endedReason,
    hasEndedReason: Object.prototype.hasOwnProperty.call(m, 'endedReason')
  };

/** OWNER / SITTER 開頁後 /api/admin/** 回應（AN-04 / AN-05：不得有 200，若有必為 403 ROLE_MISMATCH） */
function trackAdminApi(page: Page) {
  const seen: { path: string; status: number; code?: string }[] = [];
  page.on('response', async (res) => {
    const url = new URL(res.url());
    if (!url.pathname.startsWith('/api/admin/')) return;
    const entry: { path: string; status: number; code?: string } = {
      path: url.pathname,
      status: res.status()
    };
    seen.push(entry);
    entry.code = ((await res.json().catch(() => ({}))) as { code?: string }).code;
  });
  return seen;
}

const ADMIN_NAV = [
  { id: 'admin-nav-tasks', label: '待辦', paths: ['/admin/tasks'] },
  { id: 'admin-nav-kyc', label: '實名認證審核', paths: ['/admin/kyc'] },
  { id: 'admin-nav-forbidden-keywords', label: '敏感詞庫', paths: ['/admin/forbidden-keywords'] },
  { id: 'admin-nav-subscription', label: '訂閱開通', paths: ['/admin/subscription'] },
  // P29-6 上線前 /admin/sitters 以 <Navigate replace> 過渡轉址至 /admin/trust-scores（SD-FRONTEND-SPEC §2.13）。
  // 只認轉址後網址：若接受過渡中的 /admin/sitters，goBack 會與 replace 搶時間，把回到的 /admin/tasks
  // 那筆歷史換成 /admin/trust-scores（e2e-cycle 20261227-0001 F1）。P29-6 反轉時改成 ['/admin/sitters']
  { id: 'admin-nav-sitters', label: '保母管理', paths: ['/admin/trust-scores'] }
];

/** AN-04 / AN-05：非 ADMIN 角色看不到也進不去 /admin/* */
async function expectAdminBlocked(page: Page, orderId: string) {
  const adminApi = trackAdminApi(page);
  await page.goto('/demo');
  await expect(page).toHaveURL((u) => u.pathname === '/demo');
  await expect(page.getByTestId('admin-nav')).toHaveCount(0);
  await expect(page.locator('[data-testid^="admin-nav-"]')).toHaveCount(0);
  for (const target of ['/admin/tasks', `/admin/orders/${orderId}`]) {
    await page.goto(target);
    await expect(page).toHaveURL((u) => u.pathname === '/demo');
    await expect(page.getByText('無權限')).toHaveCount(0);
    await expect(page.getByTestId('admin-order-detail')).toHaveCount(0);
    await expect(page.locator('[data-testid^="admin-task-item-"]')).toHaveCount(0);
  }
  for (const r of adminApi) {
    expect(r.status, `${r.path} 不得 200`).not.toBe(200);
    expect(r).toMatchObject({ status: 403, code: 'ROLE_MISMATCH' });
  }
  return { adminApi };
}

// ============================================================================
// E28 翻頁（TS Q-5）
// ============================================================================

const TASK_PAGE_SIZE = 20;

/** 以 API 逐頁讀完 E28（size=20），回傳全清單與 totalElements */
async function readAllTasks(request: APIRequestContext, admin: TestAccount, status: string) {
  const all: AdminTaskItem[] = [];
  const fetchPage = async (page: number) =>
    unwrap(
      await orderApi.listAdminTasks(request, admin, { status, page, size: TASK_PAGE_SIZE }),
      `E28 ${status} page ${page}`
    );
  const first = await fetchPage(0);
  const total = first.totalElements;
  all.push(...first.content);
  for (let page = 1; page * TASK_PAGE_SIZE < total; page++) {
    const r = await fetchPage(page);
    if (r.content.length === 0) break;
    all.push(...r.content);
  }
  return { all, total, totalPages: Math.max(1, Math.ceil(total / TASK_PAGE_SIZE)) };
}

const positionOf = (all: AdminTaskItem[], taskId: string) => {
  const idx = all.findIndex((t) => t.taskId === taskId);
  return { idx, page: Math.floor(idx / TASK_PAGE_SIZE), pos: idx % TASK_PAGE_SIZE };
};

const expectNonDecreasing = (all: AdminTaskItem[]) => {
  for (let i = 1; i < all.length; i++) {
    expect(
      Date.parse(all[i].createdAt),
      `E28 createdAt 非遞減 #${i}（${all[i - 1].taskId} → ${all[i].taskId}）`
    ).toBeGreaterThanOrEqual(Date.parse(all[i - 1].createdAt));
  }
};

/** 畫面翻到第 target 頁（0 起）：每次點擊後等 admin-tasks-page-indicator 變為「{page+1} / {totalPages}」再繼續 */
async function gotoTaskPage(page: Page, target: number, totalPages: number) {
  const indicator = page.getByTestId('admin-tasks-page-indicator');
  await expect(indicator).toBeVisible();
  let cur = Number(((await indicator.textContent()) ?? '1').split('/')[0].trim()) - 1;
  while (cur !== target) {
    const dir = cur < target ? 'next' : 'prev';
    await page.getByTestId(`admin-tasks-btn-${dir}-page`).click();
    cur += dir === 'next' ? 1 : -1;
    await expect(indicator).toHaveText(`${cur + 1} / ${totalPages}`);
  }
}

const taskIdsInDom = (page: Page) =>
  page
    .locator('[data-testid^="admin-task-item-"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? ''));

// ============================================================================

test.describe('TS-020 ADMIN 後台：待辦、訂單唯讀、作廢與爭議調解', { tag: '@journey' }, () => {
  test.setTimeout(600_000);

  // --------------------------------------------------------------------------
  test('§2.1 導覽 + §2.5 M-O15 調解結案主線（AN-01 ~ 05、AM-01 ~ 05、AR-01、AR-05、AO-04）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision ownerA / sitterA（§1.1）', () =>
      setupParties(request, {
        owner: 'owner',
        sitter: 'sitter',
        ownerEmail: false,
        sitterEmail: true
      })
    );
    guardTaipeiMidnight(p.serverTime);
    const admin = await apiStep('前置：provision admin（roles=[ADMIN]，TS Q-1）', () =>
      provisionAdmin(request, 'admin')
    );
    const o = await apiStep(
      '前置：M-O15（n=3 → DONE+LOG(V1) → REFUND_WAIT(V3) → DISPUTE(owner, 保母遲未退款)）',
      () => mkO15(request, p)
    );
    const [V1, V2, V3] = o.V;

    const adminPage = await openBrowserAs(browser, admin);
    const navPaths: string[] = [];
    adminPage.on('framenavigated', (f) => {
      if (f === adminPage.mainFrame()) navPaths.push(new URL(f.url()).pathname);
    });
    const e28Calls = trackApiCalls(adminPage, 'GET', '/api/admin/tasks');
    await step(
      'AN-01 ADMIN goto(/) → replace 為 /admin/tasks（不經 /demo）、待處理分頁選取',
      adminPage,
      async () => {
        navPaths.length = 0;
        await adminPage.goto('/');
        await expect(adminPage).toHaveURL((u) => u.pathname === '/admin/tasks');
        await expect(adminPage.getByTestId('admin-tasks-tab-open')).toHaveAttribute(
          'aria-selected',
          'true'
        );
        await expect.poll(() => e28Calls.length).toBeGreaterThan(0);
        expect(e28Calls[0].query).toMatchObject({ status: 'OPEN', size: '20' });
        expect(navPaths).not.toContain('/demo');
        return { navPaths, e28Query: e28Calls[0].query };
      }
    );

    await step('AN-02 admin-nav 恰 5 個入口與文字；ADMIN 無 BottomNav', adminPage, async () => {
      const nav = adminPage.getByTestId('admin-nav');
      await expect(nav.locator('[data-testid^="admin-nav-"]')).toHaveCount(5);
      for (const n of ADMIN_NAV) await expect(nav.getByTestId(n.id)).toHaveText(n.label);
      await expect(adminPage.getByTestId('nav-bottom-notifications')).toHaveCount(0);
      return ADMIN_NAV.map((n) => n.label);
    });
    // 「點擊 → 落地頁」與「goBack → 待辦」拆兩個 step，各自截圖：合在同一步時截圖在 goBack 之後，
    // 只看得到 /admin/tasks（e2e-cycle 20261227-0001 證據 WRONG_STAGE）
    for (const n of ADMIN_NAV) {
      const { landed } = await step(
        `AN-02 點 ${n.id} → ${n.paths.join(' 或 ')}`,
        adminPage,
        async () => {
          await adminPage.getByTestId(n.id).click();
          await expect(adminPage).toHaveURL((u) => n.paths.includes(u.pathname));
          await expect(adminPage.getByTestId('admin-nav')).toBeVisible();
          return { landed: new URL(adminPage.url()).pathname };
        }
      );
      // 點「待辦」時已在 /admin/tasks：React Router 對同一位置以 replace 導覽，goBack 會離開後台，故不 goBack
      if (landed !== '/admin/tasks') {
        await step(`AN-02 自 ${landed} goBack → /admin/tasks`, adminPage, async () => {
          await adminPage.goBack();
          await expect(adminPage).toHaveURL((u) => u.pathname === '/admin/tasks');
          await expect(adminPage.getByTestId('admin-tasks-tab-open')).toBeVisible();
        });
      }
    }

    await step('AN-03 ADMIN_OPEN(M-O15)：同樣有 admin-nav 與 5 個入口', adminPage, async () => {
      await adminOpen(adminPage, o.orderId);
      await expect(
        adminPage.getByTestId('admin-nav').locator('[data-testid^="admin-nav-"]')
      ).toHaveCount(5);
    });

    const ownerPage = await openBrowserAs(browser, p.owner);
    await step(
      'AN-04 ownerA：/demo 無 admin-nav；直開 /admin/tasks、/admin/orders/{M-O15} 皆導回 /demo',
      ownerPage,
      () => expectAdminBlocked(ownerPage, o.orderId)
    );
    const sitterPage = await openBrowserAs(browser, p.sitter);
    await step('AN-05 sitterA：同 AN-04', sitterPage, () =>
      expectAdminBlocked(sitterPage, o.orderId)
    );

    // ---- AM-01 ~ AM-05 ----
    const T0 = (await inspectOrder(request, o.orderId)).totalAmount;
    const am01 = await step(
      'AM-01 ADMIN_OPEN(M-O15)：調解區塊可見、R UNPAID 無匯出選項、無作廢；依據空白時送出停用',
      adminPage,
      async () => {
        const { detail } = await adminOpen(adminPage, o.orderId);
        await expect(adminPage.getByTestId('admin-mediation-input-amount')).toBeVisible();
        await expect(adminPage.getByTestId('admin-mediation-input-basis')).toBeVisible();
        await expect(adminPage.getByTestId('admin-mediation-btn-submit')).toBeDisabled();
        await expect(adminPage.locator('[data-testid^="admin-mediation-refund-"]')).toHaveCount(0);
        await expect(adminPage.getByTestId('btn-admin-void')).toHaveCount(0);
        expect(detail.allowedActions).toEqual(['MEDIATE']);
        // E27 visits[] 只列有效行程（SD-ORDER §11.4），被變更取消的 V3 不在其中、畫面也無該列；
        // V3 CANCELLED 改由 INSPECT.fulfill.visits 驗（e2e-cycle 20261227-0001 F1）
        const vs = Object.fromEntries((detail.visits ?? []).map((v) => [v.visitId, v.status]));
        expect(vs).toEqual({ [V1]: 'DONE', [V2]: 'PENDING' });
        await expect(adminPage.getByTestId(`admin-order-visit-${V1}`)).toBeVisible();
        await expect(adminPage.getByTestId(`admin-order-visit-${V2}`)).toBeVisible();
        await expect(adminPage.getByTestId(`admin-order-visit-${V3}`)).toHaveCount(0);
        const ins = await inspectOrder(request, o.orderId);
        const v3 = ins.fulfill.visits.find((v) => v.visitId === V3)?.status;
        expect(v3).toBe('CANCELLED');
        return { T0, allowedActions: detail.allowedActions, visits: vs, inspectV3: v3 };
      }
    );

    const before = await stableInspect(request, o.orderId);
    const beforeMods = await modStates(request, p.owner, o.orderId);
    const e29Calls = trackApiCalls(adminPage, 'POST', `/api/admin/orders/${o.orderId}/mediation`);
    await step(
      'AM-02 填 500 與依據 → 完成調解：確認框「將結案」「調解退款 $ 500」，未送 E29',
      adminPage,
      async () => {
        await fillMediation(adminPage, { amount: '500', basis: '雙方同意退還第二天費用' });
        await openMediationDialog(adminPage);
        await expect(adminPage.getByTestId('admin-mediation-confirm-dialog-outcome')).toHaveText(
          OUTCOME_COMPLETED
        );
        await expect(adminPage.getByTestId('admin-mediation-confirm-dialog-amount')).toHaveText(
          `調解退款 ${money(500)}`
        );
        expect(e29Calls).toHaveLength(0);
        return { e29Calls: e29Calls.length };
      }
    );
    await step('AM-03 按取消：確認框關閉、金額與依據保留', adminPage, async () => {
      await adminPage.getByTestId('admin-mediation-confirm-dialog-btn-cancel').click();
      await expect(adminPage.getByTestId('admin-mediation-confirm-dialog')).toHaveCount(0);
      await expect(adminPage.getByTestId('admin-mediation-input-amount')).toHaveValue('500');
      await expect(adminPage.getByTestId('admin-mediation-input-basis')).toHaveValue(
        '雙方同意退還第二天費用'
      );
    });
    await apiStep('AM-03 無 E29；E2 仍 DISPUTED；INSPECT 資料不變', async () => {
      expect(e29Calls).toHaveLength(0);
      const d = unwrap(await orderApi.getOrderDetail(request, p.owner, o.orderId), 'E2');
      expect(d.status).toBe('DISPUTED');
      return expectUnchanged(request, p.owner, o.orderId, before, beforeMods);
    });

    await step(
      'AM-04 再按完成調解 → 確認：調解區塊消失、結果區塊「已結案」「$ 500」與依據',
      adminPage,
      async () => {
        await openMediationDialog(adminPage);
        await adminPage.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
        const result = adminPage.getByTestId('admin-order-mediation-result');
        await expect(result).toContainText('已結案');
        await expect(result).toContainText(money(500));
        await expect(result).toContainText('雙方同意退還第二天費用');
        await expect(adminPage.getByTestId('admin-mediation-btn-submit')).toHaveCount(0);
      }
    );
    const am04 = await apiStep(
      'AM-04 頁面 E29 恰 1 次、帶 key、頂層 basis + adjustment.amount=500、無終態欄位；200 COMPLETED、adjustmentPaymentIds 長度 1',
      async () => {
        const call = await expectSingleCall(e29Calls, 'E29', 200);
        expect(call.idempotencyKey).toBeTruthy();
        const body = call.requestBody as Record<string, unknown>;
        expect(body).toMatchObject({
          basis: '雙方同意退還第二天費用',
          adjustment: { amount: 500 }
        });
        for (const k of Object.keys(body)) {
          expect(['basis', 'refundDecisions', 'adjustment'], `E29 body 鍵 ${k}`).toContain(k);
        }
        const res = await responseOf<{ status: string; adjustmentPaymentIds: string[] }>(call);
        expect(res.status).toBe('COMPLETED');
        expect(res.adjustmentPaymentIds).toHaveLength(1);
        return { requestBody: body, response: res };
      }
    );

    await apiStep(
      'AM-05 INSPECT / E2 / E10 / E19 / F1：COMPLETED、總額不變、V2 取消、R VOID、ADMIN_ADJUSTMENT 500、netPaid 1000、ORDER_MEDIATED payload',
      async () => {
        const after = await awaitInspect(
          request,
          o.orderId,
          (i) =>
            countNotifications(i, 'ORDER_MEDIATED') -
              countNotifications(before, 'ORDER_MEDIATED') >=
            2
        );
        expect(after.status).toBe('COMPLETED');
        expect(after.totalAmount).toBe(am01.T0);
        const vs = Object.fromEntries(after.fulfill.visits.map((v) => [v.visitId, v.status]));
        expect(vs).toMatchObject({ [V1]: 'DONE', [V2]: 'CANCELLED' });
        const pays = unwrap(await orderApi.listPayments(request, p.owner, o.orderId), 'E10');
        expect(pays.find((x) => x.paymentId === o.R)?.status).toBe('VOID');
        const adj = pays.filter((x) => x.method === 'ADMIN_ADJUSTMENT');
        expect(adj).toHaveLength(1);
        expect(adj[0]).toMatchObject({ direction: 'REFUND', amount: 500, status: 'VERIFIED' });
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, o.orderId), 'E2');
        expect(d.netPaid).toBe(1000);
        const m = unwrap(await orderApi.getModification(request, p.owner, o.orderId, o.mod), 'E19');
        expect(m.status).toBe('REJECTED');
        expect(m.endedAt).toBeTruthy();
        expect(after.adminTasks.find((t) => t.taskId === o.taskId)).toMatchObject({
          status: 'RESOLVED',
          resolution: 'ADMIN_MEDIATED'
        });
        expect(logDelta(before, after, 'ORDER_MEDIATED')).toBe(1);
        const log = lastLog(after, 'ORDER_MEDIATED');
        expect(log?.operatorRole).toBe('ADMIN');
        expect(log?.payload).toMatchObject({
          outcome: 'COMPLETED',
          adjustmentAmount: 500,
          basis: '雙方同意退還第二天費用',
          cancelledVisitIds: [V2]
        });
        expect(log?.payload?.rejectedModificationIds).toContain(o.mod);
        expect(log?.payload?.resolvedAdminTaskIds).toContain(o.taskId);
        expect(log?.payload?.adjustmentPaymentIds).toEqual(am04.response.adjustmentPaymentIds);
        return { inspect: fingerprint(after), adjustment: adj[0], netPaid: d.netPaid, log };
      }
    );

    await apiStep(
      'AR-01 ORDER_MEDIATED 2 筆（ORDER_AFFAIR、非必寄）；C11 前 sitter PENDING；C11 後 sitter SUPPRESSED_TEST、owner SKIPPED_PREFERENCE；NT1 文案',
      async () => {
        const ins = await inspectOrder(request, o.orderId);
        const mediated = ins.notifications.filter(
          (n) => n.type === 'ORDER_MEDIATED'
        ) as (InspectNotification & { category?: string })[];
        expect(mediated).toHaveLength(2);
        expect(mediated.map((n) => n.recipientUserId).sort()).toEqual(
          [p.owner.userId, p.sitter.userId].sort()
        );
        for (const n of mediated)
          expect(n).toMatchObject({ category: 'ORDER_AFFAIR', mandatory: false });
        const sitterRow = mediated.find((n) => n.recipientUserId === p.sitter.userId);
        expect(sitterRow?.emailStatus, 'C11 前 sitterA 那筆應寄（PENDING）').toBe('PENDING');
        unwrap(await runEmailDispatch(request, { recipientUserId: p.owner.userId }), 'C11 owner');
        unwrap(await runEmailDispatch(request, { recipientUserId: p.sitter.userId }), 'C11 sitter');
        const after = await awaitInspect(request, o.orderId, (i) =>
          i.notifications
            .filter((n) => n.type === 'ORDER_MEDIATED')
            .every((n) => n.emailStatus !== 'PENDING')
        );
        const byUser = (uid: string) =>
          after.notifications.find((n) => n.type === 'ORDER_MEDIATED' && n.recipientUserId === uid);
        expect(byUser(p.sitter.userId)?.emailStatus).toBe('SUPPRESSED_TEST');
        expect(byUser(p.owner.userId)?.emailStatus).toBe('SKIPPED_PREFERENCE');
        const nOwner = await awaitNotification(request, p.owner, {
          type: 'ORDER_MEDIATED',
          role: 'OWNER',
          predicate: (n) => n.relatedOrderId === o.orderId
        });
        const nSitter = await awaitNotification(request, p.sitter, {
          type: 'ORDER_MEDIATED',
          role: 'SITTER',
          predicate: (n) => n.relatedOrderId === o.orderId
        });
        for (const n of [nOwner, nSitter]) {
          expect(n.content).toContain('平台已完成此訂單的調解，結果：已結案');
        }
        return {
          before: mediated.map((n) => ({ to: n.recipientRole, emailStatus: n.emailStatus })),
          after: [byUser(p.owner.userId)?.emailStatus, byUser(p.sitter.userId)?.emailStatus],
          nt1: [nOwner.content, nSitter.content]
        };
      }
    );

    const e2Owner = unwrap(await orderApi.getOrderDetail(request, p.owner, o.orderId), 'E2 owner');
    const lines = [money(500)];
    await step(
      'AR-05 飼主 /owner/orders/{M-O15}：調解結果區塊（已結案、時間、$ 500 無加註、依據）、無變更 / 回報 / 付款按鈕',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o.orderId}`);
        await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已結案');
        const text = await expectMediationBlock(ownerPage, 'owner-order-detail-mediation-result', {
          outcome: '已結案',
          mediatedAt: e2Owner.mediation?.mediatedAt ?? '',
          lines,
          basis: '雙方同意退還第二天費用'
        });
        expect(text).not.toContain('（已匯出退款補登）');
        for (const id of [
          'owner-order-detail-btn-modify',
          'owner-order-detail-btn-report-issue',
          'btn-verify-payment',
          'btn-reject-payment',
          'proof-submit-btn'
        ]) {
          await expect(ownerPage.getByTestId(id)).toHaveCount(0);
        }
        return { text };
      }
    );
    await step('AR-05 保母 /sitter/orders/{M-O15}：調解結果區塊內容相同', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${o.orderId}`);
      await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('已結案');
      const text = await expectMediationBlock(sitterPage, 'sitter-order-detail-mediation-result', {
        outcome: '已結案',
        mediatedAt: e2Owner.mediation?.mediatedAt ?? '',
        lines,
        basis: '雙方同意退還第二天費用'
      });
      expect(text).not.toContain('（已匯出退款補登）');
      return { text };
    });
    await apiStep('AR-05 雙方 E2 mediation 完全相同、mediatedAt = completedAt', async () => {
      const so = unwrap(await orderApi.getOrderDetail(request, p.sitter, o.orderId), 'E2 sitter');
      expect(so.mediation).toEqual(e2Owner.mediation);
      expect(e2Owner.mediation).toMatchObject({
        outcome: 'COMPLETED',
        basis: '雙方同意退還第二天費用',
        adjustments: [
          { paymentId: am04.response.adjustmentPaymentIds[0], amount: 500, source: 'MANUAL' }
        ]
      });
      expect(e2Owner.mediation?.adjustments).toHaveLength(1);
      expect(e2Owner.mediation?.mediatedAt).toBe(e2Owner.completedAt);
      return { owner: e2Owner.mediation, sitter: so.mediation, completedAt: e2Owner.completedAt };
    });

    const beforeAo04 = await stableInspect(request, o.orderId);
    await step(
      'AO-04 ADMIN_OPEN(M-O15 已 COMPLETED)：唯讀、無調解 / 作廢、調解結果可見',
      adminPage,
      async () => {
        const { detail } = await adminOpen(adminPage, o.orderId);
        await expect(adminPage.getByTestId('admin-mediation-btn-submit')).toHaveCount(0);
        await expect(adminPage.getByTestId('btn-admin-void')).toHaveCount(0);
        await expect(adminPage.getByTestId('admin-order-mediation-result')).toBeVisible();
        expect(detail.allowedActions ?? []).toEqual([]);
        return { allowedActions: detail.allowedActions ?? [] };
      }
    );
    await apiStep(
      'AO-04 E29（新 key、basis=再次調解）→ 409 ORDER_STATE_CONFLICT COMPLETED；資料不變',
      async () => {
        const r = await orderApi.adminMediate(request, admin, o.orderId, { basis: '再次調解' });
        expectApiError(r, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'COMPLETED' });
        return {
          e29: statusAndCode(r),
          unchanged: await expectUnchanged(request, p.owner, o.orderId, beforeAo04)
        };
      }
    );

    await adminPage.context().close();
    await ownerPage.context().close();
    await sitterPage.context().close();
  });

  // --------------------------------------------------------------------------
  test('§2.2 待辦清單（AT-01 ~ 07）+ AM-06 O13 入口調解（T-B 兼 M-O13）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision ownerA / sitterA', () =>
      setupParties(request, {
        owner: 'owner',
        sitter: 'sitter',
        ownerEmail: false,
        sitterEmail: true
      })
    );
    guardTaipeiMidnight(p.serverTime);
    const admin = await apiStep('前置：provision admin', () => provisionAdmin(request, 'admin'));
    const TA = await apiStep('前置：T-A = MK-ESC', () => mkEsc(request, p));
    const TB = await apiStep('前置：T-B = 同 M-O13（n=2、V1 / V2 DONE+LOG、E26）', () =>
      mkO13(request, p)
    );
    const TC = await apiStep('前置：T-C = 同 M-O15', () => mkO15(request, p));
    const TD = await apiStep('前置：T-D = MK-ESC 後 admin E16（reason=待辦清單測試）', async () => {
      const e = await mkEsc(request, p);
      unwrap(
        await orderApi.adminVoidPayment(request, admin, e.orderId, e.initialId, '待辦清單測試'),
        'E16'
      );
      await awaitInspect(request, e.orderId, (i) =>
        i.adminTasks.some((t) => t.taskId === e.taskId && t.status === 'RESOLVED')
      );
      return e;
    });
    const ids = { A: TA.taskId, B: TB.taskId, C: TC.taskId, D: TD.taskId };

    const at01 = await apiStep(
      'AT-01 E28 OPEN size=20 逐頁：T-A < T-B < T-C（頁, 位置）、createdAt 遞增、type / orderId / paymentId、無 resolution；T-D 不在 OPEN；全清單 createdAt 非遞減',
      async () => {
        const list = await pollUntil(
          () => readAllTasks(request, admin, 'OPEN'),
          (l) => [ids.A, ids.B, ids.C].every((id) => l.all.some((t) => t.taskId === id))
        );
        const pos = {
          A: positionOf(list.all, ids.A),
          B: positionOf(list.all, ids.B),
          C: positionOf(list.all, ids.C)
        };
        expect(pos.A.idx).toBeLessThan(pos.B.idx);
        expect(pos.B.idx).toBeLessThan(pos.C.idx);
        const [a, b, c] = [pos.A, pos.B, pos.C].map((x) => list.all[x.idx]);
        expect(Date.parse(a.createdAt)).toBeLessThan(Date.parse(b.createdAt));
        expect(Date.parse(b.createdAt)).toBeLessThan(Date.parse(c.createdAt));
        expect(a).toMatchObject({
          type: 'INITIAL_PAYMENT_UNVERIFIED',
          orderId: TA.orderId,
          paymentId: TA.initialId
        });
        expect(b).toMatchObject({ type: 'SERVICE_DISPUTE', orderId: TB.orderId });
        expect(c).toMatchObject({ type: 'MODIFICATION_PAYMENT_DISPUTE', orderId: TC.orderId });
        for (const t of [a, b, c]) {
          expect(t).not.toHaveProperty('resolution');
          expect(t).not.toHaveProperty('resolvedAt');
        }
        expect(list.all.some((t) => t.taskId === ids.D)).toBe(false);
        expectNonDecreasing(list.all);
        return { total: list.total, totalPages: list.totalPages, pos, rows: { a, b, c } };
      }
    );

    const adminPage = await openBrowserAs(browser, admin);
    await step(
      'AT-02 /admin/tasks 第 1 頁上一頁停用、頁碼總頁數 = ceil(total/20)；翻到目標頁：T-A < T-B < T-C、類型 / 訂單 / 建立時間；無 T-D',
      adminPage,
      async () => {
        await adminPage.goto('/admin/tasks');
        await expect(adminPage.getByTestId('admin-tasks-tab-open')).toHaveAttribute(
          'aria-selected',
          'true'
        );
        await expect(adminPage.getByTestId('admin-tasks-btn-prev-page')).toBeDisabled();
        await expect(adminPage.getByTestId('admin-tasks-page-indicator')).toHaveText(
          `1 / ${at01.totalPages}`
        );
        const seen: string[] = [];
        const targets = [
          { key: 'A' as const, label: '首次付款待核對', row: at01.rows.a },
          { key: 'B' as const, label: '服務爭議', row: at01.rows.b },
          { key: 'C' as const, label: '款項爭議', row: at01.rows.c }
        ];
        for (const pg of [...new Set(targets.map((t) => at01.pos[t.key].page))].sort(
          (x, y) => x - y
        )) {
          await gotoTaskPage(adminPage, pg, at01.totalPages);
          const dom = await taskIdsInDom(adminPage);
          for (const t of targets.filter((x) => at01.pos[x.key].page === pg)) {
            const item = adminPage.getByTestId(`admin-task-item-${ids[t.key]}`);
            await expect(item).toContainText(t.label);
            await expect(item).toContainText(tpe(t.row.createdAt));
            // TS AT-02 / SD-ORDER §9.1：顯示「訂單 {orderId 前 8 碼大寫}」；完整 orderId 由 AT-03 / AT-05 點擊後 URL 驗
            await expect(item).toContainText(`訂單 ${t.row.orderId.slice(0, 8).toUpperCase()}`);
            seen.push(`${pg}:${dom.indexOf(`admin-task-item-${ids[t.key]}`)}:${t.key}`);
          }
          await expect(adminPage.getByTestId(`admin-task-item-${ids.D}`)).toHaveCount(0);
        }
        const order = seen.map((s) => s.split(':').map((x, i) => (i < 2 ? Number(x) : x)));
        const keys = [...order]
          .sort(
            (x, y) => (x[0] as number) - (y[0] as number) || (x[1] as number) - (y[1] as number)
          )
          .map((x) => x[2]);
        expect(keys).toEqual(['A', 'B', 'C']);
        return { visited: seen };
      }
    );

    await step(
      'AT-03 點 T-B → /admin/orders/{T-B}、admin-order-detail 可見',
      adminPage,
      async () => {
        await gotoTaskPage(adminPage, at01.pos.B.page, at01.totalPages);
        const e27 = trackApiCalls(adminPage, 'GET', `/api/admin/orders/${TB.orderId}`);
        await adminPage.getByTestId(`admin-task-item-${ids.B}`).click();
        await expect(adminPage).toHaveURL((u) => u.pathname === `/admin/orders/${TB.orderId}`);
        await expect(adminPage.getByTestId('admin-order-detail')).toBeVisible();
        const call = await expectSingleCall(e27, 'E27', 200);
        const d = await responseOf<OrderDetail>(call);
        expect(d.status).toBe('DISPUTED');
        return { e27Status: call.status, orderStatus: d.status };
      }
    );

    const resolved = await apiStep(
      'AT-04 E28 RESOLVED 逐頁找 T-D：resolution=ADMIN_VOIDED、resolvedAt；createdAt 非遞減',
      async () => {
        const list = await pollUntil(
          () => readAllTasks(request, admin, 'RESOLVED'),
          (l) => l.all.some((t) => t.taskId === ids.D)
        );
        const pos = positionOf(list.all, ids.D);
        const row = list.all[pos.idx];
        expect(row).toMatchObject({
          orderId: TD.orderId,
          status: 'RESOLVED',
          resolution: 'ADMIN_VOIDED'
        });
        expect(row.resolvedAt).toBeTruthy();
        expectNonDecreasing(list.all);
        return { total: list.total, totalPages: list.totalPages, pos, row };
      }
    );
    const e28Resolved = trackApiCalls(adminPage, 'GET', '/api/admin/tasks');
    await step(
      'AT-04 回 /admin/tasks 點已處理：頁碼回「1 / N」；翻到 T-D 頁：含「首次付款待核對」「平台已作廢」，無 T-A / T-B / T-C',
      adminPage,
      async () => {
        await adminPage.goto('/admin/tasks');
        await expect(adminPage.getByTestId('admin-tasks-page-indicator')).toBeVisible();
        await adminPage.getByTestId('admin-tasks-tab-resolved').click();
        await expect(adminPage.getByTestId('admin-tasks-tab-resolved')).toHaveAttribute(
          'aria-selected',
          'true'
        );
        await expect(adminPage.getByTestId('admin-tasks-page-indicator')).toHaveText(
          `1 / ${resolved.totalPages}`
        );
        await expect.poll(() => e28Resolved.some((c) => c.query.status === 'RESOLVED')).toBe(true);
        await gotoTaskPage(adminPage, resolved.pos.page, resolved.totalPages);
        const item = adminPage.getByTestId(`admin-task-item-${ids.D}`);
        await expect(item).toContainText('首次付款待核對');
        await expect(item).toContainText('平台已作廢');
        for (const id of [ids.A, ids.B, ids.C]) {
          await expect(adminPage.getByTestId(`admin-task-item-${id}`)).toHaveCount(0);
        }
        return { e28Queries: e28Resolved.map((c) => c.query) };
      }
    );
    await step('AT-05 點 T-D → /admin/orders/{T-D}：無作廢 / 調解入口', adminPage, async () => {
      const e27 = trackApiCalls(adminPage, 'GET', `/api/admin/orders/${TD.orderId}`);
      await adminPage.getByTestId(`admin-task-item-${ids.D}`).click();
      await expect(adminPage).toHaveURL((u) => u.pathname === `/admin/orders/${TD.orderId}`);
      await expect(adminPage.getByTestId('admin-order-detail')).toBeVisible();
      await expect(adminPage.getByTestId('order-status-badge')).toHaveAttribute(
        'data-status',
        'CANCELLED'
      );
      await expect(adminPage.getByTestId('btn-admin-void')).toHaveCount(0);
      await expect(adminPage.getByTestId('admin-mediation-btn-submit')).toHaveCount(0);
      const d = await responseOf<OrderDetail>(await expectSingleCall(e27, 'E27', 200));
      expect(d.status).toBe('CANCELLED');
      expect(d.adminTasks?.find((t) => t.taskId === ids.D)?.status).toBe('RESOLVED');
      expect(d.allowedActions ?? []).toEqual([]);
      return { status: d.status, adminTasks: d.adminTasks, allowedActions: d.allowedActions ?? [] };
    });

    await apiStep('AT-06 E28 size=51 / 101 → 400 field=size max=50；size=50 → 200', async () => {
      const r51 = await orderApi.listAdminTasks(request, admin, { size: 51 });
      const r50 = await orderApi.listAdminTasks(request, admin, { size: 50 });
      const r101 = await orderApi.listAdminTasks(request, admin, { size: 101 });
      for (const r of [r51, r101])
        expectApiError(r, 400, 'VALIDATION_FAILED', { field: 'size', max: 50 });
      expect(r50.status).toBe(200);
      return { r51: statusAndCode(r51), r50: r50.status, r101: statusAndCode(r101) };
    });
    await apiStep('AT-07 E28 status=FOO / type=FOO → 400 field=status / type', async () => {
      const a = await orderApi.listAdminTasks(request, admin, { status: 'FOO' });
      const b = await orderApi.listAdminTasks(request, admin, { type: 'FOO' });
      expectApiError(a, 400, 'VALIDATION_FAILED', { field: 'status' });
      expectApiError(b, 400, 'VALIDATION_FAILED', { field: 'type' });
      return [statusAndCode(a), statusAndCode(b)];
    });

    // ---- AM-06：T-B 即 M-O13（§1.3 T-B「同 M-O13」）----
    await apiStep(
      'AM-06 前置確認 M-O13：V1 / V2 DONE、CHARGE 1000、netPaid 1000、1 筆 OPEN SERVICE_DISPUTE',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, TB.orderId), 'E2');
        expect(d.netPaid).toBe(1000);
        expect((d.visits ?? []).map((v) => v.status)).toEqual(['DONE', 'DONE']);
        const ins = await inspectOrder(request, TB.orderId);
        expect(ins.adminTasks).toEqual([
          expect.objectContaining({ type: 'SERVICE_DISPUTE', status: 'OPEN' })
        ]);
        return { netPaid: d.netPaid, adminTasks: ins.adminTasks };
      }
    );
    const beforeO13 = await stableInspect(request, TB.orderId);
    const e29 = trackApiCalls(adminPage, 'POST', `/api/admin/orders/${TB.orderId}/mediation`);
    await step(
      'AM-06 ADMIN_OPEN(M-O13)：依據「平台查證後部分退款」、300 → 確認框「將結案」「調解退款 $ 300」',
      adminPage,
      async () => {
        await adminOpen(adminPage, TB.orderId);
        await fillMediation(adminPage, { amount: '300', basis: '平台查證後部分退款' });
        await openMediationDialog(adminPage);
        await expect(adminPage.getByTestId('admin-mediation-confirm-dialog-outcome')).toHaveText(
          OUTCOME_COMPLETED
        );
        await expect(adminPage.getByTestId('admin-mediation-confirm-dialog-amount')).toHaveText(
          `調解退款 ${money(300)}`
        );
      }
    );
    await step('AM-06 確認：結果區塊「已結案」「$ 300」', adminPage, async () => {
      await adminPage.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
      const result = adminPage.getByTestId('admin-order-mediation-result');
      await expect(result).toContainText('已結案');
      await expect(result).toContainText(money(300));
    });
    await apiStep(
      'AM-06 E29 200 COMPLETED；SERVICE_DISPUTE RESOLVED（ADMIN_MEDIATED）；cancelledVisitIds=[]；ADMIN_ADJUSTMENT 300；netPaid 700',
      async () => {
        const res = await responseOf<{ status: string }>(await expectSingleCall(e29, 'E29', 200));
        expect(res.status).toBe('COMPLETED');
        const after = await awaitInspect(
          request,
          TB.orderId,
          (i) => logDelta(beforeO13, i, 'ORDER_MEDIATED') === 1
        );
        expect(after.adminTasks.find((t) => t.taskId === ids.B)).toMatchObject({
          type: 'SERVICE_DISPUTE',
          status: 'RESOLVED',
          resolution: 'ADMIN_MEDIATED'
        });
        expect(lastLog(after, 'ORDER_MEDIATED')?.payload?.cancelledVisitIds).toEqual([]);
        const pays = unwrap(await orderApi.listPayments(request, p.owner, TB.orderId), 'E10');
        const adj = pays.filter((x) => x.method === 'ADMIN_ADJUSTMENT');
        expect(adj.map((x) => [x.amount, x.status])).toEqual([[300, 'VERIFIED']]);
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, TB.orderId), 'E2');
        expect(d.netPaid).toBe(700);
        return { e29: res, adjustment: adj, netPaid: d.netPaid };
      }
    );

    await adminPage.context().close();
  });

  // --------------------------------------------------------------------------
  test('§2.3 訂單唯讀（AO-01 ~ 03、05、06）+ 已匯出退款調解（AM-10 ~ 14）+ §3 越權（AE-01 ~ 05、AE-10）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision ownerA / sitterA', () =>
      setupParties(request, {
        owner: 'owner',
        sitter: 'sitter',
        ownerEmail: false,
        sitterEmail: true
      })
    );
    guardTaipeiMidnight(p.serverTime);
    const { admin, ownerB } = await apiStep(
      '前置：provision admin、ownerB（一隻毛孩）',
      async () => {
        const ob = await provisionAndLogin(request, {
          alias: 'ownerb',
          roles: ['OWNER'],
          displayName: '飼主B'
        });
        await ownerSetup(request, {
          userId: ob.userId,
          pets: [{ key: 'X', name: '小黑', type: 'CAT' }]
        });
        return { admin: await provisionAdmin(request, 'admin'), ownerB: ob };
      }
    );
    const ref = await apiStep(
      '前置：M-REF（n=3 → DONE+LOG(V1) → REFUND_WAIT(V3) → REFUND_SUB（33333）→ DISPUTE(sitter, 飼主遲未確認退款)）',
      async () => {
        const o = await mkConfirmed(request, p, 3);
        await doneLog(request, o.V[0]);
        const { mod, R } = await refundWait(request, p, o.orderId, [o.V[2]]);
        const sub = unwrap(
          await orderApi.submitPaymentProof(request, p.sitter, o.orderId, R, {
            lastFive: '33333',
            file: pngUpload()
          }),
          'E11 R'
        );
        const taskId = await dispute(request, p, p.sitter, o.orderId, '飼主遲未確認退款');
        const pays = unwrap(await orderApi.listPayments(request, p.owner, o.orderId), 'E10');
        expect(pays.find((x) => x.paymentId === R)?.status).toBe('SUBMITTED');
        return { ...o, mod, R, subR: sub.submissionId, taskId };
      }
    );
    const [V1, V2, V3] = ref.V;
    const esc2 = await apiStep('前置：O-ESC2（AE-01 ~ 03 的 E16 目標，MK-ESC）', () =>
      mkEsc(request, p)
    );
    const conf = await apiStep('前置：O-CONF（MK-CONFIRMED n=2，從未有待辦）', () =>
      mkConfirmed(request, p, 2)
    );

    const adminPage = await openBrowserAs(browser, admin);
    const ao01 = await step(
      'AO-01 ADMIN_OPEN(M-REF)：報價、行程（V1 有日誌連結）、帳號快照、憑證紀錄（INITIAL + R）、變更、待辦、稽核紀錄 n 列',
      adminPage,
      async () => {
        const { detail } = await adminOpen(adminPage, ref.orderId);
        const view = adminPage.getByTestId('admin-order-detail');
        await expect(view.getByTestId('order-detail-quote-original-total')).toBeVisible();
        await expect(view.getByTestId('order-detail-quote-current-total')).toBeVisible();
        // E27 visits[] 只列有效行程（SD-ORDER §11.4）：明確斷言集合恰為 V1、V2，被變更取消的 V3
        // 不列、畫面無該列。不能走訪 detail.visits「回什麼驗什麼」（e2e-cycle 20261227-0347 A1 假陽性）
        expect((detail.visits ?? []).map((v) => v.visitId).sort()).toEqual([V1, V2].sort());
        for (const [id, st] of [
          [V1, 'DONE'],
          [V2, 'PENDING']
        ] as const) {
          const visit = (detail.visits ?? []).find((v) => v.visitId === id);
          expect(visit?.status).toBe(st);
          const row = view.getByTestId(`admin-order-visit-${id}`);
          await expect(row).toBeVisible();
          await expect(row).toContainText(visit?.serviceDate ?? '');
          await expect(row).toContainText(PLAN_TITLE);
          await expect(row).toContainText(VISIT_LABEL[st]);
        }
        await expect(view.getByTestId(`admin-order-visit-${V3}`)).toHaveCount(0);
        const link = view.getByTestId(`admin-order-visit-${V1}-care-log-link`);
        await expect(link).toHaveText('查看照護日誌');
        await expect(link).toHaveAttribute('href', `/orders/${ref.orderId}/visits/${V1}/care-log`);
        await expect(view.getByTestId(`admin-order-visit-${V2}-care-log-link`)).toHaveCount(0);
        await expect(
          view.getByTestId(`payment-block-${ref.initialId}`).getByTestId('payment-account-snapshot')
        ).toBeVisible();
        await expect(view.getByTestId(`submission-history-item-${ref.initialSub}`)).toBeVisible();
        await expect(view.getByTestId(`submission-history-item-${ref.subR}`)).toBeVisible();
        await expect(view.getByTestId(`modification-history-item-${ref.mod}`)).toBeVisible();
        const taskRow = view.getByTestId(`admin-order-task-${ref.taskId}`);
        await expect(taskRow).toContainText('款項爭議');
        await expect(taskRow).toContainText('待處理');
        const task = (detail.adminTasks ?? []).find((t) => t.taskId === ref.taskId);
        await expect(taskRow).toContainText(tpe(task?.createdAt ?? ''));
        const logs = detail.logs ?? [];
        await expect(
          view.getByTestId('admin-order-logs').locator('[data-testid^="admin-order-log-"]')
        ).toHaveCount(logs.length);
        for (let i = 0; i < logs.length; i++) {
          const row = view.getByTestId(`admin-order-log-${i}`);
          await expect(row).toContainText(logs[i].actionType);
          await expect(row).toContainText(tpe(logs[i].createdAt));
        }
        return { detail };
      }
    );
    await apiStep(
      'AO-01 E27：DISPUTED；INITIAL 帳號快照四欄、R 無快照；變更 AWAITING_REFUND；1 筆 OPEN 款項爭議；logs 正序含 ORDER_CREATED … PAYMENT_DISPUTE_OPENED；allowedActions=[MEDIATE]',
      async () => {
        const d = ao01.detail;
        expect(d.status).toBe('DISPUTED');
        const init = d.payments?.find((x) => x.paymentId === ref.initialId);
        expect(Object.keys(init?.accountSnapshot ?? {}).sort()).toEqual(
          ['accountName', 'accountNumber', 'bankCode', 'branch'].sort()
        );
        expect(d.payments?.find((x) => x.paymentId === ref.R)).not.toHaveProperty(
          'accountSnapshot'
        );
        expect(d.modifications?.find((m) => m.modificationId === ref.mod)?.status).toBe(
          'AWAITING_REFUND'
        );
        expect(d.adminTasks).toEqual([
          expect.objectContaining({
            taskId: ref.taskId,
            type: 'MODIFICATION_PAYMENT_DISPUTE',
            status: 'OPEN'
          })
        ]);
        const logs = d.logs ?? [];
        for (let i = 1; i < logs.length; i++) {
          expect(Date.parse(logs[i].createdAt)).toBeGreaterThanOrEqual(
            Date.parse(logs[i - 1].createdAt)
          );
        }
        const actions = logs.map((l) => l.actionType);
        expect(actions[0]).toBe('ORDER_CREATED');
        expect(actions).toContain('PAYMENT_DISPUTE_OPENED');
        expect(d.allowedActions).toEqual(['MEDIATE']);
        return { actions, allowedActions: d.allowedActions, payments: d.payments };
      }
    );
    await step(
      'AO-02 寫入元素計數：只有調解送出；無作廢、確認 / 駁回 / 上傳 / 變更；行程區無按鈕與輸入；調解區外無輸入',
      adminPage,
      async () => {
        await expect(adminPage.getByTestId('admin-mediation-btn-submit')).toBeVisible();
        for (const id of [
          'btn-admin-void',
          'btn-verify-payment',
          'btn-reject-payment',
          'reject-submit-btn',
          'proof-submit-btn',
          'owner-order-detail-btn-modify',
          'sitter-order-detail-btn-modify'
        ]) {
          await expect(adminPage.getByTestId(id)).toHaveCount(0);
        }
        await expect(adminPage.locator('[data-testid^="modification-btn-"]')).toHaveCount(0);
        const visitRows = adminPage.locator('[data-testid^="admin-order-visit-"]');
        await expect(visitRows.locator('button, input')).toHaveCount(0);
        const view = adminPage.getByTestId('admin-order-detail');
        const all = await view.locator('input, textarea').count();
        const med = await view
          .locator(
            'input[data-testid^="admin-mediation-"], textarea[data-testid^="admin-mediation-"]'
          )
          .count();
        expect(all, '調解區塊外無 input / textarea').toBe(med);
        return { inputsTotal: all, inputsInMediation: med };
      }
    );
    await step(
      'AO-03 點 V1 查看照護日誌 → /orders/{M-REF}/visits/{V1}/care-log 唯讀',
      adminPage,
      async () => {
        await adminPage.getByTestId(`admin-order-visit-${V1}-care-log-link`).click();
        await expect(adminPage).toHaveURL(
          (u) => u.pathname === `/orders/${ref.orderId}/visits/${V1}/care-log`
        );
        const view = adminPage.getByTestId('owner-care-log-view');
        await expect(view).toBeVisible();
        await expect(view.locator('input, textarea')).toHaveCount(0);
      }
    );

    // ---- AE-01 ~ AE-04（調解前）----
    const insRef = await stableInspect(request, ref.orderId);
    const insEsc2 = await stableInspect(request, esc2.orderId);
    const e16Path = `/api/admin/orders/${esc2.orderId}/payments/${esc2.initialId}/void`;
    const crossCalls = (a: TestAccount) =>
      Promise.all([
        orderApi.getAdminOrder(request, a, ref.orderId),
        orderApi.listAdminTasks(request, a),
        orderApi.adminVoidPayment(request, a, esc2.orderId, esc2.initialId, '越權'),
        orderApi.adminMediate(request, a, ref.orderId, { basis: '越權' })
      ]);
    for (const [label, who] of [
      ['AE-01 ownerA（OWNER token）', p.owner],
      ['AE-02 sitterA（SITTER token）', p.sitter]
    ] as const) {
      await apiStep(
        `${label} E27 / E28 / E16 / E29 → 皆 403 ROLE_MISMATCH、只有錯誤鍵；資料不變`,
        async () => {
          const rs = await crossCalls(who);
          const keys = rs.map((r, i) => {
            expectApiError(r, 403, 'ROLE_MISMATCH');
            return expectErrorShapeOnly(r, `#${i}`);
          });
          await expectUnchanged(request, p.owner, ref.orderId, insRef);
          await expectUnchanged(request, p.owner, esc2.orderId, insEsc2);
          return { results: rs.map(statusAndCode), keys };
        }
      );
    }
    await apiStep(
      'AE-03 無 token 呼叫 E27 / E28 / E16 / E29 → 皆 401 UNAUTHENTICATED；資料不變',
      async () => {
        const rs = await Promise.all([
          rawApi(request, undefined, 'GET', `/api/admin/orders/${ref.orderId}`),
          rawApi(request, undefined, 'GET', '/api/admin/tasks'),
          rawApi(request, undefined, 'POST', e16Path, { reason: '越權' }),
          rawApi(request, undefined, 'POST', `/api/admin/orders/${ref.orderId}/mediation`, {
            basis: '越權'
          })
        ]);
        for (const r of rs) expectApiError(r, 401, 'UNAUTHENTICATED');
        await expectUnchanged(request, p.owner, ref.orderId, insRef);
        await expectUnchanged(request, p.owner, esc2.orderId, insEsc2);
        return rs.map(statusAndCode);
      }
    );
    await apiStep('AE-04 ownerB（第三人 OWNER）E27(M-REF) → 403 ROLE_MISMATCH', async () => {
      const r = await orderApi.getAdminOrder(request, ownerB, ref.orderId);
      expectApiError(r, 403, 'ROLE_MISMATCH');
      return statusAndCode(r);
    });

    // ---- AM-10 ~ AM-14 ----
    await step(
      'AM-10 ADMIN_OPEN(M-REF)：R 的已匯出 / 未匯出選項與「退款 $ 500 是否已實際匯出？」；填依據未選時送出停用',
      adminPage,
      async () => {
        await adminOpen(adminPage, ref.orderId);
        await expect(
          adminPage.getByTestId(`admin-mediation-refund-${ref.R}-exported`)
        ).toBeVisible();
        await expect(
          adminPage.getByTestId(`admin-mediation-refund-${ref.R}-not-exported`)
        ).toBeVisible();
        await expect(adminPage.getByTestId('admin-order-detail')).toContainText(
          `退款 ${money(500)} 是否已實際匯出？`
        );
        await adminPage.getByTestId('admin-mediation-input-basis').fill('測試');
        await expect(adminPage.getByTestId('admin-mediation-btn-submit')).toBeDisabled();
      }
    );
    await apiStep(
      'AM-11 E29 refundDecisions=[] / 只列隨機 id → 皆 400 field=refundDecisions paymentIds=[R]；資料不變',
      async () => {
        const before = await stableInspect(request, ref.orderId);
        const mods = await modStates(request, p.owner, ref.orderId);
        const a = await orderApi.adminMediate(request, admin, ref.orderId, {
          basis: '測試',
          refundDecisions: []
        });
        const b = await orderApi.adminMediate(request, admin, ref.orderId, {
          basis: '測試',
          refundDecisions: [{ paymentId: newIdempotencyKey(), exported: true }]
        });
        for (const r of [a, b])
          expectApiError(r, 400, 'VALIDATION_FAILED', {
            field: 'refundDecisions',
            paymentIds: [ref.R]
          });
        const unchanged = await expectUnchanged(request, p.owner, ref.orderId, before, mods);
        const ins = await inspectOrder(request, ref.orderId);
        expect(ins.status).toBe('DISPUTED');
        expect(ins.payments.find((x) => x.paymentId === ref.R)?.status).toBe('SUBMITTED');
        expect(ins.adminTasks[0].status).toBe('OPEN');
        expect(mods).toContain(`${ref.mod}:AWAITING_REFUND`);
        return { a: statusAndCode(a), b: statusAndCode(b), unchanged };
      }
    );
    const beforeAm12 = await stableInspect(request, ref.orderId);
    const e29 = trackApiCalls(adminPage, 'POST', `/api/admin/orders/${ref.orderId}/mediation`);
    await step(
      'AM-12 選 R 已匯出、金額 1001 → 確認：admin-mediation-error「調解退款不得超過 $ 1,000」、調解區塊仍在',
      adminPage,
      async () => {
        await fillMediation(adminPage, {
          refunds: { [ref.R]: true },
          amount: '1001',
          basis: '已匯出部分退款，另補退'
        });
        await openMediationDialog(adminPage);
        await adminPage.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
        await expect(adminPage.getByTestId('admin-mediation-error')).toHaveText(
          `調解退款不得超過 ${money(1000)}`
        );
        await expect(adminPage.getByTestId('admin-mediation-btn-submit')).toBeVisible();
      }
    );
    await apiStep(
      'AM-12 頁面 E29 422 INVALID_ADJUSTMENT_AMOUNT maxAmount=1000；資料不變',
      async () => {
        const call = await expectSingleCall(e29, 'E29', 422);
        const body = await responseOf<{ code: string; payload: Record<string, unknown> }>(call);
        expect(body).toMatchObject({
          code: 'INVALID_ADJUSTMENT_AMOUNT',
          payload: { maxAmount: 1000 }
        });
        return {
          e29: body,
          unchanged: await expectUnchanged(request, p.owner, ref.orderId, beforeAm12)
        };
      }
    );
    await step(
      'AM-13 金額改 1000 → 確認：結果依序「$ 500（已匯出退款補登）」「$ 1,000」（後者無加註）',
      adminPage,
      async () => {
        await adminPage.getByTestId('admin-mediation-input-amount').fill('1000');
        await openMediationDialog(adminPage);
        await adminPage.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
        const result = adminPage.getByTestId('admin-order-mediation-result');
        await expect(result).toContainText('已結案');
        const text = await result.innerText();
        const first = text.indexOf(`${money(500)}（已匯出退款補登）`);
        const second = text.indexOf(money(1000));
        expect(first).toBeGreaterThanOrEqual(0);
        expect(second).toBeGreaterThan(first);
        expect(text).not.toContain(`${money(1000)}（已匯出退款補登）`);
        return { text };
      }
    );
    const am13 = await apiStep(
      'AM-13 E29 200 COMPLETED adjustmentPaymentIds 2（先補登後手動）；R VOID；ADMIN_ADJUSTMENT 500 / 1000；netPaid 0；E19 REJECTED；payload refundDecisions / adjustmentAmount',
      async () => {
        await expect.poll(() => e29.length).toBe(2);
        expect(e29[1].status).toBe(200);
        const res = await responseOf<{ status: string; adjustmentPaymentIds: string[] }>(e29[1]);
        expect(res.status).toBe('COMPLETED');
        expect(res.adjustmentPaymentIds).toHaveLength(2);
        const pays = unwrap(await orderApi.listPayments(request, p.owner, ref.orderId), 'E10');
        expect(pays.find((x) => x.paymentId === ref.R)?.status).toBe('VOID');
        const byId = new Map(pays.map((x) => [x.paymentId, x]));
        expect(
          res.adjustmentPaymentIds.map((id) => [
            byId.get(id)?.method,
            byId.get(id)?.amount,
            byId.get(id)?.status
          ])
        ).toEqual([
          ['ADMIN_ADJUSTMENT', 500, 'VERIFIED'],
          ['ADMIN_ADJUSTMENT', 1000, 'VERIFIED']
        ]);
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, ref.orderId), 'E2');
        expect(d.netPaid).toBe(0);
        expect(
          unwrap(await orderApi.getModification(request, p.owner, ref.orderId, ref.mod), 'E19')
            .status
        ).toBe('REJECTED');
        const after = await awaitInspect(
          request,
          ref.orderId,
          (i) => countLogs(i, 'ORDER_MEDIATED') === 1
        );
        expect(lastLog(after, 'ORDER_MEDIATED')?.payload).toMatchObject({
          refundDecisions: [{ paymentId: ref.R, exported: true }],
          adjustmentAmount: 1000
        });
        return { e29: res, netPaid: d.netPaid };
      }
    );
    const ownerPage = await openBrowserAs(browser, p.owner);
    await step(
      'AM-14 飼主 /owner/orders/{M-REF}：調解結果依序「$ 500（已匯出退款補登）」「$ 1,000」',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${ref.orderId}`);
        const block = ownerPage.getByTestId('owner-order-detail-mediation-result');
        await expect(block).toContainText('平台調解結果');
        const text = await block.innerText();
        const first = text.indexOf(`${money(500)}（已匯出退款補登）`);
        expect(first).toBeGreaterThanOrEqual(0);
        expect(text.indexOf(money(1000))).toBeGreaterThan(first);
        return { text };
      }
    );
    await apiStep(
      'AM-14 E2 mediation.adjustments 依序 EXPORTED_REFUND 500、MANUAL 1000，paymentId 與 AM-13 同序',
      async () => {
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, ref.orderId), 'E2');
        expect(d.mediation?.adjustments).toEqual([
          { paymentId: am13.e29.adjustmentPaymentIds[0], amount: 500, source: 'EXPORTED_REFUND' },
          { paymentId: am13.e29.adjustmentPaymentIds[1], amount: 1000, source: 'MANUAL' }
        ]);
        return d.mediation;
      }
    );
    await apiStep(
      'AE-10 M-REF 已 COMPLETED：新 key E29 含 refundDecisions → 409 ORDER_STATE_CONFLICT COMPLETED；ADMIN_ADJUSTMENT 仍 2 筆',
      async () => {
        const r = await orderApi.adminMediate(request, admin, ref.orderId, {
          basis: '再次調解',
          refundDecisions: [{ paymentId: ref.R, exported: true }]
        });
        expectApiError(r, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'COMPLETED' });
        const pays = unwrap(await orderApi.listPayments(request, p.owner, ref.orderId), 'E10');
        expect(pays.filter((x) => x.method === 'ADMIN_ADJUSTMENT')).toHaveLength(2);
        return statusAndCode(r);
      }
    );

    // ---- AO-05 / AE-05 / AO-06 ----
    const insConf = await stableInspect(request, conf.orderId);
    await step(
      'AO-05 開 /admin/orders/{O-CONF}（從未有待辦）：admin-order-error「無權限檢視此訂單」、無重試、不渲染訂單區塊',
      adminPage,
      async () => {
        expect(insConf.adminTasks).toEqual([]);
        await adminPage.goto(`/admin/orders/${conf.orderId}`);
        const err = adminPage.getByTestId('admin-order-error');
        await expect(err).toContainText('無權限檢視此訂單');
        await expect(err.locator('button')).toHaveCount(0);
        for (const sel of [
          '[data-testid="admin-order-detail"]',
          '[data-testid^="admin-order-visit-"]',
          '[data-testid="payment-account-snapshot"]',
          '[data-testid="submission-history"]',
          '[data-testid="admin-order-logs"]'
        ]) {
          await expect(adminPage.locator(sel)).toHaveCount(0);
        }
      }
    );
    await apiStep(
      'AO-05 E27 403 FORBIDDEN 無資料鍵；E29 {} 與 {basis} 皆 403 FORBIDDEN；O-CONF 不變、仍 CONFIRMED',
      async () => {
        const r = await orderApi.getAdminOrder(request, admin, conf.orderId);
        expectApiError(r, 403, 'FORBIDDEN');
        const keys = expectErrorShapeOnly(r, 'E27');
        const e0 = await orderApi.adminMediate(
          request,
          admin,
          conf.orderId,
          {} as MediationRequest
        );
        const e1 = await orderApi.adminMediate(request, admin, conf.orderId, { basis: '測試' });
        for (const x of [e0, e1]) expectApiError(x, 403, 'FORBIDDEN');
        const unchanged = await expectUnchanged(request, p.owner, conf.orderId, insConf);
        expect(unchanged.fingerprint.status).toBe('CONFIRMED');
        return {
          e27: statusAndCode(r),
          keys,
          e29Empty: statusAndCode(e0),
          e29Basis: statusAndCode(e1)
        };
      }
    );
    await apiStep(
      'AE-05 admin E16（O-CONF 的 VERIFIED INITIAL、從未有待辦）→ 403 FORBIDDEN；O-CONF 不變',
      async () => {
        const r = await orderApi.adminVoidPayment(
          request,
          admin,
          conf.orderId,
          conf.initialId,
          '範圍外'
        );
        expectApiError(r, 403, 'FORBIDDEN');
        return {
          e16: statusAndCode(r),
          unchanged: await expectUnchanged(request, p.owner, conf.orderId, insConf)
        };
      }
    );
    const randomId = newIdempotencyKey();
    await step(
      'AO-06 開 /admin/orders/{隨機 UUID}：admin-order-error「找不到此訂單」、無重試、無 admin-order-detail',
      adminPage,
      async () => {
        await adminPage.goto(`/admin/orders/${randomId}`);
        const err = adminPage.getByTestId('admin-order-error');
        await expect(err).toContainText('找不到此訂單');
        await expect(err.locator('button')).toHaveCount(0);
        await expect(adminPage.getByTestId('admin-order-detail')).toHaveCount(0);
      }
    );
    await apiStep('AO-06 E27 隨機 id → 404 NOT_FOUND', async () => {
      const r = await orderApi.getAdminOrder(request, admin, randomId);
      expectApiError(r, 404, 'NOT_FOUND');
      return statusAndCode(r);
    });

    await adminPage.context().close();
    await ownerPage.context().close();
  });

  // --------------------------------------------------------------------------
  test('§2.4 O16 作廢畫面（AV-01 ~ 08）+ AE-06', async ({ request, browser }) => {
    const p = await apiStep('前置：provision ownerA / sitterA', () =>
      setupParties(request, {
        owner: 'owner',
        sitter: 'sitter',
        ownerEmail: false,
        sitterEmail: true
      })
    );
    guardTaipeiMidnight(p.serverTime);
    const { admin, admin2 } = await apiStep('前置：provision admin、admin2', async () => ({
      admin: await provisionAdmin(request, 'admin'),
      admin2: await provisionAdmin(request, 'admin2')
    }));
    const esc = await apiStep('前置：O-ESC（MK-ESC）', () => mkEsc(request, p));
    const esc2 = await apiStep('前置：O-ESC2（MK-ESC）', () => mkEsc(request, p));

    const adminPage = await openBrowserAs(browser, admin);
    const opened = await step(
      'AV-01 ADMIN_OPEN(O-ESC)：作廢鈕可見、無調解與確認收款、憑證可見',
      adminPage,
      async () => {
        const r = await adminOpen(adminPage, esc.orderId);
        await expect(adminPage.getByTestId('btn-admin-void')).toBeVisible();
        await expect(adminPage.getByTestId('admin-mediation-btn-submit')).toHaveCount(0);
        await expect(adminPage.getByTestId('btn-verify-payment')).toHaveCount(0);
        await expect(adminPage.getByRole('button', { name: '確認收款' })).toHaveCount(0);
        await expect(
          adminPage.getByTestId(`submission-history-item-${esc.initialSub}`)
        ).toBeVisible();
        expect(r.detail.allowedActions).toEqual(['VOID_INITIAL_PAYMENT']);
        expect(r.detail.adminTasks).toEqual([
          expect.objectContaining({ type: 'INITIAL_PAYMENT_UNVERIFIED', status: 'OPEN' })
        ]);
        return r;
      }
    );
    const e16 = trackApiCalls(
      adminPage,
      'POST',
      `/api/admin/orders/${esc.orderId}/payments/${esc.initialId}/void`
    );
    const block = adminPage.getByTestId(`payment-block-${esc.initialId}`);
    const reason = block.getByTestId('admin-void-input-reason');
    const confirm = block.getByTestId('admin-void-btn-confirm');
    await step('AV-02 點作廢、原因留空 → 確定停用', adminPage, async () => {
      await block.getByTestId('btn-admin-void').click();
      await expect(reason).toBeVisible();
      await expect(confirm).toBeDisabled();
    });
    await step('AV-02 原因填全形空白「　　」→ 確定停用', adminPage, async () => {
      await reason.fill('　　');
      await expect(confirm).toBeDisabled();
    });
    // 201 字停用獨立一步，截圖停在超長狀態（e2e-cycle 20261227-0347 A2 WRONG_STAGE）
    await step('AV-02 原因 貓×201 → 確定停用', adminPage, async () => {
      await reason.fill(cats(201));
      await expect(reason).toHaveValue(cats(201));
      await expect(confirm).toBeDisabled();
    });
    await step('AV-02 原因 貓×200、正式原因 → 啟用；全程無 E16', adminPage, async () => {
      await reason.fill(cats(200));
      await expect(confirm).toBeEnabled();
      await reason.fill('飼主與保母均未回應，雙方自行處理');
      await expect(confirm).toBeEnabled();
      expect(e16).toHaveLength(0);
      return { e16Calls: e16.length };
    });
    const beforeVoid = await stableInspect(request, esc.orderId);
    await step(
      'AV-03 點確定：徽章 PENDING_PAYMENT → 已取消 CANCELLED、無作廢鈕、憑證標示已作廢',
      adminPage,
      async () => {
        await expect(adminPage.getByTestId('order-status-badge')).toHaveAttribute(
          'data-status',
          'PENDING_PAYMENT'
        );
        await confirm.click();
        await expect(adminPage.getByTestId('order-status-badge')).toHaveText('已取消');
        await expect(adminPage.getByTestId('order-status-badge')).toHaveAttribute(
          'data-status',
          'CANCELLED'
        );
        await expect(adminPage.getByTestId('btn-admin-void')).toHaveCount(0);
        await expect(
          adminPage.getByTestId(`submission-history-item-${esc.initialSub}`)
        ).toContainText('已作廢');
      }
    );
    const av03 = await apiStep(
      'AV-03 頁面 E16 恰 1 次、帶 key、200 回應形狀；之後重抓 E27；E12 voided=true',
      async () => {
        const call = await expectSingleCall(e16, 'E16', 200);
        expect(call.idempotencyKey).toBeTruthy();
        expect(call.requestBody).toEqual({ reason: '飼主與保母均未回應，雙方自行處理' });
        const res = await responseOf<Record<string, unknown>>(call);
        expect(res).toEqual({
          orderId: esc.orderId,
          status: 'CANCELLED',
          cancelledBy: 'ADMIN',
          paymentStatus: 'VOID'
        });
        await expect.poll(() => opened.calls.length).toBeGreaterThanOrEqual(2);
        const subs = unwrap(
          await orderApi.listSubmissions(request, p.owner, esc.orderId, esc.initialId),
          'E12'
        );
        expect(subs.find((s) => s.submissionId === esc.initialSub)?.voided).toBe(true);
        return {
          key: call.idempotencyKey ?? '',
          body: call.requestBody,
          response: res,
          e27Calls: opened.calls.length
        };
      }
    );
    await apiStep(
      'AV-04 INSPECT：CANCELLED、INITIAL VOID、待辦 ADMIN_VOIDED、PAYMENT_VOIDED_BY_ADMIN log 1 / 通知 2（必寄）；NT1 文案；E2 cancellation',
      async () => {
        const after = await awaitInspect(
          request,
          esc.orderId,
          (i) =>
            countNotifications(i, 'PAYMENT_VOIDED_BY_ADMIN') -
              countNotifications(beforeVoid, 'PAYMENT_VOIDED_BY_ADMIN') >=
            2
        );
        expect(after.status).toBe('CANCELLED');
        const init = after.payments.find((x) => x.paymentId === esc.initialId);
        expect(init?.status).toBe('VOID');
        expect(init?.voidedAt).toBeTruthy();
        expect(after.adminTasks.find((t) => t.taskId === esc.taskId)).toMatchObject({
          status: 'RESOLVED',
          resolution: 'ADMIN_VOIDED'
        });
        expect(logDelta(beforeVoid, after, 'PAYMENT_VOIDED_BY_ADMIN')).toBe(1);
        const log = lastLog(after, 'PAYMENT_VOIDED_BY_ADMIN');
        expect(log?.operatorRole).toBe('ADMIN');
        expect(log?.payload).toMatchObject({
          reason: '飼主與保母均未回應，雙方自行處理',
          submissionId: esc.initialSub,
          adminTaskId: esc.taskId
        });
        const notes = after.notifications.filter((n) => n.type === 'PAYMENT_VOIDED_BY_ADMIN');
        expect(notes).toHaveLength(2);
        expect(notes.map((n) => n.recipientUserId).sort()).toEqual(
          [p.owner.userId, p.sitter.userId].sort()
        );
        for (const n of notes) expect(n.mandatory).toBe(true);
        const nts = await Promise.all([
          awaitNotification(request, p.owner, {
            type: 'PAYMENT_VOIDED_BY_ADMIN',
            role: 'OWNER',
            predicate: (n) => n.relatedOrderId === esc.orderId
          }),
          awaitNotification(request, p.sitter, {
            type: 'PAYMENT_VOIDED_BY_ADMIN',
            role: 'SITTER',
            predicate: (n) => n.relatedOrderId === esc.orderId
          })
        ]);
        for (const n of nts)
          expect(n.content).toContain('平台已作廢此筆付款，款項請由雙方自行處理');
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, esc.orderId), 'E2');
        expect(d.cancellation).toMatchObject({ cancelledBy: 'ADMIN', reasonCode: 'ADMIN_VOIDED' });
        return {
          log,
          notifications: notes,
          nt1: nts.map((n) => n.content),
          cancellation: d.cancellation
        };
      }
    );
    await apiStep('AV-05 同 key 同 body 重送 E16 → 200 同 body；log 仍 1、通知仍 2', async () => {
      const r = await orderApi.adminVoidPayment(
        request,
        admin,
        esc.orderId,
        esc.initialId,
        '飼主與保母均未回應，雙方自行處理',
        av03.key
      );
      expect(r.status).toBe(200);
      expect(r.body).toEqual(av03.response);
      const ins = await inspectOrder(request, esc.orderId);
      expect(countLogs(ins, 'PAYMENT_VOIDED_BY_ADMIN')).toBe(1);
      expect(countNotifications(ins, 'PAYMENT_VOIDED_BY_ADMIN')).toBe(2);
      return r.body;
    });

    await apiStep(
      'AE-06 O-ESC2（未處理）：E16 reason="" / 貓×201 / 無 Idempotency-Key → 400（reason / reason / Idempotency-Key）；仍 SUBMITTED、待辦 OPEN',
      async () => {
        const a = await orderApi.adminVoidPayment(request, admin, esc2.orderId, esc2.initialId, '');
        const b = await orderApi.adminVoidPayment(
          request,
          admin,
          esc2.orderId,
          esc2.initialId,
          cats(201)
        );
        const c = await rawApi(
          request,
          admin,
          'POST',
          `/api/admin/orders/${esc2.orderId}/payments/${esc2.initialId}/void`,
          { reason: '測試' }
        );
        expectApiError(a, 400, 'VALIDATION_FAILED', { field: 'reason' });
        expectApiError(b, 400, 'VALIDATION_FAILED', { field: 'reason' });
        expectApiError(c, 400, 'VALIDATION_FAILED', { field: 'Idempotency-Key' });
        const ins = await inspectOrder(request, esc2.orderId);
        expect(ins.payments.find((x) => x.paymentId === esc2.initialId)?.status).toBe('SUBMITTED');
        expect(ins.adminTasks.find((t) => t.taskId === esc2.taskId)?.status).toBe('OPEN');
        return [statusAndCode(a), statusAndCode(b), statusAndCode(c)];
      }
    );

    const e16b = trackApiCalls(
      adminPage,
      'POST',
      `/api/admin/orders/${esc2.orderId}/payments/${esc2.initialId}/void`
    );
    const opened2 = await step(
      'AV-06 ADMIN_OPEN(O-ESC2)（之後不重新整理）',
      adminPage,
      async () => {
        const r = await adminOpen(adminPage, esc2.orderId);
        await expect(adminPage.getByTestId('btn-admin-void')).toBeVisible();
        return r;
      }
    );
    await apiStep('AV-06 sitterA E14（目前 submission）→ 200', async () => {
      const r = await orderApi.verifyPayment(
        request,
        p.sitter,
        esc2.orderId,
        esc2.initialId,
        esc2.initialSub
      );
      expect(r.status).toBe(200);
      await awaitOrderStatus(request, p.owner, esc2.orderId, ['CONFIRMED']);
      return r.body;
    });
    await step(
      'AV-06 舊畫面作廢「測試作廢」：payment-action-error「此待辦已處理，無法作廢」、重抓後仍保留、已確認、無作廢鈕',
      adminPage,
      async () => {
        await uiVoid(adminPage, esc2.initialId, '測試作廢');
        const b = adminPage.getByTestId(`payment-block-${esc2.initialId}`);
        await expect(b.getByTestId('payment-action-error')).toHaveText('此待辦已處理，無法作廢');
        await expect(adminPage.getByTestId('order-status-badge')).toHaveAttribute(
          'data-status',
          'CONFIRMED'
        );
        await expect(adminPage.getByTestId('order-status-badge')).toHaveText('已確認');
        await expect(b.getByTestId('payment-action-error')).toHaveText('此待辦已處理，無法作廢');
        await expect(adminPage.getByTestId('btn-admin-void')).toHaveCount(0);
      }
    );
    await apiStep(
      'AV-06 頁面 E16 403 FORBIDDEN；之後 E27 200 CONFIRMED allowedActions=[]；待辦 SITTER_VERIFIED、無 PAYMENT_VOIDED_BY_ADMIN',
      async () => {
        const call = await expectSingleCall(e16b, 'E16', 403);
        const err = await responseOf<{ code: string }>(call);
        expect(err.code).toBe('FORBIDDEN');
        await expect.poll(() => opened2.calls.length).toBeGreaterThanOrEqual(2);
        const last = await responseOf<OrderDetail>(opened2.calls[opened2.calls.length - 1]);
        expect(last.status).toBe('CONFIRMED');
        expect(last.allowedActions ?? []).toEqual([]);
        const ins = await inspectOrder(request, esc2.orderId);
        expect(ins.adminTasks.find((t) => t.taskId === esc2.taskId)).toMatchObject({
          status: 'RESOLVED',
          resolution: 'SITTER_VERIFIED'
        });
        expect(countLogs(ins, 'PAYMENT_VOIDED_BY_ADMIN')).toBe(0);
        return {
          e16: err,
          e27: { status: last.status, allowedActions: last.allowedActions ?? [] }
        };
      }
    );

    for (let round = 1; round <= 3; round++) {
      const e3 = await apiStep(`AV-07 第 ${round} 次：前置 O-ESC3（MK-ESC）`, () =>
        mkEsc(request, p)
      );
      await apiStep(
        `AV-07 第 ${round} 次：Promise.all sitterA E14 vs admin E16（競爭測試）→ 恰一方 200`,
        async () => {
          const [v, x] = await Promise.all([
            orderApi.verifyPayment(request, p.sitter, e3.orderId, e3.initialId, e3.initialSub),
            orderApi.adminVoidPayment(request, admin, e3.orderId, e3.initialId, '競爭測試')
          ]);
          expect([v.ok, x.ok].filter(Boolean), '恰一方成功').toHaveLength(1);
          const ins = await awaitInspect(
            request,
            e3.orderId,
            (i) => i.status === 'CONFIRMED' || i.status === 'CANCELLED'
          );
          const d = unwrap(await orderApi.getOrderDetail(request, p.owner, e3.orderId), 'E2');
          let winner: string;
          if (v.ok) {
            winner = 'SITTER';
            expect(d.status).toBe('CONFIRMED');
            expect(ins.payments.find((y) => y.paymentId === e3.initialId)?.status).toBe('VERIFIED');
            expect([403, 409]).toContain(x.status);
            expect(x.error?.code).toBe(x.status === 403 ? 'FORBIDDEN' : 'PAYMENT_STATE_CONFLICT');
          } else {
            winner = 'ADMIN';
            expect(d.status).toBe('CANCELLED');
            expectApiError(v, 409, 'PAYMENT_STATE_CONFLICT');
          }
          expect(
            countLogs(ins, 'PAYMENT_VERIFIED') + countLogs(ins, 'PAYMENT_VOIDED_BY_ADMIN')
          ).toBe(1);
          return { winner, sitter: statusAndCode(v), admin: statusAndCode(x) };
        }
      );
    }

    const esc4 = await apiStep('前置：O-ESC4（MK-ESC）', () => mkEsc(request, p));
    const admin2Page = await openBrowserAs(browser, admin2);
    await step('AV-08 admin、admin2 各自 ADMIN_OPEN(O-ESC4)', admin2Page, async () => {
      await adminOpen(adminPage, esc4.orderId);
      await adminOpen(admin2Page, esc4.orderId);
      await expect(admin2Page.getByTestId('btn-admin-void')).toBeVisible();
    });
    await step('AV-08 admin UI 作廢成功：已取消', adminPage, async () => {
      await uiVoid(adminPage, esc4.initialId, 'AV-08 第一位作廢');
      await expect(adminPage.getByTestId('order-status-badge')).toHaveAttribute(
        'data-status',
        'CANCELLED'
      );
    });
    const e16c = trackApiCalls(
      admin2Page,
      'POST',
      `/api/admin/orders/${esc4.orderId}/payments/${esc4.initialId}/void`
    );
    await step(
      'AV-08 admin2 舊畫面填「第二位作廢」確認：payment-action-error「此待辦已處理，無法作廢」、重抓後 CANCELLED',
      admin2Page,
      async () => {
        await uiVoid(admin2Page, esc4.initialId, '第二位作廢');
        const b = admin2Page.getByTestId(`payment-block-${esc4.initialId}`);
        await expect(b.getByTestId('payment-action-error')).toHaveText('此待辦已處理，無法作廢');
        await expect(admin2Page.getByTestId('order-status-badge')).toHaveAttribute(
          'data-status',
          'CANCELLED'
        );
        await expect(b.getByTestId('payment-action-error')).toHaveText('此待辦已處理，無法作廢');
      }
    );
    const esc4b = await apiStep("前置：O-ESC4'（MK-ESC）", () => mkEsc(request, p));
    await apiStep(
      "AV-08 依序 admin 200 / admin2 403；O-ESC4' 並行 admin vs admin2 → 恰一方 200；兩單 PAYMENT_VOIDED_BY_ADMIN log 1、通知各方 1",
      async () => {
        const seq = await expectSingleCall(e16c, 'E16 admin2', 403);
        const [a, b] = await Promise.all([
          orderApi.adminVoidPayment(request, admin, esc4b.orderId, esc4b.initialId, '並行作廢 1'),
          orderApi.adminVoidPayment(request, admin2, esc4b.orderId, esc4b.initialId, '並行作廢 2')
        ]);
        expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
        const loser = a.ok ? b : a;
        expect([403, 409]).toContain(loser.status);
        expect(loser.error?.code).toBe(
          loser.status === 403 ? 'FORBIDDEN' : 'PAYMENT_STATE_CONFLICT'
        );
        const out = [];
        for (const id of [esc4.orderId, esc4b.orderId]) {
          const ins = await awaitInspect(
            request,
            id,
            (i) => countNotifications(i, 'PAYMENT_VOIDED_BY_ADMIN') >= 2
          );
          expect(countLogs(ins, 'PAYMENT_VOIDED_BY_ADMIN')).toBe(1);
          expect(countNotifications(ins, 'PAYMENT_VOIDED_BY_ADMIN')).toBe(2);
          expect(countNotifications(ins, 'PAYMENT_VOIDED_BY_ADMIN', p.owner.userId)).toBe(1);
          expect(countNotifications(ins, 'PAYMENT_VOIDED_BY_ADMIN', p.sitter.userId)).toBe(1);
          out.push({ orderId: id, status: ins.status });
        }
        return {
          sequentialAdmin2: seq.status,
          parallel: [statusAndCode(a), statusAndCode(b)],
          out
        };
      }
    );

    await adminPage.context().close();
    await admin2Page.context().close();
  });

  // --------------------------------------------------------------------------
  test('§2.5 O17 調解取消（AM-07 ~ 09）+ §2.6 AR-02、AR-07、AR-20、AR-31、AR-08、AR-32', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision ownerA / sitterA', () =>
      setupParties(request, {
        owner: 'owner',
        sitter: 'sitter',
        ownerEmail: false,
        sitterEmail: true
      })
    );
    guardTaipeiMidnight(p.serverTime);
    const admin = await apiStep('前置：provision admin', () => provisionAdmin(request, 'admin'));
    const o17 = await apiStep('前置：M-O17（n=4 → REFUND_WAIT(V3, V4) → DISPUTE(owner)）', () =>
      mkO17(request, p)
    );
    const o17n = await apiStep('前置：M-O17N（同 M-O17）', () => mkO17(request, p));

    const adminPage = await openBrowserAs(browser, admin);
    const before = await stableInspect(request, o17.orderId);
    const e29 = trackApiCalls(adminPage, 'POST', `/api/admin/orders/${o17.orderId}/mediation`);
    await step(
      'AM-07 ADMIN_OPEN(M-O17)：依據 + 2000 → 確認框「將取消」「調解退款 $ 2,000」、未送 E29',
      adminPage,
      async () => {
        await adminOpen(adminPage, o17.orderId);
        await fillMediation(adminPage, {
          amount: '2000',
          basis: '服務未開始，雙方同意取消並全額退款'
        });
        await openMediationDialog(adminPage);
        await expect(adminPage.getByTestId('admin-mediation-confirm-dialog-outcome')).toHaveText(
          OUTCOME_CANCELLED
        );
        await expect(adminPage.getByTestId('admin-mediation-confirm-dialog-amount')).toHaveText(
          `調解退款 ${money(2000)}`
        );
        expect(e29).toHaveLength(0);
      }
    );
    await step('AM-08 確認：結果「已取消」「$ 2,000」', adminPage, async () => {
      await adminPage.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
      const result = adminPage.getByTestId('admin-order-mediation-result');
      await expect(result).toContainText('已取消');
      await expect(result).toContainText(money(2000));
    });
    await apiStep(
      'AM-08 E29 200 CANCELLED；E2 cancellation ADMIN / ADMIN_MEDIATED；V1–V4 CANCELLED；E19 REJECTED；R VOID、ADMIN_ADJUSTMENT 2000；netPaid 0；payload',
      async () => {
        const res = await responseOf<{ status: string }>(await expectSingleCall(e29, 'E29', 200));
        expect(res.status).toBe('CANCELLED');
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, o17.orderId), 'E2');
        expect(d.cancellation).toMatchObject({
          cancelledBy: 'ADMIN',
          reasonCode: 'ADMIN_MEDIATED'
        });
        expect(d.netPaid).toBe(0);
        const after = await awaitInspect(
          request,
          o17.orderId,
          (i) => logDelta(before, i, 'ORDER_MEDIATED') === 1
        );
        expect(after.fulfill.visits.map((v) => v.status)).toEqual([
          'CANCELLED',
          'CANCELLED',
          'CANCELLED',
          'CANCELLED'
        ]);
        expect(
          unwrap(await orderApi.getModification(request, p.owner, o17.orderId, o17.mod), 'E19')
            .status
        ).toBe('REJECTED');
        const pays = unwrap(await orderApi.listPayments(request, p.owner, o17.orderId), 'E10');
        expect(pays.find((x) => x.paymentId === o17.R)?.status).toBe('VOID');
        expect(
          pays.filter((x) => x.method === 'ADMIN_ADJUSTMENT').map((x) => [x.amount, x.status])
        ).toEqual([[2000, 'VERIFIED']]);
        const log = lastLog(after, 'ORDER_MEDIATED');
        expect(log?.payload?.outcome).toBe('CANCELLED');
        expect(sorted(log?.payload?.cancelledVisitIds)).toEqual(sorted([o17.V[0], o17.V[1]]));
        return { e29: res, cancellation: d.cancellation, netPaid: d.netPaid, log };
      }
    );
    await apiStep(
      'AR-02 M-O17：ORDER_MEDIATED 2 筆；NT1「平台已完成此訂單的調解，結果：已取消」',
      async () => {
        const ins = await awaitInspect(
          request,
          o17.orderId,
          (i) => countNotifications(i, 'ORDER_MEDIATED') >= 2
        );
        expect(countNotifications(ins, 'ORDER_MEDIATED')).toBe(2);
        const nts = await Promise.all([
          awaitNotification(request, p.owner, {
            type: 'ORDER_MEDIATED',
            role: 'OWNER',
            predicate: (n) => n.relatedOrderId === o17.orderId
          }),
          awaitNotification(request, p.sitter, {
            type: 'ORDER_MEDIATED',
            role: 'SITTER',
            predicate: (n) => n.relatedOrderId === o17.orderId
          })
        ]);
        for (const n of nts) expect(n.content).toContain('平台已完成此訂單的調解，結果：已取消');
        return nts.map((n) => n.content);
      }
    );

    const e29n = trackApiCalls(adminPage, 'POST', `/api/admin/orders/${o17n.orderId}/mediation`);
    await step('AM-09 M-O17N 只填依據 → 確認框「將取消」、無調解退款行', adminPage, async () => {
      await adminOpen(adminPage, o17n.orderId);
      await fillMediation(adminPage, { basis: '服務未開始，雙方同意取消' });
      await openMediationDialog(adminPage);
      await expect(adminPage.getByTestId('admin-mediation-confirm-dialog-outcome')).toHaveText(
        OUTCOME_CANCELLED
      );
      await expect(adminPage.getByTestId('admin-mediation-confirm-dialog-amount')).toHaveCount(0);
    });
    await step('AM-09 確認：結果「已取消」「無調解退款」', adminPage, async () => {
      await adminPage.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
      const result = adminPage.getByTestId('admin-order-mediation-result');
      await expect(result).toContainText('已取消');
      await expect(result).toContainText('無調解退款');
    });
    await apiStep(
      'AM-09 E29 body 無 adjustment；200 CANCELLED adjustmentPaymentIds=[]；無 ADMIN_ADJUSTMENT；netPaid 2000；adjustmentAmount null',
      async () => {
        const call = await expectSingleCall(e29n, 'E29', 200);
        const body = call.requestBody as Record<string, unknown>;
        expect(body.adjustment ?? null).toBeNull();
        const res = await responseOf<{ status: string; adjustmentPaymentIds: string[] }>(call);
        expect(res).toMatchObject({ status: 'CANCELLED', adjustmentPaymentIds: [] });
        const pays = unwrap(await orderApi.listPayments(request, p.owner, o17n.orderId), 'E10');
        expect(pays.some((x) => x.method === 'ADMIN_ADJUSTMENT')).toBe(false);
        const d = unwrap(await orderApi.getOrderDetail(request, p.owner, o17n.orderId), 'E2');
        expect(d.netPaid).toBe(2000);
        const ins = await awaitInspect(
          request,
          o17n.orderId,
          (i) => countLogs(i, 'ORDER_MEDIATED') === 1
        );
        expect(lastLog(ins, 'ORDER_MEDIATED')?.payload?.adjustmentAmount ?? null).toBeNull();
        return { requestBody: body, response: res, netPaid: d.netPaid };
      }
    );

    const e2n = unwrap(await orderApi.getOrderDetail(request, p.owner, o17n.orderId), 'E2');
    const expectBlock = {
      outcome: '已取消',
      mediatedAt: e2n.mediation?.mediatedAt ?? '',
      lines: ['無調解退款'],
      basis: '服務未開始，雙方同意取消'
    };
    const ownerPage = await openBrowserAs(browser, p.owner);
    const ownerText = await step(
      'AR-07 飼主 M-O17N：取消結果「平台調解後取消」、調解結果「已取消」「無調解退款」、依據、時間',
      ownerPage,
      async () => {
        await ownerPage.goto(`/owner/orders/${o17n.orderId}`);
        await expect(ownerPage.getByTestId('owner-order-detail-cancel-result')).toContainText(
          '平台調解後取消'
        );
        return expectMediationBlock(ownerPage, 'owner-order-detail-mediation-result', expectBlock);
      }
    );
    const sitterPage = await openBrowserAs(browser, p.sitter);
    await step(
      'AR-07 保母 M-O17N：sitter-order-detail-cancel-result「平台調解後取消」、調解結果相同',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${o17n.orderId}`);
        await expect(sitterPage.getByTestId('sitter-order-detail-cancel-result')).toContainText(
          '平台調解後取消'
        );
        return expectMediationBlock(
          sitterPage,
          'sitter-order-detail-mediation-result',
          expectBlock
        );
      }
    );
    await apiStep(
      'AR-07 E2 cancellation.reasonCode=ADMIN_MEDIATED；mediation CANCELLED、adjustments=[]、mediatedAt = cancelledAt',
      async () => {
        expect(e2n.cancellation?.reasonCode).toBe('ADMIN_MEDIATED');
        expect(e2n.mediation).toMatchObject({ outcome: 'CANCELLED', adjustments: [] });
        expect(e2n.mediation?.mediatedAt).toBe(e2n.cancellation?.cancelledAt);
        return { cancellation: e2n.cancellation, mediation: e2n.mediation };
      }
    );
    // AR-20（TS Q-12）：M-O17 / M-O17N 同在本 test，ownerA 仍在 /owner/orders/{M-O17N}；M2 = REFUND_WAIT 的 E17 modificationId
    await apiStep(
      'AR-20 ownerA E19（M2）→ 200 REJECTED、endedReason=ADMIN_MEDIATED、allowedActions=[]、無 rejectReason 鍵',
      async () => {
        const r = await orderApi.getModification(request, p.owner, o17n.orderId, o17n.mod);
        expect(r.status).toBe(200);
        expect(r.body).toMatchObject({
          status: 'REJECTED',
          endedReason: 'ADMIN_MEDIATED',
          allowedActions: []
        });
        expect(r.body).not.toHaveProperty('rejectReason');
        return { status: r.status, M2: o17n.mod, body: r.body };
      }
    );
    await step(
      'AR-20 飼主 M-O17N 變更歷史 M2 列：平台調解結束（neutral）與說明、不含已拒絕',
      ownerPage,
      async () => {
        await expect(ownerPage).toHaveURL((u) => u.pathname === `/owner/orders/${o17n.orderId}`);
        return expectHistoryRows(ownerPage, o17n.mod);
      }
    );

    // ---- AR-31 / AR-32 無有效行程 → 服務期間 = 原預約首末日（PRD-009 BR-27）；INITIAL 快照當事人 0、ADMIN 四欄（PRD-007 BR-2） ----
    const booked = o17n.booked;
    await step(
      'AR-31 飼主 /owner/orders/{M-O17N}：服務期間 = 原預約 D+3 ~ D+6；payment-block-{I} 可見、快照為 0',
      ownerPage,
      async () => {
        await expect(ownerPage).toHaveURL((u) => u.pathname === `/owner/orders/${o17n.orderId}`);
        const period = await expectServicePeriod(ownerPage, 'OWNER', booked.first, booked.last);
        const snap = await expectPartySnapshotZero(ownerPage, o17n.initialId);
        return { booked, period, snap };
      }
    );
    await step(
      'AR-31 保母 /sitter/orders/{M-O17N}：服務期間 = 原預約 D+3 ~ D+6；payment-block-{I} 可見、快照為 0',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${o17n.orderId}`);
        await expect(sitterPage.getByTestId('sitter-order-detail-cancel-result')).toContainText(
          '平台調解後取消'
        );
        const period = await expectServicePeriod(sitterPage, 'SITTER', booked.first, booked.last);
        const snap = await expectPartySnapshotZero(sitterPage, o17n.initialId);
        return { booked, period, snap };
      }
    );
    await apiStep(
      'AR-31 ownerA / sitterA E2：CANCELLED、firstServiceDate=D+3、lastServiceDate=D+6、visits=[]；INSPECT V1–V4 CANCELLED；雙方 E10 I VERIFIED 2000、無 accountSnapshot',
      async () => {
        expect(booked).toEqual({ first: addDaysYmd(p.D, 3), last: addDaysYmd(p.D, 6) });
        const out: Record<string, unknown> = { booked };
        for (const [role, who] of [
          ['owner', p.owner],
          ['sitter', p.sitter]
        ] as const) {
          const d = unwrap(await orderApi.getOrderDetail(request, who, o17n.orderId), `E2 ${role}`);
          expect(d.status).toBe('CANCELLED');
          expect(d.firstServiceDate).toBe(booked.first);
          expect(d.lastServiceDate).toBe(booked.last);
          expect(d.visits).toEqual([]);
          const pays = unwrap(
            await orderApi.listPayments(request, who, o17n.orderId),
            `E10 ${role}`
          );
          const I = expectApiNoSnapshot(paymentOf(pays, o17n.initialId));
          expect(I).toMatchObject({ purpose: 'INITIAL', status: 'VERIFIED', amount: 2000 });
          out[role] = {
            e2: {
              status: d.status,
              firstServiceDate: d.firstServiceDate,
              lastServiceDate: d.lastServiceDate,
              visits: d.visits
            },
            e10I: { ...payBrief(I), hasAccountSnapshot: 'accountSnapshot' in I }
          };
        }
        const ins = await inspectOrder(request, o17n.orderId);
        expect(ins.fulfill.visits.map((v) => v.status)).toEqual([
          'CANCELLED',
          'CANCELLED',
          'CANCELLED',
          'CANCELLED'
        ]);
        out.inspectVisits = ins.fulfill.visits.map((v) => [v.visitId, v.status]);
        return out;
      }
    );

    const adminE10n = trackApiCalls(adminPage, 'GET', `/api/orders/${o17n.orderId}/payments`);
    let ar08Detail: OrderDetail | undefined;
    await step(
      'AR-08 ADMIN_OPEN(M-O17N)：調解結果內容與 AR-07 相同；無調解 / 作廢',
      adminPage,
      async () => {
        const { detail } = await adminOpen(adminPage, o17n.orderId);
        ar08Detail = detail;
        const text = await expectMediationBlock(
          adminPage,
          'admin-order-mediation-result',
          expectBlock
        );
        expect(text).toBe(ownerText);
        await expect(adminPage.getByTestId('admin-mediation-btn-submit')).toHaveCount(0);
        await expect(adminPage.getByTestId('btn-admin-void')).toHaveCount(0);
        expect(detail.mediation).toEqual(e2n.mediation);
        expect(detail.allowedActions ?? []).toEqual([]);
        return { e27Mediation: detail.mediation, allowedActions: detail.allowedActions ?? [] };
      }
    );
    await step(
      'AR-32 ADMIN M-O17N 頁首服務期間 = 原預約 D+3 ~ D+6（與 AR-31 相同）；admin-order-visit-* 0 列',
      adminPage,
      async () => {
        const view = adminPage.getByTestId('admin-order-detail');
        const period = await expectServicePeriod(adminPage, 'ADMIN', booked.first, booked.last);
        await expect(view.locator('[data-testid^="admin-order-visit-"]')).toHaveCount(0);
        await adminPage.getByTestId('admin-order-service-period').scrollIntoViewIfNeeded();
        return {
          booked,
          period,
          visitRows: await view.locator('[data-testid^="admin-order-visit-"]').count()
        };
      }
    );
    await step(
      'AR-32 ADMIN M-O17N 付款區 payment-block-{I}：快照四欄（sitterA payoutAccount；同筆當事人為 0，AR-31）',
      adminPage,
      () => expectAdminSnapshotFour(adminPage, o17n.initialId)
    );
    await apiStep(
      'AR-32 頁面 E27：CANCELLED、firstServiceDate=D+3、lastServiceDate=D+6、visits=[]；payments I VERIFIED、accountSnapshot 四欄（頁面 E10 同）',
      async () => {
        expect(ar08Detail).toBeDefined();
        const d = ar08Detail as OrderDetail;
        expect(d.status).toBe('CANCELLED');
        expect(d.firstServiceDate).toBe(booked.first);
        expect(d.lastServiceDate).toBe(booked.last);
        expect(d.visits).toEqual([]);
        const I = expectApiSnapshot(paymentOf(d.payments, o17n.initialId), DEFAULT_PAYOUT_ACCOUNT);
        expect(I).toMatchObject({ purpose: 'INITIAL', status: 'VERIFIED' });
        const pageE10 = await okResponseOf<PaymentView[]>(adminE10n, 'E10（ADMIN 頁）');
        const I10 = expectApiSnapshot(paymentOf(pageE10, o17n.initialId), DEFAULT_PAYOUT_ACCOUNT);
        expect(I10.status).toBe('VERIFIED');
        return {
          e27: {
            status: d.status,
            firstServiceDate: d.firstServiceDate,
            lastServiceDate: d.lastServiceDate,
            visits: d.visits
          },
          e27I: { ...payBrief(I), accountSnapshot: I.accountSnapshot },
          e10I: { ...payBrief(I10), accountSnapshot: I10.accountSnapshot }
        };
      }
    );

    await adminPage.context().close();
    await ownerPage.context().close();
    await sitterPage.context().close();
  });

  // --------------------------------------------------------------------------
  test('§2.5 進行中行程與欄位驗證（AM-15 ~ 19）+ AE-09', async ({ request, browser }) => {
    const p = await apiStep('前置：provision ownerA / sitterA', () =>
      setupParties(request, {
        owner: 'owner',
        sitter: 'sitter',
        ownerEmail: false,
        sitterEmail: true
      })
    );
    guardTaipeiMidnight(p.serverTime);
    const admin = await apiStep('前置：provision admin', () => provisionAdmin(request, 'admin'));
    const inp = await apiStep(
      '前置：M-INP（n=3 → REFUND_WAIT(V3) → DISPUTE(owner, 測試) → TODAY(V1) → sitter F3 開始 V1）',
      async () => {
        const o = await mkConfirmed(request, p, 3);
        const { mod, R } = await refundWait(request, p, o.orderId, [o.V[2]]);
        const taskId = await dispute(request, p, p.owner, o.orderId, '測試');
        await today(request, p, o.orderId, o.V[0]);
        const s = unwrap(await fulfillApi.startVisit(request, p.sitter, o.orderId, o.V[0]), 'F3');
        expect(s.status).toBe('IN_PROGRESS');
        return { ...o, mod, R, taskId };
      }
    );
    const val = await apiStep('前置：M-VAL（同 M-O15）', () => mkO15(request, p));

    const adminPage = await openBrowserAs(browser, admin);
    const beforeInp = await stableInspect(request, inp.orderId);
    const modsInp = await modStates(request, p.owner, inp.orderId);
    const e29 = trackApiCalls(adminPage, 'POST', `/api/admin/orders/${inp.orderId}/mediation`);
    let e27Count = 0;
    await step(
      'AM-15 ADMIN_OPEN(M-INP)：確認框「將取消」；送出後 admin-mediation-error「仍有進行中的行程…」、調解區塊仍在、未重抓 E27',
      adminPage,
      async () => {
        const r = await adminOpen(adminPage, inp.orderId);
        await fillMediation(adminPage, { basis: '測試' });
        await openMediationDialog(adminPage);
        await expect(adminPage.getByTestId('admin-mediation-confirm-dialog-outcome')).toHaveText(
          OUTCOME_CANCELLED
        );
        await adminPage.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
        await expect(adminPage.getByTestId('admin-mediation-error')).toHaveText(
          '仍有進行中的行程，請待行程結束後再調解'
        );
        await expect(adminPage.getByTestId('admin-mediation-btn-submit')).toBeVisible();
        e27Count = r.calls.length;
        expect(e27Count, '未重抓 E27').toBe(1);
        return { e27Calls: e27Count };
      }
    );
    await apiStep(
      'AM-15 頁面 E29 409 VISITS_NOT_FINISHED visitIds=[V1]；資料不變（DISPUTED、V1 IN_PROGRESS、AWAITING_REFUND、R UNPAID、待辦 OPEN）',
      async () => {
        const call = await expectSingleCall(e29, 'E29', 409);
        const err = await responseOf<{ code: string; payload: Record<string, unknown> }>(call);
        expect(err).toMatchObject({
          code: 'VISITS_NOT_FINISHED',
          payload: { visitIds: [inp.V[0]] }
        });
        const unchanged = await expectUnchanged(request, p.owner, inp.orderId, beforeInp, modsInp);
        expect(unchanged.fingerprint.status).toBe('DISPUTED');
        expect(unchanged.fingerprint.visits).toContain(`${inp.V[0]}:IN_PROGRESS`);
        expect(unchanged.fingerprint.payments).toContain(`${inp.R}:UNPAID:500`);
        expect(unchanged.fingerprint.adminTasks).toContain(`${inp.taskId}:OPEN:`);
        expect(unchanged.modifications).toContain(`${inp.mod}:AWAITING_REFUND`);
        return { e29: err, unchanged };
      }
    );
    await apiStep(
      'AE-09 E29(M-INP) adjustment.amount=999999 → 409 VISITS_NOT_FINISHED（先於金額上限）',
      async () => {
        const r = await orderApi.adminMediate(request, admin, inp.orderId, {
          basis: '測試',
          adjustment: { amount: 999999 }
        });
        expectApiError(r, 409, 'VISITS_NOT_FINISHED');
        return statusAndCode(r);
      }
    );

    const e29v = trackApiCalls(adminPage, 'POST', `/api/admin/orders/${val.orderId}/mediation`);
    const submit = adminPage.getByTestId('admin-mediation-btn-submit');
    const basis = adminPage.getByTestId('admin-mediation-input-basis');
    const amount = adminPage.getByTestId('admin-mediation-input-amount');
    await step('AM-16 ADMIN_OPEN(M-VAL)：依據留空 → 送出停用', adminPage, async () => {
      await adminOpen(adminPage, val.orderId);
      await basis.fill('');
      await expect(submit).toBeDisabled();
    });
    await step('AM-16 依據全形空白「　　」→ 停用', adminPage, async () => {
      await basis.fill('　　');
      await expect(submit).toBeDisabled();
    });
    await step('AM-16 依據 貓×501 → 停用', adminPage, async () => {
      await basis.fill(cats(501));
      await expect(submit).toBeDisabled();
      expect(e29v).toHaveLength(0);
    });
    await basis.fill('測試');
    for (const v of ['0', '1000000', '1.5', '-1']) {
      await step(
        `AM-17 依據「測試」、金額 ${v} → 欄位錯誤「調解退款須為 1 至 999,999 的整數」、送出停用`,
        adminPage,
        async () => {
          await amount.fill(v);
          await expect(adminPage.getByTestId('admin-mediation-input-amount-error')).toHaveText(
            '調解退款須為 1 至 999,999 的整數'
          );
          await expect(submit).toBeDisabled();
          expect(e29v).toHaveLength(0);
        }
      );
    }
    await apiStep(
      'AM-18 E29 basis 空 / 全形空白 / 501 字 / 缺鍵 → 400 field=basis；amount 0 / 1000000 / 1.5 → 400 field=adjustment.amount；每次資料不變',
      async () => {
        const before = await stableInspect(request, val.orderId);
        const mods = await modStates(request, p.owner, val.orderId);
        const cases: [string, MediationRequest, string][] = [
          ['basis=""', { basis: '' }, 'basis'],
          ['basis="　"', { basis: '　' }, 'basis'],
          ['basis=貓×501', { basis: cats(501) }, 'basis'],
          ['無 basis 鍵', {} as MediationRequest, 'basis'],
          ['amount=0', { basis: '測試', adjustment: { amount: 0 } }, 'adjustment.amount'],
          [
            'amount=1000000',
            { basis: '測試', adjustment: { amount: 1000000 } },
            'adjustment.amount'
          ],
          ['amount=1.5', { basis: '測試', adjustment: { amount: 1.5 } }, 'adjustment.amount']
        ];
        const out = [];
        for (const [label, body, field] of cases) {
          const r = await orderApi.adminMediate(request, admin, val.orderId, body);
          expectApiError(r, 400, 'VALIDATION_FAILED', { field });
          await expectUnchanged(request, p.owner, val.orderId, before, mods);
          out.push({ label, ...statusAndCode(r) });
        }
        return out;
      }
    );
    await step(
      'AM-19 依據 貓×500、金額 1 → 確認：結果「已結案」「$ 1」、依據 500 字全文',
      adminPage,
      async () => {
        await basis.fill(cats(500));
        await amount.fill('1');
        await openMediationDialog(adminPage);
        await adminPage.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
        const result = adminPage.getByTestId('admin-order-mediation-result');
        await expect(result).toContainText('已結案');
        await expect(result).toContainText(money(1));
        await expect(result).toContainText(cats(500));
      }
    );
    await apiStep(
      'AM-19 E29 200 COMPLETED；ORDER_MEDIATED.payload.basis 500 code point',
      async () => {
        const res = await responseOf<{ status: string }>(await expectSingleCall(e29v, 'E29', 200));
        expect(res.status).toBe('COMPLETED');
        const ins = await awaitInspect(
          request,
          val.orderId,
          (i) => countLogs(i, 'ORDER_MEDIATED') === 1
        );
        const b = String(lastLog(ins, 'ORDER_MEDIATED')?.payload?.basis ?? '');
        expect(codePoints(b)).toBe(500);
        return { e29: res, basisLength: codePoints(b) };
      }
    );

    await adminPage.context().close();
  });

  // --------------------------------------------------------------------------
  test("§2.5 雙 ADMIN 與冪等（AM-20 ~ 24：M-O15'、M-O15''、M-IDEM）", async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision ownerA / sitterA', () =>
      setupParties(request, {
        owner: 'owner',
        sitter: 'sitter',
        ownerEmail: false,
        sitterEmail: true
      })
    );
    guardTaipeiMidnight(p.serverTime);
    const { admin, admin2 } = await apiStep('前置：provision admin、admin2', async () => ({
      admin: await provisionAdmin(request, 'admin'),
      admin2: await provisionAdmin(request, 'admin2')
    }));
    const o1 = await apiStep("前置：M-O15'（同 M-O15）", () => mkO15(request, p));

    const adminPage = await openBrowserAs(browser, admin);
    const admin2Page = await openBrowserAs(browser, admin2);
    await step("AM-20 admin、admin2 各自 ADMIN_OPEN(M-O15')", admin2Page, async () => {
      await adminOpen(adminPage, o1.orderId);
      await adminOpen(admin2Page, o1.orderId);
      await expect(admin2Page.getByTestId('admin-mediation-btn-submit')).toBeDisabled();
    });
    await step('AM-20 admin UI 調解（500、ADMIN-1 調解）成功', adminPage, async () => {
      await fillMediation(adminPage, { amount: '500', basis: 'ADMIN-1 調解' });
      await openMediationDialog(adminPage);
      await adminPage.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
      await expect(adminPage.getByTestId('admin-order-mediation-result')).toContainText('已結案');
    });
    const e29b = trackApiCalls(admin2Page, 'POST', `/api/admin/orders/${o1.orderId}/mediation`);
    await step(
      'AM-20 admin2 舊畫面（300、ADMIN-2 調解）→ admin-mediation-error「此訂單已不在爭議處理中，請重新整理」；重抓後調解區塊消失、錯誤保留、COMPLETED、結果為 ADMIN-1',
      admin2Page,
      async () => {
        await fillMediation(admin2Page, { amount: '300', basis: 'ADMIN-2 調解' });
        await openMediationDialog(admin2Page);
        await admin2Page.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
        const err = admin2Page.getByTestId('admin-mediation-error');
        await expect(err).toHaveText('此訂單已不在爭議處理中，請重新整理');
        await expect(admin2Page.getByTestId('order-status-badge')).toHaveAttribute(
          'data-status',
          'COMPLETED'
        );
        await expect(admin2Page.getByTestId('admin-mediation-btn-submit')).toHaveCount(0);
        await expect(err).toHaveText('此訂單已不在爭議處理中，請重新整理');
        const result = admin2Page.getByTestId('admin-order-mediation-result');
        await expect(result).toContainText(money(500));
        await expect(result).toContainText('ADMIN-1 調解');
      }
    );
    await apiStep(
      'AM-20 admin2 E29 409 ORDER_STATE_CONFLICT COMPLETED；ORDER_MEDIATED 1（ADMIN-1）、ADMIN_ADJUSTMENT 1（500）',
      async () => {
        const call = await expectSingleCall(e29b, 'E29 admin2', 409);
        const err = await responseOf<{ code: string; payload: Record<string, unknown> }>(call);
        expect(err).toMatchObject({
          code: 'ORDER_STATE_CONFLICT',
          payload: { currentStatus: 'COMPLETED' }
        });
        const ins = await inspectOrder(request, o1.orderId);
        expect(countLogs(ins, 'ORDER_MEDIATED')).toBe(1);
        expect(lastLog(ins, 'ORDER_MEDIATED')?.payload?.basis).toBe('ADMIN-1 調解');
        const adj = ins.payments.filter((x) => x.purpose === 'ADMIN_ADJUSTMENT');
        expect(adj.map((x) => x.amount)).toEqual([500]);
        return { e29: err, adjustments: adj };
      }
    );

    const o2 = await apiStep("前置：M-O15''（同 M-O15）", () => mkO15(request, p));
    // 正式站 E29 持鎖時間可能超過 lock_timeout 3s：輸家依 SD-ORDER E29 錯誤順序可能先得 409 ORDER_BUSY
    // （PRD-020 EX-14），此時比照前端以同一把 key 等 Retry-After 1s 重送一次（e2e-cycle 20261227-0001 F2）。
    // 嚴格並行下的 ORDER_STATE_CONFLICT 由 MediationConcurrencyIntegrationTest 負責。
    const bodyA: MediationRequest = { basis: 'ADMIN-1 並行', adjustment: { amount: 500 } };
    const bodyB: MediationRequest = { basis: 'ADMIN-2 並行', adjustment: { amount: 300 } };
    const kA = newIdempotencyKey();
    const kB = newIdempotencyKey();
    const am21 = await apiStep(
      "AM-21 M-O15'' admin（500）與 admin2（300）Promise.all E29 → 記錄兩方狀態碼與 code",
      async () => {
        const [a, b] = await Promise.all([
          orderApi.adminMediate(request, admin, o2.orderId, bodyA, kA),
          orderApi.adminMediate(request, admin2, o2.orderId, bodyB, kB)
        ]);
        // 斷言前先落地兩方狀態碼與 code，失敗時才看得到勝負（e2e-cycle 20261227-0001 證據稽核）
        return { summary: { a: statusAndCode(a), b: statusAndCode(b) }, a, b };
      }
    );
    await apiStep(
      'AM-21 恰一方 200 COMPLETED；另一方 409 ORDER_STATE_CONFLICT（ORDER_BUSY 時同 key 重送一次後）；調整款等於勝方金額',
      async () => {
        const { a, b } = am21;
        expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
        const win = a.ok ? a : b;
        let lose = a.ok ? b : a;
        const amt = a.ok ? 500 : 300;
        expect(win.body).toMatchObject({ status: 'COMPLETED' });
        const firstLose = statusAndCode(lose);
        let busyRetried = false;
        let retryAfter: string | undefined;
        if (lose.status === 409 && lose.error?.code === 'ORDER_BUSY') {
          // EX-14：ORDER_BUSY 帶 Retry-After: 1；依回應秒數等待後同 key 重送，與前端自動重試一致，
          // 不是用 sleep 等一致性（e2e-cycle 20261227-0347 A4）
          retryAfter = lose.retryAfter;
          expect(retryAfter, 'ORDER_BUSY 的 Retry-After').toBe('1');
          await new Promise((r) => setTimeout(r, Number(retryAfter) * 1000));
          lose = a.ok
            ? await orderApi.adminMediate(request, admin2, o2.orderId, bodyB, kB)
            : await orderApi.adminMediate(request, admin, o2.orderId, bodyA, kA);
          busyRetried = true;
        }
        expectApiError(lose, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'COMPLETED' });
        const ins = await awaitInspect(
          request,
          o2.orderId,
          (i) => countLogs(i, 'ORDER_MEDIATED') === 1
        );
        const adj = ins.payments.filter((x) => x.purpose === 'ADMIN_ADJUSTMENT');
        expect(adj.map((x) => x.amount)).toEqual([amt]);
        return {
          winner: a.ok ? 'admin' : 'admin2',
          a: statusAndCode(a),
          b: statusAndCode(b),
          firstLose,
          busyRetried,
          retryAfter,
          finalLose: statusAndCode(lose),
          adjustments: adj
        };
      }
    );

    const idem = await apiStep('前置：M-IDEM（同 M-O15）', () => mkO15(request, p));
    const body: MediationRequest = { basis: '冪等測試', adjustment: { amount: 500 } };
    const beforeIdem = await stableInspect(request, idem.orderId);
    await apiStep(
      'AM-22 E29 不帶 Idempotency-Key → 400 field=Idempotency-Key；資料不變',
      async () => {
        const r = await rawApi(
          request,
          admin,
          'POST',
          `/api/admin/orders/${idem.orderId}/mediation`,
          body
        );
        expectApiError(r, 400, 'VALIDATION_FAILED', { field: 'Idempotency-Key' });
        return {
          e29: statusAndCode(r),
          unchanged: await expectUnchanged(request, p.owner, idem.orderId, beforeIdem)
        };
      }
    );
    const K = newIdempotencyKey();
    const afterK = await apiStep(
      'AM-23 同 key K 同 body 送兩次 → 皆 200、body 相同；ADMIN_ADJUSTMENT 1、ORDER_MEDIATED 1、ORDER_MEDIATED 通知 2',
      async () => {
        const r1 = await orderApi.adminMediate(request, admin, idem.orderId, body, K);
        const r2 = await orderApi.adminMediate(request, admin, idem.orderId, body, K);
        expect(r1.status).toBe(200);
        expect(r2.status).toBe(200);
        expect(r2.body).toEqual(r1.body);
        const ins = await awaitInspect(
          request,
          idem.orderId,
          (i) => countNotifications(i, 'ORDER_MEDIATED') >= 2
        );
        expect(ins.payments.filter((x) => x.purpose === 'ADMIN_ADJUSTMENT')).toHaveLength(1);
        expect(countLogs(ins, 'ORDER_MEDIATED')).toBe(1);
        expect(countNotifications(ins, 'ORDER_MEDIATED', p.owner.userId)).toBe(1);
        expect(countNotifications(ins, 'ORDER_MEDIATED', p.sitter.userId)).toBe(1);
        return {
          first: r1.body,
          second: r2.body,
          inspect: await stableInspect(request, idem.orderId)
        };
      }
    );
    await apiStep(
      'AM-24 key K 改 amount=400 → 422 IDEMPOTENCY_KEY_REUSED；INSPECT 與 AM-23 後相同',
      async () => {
        const r = await orderApi.adminMediate(
          request,
          admin,
          idem.orderId,
          { basis: '冪等測試', adjustment: { amount: 400 } },
          K
        );
        expectApiError(r, 422, 'IDEMPOTENCY_KEY_REUSED');
        return {
          e29: statusAndCode(r),
          unchanged: await expectUnchanged(request, p.owner, idem.orderId, afterK.inspect)
        };
      }
    );

    await adminPage.context().close();
    await admin2Page.context().close();
  });

  // --------------------------------------------------------------------------
  test('§2.5 調解與開始行程競爭（AM-25、AM-26）', async ({ request, browser }) => {
    const p = await apiStep('前置：provision ownerA / sitterA', () =>
      setupParties(request, {
        owner: 'owner',
        sitter: 'sitter',
        ownerEmail: false,
        sitterEmail: true
      })
    );
    guardTaipeiMidnight(p.serverTime);
    const admin = await apiStep('前置：provision admin', () => provisionAdmin(request, 'admin'));
    /** M-RACE / M-SEQ：n=3 → DONE+LOG(V1) → REFUND_WAIT(V3) → DISPUTE(owner, 測試) → TODAY(V2) */
    const mkRace = async () => {
      const o = await mkConfirmed(request, p, 3);
      await doneLog(request, o.V[0]);
      await refundWait(request, p, o.orderId, [o.V[2]]);
      await dispute(request, p, p.owner, o.orderId, '測試');
      await today(request, p, o.orderId, o.V[1]);
      return o;
    };
    for (let round = 1; round <= 3; round++) {
      const r = await apiStep(`AM-25 第 ${round} 次：前置 M-RACE`, mkRace);
      await apiStep(
        `AM-25 第 ${round} 次：Promise.all sitter F3(V2) vs admin E29（競爭測試）→ 恰一方成功`,
        async () => {
          const kF3 = newIdempotencyKey();
          const kE29 = newIdempotencyKey();
          const sendF3 = () => fulfillApi.startVisit(request, p.sitter, r.orderId, r.V[1], kF3);
          const sendE29 = () =>
            orderApi.adminMediate(request, admin, r.orderId, { basis: '競爭測試' }, kE29);
          let [f3, e29] = await Promise.all([sendF3(), sendE29()]);
          const first = { f3: statusAndCode(f3), e29: statusAndCode(e29) };
          expect([f3.ok, e29.ok].filter(Boolean), '恰一方成功').toHaveLength(1);
          // 正式站勝方持鎖可能超過 lock_timeout 3s，輸家先得 409 ORDER_BUSY（PRD-020 EX-14）：
          // 比照前端以同一把 key 等 Retry-After 1s 重送一次（e2e-cycle 20261227-0001 F2）
          let busyRetried: 'F3' | 'E29' | null = null;
          let retryAfter: string | undefined;
          const loser = f3.ok ? e29 : f3;
          if (loser.status === 409 && loser.error?.code === 'ORDER_BUSY') {
            // 依回應 Retry-After 秒數等待，非等待一致性（e2e-cycle 20261227-0347 A4）
            retryAfter = loser.retryAfter;
            expect(retryAfter, 'ORDER_BUSY 的 Retry-After').toBe('1');
            await new Promise((res) => setTimeout(res, Number(retryAfter) * 1000));
            if (f3.ok) e29 = await sendE29();
            else f3 = await sendF3();
            busyRetried = f3.ok ? 'E29' : 'F3';
            expect([f3.ok, e29.ok].filter(Boolean), '重送後仍恰一方成功').toHaveLength(1);
          }
          const ins = await stableInspect(request, r.orderId);
          const v2 = ins.fulfill.visits.find((v) => v.visitId === r.V[1])?.status;
          if (f3.ok) {
            expect(f3.body.status).toBe('IN_PROGRESS');
            expectApiError(e29, 409, 'VISITS_NOT_FINISHED', { visitIds: [r.V[1]] });
            expect(ins.status).toBe('DISPUTED');
            expect(v2).toBe('IN_PROGRESS');
          } else {
            expect(e29.body).toMatchObject({ status: 'COMPLETED' });
            expect(v2).toBe('CANCELLED');
            expectApiError(f3, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'COMPLETED' });
          }
          return {
            winner: f3.ok ? 'SITTER' : 'ADMIN',
            first,
            busyRetried,
            retryAfter,
            f3: statusAndCode(f3),
            e29: statusAndCode(e29),
            orderStatus: ins.status,
            v2
          };
        }
      );
    }

    const seq = await apiStep('前置：M-SEQ（同 M-RACE）', mkRace);
    await apiStep('AM-26 admin E29 先完成 → 200 COMPLETED', async () => {
      const r = unwrap(
        await orderApi.adminMediate(request, admin, seq.orderId, { basis: '先調解' }),
        'E29'
      );
      expect(r.status).toBe('COMPLETED');
      return r;
    });
    const sitterPage = await openBrowserAs(browser, p.sitter);
    await step('AM-26 保母開 V2 行程頁：無開始入口', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${seq.orderId}/visits/${seq.V[1]}`);
      await expect(sitterPage.getByTestId('sitter-visit-panel-status')).toBeVisible();
      await expect(sitterPage.getByTestId('sitter-visit-panel-btn-start')).toHaveCount(0);
    });
    await apiStep(
      'AM-26 F3 開始 V2 → 409 ORDER_STATE_CONFLICT COMPLETED；V2 CANCELLED',
      async () => {
        const r = await fulfillApi.startVisit(request, p.sitter, seq.orderId, seq.V[1]);
        expectApiError(r, 409, 'ORDER_STATE_CONFLICT', { currentStatus: 'COMPLETED' });
        const ins = await inspectOrder(request, seq.orderId);
        expect(ins.fulfill.visits.find((v) => v.visitId === seq.V[1])?.status).toBe('CANCELLED');
        return statusAndCode(r);
      }
    );

    await sitterPage.context().close();
  });

  // --------------------------------------------------------------------------
  test('§2.6 補款爭議調解與通知（AR-03、AR-04、AR-21、AR-24、AR-25、AR-33：M-SUP，ownerQ / sitterQ）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision ownerQ / sitterQ（兩者 ORDER_AFFAIR 關）', () =>
      setupParties(request, {
        owner: 'ownerq',
        sitter: 'sitterq',
        ownerEmail: false,
        sitterEmail: false
      })
    );
    guardTaipeiMidnight(p.serverTime);
    const admin = await apiStep('前置：provision admin', () => provisionAdmin(request, 'admin'));
    const sup = await apiStep(
      '前置：M-SUP（n=3 → DONE+LOG(V1) → SUP_SUB → DISPUTE(owner, 保母未核對補款)）',
      async () => {
        const o = await mkConfirmed(request, p, 3);
        await doneLog(request, o.V[0]);
        const addItems = [{ date: addDaysYmd(p.D, 7), planId: p.P, dailyCount: 1, petIds: [p.M1] }];
        const m = unwrap(
          await orderApi.initiateModification(request, p.owner, o.orderId, {
            type: 'CHANGE',
            addItems,
            reason: '測試'
          }),
          'E17'
        );
        unwrap(
          await orderApi.quoteModification(request, p.sitter, o.orderId, m.modificationId, {
            addItems
          }),
          'E20'
        );
        const a = unwrap(
          await orderApi.acceptModification(request, p.owner, o.orderId, m.modificationId),
          'E23'
        );
        expect(a.status).toBe('AWAITING_SUPPLEMENT');
        const S = a.payment?.paymentId ?? '';
        const sub = unwrap(
          await orderApi.submitPaymentProof(request, p.owner, o.orderId, S, {
            lastFive: '54321',
            file: pngUpload()
          }),
          'E11 S'
        );
        unwrap(
          await shiftOrderTime(request, o.orderId, {
            target: 'SUBMISSION_AT',
            submissionId: sub.submissionId,
            minutes: -(72 * 60 + 1)
          }),
          'SHIFT SUBMISSION_AT'
        );
        const taskId = await dispute(request, p, p.owner, o.orderId, '保母未核對補款');
        return { ...o, mod: m.modificationId, S, taskId };
      }
    );

    const adminPage = await openBrowserAs(browser, admin);
    const before = await stableInspect(request, sup.orderId);
    const paysBefore = unwrap(await orderApi.listPayments(request, p.owner, sup.orderId), 'E10');
    const e29 = trackApiCalls(adminPage, 'POST', `/api/admin/orders/${sup.orderId}/mediation`);
    await step(
      'AR-03 ADMIN_OPEN(M-SUP)：補款 S 無匯出選項；依據「補款爭議由雙方自行處理」→ 確認框「將結案」',
      adminPage,
      async () => {
        await adminOpen(adminPage, sup.orderId);
        await expect(
          adminPage.locator(`[data-testid^="admin-mediation-refund-${sup.S}-"]`)
        ).toHaveCount(0);
        await fillMediation(adminPage, { basis: '補款爭議由雙方自行處理' });
        await openMediationDialog(adminPage);
        await expect(adminPage.getByTestId('admin-mediation-confirm-dialog-outcome')).toHaveText(
          OUTCOME_COMPLETED
        );
      }
    );
    await step('AR-03 確認：結果「無調解退款」', adminPage, async () => {
      await adminPage.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
      const result = adminPage.getByTestId('admin-order-mediation-result');
      await expect(result).toContainText('已結案');
      await expect(result).toContainText('無調解退款');
    });
    await apiStep(
      'AR-03 E29 200 COMPLETED adjustmentPaymentIds=[]；E10 S VOID、無新 payment；E19 REJECTED',
      async () => {
        const res = await responseOf<{ status: string; adjustmentPaymentIds: string[] }>(
          await expectSingleCall(e29, 'E29', 200)
        );
        expect(res).toMatchObject({ status: 'COMPLETED', adjustmentPaymentIds: [] });
        const pays = unwrap(await orderApi.listPayments(request, p.owner, sup.orderId), 'E10');
        expect(pays.find((x) => x.paymentId === sup.S)?.status).toBe('VOID');
        expect(pays.map((x) => x.paymentId).sort()).toEqual(
          paysBefore.map((x) => x.paymentId).sort()
        );
        expect(
          unwrap(await orderApi.getModification(request, p.owner, sup.orderId, sup.mod), 'E19')
            .status
        ).toBe('REJECTED');
        return res;
      }
    );
    await apiStep(
      'AR-04 ORDER_MEDIATED 2（非必寄，C11 後 SKIPPED_PREFERENCE）+ SUPPLEMENT_VOIDED_BY_ADMIN 2（必寄，C11 前 PENDING、後 SUPPRESSED_TEST）；NT1 文案',
      async () => {
        const ins = await awaitInspect(
          request,
          sup.orderId,
          (i) =>
            countNotifications(i, 'ORDER_MEDIATED') -
              countNotifications(before, 'ORDER_MEDIATED') >=
              2 &&
            countNotifications(i, 'SUPPLEMENT_VOIDED_BY_ADMIN') -
              countNotifications(before, 'SUPPLEMENT_VOIDED_BY_ADMIN') >=
              2
        );
        const of = (i: OrderInspection, t: string) => i.notifications.filter((n) => n.type === t);
        expect(of(ins, 'ORDER_MEDIATED')).toHaveLength(2);
        expect(of(ins, 'SUPPLEMENT_VOIDED_BY_ADMIN')).toHaveLength(2);
        for (const n of of(ins, 'ORDER_MEDIATED')) expect(n.mandatory).toBe(false);
        for (const n of of(ins, 'SUPPLEMENT_VOIDED_BY_ADMIN')) {
          expect(n.mandatory).toBe(true);
          expect(n.emailStatus, 'C11 前必寄者 PENDING').toBe('PENDING');
        }
        unwrap(await runEmailDispatch(request, { recipientUserId: p.owner.userId }), 'C11 ownerQ');
        unwrap(
          await runEmailDispatch(request, { recipientUserId: p.sitter.userId }),
          'C11 sitterQ'
        );
        const after = await awaitInspect(request, sup.orderId, (i) =>
          [...of(i, 'ORDER_MEDIATED'), ...of(i, 'SUPPLEMENT_VOIDED_BY_ADMIN')].every(
            (n) => n.emailStatus !== 'PENDING'
          )
        );
        for (const n of of(after, 'ORDER_MEDIATED'))
          expect(n.emailStatus).toBe('SKIPPED_PREFERENCE');
        for (const n of of(after, 'SUPPLEMENT_VOIDED_BY_ADMIN'))
          expect(n.emailStatus).toBe('SUPPRESSED_TEST');
        const nts = await Promise.all([
          awaitNotification(request, p.owner, {
            type: 'SUPPLEMENT_VOIDED_BY_ADMIN',
            role: 'OWNER',
            predicate: (n) => n.relatedOrderId === sup.orderId
          }),
          awaitNotification(request, p.sitter, {
            type: 'SUPPLEMENT_VOIDED_BY_ADMIN',
            role: 'SITTER',
            predicate: (n) => n.relatedOrderId === sup.orderId
          })
        ]);
        for (const n of nts) expect(n.content).toContain('此筆補款由雙方自行處理');
        return {
          before: ins.notifications
            .filter((n) => ['ORDER_MEDIATED', 'SUPPLEMENT_VOIDED_BY_ADMIN'].includes(n.type ?? ''))
            .map((n) => [n.type, n.recipientRole, n.mandatory, n.emailStatus]),
          after: after.notifications
            .filter((n) => ['ORDER_MEDIATED', 'SUPPLEMENT_VOIDED_BY_ADMIN'].includes(n.type ?? ''))
            .map((n) => [n.type, n.recipientRole, n.emailStatus]),
          nt1: nts.map((n) => n.content)
        };
      }
    );
    await apiStep(
      'AR-21 ownerQ E19（MS，純新增補款變更）→ 200 REJECTED、endedReason=ADMIN_MEDIATED、allowedActions=[]',
      async () => {
        const r = await orderApi.getModification(request, p.owner, sup.orderId, sup.mod);
        expect(r.status).toBe(200);
        expect(r.body).toMatchObject({
          status: 'REJECTED',
          endedReason: 'ADMIN_MEDIATED',
          allowedActions: []
        });
        return { status: r.status, MS: sup.mod, body: r.body };
      }
    );

    // ---- AR-24 / AR-25 MS 協商頁「應補款 $ 500（未執行）」（PRD-020 AC-3.7）；補款 S VOID 快照為 0（PRD-007 AC-1.1） ----
    const supDiff = async (page: Page) => {
      const res = await gotoModification(page, sup.orderId, sup.mod);
      const status = await expectMediatedStatus(
        page.getByTestId('modification-detail-status'),
        page.getByTestId('modification-detail-mediated-note')
      );
      const diff = await expectDiffCard(page, {
        diffText: '應補款 $ 500',
        mediated: true,
        amounts: ['$ 2,000', '$ 1,500'],
        absent: ['應退款']
      });
      const buttons = await expectNoModificationActions(page);
      expect(res).toMatchObject({
        status: 'REJECTED',
        endedReason: 'ADMIN_MEDIATED',
        newTotalAmount: 2000,
        netPaid: 1500,
        diff: 500
      });
      expect(res.payment?.paymentId).toBe(sup.S);
      await page.getByTestId('modification-detail-diff').scrollIntoViewIfNeeded();
      return { status, diff, buttons, e19: modAmounts(res) };
    };
    /** 協商頁補款區塊：payment-block-* 恰 1 個且為 S；S 快照為 0；頁面 E10 S SUPPLEMENT VOID、有 voidedAt、無 accountSnapshot */
    const supPaymentBlock = async (page: Page, e10: TrackedCall[]) => {
      const blocks = page.locator('[data-testid^="payment-block-"]');
      await expect(page.getByTestId(`payment-block-${sup.S}`)).toBeVisible();
      await expect(blocks).toHaveCount(1);
      const snap = await expectPartySnapshotZero(page, sup.S);
      const pays = await okResponseOf<PaymentView[]>(e10, 'E10（協商頁）');
      const S = expectApiNoSnapshot(paymentOf(pays, sup.S));
      expect(S).toMatchObject({ purpose: 'SUPPLEMENT', status: 'VOID' });
      expect(S.voidedAt, 'S voidedAt').toBeTruthy();
      return {
        blockIds: await blocks.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid'))),
        snap,
        e10S: { ...payBrief(S), voidedAt: S.voidedAt, hasAccountSnapshot: 'accountSnapshot' in S }
      };
    };
    const ownerQPage = await openBrowserAs(browser, p.owner);
    const ownerQE10 = trackApiCalls(ownerQPage, 'GET', `/api/orders/${sup.orderId}/payments`);
    await step(
      'AR-24 ownerQ /orders/{M-SUP}/modifications/{MS}：平台調解結束；金額卡「應補款 $ 500（未執行）」、$ 2,000 / $ 1,500、無「應退款」；無動作按鈕；頁面 E19 議定值 2000 / 1500 / 500、payment = S',
      ownerQPage,
      () => supDiff(ownerQPage)
    );
    const ar24 = await step(
      'AR-24 ownerQ 協商頁補款區塊：payment-block 恰 1 個（S）、快照為 0；頁面 E10 S SUPPLEMENT VOID、有 voidedAt、不含 accountSnapshot',
      ownerQPage,
      () => supPaymentBlock(ownerQPage, ownerQE10)
    );
    const sitterQPage = await openBrowserAs(browser, p.sitter);
    const sitterQE10 = trackApiCalls(sitterQPage, 'GET', `/api/orders/${sup.orderId}/payments`);
    await step(
      'AR-25 sitterQ /orders/{M-SUP}/modifications/{MS}：同 AR-24（SITTER token）',
      sitterQPage,
      () => supDiff(sitterQPage)
    );
    const ar25 = await step(
      'AR-25 sitterQ 協商頁補款區塊：同 AR-24（S 快照為 0；頁面 E10 以 SITTER token 不含 accountSnapshot）',
      sitterQPage,
      () => supPaymentBlock(sitterQPage, sitterQE10)
    );

    // ---- AR-33 ADMIN 看調解作廢 VOID 補款 S 與 VERIFIED INITIAL：兩筆快照四欄（PRD-007 AC-2.7） ----
    const adminE10s = trackApiCalls(adminPage, 'GET', `/api/orders/${sup.orderId}/payments`);
    let ar33Detail: OrderDetail | undefined;
    await step(
      'AR-33 ADMIN_OPEN(M-SUP) 付款區：I（VERIFIED）、S（VOID「已作廢」）兩容器快照四欄；無調解 / 作廢入口',
      adminPage,
      async () => {
        const { detail } = await adminOpen(adminPage, sup.orderId);
        ar33Detail = detail;
        const I = await expectAdminSnapshotFour(adminPage, sup.initialId);
        const S = await expectAdminSnapshotFour(adminPage, sup.S);
        const sStatus = adminPage
          .getByTestId(`payment-block-${sup.S}`)
          .getByTestId('payment-status');
        await expect(sStatus).toHaveText('已作廢');
        await expect(adminPage.getByTestId('admin-mediation-btn-submit')).toHaveCount(0);
        await expect(adminPage.getByTestId('btn-admin-void')).toHaveCount(0);
        await adminPage.getByTestId(`payment-block-${sup.S}`).scrollIntoViewIfNeeded();
        return { I, S, sStatus: await sStatus.innerText() };
      }
    );
    await apiStep(
      'AR-33 頁面 E27：COMPLETED、allowedActions=[]、待辦 RESOLVED；payments S SUPPLEMENT VOID 與 I INITIAL VERIFIED 皆 accountSnapshot 四欄（頁面 E10 同）；同筆 S 對 ownerQ / sitterQ 無 accountSnapshot（AR-24 / AR-25）',
      async () => {
        expect(ar33Detail).toBeDefined();
        const d = ar33Detail as OrderDetail;
        expect(d.status).toBe('COMPLETED');
        expect(d.allowedActions ?? []).toEqual([]);
        const tasks = d.adminTasks ?? [];
        expect(tasks.find((t) => t.taskId === sup.taskId)?.status).toBe('RESOLVED');
        expect(tasks.filter((t) => t.status !== 'RESOLVED')).toEqual([]);
        const S = expectApiSnapshot(paymentOf(d.payments, sup.S), DEFAULT_PAYOUT_ACCOUNT);
        expect(S).toMatchObject({ purpose: 'SUPPLEMENT', status: 'VOID' });
        const I = expectApiSnapshot(paymentOf(d.payments, sup.initialId), DEFAULT_PAYOUT_ACCOUNT);
        expect(I).toMatchObject({ purpose: 'INITIAL', status: 'VERIFIED' });
        const pageE10 = await okResponseOf<PaymentView[]>(adminE10s, 'E10（ADMIN 頁）');
        expectApiSnapshot(paymentOf(pageE10, sup.S), DEFAULT_PAYOUT_ACCOUNT);
        expectApiSnapshot(paymentOf(pageE10, sup.initialId), DEFAULT_PAYOUT_ACCOUNT);
        expect(ar24.e10S.hasAccountSnapshot).toBe(false);
        expect(ar25.e10S.hasAccountSnapshot).toBe(false);
        return {
          e27: {
            status: d.status,
            allowedActions: d.allowedActions ?? [],
            adminTasks: d.adminTasks
          },
          e27S: { ...payBrief(S), accountSnapshot: S.accountSnapshot },
          e27I: { ...payBrief(I), accountSnapshot: I.accountSnapshot },
          partyS: { owner: ar24.e10S, sitter: ar25.e10S }
        };
      }
    );

    await adminPage.context().close();
    await ownerQPage.context().close();
    await sitterQPage.context().close();
  });

  // --------------------------------------------------------------------------
  test('§2.6.1 調解結束的變更顯示（AR-09 ~ AR-19、AR-22、AR-23：M-END，M0 對照組）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision ownerA / sitterA', () =>
      setupParties(request, {
        owner: 'owner',
        sitter: 'sitter',
        ownerEmail: false,
        sitterEmail: true
      })
    );
    guardTaipeiMidnight(p.serverTime);
    const admin = await apiStep('前置：provision admin', () => provisionAdmin(request, 'admin'));

    // ---- AR-09 造 M-END（§1.3）：MK-CONFIRMED(3) → OWNER_REJ(V2) → DONE+LOG(V1) → REFUND_WAIT(V3) → DISPUTE(owner) ----
    const end = await apiStep(
      'AR-09 造 M-END：OWNER_REJ(V2)=M0（E17 201 REQUESTED / E21 200 REJECTED）→ DONE+LOG(V1) → REFUND_WAIT(V3)=M1（E17 201 / E23 200 AWAITING_REFUND）→ E24 200 DISPUTED',
      async () => {
        const o = await mkConfirmed(request, p, 3);
        const [V1, V2, V3] = o.V;
        const total0 = (await inspectOrder(request, o.orderId)).totalAmount;
        // OWNER_REJ(o, s, V2)
        const e17m0 = await orderApi.initiateModification(request, p.owner, o.orderId, {
          type: 'CHANGE',
          removeVisitIds: [V2],
          reason: 'M0 對照組'
        });
        expect(e17m0.status).toBe(201);
        expect(e17m0.body).toMatchObject({ status: 'REQUESTED', initiatedBy: 'OWNER' });
        const M0 = e17m0.body.modificationId;
        const e21 = await orderApi.rejectModification(
          request,
          p.sitter,
          o.orderId,
          M0,
          '當週無法服務'
        );
        expect(e21.status).toBe(200);
        expect(e21.body.status).toBe('REJECTED');
        expect(e21.body.endedAt).toBeTruthy();
        const afterRej = await inspectOrder(request, o.orderId);
        expect(afterRej.fulfill.visits.find((v) => v.visitId === V2)?.status).toBe('PENDING');
        expect(afterRej.totalAmount).toBe(total0);
        // DONE+LOG(V1)
        await doneLog(request, V1);
        // REFUND_WAIT(o, s, [V3])
        const e17m1 = await orderApi.initiateModification(request, p.sitter, o.orderId, {
          type: 'CHANGE',
          removeVisitIds: [V3],
          reason: '測試'
        });
        expect(e17m1.status).toBe(201);
        const M1 = e17m1.body.modificationId;
        const e23 = await orderApi.acceptModification(request, p.owner, o.orderId, M1);
        expect(e23.status).toBe(200);
        expect(e23.body.status).toBe('AWAITING_REFUND');
        expect(e23.body.payment).toMatchObject({ direction: 'REFUND', amount: 500 });
        // DISPUTE(owner, 保母遲未退款)
        const e24 = await orderApi.openPaymentDispute(request, p.owner, o.orderId, '保母遲未退款');
        expect(e24.status).toBe(200);
        expect(e24.body.status).toBe('DISPUTED');
        await awaitOrderStatus(request, p.owner, o.orderId, ['DISPUTED']);
        return {
          ...o,
          M0,
          M1,
          R: e23.body.payment?.paymentId ?? '',
          taskId: e24.body.adminTaskId,
          e21EndedAt: e21.body.endedAt,
          responses: {
            e17m0: { status: e17m0.status, body: e17m0.body },
            e21: { status: e21.status, body: e21.body },
            e17m1: { status: e17m1.status, body: e17m1.body },
            e23: { status: e23.status, body: e23.body },
            e24: { status: e24.status, body: e24.body }
          }
        };
      }
    );
    const [V1, V2, V3] = end.V;
    const { M0, M1 } = end;

    const before = await apiStep(
      'AR-09 調解前基準：ownerA E18 恰 2 筆（M1、M0）皆無 endedReason 鍵；E19（M0）rejectReason、allowedActions=[]；INSPECT DISPUTED、V1 DONE / V2 PENDING / V3 CANCELLED、1 筆 OPEN 待辦',
      async () => {
        const list = unwrap(await orderApi.listModifications(request, p.owner, end.orderId), 'E18');
        expect(list.map((m) => m.modificationId)).toEqual([M1, M0]);
        expect(list[0].status).toBe('AWAITING_REFUND');
        expect(list[0]).not.toHaveProperty('endedReason');
        expect(list[1].status).toBe('REJECTED');
        expect(list[1]).not.toHaveProperty('endedReason');
        const m0 = unwrap(await orderApi.getModification(request, p.owner, end.orderId, M0), 'E19');
        expect(m0).toMatchObject({ rejectReason: '當週無法服務', allowedActions: [] });
        expect(m0).not.toHaveProperty('endedReason');
        const m1 = unwrap(await orderApi.getModification(request, p.owner, end.orderId, M1), 'E19');
        expect(m1.status).toBe('AWAITING_REFUND');
        expect(m1).not.toHaveProperty('endedReason');
        const ins = await stableInspect(request, end.orderId);
        expect(ins.status).toBe('DISPUTED');
        const vs = Object.fromEntries(ins.fulfill.visits.map((v) => [v.visitId, v.status]));
        expect(vs).toEqual({ [V1]: 'DONE', [V2]: 'PENDING', [V3]: 'CANCELLED' });
        expect(ins.adminTasks.map((t) => [t.type, t.status])).toEqual([
          ['MODIFICATION_PAYMENT_DISPUTE', 'OPEN']
        ]);
        return { inspect: ins, e18: list, e19M0: m0, e19M1: m1 };
      }
    );

    // ---- AR-22 調解前：M1 協商頁差額不加註、飼主 UNPAID 退款提示 1 ----
    const base = await apiStep(
      'AR-22 調解前 ownerA E19（M1）基準：AWAITING_REFUND、newTotalAmount=1000、netPaid=1500、diff=-500、無 endedReason 鍵；payment = INSPECT 的 MODIFICATION_REFUND（UNPAID、500）',
      async () => {
        const m1 = unwrap(await orderApi.getModification(request, p.owner, end.orderId, M1), 'E19');
        expect(m1).toMatchObject({
          status: 'AWAITING_REFUND',
          newTotalAmount: 1000,
          netPaid: 1500,
          diff: -500
        });
        expect(m1).not.toHaveProperty('endedReason');
        const refund = before.inspect.payments.find((x) => x.purpose === 'MODIFICATION_REFUND');
        expect(refund).toMatchObject({ paymentId: end.R, status: 'UNPAID', amount: 500 });
        expect(m1.payment?.paymentId).toBe(refund?.paymentId);
        return { e19M1: modAmounts(m1), inspectRefund: refund };
      }
    );
    const ownerPage = await openBrowserAs(browser, p.owner);
    await step(
      'AR-22 飼主 /orders/{M-END}/modifications/{M1}（DISPUTED）：差額不加註「應退款 $ 500」、$ 1,000 / $ 1,500；payment-block-{R} 飼主提示「請將退款帳號提供給保母」',
      ownerPage,
      async () => {
        const res = await gotoModification(ownerPage, end.orderId, M1);
        expect(modAmounts(res)).toEqual(base.e19M1);
        const chip = ownerPage.getByTestId('modification-detail-status');
        await expect(chip).toHaveAttribute('data-status', 'AWAITING_REFUND');
        expect(await chip.getAttribute('data-ended-reason')).toBeNull();
        const diff = await expectDiffCard(ownerPage, {
          diffText: '應退款 $ 500',
          mediated: false,
          amounts: ['$ 1,000', '$ 1,500']
        });
        const block = ownerPage.getByTestId(`payment-block-${end.R}`);
        await expect(block).toBeVisible();
        const hint = block.getByTestId('payment-refund-account-hint');
        await expect(hint).toHaveCount(1);
        await expect(hint).toHaveText(HINT_OWNER);
        await expect(block.getByText(HINT_SITTER)).toHaveCount(0);
        await block.scrollIntoViewIfNeeded();
        return {
          chip: await chipAttrs(chip),
          diff,
          refundBlock: { paymentId: end.R, hint: await hint.textContent() },
          e19: modAmounts(res)
        };
      }
    );

    const ar10 = await apiStep(
      'AR-10 admin E29（basis=雙方同意退還第二天費用、adjustment 500）→ 200 COMPLETED；INSPECT V2 CANCELLED、待辦 RESOLVED / ADMIN_MEDIATED、ORDER_MEDIATED rejectedModificationIds=[M1]',
      async () => {
        const r = await orderApi.adminMediate(request, admin, end.orderId, {
          basis: '雙方同意退還第二天費用',
          adjustment: { amount: 500 }
        });
        expect(r.status).toBe(200);
        expect(r.body.status).toBe('COMPLETED');
        expect(r.body.adjustmentPaymentIds).toHaveLength(1);
        const after = await awaitInspect(
          request,
          end.orderId,
          (i) => i.status === 'COMPLETED' && logDelta(before.inspect, i, 'ORDER_MEDIATED') >= 1
        );
        const vs = Object.fromEntries(after.fulfill.visits.map((v) => [v.visitId, v.status]));
        expect(vs).toEqual({ [V1]: 'DONE', [V2]: 'CANCELLED', [V3]: 'CANCELLED' });
        expect(after.adminTasks.find((t) => t.taskId === end.taskId)).toMatchObject({
          status: 'RESOLVED',
          resolution: 'ADMIN_MEDIATED'
        });
        expect(logDelta(before.inspect, after, 'ORDER_MEDIATED')).toBe(1);
        const log = lastLog(after, 'ORDER_MEDIATED');
        expect(log?.payload?.rejectedModificationIds).toEqual([M1]);
        return {
          e29: { status: r.status, body: r.body, idempotencyKey: !!r.idempotencyKey },
          ADJ: r.body.adjustmentPaymentIds[0],
          visits: vs,
          adminTasks: after.adminTasks,
          log
        };
      }
    );

    await apiStep(
      'AR-11 OWNER / SITTER / ADMIN 各 E19（M1）與 E19（M0）共 6 次：M1 ADMIN_MEDIATED、無 rejectReason；M0 無 endedReason、rejectReason 與 endedAt 不變',
      async () => {
        const who = { OWNER: p.owner, SITTER: p.sitter, ADMIN: admin };
        const out: Record<string, { status: number; body: ModificationDetail }> = {};
        for (const [role, acct] of Object.entries(who)) {
          for (const [name, id] of [
            ['M1', M1],
            ['M0', M0]
          ]) {
            const r = await orderApi.getModification(request, acct, end.orderId, id);
            expect(r.status, `${role} E19 ${name}`).toBe(200);
            out[`${role}-${name}`] = { status: r.status, body: r.body };
          }
        }
        const m1s = Object.keys(who).map((role) => out[`${role}-M1`].body);
        for (const m of m1s) {
          expect(m).toMatchObject({
            status: 'REJECTED',
            endedReason: 'ADMIN_MEDIATED',
            allowedActions: []
          });
          expect(m.endedAt).toBeTruthy();
          expect(m).not.toHaveProperty('rejectReason');
        }
        const triple = (m: ModificationDetail) => [m.status, m.endedReason, m.endedAt];
        expect(triple(m1s[1])).toEqual(triple(m1s[0]));
        expect(triple(m1s[2])).toEqual(triple(m1s[0]));
        for (const role of Object.keys(who)) {
          const m = out[`${role}-M0`].body;
          expect(m.status).toBe('REJECTED');
          expect(m).not.toHaveProperty('endedReason');
          expect(m.rejectReason).toBe('當週無法服務');
          // E21 回應（寫入時）與 E19（讀 DB）的時間字串精度可能不同，以同一瞬間（ms）比對，原值附於證據
          expect(Date.parse(m.endedAt ?? ''), `${role} M0 endedAt = AR-09 E21`).toBe(
            Date.parse(end.e21EndedAt)
          );
        }
        return { e21EndedAt: end.e21EndedAt, responses: out };
      }
    );

    const ar12 = await apiStep(
      'AR-12 OWNER / SITTER / ADMIN E18 皆 [M1, M0] 且完全相同；E27 modifications[] 與 E18 相同、allowedActions=[]',
      async () => {
        const lists: ModificationSummary[][] = [];
        for (const acct of [p.owner, p.sitter, admin]) {
          lists.push(unwrap(await orderApi.listModifications(request, acct, end.orderId), 'E18'));
        }
        const [own] = lists;
        expect(own.map((m) => m.modificationId)).toEqual([M1, M0]);
        expect(own[0]).toMatchObject({ status: 'REJECTED', endedReason: 'ADMIN_MEDIATED' });
        expect(own[1].status).toBe('REJECTED');
        expect(own[1]).not.toHaveProperty('endedReason');
        expect(lists[1]).toEqual(own);
        expect(lists[2]).toEqual(own);
        const e27 = unwrap(await orderApi.getAdminOrder(request, admin, end.orderId), 'E27');
        const byId = (xs: ModificationSummary[] | undefined, id: string) =>
          (xs ?? []).find((m) => m.modificationId === id);
        expect(pickMod(byId(e27.modifications, M1))).toEqual(pickMod(own[0]));
        expect(pickMod(byId(e27.modifications, M0))).toEqual(pickMod(own[1]));
        expect(byId(e27.modifications, M0)).not.toHaveProperty('endedReason');
        expect(e27.allowedActions ?? []).toEqual([]);
        return {
          e18: own,
          e18Equal: true,
          e27Modifications: e27.modifications,
          e27AllowedActions: e27.allowedActions ?? []
        };
      }
    );

    // ---- AR-13 ADMIN 變更歷史列（不可點） ----
    const adminPage = await openBrowserAs(browser, admin);
    // AR-23 讀頁面 E10 回應：追蹤須在 AR-13 開頁前掛上
    const adminE10 = trackApiCalls(adminPage, 'GET', `/api/orders/${end.orderId}/payments`);
    let adminDetail: OrderDetail | undefined;
    await step(
      'AR-13 ADMIN_OPEN(M-END) 變更歷史：M1 平台調解結束（neutral）+ 說明、M0 已拒絕（danger）；兩列非連結',
      adminPage,
      async () => {
        const { detail } = await adminOpen(adminPage, end.orderId);
        adminDetail = detail;
        const byId = (id: string) => detail.modifications?.find((m) => m.modificationId === id);
        expect(pickMod(byId(M1))).toEqual(pickMod(ar12.e18[0]));
        expect(pickMod(byId(M0))).toEqual(pickMod(ar12.e18[1]));
        const rows = await expectHistoryRows(adminPage, M1, M0);
        const clickable: Record<string, unknown> = {};
        for (const id of [M1, M0]) {
          const row = adminPage.getByTestId(`modification-history-item-${id}`);
          await expect(row.locator('a[href]')).toHaveCount(0);
          const tag = await row.evaluate((el) => el.tagName);
          expect(tag).not.toBe('A');
          const role = await row.getAttribute('role');
          expect(['link', 'button']).not.toContain(role);
          clickable[id] = { anchors: await row.locator('a[href]').count(), tag, role };
        }
        await adminPage.getByTestId(`modification-history-item-${M1}`).scrollIntoViewIfNeeded();
        return { rows, clickable, e27AllowedActions: detail.allowedActions ?? [] };
      }
    );
    await step(
      'AR-13 點 M1 列本身：500 ms 內無導覽、無 E19 請求，URL 仍為 /admin/orders/{M-END}',
      adminPage,
      async () => {
        const navs: string[] = [];
        adminPage.on('framenavigated', (f) => {
          if (f === adminPage.mainFrame()) navs.push(new URL(f.url()).pathname);
        });
        const e19Reqs: string[] = [];
        adminPage.on('request', (r) => {
          const path = new URL(r.url()).pathname;
          if (path.startsWith(`/api/orders/${end.orderId}/modifications/`)) e19Reqs.push(path);
        });
        await adminPage.getByTestId(`modification-history-item-${M1}`).click();
        // 「等 500 ms」以有界的導覽等待實作：500 ms 內離開 /admin/orders/{M-END} 即失敗
        const navigated = await adminPage
          .waitForURL((u) => u.pathname !== `/admin/orders/${end.orderId}`, { timeout: 500 })
          .then(
            () => true,
            () => false
          );
        expect(navigated).toBe(false);
        await expect(adminPage).toHaveURL((u) => u.pathname === `/admin/orders/${end.orderId}`);
        await expect(adminPage.getByTestId('admin-order-detail')).toBeVisible();
        expect(navs.filter((n) => n.startsWith(`/orders/${end.orderId}/modifications`))).toEqual(
          []
        );
        expect(e19Reqs).toEqual([]);
        return { url: new URL(adminPage.url()).pathname, navs, e19Reqs };
      }
    );

    // ---- AR-23 ADMIN 付款區 I / R / ADJ 提示 0、I 快照四欄、R / ADJ 快照 0；服務期間單日期 ----
    const ADJ = ar10.ADJ;
    const V1Date = (await sortedVisits(request, p.owner, end.orderId))[0].serviceDate;
    await step(
      'AR-23 ADMIN 付款區 I / R / ADJ 三筆 payment-block 可見、各自退款提示 0；I 快照四欄、R / ADJ 快照 0；全頁提示 0、不含「（未執行）」',
      adminPage,
      async () => {
        const detail = adminPage.getByTestId('admin-order-detail');
        const blocks = [];
        for (const id of [end.initialId, end.R, ADJ]) {
          await adminPage.getByTestId(`payment-block-${id}`).scrollIntoViewIfNeeded();
          blocks.push(await expectNoRefundHint(adminPage, id));
        }
        const snapshotI = await expectAdminSnapshotFour(adminPage, end.initialId);
        const snapshotR = await expectPartySnapshotZero(adminPage, end.R);
        const snapshotADJ = await expectPartySnapshotZero(adminPage, ADJ);
        await expect(detail.getByTestId('payment-refund-account-hint')).toHaveCount(0);
        await expect(detail).not.toContainText(NOT_EXECUTED);
        await adminPage.getByTestId(`payment-block-${ADJ}`).scrollIntoViewIfNeeded();
        return {
          blocks,
          snapshot: { I: snapshotI, R: snapshotR, ADJ: snapshotADJ },
          pageHintCount: await detail.getByTestId('payment-refund-account-hint').count()
        };
      }
    );
    await step(
      'AR-23 ADMIN 頁首 admin-order-service-period = V1 serviceDate（單一日期、不含 ~）',
      adminPage,
      async () => {
        const period = await expectServicePeriod(adminPage, 'ADMIN', V1Date);
        const el = adminPage.getByTestId('admin-order-service-period');
        await expect(el).not.toContainText('~');
        await el.scrollIntoViewIfNeeded();
        return { ...period, V1ServiceDate: V1Date };
      }
    );
    await apiStep(
      'AR-23 頁面 E27 firstServiceDate = lastServiceDate = V1；頁面 E27 / E10：I INITIAL VERIFIED 快照四欄、R MODIFICATION_REFUND VOID 無快照、ADJ ADMIN_ADJUSTMENT / ADMIN_ADJUSTMENT VERIFIED 500 無快照',
      async () => {
        expect(adminDetail).toBeDefined();
        expect(adminDetail?.firstServiceDate).toBe(V1Date);
        expect(adminDetail?.lastServiceDate).toBe(V1Date);
        const pageE10 = await okResponseOf<PaymentView[]>(adminE10, 'E10（ADMIN 頁）');
        const check = (pays: PaymentView[] | undefined) => {
          const I = expectApiSnapshot(paymentOf(pays, end.initialId), DEFAULT_PAYOUT_ACCOUNT);
          expect(I).toMatchObject({ purpose: 'INITIAL', status: 'VERIFIED' });
          const R = expectApiNoSnapshot(paymentOf(pays, end.R));
          expect(R).toMatchObject({ purpose: 'MODIFICATION_REFUND', status: 'VOID' });
          const adj = expectApiNoSnapshot(paymentOf(pays, ADJ));
          expect(adj).toMatchObject({
            purpose: 'ADMIN_ADJUSTMENT',
            method: 'ADMIN_ADJUSTMENT',
            status: 'VERIFIED',
            amount: 500
          });
          return {
            I: { ...payBrief(I), accountSnapshot: I.accountSnapshot },
            R: { ...payBrief(R), hasAccountSnapshot: 'accountSnapshot' in R },
            ADJ: { ...payBrief(adj), hasAccountSnapshot: 'accountSnapshot' in adj }
          };
        };
        return {
          e27: {
            firstServiceDate: adminDetail?.firstServiceDate,
            lastServiceDate: adminDetail?.lastServiceDate,
            payments: check(adminDetail?.payments)
          },
          V1ServiceDate: V1Date,
          e10: check(pageE10)
        };
      }
    );

    /** AR-15 / AR-18 第 2 張：調解結束的 M1 協商頁金額卡加註、R 提示 0、無 ADJ block；E19 金額 = AR-22 基準、E10 R VOID */
    const expectMediatedAmountsAndRefund = async (
      page: Page,
      e10: TrackedCall[],
      e19: ModificationDetail
    ) => {
      expect(modAmounts(e19)).toMatchObject({
        newTotalAmount: base.e19M1.newTotalAmount,
        netPaid: base.e19M1.netPaid,
        diff: base.e19M1.diff,
        paymentId: end.R,
        endedReason: 'ADMIN_MEDIATED',
        allowedActions: []
      });
      const diff = await expectDiffCard(page, {
        diffText: '應退款 $ 500',
        mediated: true,
        amounts: ['$ 1,000', '$ 1,500']
      });
      const refund = await expectNoRefundHint(page, end.R);
      await expect(page.getByTestId(`payment-block-${ADJ}`)).toHaveCount(0);
      const pays = await okResponseOf<PaymentView[]>(e10, 'E10（協商頁）');
      expect(pays.find((x) => x.paymentId === end.R)?.status).toBe('VOID');
      await page.getByTestId(`payment-block-${end.R}`).scrollIntoViewIfNeeded();
      return {
        diff,
        refund,
        adjBlockCount: await page.getByTestId(`payment-block-${ADJ}`).count(),
        e19: modAmounts(e19),
        e10R: payBrief(pays.find((x) => x.paymentId === end.R))
      };
    };

    // ---- AR-14 ~ AR-16 飼主 ----
    await step(
      'AR-14 飼主 /owner/orders/{M-END} 變更歷史：M1 平台調解結束 + 說明、M0 已拒絕；頁面 E18 同 AR-12',
      ownerPage,
      async () => {
        const e18 = trackApiCalls(ownerPage, 'GET', `/api/orders/${end.orderId}/modifications`);
        await ownerPage.goto(`/owner/orders/${end.orderId}`);
        await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已結案');
        const res = await okResponseOf<ModificationSummary[]>(e18, 'E18');
        expect(res).toEqual(ar12.e18);
        return expectHistoryRows(ownerPage, M1, M0);
      }
    );
    const ownerE10 = trackApiCalls(ownerPage, 'GET', `/api/orders/${end.orderId}/payments`);
    const ar15 = await step(
      'AR-15 飼主點 M1 列 → /orders/{M-END}/modifications/{M1}：平台調解結束 + 說明、無動作按鈕；E19 ADMIN_MEDIATED',
      ownerPage,
      () => openModificationFromHistory(ownerPage, end.orderId, M1, true)
    );
    await step(
      'AR-15 飼主協商頁金額卡「應退款 $ 500（未執行）」、$ 1,000 / $ 1,500 與 AR-22 相同；payment-block-{R} 提示 0、無 ADJ block；E19 金額同基準、E10 R VOID',
      ownerPage,
      () => expectMediatedAmountsAndRefund(ownerPage, ownerE10, ar15.e19Body)
    );
    await step(
      'AR-16 飼主 goBack → 點 M0 列 → /orders/{M-END}/modifications/{M0}：已拒絕、無說明、無動作按鈕；E19 無 endedReason 鍵',
      ownerPage,
      async () => {
        await ownerPage.goBack();
        await expect(ownerPage).toHaveURL((u) => u.pathname === `/owner/orders/${end.orderId}`);
        await expect(ownerPage.getByTestId(`modification-history-item-${M0}`)).toBeVisible();
        return openModificationFromHistory(ownerPage, end.orderId, M0, false);
      }
    );

    // ---- AR-17 ~ AR-19 保母 ----
    const sitterPage = await openBrowserAs(browser, p.sitter);
    const sitterE10 = trackApiCalls(sitterPage, 'GET', `/api/orders/${end.orderId}/payments`);
    await step(
      'AR-17 保母 /sitter/orders/{M-END} 變更歷史：同 AR-14；頁面 E18 同 AR-12',
      sitterPage,
      async () => {
        const e18 = trackApiCalls(sitterPage, 'GET', `/api/orders/${end.orderId}/modifications`);
        await sitterPage.goto(`/sitter/orders/${end.orderId}`);
        await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('已結案');
        const res = await okResponseOf<ModificationSummary[]>(e18, 'E18');
        expect(res).toEqual(ar12.e18);
        return expectHistoryRows(sitterPage, M1, M0);
      }
    );
    await step(
      'AR-17 保母訂單詳情付款區（COMPLETED 仍渲染）：R、ADJ 各自 payment-block 可見、退款提示 0；頁面 E10 R VOID、ADJ ADMIN_ADJUSTMENT VERIFIED',
      sitterPage,
      async () => {
        const blocks = [];
        for (const id of [end.R, ADJ]) {
          await sitterPage.getByTestId(`payment-block-${id}`).scrollIntoViewIfNeeded();
          blocks.push(await expectNoRefundHint(sitterPage, id));
        }
        const pays = await okResponseOf<PaymentView[]>(sitterE10, 'E10（保母訂單詳情）');
        const of = (id: string) => pays.find((x) => x.paymentId === id);
        expect(of(end.R)).toMatchObject({ purpose: 'MODIFICATION_REFUND', status: 'VOID' });
        expect(of(ADJ)).toMatchObject({ purpose: 'ADMIN_ADJUSTMENT', status: 'VERIFIED' });
        return { blocks, e10: { R: payBrief(of(end.R)), ADJ: payBrief(of(ADJ)) } };
      }
    );
    const ar18 = await step(
      'AR-18 保母點 M1 列 → /orders/{M-END}/modifications/{M1}：同 AR-15',
      sitterPage,
      () => openModificationFromHistory(sitterPage, end.orderId, M1, true)
    );
    await step(
      'AR-18 保母協商頁金額卡「應退款 $ 500（未執行）」、payment-block-{R} 提示 0（含「退款帳號請與飼主自行聯繫」0）、無 ADJ block；同 AR-15',
      sitterPage,
      () => expectMediatedAmountsAndRefund(sitterPage, sitterE10, ar18.e19Body)
    );
    await step(
      'AR-19 保母 goBack → 點 M0 列 → /orders/{M-END}/modifications/{M0}：同 AR-16',
      sitterPage,
      async () => {
        await sitterPage.goBack();
        await expect(sitterPage).toHaveURL((u) => u.pathname === `/sitter/orders/${end.orderId}`);
        await expect(sitterPage.getByTestId(`modification-history-item-${M0}`)).toBeVisible();
        return openModificationFromHistory(sitterPage, end.orderId, M0, false);
      }
    );

    await adminPage.context().close();
    await ownerPage.context().close();
    await sitterPage.context().close();
  });

  // --------------------------------------------------------------------------
  test('§2.6.2 差額加註對照組（AR-26 ~ AR-30：M-REJ 飼主拒絕報價、M-SET SETTLED）', async ({
    request,
    browser
  }) => {
    const p = await apiStep('前置：provision ownerA / sitterA', () =>
      setupParties(request, {
        owner: 'owner',
        sitter: 'sitter',
        ownerEmail: false,
        sitterEmail: true
      })
    );
    guardTaipeiMidnight(p.serverTime);

    // ---- AR-26 M-REJ：MK-CONFIRMED(3) → SITTER_QUOTE_REJ(V3)=M3 ----
    const rej = await apiStep(
      'AR-26 造 M-REJ：sitterA E17 減少 V3（201 QUOTED、initiatedBy=SITTER）→ ownerA E21（200 REJECTED）；E19（M3）REJECTED、無 endedReason 鍵、diff=-500 / 1000 / 1500、allowedActions=[]；INSPECT CONFIRMED、V3 PENDING、只有 INITIAL',
      async () => {
        const o = await mkConfirmed(request, p, 3);
        const V3 = o.V[2];
        const e17 = await orderApi.initiateModification(request, p.sitter, o.orderId, {
          type: 'CHANGE',
          removeVisitIds: [V3],
          reason: '對照組報價'
        });
        expect(e17.status).toBe(201);
        expect(e17.body).toMatchObject({ status: 'QUOTED', initiatedBy: 'SITTER' });
        const M3 = e17.body.modificationId;
        const e21 = await orderApi.rejectModification(
          request,
          p.owner,
          o.orderId,
          M3,
          '不同意減少'
        );
        expect(e21.status).toBe(200);
        expect(e21.body.status).toBe('REJECTED');
        const e19 = unwrap(await orderApi.getModification(request, p.owner, o.orderId, M3), 'E19');
        expect(e19).toMatchObject({
          status: 'REJECTED',
          diff: -500,
          newTotalAmount: 1000,
          netPaid: 1500,
          allowedActions: []
        });
        expect(e19).not.toHaveProperty('endedReason');
        const ins = await inspectOrder(request, o.orderId);
        expect(ins.status).toBe('CONFIRMED');
        expect(ins.fulfill.visits.find((v) => v.visitId === V3)?.status).toBe('PENDING');
        expect(ins.payments.map((x) => x.purpose)).toEqual(['INITIAL']);
        return {
          ...o,
          M3,
          responses: {
            e17: { status: e17.status, body: e17.body },
            e21: { status: e21.status, body: e21.body },
            e19: modAmounts(e19)
          },
          inspect: {
            status: ins.status,
            visits: ins.fulfill.visits.map((v) => [v.visitId, v.status]),
            payments: ins.payments.map((x) => [x.paymentId, x.purpose, x.status, x.amount])
          }
        };
      }
    );

    /** AR-27 / AR-28：一般拒絕、無說明、差額不加註「應退款 $ 500」；頁面 E19 同 AR-26 */
    const rejDiff = async (page: Page) => {
      const res = await gotoModification(page, rej.orderId, rej.M3);
      const status = await expectPlainRejected(
        page.getByTestId('modification-detail-status'),
        page.getByTestId('modification-detail-mediated-note')
      );
      const diff = await expectDiffCard(page, { diffText: '應退款 $ 500', mediated: false });
      expect(modAmounts(res)).toEqual(rej.responses.e19);
      await page.getByTestId('modification-detail-diff').scrollIntoViewIfNeeded();
      return { status, diff, e19: modAmounts(res) };
    };
    const ownerPage = await openBrowserAs(browser, p.owner);
    await step(
      'AR-27 飼主 /orders/{M-REJ}/modifications/{M3}：已拒絕（danger、無 data-ended-reason）、無說明；差額不加註「應退款 $ 500」',
      ownerPage,
      () => rejDiff(ownerPage)
    );
    const sitterPage = await openBrowserAs(browser, p.sitter);
    await step(
      'AR-28 保母 /orders/{M-REJ}/modifications/{M3}：同 AR-27（SITTER token）',
      sitterPage,
      () => rejDiff(sitterPage)
    );

    // ---- AR-29 M-SET：MK-CONFIRMED(3) → REFUND_WAIT(V3)=M4 → REFUND_SUB → REFUND_SETTLE ----
    const set = await apiStep(
      'AR-29 造 M-SET：REFUND_WAIT（E23 200 AWAITING_REFUND）→ REFUND_SUB（sitterA E11 R 2xx、SUBMITTED）→ REFUND_SETTLE（ownerA E14 200）；E19（M4）SETTLED、無 endedReason 鍵、-500 / 1000 / 1500、payment=R；E10 R MODIFICATION_REFUND VERIFIED；E2 CONFIRMED',
      async () => {
        const o = await mkConfirmed(request, p, 3);
        const { mod: M4, R } = await refundWait(request, p, o.orderId, [o.V[2]]);
        const e11 = await orderApi.submitPaymentProof(request, p.sitter, o.orderId, R, {
          lastFive: '33333',
          file: pngUpload()
        });
        expect(e11.status, 'E11 R 2xx').toBeGreaterThanOrEqual(200);
        expect(e11.status, 'E11 R 2xx').toBeLessThan(300);
        const afterSub = unwrap(await orderApi.listPayments(request, p.owner, o.orderId), 'E10');
        expect(afterSub.find((x) => x.paymentId === R)?.status).toBe('SUBMITTED');
        const e14 = await orderApi.verifyPayment(
          request,
          p.owner,
          o.orderId,
          R,
          e11.body.submissionId
        );
        expect(e14.status).toBe(200);
        const e19 = unwrap(await orderApi.getModification(request, p.owner, o.orderId, M4), 'E19');
        expect(e19).toMatchObject({
          status: 'SETTLED',
          diff: -500,
          newTotalAmount: 1000,
          netPaid: 1500
        });
        expect(e19).not.toHaveProperty('endedReason');
        expect(e19.payment?.paymentId).toBe(R);
        const pays = unwrap(await orderApi.listPayments(request, p.owner, o.orderId), 'E10');
        expect(pays.find((x) => x.paymentId === R)).toMatchObject({
          purpose: 'MODIFICATION_REFUND',
          status: 'VERIFIED'
        });
        const e2 = await awaitOrderStatus(request, p.owner, o.orderId, ['CONFIRMED']);
        return {
          ...o,
          M4,
          R,
          responses: {
            e11: { status: e11.status, body: e11.body },
            e14: { status: e14.status, body: e14.body },
            e19: modAmounts(e19),
            e10R: payBrief(pays.find((x) => x.paymentId === R)),
            e2Status: e2.status
          }
        };
      }
    );
    await step(
      'AR-30 飼主 /orders/{M-SET}/modifications/{M4}：SETTLED、無 data-ended-reason、無說明；「變更已完成」；差額不加註；payment-block-{R} 提示 0（VERIFIED）',
      ownerPage,
      async () => {
        const res = await gotoModification(ownerPage, set.orderId, set.M4);
        const chip = ownerPage.getByTestId('modification-detail-status');
        await expect(chip).toHaveAttribute('data-status', 'SETTLED');
        expect(await chip.getAttribute('data-ended-reason')).toBeNull();
        await expect(ownerPage.getByTestId('modification-detail-mediated-note')).toHaveCount(0);
        await expect(ownerPage.getByTestId('modification-detail-result-message')).toHaveText(
          '變更已完成'
        );
        const diff = await expectDiffCard(ownerPage, {
          diffText: '應退款 $ 500',
          mediated: false
        });
        const refund = await expectNoRefundHint(ownerPage, set.R);
        expect(modAmounts(res)).toEqual(set.responses.e19);
        await ownerPage.getByTestId(`payment-block-${set.R}`).scrollIntoViewIfNeeded();
        return { chip: await chipAttrs(chip), diff, refund, e19: modAmounts(res) };
      }
    );

    await ownerPage.context().close();
    await sitterPage.context().close();
  });

  // --------------------------------------------------------------------------
  test('§2.6 O11 結案無調解區塊（AR-06：O-O11）', async ({ request, browser }) => {
    const p = await apiStep('前置：provision ownerA / sitterA', () =>
      setupParties(request, {
        owner: 'owner',
        sitter: 'sitter',
        ownerEmail: false,
        sitterEmail: true
      })
    );
    guardTaipeiMidnight(p.serverTime);
    const o = await apiStep('前置：O-O11（n=1 → DONE+LOG(V1) → ownerA E25）', async () => {
      const x = await mkConfirmed(request, p, 1);
      await doneLog(request, x.V[0]);
      await awaitOrderStatus(request, p.owner, x.orderId, ['IN_PROGRESS']);
      unwrap(await orderApi.completeOrder(request, p.owner, x.orderId), 'E25');
      await awaitOrderStatus(request, p.owner, x.orderId, ['COMPLETED']);
      return x;
    });
    const ownerPage = await openBrowserAs(browser, p.owner);
    await step('AR-06 飼主 O-O11：已結案、無調解結果區塊', ownerPage, async () => {
      await ownerPage.goto(`/owner/orders/${o.orderId}`);
      await expect(ownerPage.getByTestId('order-status-badge')).toHaveText('已結案');
      await expect(ownerPage.getByTestId('owner-order-detail-mediation-result')).toHaveCount(0);
    });
    const sitterPage = await openBrowserAs(browser, p.sitter);
    await step('AR-06 保母 O-O11：已結案、無調解結果區塊', sitterPage, async () => {
      await sitterPage.goto(`/sitter/orders/${o.orderId}`);
      await expect(sitterPage.getByTestId('order-status-badge')).toHaveText('已結案');
      await expect(sitterPage.getByTestId('sitter-order-detail-mediation-result')).toHaveCount(0);
    });
    await apiStep('AR-06 雙方 E2 不含 mediation 鍵', async () => {
      const a = unwrap(await orderApi.getOrderDetail(request, p.owner, o.orderId), 'E2 owner');
      const b = unwrap(await orderApi.getOrderDetail(request, p.sitter, o.orderId), 'E2 sitter');
      expect(a).not.toHaveProperty('mediation');
      expect(b).not.toHaveProperty('mediation');
      return { owner: a.status, sitter: b.status };
    });
    await ownerPage.context().close();
    await sitterPage.context().close();
  });

  // --------------------------------------------------------------------------
  test('§3 鎖定 / 停權保母不擋 ADMIN 作廢與調解（AE-07、AE-08）', async ({ request, browser }) => {
    const base = await apiStep('前置：provision ownerA / sitterL', () =>
      setupParties(request, {
        owner: 'owner',
        sitter: 'sitterl',
        ownerEmail: false,
        sitterEmail: true
      })
    );
    guardTaipeiMidnight(base.serverTime);
    const pU = await apiStep('前置：provision sitterU（同 sitterA 設定，與 ownerA 配對）', () =>
      addSitter(request, base, 'sitteru')
    );
    const admin = await apiStep('前置：provision admin', () => provisionAdmin(request, 'admin'));
    const adminPage = await openBrowserAs(browser, admin);

    const cases = [
      {
        id: 'AE-07',
        who: 'sitterL（FREE + 訂閱逾期鎖定）',
        p: base,
        lock: {
          tier: 'FREE' as const,
          subscriptionExpiresAt: new Date(Date.now() - 86400_000).toISOString()
        }
      },
      { id: 'AE-08', who: 'sitterU（停權）', p: pU, lock: { suspended: true } }
    ];
    for (const c of cases) {
      const data = await apiStep(
        `${c.id} 前置：O-ESC、M-O15 造到前置狀態後 ${c.who} upsert`,
        async () => {
          const esc = await mkEsc(request, c.p);
          const m = await mkO15(request, c.p);
          await sitterSetup(request, { userId: c.p.sitter.userId, ...c.lock });
          return { esc, m };
        }
      );
      const e16 = trackApiCalls(
        adminPage,
        'POST',
        `/api/admin/orders/${data.esc.orderId}/payments/${data.esc.initialId}/void`
      );
      await step(`${c.id} ${c.who}：admin UI 作廢 O-ESC → 已取消`, adminPage, async () => {
        await adminOpen(adminPage, data.esc.orderId);
        await uiVoid(adminPage, data.esc.initialId, '鎖定保母作廢');
        await expect(adminPage.getByTestId('order-status-badge')).toHaveAttribute(
          'data-status',
          'CANCELLED'
        );
      });
      const e29 = trackApiCalls(adminPage, 'POST', `/api/admin/orders/${data.m.orderId}/mediation`);
      await step(
        `${c.id} ${c.who}：admin UI 調解 M（500、鎖定保母調解）→ 已結案`,
        adminPage,
        async () => {
          await adminOpen(adminPage, data.m.orderId);
          await fillMediation(adminPage, { amount: '500', basis: '鎖定保母調解' });
          await openMediationDialog(adminPage);
          await adminPage.getByTestId('admin-mediation-confirm-dialog-btn-confirm').click();
          await expect(adminPage.getByTestId('admin-order-mediation-result')).toContainText(
            '已結案'
          );
        }
      );
      await apiStep(
        `${c.id} E16 200、E29 200 COMPLETED（形狀同 AV-03 / AM-04）；副作用相同；無 SUBSCRIPTION_LOCKED / PLAN_REQUIRED`,
        async () => {
          const v = await responseOf<Record<string, unknown>>(
            await expectSingleCall(e16, 'E16', 200)
          );
          expect(v).toEqual({
            orderId: data.esc.orderId,
            status: 'CANCELLED',
            cancelledBy: 'ADMIN',
            paymentStatus: 'VOID'
          });
          const m = await responseOf<{
            orderId: string;
            status: string;
            adjustmentPaymentIds: string[];
          }>(await expectSingleCall(e29, 'E29', 200));
          expect(Object.keys(m).sort()).toEqual(['adjustmentPaymentIds', 'orderId', 'status']);
          expect(m.status).toBe('COMPLETED');
          expect(m.adjustmentPaymentIds).toHaveLength(1);
          const insE = await awaitInspect(
            request,
            data.esc.orderId,
            (i) => i.status === 'CANCELLED'
          );
          expect(insE.payments.find((x) => x.paymentId === data.esc.initialId)?.status).toBe(
            'VOID'
          );
          expect(insE.adminTasks.find((t) => t.taskId === data.esc.taskId)?.status).toBe(
            'RESOLVED'
          );
          const insM = await awaitInspect(request, data.m.orderId, (i) => i.status === 'COMPLETED');
          expect(
            insM.payments.filter((x) => x.purpose === 'ADMIN_ADJUSTMENT').map((x) => x.amount)
          ).toEqual([500]);
          expect(insM.fulfill.visits.find((x) => x.visitId === data.m.V[1])?.status).toBe(
            'CANCELLED'
          );
          for (const call of [...e16, ...e29]) {
            expect(['SUBSCRIPTION_LOCKED', 'PLAN_REQUIRED']).not.toContain(
              (call.responseBody as { code?: string } | undefined)?.code
            );
          }
          return { e16: v, e29: m };
        }
      );
    }

    await adminPage.context().close();
  });
});
