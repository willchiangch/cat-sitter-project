import { randomUUID } from 'crypto';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { step, apiStep, trackDialogs } from '../support/evidence';
import {
  type NotificationItem,
  type NotificationRecipientRole,
  type TestAccount,
  DEFAULT_PAYOUT_ACCOUNT,
  P1_PLAN,
  awaitOrderStatus,
  closeTestAccount,
  daysFromNow,
  expectApiError,
  inspectOrder,
  newRunId,
  notifyApi,
  notifyTestApi,
  openBrowserAs,
  orderApi,
  ownerSetup,
  pollUntil,
  provisionAndLogin,
  runEmailDispatch,
  runNotificationCleanup,
  seedNotifications,
  serverDate,
  sitterSetup,
  unwrap
} from './helpers';

/**
 * TS-014（Approved 2026-12-15）§2.3 投遞：ND-01 ~ ND-09（SD-NOTIFY §4.3 NC1、§4.5 NC2、§6.5、§6.6）。
 * 打真後端（CI = 正式站），帳號 `@e2e-journey.test`；每個 test 自己 provision、可獨立重跑。
 * 正式站安全守則（TS-014 §0.1）：NC1 一律帶 `?recipientUserId=` 或 `?orderId=`；NC2 一律帶 `?recipientUserId=`
 * （連 403 負向測試也帶）；「非測試帳號」的範圍檢查只用隨機 UUID。
 * `emailStatus`：測試帳號的列在主動呼叫 NC1 前恆為 enqueue 當下值；NC1 後 PENDING → SUPPRESSED_TEST（D6）。
 * test 1：ND-01 ~ ND-05；test 2：ND-06 ~ ND-08；test 3：ND-09（TS-014 §5.2）。
 */

/** TS-014 §1.2 `xss-name` */
const XSS_NAME = '<img src=x onerror=alert(1)>B';

interface Sitter {
  account: TestAccount;
  planId: string;
}

interface Owner {
  account: TestAccount;
  catId: string;
}

/** TS-014 §1 「可預約設定」：FREE、VERIFIED、訂閱 D+30、公開、收款帳號、P1（500、CAT） */
async function provisionBookableSitter(
  request: APIRequestContext,
  runId: string,
  alias: string,
  displayName: string,
  emailPreferences?: Record<string, boolean>
): Promise<Sitter> {
  const account = await provisionAndLogin(request, {
    alias,
    roles: ['SITTER'],
    displayName,
    runId
  });
  const setup = await sitterSetup(request, {
    userId: account.userId,
    tier: 'FREE',
    kycStatus: 'VERIFIED',
    subscriptionExpiresAt: daysFromNow(30),
    profileVisible: true,
    payoutAccount: DEFAULT_PAYOUT_ACCOUNT,
    plans: [P1_PLAN],
    ...(emailPreferences ? { emailPreferences } : {})
  });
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
  const date = serverDate(ctx, offsetDays);
  const created = unwrap(
    await orderApi.createOrder(request, owner.account, {
      sitterId: sitter.account.userId,
      groups: [{ planId: sitter.planId, dates: [date], dailyCount: 1, petIds: [owner.catId] }],
      expectedAmount: unitPrice
    }),
    'E1 BOOK'
  );
  await awaitOrderStatus(request, sitter.account, created.orderId, ['PENDING']);
  return { orderId: created.orderId, date, serverTime: ctx.serverTime };
}

/** NT1（收件者 + 角色 + type）輪詢到至少 n 則（enqueue 跨實例讀取有不一致視窗） */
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

/** NT1 讀單則，輪詢到 predicate 成立（NC1 結果跨實例讀取） */
async function awaitRow(
  request: APIRequestContext,
  userId: string,
  role: NotificationRecipientRole,
  id: string,
  predicate: (n: NotificationItem) => boolean = () => true
): Promise<NotificationItem> {
  const row = await pollUntil(
    async () =>
      unwrap(
        await notifyTestApi.list(request, userId, { recipientRole: role, size: 100 }),
        'NT1'
      ).content.find((n) => n.id === id),
    (n) => n !== undefined && predicate(n)
  );
  return row as NotificationItem;
}

const errOf = (r: { status: number; error?: { code?: string; payload?: unknown } }) => ({
  status: r.status,
  code: r.error?.code,
  payload: r.error?.payload
});

test.describe('TS-014 §2.3 通知投遞（ND-01 ~ ND-09）', () => {
  test('ND-01 ~ ND-05 enqueue 欄位、測試網域抑制、範圍參數、secret', async ({
    request,
    browser
  }) => {
    test.setTimeout(240_000);
    const runId = newRunId();
    const { t, tOwner } = await apiStep(
      'ND 前置：provision T（可預約設定）、T-o（飼主標準設定）',
      async () => ({
        t: await provisionBookableSitter(request, runId, 't', '投遞保母T'),
        tOwner: await provisionStandardOwner(request, runId, 't-o', '投遞飼主T')
      })
    );

    const nT = await apiStep(
      'ND-01 BOOK(T-o, T, D+3) → NT1(T, SITTER, NEW_BOOKING_REQUEST) 恰 1 則、欄位與 inspect 一致',
      async () => {
        const ordT = await book(request, tOwner, t, 3);
        await awaitTyped(request, t.account.userId, 'SITTER', 'NEW_BOOKING_REQUEST');
        const list = unwrap(
          await notifyTestApi.list(request, t.account.userId, {
            recipientRole: 'SITTER',
            type: 'NEW_BOOKING_REQUEST'
          }),
          'NT1'
        );
        expect(list.content).toHaveLength(1);
        const n = list.content[0];
        expect(n).toMatchObject({
          category: 'ORDER_AFFAIR',
          recipientRole: 'SITTER',
          subjectUserId: tOwner.account.userId,
          relatedOrderId: ordT.orderId,
          mandatory: false,
          isRead: false,
          emailStatus: 'PENDING',
          emailAttempts: 0,
          linkPath: `/sitter/orders/${ordT.orderId}`
        });
        const ins = await inspectOrder(request, ordT.orderId);
        expect(ins.notifications).toHaveLength(1);
        expect(ins.notifications[0]).toMatchObject({
          type: 'NEW_BOOKING_REQUEST',
          recipientUserId: t.account.userId,
          recipientRole: 'SITTER',
          mandatory: false,
          emailStatus: 'PENDING'
        });
        return { ordT: ordT.orderId, id: n.id, nt1: n, inspect: ins.notifications };
      }
    );

    await apiStep(
      'ND-02 DISPATCH(T) → 200 processed=1 failed=0；該則 SUPPRESSED_TEST、emailAttempts=0、仍未讀',
      async () => {
        const nc1 = unwrap(
          await runEmailDispatch(request, { recipientUserId: t.account.userId }),
          'NC1 T'
        );
        expect(nc1.processed).toBe(1);
        expect(nc1.failed).toBe(0);
        const row = await awaitRow(
          request,
          t.account.userId,
          'SITTER',
          nT.id,
          (n) => n.emailStatus !== 'PENDING'
        );
        expect(row).toMatchObject({
          emailStatus: 'SUPPRESSED_TEST',
          emailAttempts: 0,
          isRead: false
        });
        return { nc1, row };
      }
    );

    const tPage = await openBrowserAs(browser, t.account);
    await step(
      'ND-02 T 開 /sitter/notifications/{T-o}：該則仍在、未讀圓點可見',
      tPage,
      async () => {
        await tPage.goto(`/sitter/notifications/${tOwner.account.userId}`);
        await expect(tPage.getByTestId(`notification-item-${nT.id}`)).toBeVisible();
        await expect(tPage.getByTestId(`notification-item-${nT.id}-unread-dot`)).toBeVisible();
        return {
          title: await tPage.getByTestId(`notification-item-${nT.id}-title`).textContent()
        };
      }
    );
    await tPage.context().close();

    const nd3 = await apiStep(
      'ND-03 BOOK(T-o, T, D+5) 得 nT2；SEED nT1b（ord-T）；NC1 orderId=ord-T2 & recipientUserId=T-o → processed=0；NC1 orderId=ord-T → processed=1',
      async () => {
        const ordT2 = await book(request, tOwner, t, 5);
        const rows = await awaitTyped(
          request,
          t.account.userId,
          'SITTER',
          'NEW_BOOKING_REQUEST',
          2
        );
        const nT2 = rows.find((n) => n.relatedOrderId === ordT2.orderId) as NotificationItem;
        expect(nT2, 'ord-T2 的 NEW_BOOKING_REQUEST').toBeDefined();
        expect(nT2.emailStatus).toBe('PENDING');
        const [nT1b] = await seedNotifications(request, {
          recipientUserId: t.account.userId,
          recipientRole: 'SITTER',
          subjectUserId: tOwner.account.userId,
          type: 'ORDER_ACTIVATED',
          linkPath: `/sitter/orders/${nT.ordT}`,
          relatedOrderId: nT.ordT
        });
        const first = unwrap(
          await runEmailDispatch(request, {
            orderId: ordT2.orderId,
            recipientUserId: tOwner.account.userId
          }),
          'NC1 orderId=ord-T2 & recipientUserId=T-o'
        );
        expect(first.processed).toBe(0);
        const nT2After1 = await awaitRow(request, t.account.userId, 'SITTER', nT2.id);
        expect(nT2After1.emailStatus).toBe('PENDING');
        const second = unwrap(
          await runEmailDispatch(request, { orderId: nT.ordT }),
          'NC1 orderId=ord-T'
        );
        expect(second.processed).toBe(1);
        const nT1bRow = await awaitRow(
          request,
          t.account.userId,
          'SITTER',
          nT1b,
          (n) => n.emailStatus !== 'PENDING'
        );
        expect(nT1bRow.emailStatus).toBe('SUPPRESSED_TEST');
        const nT2After2 = await awaitRow(request, t.account.userId, 'SITTER', nT2.id);
        expect(nT2After2.emailStatus).toBe('PENDING');
        return {
          ordT2: ordT2.orderId,
          nT2: nT2.id,
          nT1b,
          first,
          second,
          nT1bStatus: nT1bRow.emailStatus,
          nT2Status: nT2After2.emailStatus
        };
      }
    );

    await apiStep(
      'ND-04 NC1 recipientUserId=隨機 UUID → 404；orderId=隨機 UUID → 404；recipientUserId=abc → 400；nT2 仍 PENDING',
      async () => {
        const byUser = await runEmailDispatch(request, { recipientUserId: randomUUID() });
        expectApiError(byUser, 404, 'NOT_FOUND');
        const byOrder = await runEmailDispatch(request, { orderId: randomUUID() });
        expectApiError(byOrder, 404, 'NOT_FOUND');
        const bad = await runEmailDispatch(request, { recipientUserId: 'abc' });
        expectApiError(bad, 400, 'VALIDATION_FAILED');
        const nT2 = await awaitRow(request, t.account.userId, 'SITTER', nd3.nT2);
        expect(nT2.emailStatus).toBe('PENDING');
        return {
          byUser: errOf(byUser),
          byOrder: errOf(byOrder),
          bad: errOf(bad),
          nT2Status: nT2.emailStatus
        };
      }
    );

    await apiStep(
      'ND-05 NC1 / NC2（recipientUserId=T）不帶 secret、帶錯 secret → 四次 403 FORBIDDEN；NT1(T) 前後逐欄相同',
      async () => {
        const snapshot = async () =>
          unwrap(
            await notifyTestApi.list(request, t.account.userId, {
              recipientRole: 'SITTER',
              size: 100
            }),
            'NT1 T'
          );
        const before = await snapshot();
        const calls = {
          nc1Missing: await runEmailDispatch(
            request,
            { recipientUserId: t.account.userId },
            'missing'
          ),
          nc1Wrong: await runEmailDispatch(request, { recipientUserId: t.account.userId }, 'wrong'),
          nc2Missing: await runNotificationCleanup(request, t.account.userId, {
            secret: 'missing'
          }),
          nc2Wrong: await runNotificationCleanup(request, t.account.userId, { secret: 'wrong' })
        };
        for (const r of Object.values(calls)) expectApiError(r, 403, 'FORBIDDEN');
        const after = await snapshot();
        expect(after.totalElements).toBe(before.totalElements);
        expect(after.content).toEqual(before.content);
        const nT2 = after.content.find((n) => n.id === nd3.nT2);
        expect(nT2?.emailStatus).toBe('PENDING');
        return {
          results: Object.fromEntries(Object.entries(calls).map(([k, r]) => [k, errOf(r)])),
          totalElements: { before: before.totalElements, after: after.totalElements },
          nT2: { emailStatus: nT2?.emailStatus, emailAttempts: nT2?.emailAttempts }
        };
      }
    );
  });

  test('ND-06 ~ ND-08 偏好關閉 SKIPPED_PREFERENCE、婉拒雙方通知、站內純文字呈現', async ({
    request,
    browser
  }) => {
    test.setTimeout(240_000);
    const runId = newRunId();
    const { sOff, oDec } = await apiStep(
      'ND 前置：provision S-off（可預約設定 + ORDER_AFFAIR=false）、O-dec（displayName=xss-name、ORDER_AFFAIR=false）',
      async () => ({
        sOff: await provisionBookableSitter(request, runId, 's-off', '偏好關閉保母', {
          ORDER_AFFAIR: false
        }),
        oDec: await provisionStandardOwner(request, runId, 'o-dec', XSS_NAME, {
          ORDER_AFFAIR: false
        })
      })
    );

    const ordOff = await apiStep(
      'ND-06 BOOK(O-dec, S-off, D+3) → NEW_BOOKING_REQUEST 恰 1 則 SKIPPED_PREFERENCE；DISPATCH(S-off) → processed=0、不變',
      async () => {
        const order = await book(request, oDec, sOff, 3);
        const rows = await awaitTyped(
          request,
          sOff.account.userId,
          'SITTER',
          'NEW_BOOKING_REQUEST'
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ isRead: false, emailStatus: 'SKIPPED_PREFERENCE' });
        const nc1 = unwrap(
          await runEmailDispatch(request, { recipientUserId: sOff.account.userId }),
          'NC1 S-off'
        );
        expect(nc1.processed).toBe(0);
        const after = await awaitRow(request, sOff.account.userId, 'SITTER', rows[0].id);
        expect(after).toMatchObject({ emailStatus: 'SKIPPED_PREFERENCE', emailAttempts: 0 });
        return { orderId: order.orderId, before: rows[0], nc1, after };
      }
    );

    const declinedSelf = await apiStep(
      'ND-07 S-off E7 婉拒 ord-off → 200；O-dec BOOKING_DECLINED、S-off BOOKING_DECLINED_SELF 各恰 1 則 SKIPPED_PREFERENCE',
      async () => {
        // E7 `reason` 必填 1–200 字（SD-ORDER E7），TS「不填原因」無法送出，改帶固定原因（見回報）
        const e7 = await orderApi.declineOrder(request, sOff.account, ordOff.orderId, '檔期已滿');
        expect(e7.status).toBe(200);
        const ownerRows = await awaitTyped(
          request,
          oDec.account.userId,
          'OWNER',
          'BOOKING_DECLINED'
        );
        expect(ownerRows).toHaveLength(1);
        expect(ownerRows[0]).toMatchObject({
          mandatory: false,
          emailStatus: 'SKIPPED_PREFERENCE',
          subjectUserId: sOff.account.userId
        });
        const selfRows = await awaitTyped(
          request,
          sOff.account.userId,
          'SITTER',
          'BOOKING_DECLINED_SELF'
        );
        expect(selfRows).toHaveLength(1);
        expect(selfRows[0].emailStatus).toBe('SKIPPED_PREFERENCE');
        return { e7: e7.body, owner: ownerRows[0], self: selfRows[0] };
      }
    );

    const expectedTitle = `您已婉拒 ${XSS_NAME} 的預約`;
    const selfId = declinedSelf.self.id;
    const sPage = await openBrowserAs(browser, sOff.account);
    const dialogs = trackDialogs(sPage);
    await step(
      'ND-08 S-off 開 /sitter/notifications/{O-dec}：婉拒通知標題為字面 xss-name、無 img、無對話框',
      sPage,
      async () => {
        await sPage.goto(`/sitter/notifications/${oDec.account.userId}`);
        const title = sPage.getByTestId(`notification-item-${selfId}-title`);
        await expect(title).toBeVisible();
        expect(await title.textContent()).toBe(expectedTitle);
        const imgCount = await sPage
          .getByTestId(`notification-item-${selfId}`)
          .locator('img')
          .count();
        expect(imgCount).toBe(0);
        expect(dialogs).toHaveLength(0);
        return { textContent: await title.textContent(), imgCount, dialogs: dialogs.length };
      }
    );
    await apiStep('ND-08 NA2(S-off, O-dec) 該則 title 為同一字面', async () => {
      const na2 = unwrap(
        await notifyApi.items(request, sOff.account, oDec.account.userId),
        'NA2 S-off / O-dec'
      );
      const item = na2.content.find((i) => i.id === selfId);
      expect(item?.title).toBe(expectedTitle);
      expect(dialogs).toHaveLength(0);
      return { item };
    });
    await sPage.context().close();
  });

  test('ND-09 收件者已註銷：D8 先於 D6 → SKIPPED_ACCOUNT_CLOSED、站內列保留', async ({
    request
  }) => {
    test.setTimeout(120_000);
    const runId = newRunId();
    const { z, zOwner } = await apiStep(
      'ND 前置：provision Z（SITTER）、Z-o（OWNER）',
      async () => ({
        z: await provisionAndLogin(request, {
          alias: 'z',
          roles: ['SITTER'],
          displayName: '將註銷保母Z',
          runId
        }),
        zOwner: await provisionAndLogin(request, {
          alias: 'z-o',
          roles: ['OWNER'],
          displayName: '飼主Z',
          runId
        })
      })
    );

    const nZ = await apiStep(
      'ND-09 SEED(Z, SITTER, Z-o, ORDER_ACTIVATED, /sitter/orders) → nZ 起始 PENDING',
      async () => {
        const [id] = await seedNotifications(request, {
          recipientUserId: z.userId,
          recipientRole: 'SITTER',
          subjectUserId: zOwner.userId,
          type: 'ORDER_ACTIVATED',
          linkPath: '/sitter/orders'
        });
        const row = await awaitRow(request, z.userId, 'SITTER', id);
        expect(row.emailStatus).toBe('PENDING');
        return { id, row };
      }
    );

    await apiStep(
      'ND-09 KT3 註銷 Z → 204；DISPATCH(Z) → processed=1；nZ SKIPPED_ACCOUNT_CLOSED、emailAttempts=0、站內列仍在',
      async () => {
        const close = await closeTestAccount(request, z.userId);
        expect(close.status).toBe(204);
        const nc1 = unwrap(await runEmailDispatch(request, { recipientUserId: z.userId }), 'NC1 Z');
        expect(nc1.processed).toBe(1);
        const row = await awaitRow(
          request,
          z.userId,
          'SITTER',
          nZ.id,
          (n) => n.emailStatus !== 'PENDING'
        );
        expect(row).toMatchObject({ emailStatus: 'SKIPPED_ACCOUNT_CLOSED', emailAttempts: 0 });
        return { close: close.status, nc1, row };
      }
    );
  });
});
