import { randomUUID } from 'crypto';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { step, apiStep } from '../support/evidence';
import {
  type ApiResult,
  type NotificationItem,
  type NotificationPreferencesView,
  type NotificationRecipientRole,
  type TestAccount,
  DEFAULT_PAYOUT_ACCOUNT,
  P1_PLAN,
  awaitOrderStatus,
  countMyNotifications,
  daysFromNow,
  expectApiError,
  expectCalls,
  kycApprove,
  kycSubmit,
  newRunId,
  notifyApi,
  notifyTestApi,
  openBrowserAs,
  orderApi,
  ownerSetup,
  pollUntil,
  provisionAndLogin,
  responseBodyOf,
  serverDate,
  sitterSetup,
  switchRole,
  tokenRoleClaim,
  trackApiCalls,
  unwrap
} from './helpers';

/**
 * TS-014（Approved 2026-12-15）§2.4 偏好：NP-01 ~ NP-11（SD-NOTIFY §6.3 NA7 / NA8、§9.1 `/preferences`）。
 * 打真後端（CI = 正式站），帳號 `@e2e-journey.test`；每個 test 自己 provision、可獨立重跑。
 * 偏好入口：`/demo` 的 `btn-go-preferences`（「我的」頁待 SD-FRONTEND-SPEC F-1）。
 * test 1：NP-01、NP-10、NP-11；test 2：NP-02 ~ NP-06；test 3：NP-07 ~ NP-08；test 4：NP-09（TS-014 §5.2）。
 */

const NA8_PATH = '/api/notifications/preferences';
const LOCKED_NOTE = '帳號與安全通知無法關閉';
const MANDATORY_NOTE =
  '關閉後，付款提醒、付款逾期取消、付款憑證被駁回、平台作廢付款或補款的通知仍會寄送 Email';
const REFERRAL_NOTE = '保母夥伴邀請、婉拒後的轉介推薦';
// NA7 回三類（TS-014 NP-01；SD-NOTIFY §6.3 NA7、§13.10 N-3）
const DEFAULT_PREFS: NotificationPreferencesView = {
  items: [
    { category: 'ORDER_AFFAIR', enableEmail: true, editable: true },
    { category: 'REFERRAL', enableEmail: true, editable: true },
    { category: 'ACCOUNT_AUTH', enableEmail: true, editable: false }
  ]
};
const HIDDEN_CATEGORIES = ['SUBSCRIPTION_MAINTENANCE', 'SERVICE_RECORD'];

interface Sitter {
  account: TestAccount;
  planId: string;
}

interface Owner {
  account: TestAccount;
  catId: string;
}

/** TS-014 §1 「可預約設定」：FREE、VERIFIED、訂閱 D+30、公開、收款帳號、P1（500、CAT） */
const bookableSetup = (userId: string, emailPreferences?: Record<string, boolean>) => ({
  userId,
  tier: 'FREE' as const,
  kycStatus: 'VERIFIED' as const,
  subscriptionExpiresAt: daysFromNow(30),
  profileVisible: true,
  payoutAccount: DEFAULT_PAYOUT_ACCOUNT,
  plans: [P1_PLAN],
  ...(emailPreferences ? { emailPreferences } : {})
});

async function provisionBookableSitter(
  request: APIRequestContext,
  runId: string,
  alias: string,
  displayName: string
): Promise<Sitter> {
  const account = await provisionAndLogin(request, {
    alias,
    roles: ['SITTER'],
    displayName,
    runId
  });
  const setup = await sitterSetup(request, bookableSetup(account.userId));
  return { account, planId: setup.plans[P1_PLAN.key] };
}

/** TS-014 §1 飼主標準設定：1 隻貓 */
async function provisionStandardOwner(
  request: APIRequestContext,
  runId: string,
  alias: string,
  displayName: string,
  emailPreferences?: Record<string, boolean>
): Promise<Owner> {
  const account = await provisionAndLogin(request, {
    alias,
    roles: ['OWNER'],
    displayName,
    runId
  });
  const set = await ownerSetup(request, {
    userId: account.userId,
    pets: [{ key: 'cat', name: `${alias}的貓`, type: 'CAT' }],
    ...(emailPreferences ? { emailPreferences } : {})
  });
  return { account, catId: set.pets.cat };
}

/** TS-014 §1.3 `BOOK(o, s, D+n)`：E1（P1、首日 D+n、每日 1 次、expectedAmount 取 E31 試算），新 Idempotency-Key */
async function book(request: APIRequestContext, owner: Owner, sitter: Sitter, offsetDays: number) {
  const ctx = unwrap(
    await orderApi.getBookingContext(request, sitter.account.userId, owner.account),
    'E31'
  );
  const unitPrice = (ctx.plans ?? []).find((p) => p.planId === sitter.planId)?.unitPrice ?? 0;
  const created = unwrap(
    await orderApi.createOrder(request, owner.account, {
      sitterId: sitter.account.userId,
      groups: [
        {
          planId: sitter.planId,
          dates: [serverDate(ctx, offsetDays)],
          dailyCount: 1,
          petIds: [owner.catId]
        }
      ],
      expectedAmount: unitPrice
    }),
    `E1 BOOK（owner token role claim=${tokenRoleClaim(owner.account.accessToken)}）`
  );
  await awaitOrderStatus(request, sitter.account, created.orderId, ['PENDING']);
  return created;
}

/** TS-014 §1.3 `QUOTE(s, order)`：E6 原價報價，等飼主讀到 PENDING_PAYMENT */
async function quote(
  request: APIRequestContext,
  sitter: Sitter,
  owner: TestAccount,
  order: { orderId: string; baseAmount: number }
) {
  const quoted = unwrap(
    await orderApi.quoteOrder(request, sitter.account, order.orderId, {
      expectedAmount: order.baseAmount
    }),
    'E6 QUOTE'
  );
  await awaitOrderStatus(request, owner, order.orderId, ['PENDING_PAYMENT']);
  return quoted;
}

/** NT1（收件者 + 角色 + type）輪詢到至少 n 則 */
async function awaitTyped(
  request: APIRequestContext,
  userId: string,
  role: NotificationRecipientRole,
  type: string,
  n = 1
): Promise<NotificationItem[]> {
  const page = await pollUntil(
    async () =>
      unwrap(
        await notifyTestApi.list(request, userId, { recipientRole: role, type }),
        `NT1 ${type}`
      ),
    (p) => p.content.length >= n
  );
  return page.content;
}

const errOf = (r: ApiResult) => ({
  status: r.status,
  code: r.error?.code,
  payload: r.error?.payload
});

const prefOf = (view: NotificationPreferencesView | undefined, category: string) =>
  view?.items.find((i) => i.category === category);

/** 開 `/preferences`（等 NA7 載入完成、開關出現） */
async function openPreferences(page: Page) {
  await page.goto('/preferences');
  await expect(page.getByTestId('preferences-toggle-order-affair-email')).toBeVisible();
}

test.describe('TS-014 §2.4 通知偏好（NP-01 ~ NP-11）', () => {
  test('NP-01、NP-10、NP-11 預設值、輸入驗證、身分', async ({ request, browser }) => {
    test.setTimeout(180_000);
    const runId = newRunId();
    const { pNew, admin } = await apiStep(
      'NP 前置：provision P-new（SITTER，不帶偏好）、admin',
      async () => ({
        pNew: await provisionAndLogin(request, {
          alias: 'p-new',
          roles: ['SITTER'],
          displayName: '新保母P',
          runId
        }),
        admin: await provisionAndLogin(request, {
          alias: 'admin',
          roles: ['ADMIN'],
          displayName: '偏好管理員',
          runId
        })
      })
    );

    const page = await openBrowserAs(browser, pNew);
    const na7Calls = trackApiCalls(page, 'GET', NA8_PATH);
    await step(
      'NP-01 P-new 開 /demo 點 btn-go-preferences：三個開關、帳號安全鎖定、說明文字、無站內開關',
      page,
      async () => {
        await page.goto('/demo');
        await page.getByTestId('btn-go-preferences').click();
        await expect(page).toHaveURL(/\/preferences$/);
        const orderAffair = page.getByTestId('preferences-toggle-order-affair-email');
        const accountAuth = page.getByTestId('preferences-toggle-account-auth-email');
        const referral = page.getByTestId('preferences-toggle-referral-email');
        await expect(orderAffair).toBeChecked();
        await expect(orderAffair).toBeEnabled();
        await expect(referral).toBeChecked();
        await expect(referral).toBeEnabled();
        await expect(page.getByTestId('preferences-referral-note')).toHaveText(REFERRAL_NOTE);
        await expect(accountAuth).toBeChecked();
        await expect(accountAuth).toBeDisabled();
        await expect(page.getByTestId('preferences-account-auth-locked-note')).toHaveText(
          LOCKED_NOTE
        );
        await expect(page.getByTestId('preferences-order-affair-mandatory-note')).toHaveText(
          MANDATORY_NOTE
        );
        const switches = page.getByTestId('preferences-page').getByRole('switch');
        await expect(switches).toHaveCount(3);
        const inAppSwitches = await page
          .getByTestId('preferences-page')
          .getByRole('switch', { name: /站內/ })
          .count();
        expect(inAppSwitches).toBe(0);
        const [call] = await expectCalls(na7Calls, 1, 'NA7');
        return {
          switches: await switches.count(),
          na7Status: call.status,
          na7Body: await responseBodyOf<NotificationPreferencesView>(call)
        };
      }
    );
    await page.context().close();

    await apiStep(
      'NP-01 NA7 → 200，items 恰 3 列依序 ORDER_AFFAIR / REFERRAL / ACCOUNT_AUTH，無 enableInApp、無隱藏類別',
      async () => {
        const na7 = await notifyApi.getPreferences(request, pNew);
        expect(na7.status).toBe(200);
        expect(na7.body).toEqual(DEFAULT_PREFS);
        for (const item of na7.body.items) expect(item).not.toHaveProperty('enableInApp');
        for (const c of HIDDEN_CATEGORIES) expect(na7.raw).not.toContain(c);
        return na7.body;
      }
    );

    await apiStep(
      'NP-10 NA8 五種非法 body → 400 VALIDATION_FAILED（field 依序 category ×3、enableEmail ×2），每次 NA7 不變；ORDER_AFFAIR true ×2 → 200 相同；ACCOUNT_AUTH true → 200',
      async () => {
        const baseline = unwrap(await notifyApi.getPreferences(request, pNew), 'NA7 baseline');
        const invalid: { body: unknown; field: string }[] = [
          { body: { category: 'FOO', enableEmail: true }, field: 'category' },
          { body: { category: 'SUBSCRIPTION_MAINTENANCE', enableEmail: true }, field: 'category' },
          { body: { enableEmail: true }, field: 'category' },
          { body: { category: 'ORDER_AFFAIR' }, field: 'enableEmail' },
          { body: { category: 'ORDER_AFFAIR', enableEmail: 'yes' }, field: 'enableEmail' }
        ];
        const rejected = [];
        for (const { body, field } of invalid) {
          const r = await notifyApi.putPreferences(request, pNew, body);
          expectApiError(r, 400, 'VALIDATION_FAILED', { field });
          const after = unwrap(await notifyApi.getPreferences(request, pNew), 'NA7 after');
          expect(after).toEqual(baseline);
          rejected.push({ body, ...errOf(r) });
        }
        const on1 = await notifyApi.putPreferences(request, pNew, {
          category: 'ORDER_AFFAIR',
          enableEmail: true
        });
        const on2 = await notifyApi.putPreferences(request, pNew, {
          category: 'ORDER_AFFAIR',
          enableEmail: true
        });
        expect(on1.status).toBe(200);
        expect(on2.status).toBe(200);
        expect(on2.body).toEqual(on1.body);
        const auth = await notifyApi.putPreferences(request, pNew, {
          category: 'ACCOUNT_AUTH',
          enableEmail: true
        });
        expect(auth.status).toBe(200);
        expect(auth.body).toEqual(DEFAULT_PREFS);
        return {
          baseline,
          rejected,
          orderAffairTwice: [on1.body, on2.body],
          accountAuthNoop: auth.body
        };
      }
    );

    await apiStep(
      'NP-11 無 token NA7 / NA8 / NA1 / NA4 / NA5 / NA6 → 401 UNAUTHENTICATED；admin NA7 / NA8 → 403 ROLE_MISMATCH',
      async () => {
        const prefBody = { category: 'ORDER_AFFAIR', enableEmail: true };
        const anon = {
          na7: await notifyApi.getPreferences(request, undefined),
          na8: await notifyApi.putPreferences(request, undefined, prefBody),
          na1: await notifyApi.groups(request, undefined),
          na4: await notifyApi.unreadCount(request, undefined),
          na5: await notifyApi.markRead(request, undefined, randomUUID()),
          na6: await notifyApi.readAll(request, undefined)
        };
        for (const r of Object.values(anon)) expectApiError(r, 401, 'UNAUTHENTICATED');
        const asAdmin = {
          na7: await notifyApi.getPreferences(request, admin),
          na8: await notifyApi.putPreferences(request, admin, prefBody)
        };
        for (const r of Object.values(asAdmin)) expectApiError(r, 403, 'ROLE_MISMATCH');
        const summarize = (o: Record<string, ApiResult>) =>
          Object.fromEntries(Object.entries(o).map(([k, r]) => [k, errOf(r)]));
        return { anonymous: summarize(anon), admin: summarize(asAdmin) };
      }
    );
  });

  test('NP-02 ~ NP-06 關閉 / 重新開啟、帳號層級、關閉後站內照寫', async ({ request, browser }) => {
    test.setTimeout(300_000);
    const runId = newRunId();
    const ctx = await apiStep(
      'NP 前置：provision U2（OWNER + SITTER、可預約設定、飼主標準設定）、O-u2、S-q',
      async () => {
        const u2Owner = await provisionAndLogin(request, {
          alias: 'u2',
          roles: ['OWNER', 'SITTER'],
          displayName: '雙角色U2',
          runId
        });
        const setup = await sitterSetup(request, bookableSetup(u2Owner.userId));
        const pets = await ownerSetup(request, {
          userId: u2Owner.userId,
          pets: [{ key: 'cat', name: 'U2的貓', type: 'CAT' }]
        });
        const u2Sitter = await switchRole(request, u2Owner, 'SITTER');
        return {
          u2Owner: { account: u2Owner, catId: pets.pets.cat } as Owner,
          u2Sitter: { account: u2Sitter, planId: setup.plans[P1_PLAN.key] } as Sitter,
          oU2: await provisionStandardOwner(request, runId, 'o-u2', '飼主O-u2'),
          sQ: await provisionBookableSitter(request, runId, 's-q', '報價保母S-q')
        };
      }
    );
    const { u2Owner, u2Sitter, oU2, sQ } = ctx;

    const page = await openBrowserAs(browser, u2Sitter.account);
    const toggle = page.getByTestId('preferences-toggle-order-affair-email');
    const na8Off = trackApiCalls(page, 'PUT', NA8_PATH);
    await step(
      'NP-02 U2（保母）開 /preferences 點 ORDER_AFFAIR 開關 → 變關；NA8 body { ORDER_AFFAIR, false } → 200',
      page,
      async () => {
        await openPreferences(page);
        await expect(toggle).toBeChecked();
        await toggle.click();
        await expect(toggle).not.toBeChecked();
        const [call] = await expectCalls(na8Off, 1, 'NA8');
        expect(call.status).toBe(200);
        expect(call.requestBody).toEqual({ category: 'ORDER_AFFAIR', enableEmail: false });
        const res = await responseBodyOf<NotificationPreferencesView>(call);
        expect(prefOf(res, 'ORDER_AFFAIR')?.enableEmail).toBe(false);
        expect(prefOf(res, 'ACCOUNT_AUTH')).toEqual(prefOf(DEFAULT_PREFS, 'ACCOUNT_AUTH'));
        await expect(toggle).toBeEnabled();
        return { request: call.requestBody, status: call.status, response: res };
      }
    );
    const na7Reload = trackApiCalls(page, 'GET', NA8_PATH);
    await step('NP-02 reload 後開關仍為關；NA7 ORDER_AFFAIR.enableEmail=false', page, async () => {
      await page.reload();
      await expect(toggle).toBeVisible();
      await expect(toggle).not.toBeChecked();
      const [call] = await expectCalls(na7Reload, 1, 'NA7 reload');
      const res = await responseBodyOf<NotificationPreferencesView>(call);
      expect(prefOf(res, 'ORDER_AFFAIR')?.enableEmail).toBe(false);
      return { status: call.status, response: res };
    });

    const np03 = await apiStep(
      'NP-03 BOOK(O-u2, U2, D+3) → NT1(U2, SITTER) +1：NEW_BOOKING_REQUEST 未讀、SKIPPED_PREFERENCE',
      async () => {
        const before = await countMyNotifications(request, u2Sitter.account, 'SITTER');
        const order = await book(request, oU2, u2Sitter, 3);
        const after = await pollUntil(
          () => countMyNotifications(request, u2Sitter.account, 'SITTER'),
          (n) => n >= before + 1
        );
        expect(after - before).toBe(1);
        const rows = await awaitTyped(
          request,
          u2Sitter.account.userId,
          'SITTER',
          'NEW_BOOKING_REQUEST'
        );
        const n = rows.find((r) => r.relatedOrderId === order.orderId);
        expect(n).toMatchObject({ isRead: false, emailStatus: 'SKIPPED_PREFERENCE' });
        return { orderId: order.orderId, before, after, id: n?.id, row: n };
      }
    );

    const switchCalls = trackApiCalls(page, 'POST', '/api/auth/switch-role');
    await step(
      'NP-04 U2 在 /demo 點 btn-role-toggle 切飼主 → 開 /preferences：ORDER_AFFAIR 開關為關',
      page,
      async () => {
        await page.goto('/demo');
        await page.getByTestId('btn-role-toggle').click();
        await expect(page.getByTestId('btn-role-toggle')).toHaveAttribute('aria-pressed', 'true');
        const [call] = await expectCalls(switchCalls, 1, 'switch-role');
        expect(call.status).toBe(200);
        expect(call.requestBody).toEqual({ targetRole: 'CLIENT' });
        await page.getByTestId('btn-go-preferences').click();
        await expect(page).toHaveURL(/\/preferences$/);
        await expect(toggle).toBeVisible();
        await expect(toggle).not.toBeChecked();
        return { switchRole: { request: call.requestBody, status: call.status } };
      }
    );
    await apiStep('NP-04 OWNER token NA7 → ORDER_AFFAIR.enableEmail=false', async () => {
      const na7 = unwrap(await notifyApi.getPreferences(request, u2Owner.account), 'NA7 OWNER');
      expect(prefOf(na7, 'ORDER_AFFAIR')?.enableEmail).toBe(false);
      return na7;
    });

    await apiStep(
      'NP-05 U2（飼主）BOOK(U2, S-q, D+20) → QUOTE(S-q)：NT1(U2, OWNER, QUOTE_SENT) 恰 1 則 mandatory=false、SKIPPED_PREFERENCE',
      async () => {
        const order = await book(request, u2Owner, sQ, 20);
        await quote(request, sQ, u2Owner.account, order);
        const rows = await awaitTyped(request, u2Owner.account.userId, 'OWNER', 'QUOTE_SENT');
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          mandatory: false,
          emailStatus: 'SKIPPED_PREFERENCE',
          relatedOrderId: order.orderId
        });
        // 首日太近會變 N-03（mandatory），屬測試資料錯誤
        const reminder = unwrap(
          await notifyTestApi.list(request, u2Owner.account.userId, {
            recipientRole: 'OWNER',
            type: 'QUOTE_SENT_WITH_PAYMENT_REMINDER'
          }),
          'NT1 QUOTE_SENT_WITH_PAYMENT_REMINDER'
        );
        expect(reminder.totalElements).toBe(0);
        return { orderId: order.orderId, row: rows[0], reminderCount: reminder.totalElements };
      }
    );

    const switchBack = trackApiCalls(page, 'POST', '/api/auth/switch-role');
    const na8On = trackApiCalls(page, 'PUT', NA8_PATH);
    await step(
      'NP-06 U2 切回保母（btn-role-switch-sitter）→ /preferences 點開關 → 變開；NA8 enableEmail=true → 200',
      page,
      async () => {
        await page.goto('/demo');
        await page.getByTestId('btn-role-switch-sitter').click();
        await expect(page.getByTestId('btn-role-switch-sitter')).toHaveAttribute(
          'aria-pressed',
          'true'
        );
        const [sw] = await expectCalls(switchBack, 1, 'switch-role');
        expect(sw.status).toBe(200);
        await page.getByTestId('btn-go-preferences').click();
        await expect(page).toHaveURL(/\/preferences$/);
        await expect(toggle).not.toBeChecked();
        await toggle.click();
        await expect(toggle).toBeChecked();
        const [call] = await expectCalls(na8On, 1, 'NA8');
        expect(call.status).toBe(200);
        expect(call.requestBody).toEqual({ category: 'ORDER_AFFAIR', enableEmail: true });
        const res = await responseBodyOf<NotificationPreferencesView>(call);
        expect(prefOf(res, 'ORDER_AFFAIR')?.enableEmail).toBe(true);
        await expect(toggle).toBeEnabled();
        return { request: call.requestBody, status: call.status, response: res };
      }
    );
    await page.context().close();

    await apiStep(
      'NP-06 BOOK(O-u2, U2, D+6) → 新 NEW_BOOKING_REQUEST PENDING；NP-03 那則仍 SKIPPED_PREFERENCE（不回溯）',
      async () => {
        const order = await book(request, oU2, u2Sitter, 6);
        const rows = await awaitTyped(
          request,
          u2Sitter.account.userId,
          'SITTER',
          'NEW_BOOKING_REQUEST',
          2
        );
        const fresh = rows.find((r) => r.relatedOrderId === order.orderId);
        const old = rows.find((r) => r.id === np03.id);
        expect(fresh?.emailStatus).toBe('PENDING');
        expect(old?.emailStatus).toBe('SKIPPED_PREFERENCE');
        return { orderId: order.orderId, fresh, old };
      }
    );
  });

  test('NP-07 ~ NP-08 ACCOUNT_AUTH 不可關、enableInApp=false 拒絕；KYC 核准通知仍待寄送', async ({
    request
  }) => {
    test.setTimeout(180_000);
    const runId = newRunId();
    const { sKyc, admin } = await apiStep(
      'NP 前置：provision S-kyc（FREE、訂閱 D+30、UNVERIFIED）、admin',
      async () => {
        const account = await provisionAndLogin(request, {
          alias: 's-kyc',
          roles: ['SITTER'],
          displayName: '認證保母S-kyc',
          runId
        });
        await sitterSetup(request, {
          userId: account.userId,
          tier: 'FREE',
          subscriptionExpiresAt: daysFromNow(30)
        });
        return {
          sKyc: account,
          admin: await provisionAndLogin(request, {
            alias: 'admin',
            roles: ['ADMIN'],
            displayName: '偏好管理員',
            runId
          })
        };
      }
    );

    await apiStep(
      'NP-07 NA8 { ACCOUNT_AUTH, false } → 400 field=enableEmail；{ ORDER_AFFAIR, true, enableInApp: false } → 400 field=enableInApp；NA7 不變',
      async () => {
        const before = unwrap(await notifyApi.getPreferences(request, sKyc), 'NA7 before');
        const authOff = await notifyApi.putPreferences(request, sKyc, {
          category: 'ACCOUNT_AUTH',
          enableEmail: false
        });
        expectApiError(authOff, 400, 'VALIDATION_FAILED', { field: 'enableEmail' });
        const inAppOff = await notifyApi.putPreferences(request, sKyc, {
          category: 'ORDER_AFFAIR',
          enableEmail: true,
          enableInApp: false
        });
        expectApiError(inAppOff, 400, 'VALIDATION_FAILED', { field: 'enableInApp' });
        const after = unwrap(await notifyApi.getPreferences(request, sKyc), 'NA7 after');
        expect(after).toEqual(before);
        expect(after).toEqual(DEFAULT_PREFS);
        return { before, authOff: errOf(authOff), inAppOff: errOf(inAppOff), after };
      }
    );

    await apiStep(
      'NP-08 SUBMIT(S-kyc) → APPROVE(S-kyc)：NT1 KYC_APPROVED 恰 1 則 ACCOUNT_AUTH、mandatory、無 subjectUserId、PENDING',
      async () => {
        const submitted = await kycSubmit(request, sKyc);
        const approved = await kycApprove(request, admin, sKyc.userId);
        const rows = await awaitTyped(request, sKyc.userId, 'SITTER', 'KYC_APPROVED');
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          category: 'ACCOUNT_AUTH',
          mandatory: true,
          emailStatus: 'PENDING'
        });
        expect(rows[0]).not.toHaveProperty('subjectUserId');
        return { recordId: submitted.recordId, approved, row: rows[0] };
      }
    );
  });

  test('NP-09 偏好關閉時付款憑證被駁回仍待寄送（mandatory）', async ({ request }) => {
    test.setTimeout(180_000);
    const runId = newRunId();
    const { sRj, oRj } = await apiStep(
      'NP 前置：provision S-rj（可預約設定）、O-rj（飼主標準設定 + ORDER_AFFAIR=false）',
      async () => ({
        sRj: await provisionBookableSitter(request, runId, 's-rj', '駁回保母S-rj'),
        oRj: await provisionStandardOwner(request, runId, 'o-rj', '飼主O-rj', {
          ORDER_AFFAIR: false
        })
      })
    );

    await apiStep(
      'NP-09 BOOK(O-rj, S-rj, D+20) → QUOTE → E11 上傳憑證 → E15 駁回「金額不符」：QUOTE_SENT SKIPPED_PREFERENCE；PAYMENT_REJECTED 恰 1 則 mandatory、PENDING',
      async () => {
        const order = await book(request, oRj, sRj, 20);
        const quoted = await quote(request, sRj, oRj.account, order);
        const paymentId = quoted.payment?.paymentId ?? '';
        expect(paymentId, 'E6 回 INITIAL paymentId').not.toBe('');
        const submitted = unwrap(
          await orderApi.submitPaymentProof(request, oRj.account, order.orderId, paymentId, {
            lastFive: '12345'
          }),
          'E11'
        );
        const rejected = unwrap(
          await orderApi.rejectPayment(request, sRj.account, order.orderId, paymentId, {
            submissionId: submitted.submissionId,
            reason: '金額不符'
          }),
          'E15'
        );
        const quoteRows = await awaitTyped(request, oRj.account.userId, 'OWNER', 'QUOTE_SENT');
        expect(quoteRows).toHaveLength(1);
        expect(quoteRows[0].emailStatus).toBe('SKIPPED_PREFERENCE');
        const rejectRows = await awaitTyped(
          request,
          oRj.account.userId,
          'OWNER',
          'PAYMENT_REJECTED'
        );
        expect(rejectRows).toHaveLength(1);
        expect(rejectRows[0]).toMatchObject({ mandatory: true, emailStatus: 'PENDING' });
        expect(rejectRows[0].content).toContain('金額不符');
        return {
          orderId: order.orderId,
          paymentId,
          submissionId: submitted.submissionId,
          rejected,
          quoteSent: quoteRows[0],
          paymentRejected: rejectRows[0]
        };
      }
    );
  });
});
