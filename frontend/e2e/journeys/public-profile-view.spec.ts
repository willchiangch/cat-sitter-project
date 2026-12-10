import { randomUUID } from 'crypto';
import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import type { KycTransitionResult } from '../../src/api/kycApi';
import type { PublicSitterProfile } from '../../src/api/publicProfileApi';
import { step, apiStep, trackDialogs } from '../support/evidence';
import { textLineCount } from '../support/layout';
import {
  type ApiResult,
  type SaveProfileBody,
  type SitterSetupInput,
  type TestAccount,
  DEFAULT_PAYOUT_ACCOUNT,
  P1_PLAN,
  STANDARD_PROFILE,
  closeTestAccount,
  comparable,
  daysFromNow,
  editableSitterSetup,
  expectApiError,
  expectCalls,
  expectFullProfile,
  expectRestrictedProfile,
  fetchSignedUrl,
  kycApi,
  newRunId,
  openBrowserAs,
  orderApi,
  ownerSetup,
  pageText,
  profileApi,
  profileFixture,
  provisionAndLogin,
  provisionDualRoleU,
  provisionProfileSitter,
  rawApi,
  responseBodyOf,
  sitterHeaderCount,
  sitterSetup,
  trackApiCalls,
  unwrap
} from './helpers';

/**
 * TS-018 §2.2（PV-01~PV-21）與 §3 PV-E01：保母公開檔案對外呈現（打真後端，CI = 正式站）。
 * SP5 依 `bookability` 決定內容：SELF / PAUSED / BOOKABLE 完整、NOT_VERIFIED / UNAVAILABLE 只有兩鍵；
 * 預約頁頁首只依 SP5 渲染。每個 test 自建帳號，可獨立重跑。
 */

const MSG_NOT_VERIFIED = '此保母尚未完成實名認證，暫不開放預約';
const MSG_UNAVAILABLE = '保母目前不開放預約';
const MSG_PAUSED = '保母目前暫停接受新預約';
const MSG_SELF = '這是您自己的預約頁，無法預約';
/** 「回應一致」排除鍵（TS-018 §0.2） */
const SAME_EXCLUDE = ['sitterId', 'traceId', 'timestamp'];

/** TS-018 §1.1 `S-bk` 的檔案 */
const BK_PROFILE: SaveProfileBody = {
  displayName: '公開保母',
  bio: '第一行\n第二行',
  tags: ['老貓照護', '餵藥'],
  serviceAreas: [
    { city: '臺北市', district: '大安區' },
    { city: '新北市', district: '板橋區' }
  ]
};

/** TS-018 §1.1 `S-edit` 的檔案 */
const S_EDIT_PROFILE: SaveProfileBody = {
  displayName: '小明',
  bio: '初始自介',
  tags: ['老貓照護', '餵藥'],
  serviceAreas: [{ city: '臺北市', district: '大安區' }]
};

const errOf = (r: ApiResult) => ({
  status: r.status,
  code: r.error?.code,
  payload: r.error?.payload
});

/** S-ho 系列的 sitter-setup：FREE、VERIFIED、D+30、收款帳號、P1（覆寫值後蓋） */
const bkSetup = (o: Omit<SitterSetupInput, 'userId'> = {}): Omit<SitterSetupInput, 'userId'> => ({
  ...editableSitterSetup(),
  payoutAccount: DEFAULT_PAYOUT_ACCOUNT,
  plans: [P1_PLAN],
  ...o
});

/** `同 S-bk`：備檔 + SP3 jpg500 + 公開（publish=false 只備檔） */
function provisionBk(
  request: APIRequestContext,
  runId: string,
  alias: string,
  o: {
    setup?: Omit<SitterSetupInput, 'userId'>;
    profile?: Partial<SaveProfileBody>;
    publish?: boolean;
  }
) {
  return provisionProfileSitter(request, {
    runId,
    alias,
    setup: bkSetup(o.setup),
    profile: { ...BK_PROFILE, ...o.profile },
    avatar: profileFixture('jpg500'),
    publish: o.publish ?? true
  });
}

async function provisionOwner(request: APIRequestContext, runId: string, alias: string) {
  const account = await provisionAndLogin(request, {
    alias,
    roles: ['OWNER'],
    displayName: `飼主${alias}`,
    runId
  });
  await ownerSetup(request, {
    userId: account.userId,
    pets: [{ key: 'cat', name: '小橘', type: 'CAT' }]
  });
  return account;
}

const selfOf = async (request: APIRequestContext, s: TestAccount) =>
  unwrap(await profileApi.getSelf(request, s), 'SP1');

const planCards = (page: Page) =>
  page.locator('[data-testid^="public-booking-plan-card-"]:not([data-testid$="-btn-add"])');

/** 預約頁受限：訊息、無任何 public-booking-sitter-*、方案卡 0、頁面文字不含指定字 */
async function expectRestrictedPage(page: Page, message: string, mustNotContain: string[]) {
  await expect(page.getByTestId('public-booking-unavailable-message')).toHaveText(message);
  await expect(planCards(page)).toHaveCount(0);
  expect(await sitterHeaderCount(page), '不出現任何 public-booking-sitter-*').toBe(0);
  const text = await pageText(page);
  for (const s of [...mustNotContain, '保母休息中']) {
    expect(text, `頁面不應含「${s}」`).not.toContain(s);
  }
}

async function anonPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

test.describe('TS-018 §2.2 公開檔案對外呈現', { tag: '@journey' }, () => {
  test.setTimeout(480_000);

  test('PV-01 / PV-02、PV-06 ~ PV-20、PV-E01：五種 bookability、黑白名單、SELF、404、一致性', async ({
    request,
    browser
  }) => {
    const runId = newRunId();
    const ownerX = await provisionOwner(request, runId, 'owner-x');
    const ownerY = await provisionOwner(request, runId, 'owner-y');
    const bk = await provisionBk(request, runId, 's-bk', {});
    const sBk = bk.account;
    const sKyc = (
      await provisionBk(request, runId, 's-kyc', {
        setup: { kycStatus: 'PENDING_REVIEW' },
        profile: { displayName: '待審保母', bio: '待審自介內容' }
      })
    ).account;
    const sHidden = (
      await provisionBk(request, runId, 's-hidden', {
        profile: { displayName: '隱藏保母' },
        publish: false
      })
    ).account;
    const sBlack = (
      await provisionBk(request, runId, 's-black', {
        setup: { tier: 'PRO', gatekeeper: { globalBlacklist: [ownerX.userId] } },
        profile: { displayName: '黑名單保母' }
      })
    ).account;
    const gwl = await provisionBk(request, runId, 's-gwl', {
      setup: { tier: 'ULTIMATE', gatekeeper: { globalWhitelist: [ownerX.userId] } },
      profile: { displayName: '白名單保母' }
    });
    const sGwl = gwl.account;
    const sLock = (
      await provisionProfileSitter(request, {
        runId,
        alias: 's-lock',
        setup: editableSitterSetup(),
        profile: S_EDIT_PROFILE,
        avatar: profileFixture('jpg500'),
        publish: true
      })
    ).account;
    await sitterSetup(request, { userId: sLock.userId, subscriptionExpiresAt: daysFromNow(-1) });
    const u = await provisionDualRoleU(request, runId);
    const sDel = (
      await provisionProfileSitter(request, {
        runId,
        alias: 's-del',
        setup: editableSitterSetup(),
        profile: S_EDIT_PROFILE,
        publish: true
      })
    ).account;
    unwrap(await closeTestAccount(request, sDel.userId), 'KT3 註銷 S-del');
    const oOnly = await provisionAndLogin(request, {
      alias: 'o-only',
      roles: ['OWNER'],
      displayName: '只有飼主',
      runId
    });

    const anon = await anonPage(browser);
    const ownerXPage = await openBrowserAs(browser, ownerX);
    const ownerYPage = await openBrowserAs(browser, ownerY);

    await apiStep(
      'PV-01 匿名 SP5（S-bk）→ 200 BOOKABLE；五欄與 S-bk 的 SP1 相同；無 isOpen / gated / visibility / kycStatus / suspended',
      async () => {
        const sp5 = unwrap(await profileApi.getPublic(request, sBk.userId), 'SP5');
        expect(sp5.bookability).toBe('BOOKABLE');
        expect(sp5.sitterId).toBe(sBk.userId);
        expectFullProfile(sp5, await selfOf(request, sBk));
        for (const key of ['kycStatus', 'suspended']) expect(sp5).not.toHaveProperty(key);
        return sp5;
      }
    );

    await step(
      'PV-02 匿名開 /booking/{S-bk}：頁首名稱 / 頭像 / 兩行自介 / 標籤 / 區域、方案卡 P1、無不可預約訊息',
      anon,
      async () => {
        await anon.goto(`/booking/${sBk.userId}`);
        await expect(anon.getByTestId('public-booking-sitter-name')).toHaveText('公開保母');
        const avatar = anon.getByTestId('public-booking-sitter-avatar');
        await expect(avatar).toHaveAttribute('src', bk.avatarUrl ?? '');
        await expect(avatar).not.toHaveAttribute('data-default', /.*/);
        const bio = anon.getByTestId('public-booking-sitter-bio');
        expect(await bio.innerText()).toBe('第一行\n第二行');
        const bioLines = await textLineCount(bio);
        expect(bioLines, '自介兩行').toBe(2);
        await expect(anon.getByTestId('public-booking-sitter-tag-0')).toHaveText('老貓照護');
        await expect(anon.getByTestId('public-booking-sitter-tag-1')).toHaveText('餵藥');
        await expect(anon.getByTestId('public-booking-sitter-area-0')).toHaveText('臺北市大安區');
        await expect(anon.getByTestId('public-booking-sitter-area-1')).toHaveText('新北市板橋區');
        await expect(anon.getByTestId(`public-booking-plan-card-${bk.plans.p1}`)).toBeVisible();
        await expect(anon.getByTestId('public-booking-unavailable-message')).toHaveCount(0);
        expect(await pageText(anon)).not.toContain('保母休息中');
        return { bioLines };
      }
    );
    await apiStep('PV-02 匿名 E31（S-bk）bookability=BOOKABLE', async () => {
      const e31 = unwrap(await orderApi.getBookingContext(request, sBk.userId), 'E31');
      expect(e31.bookability).toBe('BOOKABLE');
      return { bookability: e31.bookability };
    });

    await apiStep(
      'PV-06 匿名 SP5（S-lock，訂閱逾期鎖定、公開）→ 200 PAUSED、含完整檔案五欄',
      async () => {
        const sp5 = unwrap(await profileApi.getPublic(request, sLock.userId), 'SP5');
        expect(sp5.bookability).toBe('PAUSED');
        expectFullProfile(sp5, await selfOf(request, sLock));
        expect(sp5.displayName).toBe('小明');
        return sp5;
      }
    );

    await apiStep(
      'PV-07 匿名與 owner-X 各 SP5（S-kyc）→ 200 NOT_VERIFIED、只有兩鍵、兩次回應一致',
      async () => {
        const a = await profileApi.getPublic(request, sKyc.userId);
        const x = await profileApi.getPublic(request, sKyc.userId, ownerX);
        for (const r of [a, x]) {
          expect(r.status).toBe(200);
          expectRestrictedProfile(r.body, 'NOT_VERIFIED');
          expect(r.raw).not.toContain('待審保母');
          expect(r.raw).not.toContain('待審自介內容');
        }
        expect(comparable(a.body, SAME_EXCLUDE)).toEqual(comparable(x.body, SAME_EXCLUDE));
        return { anonymous: a.body, ownerX: x.body };
      }
    );
    await step(
      'PV-07 owner-X 開 /booking/{S-kyc}：「此保母尚未完成實名認證，暫不開放預約」、無頁首、方案卡 0',
      ownerXPage,
      async () => {
        await ownerXPage.goto(`/booking/${sKyc.userId}`);
        await expectRestrictedPage(ownerXPage, MSG_NOT_VERIFIED, ['待審保母', '待審自介內容']);
      }
    );

    const rHidden = await apiStep(
      'PV-08 owner-Y SP5（S-hidden）→ 200 UNAVAILABLE、不含檔案（保存為 R-hidden）',
      async () => {
        const r = await profileApi.getPublic(request, sHidden.userId, ownerY);
        expect(r.status).toBe(200);
        expectRestrictedProfile(r.body, 'UNAVAILABLE');
        expect(r.raw).not.toContain('隱藏保母');
        return r.body;
      }
    );
    await step(
      'PV-08 owner-Y 開 /booking/{S-hidden}：「保母目前不開放預約」、無頁首、方案卡 0',
      ownerYPage,
      async () => {
        await ownerYPage.goto(`/booking/${sHidden.userId}`);
        await expectRestrictedPage(ownerYPage, MSG_UNAVAILABLE, ['隱藏保母']);
      }
    );

    await apiStep(
      'PV-09 owner-X SP5（S-black，在全域黑名單）→ 200 UNAVAILABLE；R-black 與 R-hidden 一致',
      async () => {
        const r = await profileApi.getPublic(request, sBlack.userId, ownerX);
        expect(r.status).toBe(200);
        expectRestrictedProfile(r.body, 'UNAVAILABLE');
        expect(comparable(r.body, SAME_EXCLUDE)).toEqual(comparable(rHidden, SAME_EXCLUDE));
        return { rBlack: r.body, rHidden };
      }
    );
    await step(
      'PV-09 owner-X 開 /booking/{S-black}：與 PV-08 相同文案、無頁首',
      ownerXPage,
      async () => {
        await ownerXPage.goto(`/booking/${sBlack.userId}`);
        await expectRestrictedPage(ownerXPage, MSG_UNAVAILABLE, ['黑名單保母']);
      }
    );

    await apiStep('PV-10 owner-Y SP5（S-black，不在黑名單）→ 200 BOOKABLE、完整檔案', async () => {
      const sp5 = unwrap(await profileApi.getPublic(request, sBlack.userId, ownerY), 'SP5');
      expect(sp5.bookability).toBe('BOOKABLE');
      expectFullProfile(sp5, await selfOf(request, sBlack));
      return sp5;
    });

    await apiStep(
      'PV-11 匿名 SP5（S-gwl，ULTIMATE 白名單）→ 200 UNAVAILABLE；R-gwl 與 R-hidden 一致',
      async () => {
        const r = await profileApi.getPublic(request, sGwl.userId);
        expect(r.status).toBe(200);
        expectRestrictedProfile(r.body, 'UNAVAILABLE');
        expect(comparable(r.body, SAME_EXCLUDE)).toEqual(comparable(rHidden, SAME_EXCLUDE));
        return { rGwl: r.body, rHidden };
      }
    );
    await step('PV-11 匿名開 /booking/{S-gwl}：與 PV-08 相同文案', anon, async () => {
      await anon.goto(`/booking/${sGwl.userId}`);
      await expectRestrictedPage(anon, MSG_UNAVAILABLE, ['白名單保母']);
    });

    await apiStep('PV-12 owner-X SP5（S-gwl，在白名單內）→ 200 BOOKABLE、完整檔案', async () => {
      const sp5 = unwrap(await profileApi.getPublic(request, sGwl.userId, ownerX), 'SP5');
      expect(sp5.bookability).toBe('BOOKABLE');
      expectFullProfile(sp5, await selfOf(request, sGwl));
      return sp5;
    });

    await apiStep(
      'PV-E01 owner-X SP5（S-black）URL 帶 viewerId=owner-Y → 200 UNAVAILABLE、不含檔案（query 被忽略）',
      async () => {
        const r = await rawApi(
          request,
          ownerX,
          'GET',
          `/api/sitters/${sBlack.userId}/profile?viewerId=${ownerY.userId}`
        );
        expect(r.status).toBe(200);
        expectRestrictedProfile(r.body, 'UNAVAILABLE');
        return r.body;
      }
    );

    await apiStep(
      'PV-13 sitter-setup S-black 降 BASIC（名單保留）；owner-X SP5 → 200 BOOKABLE、完整檔案',
      async () => {
        await sitterSetup(request, { userId: sBlack.userId, tier: 'BASIC' });
        const sp5 = unwrap(await profileApi.getPublic(request, sBlack.userId, ownerX), 'SP5');
        expect(sp5.bookability).toBe('BOOKABLE');
        expectFullProfile(sp5, await selfOf(request, sBlack));
        return sp5;
      }
    );
    await step(
      'PV-13 owner-X 開 /booking/{S-black}：頁首「黑名單保母」、方案卡可見',
      ownerXPage,
      async () => {
        await ownerXPage.goto(`/booking/${sBlack.userId}`);
        await expect(ownerXPage.getByTestId('public-booking-sitter-name')).toHaveText('黑名單保母');
        await expect(planCards(ownerXPage).first()).toBeVisible();
      }
    );

    await apiStep(
      'PV-14 sitter-setup S-gwl 改 PRO（名單保留）；匿名 SP5 → 200 BOOKABLE（白名單只在 ULTIMATE 生效）',
      async () => {
        await sitterSetup(request, { userId: sGwl.userId, tier: 'PRO' });
        const sp5 = unwrap(await profileApi.getPublic(request, sGwl.userId), 'SP5');
        expect(sp5.bookability).toBe('BOOKABLE');
        return sp5;
      }
    );

    await apiStep(
      'PV-15 U 以 OWNER / SITTER token 各 SP5（U）→ 皆 200 SELF、完整檔案（雙角色保母）',
      async () => {
        const results: Record<string, PublicSitterProfile> = {};
        for (const [role, a] of [
          ['OWNER', u.owner],
          ['SITTER', u.sitter]
        ] as const) {
          const sp5 = unwrap(await profileApi.getPublic(request, u.userId, a), `SP5 ${role}`);
          expect(sp5.bookability).toBe('SELF');
          expect(sp5.displayName).toBe('雙角色保母');
          expectFullProfile(sp5, await selfOf(request, u.sitter));
          results[role] = sp5;
        }
        return results;
      }
    );

    const uPage = await openBrowserAs(browser, u.sitter);
    const uSp5 = trackApiCalls(uPage, 'GET', `/api/sitters/${u.userId}/profile`);
    await step(
      'PV-16 U（SITTER）在 /sitter/profile-settings 點預覽：同分頁導向 /booking/{U}、頁首「雙角色保母」、SELF 訊息、送出停用',
      uPage,
      async () => {
        await uPage.goto('/sitter/profile-settings');
        await expect(uPage.getByTestId('sitter-profile-input-display-name')).toHaveValue(
          '雙角色保母'
        );
        await uPage.getByTestId('sitter-profile-btn-preview').click();
        await expect(uPage).toHaveURL((url) => url.pathname === `/booking/${u.userId}`);
        await expect(uPage.getByTestId('public-booking-sitter-name')).toHaveText('雙角色保母');
        await expect(uPage.getByTestId('public-booking-unavailable-message')).toHaveText(MSG_SELF);
        await expect(uPage.getByTestId('public-booking-btn-submit')).toBeDisabled();
      }
    );
    await apiStep('PV-16 E31（U 的 token）SELF；頁面發出的 SP5 SELF', async () => {
      const e31 = unwrap(await orderApi.getBookingContext(request, u.userId, u.sitter), 'E31');
      expect(e31.bookability).toBe('SELF');
      const [call] = await expectCalls(uSp5, 1, 'SP5');
      const sp5 = await responseBodyOf<PublicSitterProfile>(call);
      expect(sp5.bookability).toBe('SELF');
      return { e31: e31.bookability, sp5 };
    });
    await uPage.context().close();

    const randomId = randomUUID();
    await apiStep(
      'PV-17 匿名、owner-X 各 SP5：隨機 UUID、S-del、O-only → 6 次 404 NOT_FOUND',
      async () => {
        const results: Record<string, unknown> = {};
        for (const [who, viewer] of [
          ['匿名', undefined],
          ['owner-X', ownerX]
        ] as const) {
          for (const [label, id] of [
            ['(a) 隨機 UUID', randomId],
            ['(b) S-del', sDel.userId],
            ['(c) O-only', oOnly.userId]
          ] as const) {
            const res = await profileApi.getPublic(request, id, viewer);
            expectApiError(res, 404, 'NOT_FOUND');
            results[`${who} ${label}`] = errOf(res);
          }
        }
        return results;
      }
    );

    await step('PV-18 匿名開 /booking/{隨機 UUID}：「找不到此保母」', anon, async () => {
      await anon.goto(`/booking/${randomId}`);
      await expect(anon.getByText('找不到此保母').first()).toBeVisible();
    });
    await step('PV-18 匿名開 /booking/{S-del}：「找不到此保母」', anon, async () => {
      await anon.goto(`/booking/${sDel.userId}`);
      await expect(anon.getByText('找不到此保母').first()).toBeVisible();
    });
    await step('PV-18 舊路由 /sitter/{S-bk}/profile 轉址為 /booking/{S-bk}', anon, async () => {
      await anon.goto(`/sitter/${sBk.userId}/profile`);
      await expect(anon).toHaveURL((url) => url.pathname === `/booking/${sBk.userId}`);
      await expect(anon.getByTestId('public-booking-sitter-name')).toHaveText('公開保母');
    });

    await apiStep(
      'PV-19 五組同一呼叫者連續 SP5 與 E31：bookability 相同，依序 SELF、NOT_VERIFIED、UNAVAILABLE、PAUSED、BOOKABLE',
      async () => {
        const pairs: [string, TestAccount, string, string][] = [
          ['U(OWNER) → U', u.owner, u.userId, 'SELF'],
          ['owner-X → S-kyc', ownerX, sKyc.userId, 'NOT_VERIFIED'],
          ['owner-X → S-hidden', ownerX, sHidden.userId, 'UNAVAILABLE'],
          ['owner-X → S-lock', ownerX, sLock.userId, 'PAUSED'],
          ['owner-X → S-bk', ownerX, sBk.userId, 'BOOKABLE']
        ];
        const results: Record<string, unknown> = {};
        for (const [label, viewer, sitterId, expected] of pairs) {
          const sp5 = unwrap(await profileApi.getPublic(request, sitterId, viewer), `SP5 ${label}`);
          const e31 = unwrap(
            await orderApi.getBookingContext(request, sitterId, viewer),
            `E31 ${label}`
          );
          expect(sp5.bookability, label).toBe(e31.bookability);
          expect(sp5.bookability, label).toBe(expected);
          results[label] = { sp5: sp5.bookability, e31: e31.bookability };
        }
        return results;
      }
    );

    await apiStep(
      'PV-20 記錄 S-bk 頭像 Ua；SP4 HIDDEN 200；匿名 GET Ua 仍 200；匿名 SP5 只剩兩鍵（無 avatarUrl）',
      async () => {
        const ua = (await selfOf(request, sBk)).avatarUrl ?? '';
        expect(ua).toBeTruthy();
        const sp4 = await profileApi.setVisibility(request, sBk, 'HIDDEN');
        expect(sp4.status).toBe(200);
        const got = await fetchSignedUrl(request, ua);
        expect(got.status).toBe(200);
        const sp5 = await profileApi.getPublic(request, sBk.userId);
        expect(sp5.status).toBe(200);
        expectRestrictedProfile(sp5.body, 'UNAVAILABLE');
        return { ua, sp4: sp4.status, anonGet: got.status, sp5: sp5.body };
      }
    );

    await anon.context().close();
    await ownerXPage.context().close();
    await ownerYPage.context().close();
  });

  test('PV-03 ~ PV-05 停權：設定不被改寫、對外 PAUSED 完整檔案、解除後 BOOKABLE', async ({
    request,
    browser
  }) => {
    const runId = newRunId();
    const admin = await provisionAndLogin(request, {
      alias: 'pv-admin',
      roles: ['ADMIN'],
      displayName: 'PV管理員',
      runId
    });
    const bk2 = await provisionBk(request, runId, 's-bk2', {
      profile: { displayName: '停權保母' }
    });
    const sBk2 = bk2.account;

    await apiStep(
      'PV-03 admin K7 停權 S-bk2（測試停權）→ 200 SUSPENDED；S-bk2 SP1 visibility 仍 PUBLIC',
      async () => {
        const k7 = await kycApi.suspend(request, admin, sBk2.userId, { suspendReason: '測試停權' });
        expect(k7.status).toBe(200);
        expect((k7.body as KycTransitionResult).kycStatus).toBe('SUSPENDED');
        const sp1 = await selfOf(request, sBk2);
        expect(sp1.visibility).toBe('PUBLIC');
        return { k7: k7.body, sp1 };
      }
    );

    await apiStep('PV-04 匿名 SP5（S-bk2）→ 200 PAUSED、完整五欄；E31 PAUSED', async () => {
      const sp5 = unwrap(await profileApi.getPublic(request, sBk2.userId), 'SP5');
      expect(sp5.bookability).toBe('PAUSED');
      expectFullProfile(sp5, await selfOf(request, sBk2));
      const e31 = unwrap(await orderApi.getBookingContext(request, sBk2.userId), 'E31');
      expect(e31.bookability).toBe('PAUSED');
      return { sp5, e31: e31.bookability };
    });
    const anon = await anonPage(browser);
    await step(
      'PV-04 匿名開 /booking/{S-bk2}：頁首完整「停權保母」、方案卡可見、送出停用、「保母目前暫停接受新預約」',
      anon,
      async () => {
        await anon.goto(`/booking/${sBk2.userId}`);
        await expect(anon.getByTestId('public-booking-sitter-name')).toHaveText('停權保母');
        await expect(anon.getByTestId('public-booking-sitter-avatar')).toBeVisible();
        await expect(anon.getByTestId('public-booking-sitter-tag-0')).toHaveText('老貓照護');
        await expect(anon.getByTestId(`public-booking-plan-card-${bk2.plans.p1}`)).toBeVisible();
        await expect(anon.getByTestId('public-booking-btn-submit')).toBeDisabled();
        await expect(anon.getByTestId('public-booking-unavailable-message')).toHaveText(MSG_PAUSED);
      }
    );
    await anon.context().close();

    await apiStep(
      'PV-05 admin K8 解除停權（測試解除）→ 200 VERIFIED；SP1 仍 PUBLIC；匿名 SP5 BOOKABLE',
      async () => {
        const k8 = await kycApi.unsuspend(request, admin, sBk2.userId, {
          unsuspendReason: '測試解除'
        });
        expect(k8.status).toBe(200);
        expect((k8.body as KycTransitionResult).kycStatus).toBe('VERIFIED');
        const sp1 = await selfOf(request, sBk2);
        expect(sp1.visibility).toBe('PUBLIC');
        const sp5 = unwrap(await profileApi.getPublic(request, sBk2.userId), 'SP5');
        expect(sp5.bookability).toBe('BOOKABLE');
        return { k8: k8.body, visibility: sp1.visibility, sp5: sp5.bookability };
      }
    );
  });

  test('PV-21 XSS 文字與 & 以純文字原樣顯示、不執行', async ({ request, browser }) => {
    const runId = newRunId();
    const sEdit = (
      await provisionProfileSitter(request, {
        runId,
        alias: 's-edit',
        setup: editableSitterSetup(),
        profile: S_EDIT_PROFILE,
        publish: true
      })
    ).account;
    const xss =
      '<script>alert("xss")</script><img src="x" onerror="alert(1)">' +
      '<a href="javascript:alert(2)">點我</a>';
    await apiStep('PV-21 SP2 bio=xss-text、tags=[a&b] → 200；SP1 bio 逐字相同', async () => {
      const res = await profileApi.save(request, sEdit, {
        ...STANDARD_PROFILE,
        bio: xss,
        tags: ['a&b']
      });
      expect(res.status).toBe(200);
      const sp1 = await selfOf(request, sEdit);
      expect(sp1.bio).toBe(xss);
      expect(sp1.tags).toEqual(['a&b']);
      return { status: res.status, bio: sp1.bio, tags: sp1.tags };
    });
    const anon = await anonPage(browser);
    const dialogs = trackDialogs(anon);
    await step(
      'PV-21 匿名開 /booking/{S-edit}：自介純文字原樣、標籤「a&b」、無對話框、自介內無 script / img 子元素',
      anon,
      async () => {
        await anon.goto(`/booking/${sEdit.userId}`);
        const bio = anon.getByTestId('public-booking-sitter-bio');
        await expect(bio).toHaveText(xss);
        await expect(anon.getByTestId('public-booking-sitter-tag-0')).toHaveText('a&b');
        await expect(bio.locator('script, img, a')).toHaveCount(0);
        expect(dialogs, '未出現任何對話框').toHaveLength(0);
        return { dialogs: dialogs.length };
      }
    );
    await anon.context().close();
  });
});
