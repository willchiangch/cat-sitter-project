import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import type { BookingContext, CreateOrderRequest } from '../../src/api/orderApi';
import type { KycTransitionResult, SitterKycMe, SitterKycSummary } from '../../src/api/kycApi';
import type { PublicSitterProfile, SelfProfileView } from '../../src/api/publicProfileApi';
import { step, apiStep } from '../support/evidence';
import { addDaysYmd, taipeiDate } from '../support/orderFixtures';
import {
  type ApiResult,
  type SaveProfileBody,
  type TestAccount,
  type TrackedCall,
  DEFAULT_PAYOUT_ACCOUNT,
  auditsOf,
  awaitKycInspect,
  awaitOrderStatus,
  comparable,
  countMyNotifications,
  dispatchEmailsFor,
  expectApiError,
  expectCalls,
  expectFullProfile,
  expectRestrictedProfile,
  expectStillAnonymous,
  fulfillApi,
  guardTaipeiMidnight,
  inspectKyc,
  inspectOrder,
  kycApi,
  kycCounts,
  kycFixture,
  kycLatestRecordId,
  kycNotificationsOf,
  kycSubmit,
  money,
  newNotificationsSince,
  newRunId,
  notificationIds,
  openBrowserAs,
  orderApi,
  ownerSetup,
  pageText,
  pickBookingDate,
  pngUpload,
  pollUntil,
  profileApi,
  profileBodyOf,
  provisionAndLogin,
  responseBodyOf,
  serverNowMs,
  sitterHeaderCount,
  sitterSetup,
  taipeiMidnightMs,
  trackApiCalls,
  trackLoginRequests,
  unwrap
} from './helpers';

/**
 * TS-JOURNEY-05（Approved 2026-12-10）：信任與預約門禁邊界。
 * T1（§2.1–§2.4 + §3 插入的 J5-E01–E05）同一位保母走 UNVERIFIED → PENDING_REVIEW → REJECTED → PENDING_REVIEW →
 * VERIFIED → SUSPENDED → VERIFIED，一個 test；T2（§2.5）隱藏 vs 停權另一個 test。
 * 打真後端（CI = 正式站），帳號 `@e2e-journey.test`；KYC 證件與頭像一律 API 直送 fixture（§0.2 上傳）。
 * 步驟標籤以 TS 步驟 ID（J5-xx / J5-Exx）開頭。
 */

const PRICE = 500;
const MSG_NOT_VERIFIED = '此保母尚未完成實名認證，暫不開放預約';
const MSG_PAUSED = '保母目前暫停接受新預約';
const MSG_UNAVAILABLE = '保母目前不開放預約';
const OWNER_SUSPEND_CONTENT =
  '保母 小明 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價';
const STANDARD_AREA = { city: '臺北市', district: '大安區' };

const errOf = (r: ApiResult) => ({
  status: r.status,
  code: r.error?.code,
  payload: r.error?.payload
});

interface Owner {
  account: TestAccount;
  catId: string;
}

async function provisionOwner(
  request: APIRequestContext,
  runId: string,
  alias: string
): Promise<Owner> {
  const account = await provisionAndLogin(request, {
    alias,
    roles: ['OWNER'],
    displayName: `飼主${alias}`,
    runId
  });
  const set = await ownerSetup(request, {
    userId: account.userId,
    pets: [{ key: 'cat', name: `${alias}的貓`, type: 'CAT' }],
    emailPreferences: { ORDER_AFFAIR: true }
  });
  return { account, catId: set.pets.cat };
}

/** §0.2 `BOOK(o, s, d)` */
const bookBody = (
  sitterId: string,
  planId: string,
  o: Owner,
  date: string
): CreateOrderRequest => ({
  sitterId,
  groups: [{ planId, dates: [date], dailyCount: 1, petIds: [o.catId] }],
  expectedAmount: PRICE
});

/** 「不揭露停權」（§0.2）：無 kycStatus / suspended / suspendReason 鍵，原始字串不含 SUSPENDED 與原因 */
function expectNoSuspensionDisclosed(res: ApiResult, reason: string) {
  for (const key of ['kycStatus', 'suspended', 'suspendReason']) {
    expect(res.body as object, `回應不應有 ${key}`).not.toHaveProperty(key);
  }
  expect(res.raw).not.toContain('SUSPENDED');
  expect(res.raw).not.toContain(reason);
}

/** E31 無方案（§0.2）：plans 不存在或長度 0 */
const expectNoPlans = (ctx: BookingContext) => expect(ctx.plans?.length ?? 0).toBe(0);

interface AnonView {
  page: Page;
  tracker: ReturnType<typeof trackLoginRequests>;
  e31: TrackedCall[];
  sp5: TrackedCall[];
  request: APIRequestContext;
  close: () => Promise<void>;
}

/** 全新匿名 context（不注入任何 storage），記錄 login 次數與 SP5 / E31 是否帶 Authorization */
async function anonView(browser: Browser, sitterId: string): Promise<AnonView> {
  const context = await browser.newContext();
  const page = await context.newPage();
  return {
    page,
    tracker: trackLoginRequests(page),
    e31: trackApiCalls(page, 'GET', `/api/sitters/${sitterId}/booking-context`),
    sp5: trackApiCalls(page, 'GET', `/api/sitters/${sitterId}/profile`),
    request: context.request,
    close: () => context.close()
  };
}

/** 匿名頁面約定（§0.2）：0 次登入、SP5 / E31 不帶 Authorization */
async function expectAnonymousContract(v: AnonView) {
  await expectStillAnonymous(v.page, v.tracker);
  await expect.poll(() => v.e31.length).toBeGreaterThan(0);
  await expect.poll(() => v.sp5.length).toBeGreaterThan(0);
  expect(
    [...v.e31, ...v.sp5].every((c) => !c.hasAuthorization),
    'SP5 / E31 不帶 Authorization'
  ).toBe(true);
  return { logins: v.tracker.count, e31Calls: v.e31.length, sp5Calls: v.sp5.length };
}

const header = (page: Page) => ({
  name: page.getByTestId('public-booking-sitter-name'),
  avatar: page.getByTestId('public-booking-sitter-avatar'),
  bio: page.getByTestId('public-booking-sitter-bio'),
  tag0: page.getByTestId('public-booking-sitter-tag-0'),
  area0: page.getByTestId('public-booking-sitter-area-0'),
  unavailable: page.getByTestId('public-booking-unavailable-message'),
  submit: page.getByTestId('public-booking-btn-submit'),
  planCards: page.locator(
    '[data-testid^="public-booking-plan-card-"]:not([data-testid$="-btn-add"])'
  )
});

/** 預約頁 NOT_VERIFIED / UNAVAILABLE：訊息、無方案卡、無頁首 */
async function expectRestrictedPage(page: Page, message: string, mustNotContain: string[]) {
  const h = header(page);
  await expect(h.unavailable).toHaveText(message);
  await expect(h.planCards).toHaveCount(0);
  expect(await sitterHeaderCount(page)).toBe(0);
  const text = await pageText(page);
  for (const s of mustNotContain) expect(text, `頁面不應含「${s}」`).not.toContain(s);
}

/** 預約頁頁首五項完整（J5-11 / J5-22 / J5-32） */
async function expectFullHeader(page: Page, bio: string) {
  const h = header(page);
  await expect(h.name).toHaveText('小明');
  await expect(h.avatar).toBeVisible();
  await expect(h.avatar).toHaveAttribute('data-default', 'true');
  await expect(h.bio).toContainText(bio);
  await expect(h.tag0).toHaveText('老貓照護');
  await expect(h.area0).toHaveText('臺北市大安區');
}

test.describe('TS-JOURNEY-05 信任與預約門禁邊界', { tag: '@journey' }, () => {
  test('T1 §2.1–§2.4：未認證 → 退件 → 核准可預約 → 停權只擋新生意 → 解除停權', async ({
    request,
    browser
  }) => {
    test.setTimeout(900_000);
    const runId = newRunId();

    // ---------------------------------------------------------------- §1 前置
    const p = await apiStep(
      '前置：provision sitter（小明）、owner-A/B/C/X、admin、S-lock（§1.1）',
      async () => {
        const sitter = await provisionAndLogin(request, {
          alias: 'sitter',
          roles: ['SITTER'],
          displayName: '小明',
          runId
        });
        const { serverTime } = await serverNowMs(request, sitter.userId);
        const today = taipeiDate(serverTime);
        const at = (days: number) =>
          new Date(taipeiMidnightMs(addDaysYmd(today, days))).toISOString();
        const plan = [
          { key: 'p1', title: '到府餵食', unitPrice: PRICE, petTypes: ['CAT'], active: true }
        ];
        const setup = await sitterSetup(request, {
          userId: sitter.userId,
          tier: 'PRO',
          subscriptionExpiresAt: at(30),
          payoutAccount: DEFAULT_PAYOUT_ACCOUNT,
          plans: plan,
          questions: [],
          emailPreferences: { ORDER_AFFAIR: true }
        });
        const ownerA = await provisionOwner(request, runId, 'owner-a');
        const ownerB = await provisionOwner(request, runId, 'owner-b');
        const ownerC = await provisionOwner(request, runId, 'owner-c');
        const ownerX = await provisionOwner(request, runId, 'owner-x');
        const admin = await provisionAndLogin(request, {
          alias: 'admin',
          roles: ['ADMIN'],
          displayName: '審核員',
          runId
        });
        const sLock = await provisionAndLogin(request, {
          alias: 's-lock',
          roles: ['SITTER'],
          displayName: '鎖定保母',
          runId
        });
        await sitterSetup(request, {
          userId: sLock.userId,
          tier: 'PRO',
          kycStatus: 'VERIFIED',
          subscriptionExpiresAt: at(30),
          plans: plan
        });
        unwrap(
          await profileApi.save(request, sLock, {
            displayName: '鎖定保母',
            bio: '標準自介',
            tags: ['老貓照護'],
            serviceAreas: [STANDARD_AREA]
          }),
          'SP2 S-lock'
        );
        unwrap(await profileApi.setVisibility(request, sLock, 'PUBLIC'), 'SP4 S-lock');
        await sitterSetup(request, { userId: sLock.userId, subscriptionExpiresAt: at(-1) });
        return {
          sitter,
          planId: setup.plans.p1,
          serverTime,
          today,
          ownerA,
          ownerB,
          ownerC,
          ownerX,
          admin,
          sLock
        };
      }
    );
    guardTaipeiMidnight(p.serverTime);
    const D = (n: number) => addDaysYmd(p.today, n);
    const { sitter, admin, ownerA, ownerB, ownerC, ownerX, sLock } = p;
    const sid = sitter.userId;
    const P1 = p.planId;
    const allOwners = [ownerA, ownerB, ownerC, ownerX];

    // ================================================================ §2.1 未認證
    await apiStep(
      'J5-01 匿名 SP5 / E31 → NOT_VERIFIED（先於隱藏）、不含檔案內容；本人 → SELF',
      async () => {
        const kt1 = await inspectKyc(request, sid);
        expect(kt1.kycStatus).toBe('UNVERIFIED');
        const sp1 = unwrap(await profileApi.getSelf(request, sitter), 'SP1');
        expect(sp1.visibility).toBe('HIDDEN');
        const anonSp5 = unwrap(await profileApi.getPublic(request, sid), 'SP5');
        expectRestrictedProfile(anonSp5, 'NOT_VERIFIED');
        const anonE31 = unwrap(await orderApi.getBookingContext(request, sid), 'E31');
        expect(anonE31.bookability).toBe('NOT_VERIFIED');
        expectNoPlans(anonE31);
        const selfSp5 = unwrap(await profileApi.getPublic(request, sid, sitter), 'SP5 本人');
        const selfE31 = unwrap(await orderApi.getBookingContext(request, sid, sitter), 'E31 本人');
        expect(selfSp5).toEqual({ sitterId: sid, bookability: 'SELF', tags: [], serviceAreas: [] });
        expect(selfE31.bookability).toBe('SELF');
        return {
          kt1: kt1.kycStatus,
          sp1,
          anonSp5,
          anonE31: anonE31.bookability,
          selfSp5,
          selfE31: selfE31.bookability
        };
      }
    );

    const sitterPage = await openBrowserAs(browser, sitter);
    const sp2Calls = trackApiCalls(sitterPage, 'PUT', '/api/sitter/profile');
    const sp4Calls = trackApiCalls(sitterPage, 'PUT', '/api/sitter/profile/visibility');
    const k9Calls = trackApiCalls(sitterPage, 'GET', '/api/sitter/kyc/summary');
    const toggle = sitterPage.getByTestId('sitter-profile-visibility-toggle');
    await step(
      'J5-02 sitter 於 /sitter/profile-settings 填顯示名稱、自介、標籤、服務區域後儲存',
      sitterPage,
      async () => {
        await sitterPage.goto('/sitter/profile-settings');
        await expect(sitterPage.getByTestId('sitter-profile-hidden-hint')).toBeVisible();
        await sitterPage.getByTestId('sitter-profile-input-display-name').fill('小明');
        await sitterPage
          .getByTestId('sitter-profile-input-bio')
          .fill('小明的自介：十年貓咪照護經驗');
        await sitterPage.getByTestId('sitter-profile-input-tag').fill('老貓照護');
        await sitterPage.getByTestId('sitter-profile-btn-add-tag').click();
        await expect(sitterPage.getByTestId('sitter-profile-tag-0')).toContainText('老貓照護');
        await expect(sitterPage.getByTestId('sitter-profile-input-city')).toBeEnabled();
        await sitterPage.getByTestId('sitter-profile-input-city').selectOption('臺北市');
        await sitterPage.getByTestId('sitter-profile-input-district').selectOption('大安區');
        await sitterPage.getByTestId('sitter-profile-btn-add-area').click();
        await expect(sitterPage.getByTestId('sitter-profile-area-0')).toContainText('臺北市大安區');
        await sitterPage.getByTestId('sitter-profile-btn-save').click();
        await expect(sitterPage.getByText('已儲存')).toBeVisible();
        const [call] = await expectCalls(sp2Calls, 1, 'SP2');
        expect(call.status).toBe(200);
        return { sp2: { status: call.status, request: call.requestBody } };
      }
    );
    await step(
      'J5-02 點公開切換：hidden-hint 消失、data-visibility=PUBLIC、aria-checked=true',
      sitterPage,
      async () => {
        await toggle.click();
        await expect(toggle).toHaveAttribute('data-visibility', 'PUBLIC');
        await expect(toggle).toHaveAttribute('aria-checked', 'true');
        await expect(sitterPage.getByTestId('sitter-profile-hidden-hint')).toHaveCount(0);
        const [call] = await expectCalls(sp4Calls, 1, 'SP4');
        expect(call.status).toBe(200);
        expect(call.requestBody).toEqual({ visibility: 'PUBLIC' });
        return { sp4: { status: call.status, request: call.requestBody } };
      }
    );
    await step(
      'J5-02 保母端首頁：sitter-kyc-banner「尚未完成實名認證，完成後才能接受預約」',
      sitterPage,
      async () => {
        await sitterPage.goto('/sitter/orders');
        await expect(sitterPage.getByTestId('sitter-kyc-banner')).toHaveText(
          '尚未完成實名認證，完成後才能接受預約'
        );
      }
    );
    const PF0 = await apiStep(
      'J5-02 頁面 K9 = UNVERIFIED；SP1 displayName=小明、PUBLIC、無 avatarUrl（快照 PF0）',
      async () => {
        await expect.poll(() => k9Calls.length).toBeGreaterThan(0);
        const k9 = await responseBodyOf<SitterKycSummary>(k9Calls.at(-1)!);
        expect(k9.kycStatus).toBe('UNVERIFIED');
        const sp1 = unwrap(await profileApi.getSelf(request, sitter), 'SP1');
        expect(sp1.displayName).toBe('小明');
        expect(sp1.visibility).toBe('PUBLIC');
        expect(sp1).not.toHaveProperty('avatarUrl');
        return sp1;
      }
    );

    const anon3 = await anonView(browser, sid);
    await step(
      'J5-03 全新匿名 context 開 /booking/{sitter}：未認證訊息、無方案、無頁首、不含名稱與自介',
      anon3.page,
      async () => {
        await anon3.page.goto(`/booking/${sid}`);
        await expectRestrictedPage(anon3.page, MSG_NOT_VERIFIED, [
          '小明',
          '十年貓咪照護經驗',
          '保母休息中'
        ]);
      }
    );
    await apiStep(
      'J5-03 匿名頁面約定；同 context 不帶 token 的 SP5 / E31 → NOT_VERIFIED',
      async () => {
        const contract = await expectAnonymousContract(anon3);
        const sp5 = unwrap(await profileApi.getPublic(anon3.request, sid), 'SP5');
        const e31 = unwrap(await orderApi.getBookingContext(anon3.request, sid), 'E31');
        expectRestrictedProfile(sp5, 'NOT_VERIFIED');
        expect(e31.bookability).toBe('NOT_VERIFIED');
        expectNoPlans(e31);
        return { contract, sp5, e31: e31.bookability };
      }
    );
    await anon3.close();

    await apiStep(
      'J5-04 BOOK(owner-A, sitter, D+3) → 403 SITTER_NOT_BOOKABLE（NOT_VERIFIED）；E3 評估中 0',
      async () => {
        const e1 = await orderApi.createOrder(
          request,
          ownerA.account,
          bookBody(sid, P1, ownerA, D(3))
        );
        expectApiError(e1, 403, 'SITTER_NOT_BOOKABLE', { reason: 'NOT_VERIFIED' });
        const e3 = unwrap(
          await orderApi.listOrders(request, ownerA.account, { tab: 'EVALUATING' }),
          'E3'
        );
        expect(e3.totalElements).toBe(0);
        return { e1: errOf(e1), e3: e3.totalElements };
      }
    );

    await apiStep(
      'J5-05 sitter 以 API 提交 K1（jpg-ok + png-ok）→ PENDING_REVIEW；審核中仍可 SP2 改自介',
      async () => {
        const k1 = await kycSubmit(request, sitter, {
          idCardFront: kycFixture('jpg-ok'),
          selfie: kycFixture('png-ok')
        });
        expect(k1.kycStatus).toBe('PENDING_REVIEW');
        const sp2 = await profileApi.save(
          request,
          sitter,
          profileBodyOf(PF0, { bio: '審核中更新的自介' })
        );
        expect(sp2.status).toBe(200);
        return { k1, sp2: sp2.status };
      }
    );
    const ownerAPage = await openBrowserAs(browser, ownerA.account);
    await step(
      'J5-05 owner-A 登入開 /booking/{sitter}：同 J5-03，不含「審核中更新的自介」',
      ownerAPage,
      async () => {
        await ownerAPage.goto(`/booking/${sid}`);
        await expectRestrictedPage(ownerAPage, MSG_NOT_VERIFIED, ['審核中更新的自介', '小明']);
      }
    );
    await apiStep('J5-05 owner-A 的 SP5 / E31 → NOT_VERIFIED；送單 403；E3 仍 0', async () => {
      const sp5 = unwrap(await profileApi.getPublic(request, sid, ownerA.account), 'SP5');
      const e31 = unwrap(await orderApi.getBookingContext(request, sid, ownerA.account), 'E31');
      expectRestrictedProfile(sp5, 'NOT_VERIFIED');
      expect(e31.bookability).toBe('NOT_VERIFIED');
      const e1 = await orderApi.createOrder(
        request,
        ownerA.account,
        bookBody(sid, P1, ownerA, D(3))
      );
      expectApiError(e1, 403, 'SITTER_NOT_BOOKABLE', { reason: 'NOT_VERIFIED' });
      const e3 = unwrap(
        await orderApi.listOrders(request, ownerA.account, { tab: 'EVALUATING' }),
        'E3'
      );
      expect(e3.totalElements).toBe(0);
      return { sp5, e31: e31.bookability, e1: errOf(e1), e3: e3.totalElements };
    });
    await apiStep(
      'J5-E03 PENDING_REVIEW 時 ADMIN K7 → 409 currentStatus=PENDING_REVIEW；狀態 / 稽核不變；E31 仍 NOT_VERIFIED',
      async () => {
        const before = kycCounts(await inspectKyc(request, sid));
        const res = await kycApi.suspend(request, admin, sid, { suspendReason: '測試' });
        expectApiError(res, 409, 'KYC_STATE_CONFLICT', { currentStatus: 'PENDING_REVIEW' });
        const after = kycCounts(await inspectKyc(request, sid));
        expect(after).toEqual(before);
        const e31 = unwrap(await orderApi.getBookingContext(request, sid), 'E31');
        expect(e31.bookability).toBe('NOT_VERIFIED');
        return { error: errOf(res), kt1: after, e31: e31.bookability };
      }
    );

    const r0 = await apiStep(
      'J5-06 ADMIN K4 取 R0 → K6「照片模糊」；SP5 / E31 NOT_VERIFIED 且不含原因',
      async () => {
        const recordId = await kycLatestRecordId(request, admin, sid);
        const k6 = unwrap(
          await kycApi.reject(request, admin, recordId, { rejectReason: '照片模糊' }),
          'K6'
        );
        expect(k6.kycStatus).toBe('REJECTED');
        const kt1 = await awaitKycInspect(request, sid, (i) => i.kycStatus === 'REJECTED');
        const sp5 = await profileApi.getPublic(request, sid);
        const e31 = await orderApi.getBookingContext(request, sid);
        expect(sp5.body.bookability).toBe('NOT_VERIFIED');
        expect(e31.body.bookability).toBe('NOT_VERIFIED');
        expect(sp5.raw).not.toContain('照片模糊');
        expect(e31.raw).not.toContain('照片模糊');
        return { recordId, k6, kt1: kt1.kycStatus, sp5: sp5.body, e31: e31.body.bookability };
      }
    );
    const anon6 = await anonView(browser, sid);
    await step(
      'J5-06 全新匿名 context 開 /booking/{sitter}：同 J5-03、不含「照片模糊」',
      anon6.page,
      async () => {
        await anon6.page.goto(`/booking/${sid}`);
        await expectRestrictedPage(anon6.page, MSG_NOT_VERIFIED, ['照片模糊', '小明']);
        return expectAnonymousContract(anon6);
      }
    );
    await anon6.close();
    await apiStep('J5-06 BOOK(owner-A) → 403 NOT_VERIFIED、回應不含「照片模糊」', async () => {
      const e1 = await orderApi.createOrder(
        request,
        ownerA.account,
        bookBody(sid, P1, ownerA, D(3))
      );
      expectApiError(e1, 403, 'SITTER_NOT_BOOKABLE', { reason: 'NOT_VERIFIED' });
      expect(e1.raw).not.toContain('照片模糊');
      return errOf(e1);
    });

    const r1 = await apiStep(
      'J5-07 sitter 以 API 重新提交（jpg-ok2 + png-ok2）得 R1；R0 已被取代；E31 NOT_VERIFIED；SP1 仍 PUBLIC',
      async () => {
        const k1 = await kycSubmit(request, sitter, {
          idCardFront: kycFixture('jpg-ok2'),
          selfie: kycFixture('png-ok2')
        });
        expect(k1.kycStatus).toBe('PENDING_REVIEW');
        expect(k1.recordId).not.toBe(r0.recordId);
        const kt1 = await inspectKyc(request, sid);
        const rec0 = kt1.records.find((r) => r.recordId === r0.recordId)!;
        expect(rec0.status).toBe('REJECTED');
        expect(rec0.supersededAt ?? null).not.toBeNull();
        expect(kt1.records.find((r) => r.recordId === k1.recordId)?.status).toBe('PENDING');
        const e31 = unwrap(await orderApi.getBookingContext(request, sid), 'E31');
        expect(e31.bookability).toBe('NOT_VERIFIED');
        const sp1 = unwrap(await profileApi.getSelf(request, sitter), 'SP1');
        expect(sp1.visibility).toBe('PUBLIC');
        return {
          recordId: k1.recordId,
          records: kt1.records,
          e31: e31.bookability,
          sp1: sp1.visibility
        };
      }
    );

    // ================================================================ §2.2 核准 → 成立
    const n10 = await apiStep('J5-10 前置：記 NCOUNT(sitter)、KT1 計數', async () => ({
      ids: await notificationIds(request, sitter, 'SITTER'),
      kt1: kycCounts(await inspectKyc(request, sid))
    }));
    const adminPage = await openBrowserAs(browser, admin);
    const k5Calls = trackApiCalls(
      adminPage,
      'POST',
      /^\/api\/admin\/kyc\/records\/[^/]+\/approve$/
    );
    const badge = adminPage.getByTestId('admin-kyc-sitter-status-badge');
    await step(
      'J5-10 ADMIN 開 /admin/kyc/sitters/{sitter}：核准前「審核中」',
      adminPage,
      async () => {
        await adminPage.goto(`/admin/kyc/sitters/${sid}`);
        await expect(badge).toHaveText('審核中');
        await expect(adminPage.getByTestId('admin-kyc-sitter-btn-approve')).toBeVisible();
      }
    );
    await step('J5-10 點核准：徽章「已認證」', adminPage, async () => {
      await adminPage.getByTestId('admin-kyc-sitter-btn-approve').click();
      await expect(badge).toHaveText('已認證');
      const [call] = await expectCalls(k5Calls, 1, 'K5');
      expect(call.status).toBe(200);
    });
    await step('J5-10 sitter 開 /sitter/kyc：徽章已認證、無橫幅', sitterPage, async () => {
      await sitterPage.goto('/sitter/kyc');
      await expect(sitterPage.getByTestId('sitter-kyc-status-badge')).toHaveText('已認證');
      await expect(sitterPage.getByTestId('sitter-kyc-banner')).toHaveCount(0);
    });
    await apiStep(
      'J5-10 K5 恰 1 次 200；KT1 VERIFIED、R1 APPROVED、稽核 +1；N1 +1「實名認證已通過」；C11 後 SUPPRESSED_TEST',
      async () => {
        expect(k5Calls).toHaveLength(1);
        expect((await responseBodyOf<KycTransitionResult>(k5Calls[0])).kycStatus).toBe('VERIFIED');
        const fresh = await newNotificationsSince(request, sitter, 'SITTER', n10.ids, 1);
        expect(fresh).toHaveLength(1);
        expect(fresh[0].title).toBe('實名認證已通過');
        await dispatchEmailsFor(request, sid);
        const kt1 = await awaitKycInspect(request, sid, (i) =>
          kycNotificationsOf(i, 'KYC_APPROVED').some((n) => n.emailStatus !== 'PENDING')
        );
        expect(kt1.kycStatus).toBe('VERIFIED');
        expect(kt1.records.find((r) => r.recordId === r1.recordId)?.status).toBe('APPROVED');
        expect(kt1.audits).toHaveLength(n10.kt1.audits + 1);
        expect(kt1.audits.at(-1)).toMatchObject({
          action: 'KYC_APPROVED',
          beforeStatus: 'PENDING_REVIEW',
          afterStatus: 'VERIFIED',
          operator: admin.userId
        });
        const note = kycNotificationsOf(kt1, 'KYC_APPROVED');
        expect(note).toHaveLength(1);
        expect(note[0]).toMatchObject({
          recipientRole: 'SITTER',
          mandatory: true,
          linkPath: '/sitter/kyc',
          emailStatus: 'SUPPRESSED_TEST'
        });
        return {
          k5: k5Calls[0].responseBody,
          n1: fresh.map((n) => n.title),
          audit: kt1.audits.at(-1),
          notification: note[0]
        };
      }
    );

    const anon11 = await anonView(browser, sid);
    await step(
      'J5-11 全新匿名 context 開 /booking/{sitter}：頁首五項、方案卡 P1、無不可預約訊息、登入提示',
      anon11.page,
      async () => {
        await anon11.page.goto(`/booking/${sid}`);
        await expectFullHeader(anon11.page, '審核中更新的自介');
        const h = header(anon11.page);
        await expect(anon11.page.getByTestId(`public-booking-plan-card-${P1}`)).toBeVisible();
        await expect(h.unavailable).toHaveCount(0);
        await expect(anon11.page.getByTestId('public-booking-login-hint')).toBeVisible();
        expect(await pageText(anon11.page)).not.toContain('保母休息中');
      }
    );
    await apiStep(
      'J5-11 匿名頁面約定；SP5 BOOKABLE 完整檔案（= SP1）；E31 BOOKABLE、1 個方案 P1 $500',
      async () => {
        const contract = await expectAnonymousContract(anon11);
        const sp1 = unwrap(await profileApi.getSelf(request, sitter), 'SP1');
        const sp5 = unwrap(await profileApi.getPublic(anon11.request, sid), 'SP5');
        expect(sp5.bookability).toBe('BOOKABLE');
        expectFullProfile(sp5, sp1);
        const e31 = unwrap(await orderApi.getBookingContext(anon11.request, sid), 'E31');
        expect(e31.bookability).toBe('BOOKABLE');
        expect(e31.plans).toHaveLength(1);
        expect(e31.plans?.[0]).toMatchObject({ planId: P1, unitPrice: PRICE });
        return { contract, sp5, e31: { bookability: e31.bookability, plans: e31.plans } };
      }
    );
    await anon11.close();

    const e1Calls = trackApiCalls(ownerAPage, 'POST', '/api/orders');
    await step(
      'J5-12 owner-A 於預約頁選 P1、D+0、每日 1 次：貓已勾、試算 $ 500、急件提示',
      ownerAPage,
      async () => {
        await ownerAPage.goto(`/booking/${sid}`);
        await ownerAPage.getByTestId(`public-booking-plan-card-${P1}-btn-add`).click();
        await expect(ownerAPage.getByTestId('public-booking-group-0')).toBeVisible();
        await pickBookingDate(ownerAPage, 0, D(0));
        await ownerAPage.getByTestId('public-booking-group-0-daily-count').selectOption('1');
        await expect(
          ownerAPage.getByTestId(`public-booking-group-0-pet-checkbox-${ownerA.catId}`)
        ).toBeChecked();
        await expect(ownerAPage.getByTestId('public-booking-estimate-amount')).toHaveText(
          money(PRICE)
        );
        await expect(ownerAPage.getByTestId('public-booking-urgent-hint')).toBeVisible();
      }
    );
    await step('J5-12 送出：導向 /owner/orders/{ord-A}', ownerAPage, async () => {
      await ownerAPage.getByTestId('public-booking-btn-submit').click();
      await expect(ownerAPage).toHaveURL(/\/owner\/orders\/[^/]+$/);
      await expect(ownerAPage.getByTestId('order-status-badge')).toHaveText('待評估');
    });
    const ordA = await apiStep(
      'J5-12 頁面 E1 恰 1 次、帶 Idempotency-Key、201 PENDING / baseAmount 500；E3 評估中 1 筆',
      async () => {
        const [call] = await expectCalls(e1Calls, 1, 'E1');
        expect(call.status).toBe(201);
        expect(call.idempotencyKey).toBeTruthy();
        const body = await responseBodyOf<{ orderId: string; status: string; baseAmount: number }>(
          call
        );
        expect(body).toMatchObject({ status: 'PENDING', baseAmount: PRICE });
        expect(ownerAPage.url()).toContain(`/owner/orders/${body.orderId}`);
        const e3 = await pollUntil(
          async () =>
            unwrap(await orderApi.listOrders(request, ownerA.account, { tab: 'EVALUATING' }), 'E3'),
          (r) => r.totalElements === 1
        );
        return { orderId: body.orderId, e1: body, e3: e3.totalElements };
      }
    );

    const chainA = await apiStep(
      'J5-13 ord-A 確認鏈（E6 → E11 → E14）→ CONFIRMED；F1 恰 1 筆 V1（D+0、PENDING）',
      async () => {
        const e6 = unwrap(
          await orderApi.quoteOrder(request, sitter, ordA.orderId, { expectedAmount: PRICE }),
          'E6'
        );
        expect(e6.status).toBe('PENDING_PAYMENT');
        const paymentId = e6.payment!.paymentId;
        await awaitOrderStatus(request, ownerA.account, ordA.orderId, ['PENDING_PAYMENT']);
        const e11 = await orderApi.submitPaymentProof(
          request,
          ownerA.account,
          ordA.orderId,
          paymentId,
          {
            lastFive: '12345',
            file: pngUpload()
          }
        );
        expect(e11.status).toBe(201);
        const e14 = await orderApi.verifyPayment(
          request,
          sitter,
          ordA.orderId,
          paymentId,
          e11.body.submissionId
        );
        expect(e14.status).toBe(200);
        const e2 = await awaitOrderStatus(request, ownerA.account, ordA.orderId, ['CONFIRMED']);
        const f1 = unwrap(await fulfillApi.listVisits(request, sitter, ordA.orderId), 'F1');
        expect(f1.visits).toHaveLength(1);
        expect(f1.visits[0]).toMatchObject({ serviceDate: D(0), status: 'PENDING' });
        return {
          e6: e6.status,
          e11: e11.status,
          e14: e14.status,
          e2: e2.status,
          v1: f1.visits[0].visitId
        };
      }
    );
    await step('J5-13 owner-A 開 /owner/orders/{ord-A}：狀態「已確認」', ownerAPage, async () => {
      await ownerAPage.goto(`/owner/orders/${ordA.orderId}`);
      await expect(ownerAPage.getByTestId('order-status-badge')).toHaveText('已確認');
    });

    const snap14 = await apiStep(
      'J5-14 建 ord-B（PENDING_PAYMENT，記 PB）、ord-C（PENDING）；記 NCOUNT 與 PF1',
      async () => {
        const b = unwrap(
          await orderApi.createOrder(request, ownerB.account, bookBody(sid, P1, ownerB, D(3))),
          'E1 ord-B'
        );
        await awaitOrderStatus(request, sitter, b.orderId, ['PENDING']);
        const q = unwrap(
          await orderApi.quoteOrder(request, sitter, b.orderId, { expectedAmount: PRICE }),
          'E6 ord-B'
        );
        const e2b = await awaitOrderStatus(request, ownerB.account, b.orderId, ['PENDING_PAYMENT']);
        const payments = unwrap(
          await orderApi.listPayments(request, ownerB.account, b.orderId),
          'E10'
        );
        const initial = payments.find((x) => x.paymentId === q.payment?.paymentId)!;
        expect(initial.status).toBe('UNPAID');
        const c = unwrap(
          await orderApi.createOrder(request, ownerC.account, bookBody(sid, P1, ownerC, D(5))),
          'E1 ord-C'
        );
        const e2c = await awaitOrderStatus(request, ownerC.account, c.orderId, ['PENDING']);
        const ids: Record<string, string[]> = {
          [sid]: await notificationIds(request, sitter, 'SITTER')
        };
        for (const o of allOwners)
          ids[o.account.userId] = await notificationIds(request, o.account, 'OWNER');
        const counts = { sitter: await countMyNotifications(request, sitter, 'SITTER') } as Record<
          string,
          number
        >;
        for (const o of allOwners)
          counts[o.account.email] = await countMyNotifications(request, o.account, 'OWNER');
        const PF1 = unwrap(await profileApi.getSelf(request, sitter), 'SP1');
        return {
          ordB: b.orderId,
          PB: initial.paymentId,
          ordC: c.orderId,
          e2b: e2b.status,
          e2c: e2c.status,
          ids,
          counts,
          PF1
        };
      }
    );
    const PF1: SelfProfileView = snap14.PF1;

    // ---- J5-E05 前半：owner-X 在 BOOKABLE 時開預約頁並選好 P1 / D+3（不送出）
    const ownerXPage = await openBrowserAs(browser, ownerX.account);
    const xE1 = trackApiCalls(ownerXPage, 'POST', '/api/orders');
    const xE31 = trackApiCalls(ownerXPage, 'GET', `/api/sitters/${sid}/booking-context`);
    const xSp5 = trackApiCalls(ownerXPage, 'GET', `/api/sitters/${sid}/profile`);
    await step(
      'J5-E05 owner-X 開 /booking/{sitter}（BOOKABLE），新增群組選 P1、D+3，不送出',
      ownerXPage,
      async () => {
        await ownerXPage.goto(`/booking/${sid}`);
        await ownerXPage.getByTestId(`public-booking-plan-card-${P1}-btn-add`).click();
        await expect(ownerXPage.getByTestId('public-booking-group-0')).toBeVisible();
        await pickBookingDate(ownerXPage, 0, D(3));
        await expect(ownerXPage.getByTestId('public-booking-btn-submit')).toBeEnabled();
      }
    );

    // ================================================================ §2.3 停權
    await apiStep(
      'J5-E01 VERIFIED 時 owner-A 打 K7、sitter 打 K7 / K8（對自己）→ 403 ROLE_MISMATCH；狀態 / 稽核 / 飼主通知不變',
      async () => {
        const before = kycCounts(await inspectKyc(request, sid));
        const results = [
          await kycApi.suspend(request, ownerA.account, sid, { suspendReason: 'x' }),
          await kycApi.suspend(request, sitter, sid, { suspendReason: 'x' }),
          await kycApi.unsuspend(request, sitter, sid, { unsuspendReason: 'x' })
        ];
        results.forEach((r) => expectApiError(r, 403, 'ROLE_MISMATCH'));
        const after = kycCounts(await inspectKyc(request, sid));
        expect(after.kycStatus).toBe('VERIFIED');
        expect(after.audits).toBe(before.audits);
        const counts: Record<string, number> = {};
        for (const o of allOwners) {
          counts[o.account.email] = await countMyNotifications(request, o.account, 'OWNER');
          expect(counts[o.account.email]).toBe(snap14.counts[o.account.email]);
        }
        return { errors: results.map(errOf), kt1: after, ownerCounts: counts };
      }
    );

    const kt1BeforeSuspend = kycCounts(await inspectKyc(request, sid));
    const k7Calls = trackApiCalls(adminPage, 'POST', `/api/admin/kyc/sitters/${sid}/suspend`);
    await step('J5-20 ADMIN 輸入「多次違規」點停權：徽章已停權', adminPage, async () => {
      await adminPage.goto(`/admin/kyc/sitters/${sid}`);
      await expect(badge).toHaveText('已認證');
      await adminPage.getByTestId('admin-kyc-sitter-input-suspend-reason').fill('多次違規');
      await adminPage.getByTestId('admin-kyc-sitter-btn-suspend').click();
      await expect(badge).toHaveText('已停權');
      const [call] = await expectCalls(k7Calls, 1, 'K7');
      expect(call.status).toBe(200);
    });
    await apiStep(
      'J5-20 K7 恰 1 次 200；KT1 SUSPENDED、原因、R1 仍 APPROVED、稽核 +1；SP1 與 PF1 完全相同',
      async () => {
        expect(k7Calls).toHaveLength(1);
        expect((await responseBodyOf<KycTransitionResult>(k7Calls[0])).kycStatus).toBe('SUSPENDED');
        const kt1 = await awaitKycInspect(request, sid, (i) => i.kycStatus === 'SUSPENDED');
        expect(kt1.suspendReason).toBe('多次違規');
        expect(kt1.records.find((r) => r.recordId === r1.recordId)?.status).toBe('APPROVED');
        expect(kt1.audits).toHaveLength(kt1BeforeSuspend.audits + 1);
        expect(kt1.audits.at(-1)).toMatchObject({
          action: 'SITTER_SUSPENDED',
          beforeStatus: 'VERIFIED',
          afterStatus: 'SUSPENDED',
          reason: '多次違規',
          operator: admin.userId
        });
        const sp1 = unwrap(await profileApi.getSelf(request, sitter), 'SP1');
        expect(sp1).toEqual(PF1);
        return { k7: k7Calls[0].responseBody, audit: kt1.audits.at(-1), sp1 };
      }
    );

    await step(
      'J5-21 sitter 開 /sitter/kyc：橫幅「帳號已暫停接受新預約：多次違規」、徽章已停權',
      sitterPage,
      async () => {
        await sitterPage.goto('/sitter/kyc');
        await expect(sitterPage.getByTestId('sitter-kyc-status-badge')).toHaveText('已停權');
        await expect(sitterPage.getByTestId('sitter-kyc-banner')).toHaveText(
          '帳號已暫停接受新預約：多次違規'
        );
      }
    );
    const after21 = await apiStep(
      'J5-21 通知：sitter +1（含原因）；owner-A / B / C 各恰 1 則（不含原因）、owner-X +0；C11 後 KT1',
      async () => {
        const smNew = await newNotificationsSince(request, sitter, 'SITTER', snap14.ids[sid], 1);
        expect(smNew).toHaveLength(1);
        expect(smNew[0].title).toBe('帳號已暫停接受新預約');
        expect(smNew[0].content).toContain('多次違規');
        const owners: Record<string, unknown> = {};
        for (const o of [ownerA, ownerB, ownerC]) {
          const fresh = await newNotificationsSince(
            request,
            o.account,
            'OWNER',
            snap14.ids[o.account.userId],
            1
          );
          expect(fresh, `${o.account.email} +1`).toHaveLength(1);
          expect(fresh[0].title).toBe('保母暫停接受新預約');
          expect(fresh[0].content).toBe(OWNER_SUSPEND_CONTENT);
          expect(fresh[0].content).not.toContain('多次違規');
          owners[o.account.email] = { title: fresh[0].title, content: fresh[0].content };
        }
        const xNew = await newNotificationsSince(
          request,
          ownerX.account,
          'OWNER',
          snap14.ids[ownerX.account.userId]
        );
        expect(xNew, 'owner-X 無訂單不通知').toHaveLength(0);
        for (const u of [sitter, ownerA.account, ownerB.account, ownerC.account])
          await dispatchEmailsFor(request, u.userId);
        const kt1 = await awaitKycInspect(request, sid, (i) =>
          [
            ...kycNotificationsOf(i, 'SITTER_SUSPENDED'),
            ...kycNotificationsOf(i, 'SITTER_SUSPENDED_OWNER')
          ].every((n) => n.emailStatus !== 'PENDING')
        );
        const sitterNote = kycNotificationsOf(kt1, 'SITTER_SUSPENDED');
        expect(sitterNote).toHaveLength(1);
        expect(sitterNote[0]).toMatchObject({ mandatory: true, emailStatus: 'SUPPRESSED_TEST' });
        const ownerNotes = kycNotificationsOf(kt1, 'SITTER_SUSPENDED_OWNER');
        expect(ownerNotes).toHaveLength(3);
        expect(ownerNotes.map((n) => n.recipientUserId).sort()).toEqual(
          [ownerA, ownerB, ownerC].map((o) => o.account.userId).sort()
        );
        for (const n of ownerNotes) {
          expect(n).toMatchObject({
            recipientRole: 'OWNER',
            mandatory: false,
            linkPath: '/owner/orders',
            emailStatus: 'SUPPRESSED_TEST'
          });
        }
        const counts: Record<string, number> = {};
        for (const o of [ownerA, ownerB, ownerC])
          counts[o.account.email] = await countMyNotifications(request, o.account, 'OWNER');
        return {
          sitter: smNew.map((n) => ({ title: n.title, content: n.content })),
          owners,
          ownerX: xNew.length,
          notifications: kt1.notifications,
          counts
        };
      }
    );
    await apiStep(
      'J5-E02 SUSPENDED 時 ADMIN 再送 K7 → 409 currentStatus=SUSPENDED；原因 / 稽核不變、不重發飼主通知',
      async () => {
        const res = await kycApi.suspend(request, admin, sid, { suspendReason: '再停一次' });
        expectApiError(res, 409, 'KYC_STATE_CONFLICT', { currentStatus: 'SUSPENDED' });
        const kt1 = await inspectKyc(request, sid);
        expect(kt1.suspendReason).toBe('多次違規');
        expect(auditsOf(kt1, 'SITTER_SUSPENDED')).toHaveLength(1);
        for (const o of [ownerA, ownerB, ownerC]) {
          expect(await countMyNotifications(request, o.account, 'OWNER')).toBe(
            after21.counts[o.account.email]
          );
        }
        return { error: errOf(res), kt1: kycCounts(kt1) };
      }
    );

    const anon22 = await anonView(browser, sid);
    const ownerXView = await ownerXPage.context().newPage();
    const errSus = {
      value: undefined as ApiResult | undefined,
      anonSp5Keys: [] as string[],
      message: ''
    };
    for (const [label, page] of [
      ['匿名', anon22.page],
      ['owner-X', ownerXView]
    ] as const) {
      await step(
        `J5-22 ${label} 開 /booking/{sitter}：頁首完整、方案卡可見、送出停用、「保母目前暫停接受新預約」、不揭露停權`,
        page,
        async () => {
          await page.goto(`/booking/${sid}`);
          await expectFullHeader(page, '審核中更新的自介');
          const h = header(page);
          await expect(page.getByTestId(`public-booking-plan-card-${P1}`)).toBeVisible();
          await expect(h.submit).toBeDisabled();
          await expect(h.unavailable).toHaveText(MSG_PAUSED);
          const text = await pageText(page);
          for (const s of ['尚未完成實名認證', '停權', '多次違規'])
            expect(text, `頁面不應含「${s}」`).not.toContain(s);
          errSus.message = (await h.unavailable.textContent()) ?? '';
        }
      );
    }
    await apiStep(
      'J5-22 匿名與 owner-X 的 SP5 / E31 皆 PAUSED、完整檔案、不揭露停權；送單 403 SUBSCRIPTION_LOCKED（ERR-SUS）',
      async () => {
        const contract = await expectAnonymousContract(anon22);
        const views = [];
        for (const [label, req, viewer] of [
          ['匿名', anon22.request, undefined],
          ['owner-X', request, ownerX.account]
        ] as const) {
          const sp5 = await profileApi.getPublic(req, sid, viewer);
          const e31 = await orderApi.getBookingContext(req, sid, viewer);
          expect(sp5.body.bookability).toBe('PAUSED');
          expect(e31.body.bookability).toBe('PAUSED');
          expectFullProfile(sp5.body, PF1);
          expect(e31.body.plans?.map((x) => x.planId)).toContain(P1);
          expectNoSuspensionDisclosed(sp5, '多次違規');
          expectNoSuspensionDisclosed(e31, '多次違規');
          if (!viewer) errSus.anonSp5Keys = Object.keys(sp5.body).sort();
          views.push({ viewer: label, sp5: sp5.body, e31: e31.body.bookability });
        }
        const e1 = await orderApi.createOrder(
          request,
          ownerX.account,
          bookBody(sid, P1, ownerX, D(3))
        );
        expectApiError(e1, 403, 'SUBSCRIPTION_LOCKED');
        errSus.value = e1;
        const e3 = unwrap(
          await orderApi.listOrders(request, ownerX.account, { tab: 'EVALUATING' }),
          'E3'
        );
        expect(e3.totalElements).toBe(0);
        return { contract, views, errSus: errOf(e1), e3: e3.totalElements };
      }
    );
    await anon22.close();
    await ownerXView.close();

    // ---- J5-E05 後半：同一頁點送出
    const e31Before = xE31.length;
    const sp5Before = xSp5.length;
    await step(
      'J5-E05 owner-X 在原預約頁點送出：403 後顯示「保母目前暫停接受新預約」、送出停用、已選內容保留',
      ownerXPage,
      async () => {
        await ownerXPage.getByTestId('public-booking-btn-submit').click();
        await expect(ownerXPage.getByTestId('public-booking-unavailable-message')).toHaveText(
          MSG_PAUSED
        );
        await expect(ownerXPage.getByTestId('public-booking-btn-submit')).toBeDisabled();
        await expect(ownerXPage).toHaveURL((u) => u.pathname === `/booking/${sid}`);
        await expect(ownerXPage.getByTestId('public-booking-group-0-plan')).toHaveValue(P1);
        await expect(ownerXPage.getByTestId(`public-booking-group-0-date-${D(3)}`)).toHaveAttribute(
          'aria-pressed',
          'true'
        );
      }
    );
    await apiStep(
      'J5-E05 頁面 E1 403 SUBSCRIPTION_LOCKED；重抓 E31 / SP5 各 1 次且 PAUSED；owner-X E3 0',
      async () => {
        const [call] = await expectCalls(xE1, 1, 'E1');
        expect(call.status).toBe(403);
        expect((await responseBodyOf<{ code: string }>(call)).code).toBe('SUBSCRIPTION_LOCKED');
        await expectCalls(xE31, e31Before + 1, 'E31 重抓');
        await expectCalls(xSp5, sp5Before + 1, 'SP5 重抓');
        const e31 = await responseBodyOf<BookingContext>(xE31.at(-1)!);
        const sp5 = await responseBodyOf<PublicSitterProfile>(xSp5.at(-1)!);
        expect(e31.bookability).toBe('PAUSED');
        expect(sp5.bookability).toBe('PAUSED');
        const e3 = unwrap(
          await orderApi.listOrders(request, ownerX.account, { tab: 'EVALUATING' }),
          'E3'
        );
        expect(e3.totalElements).toBe(0);
        return {
          e1: call.responseBody,
          e31: e31.bookability,
          sp5: sp5.bookability,
          e3: e3.totalElements
        };
      }
    );

    await apiStep(
      'J5-23 sitter 對 ord-C 原價報價 → 403 SUBSCRIPTION_LOCKED；ord-C 仍 PENDING、無付款、無 ORDER_QUOTED；E5 precheck.subscriptionLocked',
      async () => {
        const e6 = await orderApi.quoteOrder(request, sitter, snap14.ordC, {
          expectedAmount: PRICE
        });
        expectApiError(e6, 403, 'SUBSCRIPTION_LOCKED');
        const e2 = unwrap(await orderApi.getOrderDetail(request, sitter, snap14.ordC), 'E2');
        expect(e2.status).toBe('PENDING');
        const e10 = unwrap(await orderApi.listPayments(request, sitter, snap14.ordC), 'E10');
        expect(e10).toEqual([]);
        const ins = await inspectOrder(request, snap14.ordC);
        expect(ins.orderLogs.some((l) => l.actionType === 'ORDER_QUOTED')).toBe(false);
        const e5 = await orderApi.getEvaluation(request, sitter, snap14.ordC);
        expect(e5.status).toBe(200);
        expect(e5.body.precheck.subscriptionLocked).toBe(true);
        return { e6: errOf(e6), e2: e2.status, e10, e5: e5.body.precheck };
      }
    );
    await step(
      'J5-23 sitter 開 /sitter/orders/{ord-C}：預檢提示「您的訂閱已到期或遭停權，暫時無法接新訂單」',
      sitterPage,
      async () => {
        await sitterPage.goto(`/sitter/orders/${snap14.ordC}`);
        await expect(sitterPage.getByTestId('sitter-order-eval-precheck-banner')).toContainText(
          '您的訂閱已到期或遭停權，暫時無法接新訂單'
        );
      }
    );

    await apiStep(
      'J5-24 sitter 開始 ord-A 的 V1 → 200；V1 IN_PROGRESS、ord-A IN_PROGRESS、ORDER_STARTED',
      async () => {
        const f3 = await fulfillApi.startVisit(request, sitter, ordA.orderId, chainA.v1);
        expect(f3.status).toBe(200);
        const f2 = unwrap(
          await fulfillApi.getVisit(request, sitter, ordA.orderId, chainA.v1),
          'F2'
        );
        expect(f2.status).toBe('IN_PROGRESS');
        const e2 = await awaitOrderStatus(request, sitter, ordA.orderId, ['IN_PROGRESS']);
        const ins = await inspectOrder(request, ordA.orderId);
        expect(ins.orderLogs.some((l) => l.actionType === 'ORDER_STARTED')).toBe(true);
        return {
          f3: f3.status,
          f2: f2.status,
          e2: e2.status,
          logs: ins.orderLogs.map((l) => l.actionType)
        };
      }
    );

    await apiStep(
      'J5-25 owner-B 上傳憑證（PB）→ SUBMITTED；sitter 確認 → VERIFIED；ord-B CONFIRMED',
      async () => {
        const before = await inspectOrder(request, snap14.ordB);
        const count = (i: typeof before, a: string) =>
          i.orderLogs.filter((l) => l.actionType === a).length;
        const e11 = await orderApi.submitPaymentProof(
          request,
          ownerB.account,
          snap14.ordB,
          snap14.PB,
          {
            lastFive: '54321',
            file: pngUpload()
          }
        );
        expect(e11.status).toBe(201);
        expect(e11.body.paymentStatus).toBe('SUBMITTED');
        const e14 = await orderApi.verifyPayment(
          request,
          sitter,
          snap14.ordB,
          snap14.PB,
          e11.body.submissionId
        );
        expect(e14.status).toBe(200);
        expect(e14.body.paymentStatus).toBe('VERIFIED');
        const e2 = await awaitOrderStatus(request, ownerB.account, snap14.ordB, ['CONFIRMED']);
        const after = await inspectOrder(request, snap14.ordB);
        expect(
          count(after, 'PAYMENT_PROOF_SUBMITTED') - count(before, 'PAYMENT_PROOF_SUBMITTED')
        ).toBe(1);
        expect(count(after, 'PAYMENT_VERIFIED') - count(before, 'PAYMENT_VERIFIED')).toBe(1);
        return { e11: e11.body, e14: e14.body, e2: e2.status };
      }
    );

    const sp2Locked = trackApiCalls(sitterPage, 'PUT', '/api/sitter/profile');
    await step(
      'J5-26 sitter 改顯示名稱「停權改名」儲存：「帳號目前無法變更公開檔案」',
      sitterPage,
      async () => {
        await sitterPage.goto('/sitter/profile-settings');
        const name = sitterPage.getByTestId('sitter-profile-input-display-name');
        await expect(name).toHaveValue('小明');
        await name.fill('停權改名');
        await sitterPage.getByTestId('sitter-profile-btn-save').click();
        await expect(sitterPage.getByTestId('sitter-profile-page-error')).toHaveText(
          '帳號目前無法變更公開檔案'
        );
        const [call] = await expectCalls(sp2Locked, 1, 'SP2');
        expect(call.status).toBe(403);
      }
    );
    await step('J5-26 重新整理後顯示名稱仍「小明」', sitterPage, async () => {
      await sitterPage.reload();
      await expect(sitterPage.getByTestId('sitter-profile-input-display-name')).toHaveValue('小明');
    });
    await apiStep(
      'J5-26 頁面 SP2 403 SUBSCRIPTION_LOCKED；API SP3 / SP4 403；SP1 與 PF1 完全相同',
      async () => {
        expect((await responseBodyOf<{ code: string }>(sp2Locked[0])).code).toBe(
          'SUBSCRIPTION_LOCKED'
        );
        const sp3 = await profileApi.uploadAvatar(request, sitter, kycFixture('jpg500'));
        const sp4 = await profileApi.setVisibility(request, sitter, 'HIDDEN');
        expectApiError(sp3, 403, 'SUBSCRIPTION_LOCKED');
        expectApiError(sp4, 403, 'SUBSCRIPTION_LOCKED');
        const sp1 = unwrap(await profileApi.getSelf(request, sitter), 'SP1');
        expect(sp1).toEqual(PF1);
        return { sp2: sp2Locked[0].responseBody, sp3: errOf(sp3), sp4: errOf(sp4), sp1 };
      }
    );

    const ownerCPage = await openBrowserAs(browser, ownerC.account);
    for (const [label, page, orderId] of [
      ['ord-A（owner-A）', ownerAPage, ordA.orderId],
      ['ord-C（owner-C）', ownerCPage, snap14.ordC]
    ] as const) {
      await step(`J5-27 ${label} 訂單頁不含「停權」「多次違規」`, page, async () => {
        await page.goto(`/owner/orders/${orderId}`);
        await expect(page.getByTestId('order-status-badge')).toBeVisible();
        const text = await pageText(page);
        expect(text).not.toContain('停權');
        expect(text).not.toContain('多次違規');
      });
    }
    await ownerCPage.close();
    await apiStep(
      'J5-27 E2 ord-A IN_PROGRESS、無 kycStatus / suspended；ord-C PENDING',
      async () => {
        const a = await orderApi.getOrderDetail(request, ownerA.account, ordA.orderId);
        expect(a.body.status).toBe('IN_PROGRESS');
        expect(a.body as object).not.toHaveProperty('kycStatus');
        expect(a.body as object).not.toHaveProperty('suspended');
        const c = unwrap(await orderApi.getOrderDetail(request, ownerC.account, snap14.ordC), 'E2');
        expect(c.status).toBe('PENDING');
        return { ordA: a.body.status, ordC: c.status };
      }
    );

    const anon28 = await anonView(browser, sLock.userId);
    await step(
      'J5-28 全新匿名 context 開 /booking/{S-lock}：訊息與 J5-22 相同、送出停用、方案卡可見',
      anon28.page,
      async () => {
        await anon28.page.goto(`/booking/${sLock.userId}`);
        const h = header(anon28.page);
        await expect(h.unavailable).toHaveText(errSus.message);
        await expect(h.submit).toBeDisabled();
        await expect(h.planCards.first()).toBeVisible();
      }
    );
    await anon28.close();
    await apiStep(
      'J5-28 S-lock 的 SP5 / E31 PAUSED、SP5 鍵集合 = J5-22；送單 403 與 ERR-SUS 一致（訂閱鎖定與停權無法分辨）',
      async () => {
        const sp5 = unwrap(await profileApi.getPublic(request, sLock.userId), 'SP5');
        const e31 = unwrap(await orderApi.getBookingContext(request, sLock.userId), 'E31');
        expect(sp5.bookability).toBe('PAUSED');
        expect(e31.bookability).toBe('PAUSED');
        expect(Object.keys(sp5).sort()).toEqual(errSus.anonSp5Keys);
        const lockPlan = e31.plans?.[0]?.planId ?? '';
        const e1 = await orderApi.createOrder(
          request,
          ownerX.account,
          bookBody(sLock.userId, lockPlan, ownerX, D(3))
        );
        expectApiError(e1, 403, 'SUBSCRIPTION_LOCKED');
        const ignore = ['traceId', 'timestamp'];
        expect(comparable(e1.error, ignore)).toEqual(comparable(errSus.value?.error, ignore));
        return {
          sp5Keys: Object.keys(sp5).sort(),
          e31: e31.bookability,
          e1: errOf(e1),
          errSus: errOf(errSus.value!)
        };
      }
    );

    // ================================================================ §2.4 解除停權
    const snap30 = await apiStep(
      'J5-30 前置：記 NCOUNT（sitter、owner-A / B / C）、KT1 計數',
      async () => {
        const ids: Record<string, string[]> = {
          [sid]: await notificationIds(request, sitter, 'SITTER')
        };
        for (const o of [ownerA, ownerB, ownerC])
          ids[o.account.userId] = await notificationIds(request, o.account, 'OWNER');
        const kt1 = await inspectKyc(request, sid);
        return {
          ids,
          kt1: kycCounts(kt1),
          notificationIds: kt1.notifications.map((n) => n.notificationId)
        };
      }
    );
    const k8Calls = trackApiCalls(adminPage, 'POST', `/api/admin/kyc/sitters/${sid}/unsuspend`);
    await step('J5-30 ADMIN 輸入「申訴成立」點解除停權：徽章已認證', adminPage, async () => {
      await adminPage.goto(`/admin/kyc/sitters/${sid}`);
      await expect(badge).toHaveText('已停權');
      await adminPage.getByTestId('admin-kyc-sitter-input-unsuspend-reason').fill('申訴成立');
      await adminPage.getByTestId('admin-kyc-sitter-btn-unsuspend').click();
      await expect(badge).toHaveText('已認證');
      const [call] = await expectCalls(k8Calls, 1, 'K8');
      expect(call.status).toBe(200);
    });
    await apiStep(
      'J5-30 K8 恰 1 次 200（不含原因）；KT1 VERIFIED、R1 APPROVED、稽核 +1（reason=申訴成立）',
      async () => {
        expect(k8Calls).toHaveLength(1);
        const body = await responseBodyOf<KycTransitionResult>(k8Calls[0]);
        expect(body.kycStatus).toBe('VERIFIED');
        expect(JSON.stringify(body)).not.toContain('申訴成立');
        const kt1 = await awaitKycInspect(request, sid, (i) => i.kycStatus === 'VERIFIED');
        expect(kt1.records.find((r) => r.recordId === r1.recordId)?.status).toBe('APPROVED');
        expect(kt1.audits).toHaveLength(snap30.kt1.audits + 1);
        expect(kt1.audits.at(-1)).toMatchObject({
          action: 'SITTER_UNSUSPENDED',
          beforeStatus: 'SUSPENDED',
          afterStatus: 'VERIFIED',
          reason: '申訴成立'
        });
        return { k8: body, audit: kt1.audits.at(-1) };
      }
    );
    await apiStep(
      'J5-E04 VERIFIED 時再送 K8 → 409 currentStatus=VERIFIED；解除稽核仍 1 筆；sitter 與三位飼主通知數不變',
      async () => {
        // 先等 J5-30 的保母通知寫入，再比對「不變」
        await newNotificationsSince(request, sitter, 'SITTER', snap30.ids[sid], 1);
        const before: Record<string, number> = {
          sitter: await countMyNotifications(request, sitter, 'SITTER')
        };
        for (const o of [ownerA, ownerB, ownerC])
          before[o.account.email] = await countMyNotifications(request, o.account, 'OWNER');
        const res = await kycApi.unsuspend(request, admin, sid, { unsuspendReason: '再解一次' });
        expectApiError(res, 409, 'KYC_STATE_CONFLICT', { currentStatus: 'VERIFIED' });
        const kt1 = await inspectKyc(request, sid);
        expect(auditsOf(kt1, 'SITTER_UNSUSPENDED')).toHaveLength(1);
        const after: Record<string, number> = {
          sitter: await countMyNotifications(request, sitter, 'SITTER')
        };
        for (const o of [ownerA, ownerB, ownerC])
          after[o.account.email] = await countMyNotifications(request, o.account, 'OWNER');
        expect(after).toEqual(before);
        return { error: errOf(res), before, after };
      }
    );

    const k2Calls31 = trackApiCalls(sitterPage, 'GET', '/api/sitter/kyc/me');
    await step(
      'J5-31 sitter 開 /sitter/kyc：徽章已認證、無橫幅、整頁不含「申訴成立」',
      sitterPage,
      async () => {
        await sitterPage.goto('/sitter/kyc');
        await expect(sitterPage.getByTestId('sitter-kyc-status-badge')).toHaveText('已認證');
        await expect(sitterPage.getByTestId('sitter-kyc-banner')).toHaveCount(0);
        expect(await pageText(sitterPage)).not.toContain('申訴成立');
      }
    );
    await apiStep(
      'J5-31 K2 / K9 不含原因；sitter +1「已恢復接受新預約」；飼主 +0；C11 後 KT1；K8 之後無飼主通知',
      async () => {
        await expect.poll(() => k2Calls31.length, { message: '頁面 K2' }).toBeGreaterThan(0);
        const k2Page = await responseBodyOf<SitterKycMe>(k2Calls31[0]);
        expect(JSON.stringify(k2Page)).not.toContain('申訴成立');
        const k2 = await kycApi.me(request, sitter);
        const k9 = await kycApi.summary(request, sitter);
        expect(k2.raw).not.toContain('申訴成立');
        expect(k9.raw).not.toContain('申訴成立');
        const fresh = await newNotificationsSince(request, sitter, 'SITTER', snap30.ids[sid], 1);
        expect(fresh).toHaveLength(1);
        expect(fresh[0].title).toBe('已恢復接受新預約');
        expect(fresh[0].content).toBe('已恢復接受新預約');
        expect(JSON.stringify(fresh[0])).not.toContain('申訴成立');
        for (const o of [ownerA, ownerB, ownerC]) {
          const n = await newNotificationsSince(
            request,
            o.account,
            'OWNER',
            snap30.ids[o.account.userId]
          );
          expect(n, `${o.account.email} +0`).toHaveLength(0);
        }
        await dispatchEmailsFor(request, sid);
        const kt1 = await awaitKycInspect(request, sid, (i) =>
          kycNotificationsOf(i, 'SITTER_UNSUSPENDED').some((n) => n.emailStatus !== 'PENDING')
        );
        const note = kycNotificationsOf(kt1, 'SITTER_UNSUSPENDED');
        expect(note).toHaveLength(1);
        expect(note[0]).toMatchObject({ mandatory: true, emailStatus: 'SUPPRESSED_TEST' });
        const added = kt1.notifications.filter(
          (n) => !snap30.notificationIds.includes(n.notificationId)
        );
        expect(
          added.filter((n) => n.recipientRole === 'OWNER'),
          'K8 之後無飼主通知'
        ).toHaveLength(0);
        return {
          k2: k2.body.kycStatus,
          k9: k9.body,
          sitter: fresh.map((n) => ({ title: n.title, content: n.content })),
          notification: note[0],
          added
        };
      }
    );

    const anon32 = await anonView(browser, sid);
    await step(
      'J5-32 全新匿名 context 開 /booking/{sitter}：頁首完整、方案卡可見、無不可預約訊息',
      anon32.page,
      async () => {
        await anon32.page.goto(`/booking/${sid}`);
        await expectFullHeader(anon32.page, '審核中更新的自介');
        await expect(anon32.page.getByTestId(`public-booking-plan-card-${P1}`)).toBeVisible();
        await expect(header(anon32.page).unavailable).toHaveCount(0);
      }
    );
    await apiStep(
      'J5-32 SP1 與 PF1 完全相同（解除不改寫公開設定）；SP5 / E31 BOOKABLE',
      async () => {
        const sp1 = unwrap(await profileApi.getSelf(request, sitter), 'SP1');
        expect(sp1).toEqual(PF1);
        const sp5 = unwrap(await profileApi.getPublic(anon32.request, sid), 'SP5');
        const e31 = unwrap(await orderApi.getBookingContext(anon32.request, sid), 'E31');
        expect(sp5.bookability).toBe('BOOKABLE');
        expect(e31.bookability).toBe('BOOKABLE');
        return { sp1, sp5: sp5.bookability, e31: e31.bookability };
      }
    );
    await anon32.close();

    await apiStep(
      'J5-33 新生意恢復：ord-C 報價 200、owner-X 送單 201、SP2 改自介 200',
      async () => {
        const e6 = await orderApi.quoteOrder(request, sitter, snap14.ordC, {
          expectedAmount: PRICE
        });
        expect(e6.status).toBe(200);
        expect(e6.body.status).toBe('PENDING_PAYMENT');
        const e1 = await orderApi.createOrder(
          request,
          ownerX.account,
          bookBody(sid, P1, ownerX, D(3))
        );
        expect(e1.status).toBe(201);
        expect(e1.body.status).toBe('PENDING');
        const body: SaveProfileBody = profileBodyOf(PF1, { bio: '解除後更新' });
        const sp2 = await profileApi.save(request, sitter, body);
        expect(sp2.status).toBe(200);
        const sp1 = unwrap(await profileApi.getSelf(request, sitter), 'SP1');
        expect(sp1.bio).toBe('解除後更新');
        return { e6: e6.body.status, e1: e1.body.status, sp2: sp2.status, bio: sp1.bio };
      }
    );

    await ownerXPage.close();
    await ownerAPage.close();
    await adminPage.close();
    await sitterPage.close();
  });

  test('T2 §2.5：隱藏 vs 停權（UNAVAILABLE 無法分辨）', async ({ request, browser }) => {
    test.setTimeout(300_000);
    const runId = newRunId();
    const p = await apiStep(
      '前置：S-h0（隱藏保母）、S-h（隱藏停權保母）皆 VERIFIED、已備檔未公開；owner-Y、admin',
      async () => {
        const make = async (alias: string, name: string) => {
          const s = await provisionAndLogin(request, {
            alias,
            roles: ['SITTER'],
            displayName: name,
            runId
          });
          const set = await sitterSetup(request, {
            userId: s.userId,
            tier: 'PRO',
            kycStatus: 'VERIFIED',
            subscriptionExpiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
            plans: [
              { key: 'p1', title: '到府餵食', unitPrice: PRICE, petTypes: ['CAT'], active: true }
            ]
          });
          unwrap(
            await profileApi.save(request, s, {
              displayName: name,
              bio: '標準自介',
              tags: ['老貓照護'],
              serviceAreas: [STANDARD_AREA]
            }),
            `SP2 ${alias}`
          );
          return { account: s, planId: set.plans.p1 };
        };
        const sH0 = await make('s-h0', '隱藏保母');
        const sH = await make('s-h', '隱藏停權保母');
        const ownerY = await provisionOwner(request, runId, 'owner-y');
        const admin = await provisionAndLogin(request, {
          alias: 'admin',
          roles: ['ADMIN'],
          displayName: '審核員',
          runId
        });
        const { serverTime } = await serverNowMs(request, sH0.account.userId);
        return { sH0, sH, ownerY, admin, serverTime };
      }
    );
    guardTaipeiMidnight(p.serverTime);
    const d3 = addDaysYmd(taipeiDate(p.serverTime), 3);
    const sH = p.sH.account;
    const sH0 = p.sH0.account;

    await apiStep(
      'J5-40 ADMIN 停權 S-h（測試停權）→ 200；KT1 SUSPENDED；SP1(S-h) 仍 HIDDEN',
      async () => {
        const res = unwrap(
          await kycApi.suspend(request, p.admin, sH.userId, { suspendReason: '測試停權' }),
          'K7'
        );
        const kt1 = await awaitKycInspect(request, sH.userId, (i) => i.kycStatus === 'SUSPENDED');
        const sp1 = unwrap(await profileApi.getSelf(request, sH), 'SP1');
        expect(sp1.visibility).toBe('HIDDEN');
        return { k7: res, kt1: kt1.kycStatus, sp1: sp1.visibility };
      }
    );

    await apiStep(
      'J5-41 匿名 / owner-Y 對 S-h0 與 S-h 的 SP5 / E31 皆 UNAVAILABLE 且回應一致；兩次送單 403 UNAVAILABLE 一致',
      async () => {
        const views = [];
        for (const viewer of [undefined, p.ownerY.account]) {
          const sp5h0 = await profileApi.getPublic(request, sH0.userId, viewer);
          const sp5h = await profileApi.getPublic(request, sH.userId, viewer);
          const e31h0 = await orderApi.getBookingContext(request, sH0.userId, viewer);
          const e31h = await orderApi.getBookingContext(request, sH.userId, viewer);
          expectRestrictedProfile(sp5h0.body, 'UNAVAILABLE');
          expectRestrictedProfile(sp5h.body, 'UNAVAILABLE');
          expect(comparable(sp5h.body)).toEqual(comparable(sp5h0.body));
          expect(e31h0.body.bookability).toBe('UNAVAILABLE');
          expect(comparable(e31h.body)).toEqual(comparable(e31h0.body));
          views.push({
            viewer: viewer ? 'owner-Y' : '匿名',
            sp5h0: sp5h0.body,
            sp5h: sp5h.body,
            e31h0: comparable(e31h0.body),
            e31h: comparable(e31h.body)
          });
        }
        const e1h0 = await orderApi.createOrder(
          request,
          p.ownerY.account,
          bookBody(sH0.userId, p.sH0.planId!, p.ownerY, d3)
        );
        const e1h = await orderApi.createOrder(
          request,
          p.ownerY.account,
          bookBody(sH.userId, p.sH.planId!, p.ownerY, d3)
        );
        expectApiError(e1h0, 403, 'SITTER_NOT_BOOKABLE', { reason: 'UNAVAILABLE' });
        expectApiError(e1h, 403, 'SITTER_NOT_BOOKABLE', { reason: 'UNAVAILABLE' });
        expect(comparable(e1h.error)).toEqual(comparable(e1h0.error));
        return { views, e1h0: errOf(e1h0), e1h: errOf(e1h) };
      }
    );
    for (const [label, s] of [
      ['S-h0', sH0],
      ['S-h', sH]
    ] as const) {
      const v = await anonView(browser, s.userId);
      await step(
        `J5-41 全新匿名 context 開 /booking/{${label}}：「保母目前不開放預約」、無方案卡、無頁首`,
        v.page,
        async () => {
          await v.page.goto(`/booking/${s.userId}`);
          await expectRestrictedPage(v.page, MSG_UNAVAILABLE, [
            '隱藏保母',
            '隱藏停權保母',
            '暫停接受新預約'
          ]);
          return expectAnonymousContract(v);
        }
      );
      await v.close();
    }

    await apiStep(
      'J5-42 停權中 S-h 送 SP4 PUBLIC → 403 SUBSCRIPTION_LOCKED；仍 HIDDEN',
      async () => {
        const res = await profileApi.setVisibility(request, sH, 'PUBLIC');
        expectApiError(res, 403, 'SUBSCRIPTION_LOCKED');
        const sp1 = unwrap(await profileApi.getSelf(request, sH), 'SP1');
        expect(sp1.visibility).toBe('HIDDEN');
        return { error: errOf(res), sp1: sp1.visibility };
      }
    );

    await apiStep(
      'J5-43 解除停權後仍 HIDDEN → E31 UNAVAILABLE；S-h 公開後 → BOOKABLE',
      async () => {
        unwrap(
          await kycApi.unsuspend(request, p.admin, sH.userId, { unsuspendReason: '測試解除' }),
          'K8'
        );
        const sp1 = unwrap(await profileApi.getSelf(request, sH), 'SP1');
        expect(sp1.visibility).toBe('HIDDEN');
        const first = unwrap(await orderApi.getBookingContext(request, sH.userId), 'E31');
        expect(first.bookability).toBe('UNAVAILABLE');
        const sp4 = await profileApi.setVisibility(request, sH, 'PUBLIC');
        expect(sp4.status).toBe(200);
        const second = unwrap(await orderApi.getBookingContext(request, sH.userId), 'E31');
        expect(second.bookability).toBe('BOOKABLE');
        return {
          sp1: sp1.visibility,
          first: first.bookability,
          sp4: sp4.status,
          second: second.bookability
        };
      }
    );
  });
});
