import { randomUUID } from 'crypto';
import { test, expect, type APIRequestContext } from '@playwright/test';
import type { ForbiddenKeyword, ForbiddenKeywordPage } from '../../src/api/publicProfileApi';
import { step, apiStep } from '../support/evidence';
import {
  type ApiResult,
  type SaveProfileBody,
  type TestAccount,
  STANDARD_PROFILE,
  deleteKeywordsContaining,
  editableSitterSetup,
  expectApiError,
  expectCalls,
  expectProfileUnchanged,
  keywordApi,
  keywordAudits,
  newRunId,
  openBrowserAs,
  profileApi,
  provisionAndLogin,
  provisionProfileSitter,
  randomLetters,
  responseBodyOf,
  toFullWidthUpper,
  trackApiCalls,
  unwrap
} from './helpers';

/**
 * TS-018 §2.3（KW-01~KW-22）：敏感詞庫管理與比對（打真後端，CI = 正式站）。
 * 詞庫全站共用：本 spec 新增的詞一律為「AC 範例詞 + {k}」（{k} = 本次 6 個小寫英文字母），
 * afterAll 由 admin 以 SK1（q={k}）找出本次所有詞逐一 SK3。字面原詞由後端整合測試驗（TS-018 §4）。
 * 步驟彼此有前後依賴（KW-01 新增後 KW-02 立即生效、KW-18 刪除後 KW-19 立即生效），放在同一個 test。
 */

const K = randomLetters();
const KF = toFullWidthUpper(K);
const W = {
  inject: `注射${K}`,
  pixia: `皮下${K}`,
  injectEn: `inject${K}`,
  stay: `住宿${K}`,
  len20: `${'中'.repeat(14)}${K}`
};

/** TS-018 §1.1 `S-edit` 的檔案 */
const S_EDIT_PROFILE: SaveProfileBody = {
  displayName: '小明',
  bio: '初始自介',
  tags: ['老貓照護', '餵藥'],
  serviceAreas: [{ city: '臺北市', district: '大安區' }]
};

const std = (o: Partial<SaveProfileBody> = {}): SaveProfileBody => ({ ...STANDARD_PROFILE, ...o });
const errOf = (r: ApiResult) => ({
  status: r.status,
  code: r.error?.code,
  payload: r.error?.payload
});

let cleanupAdmin: TestAccount | undefined;

test.afterAll(async ({ request }) => {
  if (!cleanupAdmin) return;
  await deleteKeywordsContaining(request, cleanupAdmin, K);
});

async function totalOf(request: APIRequestContext, admin: TestAccount, q: string) {
  return unwrap(await keywordApi.list(request, admin, { q }), 'SK1').totalElements;
}

test.describe('TS-018 §2.3 敏感詞', { tag: '@journey' }, () => {
  test.setTimeout(300_000);

  test('KW-01 ~ KW-22 敏感詞新增 / 比對 / 搜尋 / 刪除 / 權限', async ({ request, browser }) => {
    const runId = newRunId();
    const admin = await provisionAndLogin(request, {
      alias: 'kw-admin',
      roles: ['ADMIN'],
      displayName: 'KW管理員',
      runId
    });
    cleanupAdmin = admin;
    const ownerX = await provisionAndLogin(request, {
      alias: 'owner-x',
      roles: ['OWNER'],
      displayName: '飼主X',
      runId
    });
    const sKw = (
      await provisionProfileSitter(request, {
        runId,
        alias: 's-kw',
        setup: editableSitterSetup(),
        profile: S_EDIT_PROFILE,
        publish: true
      })
    ).account;
    // S-kw2 必須在 KW-01 新增「注射{k}」之前備檔
    const kw2Bio = `可協助${W.inject}相關諮詢`;
    const sKw2 = (
      await provisionProfileSitter(request, {
        runId,
        alias: 's-kw2',
        setup: editableSitterSetup(),
        profile: { ...S_EDIT_PROFILE, bio: kw2Bio },
        publish: true
      })
    ).account;
    const self = async (s: TestAccount) => unwrap(await profileApi.getSelf(request, s), 'SP1');
    const sKwBefore = await self(sKw);

    const adminPage = await openBrowserAs(browser, admin);
    const sk2Calls = trackApiCalls(adminPage, 'POST', '/api/admin/forbidden-keywords');
    const sk1Calls = trackApiCalls(adminPage, 'GET', '/api/admin/forbidden-keywords');
    const sk3Calls = trackApiCalls(adminPage, 'DELETE', /^\/api\/admin\/forbidden-keywords\/.+/);
    const rows = adminPage.locator('[data-testid^="admin-keyword-row-"]');
    const rowIds = async () =>
      rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-testid') ?? ''));

    await step(`KW-01 /admin/forbidden-keywords 新增「 ${W.inject} 」`, adminPage, async () => {
      await adminPage.goto('/admin/forbidden-keywords');
      await expect(adminPage.getByTestId('admin-keyword-input-add')).toBeVisible();
      await adminPage.getByTestId('admin-keyword-input-add').fill(` ${W.inject} `);
      await adminPage.getByTestId('admin-keyword-btn-add').click();
      await expectCalls(sk2Calls, 1, 'SK2');
      const created = await responseBodyOf<ForbiddenKeyword>(sk2Calls[0]);
      await expect(adminPage.getByTestId(`admin-keyword-row-${created.keywordId}`)).toHaveText(
        W.inject
      );
    });
    const injectKw = await apiStep(
      'KW-01 頁面發出的 SK2 201（keyword 無前後空白）；ST2 恰 1 列 FORBIDDEN_KEYWORD_ADDED、操作者 admin、createdAt UTC',
      async () => {
        const call = sk2Calls[0];
        expect(call.status).toBe(201);
        const created = await responseBodyOf<ForbiddenKeyword>(call);
        expect(created.keyword).toBe(W.inject);
        expect(created.keywordId).toBeTruthy();
        expect(created.createdAt).toBeTruthy();
        const audits = await keywordAudits(request, created.keywordId);
        expect(audits).toHaveLength(1);
        expect(audits[0]).toMatchObject({
          action: 'FORBIDDEN_KEYWORD_ADDED',
          operatorUserId: admin.userId,
          keywordId: created.keywordId,
          keyword: W.inject
        });
        expect(audits[0].createdAt).toMatch(/Z$/);
        return { created, audits };
      }
    );

    await apiStep(
      `KW-02 S-kw 立即 SP2 bio「提供${W.inject}服務」→ 422 PROFILE_FORBIDDEN_KEYWORD field=bio；檔案不變`,
      async () => {
        const res = await profileApi.save(request, sKw, std({ bio: `提供${W.inject}服務` }));
        expectApiError(res, 422, 'PROFILE_FORBIDDEN_KEYWORD', { field: 'bio', keyword: W.inject });
        await expectProfileUnchanged(request, sKw, sKwBefore);
        return errOf(res);
      }
    );

    await apiStep('KW-03 匿名 SP5（S-kw2）→ 200 BOOKABLE、bio 未被下架', async () => {
      const sp5 = unwrap(await profileApi.getPublic(request, sKw2.userId), 'SP5');
      expect(sp5.bookability).toBe('BOOKABLE');
      expect(sp5.bio).toBe(kw2Bio);
      return sp5;
    });
    const anonContext = await browser.newContext();
    const anon = await anonContext.newPage();
    await step('KW-03 匿名開 /booking/{S-kw2}：自介仍顯示', anon, async () => {
      await anon.goto(`/booking/${sKw2.userId}`);
      await expect(anon.getByTestId('public-booking-sitter-bio')).toHaveText(kw2Bio);
    });
    await anonContext.close();

    const kw2Before = await self(sKw2);
    const kw2Page = await openBrowserAs(browser, sKw2);
    const kw2Sp2 = trackApiCalls(kw2Page, 'PUT', '/api/sitter/profile');
    const kw2Name = kw2Page.getByTestId('sitter-profile-input-display-name');
    await step(
      `KW-04 S-kw2 只改名「改名後」並儲存：自介欄錯誤「內容含有禁止輸入之文字：${W.inject}」`,
      kw2Page,
      async () => {
        await kw2Page.goto('/sitter/profile-settings');
        await expect(kw2Name).toHaveValue('小明');
        await kw2Name.fill('改名後');
        await kw2Page.getByTestId('sitter-profile-btn-save').click();
        await expect(kw2Page.getByTestId('sitter-profile-error-bio')).toHaveText(
          `內容含有禁止輸入之文字：${W.inject}`
        );
      }
    );
    await step('KW-04 重新整理：顯示名稱仍為原名', kw2Page, async () => {
      await kw2Page.reload();
      await expect(kw2Name).toHaveValue('小明');
    });
    await apiStep('KW-04 頁面發出的 SP2 422 field=bio；檔案不變', async () => {
      const [call] = await expectCalls(kw2Sp2, 1, 'SP2');
      expect(call.status).toBe(422);
      const body = await responseBodyOf<{ code: string; payload: Record<string, unknown> }>(call);
      expect(body.code).toBe('PROFILE_FORBIDDEN_KEYWORD');
      expect(body.payload).toMatchObject({ field: 'bio', keyword: W.inject });
      await expectProfileUnchanged(request, sKw2, kw2Before);
      return body;
    });
    await kw2Page.context().close();

    await apiStep(
      'KW-05 SK2 ""、空白、「 - - 」、21 字 → 400 field=keyword（NORMALIZED_EMPTY / max=20）；SK1 結果不變',
      async () => {
        const before = await totalOf(request, admin, K);
        const cases: [string, string, Record<string, unknown>][] = [
          ['(a) ""', '', {}],
          ['(b) 空白', '   ', {}],
          ['(c) 「 - - 」', ' - - ', { reason: 'NORMALIZED_EMPTY' }],
          ['(d) 中×15+{k}', `${'中'.repeat(15)}${K}`, { max: 20 }]
        ];
        const results: Record<string, unknown> = {};
        for (const [label, keyword, payload] of cases) {
          const res = await keywordApi.add(request, admin, keyword);
          expectApiError(res, 400, 'VALIDATION_FAILED', { field: 'keyword', ...payload });
          results[label] = errOf(res);
        }
        expect(await totalOf(request, admin, K)).toBe(before);
        return { results, totalElements: before };
      }
    );

    await apiStep('KW-06 SK2 中×14+{k}（20 字）→ 201；ST2 1 列', async () => {
      const res = await keywordApi.add(request, admin, W.len20);
      expect(res.status).toBe(201);
      const audits = await keywordAudits(request, res.body.keywordId);
      expect(audits).toHaveLength(1);
      return { created: res.body, audits };
    });

    const added = await apiStep(
      `KW-07 SK2 依序新增「${W.pixia}」「${W.injectEn}」「${W.stay}」→ 皆 201；各自 ST2 恰 1 列 ADDED`,
      async () => {
        const ids: Record<string, string> = {};
        for (const keyword of [W.pixia, W.injectEn, W.stay]) {
          const res = await keywordApi.add(request, admin, keyword);
          expect(res.status, keyword).toBe(201);
          const audits = await keywordAudits(request, res.body.keywordId);
          expect(audits).toHaveLength(1);
          expect(audits[0].action).toBe('FORBIDDEN_KEYWORD_ADDED');
          ids[keyword] = res.body.keywordId;
        }
        return { ids, totalElements: await totalOf(request, admin, K) };
      }
    );

    const sk2Before = sk2Calls.length;
    await step(
      `KW-08 新增「皮 下${K}」：錯誤含「此敏感詞已存在」與既有詞「${W.pixia}」、清單不變`,
      adminPage,
      async () => {
        await adminPage.reload();
        await expect(rows.first()).toBeVisible();
        const before = await rowIds();
        await adminPage.getByTestId('admin-keyword-input-add').fill(`皮 下${K}`);
        await adminPage.getByTestId('admin-keyword-btn-add').click();
        const error = adminPage.getByTestId('admin-keyword-error');
        await expect(error).toContainText('此敏感詞已存在');
        await expect(error).toContainText(W.pixia);
        expect(await rowIds()).toEqual(before);
      }
    );
    await apiStep(
      'KW-08 頁面發出的 SK2 409 FORBIDDEN_KEYWORD_DUPLICATE、existingKeyword / existingKeywordId = KW-07',
      async () => {
        await expectCalls(sk2Calls, sk2Before + 1, 'SK2');
        const call = sk2Calls[sk2Before];
        expect(call.status).toBe(409);
        const body = await responseBodyOf<{ code: string; payload: Record<string, unknown> }>(call);
        expect(body.code).toBe('FORBIDDEN_KEYWORD_DUPLICATE');
        expect(body.payload).toMatchObject({
          existingKeyword: W.pixia,
          existingKeywordId: added.ids[W.pixia]
        });
        return body;
      }
    );

    await apiStep(
      `KW-09 SK2「皮-下${K}」「ＩＮＪＥＣＴ${KF}」→ 409，existingKeyword 依序「${W.pixia}」「${W.injectEn}」；總數不變`,
      async () => {
        const a = await keywordApi.add(request, admin, `皮-下${K}`);
        expectApiError(a, 409, 'FORBIDDEN_KEYWORD_DUPLICATE', { existingKeyword: W.pixia });
        const b = await keywordApi.add(request, admin, `ＩＮＪＥＣＴ${KF}`);
        expectApiError(b, 409, 'FORBIDDEN_KEYWORD_DUPLICATE', { existingKeyword: W.injectEn });
        expect(await totalOf(request, admin, K)).toBe(added.totalElements);
        return { a: errOf(a), b: errOf(b) };
      }
    );

    const kwPage = await openBrowserAs(browser, sKw);
    const kwSp2 = trackApiCalls(kwPage, 'PUT', '/api/sitter/profile');
    const kwBio = kwPage.getByTestId('sitter-profile-input-bio');
    const kw10Bio = `可以做皮 下${K}注射`;
    await step(
      `KW-10 S-kw 自介填「${kw10Bio}」並儲存：「內容含有禁止輸入之文字：${W.pixia}」、輸入保留`,
      kwPage,
      async () => {
        await kwPage.goto('/sitter/profile-settings');
        await expect(kwBio).toHaveValue('初始自介');
        await kwBio.fill(kw10Bio);
        await kwPage.getByTestId('sitter-profile-btn-save').click();
        await expect(kwPage.getByTestId('sitter-profile-error-bio')).toHaveText(
          `內容含有禁止輸入之文字：${W.pixia}`
        );
        await expect(kwBio).toHaveValue(kw10Bio);
      }
    );
    await apiStep('KW-10 頁面發出的 SP2 422 field=bio、keyword=皮下{k}；檔案不變', async () => {
      const [call] = await expectCalls(kwSp2, 1, 'SP2');
      expect(call.status).toBe(422);
      const body = await responseBodyOf<{ code: string; payload: Record<string, unknown> }>(call);
      expect(body.code).toBe('PROFILE_FORBIDDEN_KEYWORD');
      expect(body.payload).toMatchObject({ field: 'bio', keyword: W.pixia });
      await expectProfileUnchanged(request, sKw, sKwBefore);
      return body;
    });
    await kwPage.context().close();

    await apiStep(
      'KW-11 bio 標點、全形大寫、ASCII 大寫、U+200B（Cf）、U+034F（Mn）繞過 → 皆 422 field=bio；檔案不變',
      async () => {
        const cases: [string, string, string][] = [
          ['(a) 皮-下{k}', `皮-下${K}`, W.pixia],
          ['(b) ＩＮＪＥＣＴ{K全}', `ＩＮＪＥＣＴ${KF}`, W.injectEn],
          ['(c) INJECT{K}', `INJECT${K.toUpperCase()}`, W.injectEn],
          ['(d) 皮{U+200B}下{k}', `皮\u200B下${K}`, W.pixia],
          ['(e) 皮{U+034F}下{k}', `皮\u034F下${K}`, W.pixia]
        ];
        const results: Record<string, unknown> = {};
        for (const [label, bio, keyword] of cases) {
          const res = await profileApi.save(request, sKw, std({ bio }));
          expectApiError(res, 422, 'PROFILE_FORBIDDEN_KEYWORD', { field: 'bio', keyword });
          results[label] = errOf(res);
        }
        await expectProfileUnchanged(request, sKw, sKwBefore);
        return results;
      }
    );

    await apiStep(
      'KW-12 displayName / 第 3 個標籤含皮下{k} → 422（field=displayName；field=tags index=2）；檔案不變',
      async () => {
        const a = await profileApi.save(request, sKw, std({ displayName: `${W.pixia}保母` }));
        expectApiError(a, 422, 'PROFILE_FORBIDDEN_KEYWORD', {
          field: 'displayName',
          keyword: W.pixia
        });
        const b = await profileApi.save(
          request,
          sKw,
          std({ tags: ['老貓照護', '餵藥', `${W.pixia}護理`] })
        );
        expectApiError(b, 422, 'PROFILE_FORBIDDEN_KEYWORD', {
          field: 'tags',
          index: 2,
          keyword: W.pixia
        });
        await expectProfileUnchanged(request, sKw, sKwBefore);
        return { a: errOf(a), b: errOf(b) };
      }
    );

    await apiStep(
      'KW-13 serviceAreas 新北市板橋區、bio「Hello，World！」→ 200；bio 逐字保留',
      async () => {
        const area = { city: '新北市', district: '板橋區' };
        const res = await profileApi.save(
          request,
          sKw,
          std({ serviceAreas: [area], bio: 'Hello，World！' })
        );
        expect(res.status).toBe(200);
        const sp1 = await self(sKw);
        expect(sp1.bio).toBe('Hello，World！');
        expect(sp1.serviceAreas).toEqual([area]);
        return sp1;
      }
    );

    await apiStep(`KW-14 bio「不提供${W.stay}服務」→ 422 keyword=${W.stay}`, async () => {
      const res = await profileApi.save(request, sKw, std({ bio: `不提供${W.stay}服務` }));
      expectApiError(res, 422, 'PROFILE_FORBIDDEN_KEYWORD', { field: 'bio', keyword: W.stay });
      return errOf(res);
    });

    await apiStep(
      `KW-15 bio「${W.pixia}與${W.stay}」→ 422 keyword=${W.pixia}（命中位置最前）`,
      async () => {
        const res = await profileApi.save(request, sKw, std({ bio: `${W.pixia}與${W.stay}` }));
        expectApiError(res, 422, 'PROFILE_FORBIDDEN_KEYWORD', { field: 'bio', keyword: W.pixia });
        return errOf(res);
      }
    );

    const pixiaRow = adminPage.getByTestId(`admin-keyword-row-${added.ids[W.pixia]}`);
    const sk1Before = sk1Calls.length;
    await step(
      `KW-16 搜尋「皮」：每列含「皮」、含「${W.pixia}」、不含「${W.inject}」`,
      adminPage,
      async () => {
        await adminPage.getByTestId('admin-keyword-input-search').fill('皮');
        await adminPage.getByTestId('admin-keyword-btn-search').click();
        await expect
          .poll(() => sk1Calls.slice(sk1Before).some((c) => c.query.q === '皮'))
          .toBe(true);
        await expect(pixiaRow).toHaveText(W.pixia);
        await expect(
          adminPage.getByTestId(`admin-keyword-row-${injectKw.created.keywordId}`)
        ).toHaveCount(0);
        const texts = await rows.allTextContents();
        for (const t of texts) expect(t, '每列皆含「皮」').toContain('皮');
        return { rows: texts.length };
      }
    );
    await apiStep(
      'KW-16 頁面 SK1（q=皮）200、每筆含「皮」；不帶 size 的 SK1 → size=20、content ≤ 20',
      async () => {
        const call = sk1Calls.slice(sk1Before).find((c) => c.query.q === '皮');
        expect(call?.status).toBe(200);
        const body = await responseBodyOf<ForbiddenKeywordPage>(call ?? {});
        for (const k of body.content) expect(k.keyword).toContain('皮');
        expect(body.content.map((k) => k.keyword)).toContain(W.pixia);
        const plain = unwrap(await keywordApi.list(request, admin, { q: '皮' }), 'SK1 無 size');
        expect(plain.size).toBe(20);
        expect(plain.content.length).toBeLessThanOrEqual(20);
        return {
          page: { query: call?.query, totalElements: body.totalElements },
          plain: { size: plain.size, count: plain.content.length }
        };
      }
    );

    await apiStep('KW-17 SK1 size=100 → 200；size=101 → 400 field=size max=100', async () => {
      const a = await keywordApi.list(request, admin, { size: 100 });
      expect(a.status).toBe(200);
      const b = await keywordApi.list(request, admin, { size: 101 });
      expectApiError(b, 400, 'VALIDATION_FAILED', { field: 'size', max: 100 });
      return { a: a.status, b: errOf(b) };
    });

    const pixiaId = added.ids[W.pixia];
    await step(`KW-18 刪除「${W.pixia}」並確認：該列消失`, adminPage, async () => {
      await adminPage.getByTestId(`admin-keyword-btn-delete-${pixiaId}`).click();
      const confirm = adminPage.getByTestId('admin-keyword-dialog-delete-confirm');
      await expect(confirm).toBeVisible();
      await confirm.click();
      await expect(pixiaRow).toHaveCount(0);
    });
    await apiStep(
      'KW-18 頁面 SK3 204；ST2 新增 FORBIDDEN_KEYWORD_DELETED（admin、原詞）；SK1（q=皮下{k}）0 筆',
      async () => {
        const [call] = await expectCalls(sk3Calls, 1, 'SK3');
        expect(call.status).toBe(204);
        expect(call.path).toBe(`/api/admin/forbidden-keywords/${pixiaId}`);
        const audits = await keywordAudits(request, pixiaId);
        expect(audits.map((a) => a.action)).toEqual([
          'FORBIDDEN_KEYWORD_ADDED',
          'FORBIDDEN_KEYWORD_DELETED'
        ]);
        expect(audits[1]).toMatchObject({ operatorUserId: admin.userId, keyword: W.pixia });
        expect(await totalOf(request, admin, W.pixia)).toBe(0);
        return { sk3: call.status, audits };
      }
    );

    await apiStep(`KW-19 刪除後立即 SP2 bio「可以做${W.pixia}」→ 200`, async () => {
      const res = await profileApi.save(request, sKw, std({ bio: `可以做${W.pixia}` }));
      expect(res.status).toBe(200);
      expect((await self(sKw)).bio).toBe(`可以做${W.pixia}`);
      return { status: res.status };
    });

    await apiStep('KW-20 SK3 隨機 UUID、已刪除 id → 皆 404 NOT_FOUND', async () => {
      const a = await keywordApi.remove(request, admin, randomUUID());
      expectApiError(a, 404, 'NOT_FOUND');
      const b = await keywordApi.remove(request, admin, pixiaId);
      expectApiError(b, 404, 'NOT_FOUND');
      return { a: errOf(a), b: errOf(b) };
    });

    const stayId = added.ids[W.stay];
    await apiStep(
      'KW-21 S-kw、owner-X 各呼叫 SK1 / SK2 / SK3 → 6 次 403 ROLE_MISMATCH；越權詞未建立、住宿{k} 仍在',
      async () => {
        const results: Record<string, unknown> = {};
        for (const [who, a] of [
          ['S-kw', sKw],
          ['owner-X', ownerX]
        ] as const) {
          const calls: [string, ApiResult][] = [
            ['SK1', await keywordApi.list(request, a)],
            ['SK2', await keywordApi.add(request, a, `越權${K}`)],
            ['SK3', await keywordApi.remove(request, a, stayId)]
          ];
          for (const [ep, res] of calls) {
            expectApiError(res, 403, 'ROLE_MISMATCH');
            results[`${who} ${ep}`] = errOf(res);
          }
        }
        expect(await totalOf(request, admin, `越權${K}`)).toBe(0);
        expect(await totalOf(request, admin, W.stay)).toBe(1);
        return results;
      }
    );

    await apiStep('KW-22 不帶 token 呼叫 SK1 / SK2 / SK3 → 3 次 401 UNAUTHENTICATED', async () => {
      const calls: [string, ApiResult][] = [
        ['SK1', await keywordApi.list(request, undefined)],
        ['SK2', await keywordApi.add(request, undefined, `越權${K}`)],
        ['SK3', await keywordApi.remove(request, undefined, stayId)]
      ];
      const results: Record<string, unknown> = {};
      for (const [ep, res] of calls) {
        expectApiError(res, 401, 'UNAUTHENTICATED');
        results[ep] = errOf(res);
      }
      return results;
    });
    await adminPage.context().close();
  });
});
