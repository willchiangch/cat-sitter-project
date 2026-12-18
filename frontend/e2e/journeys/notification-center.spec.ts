import { randomUUID } from 'crypto';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { step, apiStep, snap } from '../support/evidence';
import { addDaysYmd, taipeiDate } from '../support/orderFixtures';
import {
  type AccountRole,
  type ApiResult,
  type NotificationGroupsView,
  type NotificationItem,
  type NotificationItemsView,
  type NotificationRecipientRole,
  type TestAccount,
  type TrackedCall,
  type UnreadCountView,
  DEFAULT_PAYOUT_ACCOUNT,
  P1_PLAN,
  awaitNotification,
  awaitOrderStatus,
  closeTestAccount,
  expectApiError,
  kycSuspend,
  newRunId,
  notifyApi,
  notifyTestApi,
  openBrowserAs,
  orderApi,
  ownerSetup,
  pngUpload,
  pollUntil,
  provisionAndLogin,
  responseBodyOf,
  runNotificationCleanup,
  seedNotifications,
  serverNowMs,
  sitterSetup,
  switchRole,
  tokenRoleClaim,
  taipeiMidnightMs,
  tpe,
  trackApiCalls,
  unwrap
} from './helpers';

/**
 * TS-014（Approved 2026-12-15）§2.1 通知中心：角色隔離、依對象彙整、已讀、越權判定順序、徽章邊界、
 * 停權通知歸保母群組、已註銷對象、保留期限。打真後端（CI = 正式站），帳號一律 `@e2e-journey.test`。
 * 依 TS §5.2 拆 5 個互相獨立的 test（不用 describe.serial：serial 在 retry 時整組重跑），各自 provision、各自 newRunId()。
 * 正式站安全守則（TS §0.1）：NC2 一律經 `runNotificationCleanup`（必帶 recipientUserId）；「非測試帳號」一律用隨機 UUID。
 * 步驟標籤以 TS 步驟 ID（NF-NN）開頭。
 */

const NA1_PATH = '/api/notifications/groups';
const NA4_PATH = '/api/notifications/unread-count';
const NA6_PATH = '/api/notifications/read-all';
const NA5_RE = /^\/api\/notifications\/[^/]+\/read$/;
const SWITCH_ROLE_PATH = '/api/auth/switch-role';
const TIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
const DAY_MS = 86_400_000;

const TITLE = {
  NEW_BOOKING_REQUEST: '新預約申請',
  KYC_APPROVED: '實名認證已通過',
  SITTER_SUSPENDED_OWNER: '保母暫停接受新預約'
} as const;
const EMPTY_TEXT = '目前沒有通知';
const CLOSED_NAME = '已註銷使用者';
const PLATFORM_NAME = '平台通知';

// ---------------------------------------------------------------------------
// 帳號與前置（TS §1.1、§1.3）
// ---------------------------------------------------------------------------

const provision = (
  request: APIRequestContext,
  runId: string,
  alias: string,
  roles: AccountRole[],
  displayName: string
) => provisionAndLogin(request, { alias, roles, displayName, runId });

/** D+n 的 Asia/Taipei 00:00（ISO）；「今天」取 E31 serverTime（TS §0.1） */
const atDay = (serverTime: string, days: number) =>
  new Date(taipeiMidnightMs(addDaysYmd(taipeiDate(serverTime), days))).toISOString();

/** TS §1 可預約設定：FREE、VERIFIED、訂閱 D+30、公開、收款帳號、P1（500、CAT），回 planId */
async function bookableSetup(request: APIRequestContext, userId: string, serverTime: string) {
  const res = await sitterSetup(request, {
    userId,
    tier: 'FREE',
    kycStatus: 'VERIFIED',
    subscriptionExpiresAt: atDay(serverTime, 30),
    profileVisible: true,
    payoutAccount: DEFAULT_PAYOUT_ACCOUNT,
    plans: [P1_PLAN]
  });
  return res.plans.p1;
}

/** TS §1 飼主標準設定：1 隻貓，回 petId */
async function standardOwner(request: APIRequestContext, userId: string) {
  const res = await ownerSetup(request, {
    userId,
    pets: [{ key: 'cat', name: '小橘', type: 'CAT' }]
  });
  return res.pets.cat;
}

/** TS §1.3 `BOOK(o, s, D+n)`：E1 送單（P1、首日 D+n、每日 1 次、expectedAmount 取 E31 試算），回 orderId */
async function book(
  request: APIRequestContext,
  owner: TestAccount,
  catId: string,
  sitter: { userId: string; planId: string },
  serverTime: string,
  days: number
) {
  const ctx = unwrap(await orderApi.getBookingContext(request, sitter.userId, owner), 'E31');
  const unitPrice = (ctx.plans ?? []).find((p) => p.planId === sitter.planId)?.unitPrice;
  expect(unitPrice, 'E31 回傳 P1 單價').toBeDefined();
  const res = await orderApi.createOrder(request, owner, {
    sitterId: sitter.userId,
    groups: [
      {
        planId: sitter.planId,
        dates: [addDaysYmd(taipeiDate(serverTime), days)],
        dailyCount: 1,
        petIds: [catId]
      }
    ],
    expectedAmount: unitPrice ?? 0
  });
  // 失敗訊息附 owner.role 與 token 實際的 role claim（不印 token）：20261217 F1 的 403 ROLE_MISMATCH
  // 是 switch-role 簽出 role=CLIENT，過去要翻 trace 解 JWT 才看得出來
  expect(
    res.status,
    `BOOK E1 HTTP（code=${res.error?.code}；owner.role=${owner.role}；token role claim=${tokenRoleClaim(owner.accessToken)}）`
  ).toBe(201);
  return res.body.orderId;
}

/** TS §0.1 時間記號：serverTime 往前 n 天，截到整分鐘 */
const minusDays = (serverTime: string, days: number) => {
  const ms = Date.parse(serverTime) - days * DAY_MS;
  return new Date(Math.floor(ms / 60_000) * 60_000).toISOString();
};

/** NT1 全部列（第 0 頁 100 筆；測試帳號通知遠少於 100 則） */
async function nt1(
  request: APIRequestContext,
  userId: string,
  role?: NotificationRecipientRole,
  type?: string
) {
  return unwrap(
    await notifyTestApi.list(request, userId, { recipientRole: role, type, size: 100 }),
    `NT1 ${role ?? ''} ${type ?? ''}`
  );
}

const brief = (n: NotificationItem) => ({
  id: n.id,
  type: n.type,
  recipientRole: n.recipientRole,
  subjectUserId: n.subjectUserId,
  relatedOrderId: n.relatedOrderId,
  category: n.category,
  mandatory: n.mandatory,
  isRead: n.isRead,
  readAt: n.readAt,
  linkPath: n.linkPath,
  createdAt: n.createdAt
});

const errOf = (r: ApiResult) => ({
  status: r.status,
  code: r.error?.code,
  payload: r.error?.payload
});

const sameInstant = (a: string | undefined, b: string | undefined) =>
  a !== undefined && b !== undefined && Date.parse(a) === Date.parse(b);

// ---------------------------------------------------------------------------
// 畫面觀測
// ---------------------------------------------------------------------------

const GROUP_SUFFIX_RE = /-(name|unread|latest-title|latest-time)$/;
const ITEM_SUFFIX_RE = /-(title|content|time|unread-dot)$/;

/** 第一層群組列的 testid 依 DOM 順序（排除 -name / -unread 等子元素） */
const groupOrder = (page: Page) =>
  page
    .locator('[data-testid^="notification-group-"]')
    .evaluateAll(
      (els, suffix) =>
        els
          .map((e) => e.getAttribute('data-testid') ?? '')
          .filter((id) => !new RegExp(suffix).test(id)),
      GROUP_SUFFIX_RE.source
    );

/** 第二層通知列的 testid 依 DOM 順序 */
const itemOrder = (page: Page) =>
  page
    .locator('[data-testid^="notification-item-"]')
    .evaluateAll(
      (els, suffix) =>
        els
          .map((e) => e.getAttribute('data-testid') ?? '')
          .filter((id) => !new RegExp(suffix).test(id)),
      ITEM_SUFFIX_RE.source
    );

/** 所有群組上的未讀數元素 */
const groupUnreadBadges = (page: Page) =>
  page.locator('[data-testid^="notification-group-"][data-testid$="-unread"]');

/** 頁面自 `from` 之後發出的最後一次請求（等到回應 body 落地） */
async function lastCallSince(calls: TrackedCall[], from: number, label: string) {
  await expect.poll(() => calls.length, { message: `${label} 應發出請求` }).toBeGreaterThan(from);
  const call = calls[calls.length - 1];
  await responseBodyOf(call);
  return call;
}

/** /demo 的角色切換鈕點擊後，等按鈕變成選中（manual 模式會先打 switch-role） */
async function switchOnDemo(page: Page, testId: 'btn-role-toggle' | 'btn-role-switch-sitter') {
  if (new URL(page.url()).pathname !== '/demo') await page.goto('/demo');
  const btn = page.getByTestId(testId);
  await expect(btn).toBeVisible();
  await btn.click();
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
}

// ===========================================================================

test.describe('TS-014 §2.1 通知中心', { tag: '@journey' }, () => {
  // 估算（比照 TS-017 §2.1 實測約 3.4 秒 / 帳號）：provision 7 帳號 + setup 約 35 秒、
  // 2 張送單 + 7 則 NT2 約 15 秒、NF-02 ~ NF-12 約 14 次整頁載入與切換約 80 秒，合計約 130 秒，取 2 倍餘裕
  test('test 1：U 主流程（NF-01 ~ NF-13）', async ({ request, browser }) => {
    test.setTimeout(300_000);
    const runId = newRunId();

    // ---- §1.1 帳號 ----
    const u0 = await provision(request, runId, 'u', ['OWNER', 'SITTER'], '雙角色U');
    const { serverTime: setupTime } = await serverNowMs(request, u0.userId);
    const uPlan = await bookableSetup(request, u0.userId, setupTime);
    // U 以飼主身分 BOOK(U, C) 需要一隻貓（BOOK 的前提）
    const uCat = await standardOwner(request, u0.userId);
    let uSitter = await switchRole(request, u0, 'SITTER');
    const uOwner = await switchRole(request, uSitter, 'CLIENT');
    const a = await provision(request, runId, 'a', ['OWNER'], '飼主A');
    const aCat = await standardOwner(request, a.userId);
    const b = await provision(request, runId, 'b', ['OWNER'], '飼主B');
    const d = await provision(request, runId, 'd', ['OWNER'], '飼主D');
    const c = await provision(request, runId, 'c', ['SITTER'], '保母C');
    const cPlan = await bookableSetup(request, c.userId, setupTime);
    const v = await provision(request, runId, 'v', ['SITTER'], '保母V');
    const admin = await provision(request, runId, 'admin', ['ADMIN'], '管理員');

    const ids = {
      ordAU: '',
      ordUC: '',
      nA1: '',
      nA2: '',
      nB: '',
      nD: '',
      nK: '',
      nC: '',
      nV: ''
    };
    const created: Record<string, string> = {};

    await apiStep('NF-01 前置：依 §1.4 建立 ord-AU、nA2、nB、nD、nK、ord-UC、nC、nV', async () => {
      const { serverTime: now } = await serverNowMs(request, u0.userId);
      ids.ordAU = await book(request, a, aCat, { userId: uSitter.userId, planId: uPlan }, now, 3);
      const nA1 = await awaitNotification(request, uSitter, {
        type: 'NEW_BOOKING_REQUEST',
        role: 'SITTER',
        predicate: (n) => n.relatedOrderId === ids.ordAU
      });
      ids.nA1 = nA1.id;
      const seedOne = async (body: Parameters<typeof seedNotifications>[1]) => {
        const out = await seedNotifications(request, body);
        expect(out, `NT2 ${body.type} 回 1 個 id`).toHaveLength(1);
        return out[0];
      };
      ids.nA2 = await seedOne({
        recipientUserId: u0.userId,
        recipientRole: 'SITTER',
        subjectUserId: a.userId,
        type: 'ORDER_ACTIVATED',
        linkPath: `/sitter/orders/${ids.ordAU}`,
        relatedOrderId: ids.ordAU,
        createdAt: minusDays(now, 2)
      });
      ids.nB = await seedOne({
        recipientUserId: u0.userId,
        recipientRole: 'SITTER',
        subjectUserId: b.userId,
        type: 'ORDER_COMPLETED_BY_OWNER',
        linkPath: '/sitter/orders',
        createdAt: minusDays(now, 3),
        isRead: true
      });
      ids.nD = await seedOne({
        recipientUserId: u0.userId,
        recipientRole: 'SITTER',
        subjectUserId: d.userId,
        type: 'ORDER_COMPLETED_BY_OWNER',
        linkPath: '/sitter/orders',
        createdAt: minusDays(now, 5),
        isRead: true
      });
      ids.nK = await seedOne({
        recipientUserId: u0.userId,
        recipientRole: 'SITTER',
        subjectUserId: null,
        type: 'KYC_APPROVED',
        linkPath: '/sitter/kyc',
        createdAt: minusDays(now, 4)
      });
      ids.ordUC = await book(request, uOwner, uCat, { userId: c.userId, planId: cPlan }, now, 3);
      ids.nC = await seedOne({
        recipientUserId: u0.userId,
        recipientRole: 'OWNER',
        subjectUserId: c.userId,
        type: 'ORDER_ACTIVATED',
        linkPath: `/owner/orders/${ids.ordUC}`,
        relatedOrderId: ids.ordUC,
        createdAt: minusDays(now, 1)
      });
      ids.nV = await seedOne({
        recipientUserId: v.userId,
        recipientRole: 'SITTER',
        subjectUserId: b.userId,
        type: 'ORDER_ACTIVATED',
        linkPath: '/sitter/orders',
        createdAt: minusDays(now, 1)
      });

      const uS = await pollUntil(
        () => nt1(request, u0.userId, 'SITTER'),
        (p) => p.totalElements >= 5
      );
      expect(uS.totalElements).toBe(5);
      expect(uS.content.filter((n) => !n.isRead).map((n) => n.id)).toEqual(
        expect.arrayContaining([ids.nA1, ids.nA2, ids.nK])
      );
      expect(uS.content.filter((n) => !n.isRead)).toHaveLength(3);
      const uO = await nt1(request, u0.userId, 'OWNER');
      expect(uO.content.map((n) => n.id)).toEqual([ids.nC]);
      const cN = await pollUntil(
        () => nt1(request, c.userId, 'SITTER', 'NEW_BOOKING_REQUEST'),
        (p) => p.totalElements >= 1
      );
      expect(cN.totalElements).toBe(1);
      expect(cN.content[0].relatedOrderId).toBe(ids.ordUC);
      for (const n of uS.content) created[n.id] = n.createdAt;
      return {
        ids,
        nt1USitter: { totalElements: uS.totalElements, content: uS.content.map(brief) },
        nt1UOwner: uO.content.map(brief),
        nt1CNewBooking: cN.content.map(brief)
      };
    });

    const page = await openBrowserAs(browser, uSitter);
    const na4Calls = trackApiCalls(page, 'GET', NA4_PATH);
    const na1Calls = trackApiCalls(page, 'GET', NA1_PATH);
    const na5Calls = trackApiCalls(page, 'POST', NA5_RE);
    const na6Calls = trackApiCalls(page, 'POST', NA6_PATH);
    const switchCalls = trackApiCalls(page, 'POST', SWITCH_ROLE_PATH);
    const badge = page.getByTestId('nav-bottom-notifications-badge');
    const dot = page.getByTestId('btn-role-toggle-unread-dot');
    const group = (key: string) => page.getByTestId(`notification-group-${key}`);

    await step('NF-02 保母身分：底部徽章「3」、/demo 切換入口圓點', page, async () => {
      const from = na4Calls.length;
      await page.goto('/sitter/notifications');
      await expect(page.getByTestId('notification-groups-page')).toBeVisible();
      await expect(badge).toHaveText('3');
      const call = await lastCallSince(na4Calls, from, 'NA4');
      expect(call.status).toBe(200);
      expect(call.responseBody).toEqual({
        unreadCount: 3,
        otherRoleHasUnread: true,
        otherRoleAvailable: true
      });
      await snap(page, 'NF-02 通知中心徽章 3');
      await page.goto('/demo');
      await expect(dot).toBeVisible();
      await expect(dot).toHaveText('');
      return { na4: { status: call.status, body: call.responseBody } };
    });

    await step('NF-03 保母第一層：平台置頂、A / B / D 依最新時間、無 C', page, async () => {
      const from = na1Calls.length;
      await page.goto('/sitter/notifications');
      await expect(group(a.userId)).toBeVisible();
      await expect
        .poll(() => groupOrder(page))
        .toEqual([
          'notification-group-platform',
          `notification-group-${a.userId}`,
          `notification-group-${b.userId}`,
          `notification-group-${d.userId}`
        ]);
      await expect(page.getByTestId('notification-group-platform-name')).toHaveText(PLATFORM_NAME);
      await expect(page.getByTestId('notification-group-platform-unread')).toHaveText('1');
      await expect(page.getByTestId(`notification-group-${a.userId}-name`)).toHaveText('飼主A');
      await expect(page.getByTestId(`notification-group-${a.userId}-unread`)).toHaveText('2');
      await expect(page.getByTestId(`notification-group-${a.userId}-latest-title`)).toHaveText(
        TITLE.NEW_BOOKING_REQUEST
      );
      await expect(page.getByTestId(`notification-group-${a.userId}-latest-time`)).toHaveText(
        tpe(created[ids.nA1])
      );
      await expect(page.getByTestId(`notification-group-${b.userId}-unread`)).toHaveCount(0);
      await expect(group(c.userId)).toHaveCount(0);

      const call = await lastCallSince(na1Calls, from, 'NA1');
      expect(call.status).toBe(200);
      const body = call.responseBody as NotificationGroupsView;
      expect(body.platform?.unreadCount).toBe(1);
      expect(body.platform?.latest.title).toBe(TITLE.KYC_APPROVED);
      expect(body.content.map((g) => g.subjectUserId)).toEqual([a.userId, b.userId, d.userId]);
      expect(body.content[0].unreadCount).toBe(2);
      expect(body.content[0].subjectClosed).toBe(false);
      expect(body.totalElements).toBe(3);
      return { na1: body };
    });

    await apiStep('NF-04 NA1 分頁 size=2：第 0 頁 [A, B] + 平台、第 1 頁 [D] 無平台', async () => {
      const p0 = unwrap(await notifyApi.groups(request, uSitter, { page: 0, size: 2 }), 'NA1 p0');
      const p1 = unwrap(await notifyApi.groups(request, uSitter, { page: 1, size: 2 }), 'NA1 p1');
      expect(p0.platform).toBeDefined();
      expect(p0.content.map((g) => g.subjectUserId)).toEqual([a.userId, b.userId]);
      expect(p0.totalElements).toBe(3);
      expect(p1.content.map((g) => g.subjectUserId)).toEqual([d.userId]);
      expect(Object.keys(p1)).not.toContain('platform');
      return { page0: p0, page1: p1 };
    });

    await apiStep('NF-05 分頁參數驗證：size=101 / page=-1 → 400，size=100 → 200', async () => {
      const na1Over = await notifyApi.groups(request, uSitter, { size: 101 });
      const na2Over = await notifyApi.items(request, uSitter, a.userId, { size: 101 });
      const na1Max = await notifyApi.groups(request, uSitter, { size: 100 });
      const na2Max = await notifyApi.items(request, uSitter, a.userId, { size: 100 });
      const na1Neg = await notifyApi.groups(request, uSitter, { page: -1 });
      expectApiError(na1Over, 400, 'VALIDATION_FAILED', { field: 'size', max: 100 });
      expectApiError(na2Over, 400, 'VALIDATION_FAILED', { field: 'size', max: 100 });
      expect(na1Max.status).toBe(200);
      expect(na2Max.status).toBe(200);
      expectApiError(na1Neg, 400, 'VALIDATION_FAILED', { field: 'page' });
      return {
        na1Size101: errOf(na1Over),
        na2Size101: errOf(na2Over),
        na1Size100: na1Max.status,
        na2Size100: na2Max.status,
        na1PageNeg: errOf(na1Neg)
      };
    });

    // step() 結束時的截圖以 step 標籤命名：第二層與返回後的第一層拆成兩個 step，
    // 標籤才會對上畫面（acceptance 20261217-round2 O4：舊版第 10 張標「第二層」實為第一層）
    const na5From = na5Calls.length;
    await step('NF-06 進入對象 A 第二層：依時間新到舊、未讀圓點、不標已讀', page, async () => {
      const na2Calls = trackApiCalls(page, 'GET', `/api/notifications/groups/${a.userId}/items`);
      await page.goto('/sitter/notifications');
      await group(a.userId).click();
      await expect(page).toHaveURL((url) => url.pathname === `/sitter/notifications/${a.userId}`);
      await expect(page.getByTestId('notification-detail-title')).toHaveText('飼主A');
      await expect
        .poll(() => itemOrder(page))
        .toEqual([`notification-item-${ids.nA1}`, `notification-item-${ids.nA2}`]);
      const times: Record<string, string> = {};
      for (const id of [ids.nA1, ids.nA2]) {
        await expect(page.getByTestId(`notification-item-${id}-title`)).not.toBeEmpty();
        await expect(page.getByTestId(`notification-item-${id}-content`)).not.toBeEmpty();
        const time = page.getByTestId(`notification-item-${id}-time`);
        await expect(time).toHaveText(TIME_RE);
        await expect(time).toHaveText(tpe(created[id]));
        await expect(page.getByTestId(`notification-item-${id}-unread-dot`)).toBeVisible();
        times[id] = (await time.textContent()) ?? '';
      }
      const na2 = await lastCallSince(na2Calls, 0, 'NA2');
      expect(na2.status).toBe(200);
      const na2Body = na2.responseBody as NotificationItemsView;
      expect(na2Body.content.map((n) => n.id)).toEqual([ids.nA1, ids.nA2]);
      expect(na2Body.content.map((n) => n.isRead)).toEqual([false, false]);
      return { times, na2: na2Body };
    });

    await step('NF-06 點返回：回到第一層群組列表、期間無 NA5、nA1 / nA2 仍未讀', page, async () => {
      await page.getByTestId('notification-detail-btn-back').click();
      await expect(page).toHaveURL((url) => url.pathname === '/sitter/notifications');
      await expect(group(a.userId)).toBeVisible();
      expect(na5Calls.length - na5From, '進入第二層期間無 NA5').toBe(0);
      const rows = (await nt1(request, u0.userId, 'SITTER')).content;
      const read = (id: string) => rows.find((n) => n.id === id)?.isRead;
      expect(read(ids.nA1)).toBe(false);
      expect(read(ids.nA2)).toBe(false);
      return {
        na5Count: na5Calls.length - na5From,
        nt1: { nA1: read(ids.nA1), nA2: read(ids.nA2) }
      };
    });

    let na5ReadAt = '';
    await step(
      'NF-07 點 nA1：標已讀並導向保母訂單詳情；返回後 A 未讀 1、徽章 2',
      page,
      async () => {
        const na5From = na5Calls.length;
        await page.goto(`/sitter/notifications/${a.userId}`);
        await page.getByTestId(`notification-item-${ids.nA1}`).click();
        await expect(page).toHaveURL((url) => url.pathname === `/sitter/orders/${ids.ordAU}`);
        await expect(page.getByTestId('sitter-order-detail')).toBeVisible();
        await expect(
          page.getByTestId('sitter-order-detail').getByTestId('order-status-badge')
        ).toHaveAttribute('data-status', 'PENDING');
        await expect.poll(() => na5Calls.length - na5From).toBe(1);
        const na5 = na5Calls[na5From];
        expect(na5.path).toBe(`/api/notifications/${ids.nA1}/read`);
        expect(na5.status).toBe(200);
        const na5Body = await responseBodyOf<{ id: string; isRead: boolean; readAt: string }>(na5);
        expect(na5Body).toMatchObject({ id: ids.nA1, isRead: true });
        expect(na5Body.readAt).toBeTruthy();
        na5ReadAt = na5Body.readAt;
        await snap(page, 'NF-07 保母訂單詳情');

        await page.goto('/sitter/notifications');
        await page.reload();
        await expect(page.getByTestId(`notification-group-${a.userId}-unread`)).toHaveText('1');
        await expect(badge).toHaveText('2');
        expect(na5Calls.length - na5From, 'NA5 恰 1 次').toBe(1);
        const row = await pollUntil(
          async () =>
            (await nt1(request, u0.userId, 'SITTER')).content.find((n) => n.id === ids.nA1),
          (n) => n?.isRead === true
        );
        expect(sameInstant(row?.readAt, na5ReadAt), 'NT1 readAt = NA5 回應值').toBe(true);
        const na4 = unwrap(await notifyApi.unreadCount(request, uSitter), 'NA4');
        expect(na4.unreadCount).toBe(2);
        return { na5: na5Body, nt1NA1: row && brief(row), na4 };
      }
    );

    await apiStep('NF-08 nA1 重送 NA5：200、readAt 不變', async () => {
      const res = await notifyApi.markRead(request, uSitter, ids.nA1);
      expect(res.status).toBe(200);
      expect(sameInstant(res.body.readAt, na5ReadAt), 'readAt 與 NF-07 相同').toBe(true);
      const rows = (await nt1(request, u0.userId, 'SITTER')).content;
      const row = rows.find((n) => n.id === ids.nA1);
      expect(sameInstant(row?.readAt, na5ReadAt), 'NT1 readAt 不變').toBe(true);
      return { na5: res.body, nf07ReadAt: na5ReadAt, nt1NA1: row && brief(row) };
    });

    await step('NF-09 切飼主身分：/owner/notifications 只有 C', page, async () => {
      const switchFrom = switchCalls.length;
      await switchOnDemo(page, 'btn-role-toggle');
      await expect.poll(() => switchCalls.length - switchFrom).toBe(1);
      const sw = switchCalls[switchFrom];
      expect(sw.status).toBe(200);
      await page.goto('/owner/notifications');
      await expect(group(c.userId)).toBeVisible();
      await expect(page.getByTestId(`notification-group-${c.userId}-unread`)).toHaveText('1');
      await expect.poll(() => groupOrder(page)).toEqual([`notification-group-${c.userId}`]);
      await expect(group('platform')).toHaveCount(0);
      for (const id of [a.userId, b.userId, d.userId]) await expect(group(id)).toHaveCount(0);
      return { switchRole: { status: sw.status, requestBody: sw.requestBody } };
    });

    await apiStep(
      'NF-09 OWNER token 帶 role=SITTER 被忽略；標自己 SITTER 通知 → ROLE_MISMATCH',
      async () => {
        const na1 = unwrap(await notifyApi.groups(request, uOwner, { role: 'SITTER' }), 'NA1');
        expect(na1.content.map((g) => g.subjectUserId)).toEqual([c.userId]);
        expect(Object.keys(na1)).not.toContain('platform');
        const na4 = unwrap(await notifyApi.unreadCount(request, uOwner, { role: 'SITTER' }), 'NA4');
        expect(na4.unreadCount).toBe(1);
        expect(na4.otherRoleHasUnread).toBe(true);
        const na5 = await notifyApi.markRead(request, uOwner, ids.nA2);
        expectApiError(na5, 403, 'ROLE_MISMATCH');
        const row = (await nt1(request, u0.userId, 'SITTER')).content.find((n) => n.id === ids.nA2);
        expect(row?.isRead).toBe(false);
        return { na1, na4, na5NA2: errOf(na5), nt1NA2: row && brief(row) };
      }
    );

    await apiStep(
      'NF-10 NA5 錯誤判定順序：FORBIDDEN / NOT_FOUND / VALIDATION / ROLE_MISMATCH / 401',
      async () => {
        const randomId = randomUUID();
        // (a) OWNER token 標他人（V 的 SITTER）通知：FORBIDDEN 先於資源層 ROLE_MISMATCH
        const resA = await notifyApi.markRead(request, uOwner, ids.nV);
        // (b) U 切回保母（真實 switch-role），SITTER token 標他人通知
        uSitter = await switchRole(request, uOwner, 'SITTER');
        const resB = await notifyApi.markRead(request, uSitter, ids.nV);
        const resC = await notifyApi.markRead(request, uSitter, randomId);
        const resD = await notifyApi.markRead(request, uSitter, 'not-a-uuid');
        const resE1 = await notifyApi.groups(request, admin);
        const resE2 = await notifyApi.unreadCount(request, admin);
        const resE3 = await notifyApi.markRead(request, admin, randomId);
        const resF = await notifyApi.markRead(request, undefined, randomId);
        expectApiError(resA, 403, 'FORBIDDEN');
        expectApiError(resB, 403, 'FORBIDDEN');
        expectApiError(resC, 404, 'NOT_FOUND');
        expectApiError(resD, 400, 'VALIDATION_FAILED');
        expectApiError(resE1, 403, 'ROLE_MISMATCH');
        expectApiError(resE2, 403, 'ROLE_MISMATCH');
        expectApiError(resE3, 403, 'ROLE_MISMATCH');
        expectApiError(resF, 401, 'UNAUTHENTICATED');
        const row = (await nt1(request, v.userId, 'SITTER')).content.find((n) => n.id === ids.nV);
        expect(row?.isRead).toBe(false);
        expect(row && Object.keys(row)).not.toContain('readAt');
        return {
          a_ownerOthers: errOf(resA),
          b_sitterOthers: errOf(resB),
          c_notFound: errOf(resC),
          d_badUuid: errOf(resD),
          e_adminNA1: errOf(resE1),
          e_adminNA4: errOf(resE2),
          e_adminNA5: errOf(resE3),
          f_anonymous: errOf(resF),
          nt1NV: row && brief(row)
        };
      }
    );

    await step(
      'NF-11 保母全部已讀：徽章消失、群組無未讀；/demo 圓點仍在（OWNER 有未讀）',
      page,
      async () => {
        await switchOnDemo(page, 'btn-role-switch-sitter');
        await page.goto('/sitter/notifications');
        await expect(group(a.userId)).toBeVisible();
        const from = na6Calls.length;
        await page.getByTestId('notification-groups-btn-read-all').click();
        await expect.poll(() => na6Calls.length - from).toBe(1);
        const first = await responseBodyOf<{ updated: number }>(na6Calls[from]);
        expect(na6Calls[from].status).toBe(200);
        expect(first).toEqual({ updated: 2 });
        await expect(badge).toHaveCount(0);
        await expect(groupUnreadBadges(page)).toHaveCount(0);
        await snap(page, 'NF-11 保母全部已讀後');

        await page.getByTestId('notification-groups-btn-read-all').click();
        await expect.poll(() => na6Calls.length - from).toBe(2);
        const second = await responseBodyOf<{ updated: number }>(na6Calls[from + 1]);
        expect(na6Calls[from + 1].status).toBe(200);
        expect(second).toEqual({ updated: 0 });
        await page.goto('/demo');
        await expect(dot).toBeVisible();
        return { na6First: first, na6Second: second };
      }
    );

    await apiStep('NF-11 NT1：SITTER 全部已讀、OWNER nC 仍未讀；NA4 {0, true, true}', async () => {
      const s = await pollUntil(
        () => nt1(request, u0.userId, 'SITTER'),
        (p) => p.content.every((n) => n.isRead)
      );
      const o = await nt1(request, u0.userId, 'OWNER');
      expect(o.content.find((n) => n.id === ids.nC)?.isRead).toBe(false);
      const na4 = unwrap(await notifyApi.unreadCount(request, uSitter), 'NA4');
      expect(na4).toEqual({ unreadCount: 0, otherRoleHasUnread: true, otherRoleAvailable: true });
      return { nt1Sitter: s.content.map(brief), nt1Owner: o.content.map(brief), na4 };
    });

    await step('NF-12 飼主全部已讀後切回保母：切換入口圓點消失', page, async () => {
      await switchOnDemo(page, 'btn-role-toggle');
      await page.goto('/owner/notifications');
      await expect(group(c.userId)).toBeVisible();
      const from = na6Calls.length;
      await page.getByTestId('notification-groups-btn-read-all').click();
      await expect.poll(() => na6Calls.length - from).toBe(1);
      const res = await responseBodyOf<{ updated: number }>(na6Calls[from]);
      expect(res).toEqual({ updated: 1 });
      await expect(groupUnreadBadges(page)).toHaveCount(0);
      await switchOnDemo(page, 'btn-role-switch-sitter');
      await expect(dot).toHaveCount(0);
      const na4 = (
        await pollUntil(
          () => notifyApi.unreadCount(request, uSitter),
          (r) => r.ok && r.body.otherRoleHasUnread === false
        )
      ).body;
      expect(na4).toEqual({ unreadCount: 0, otherRoleHasUnread: false, otherRoleAvailable: true });
      return { ownerNa6: res, sitterNa4: na4 };
    });

    await apiStep('NF-13 只有 SITTER profile 的 C：otherRoleAvailable=false', async () => {
      const na4 = unwrap(await notifyApi.unreadCount(request, c), 'NA4 C');
      expect(na4.otherRoleHasUnread).toBe(false);
      expect(na4.otherRoleAvailable).toBe(false);
      expect(na4.unreadCount).toBeGreaterThanOrEqual(1);
      return { na4 };
    });

    await page.context().close();
  });

  test('test 2：徽章邊界（NF-20 ~ NF-21）', async ({ request, browser }) => {
    test.setTimeout(150_000);
    const runId = newRunId();
    const z0 = await provision(request, runId, 'z0', ['SITTER'], '保母Z0');
    const x = await provision(request, runId, 'x', ['SITTER'], '保母X');
    const y = await provision(request, runId, 'y', ['OWNER'], '飼主Y');

    const z0Page = await openBrowserAs(browser, z0);
    const z0Na4 = trackApiCalls(z0Page, 'GET', NA4_PATH);
    const z0Na1 = trackApiCalls(z0Page, 'GET', NA1_PATH);
    await step('NF-20 未讀 0：空狀態、無徽章', z0Page, async () => {
      await z0Page.goto('/sitter/notifications');
      await expect(z0Page.getByTestId('notification-groups-empty')).toHaveText(EMPTY_TEXT);
      await expect(z0Page.getByTestId('nav-bottom-notifications')).toBeVisible();
      await expect(z0Page.getByTestId('nav-bottom-notifications-badge')).toHaveCount(0);
      const na4 = await lastCallSince(z0Na4, 0, 'NA4');
      const na1 = await lastCallSince(z0Na1, 0, 'NA1');
      expect((na4.responseBody as UnreadCountView).unreadCount).toBe(0);
      const groups = na1.responseBody as NotificationGroupsView;
      expect(groups.content).toEqual([]);
      expect(Object.keys(groups)).not.toContain('platform');
      return { na4: na4.responseBody, na1: groups };
    });
    await z0Page.context().close();

    const seeded = await apiStep('NF-21 前置：SEED X 120 則未讀（對象 Y）', async () => {
      const out = await seedNotifications(request, {
        recipientUserId: x.userId,
        recipientRole: 'SITTER',
        subjectUserId: y.userId,
        type: 'ORDER_ACTIVATED',
        linkPath: '/sitter/orders',
        count: 120
      });
      expect(out).toHaveLength(120);
      return { count: out.length, first: out[0] };
    });

    const xPage = await openBrowserAs(browser, x);
    const xNa4 = trackApiCalls(xPage, 'GET', NA4_PATH);
    const xNa1 = trackApiCalls(xPage, 'GET', NA1_PATH);
    await step('NF-21 未讀 120：徽章「99+」，NA4 實數 120', xPage, async () => {
      await xPage.goto('/sitter/notifications');
      await expect(xPage.getByTestId(`notification-group-${y.userId}`)).toBeVisible();
      await expect(xPage.getByTestId('nav-bottom-notifications-badge')).toHaveText('99+');
      const na4 = await lastCallSince(xNa4, 0, 'NA4');
      const na1 = await lastCallSince(xNa1, 0, 'NA1');
      expect((na4.responseBody as UnreadCountView).unreadCount).toBe(120);
      const groups = na1.responseBody as NotificationGroupsView;
      expect(groups.content[0].unreadCount).toBe(120);
      return { seeded, na4: na4.responseBody, na1Group0: groups.content[0] };
    });
    await xPage.context().close();
  });

  // 確認鏈含 E11 上傳憑證（GCS），比照 TS-017 §2.2 單張確認鏈約 15 秒
  test('test 3：停權通知歸保母群組（NF-22 ~ NF-23）', async ({ request, browser }) => {
    test.setTimeout(240_000);
    const runId = newRunId();
    const p = await provision(request, runId, 'p', ['SITTER'], '停權保母P');
    const { serverTime } = await serverNowMs(request, p.userId);
    const pPlan = await bookableSetup(request, p.userId, serverTime);
    const o2 = await provision(request, runId, 'o2', ['OWNER'], '飼主O2');
    const o2Cat = await standardOwner(request, o2.userId);
    const admin = await provision(request, runId, 'admin', ['ADMIN'], '管理員');
    const TYPE = 'SITTER_SUSPENDED_OWNER';
    let before = 0;

    await apiStep('NF-22 前置：ord-P1 CONFIRMED、ord-P2 PENDING，admin 停權 P', async () => {
      const sitter = { userId: p.userId, planId: pPlan };
      const ordP1 = await book(request, o2, o2Cat, sitter, serverTime, 3);
      await awaitOrderStatus(request, p, ordP1, ['PENDING']);
      const quoted = unwrap(
        await orderApi.quoteOrder(request, p, ordP1, { expectedAmount: P1_PLAN.unitPrice ?? 500 }),
        'E6'
      );
      const paymentId = quoted.payment?.paymentId ?? '';
      await awaitOrderStatus(request, o2, ordP1, ['PENDING_PAYMENT']);
      const sub = unwrap(
        await orderApi.submitPaymentProof(request, o2, ordP1, paymentId, {
          lastFive: '12345',
          file: pngUpload()
        }),
        'E11'
      );
      unwrap(await orderApi.verifyPayment(request, p, ordP1, paymentId, sub.submissionId), 'E14');
      const d1 = await awaitOrderStatus(request, o2, ordP1, ['CONFIRMED']);
      const ordP2 = await book(request, o2, o2Cat, sitter, serverTime, 10);
      const d2 = await awaitOrderStatus(request, o2, ordP2, ['PENDING']);
      before = (await nt1(request, o2.userId, 'OWNER', TYPE)).totalElements;
      const k7 = await kycSuspend(request, admin, p.userId, 'E2E 停權');
      expect(d1.status).toBe('CONFIRMED');
      expect(d2.status).toBe('PENDING');
      return { ordP1, ordP1Status: d1.status, ordP2, ordP2Status: d2.status, before, k7 };
    });

    const after = await apiStep('NF-23 NT1：O2 收 1 則 N-40（對象 P、無關聯訂單）', async () => {
      const list = await pollUntil(
        () => nt1(request, o2.userId, 'OWNER', TYPE),
        (r) => r.totalElements >= before + 1
      );
      expect(list.totalElements - before, '兩張訂單只 1 則').toBe(1);
      const n = list.content[0];
      expect(n.subjectUserId).toBe(p.userId);
      expect(Object.keys(n)).not.toContain('relatedOrderId');
      expect(n.category).toBe('ORDER_AFFAIR');
      expect(n.mandatory).toBe(false);
      const na3 = unwrap(await notifyApi.items(request, o2, 'platform'), 'NA3');
      expect(na3.content).toEqual([]);
      return { notification: brief(n), totalElements: list.totalElements, na3 };
    });

    const o2Page = await openBrowserAs(browser, o2);
    await step('NF-23 O2 第一層：停權保母P 群組、無平台；第二層有停權通知', o2Page, async () => {
      await o2Page.goto('/owner/notifications');
      const g = o2Page.getByTestId(`notification-group-${p.userId}`);
      await expect(g).toBeVisible();
      await expect(o2Page.getByTestId(`notification-group-${p.userId}-name`)).toHaveText(
        '停權保母P'
      );
      await expect(o2Page.getByTestId(`notification-group-${p.userId}-latest-title`)).toHaveText(
        TITLE.SITTER_SUSPENDED_OWNER
      );
      await expect(o2Page.getByTestId('notification-group-platform')).toHaveCount(0);
      await snap(o2Page, 'NF-23 O2 第一層');
      await g.click();
      await expect(o2Page).toHaveURL((url) => url.pathname === `/owner/notifications/${p.userId}`);
      await expect(
        o2Page.getByTestId(`notification-item-${after.notification.id}-title`)
      ).toHaveText(TITLE.SITTER_SUSPENDED_OWNER);
      return { notificationId: after.notification.id };
    });
    await o2Page.context().close();
  });

  test('test 4：已註銷對象（NF-24）', async ({ request, browser }) => {
    test.setTimeout(120_000);
    const runId = newRunId();
    const sCl = await provision(request, runId, 's-cl', ['SITTER'], '保母S-cl');
    const oCl = await provision(request, runId, 'o-cl', ['OWNER'], '將註銷飼主');
    const na1Body: { value?: NotificationGroupsView } = {};

    const pre = await apiStep('NF-24 前置：SEED S-cl ← O-cl，KT3 註銷 O-cl', async () => {
      const [id] = await seedNotifications(request, {
        recipientUserId: sCl.userId,
        recipientRole: 'SITTER',
        subjectUserId: oCl.userId,
        type: 'ORDER_ACTIVATED',
        linkPath: '/sitter/orders'
      });
      const kt3 = await closeTestAccount(request, oCl.userId);
      expect(kt3.status).toBe(204);
      return { notificationId: id, kt3Status: kt3.status };
    });

    const page = await openBrowserAs(browser, sCl);
    const na1Calls = trackApiCalls(page, 'GET', NA1_PATH);
    await step('NF-24 S-cl 第一層：對象顯示「已註銷使用者」', page, async () => {
      await page.goto('/sitter/notifications');
      await expect(page.getByTestId(`notification-group-${oCl.userId}-name`)).toHaveText(
        CLOSED_NAME
      );
      await expect(page.getByTestId('notification-groups-page')).not.toContainText('將註銷飼主');
      const call = await lastCallSince(na1Calls, 0, 'NA1');
      na1Body.value = call.responseBody as NotificationGroupsView;
      expect(na1Body.value.content[0].subjectClosed).toBe(true);
      expect(Object.keys(na1Body.value.content[0])).not.toContain('subjectDisplayName');
      return { na1: na1Body.value };
    });
    await page.context().close();

    await apiStep('NF-24 NT1：S-cl 的該則仍存在', async () => {
      const rows = (await nt1(request, sCl.userId, 'SITTER')).content;
      const row = rows.find((n) => n.id === pre.notificationId);
      expect(row).toBeDefined();
      return { notification: row && brief(row) };
    });
  });

  test('test 5：保留期限（NF-25 ~ NF-27）', async ({ request, browser }) => {
    test.setTimeout(120_000);
    const runId = newRunId();
    const r = await provision(request, runId, 'r', ['SITTER'], '保母R');
    const rO = await provision(request, runId, 'r-o', ['OWNER'], '飼主R-o');
    const ids = { old: '', fresh: '' };

    await apiStep('NF-25 前置：n-old 平移 −91 天、n-new 平移 −89 天', async () => {
      const { serverTime: now } = await serverNowMs(request, r.userId);
      const seedOne = async () =>
        (
          await seedNotifications(request, {
            recipientUserId: r.userId,
            recipientRole: 'SITTER',
            subjectUserId: rO.userId,
            type: 'ORDER_ACTIVATED',
            linkPath: '/sitter/orders'
          })
        )[0];
      ids.old = await seedOne();
      ids.fresh = await seedOne();
      const s1 = await notifyTestApi.shiftTime(request, ids.old, -91 * 1440);
      const s2 = await notifyTestApi.shiftTime(request, ids.fresh, -89 * 1440);
      expect(s1.ok, `NT3 n-old ${s1.status}`).toBe(true);
      expect(s2.ok, `NT3 n-new ${s2.status}`).toBe(true);
      const rows = (await nt1(request, r.userId, 'SITTER')).content;
      const at = (id: string) => Date.parse(rows.find((n) => n.id === id)?.createdAt ?? '');
      const nowMs = Date.parse(now);
      // 允許 10 分鐘誤差（serverTime 取於 SEED 之前；NT3 以建立時間平移）
      expect(Math.abs(at(ids.old) - (nowMs - 91 * DAY_MS))).toBeLessThan(10 * 60_000);
      expect(Math.abs(at(ids.fresh) - (nowMs - 89 * DAY_MS))).toBeLessThan(10 * 60_000);
      const na4 = unwrap(await notifyApi.unreadCount(request, r), 'NA4');
      expect(na4.unreadCount).toBe(2);
      return {
        ids,
        shift: { old: s1.status, fresh: s2.status },
        nt1: rows.map(brief),
        serverTime: now,
        na4
      };
    });

    await apiStep('NF-26 NC2 ?recipientUserId=R：只刪 n-old', async () => {
      const nc2 = await runNotificationCleanup(request, r.userId);
      expect(nc2.status).toBe(200);
      expect(nc2.body.job).toBe('notifications/cleanup');
      expect(nc2.body.processed).toBe(1);
      const rows = await pollUntil(
        async () => (await nt1(request, r.userId, 'SITTER')).content,
        (list) => list.length === 1
      );
      expect(rows.map((n) => n.id)).toEqual([ids.fresh]);
      const na4 = unwrap(await notifyApi.unreadCount(request, r), 'NA4');
      expect(na4.unreadCount).toBe(1);
      const na2 = unwrap(await notifyApi.items(request, r, rO.userId), 'NA2');
      expect(na2.totalElements).toBe(1);
      return { nc2: nc2.body, nt1: rows.map(brief), na4, na2TotalElements: na2.totalElements };
    });

    const page = await openBrowserAs(browser, r);
    await step('NF-26 R 第一層：對象 R-o 未讀「1」', page, async () => {
      await page.goto('/sitter/notifications');
      await expect(page.getByTestId(`notification-group-${rO.userId}-unread`)).toHaveText('1');
    });
    await page.context().close();

    await apiStep('NF-27 已清理通知 NA5 → 404；NC2 範圍檢查 404 / 400', async () => {
      const na5 = await notifyApi.markRead(request, r, ids.old);
      const ncRandom = await runNotificationCleanup(request, randomUUID());
      const ncOrder = await runNotificationCleanup(request, r.userId, { orderId: randomUUID() });
      expectApiError(na5, 404, 'NOT_FOUND');
      expectApiError(ncRandom, 404, 'NOT_FOUND');
      expectApiError(ncOrder, 400, 'VALIDATION_FAILED');
      const rows = (await nt1(request, r.userId, 'SITTER')).content;
      expect(rows.map((n) => n.id)).toContain(ids.fresh);
      return {
        na5: errOf(na5),
        nc2RandomUser: errOf(ncRandom),
        nc2WithOrderId: errOf(ncOrder),
        nt1: rows.map(brief)
      };
    });
  });
});
