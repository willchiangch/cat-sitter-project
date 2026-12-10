import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import type { SelfProfileView } from '../../src/api/publicProfileApi';
import { step, apiStep } from '../support/evidence';
import { JPEG_MAGIC } from '../support/imageFixtures';
import { addDaysYmd, taipeiDate } from '../support/orderFixtures';
import {
  type ApiResult,
  type SaveProfileBody,
  type TestAccount,
  P1_PLAN,
  DEFAULT_PAYOUT_ACCOUNT,
  STANDARD_PROFILE,
  avatarObjects,
  awaitOrderStatus,
  daysFromNow,
  editableSitterSetup,
  expectApiError,
  expectCalls,
  expectProfileUnchanged,
  expectRestrictedProfile,
  fetchSignedUrl,
  keywordApi,
  newRunId,
  openBrowserAs,
  orderApi,
  ownerSetup,
  parseMultipart,
  pollUntil,
  profileApi,
  profileFixture,
  provisionAndLogin,
  provisionDualRoleU,
  provisionProfileSitter,
  randomLetters,
  rawApi,
  responseBodyOf,
  sitterSetup,
  trackApiCalls,
  trackRawRequests,
  unwrap
} from './helpers';

/**
 * TS-018 §2.1（PE-01~PE-40）與 §3 PE-E01~PE-E05：保母公開檔案編輯（打真後端，CI = 正式站）。
 * 每個 test 自建帳號（`@e2e-journey.test`），可獨立重跑；頭像大小邊界與格式一律 API 直送 fixture（§0.2）。
 * PE-E01 / PE-E02 用的敏感詞「順序{k}」由本 worker 第一次需要時以 admin 新增，afterAll 以 SK3 刪除。
 */

const SP1_PATH = '/api/sitter/profile';
const SP3_PATH = '/api/sitter/profile/avatar';
const SP4_PATH = '/api/sitter/profile/visibility';

/** TS-018 §1.1 `S-edit` 的檔案 */
const S_EDIT_PROFILE: SaveProfileBody = {
  displayName: '小明',
  bio: '初始自介',
  tags: ['老貓照護', '餵藥'],
  serviceAreas: [{ city: '臺北市', district: '大安區' }]
};

const MSG_HIDDEN = '您的預約頁目前為隱藏';
const MSG_LOCKED = '帳號目前無法變更公開檔案';

const std = (o: Partial<SaveProfileBody> = {}): SaveProfileBody => ({ ...STANDARD_PROFILE, ...o });
const withoutKey = (key: keyof SaveProfileBody) =>
  Object.fromEntries(Object.entries(STANDARD_PROFILE).filter(([k]) => k !== key));
const han = (n: number, c = '中') => c.repeat(n);
const errOf = (r: ApiResult) => ({
  status: r.status,
  code: r.error?.code,
  payload: r.error?.payload
});
const self = async (request: APIRequestContext, s: TestAccount) =>
  unwrap(await profileApi.getSelf(request, s), 'SP1');

/** ST1 每 5 秒一次、最多 30 秒，直到恰 1 個物件且為 url 對應的物件（TS-018 PE-24） */
async function awaitSingleAvatarObject(request: APIRequestContext, sitterId: string, url: string) {
  const objects = await pollUntil(
    () => avatarObjects(request, sitterId),
    (list) => list.length === 1 && url.endsWith(list[0].objectKey),
    30_000,
    5_000
  );
  return objects;
}

// ---------------------------------------------------------------------------
// 「順序{k}」敏感詞（PE-E01 / PE-E02 共用；每個 worker 一份）
// ---------------------------------------------------------------------------

const K = randomLetters();
const ORDER_KEYWORD = `順序${K}`;
let orderKeyword: Promise<{ admin: TestAccount; keywordId: string }> | undefined;

function ensureOrderKeyword(request: APIRequestContext, runId: string) {
  orderKeyword ??= (async () => {
    const admin = await provisionAndLogin(request, {
      alias: 'pe-admin',
      roles: ['ADMIN'],
      displayName: 'PE管理員',
      runId
    });
    const created = await keywordApi.add(request, admin, ORDER_KEYWORD);
    expect(created.status, `SK2 新增「${ORDER_KEYWORD}」`).toBe(201);
    return { admin, keywordId: created.body.keywordId };
  })();
  return orderKeyword;
}

test.afterAll(async ({ request }) => {
  if (!orderKeyword) return;
  const { admin, keywordId } = await orderKeyword;
  const res = await keywordApi.remove(request, admin, keywordId);
  expect([204, 404], `afterAll SK3 刪除「${ORDER_KEYWORD}」`).toContain(res.status);
});

/** 匿名瀏覽器 context（預約頁觀察用） */
async function anonPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

test.describe('TS-018 §2.1 公開檔案編輯', { tag: '@journey' }, () => {
  test.setTimeout(300_000);

  test('PE-01 / PE-02 / PE-E05 新保母：預設隱藏、名稱未存不可公開、SP2 多帶欄位被忽略', async ({
    request,
    browser
  }) => {
    const runId = newRunId();
    const sNew = (await provisionProfileSitter(request, { runId, alias: 's-new', setup: null }))
      .account;
    const page = await openBrowserAs(browser, sNew);
    const sp1Calls = trackApiCalls(page, 'GET', SP1_PATH);
    const sp4Calls = trackApiCalls(page, 'PUT', SP4_PATH);
    const toggle = page.getByTestId('sitter-profile-visibility-toggle');
    const hint = page.getByTestId('sitter-profile-hidden-hint');

    await step(
      'PE-01 開 /sitter/profile-settings：隱藏提示、顯示名稱空白、切換鈕 HIDDEN',
      page,
      async () => {
        await page.goto('/sitter/profile-settings');
        await expect(hint).toHaveText(MSG_HIDDEN);
        await expect(page.getByTestId('sitter-profile-input-display-name')).toHaveValue('');
        await expect(toggle).toHaveAttribute('data-visibility', 'HIDDEN');
        await expect(toggle).toHaveAttribute('aria-checked', 'false');
      }
    );
    await apiStep(
      'PE-01 頁面發出的 SP1 200：HIDDEN、無 displayName / avatarUrl / bio、空陣列',
      async () => {
        const [call] = await expectCalls(sp1Calls, 1, 'SP1');
        expect(call.status).toBe(200);
        const body = await responseBodyOf<SelfProfileView>(call);
        expect(body.visibility).toBe('HIDDEN');
        for (const key of ['displayName', 'avatarUrl', 'bio']) {
          expect(body, `SP1 不應有 ${key}`).not.toHaveProperty(key);
        }
        expect(body.tags).toEqual([]);
        expect(body.serviceAreas).toEqual([]);
        return body;
      }
    );

    await step(
      'PE-02 不填任何欄位點切換鈕切公開：頁面錯誤「請先填寫顯示名稱並儲存」、切換鈕回 HIDDEN、提示仍在',
      page,
      async () => {
        await toggle.click();
        await expect(page.getByTestId('sitter-profile-page-error')).toHaveText(
          '請先填寫顯示名稱並儲存'
        );
        await expect(toggle).toHaveAttribute('data-visibility', 'HIDDEN');
        await expect(toggle).toHaveAttribute('aria-checked', 'false');
        await expect(hint).toBeVisible();
      }
    );
    await apiStep(
      'PE-02 頁面發出的 SP4（PUBLIC）422 PROFILE_INCOMPLETE field=displayName；SP1 仍 HIDDEN',
      async () => {
        const [call] = await expectCalls(sp4Calls, 1, 'SP4');
        expect(call.requestBody).toEqual({ visibility: 'PUBLIC' });
        expect(call.status).toBe(422);
        const body = await responseBodyOf<{ code: string; payload: { field: string } }>(call);
        expect(body.code).toBe('PROFILE_INCOMPLETE');
        expect(body.payload.field).toBe('displayName');
        const sp1 = await self(request, sNew);
        expect(sp1.visibility).toBe('HIDDEN');
        return { sp4: body, sp1 };
      }
    );

    await apiStep(
      'PE-E05 SP2 標準檔案另帶 visibility=PUBLIC、外部 avatarUrl → 200；仍 HIDDEN、無 avatarUrl',
      async () => {
        const res = await profileApi.save(request, sNew, {
          ...STANDARD_PROFILE,
          visibility: 'PUBLIC',
          avatarUrl: 'https://example.com/evil.jpg'
        });
        expect(res.status).toBe(200);
        const sp1 = await self(request, sNew);
        expect(sp1.displayName).toBe('測試保母');
        expect(sp1.visibility).toBe('HIDDEN');
        expect(sp1).not.toHaveProperty('avatarUrl');
        return { status: res.status, sp1 };
      }
    );
    await page.context().close();
  });

  test('PE-03 ~ PE-17、PE-E02 整筆覆寫、欄位驗證、去重、上限', async ({ request, browser }) => {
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
    const sOther = (
      await provisionProfileSitter(request, {
        runId,
        alias: 's-other',
        setup: editableSitterSetup(),
        profile: { ...S_EDIT_PROFILE, displayName: '另一位保母' },
        publish: true
      })
    ).account;
    const catalog = unwrap(await profileApi.serviceAreas(request, sEdit), 'SP6');
    const legalAreas = catalog.cities.flatMap((c) =>
      c.districts.map((district) => ({ city: c.city, district }))
    );
    expect(legalAreas.length, 'SP6 至少 31 個合法區域').toBeGreaterThan(31);

    const page = await openBrowserAs(browser, sEdit);
    const anon = await anonPage(browser);
    const sp2Calls = trackApiCalls(page, 'PUT', SP1_PATH);
    const nameInput = page.getByTestId('sitter-profile-input-display-name');
    const bioInput = page.getByTestId('sitter-profile-input-bio');
    const saveBtn = page.getByTestId('sitter-profile-btn-save');
    const saved = page.getByRole('status').filter({ hasText: '已儲存' });

    await step('PE-03 開設定頁：載入 S-edit 的檔案', page, async () => {
      await page.goto('/sitter/profile-settings');
      await expect(nameInput).toHaveValue('小明');
      await expect(page.getByTestId('sitter-profile-tag-1')).toContainText('餵藥');
      await expect(page.getByTestId('sitter-profile-input-city')).toBeEnabled();
    });
    await step(
      'PE-03 改名「 小明保母 」、自介、標籤換成「怕生貓」、區域換成新北市板橋區，點儲存',
      page,
      async () => {
        await nameInput.fill(' 小明保母 ');
        await bioInput.fill('你好，我是小明。');
        await page.getByTestId('sitter-profile-btn-remove-tag-1').click();
        await expect(page.getByTestId('sitter-profile-tag-1')).toHaveCount(0);
        await page.getByTestId('sitter-profile-btn-remove-tag-0').click();
        await expect(page.getByTestId('sitter-profile-tag-0')).toHaveCount(0);
        await page.getByTestId('sitter-profile-input-tag').fill('怕生貓');
        await page.getByTestId('sitter-profile-btn-add-tag').click();
        await expect(page.getByTestId('sitter-profile-tag-0')).toContainText('怕生貓');
        await page.getByTestId('sitter-profile-btn-remove-area-0').click();
        await expect(page.getByTestId('sitter-profile-area-0')).toHaveCount(0);
        await page.getByTestId('sitter-profile-input-city').selectOption('新北市');
        await page.getByTestId('sitter-profile-input-district').selectOption('板橋區');
        await page.getByTestId('sitter-profile-btn-add-area').click();
        await expect(page.getByTestId('sitter-profile-area-0')).toHaveText('新北市板橋區');
        await saveBtn.click();
        await expect(saved).toBeVisible();
      }
    );
    await step(
      'PE-03 重新整理：名稱「小明保母」、自介、只有標籤「怕生貓」、只有區域新北市板橋區、旁註「建議 100–500 字」',
      page,
      async () => {
        await page.reload();
        await expect(nameInput).toHaveValue('小明保母');
        await expect(bioInput).toHaveValue('你好，我是小明。');
        await expect(page.getByTestId('sitter-profile-tag-0')).toContainText('怕生貓');
        await expect(page.getByTestId('sitter-profile-tag-1')).toHaveCount(0);
        await expect(page.getByTestId('sitter-profile-area-0')).toContainText('新北市');
        await expect(page.getByTestId('sitter-profile-area-0')).toContainText('板橋區');
        await expect(page.getByTestId('sitter-profile-area-1')).toHaveCount(0);
        await expect(page.getByTestId('sitter-profile-bio-hint')).toHaveText('建議 100–500 字');
      }
    );
    await apiStep(
      'PE-03 頁面發出的 SP2 恰 1 次、body 恰四鍵（無 sitterId / version）、200；SP1 為新內容',
      async () => {
        const [call] = await expectCalls(sp2Calls, 1, 'SP2');
        expect(call.status).toBe(200);
        expect(Object.keys(call.requestBody as object).sort()).toEqual([
          'bio',
          'displayName',
          'serviceAreas',
          'tags'
        ]);
        const sp1 = await self(request, sEdit);
        expect(sp1).toMatchObject({
          displayName: '小明保母',
          bio: '你好，我是小明。',
          tags: ['怕生貓'],
          serviceAreas: [{ city: '新北市', district: '板橋區' }]
        });
        return { request: call.requestBody, sp1 };
      }
    );

    await apiStep(
      'PE-04 SP2 缺鍵 / null 五種 → 400 VALIDATION_FAILED，field 依序 serviceAreas、bio、displayName、tags、serviceAreas；檔案不變',
      async () => {
        const before = await self(request, sEdit);
        const cases: [string, unknown, string][] = [
          ['(a) 無 serviceAreas 鍵', withoutKey('serviceAreas'), 'serviceAreas'],
          ['(b) 無 bio 鍵', withoutKey('bio'), 'bio'],
          ['(c) displayName=null', { ...STANDARD_PROFILE, displayName: null }, 'displayName'],
          ['(d) tags=null', { ...STANDARD_PROFILE, tags: null }, 'tags'],
          ['(e) serviceAreas=null', { ...STANDARD_PROFILE, serviceAreas: null }, 'serviceAreas']
        ];
        const results: Record<string, unknown> = {};
        for (const [label, body, field] of cases) {
          const res = await profileApi.save(request, sEdit, body);
          expectApiError(res, 400, 'VALIDATION_FAILED', { field });
          results[label] = errOf(res);
        }
        await expectProfileUnchanged(request, sEdit, before);
        return results;
      }
    );

    await apiStep(
      'PE-05 bio=null / 還原 / "" / 只有空白：四次 200；1、3、4 後 SP1 與匿名 SP5 無 bio，2 後 bio=標準自介',
      async () => {
        const steps: [string, string | null, string | undefined][] = [
          ['1 bio=null', null, undefined],
          ['2 還原標準檔案', '標準自介', '標準自介'],
          ['3 bio=""', '', undefined],
          ['4 bio=空白', '   ', undefined]
        ];
        const results: Record<string, unknown> = {};
        for (const [label, bio, expected] of steps) {
          const res = await profileApi.save(request, sEdit, std({ bio }));
          expect(res.status, label).toBe(200);
          const sp1 = await self(request, sEdit);
          const sp5 = unwrap(await profileApi.getPublic(request, sEdit.userId), 'SP5');
          if (expected === undefined) {
            expect(sp1, `${label} SP1`).not.toHaveProperty('bio');
            expect(sp5, `${label} SP5`).not.toHaveProperty('bio');
          } else {
            expect(sp1.bio).toBe(expected);
            expect(sp5.bio).toBe(expected);
          }
          results[label] = { sp1Bio: sp1.bio ?? '(不存在)', sp5Bio: sp5.bio ?? '(不存在)' };
        }
        return results;
      }
    );
    await step('PE-05 匿名開 /booking/{S-edit}：名稱「測試保母」、不出現自介', anon, async () => {
      await anon.goto(`/booking/${sEdit.userId}`);
      await expect(anon.getByTestId('public-booking-sitter-name')).toHaveText('測試保母');
      await expect(anon.getByTestId('public-booking-sitter-bio')).toHaveCount(0);
    });

    await apiStep(
      'PE-06 S-edit 的 SP2 帶 body / query sitterId=S-other → 200 只改自己；S-other 完全不變',
      async () => {
        const otherBefore = await self(request, sOther);
        const res = await rawApi(request, sEdit, 'PUT', `${SP1_PATH}?sitterId=${sOther.userId}`, {
          ...std({ displayName: '改名測試' }),
          sitterId: sOther.userId
        });
        expect(res.status).toBe(200);
        const mine = await self(request, sEdit);
        expect(mine.displayName).toBe('改名測試');
        expect(mine.sitterId).toBe(sEdit.userId);
        const other = await expectProfileUnchanged(request, sOther, otherBefore);
        return { status: res.status, mine, other };
      }
    );

    await apiStep(
      'PE-07 displayName ""、空白、中×21 → 400 field=displayName（中×21 max=20）；檔案不變',
      async () => {
        const before = await self(request, sEdit);
        const results: Record<string, unknown> = {};
        for (const [label, name] of [
          ['(a) ""', ''],
          ['(b) 空白', '   '],
          ['(c) 中×21', han(21)]
        ] as const) {
          const res = await profileApi.save(request, sEdit, std({ displayName: name }));
          expectApiError(res, 400, 'VALIDATION_FAILED', { field: 'displayName' });
          if (label.startsWith('(c)')) expect(res.error?.payload?.max).toBe(20);
          results[label] = errOf(res);
        }
        await expectProfileUnchanged(request, sEdit, before);
        return results;
      }
    );

    await apiStep('PE-08 displayName 前後空白 + 中×20 → 200，存為中×20', async () => {
      const res = await profileApi.save(request, sEdit, std({ displayName: `  ${han(20)}  ` }));
      expect(res.status).toBe(200);
      const sp1 = await self(request, sEdit);
      expect(sp1.displayName).toBe(han(20));
      expect([...(sp1.displayName ?? '')]).toHaveLength(20);
      return { displayName: sp1.displayName };
    });

    const beforePe09 = await self(request, sEdit);
    const sp2BeforePe09 = sp2Calls.length;
    await step('PE-09 輸入中×21：立即「最多 20 字」、儲存鈕停用', page, async () => {
      await page.reload();
      await expect(nameInput).toHaveValue(beforePe09.displayName ?? '');
      await nameInput.fill(han(21));
      await expect(page.getByTestId('sitter-profile-error-displayName')).toHaveText('最多 20 字');
      await expect(saveBtn).toBeDisabled();
    });
    await step('PE-09 重新整理：欄位為前一次儲存值；頁面未發出 SP2', page, async () => {
      await page.reload();
      await expect(nameInput).toHaveValue(beforePe09.displayName ?? '');
      expect(sp2Calls.length, '未發出 SP2').toBe(sp2BeforePe09);
      await expectProfileUnchanged(request, sEdit, beforePe09);
      return { sp2Calls: sp2Calls.length - sp2BeforePe09 };
    });

    await apiStep(
      'PE-10 bio 中×1001 → 400 field=bio max=1000、檔案不變；中×1000 → 200、長度 1000',
      async () => {
        const before = await self(request, sEdit);
        const over = await profileApi.save(request, sEdit, std({ bio: han(1001) }));
        expectApiError(over, 400, 'VALIDATION_FAILED', { field: 'bio', max: 1000 });
        await expectProfileUnchanged(request, sEdit, before);
        const okRes = await profileApi.save(request, sEdit, std({ bio: han(1000) }));
        expect(okRes.status).toBe(200);
        const sp1 = await self(request, sEdit);
        expect([...(sp1.bio ?? '')]).toHaveLength(1000);
        return {
          over: errOf(over),
          okStatus: okRes.status,
          bioLength: [...(sp1.bio ?? '')].length
        };
      }
    );

    const sp2BeforePe11 = sp2Calls.length;
    await step(
      'PE-11 自介輸入 50 字後儲存：旁註仍「建議 100–500 字」、儲存成功、無錯誤訊息',
      page,
      async () => {
        await page.reload();
        await expect(nameInput).not.toHaveValue('');
        await bioInput.fill(han(50, '喵'));
        await saveBtn.click();
        await expect(saved).toBeVisible();
        await expect(page.getByTestId('sitter-profile-bio-hint')).toHaveText('建議 100–500 字');
        await expect(page.locator('[data-testid^="sitter-profile-error-"]')).toHaveCount(0);
        await expect(page.getByTestId('sitter-profile-page-error')).toHaveCount(0);
      }
    );
    await apiStep('PE-11 頁面發出的 SP2 200', async () => {
      await expectCalls(sp2Calls, sp2BeforePe11 + 1, 'SP2');
      const call = sp2Calls[sp2BeforePe11];
      expect(call.status).toBe(200);
      return { status: call.status, bio: (call.requestBody as SaveProfileBody).bio };
    });

    await apiStep(
      'PE-12 標籤超長 / 11 個 / 去重前 11 個 / 空白 → 400 field=tags（index 依情境）；檔案不變',
      async () => {
        const before = await self(request, sEdit);
        const eleven = Array.from({ length: 11 }, (_, i) => `標${String.fromCharCode(0x7532 + i)}`);
        const cases: [string, string[], Record<string, unknown>, boolean][] = [
          [
            '(a) 第 4 個中×11',
            ['老貓照護', '餵藥', '怕生貓', han(11)],
            { index: 3, max: 10 },
            true
          ],
          ['(b) 11 個互異', eleven, { max: 10 }, false],
          ['(c) 11 個（第 10、11 相同）', [...eleven.slice(0, 10), eleven[9]], { max: 10 }, false],
          ['(d) 第 2 個空白', ['老貓照護', '   '], { index: 1 }, true]
        ];
        const results: Record<string, unknown> = {};
        for (const [label, tags, payload, hasIndex] of cases) {
          const res = await profileApi.save(request, sEdit, std({ tags }));
          expectApiError(res, 400, 'VALIDATION_FAILED', { field: 'tags', ...payload });
          if (!hasIndex)
            expect(res.error?.payload, `${label} 無 index`).not.toHaveProperty('index');
          results[label] = errOf(res);
        }
        await expectProfileUnchanged(request, sEdit, before);
        return results;
      }
    );

    await apiStep('PE-13 10 個互異、各 10 字的標籤 → 200，順序不變', async () => {
      const tags = [...'甲乙丙丁戊己庚辛壬癸'].map((c) => han(10, c));
      const res = await profileApi.save(request, sEdit, std({ tags }));
      expect(res.status).toBe(200);
      const sp1 = await self(request, sEdit);
      expect(sp1.tags).toEqual(tags);
      return { tags: sp1.tags };
    });

    await apiStep('PE-14 標籤去重：空白 / 大小寫全形合併保留第一個；含 U+200B 不去重', async () => {
      const cases: [string, string[], string[]][] = [
        ['(a)', ['老貓照護', '老貓 照護'], ['老貓照護']],
        ['(b)', ['Cat', 'cat', 'ＣＡＴ'], ['Cat']],
        ['(c)', ['老貓照護', '老貓\u200B照護'], ['老貓照護', '老貓\u200B照護']]
      ];
      const results: Record<string, unknown> = {};
      for (const [label, tags, expected] of cases) {
        const res = await profileApi.save(request, sEdit, std({ tags }));
        expect(res.status, label).toBe(200);
        const sp1 = await self(request, sEdit);
        expect(sp1.tags, label).toEqual(expected);
        results[label] = sp1.tags;
      }
      return results;
    });

    const emojiTags = ['🐱', '🐶', 'C++', 'C'];
    await apiStep('PE-15 標籤 🐱 / 🐶 / C++ / C → 200，4 個都保留、順序不變', async () => {
      const res = await profileApi.save(request, sEdit, std({ tags: emojiTags }));
      expect(res.status).toBe(200);
      const sp1 = await self(request, sEdit);
      expect(sp1.tags).toEqual(emojiTags);
      return { tags: sp1.tags };
    });
    await step('PE-15 匿名預約頁：tag-0~3 依序顯示 4 個標籤', anon, async () => {
      await anon.goto(`/booking/${sEdit.userId}`);
      for (const [n, tag] of emojiTags.entries()) {
        await expect(anon.getByTestId(`public-booking-sitter-tag-${n}`)).toHaveText(tag);
      }
      await expect(anon.getByTestId('public-booking-sitter-tag-4')).toHaveCount(0);
    });

    await apiStep(
      'PE-16 區域不存在 / 31 個 / 去重前 31 / 「台」別名 → 400 field=serviceAreas；檔案不變',
      async () => {
        const before = await self(request, sEdit);
        const cases: [string, { city: string; district: string }[], Record<string, unknown>][] = [
          ['(a) 不存在區', [{ city: '臺北市', district: '不存在區' }], { index: 0 }],
          ['(b) 31 個互異', legalAreas.slice(0, 31), { max: 30 }],
          ['(c) 31 項含 2 項相同', [...legalAreas.slice(0, 30), legalAreas[0]], { max: 30 }],
          ['(d) 台北市', [{ city: '台北市', district: '大安區' }], { index: 0 }]
        ];
        const results: Record<string, unknown> = {};
        for (const [label, serviceAreas, payload] of cases) {
          const res = await profileApi.save(request, sEdit, std({ serviceAreas }));
          expectApiError(res, 400, 'VALIDATION_FAILED', { field: 'serviceAreas', ...payload });
          if (!('index' in payload))
            expect(res.error?.payload, `${label} 無 index`).not.toHaveProperty('index');
          results[label] = errOf(res);
        }
        await expectProfileUnchanged(request, sEdit, before);
        return results;
      }
    );

    await apiStep('PE-17 (a) 30 個合法區域 → 200、長度 30；(b) [] → 200、長度 0', async () => {
      const a = await profileApi.save(
        request,
        sEdit,
        std({ serviceAreas: legalAreas.slice(0, 30) })
      );
      expect(a.status).toBe(200);
      expect((await self(request, sEdit)).serviceAreas).toHaveLength(30);
      const b = await profileApi.save(request, sEdit, std({ serviceAreas: [] }));
      expect(b.status).toBe(200);
      expect((await self(request, sEdit)).serviceAreas).toHaveLength(0);
      return { a: a.status, b: b.status };
    });
    await step('PE-17 (b) 後匿名預約頁不出現服務區域', anon, async () => {
      await anon.goto(`/booking/${sEdit.userId}`);
      await expect(anon.getByTestId('public-booking-sitter-name')).toHaveText('測試保母');
      await expect(anon.getByTestId('public-booking-sitter-areas')).toHaveCount(0);
    });
    await apiStep('PE-17 (c) 兩個相同的（臺北市, 大安區）→ 200、長度 1', async () => {
      const area = { city: '臺北市', district: '大安區' };
      const c = await profileApi.save(request, sEdit, std({ serviceAreas: [area, area] }));
      expect(c.status).toBe(200);
      const sp1 = await self(request, sEdit);
      expect(sp1.serviceAreas).toEqual([area]);
      return { status: c.status, serviceAreas: sp1.serviceAreas };
    });

    await ensureOrderKeyword(request, runId);
    await apiStep(
      `PE-E02 displayName 中×21 且 bio 含「${ORDER_KEYWORD}」→ 400 field=displayName（400 先於 422）`,
      async () => {
        const before = await self(request, sEdit);
        const res = await profileApi.save(
          request,
          sEdit,
          std({ displayName: han(21), bio: `我會${ORDER_KEYWORD}照顧` })
        );
        expectApiError(res, 400, 'VALIDATION_FAILED', { field: 'displayName' });
        await expectProfileUnchanged(request, sEdit, before);
        return errOf(res);
      }
    );
    await page.context().close();
    await anon.context().close();
  });

  test('PE-18 ~ PE-23 頭像上傳：UI 重編碼 JPEG、2 MB 邊界、格式判定、20 MB 上限、前端攔截', async ({
    request,
    browser
  }) => {
    const runId = newRunId();
    const sAv = (
      await provisionProfileSitter(request, {
        runId,
        alias: 's-av',
        setup: editableSitterSetup(),
        profile: S_EDIT_PROFILE,
        publish: true
      })
    ).account;
    const page = await openBrowserAs(browser, sAv);
    const sp3Raw = await trackRawRequests(page, 'POST', SP3_PATH);
    const img = page.getByTestId('sitter-profile-avatar-img');

    await step(
      'PE-18 (1) 開設定頁，以頭像輸入選 jpg500：頭像換成回應的 avatarUrl',
      page,
      async () => {
        await page.goto('/sitter/profile-settings');
        await expect(img).toHaveAttribute('data-default', 'true');
        await page
          .getByTestId('sitter-profile-input-avatar')
          .setInputFiles(profileFixture('jpg500'));
        await expectCalls(sp3Raw, 1, 'SP3');
        const body = await responseBodyOf<SelfProfileView>(sp3Raw[0]);
        await expect(img).toHaveAttribute('src', body.avatarUrl ?? '');
      }
    );
    const uiUrl = await apiStep(
      'PE-18 (1) 頁面發出的 SP3：file part Content-Type image/jpeg、JPEG magic bytes；200、avatarUrl 以 .jpg 結尾',
      async () => {
        const call = sp3Raw[0];
        expect(call.status).toBe(200);
        expect(call.body, 'SP3 request 原文').toBeTruthy();
        const parts = parseMultipart(call.body!, call.contentType ?? '');
        expect(parts.file, '有 file part').toBeTruthy();
        expect(parts.file.contentType).toBe('image/jpeg');
        expect(parts.file.data.subarray(0, 3).equals(JPEG_MAGIC)).toBe(true);
        const body = await responseBodyOf<SelfProfileView>(call);
        expect(body.avatarUrl ?? '').toMatch(/\.jpg$/);
        return {
          filePart: { contentType: parts.file.contentType, bytes: parts.file.data.length },
          avatarUrl: body.avatarUrl ?? ''
        };
      }
    );

    const pe18 = await apiStep(
      'PE-18 (2) API SP3 直送 jpg2097152 → 200、新網址 U1；匿名 GET U1 200 image/jpeg；ST1 恰 1 物件、2,097,152 bytes',
      async () => {
        const res = await profileApi.uploadAvatar(request, sAv, profileFixture('jpg2097152'));
        expect(res.status).toBe(200);
        const u1 = res.body.avatarUrl ?? '';
        expect(u1).not.toBe(uiUrl.avatarUrl);
        expect((await self(request, sAv)).avatarUrl).toBe(u1);
        const got = await fetchSignedUrl(request, u1);
        expect(got.status).toBe(200);
        expect(got.contentType).toBe('image/jpeg');
        const objects = await awaitSingleAvatarObject(request, sAv.userId, u1);
        expect(objects[0].objectKey).toMatch(/\.jpg$/);
        expect(objects[0].contentType).toBe('image/jpeg');
        expect(objects[0].sizeBytes).toBe(2_097_152);
        return { u1, anonGet: { status: got.status, contentType: got.contentType }, objects };
      }
    );

    await apiStep(
      'PE-19 API SP3 jpg2097153 → 422 AVATAR_FILE_TOO_LARGE maxBytes=2097152；avatarUrl 仍 U1、ST1 不變',
      async () => {
        const res = await profileApi.uploadAvatar(request, sAv, profileFixture('jpg2097153'));
        expectApiError(res, 422, 'AVATAR_FILE_TOO_LARGE', { maxBytes: 2097152 });
        expect((await self(request, sAv)).avatarUrl).toBe(pe18.u1);
        expect(await avatarObjects(request, sAv.userId)).toEqual(pe18.objects);
        return errOf(res);
      }
    );

    await apiStep(
      'PE-20 API SP3 html-as-jpg / svg-as-png / webp300 → 三次 422 AVATAR_FILE_TYPE_UNSUPPORTED；U1 不變、ST1 無新物件',
      async () => {
        const results: Record<string, unknown> = {};
        for (const name of ['html-as-jpg', 'svg-as-png', 'webp300'] as const) {
          const res = await profileApi.uploadAvatar(request, sAv, profileFixture(name));
          expectApiError(res, 422, 'AVATAR_FILE_TYPE_UNSUPPORTED');
          results[name] = errOf(res);
        }
        expect((await self(request, sAv)).avatarUrl).toBe(pe18.u1);
        expect(await avatarObjects(request, sAv.userId)).toEqual(pe18.objects);
        return results;
      }
    );

    const u2 = await apiStep(
      'PE-21 API SP3 png-as-jpg（c.jpg、宣告 image/jpeg）→ 200、U2 以 .png 結尾；匿名 GET U2 image/png；ST1 物件 image/png',
      async () => {
        const res = await profileApi.uploadAvatar(request, sAv, profileFixture('png-as-jpg'));
        expect(res.status).toBe(200);
        const url = res.body.avatarUrl ?? '';
        expect(url).not.toBe(pe18.u1);
        expect(url).toMatch(/\.png$/);
        const got = await fetchSignedUrl(request, url);
        expect(got.status).toBe(200);
        expect(got.contentType).toBe('image/png');
        const objects = await avatarObjects(request, sAv.userId);
        const mine = objects.find((o) => url.endsWith(o.objectKey));
        expect(mine?.contentType).toBe('image/png');
        return { u2: url, anonGet: { status: got.status, contentType: got.contentType }, objects };
      }
    );

    await apiStep(
      'PE-22 API SP3 big20m1（20,971,521 bytes）→ 400 VALIDATION_FAILED；仍 U2',
      async () => {
        const res = await profileApi.uploadAvatar(request, sAv, profileFixture('big20m1'));
        expectApiError(res, 400, 'VALIDATION_FAILED');
        expect((await self(request, sAv)).avatarUrl).toBe(u2.u2);
        return errOf(res);
      }
    );

    const sp3Before = sp3Raw.length;
    await step('PE-23 選 jpg3m：「圖片不可超過 2 MB」、頭像不變', page, async () => {
      await page.reload();
      await expect(img).toHaveAttribute('src', u2.u2);
      await page.getByTestId('sitter-profile-input-avatar').setInputFiles(profileFixture('jpg3m'));
      await expect(page.getByTestId('sitter-profile-error-avatar')).toHaveText('圖片不可超過 2 MB');
      await expect(img).toHaveAttribute('src', u2.u2);
    });
    await step(
      'PE-23 選 gif100：「僅支援 JPG / PNG」、頭像不變；兩次皆無 SP3 請求',
      page,
      async () => {
        await page
          .getByTestId('sitter-profile-input-avatar')
          .setInputFiles(profileFixture('gif100'));
        await expect(page.getByTestId('sitter-profile-error-avatar')).toHaveText(
          '僅支援 JPG / PNG'
        );
        await expect(img).toHaveAttribute('src', u2.u2);
        expect(sp3Raw.length, '無 SP3 請求').toBe(sp3Before);
        return { sp3Requests: sp3Raw.length - sp3Before };
      }
    );
    await page.context().close();
  });

  test('PE-24 / PE-25 更換頭像：舊物件刪除、連續兩次上傳最後只剩一個物件', async ({
    request,
    browser
  }) => {
    const runId = newRunId();
    const sAv2 = await provisionProfileSitter(request, {
      runId,
      alias: 's-av2',
      setup: editableSitterSetup(),
      profile: S_EDIT_PROFILE,
      avatar: profileFixture('jpg500'),
      publish: true
    });
    const s = sAv2.account;
    const anon = await anonPage(browser);

    const u2 = await apiStep(
      'PE-24 記錄 U1；API SP3 png300 → 200、U2 ≠ U1；SP1 / 匿名 SP5 皆 U2；ST1 輪詢至只剩 U2 物件',
      async () => {
        const u1 = sAv2.avatarUrl ?? '';
        expect(u1).toBeTruthy();
        const res = await profileApi.uploadAvatar(request, s, profileFixture('png300'));
        expect(res.status).toBe(200);
        const url = res.body.avatarUrl ?? '';
        expect(url).not.toBe(u1);
        expect((await self(request, s)).avatarUrl).toBe(url);
        const sp5 = unwrap(await profileApi.getPublic(request, s.userId), 'SP5');
        expect(sp5.avatarUrl).toBe(url);
        const objects = await awaitSingleAvatarObject(request, s.userId, url);
        return { u1, u2: url, objects };
      }
    );
    await step('PE-24 匿名預約頁：頭像來源 = U2、無 data-default', anon, async () => {
      await anon.goto(`/booking/${s.userId}`);
      const avatar = anon.getByTestId('public-booking-sitter-avatar');
      await expect(avatar).toHaveAttribute('src', u2.u2);
      await expect(avatar).not.toHaveAttribute('data-default', /.*/);
    });

    await apiStep(
      'PE-25 jpg500 連續 SP3 兩次 → 皆 200、U3 ≠ U4；SP1 = U4；ST1 最終只剩 U4 物件',
      async () => {
        const first = await profileApi.uploadAvatar(request, s, profileFixture('jpg500'));
        const second = await profileApi.uploadAvatar(request, s, profileFixture('jpg500'));
        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        const u3 = first.body.avatarUrl ?? '';
        const u4 = second.body.avatarUrl ?? '';
        expect(u3).not.toBe(u4);
        expect((await self(request, s)).avatarUrl).toBe(u4);
        const objects = await awaitSingleAvatarObject(request, s.userId, u4);
        return { u3, u4, objects };
      }
    );
    await anon.context().close();
  });

  test('PE-26 ~ PE-28、PE-E01 訂閱逾期鎖定：三端點 403、判斷順序 400 / 422 先於 403', async ({
    request,
    browser
  }) => {
    const runId = newRunId();
    await ensureOrderKeyword(request, runId);
    const lock = await provisionProfileSitter(request, {
      runId,
      alias: 's-lock',
      setup: editableSitterSetup(),
      profile: S_EDIT_PROFILE,
      avatar: profileFixture('jpg500'),
      publish: true
    });
    const sLock = lock.account;
    await sitterSetup(request, { userId: sLock.userId, subscriptionExpiresAt: daysFromNow(-1) });
    const sNewlock = (
      await provisionProfileSitter(request, {
        runId,
        alias: 's-newlock',
        setup: { subscriptionExpiresAt: daysFromNow(-1) }
      })
    ).account;
    const lockBefore = await self(request, sLock);
    const newlockBefore = await self(request, sNewlock);

    const page = await openBrowserAs(browser, sLock);
    const sp2Calls = trackApiCalls(page, 'PUT', SP1_PATH);
    const sp4Calls = trackApiCalls(page, 'PUT', SP4_PATH);
    const nameInput = page.getByTestId('sitter-profile-input-display-name');
    const toggle = page.getByTestId('sitter-profile-visibility-toggle');

    await step(
      'PE-26 改名「鎖定改名」點儲存：頁面錯誤「帳號目前無法變更公開檔案」',
      page,
      async () => {
        await page.goto('/sitter/profile-settings');
        await expect(nameInput).toHaveValue('小明');
        await nameInput.fill('鎖定改名');
        await page.getByTestId('sitter-profile-btn-save').click();
        await expect(page.getByTestId('sitter-profile-page-error')).toHaveText(MSG_LOCKED);
      }
    );
    await step('PE-26 重新整理：顯示名稱仍為原值', page, async () => {
      await page.reload();
      await expect(nameInput).toHaveValue('小明');
    });
    await apiStep(
      'PE-26 頁面發出的 SP2 恰 1 次 403 SUBSCRIPTION_LOCKED（不自動重試）；檔案不變',
      async () => {
        const [call] = await expectCalls(sp2Calls, 1, 'SP2');
        expect(call.status).toBe(403);
        const body = await responseBodyOf<{ code: string }>(call);
        expect(body.code).toBe('SUBSCRIPTION_LOCKED');
        await expectProfileUnchanged(request, sLock, lockBefore);
        return body;
      }
    );

    await apiStep(
      'PE-27 SP3 jpg500、SP4 HIDDEN 皆 403 SUBSCRIPTION_LOCKED；SP1 200 仍 PUBLIC、仍 U1；ST1 不變',
      async () => {
        const objectsBefore = await avatarObjects(request, sLock.userId);
        const sp3 = await profileApi.uploadAvatar(request, sLock, profileFixture('jpg500'));
        expectApiError(sp3, 403, 'SUBSCRIPTION_LOCKED');
        const sp4 = await profileApi.setVisibility(request, sLock, 'HIDDEN');
        expectApiError(sp4, 403, 'SUBSCRIPTION_LOCKED');
        const sp1 = await expectProfileUnchanged(request, sLock, lockBefore);
        expect(sp1.visibility).toBe('PUBLIC');
        expect(sp1.avatarUrl).toBe(lock.avatarUrl);
        expect(await avatarObjects(request, sLock.userId)).toEqual(objectsBefore);
        return { sp3: errOf(sp3), sp4: errOf(sp4), sp1, objects: objectsBefore };
      }
    );

    await step(
      'PE-28 點切換鈕切隱藏：頁面錯誤「帳號目前無法變更公開檔案」、切換鈕回 PUBLIC',
      page,
      async () => {
        await expect(toggle).toHaveAttribute('data-visibility', 'PUBLIC');
        await toggle.click();
        await expect(page.getByTestId('sitter-profile-page-error')).toHaveText(MSG_LOCKED);
        await expect(toggle).toHaveAttribute('data-visibility', 'PUBLIC');
        await expect(toggle).toHaveAttribute('aria-checked', 'true');
      }
    );
    await apiStep('PE-28 頁面發出的 SP4（HIDDEN）403 SUBSCRIPTION_LOCKED', async () => {
      const [call] = await expectCalls(sp4Calls, 1, 'SP4');
      expect(call.requestBody).toEqual({ visibility: 'HIDDEN' });
      expect(call.status).toBe(403);
      const body = await responseBodyOf<{ code: string }>(call);
      expect(body.code).toBe('SUBSCRIPTION_LOCKED');
      return body;
    });

    await apiStep(
      `PE-E01 鎖定中：(a) 中×21 → 400；(b) 「${ORDER_KEYWORD}」→ 422；(c) html-as-jpg → 422；(d) S-newlock SP4 PUBLIC → 422 PROFILE_INCOMPLETE；檔案不變`,
      async () => {
        const a = await profileApi.save(request, sLock, std({ displayName: han(21) }));
        expectApiError(a, 400, 'VALIDATION_FAILED', { field: 'displayName' });
        const b = await profileApi.save(request, sLock, std({ bio: `提供${ORDER_KEYWORD}服務` }));
        expectApiError(b, 422, 'PROFILE_FORBIDDEN_KEYWORD', {
          field: 'bio',
          keyword: ORDER_KEYWORD
        });
        const c = await profileApi.uploadAvatar(request, sLock, profileFixture('html-as-jpg'));
        expectApiError(c, 422, 'AVATAR_FILE_TYPE_UNSUPPORTED');
        const d = await profileApi.setVisibility(request, sNewlock, 'PUBLIC');
        expectApiError(d, 422, 'PROFILE_INCOMPLETE', { field: 'displayName' });
        await expectProfileUnchanged(request, sLock, lockBefore);
        await expectProfileUnchanged(request, sNewlock, newlockBefore);
        return { a: errOf(a), b: errOf(b), c: errOf(c), d: errOf(d) };
      }
    );
    await page.context().close();
  });

  test('PE-29 停權：SP2 / SP3 / SP4 皆 403、設定不被改寫', async ({ request }) => {
    const runId = newRunId();
    const susp = await provisionProfileSitter(request, {
      runId,
      alias: 's-susp',
      setup: editableSitterSetup(),
      profile: S_EDIT_PROFILE,
      avatar: profileFixture('jpg500'),
      publish: true
    });
    const sSusp = susp.account;
    await sitterSetup(request, { userId: sSusp.userId, suspended: true });
    await apiStep(
      'PE-29 SP2 停權改名、SP3 jpg500、SP4 HIDDEN 皆 403 SUBSCRIPTION_LOCKED；SP1 200 仍 PUBLIC；檔案、ST1 不變',
      async () => {
        const before = await self(request, sSusp);
        const objectsBefore = await avatarObjects(request, sSusp.userId);
        const sp2 = await profileApi.save(request, sSusp, std({ displayName: '停權改名' }));
        expectApiError(sp2, 403, 'SUBSCRIPTION_LOCKED');
        const sp3 = await profileApi.uploadAvatar(request, sSusp, profileFixture('jpg500'));
        expectApiError(sp3, 403, 'SUBSCRIPTION_LOCKED');
        const sp4 = await profileApi.setVisibility(request, sSusp, 'HIDDEN');
        expectApiError(sp4, 403, 'SUBSCRIPTION_LOCKED');
        const sp1 = await expectProfileUnchanged(request, sSusp, before);
        expect(sp1.visibility).toBe('PUBLIC');
        expect(await avatarObjects(request, sSusp.userId)).toEqual(objectsBefore);
        return { sp2: errOf(sp2), sp3: errOf(sp3), sp4: errOf(sp4), sp1 };
      }
    );
  });

  test('PE-30 KYC 審核中可編輯，但對外 NOT_VERIFIED', async ({ request }) => {
    const runId = newRunId();
    const sPending = (
      await provisionProfileSitter(request, {
        runId,
        alias: 's-pending',
        setup: { ...editableSitterSetup(), kycStatus: 'PENDING_REVIEW' },
        profile: S_EDIT_PROFILE
      })
    ).account;
    await apiStep(
      'PE-30 SP2「審核中改名」、SP3 jpg500、SP4 PUBLIC 皆 200；SP1 已改名且 PUBLIC；匿名 SP5 NOT_VERIFIED 不含檔案',
      async () => {
        const sp2 = await profileApi.save(request, sPending, std({ displayName: '審核中改名' }));
        expect(sp2.status).toBe(200);
        const sp3 = await profileApi.uploadAvatar(request, sPending, profileFixture('jpg500'));
        expect(sp3.status).toBe(200);
        const sp4 = await profileApi.setVisibility(request, sPending, 'PUBLIC');
        expect(sp4.status).toBe(200);
        const sp1 = await self(request, sPending);
        expect(sp1.displayName).toBe('審核中改名');
        expect(sp1.visibility).toBe('PUBLIC');
        const sp5 = await profileApi.getPublic(request, sPending.userId);
        expect(sp5.status).toBe(200);
        expectRestrictedProfile(sp5.body, 'NOT_VERIFIED');
        expect(sp5.raw).not.toContain('審核中改名');
        return { statuses: [sp2.status, sp3.status, sp4.status], sp1, sp5: sp5.body };
      }
    );
  });

  test('PE-31 ~ PE-34、PE-E03、PE-E04 權限：非保母 403、匿名 401、無保母 profile 404', async ({
    request
  }) => {
    const runId = newRunId();
    const ownerX = await provisionAndLogin(request, {
      alias: 'owner-x',
      roles: ['OWNER'],
      displayName: '飼主X',
      runId
    });
    await ownerSetup(request, {
      userId: ownerX.userId,
      pets: [{ key: 'cat', name: '小橘', type: 'CAT' }]
    });
    const admin = await provisionAndLogin(request, {
      alias: 'pe-admin-role',
      roles: ['ADMIN'],
      displayName: 'PE權限管理員',
      runId
    });
    const u = await provisionDualRoleU(request, runId);
    const sNoprof = await provisionAndLogin(request, {
      alias: 's-noprof',
      roles: ['SITTER'],
      displayName: '無檔案保母',
      runId,
      sitterProfile: false
    });

    /** SP1、SP2（標準檔案）、SP3（jpg500）、SP4 PUBLIC */
    const fourEndpoints = async (a: TestAccount | undefined) => ({
      SP1: await profileApi.getSelf(request, a),
      SP2: await profileApi.save(request, a, STANDARD_PROFILE),
      SP3: await profileApi.uploadAvatar(request, a, profileFixture('jpg500')),
      SP4: await profileApi.setVisibility(request, a, 'PUBLIC')
    });

    await apiStep('PE-31 owner-X、admin 各呼叫 SP1~SP4 → 8 次皆 403 ROLE_MISMATCH', async () => {
      const results: Record<string, unknown> = {};
      for (const [who, a] of [
        ['owner-X', ownerX],
        ['admin', admin]
      ] as const) {
        for (const [ep, res] of Object.entries(await fourEndpoints(a))) {
          expectApiError(res, 403, 'ROLE_MISMATCH');
          results[`${who} ${ep}`] = errOf(res);
        }
      }
      return results;
    });

    await apiStep(
      'PE-32 U 的 OWNER token 呼叫 SP1~SP4 → 4 次 403 ROLE_MISMATCH；U 的 SITTER token SP1 檔案不變',
      async () => {
        const before = await self(request, u.sitter);
        const results: Record<string, unknown> = {};
        for (const [ep, res] of Object.entries(await fourEndpoints(u.owner))) {
          expectApiError(res, 403, 'ROLE_MISMATCH');
          results[ep] = errOf(res);
        }
        const sp1 = await expectProfileUnchanged(request, u.sitter, before);
        expect(sp1.displayName).toBe('雙角色保母');
        return { results, sp1 };
      }
    );

    await apiStep('PE-33 不帶 Authorization 呼叫 SP1~SP4 → 4 次 401 UNAUTHENTICATED', async () => {
      const results: Record<string, unknown> = {};
      for (const [ep, res] of Object.entries(await fourEndpoints(undefined))) {
        expectApiError(res, 401, 'UNAUTHENTICATED');
        results[ep] = errOf(res);
      }
      return results;
    });

    await apiStep(
      'PE-34 S-noprof：SP1、SP2、SP4、SP3、SP1 → 5 次 404 NOT_FOUND（未自動建立）；匿名 SP5 → 404',
      async () => {
        const calls: [string, ApiResult][] = [
          ['SP1', await profileApi.getSelf(request, sNoprof)],
          ['SP2', await profileApi.save(request, sNoprof, STANDARD_PROFILE)],
          ['SP4', await profileApi.setVisibility(request, sNoprof, 'PUBLIC')],
          ['SP3', await profileApi.uploadAvatar(request, sNoprof, profileFixture('jpg500'))],
          ['SP1 再一次', await profileApi.getSelf(request, sNoprof)],
          ['匿名 SP5', await profileApi.getPublic(request, sNoprof.userId)]
        ];
        const results: Record<string, unknown> = {};
        for (const [label, res] of calls) {
          expectApiError(res, 404, 'NOT_FOUND');
          results[label] = errOf(res);
        }
        return results;
      }
    );

    await apiStep(
      'PE-E03 S-noprof SP2 displayName=null → 404 NOT_FOUND（404 先於 400）',
      async () => {
        const res = await profileApi.save(request, sNoprof, {
          ...STANDARD_PROFILE,
          displayName: null
        });
        expectApiError(res, 404, 'NOT_FOUND');
        return errOf(res);
      }
    );
    await apiStep(
      'PE-E04 owner-X SP2 displayName=null → 403 ROLE_MISMATCH（先於 400）',
      async () => {
        const res = await profileApi.save(request, ownerX, {
          ...STANDARD_PROFILE,
          displayName: null
        });
        expectApiError(res, 403, 'ROLE_MISMATCH');
        return errOf(res);
      }
    );
  });

  test('PE-35 ~ PE-37 公開 / 隱藏切換：儲存不自動公開、切換即時反映對外', async ({
    request,
    browser
  }) => {
    const runId = newRunId();
    const sVis = (
      await provisionProfileSitter(request, {
        runId,
        alias: 's-vis',
        setup: { ...editableSitterSetup(), gatekeeper: { globalWhitelist: [] } }
      })
    ).account;
    const page = await openBrowserAs(browser, sVis);
    const sp2Calls = trackApiCalls(page, 'PUT', SP1_PATH);
    const sp4Calls = trackApiCalls(page, 'PUT', SP4_PATH);
    const toggle = page.getByTestId('sitter-profile-visibility-toggle');
    const hint = page.getByTestId('sitter-profile-hidden-hint');

    await step('PE-35 填「阿香」並儲存：隱藏提示仍在', page, async () => {
      await page.goto('/sitter/profile-settings');
      await expect(hint).toHaveText(MSG_HIDDEN);
      await page.getByTestId('sitter-profile-input-display-name').fill('阿香');
      await page.getByTestId('sitter-profile-btn-save').click();
      await expect(page.getByRole('status').filter({ hasText: '已儲存' })).toBeVisible();
      await expect(hint).toHaveText(MSG_HIDDEN);
      await expect(toggle).toHaveAttribute('data-visibility', 'HIDDEN');
    });
    await step('PE-35 點切換鈕切公開：提示消失、切換鈕 PUBLIC', page, async () => {
      await toggle.click();
      await expect(toggle).toHaveAttribute('data-visibility', 'PUBLIC');
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await expect(hint).toHaveCount(0);
    });
    await apiStep(
      'PE-35 頁面 SP2 200、SP4（PUBLIC）200；SP1 PUBLIC；匿名 SP5 BOOKABLE、displayName=阿香',
      async () => {
        const [sp2] = await expectCalls(sp2Calls, 1, 'SP2');
        expect(sp2.status).toBe(200);
        const [sp4] = await expectCalls(sp4Calls, 1, 'SP4');
        expect(sp4.requestBody).toEqual({ visibility: 'PUBLIC' });
        expect(sp4.status).toBe(200);
        expect((await self(request, sVis)).visibility).toBe('PUBLIC');
        const sp5 = unwrap(await profileApi.getPublic(request, sVis.userId), 'SP5');
        expect(sp5.bookability).toBe('BOOKABLE');
        expect(sp5.displayName).toBe('阿香');
        return { sp2: sp2.status, sp4: sp4.status, sp5 };
      }
    );

    await step('PE-36 點切換鈕切隱藏：隱藏提示再次出現、切換鈕 HIDDEN', page, async () => {
      await toggle.click();
      await expect(toggle).toHaveAttribute('data-visibility', 'HIDDEN');
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      await expect(hint).toHaveText(MSG_HIDDEN);
    });
    await apiStep('PE-36 頁面 SP4（HIDDEN）200；匿名 SP5 UNAVAILABLE、不含檔案', async () => {
      await expectCalls(sp4Calls, 2, 'SP4');
      expect(sp4Calls[1].requestBody).toEqual({ visibility: 'HIDDEN' });
      expect(sp4Calls[1].status).toBe(200);
      const sp5 = await profileApi.getPublic(request, sVis.userId);
      expect(sp5.status).toBe(200);
      expectRestrictedProfile(sp5.body, 'UNAVAILABLE');
      expect(sp5.raw).not.toContain('阿香');
      return { sp4: sp4Calls[1].status, sp5: sp5.body };
    });

    await apiStep(
      'PE-37 SP4 HIDDEN 再送一次、PUBLIC 連送兩次 → 皆 200，visibility 依序',
      async () => {
        const results: string[] = [];
        for (const v of ['HIDDEN', 'PUBLIC', 'PUBLIC'] as const) {
          const res = await profileApi.setVisibility(request, sVis, v);
          expect(res.status).toBe(200);
          expect(res.body.visibility).toBe(v);
          results.push(res.body.visibility);
        }
        return results;
      }
    );
    await page.context().close();
  });

  test('PE-38 ~ PE-40 隱藏只擋新預約：既有待評估訂單仍可報價', async ({ request }) => {
    const runId = newRunId();
    const ho = await provisionProfileSitter(request, {
      runId,
      alias: 's-ho',
      setup: {
        ...editableSitterSetup(),
        payoutAccount: DEFAULT_PAYOUT_ACCOUNT,
        plans: [P1_PLAN]
      },
      profile: S_EDIT_PROFILE,
      publish: true
    });
    const sHo = ho.account;
    const p1 = ho.plans.p1;
    const owners: { account: TestAccount; catId: string }[] = [];
    for (const alias of ['owner-h', 'owner-x']) {
      const account = await provisionAndLogin(request, {
        alias,
        roles: ['OWNER'],
        displayName: `飼主${alias}`,
        runId
      });
      const set = await ownerSetup(request, {
        userId: account.userId,
        pets: [{ key: 'cat', name: '小橘', type: 'CAT' }]
      });
      owners.push({ account, catId: set.pets.cat });
    }
    const [ownerH, ownerX] = owners;
    const ctx = unwrap(
      await orderApi.getBookingContext(request, sHo.userId, ownerH.account),
      'E31'
    );
    const d4 = addDaysYmd(taipeiDate(ctx.serverTime), 4);
    const bookBody = (catId: string) => ({
      sitterId: sHo.userId,
      groups: [{ planId: p1, dates: [d4], dailyCount: 1, petIds: [catId] }],
      expectedAmount: P1_PLAN.unitPrice ?? 500
    });

    const created = await apiStep(
      'PE-38 owner-H E1 建單（P1、D+4、每日 1 次、貓 1 隻）→ 201 PENDING；S-ho SP4 HIDDEN → 200',
      async () => {
        const e1 = await orderApi.createOrder(request, ownerH.account, bookBody(ownerH.catId));
        expect(e1.status).toBe(201);
        expect(e1.body.status).toBe('PENDING');
        const sp4 = await profileApi.setVisibility(request, sHo, 'HIDDEN');
        expect(sp4.status).toBe(200);
        return { e1: e1.body, sp4: sp4.body.visibility };
      }
    );

    await apiStep('PE-39 S-ho 對該訂單 E6 原價報價 → 成功；E2 status=PENDING_PAYMENT', async () => {
      await awaitOrderStatus(request, sHo, created.e1.orderId, ['PENDING']);
      const e6 = await orderApi.quoteOrder(request, sHo, created.e1.orderId, {
        expectedAmount: created.e1.baseAmount
      });
      expect(e6.ok, `E6 ${e6.status} ${e6.error?.code ?? ''}`).toBe(true);
      const detail = await awaitOrderStatus(request, sHo, created.e1.orderId, ['PENDING_PAYMENT']);
      return { e6Status: e6.status, e2Status: detail.status };
    });

    await apiStep(
      'PE-40 owner-X E1 → 403 SITTER_NOT_BOOKABLE reason=UNAVAILABLE；E31 UNAVAILABLE',
      async () => {
        const e1 = await orderApi.createOrder(request, ownerX.account, bookBody(ownerX.catId));
        expectApiError(e1, 403, 'SITTER_NOT_BOOKABLE', { reason: 'UNAVAILABLE' });
        const e31 = unwrap(
          await orderApi.getBookingContext(request, sHo.userId, ownerX.account),
          'E31'
        );
        expect(e31.bookability).toBe('UNAVAILABLE');
        return { e1: errOf(e1), e31: e31.bookability };
      }
    );
  });
});
