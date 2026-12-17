import { randomUUID } from 'crypto';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { step, apiStep, snap } from '../support/evidence';
import { addDaysYmd, taipeiDate } from '../support/orderFixtures';
import {
  type AccountRole,
  type NotificationItem,
  type TestAccount,
  type TrackedCall,
  type UnreadCountView,
  DEFAULT_PAYOUT_ACCOUNT,
  P1_PLAN,
  awaitNotification,
  findTestNotification,
  newRunId,
  notifyApi,
  openBrowserAs,
  orderApi,
  ownerSetup,
  provisionAndLogin,
  responseBodyOf,
  seedNotifications,
  serverNowMs,
  sitterSetup,
  switchRole,
  tokenRoleClaim,
  taipeiMidnightMs,
  trackApiCalls,
  unwrap
} from './helpers';

/**
 * TS-014（Approved 2026-12-15）§2.2 BR-25 全站路由守衛（AC-2.5 情境 1–4 + ADMIN）。
 * 打真後端（CI = 正式站），帳號一律 `@e2e-journey.test`。TS §5.2：1 個 test，RG-01 ~ RG-08 依序執行。
 * 步驟標籤以 TS 步驟 ID（RG-NN）開頭。
 */

const NA4_PATH = '/api/notifications/unread-count';
const NA5_RE = /^\/api\/notifications\/[^/]+\/read$/;
const SWITCH_ROLE_PATH = '/api/auth/switch-role';
const PROMPT_OWNER = '此頁面屬於飼主身分，是否切換？';

const provision = (
  request: APIRequestContext,
  runId: string,
  alias: string,
  roles: AccountRole[],
  displayName: string
) => provisionAndLogin(request, { alias, roles, displayName, runId });

const atDay = (serverTime: string, days: number) =>
  new Date(taipeiMidnightMs(addDaysYmd(taipeiDate(serverTime), days))).toISOString();

/** TS §1 可預約設定，回 planId */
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

/** TS §1 飼主標準設定，回 petId */
async function standardOwner(request: APIRequestContext, userId: string) {
  const res = await ownerSetup(request, {
    userId,
    pets: [{ key: 'cat', name: '小橘', type: 'CAT' }]
  });
  return res.pets.cat;
}

/** TS §1.3 `BOOK(o, s, D+n)`，回 orderId */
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

const brief = (n: NotificationItem | undefined) =>
  n && {
    id: n.id,
    type: n.type,
    recipientRole: n.recipientRole,
    subjectUserId: n.subjectUserId,
    relatedOrderId: n.relatedOrderId,
    linkPath: n.linkPath,
    isRead: n.isRead,
    readAt: n.readAt
  };

const callsOf = (calls: TrackedCall[], from: number) =>
  calls.slice(from).map((c) => ({ path: c.path, status: c.status, requestBody: c.requestBody }));

async function expectPrompt(page: Page) {
  await expect(page.getByTestId('role-switch-prompt')).toBeVisible();
  await expect(page.getByTestId('role-switch-prompt-message')).toHaveText(PROMPT_OWNER);
}

test.describe('TS-014 §2.2 路由守衛', { tag: '@journey' }, () => {
  // 估算：provision 5 帳號 + setup 約 25 秒、2 張送單 + 1 則 NT2 約 10 秒、RG-02 ~ RG-08 約 10 次整頁載入約 50 秒，
  // 合計約 90 秒，取 2 倍餘裕
  test('RG-01 ~ RG-08 角色前綴路由守衛', async ({ request, browser }) => {
    test.setTimeout(240_000);
    const runId = newRunId();

    const ug0 = await provision(request, runId, 'ug', ['OWNER', 'SITTER'], '雙角色Ug');
    const { serverTime } = await serverNowMs(request, ug0.userId);
    const ugPlan = await bookableSetup(request, ug0.userId, serverTime);
    // Ug 以飼主身分 BOOK(Ug, Cg) 需要一隻貓（BOOK 的前提）
    const ugCat = await standardOwner(request, ug0.userId);
    const ugSitter0 = await switchRole(request, ug0, 'SITTER');
    const ugOwner = await switchRole(request, ugSitter0, 'CLIENT');
    const ag = await provision(request, runId, 'ag', ['OWNER'], '飼主Ag');
    const agCat = await standardOwner(request, ag.userId);
    const cg = await provision(request, runId, 'cg', ['SITTER'], '保母Cg');
    const cgPlan = await bookableSetup(request, cg.userId, serverTime);
    const wg = await provision(request, runId, 'wg', ['OWNER'], '飼主Wg');
    const admin = await provision(request, runId, 'admin', ['ADMIN'], '管理員');

    let ugSitter = ugSitter0;
    const ids = { ordG1: '', ordG2: '', ng1: '', ng2: '', ng2b: '' };

    await apiStep(
      'RG-01 前置：ord-g1（Ug 收 ng1）、ord-g2 + ng2 + ng2b（Ug 飼主身分未讀 2）、Ug 切回保母',
      async () => {
        ids.ordG1 = await book(
          request,
          ag,
          agCat,
          { userId: ug0.userId, planId: ugPlan },
          serverTime,
          3
        );
        const ng1 = await awaitNotification(request, ugSitter0, {
          type: 'NEW_BOOKING_REQUEST',
          role: 'SITTER',
          predicate: (n) => n.relatedOrderId === ids.ordG1
        });
        ids.ng1 = ng1.id;
        expect(ng1.linkPath).toBe(`/sitter/orders/${ids.ordG1}`);
        ids.ordG2 = await book(
          request,
          ugOwner,
          ugCat,
          { userId: cg.userId, planId: cgPlan },
          serverTime,
          3
        );
        const seeded = await seedNotifications(request, {
          recipientUserId: ug0.userId,
          recipientRole: 'OWNER',
          subjectUserId: cg.userId,
          type: 'ORDER_ACTIVATED',
          linkPath: `/owner/orders/${ids.ordG2}`,
          relatedOrderId: ids.ordG2
        });
        expect(seeded).toHaveLength(1);
        ids.ng2 = seeded[0];
        // 讓兩個身分的未讀數不同（OWNER 2、SITTER 1），RG-05 才能從 NA4 值分辨切換後的角色
        const seededB = await seedNotifications(request, {
          recipientUserId: ug0.userId,
          recipientRole: 'OWNER',
          subjectUserId: cg.userId,
          type: 'ORDER_ACTIVATED',
          linkPath: '/owner/orders'
        });
        expect(seededB).toHaveLength(1);
        ids.ng2b = seededB[0];
        ugSitter = await switchRole(request, ugOwner, 'SITTER');
        const n1 = await findTestNotification(request, ug0.userId, ids.ng1, 'SITTER');
        const n2 = await findTestNotification(request, ug0.userId, ids.ng2, 'OWNER');
        const n2b = await findTestNotification(request, ug0.userId, ids.ng2b, 'OWNER');
        expect(n1?.isRead).toBe(false);
        expect(n2?.isRead).toBe(false);
        expect(n2b?.isRead).toBe(false);
        const sitterNa4 = unwrap(await notifyApi.unreadCount(request, ugSitter), 'NA4 SITTER');
        const ownerNa4 = unwrap(await notifyApi.unreadCount(request, ugOwner), 'NA4 OWNER');
        expect(sitterNa4).toEqual({
          unreadCount: 1,
          otherRoleHasUnread: true,
          otherRoleAvailable: true
        });
        expect(ownerNa4).toEqual({
          unreadCount: 2,
          otherRoleHasUnread: true,
          otherRoleAvailable: true
        });
        return {
          ids,
          ng1: brief(n1),
          ng2: brief(n2),
          ng2b: brief(n2b),
          sitterNa4,
          ownerNa4
        };
      }
    );

    const page = await openBrowserAs(browser, ugSitter);
    const na4Calls = trackApiCalls(page, 'GET', NA4_PATH);
    const na5Calls = trackApiCalls(page, 'POST', NA5_RE);
    const switchCalls = trackApiCalls(page, 'POST', SWITCH_ROLE_PATH);
    const prompt = page.getByTestId('role-switch-prompt');

    const tab = await page.context().newPage();
    const tabNa5 = trackApiCalls(tab, 'POST', NA5_RE);
    await step('RG-02 新分頁直接開保母訂單網址：不提示、詳情頁渲染', tab, async () => {
      await tab.goto(`/sitter/orders/${ids.ordG1}`);
      const detail = tab.getByTestId('sitter-order-detail');
      await expect(detail).toBeVisible();
      await expect(detail.getByTestId('order-status-badge')).toHaveAttribute(
        'data-status',
        'PENDING'
      );
      await expect(tab.getByTestId('role-switch-prompt')).toHaveCount(0);
      expect(tabNa5, '期間無 NA5').toHaveLength(0);
      const n1 = await findTestNotification(request, ug0.userId, ids.ng1, 'SITTER');
      expect(n1?.isRead).toBe(false);
      return { na5Count: tabNa5.length, ng1: brief(n1) };
    });
    await tab.close();

    await step('RG-03 保母身分開飼主訂單網址：提示後取消，導回保母通知中心', page, async () => {
      const sw = switchCalls.length;
      const na5 = na5Calls.length;
      await page.goto(`/owner/orders/${ids.ordG2}`);
      await expectPrompt(page);
      await expect(page.getByTestId('owner-order-detail')).toHaveCount(0);
      await snap(page, 'RG-03 角色切換提示');
      await page.getByTestId('role-switch-prompt-btn-cancel').click();
      await expect(page).toHaveURL((url) => url.pathname === '/sitter/notifications');
      await expect(page.getByTestId(`notification-group-${ag.userId}`)).toBeVisible();
      await expect(prompt).toHaveCount(0);
      expect(switchCalls.length - sw, '無 switch-role 請求').toBe(0);
      expect(na5Calls.length - na5, '無 NA5').toBe(0);
      const n2 = await findTestNotification(request, ug0.userId, ids.ng2, 'OWNER');
      expect(n2?.isRead).toBe(false);
      return {
        switchRoleCalls: callsOf(switchCalls, sw),
        na5Calls: callsOf(na5Calls, na5),
        ng2: brief(n2)
      };
    });

    await step('RG-04 書籤開 /owner/visits：同一提示，取消後導回保母通知中心', page, async () => {
      const sw = switchCalls.length;
      await page.goto('/owner/visits');
      await expectPrompt(page);
      await snap(page, 'RG-04 角色切換提示');
      await page.getByTestId('role-switch-prompt-btn-cancel').click();
      await expect(page).toHaveURL((url) => url.pathname === '/sitter/notifications');
      await expect(prompt).toHaveCount(0);
      expect(switchCalls.length - sw, '無 switch-role 請求').toBe(0);
      return { switchRoleCalls: callsOf(switchCalls, sw) };
    });

    await step('RG-05 確認切換：切為飼主並留在原網址，不標已讀', page, async () => {
      const sw = switchCalls.length;
      await page.goto(`/owner/orders/${ids.ordG2}`);
      await expectPrompt(page);
      const na4From = na4Calls.length;
      await page.getByTestId('role-switch-prompt-btn-confirm').click();
      await expect(page).toHaveURL((url) => url.pathname === `/owner/orders/${ids.ordG2}`);
      const detail = page.getByTestId('owner-order-detail');
      await expect(detail).toBeVisible();
      await expect(detail.getByTestId('order-status-badge')).toHaveAttribute(
        'data-status',
        'PENDING'
      );
      await expect.poll(() => switchCalls.length - sw).toBe(1);
      const call = switchCalls[sw];
      expect(call.status).toBe(200);
      expect(call.requestBody).toEqual({ targetRole: 'CLIENT' });
      // 切換後以 OWNER 身分重抓 NA4（query key 依角色）：OWNER 未讀 2、SITTER 未讀 1，值可分辨角色
      await expect.poll(() => na4Calls.length).toBeGreaterThan(na4From);
      await expect
        .poll(
          () =>
            (na4Calls[na4Calls.length - 1].responseBody as UnreadCountView | undefined)
              ?.unreadCount,
          { message: '切換後最後一次 NA4 為 OWNER 的未讀數' }
        )
        .toBe(2);
      const na4Call = na4Calls[na4Calls.length - 1];
      const na4 = await responseBodyOf<UnreadCountView>(na4Call);
      expect(na4Call.status).toBe(200);
      expect(na4).toEqual({ unreadCount: 2, otherRoleHasUnread: true, otherRoleAvailable: true });
      const n2 = await findTestNotification(request, ug0.userId, ids.ng2, 'OWNER');
      const n2b = await findTestNotification(request, ug0.userId, ids.ng2b, 'OWNER');
      expect(n2?.isRead, '以網址開啟不標已讀').toBe(false);
      expect(n2b?.isRead).toBe(false);
      return {
        switchRole: { status: call.status, requestBody: call.requestBody },
        na4AfterSwitch: na4,
        ng2: brief(n2),
        ng2b: brief(n2b)
      };
    });

    await step('RG-06 無角色前綴路由（care-log）：不提示、不改導通知中心', page, async () => {
      await page.goto('/demo');
      const toSitter = page.getByTestId('btn-role-switch-sitter');
      await toSitter.click();
      await expect(toSitter).toHaveAttribute('aria-pressed', 'true');
      const sw = switchCalls.length;
      await page.goto(`/orders/${ids.ordG1}/visits/${randomUUID()}/care-log`);
      await page.waitForLoadState('networkidle');
      await expect(page).not.toHaveURL((url) => url.pathname === '/sitter/notifications');
      await expect(prompt).toHaveCount(0);
      expect(switchCalls.length - sw, '無 switch-role 請求').toBe(0);
      return { finalPath: new URL(page.url()).pathname, switchRoleCalls: callsOf(switchCalls, sw) };
    });
    await page.context().close();

    const wgPage = await openBrowserAs(browser, wg);
    const wgNa4 = trackApiCalls(wgPage, 'GET', NA4_PATH);
    const wgSwitch = trackApiCalls(wgPage, 'POST', SWITCH_ROLE_PATH);
    await step(
      'RG-07 只有 OWNER profile 開保母網址：不提示，交由 RequireRole',
      wgPage,
      async () => {
        await wgPage.goto(`/sitter/orders/${ids.ordG1}`);
        await expect(wgPage).toHaveURL((url) => url.pathname === '/demo');
        await expect(wgPage.getByTestId('role-switch-prompt')).toHaveCount(0);
        await expect.poll(() => wgNa4.length).toBeGreaterThan(0);
        const na4 = await responseBodyOf<UnreadCountView>(wgNa4[0]);
        expect(na4.otherRoleAvailable).toBe(false);
        expect(wgSwitch, '無 switch-role 請求').toHaveLength(0);
        const after = unwrap(await notifyApi.unreadCount(request, wg), 'NA4 Wg');
        expect(after.otherRoleAvailable, '未建立 SITTER profile').toBe(false);
        return { pageNa4: na4, switchRoleCalls: wgSwitch.length, na4After: after };
      }
    );
    await wgPage.context().close();

    const adminPage = await openBrowserAs(browser, admin);
    const adminNa4 = trackApiCalls(adminPage, 'GET', NA4_PATH);
    const adminSwitch = trackApiCalls(adminPage, 'POST', SWITCH_ROLE_PATH);
    await step('RG-08 ADMIN 開飼主網址：不提示、不呼叫 NA4', adminPage, async () => {
      await adminPage.goto(`/owner/orders/${ids.ordG2}`);
      await expect(adminPage).toHaveURL((url) => url.pathname === '/demo');
      await adminPage.waitForLoadState('networkidle');
      await expect(adminPage.getByTestId('role-switch-prompt')).toHaveCount(0);
      expect(adminNa4, '無 NA4 請求').toHaveLength(0);
      expect(adminSwitch, '無 switch-role 請求').toHaveLength(0);
      return {
        finalPath: new URL(adminPage.url()).pathname,
        na4Calls: adminNa4.length,
        switchRoleCalls: adminSwitch.length
      };
    });
    await adminPage.context().close();
  });
});
