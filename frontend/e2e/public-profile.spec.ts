import { test, expect, type Locator, type Page } from '@playwright/test';
import type { SelfProfileView } from '../src/api/publicProfileApi';
import { step } from './support/evidence';
import {
  assertNoUnmockedApi,
  mockDemoSession,
  mockSessionApis,
  serveFixtureImage
} from './support/mockSession';
import {
  apiPath,
  buildSitterPublicProfile,
  errorReply,
  mockApi,
  ok,
  orderBusyReply,
  type MockCalls
} from './support/mockApi';
import { buildBookingContext } from './support/orderFixtures';
import { profileFixture } from './support/imageFixtures';

/**
 * TS-018 §2.4（PM-01~PM-09）：真後端造不出的回應（SP3 503 / 500、SP2 409 `ORDER_BUSY`、欄位錯誤渲染位置）
 * 與預約頁自介 Text Clamp（5 行）。SP1 / SP6 / K9 一律 mock（K9 由 AppHeader 每頁呼叫），
 * 預約頁 PM-08 / PM-09 為匿名（mockSessionApis），mock SP5 與 E31 皆 BOOKABLE。
 */

const SITTER_ID = 'a0000018-0000-4000-8000-0000000018ed';
const AVATAR_URL = `https://storage.googleapis.com/e2e-avatars/avatars/${SITTER_ID}/original.jpg`;
const STORAGE_MSG = '檔案服務暫時無法使用，請稍後再試';

/** PM-01~PM-07 的 SP1：S-edit 形狀、PUBLIC、有頭像 */
const SELF: SelfProfileView = {
  sitterId: SITTER_ID,
  visibility: 'PUBLIC',
  displayName: '小明',
  avatarUrl: AVATAR_URL,
  bio: '初始自介',
  tags: ['老貓照護', '餵藥'],
  serviceAreas: [{ city: '臺北市', district: '大安區' }]
};

const SERVICE_AREAS = {
  version: '2014-12-25',
  cities: [
    { city: '臺北市', districts: ['大安區', '中正區'] },
    { city: '新北市', districts: ['板橋區'] }
  ]
};

/** 保母端設定頁：SP1、SP6、K9 */
async function mockSettingsPage(page: Page, self: SelfProfileView = SELF) {
  await mockDemoSession(page, 'sitter');
  await mockApi(page, 'GET', '/api/sitter/kyc/summary', ok({ kycStatus: 'VERIFIED' }));
  await mockApi(page, 'GET', '/api/sitter/profile', ok(self));
  await mockApi(page, 'GET', '/api/service-areas', ok(SERVICE_AREAS));
  await serveFixtureImage(page, AVATAR_URL, 'kyc-selfie.jpg');
}

async function openSettings(page: Page) {
  await page.goto('/sitter/profile-settings');
  await expect(page.getByTestId('sitter-profile-input-display-name')).toHaveValue(
    SELF.displayName ?? ''
  );
  await expect(page.getByTestId('sitter-profile-avatar-img')).toHaveAttribute('src', AVATAR_URL);
}

const pickAvatar = (page: Page) =>
  page.getByTestId('sitter-profile-input-avatar').setInputFiles(profileFixture('jpg500'));

/** 自介容器的行數：全部行 / 落在容器可視範圍內的行（Text Clamp 截掉的行仍有版面位置，但在容器下緣之外） */
async function bioLines(bio: Locator): Promise<{ total: number; visible: number }> {
  return bio.evaluate((el) => {
    const bottoms: number[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of Array.from(range.getClientRects())) {
        if (r.width > 0 && !bottoms.some((b) => Math.abs(b - r.bottom) <= 2))
          bottoms.push(r.bottom);
      }
    }
    const boxBottom = el.getBoundingClientRect().bottom;
    return { total: bottoms.length, visible: bottoms.filter((b) => b <= boxBottom + 1).length };
  });
}

test.afterEach(({ page }) => assertNoUnmockedApi(page));

test.describe('TS-018 §2.4 公開檔案設定頁：真後端造不出的回應', () => {
  test('PM-01 SP3 503 STORAGE_UNAVAILABLE：頭像錯誤文案、頭像不變、SP3 恰 1 次', async ({
    page
  }) => {
    await mockSettingsPage(page);
    const sp3 = await mockApi(
      page,
      'POST',
      '/api/sitter/profile/avatar',
      errorReply(503, 'STORAGE_UNAVAILABLE')
    );
    await step('PM-01 開設定頁', page, () => openSettings(page));
    await step(
      'PM-01 選 jpg500：sitter-profile-error-avatar「檔案服務暫時無法使用，請稍後再試」、頭像仍為原頭像',
      page,
      async () => {
        await pickAvatar(page);
        await expect(page.getByTestId('sitter-profile-error-avatar')).toHaveText(STORAGE_MSG);
        await expect(page.getByTestId('sitter-profile-avatar-img')).toHaveAttribute(
          'src',
          AVATAR_URL
        );
        expect(sp3, 'SP3 恰 1 次').toHaveLength(1);
        return { sp3Calls: sp3.length, status: sp3[0].status };
      }
    );
  });

  test('PM-02 SP3 500 INTERNAL_ERROR：頭像錯誤文案、頭像不變', async ({ page }) => {
    await mockSettingsPage(page);
    const sp3 = await mockApi(
      page,
      'POST',
      '/api/sitter/profile/avatar',
      errorReply(500, 'INTERNAL_ERROR')
    );
    await step('PM-02 開設定頁', page, () => openSettings(page));
    await step(
      'PM-02 選 jpg500：sitter-profile-error-avatar「檔案服務暫時無法使用，請稍後再試」、頭像不變',
      page,
      async () => {
        await pickAvatar(page);
        await expect(page.getByTestId('sitter-profile-error-avatar')).toHaveText(STORAGE_MSG);
        await expect(page.getByTestId('sitter-profile-avatar-img')).toHaveAttribute(
          'src',
          AVATAR_URL
        );
        expect(sp3).toHaveLength(1);
      }
    );
  });

  test('PM-03 SP3 依序 422 AVATAR_FILE_TYPE_UNSUPPORTED / AVATAR_FILE_TOO_LARGE：頭像錯誤文案', async ({
    page
  }) => {
    await mockSettingsPage(page);
    const sp3 = await mockApi(page, 'POST', '/api/sitter/profile/avatar', [
      errorReply(422, 'AVATAR_FILE_TYPE_UNSUPPORTED'),
      errorReply(422, 'AVATAR_FILE_TOO_LARGE', { maxBytes: 2097152 })
    ]);
    const error = page.getByTestId('sitter-profile-error-avatar');
    await step('PM-03 開設定頁', page, () => openSettings(page));
    await step('PM-03 第一次選 jpg500 → 422 格式：「僅支援 JPG / PNG」', page, async () => {
      await pickAvatar(page);
      await expect(error).toHaveText('僅支援 JPG / PNG');
      expect(sp3).toHaveLength(1);
    });
    await step('PM-03 第二次選 jpg500 → 422 大小：「圖片不可超過 2 MB」', page, async () => {
      await pickAvatar(page);
      await expect.poll(() => sp3.length).toBe(2);
      await expect(error).toHaveText('圖片不可超過 2 MB');
    });
  });

  test('PM-04 SP2 持續 409 ORDER_BUSY（Retry-After: 1）：自動重試一次後顯示「資料已變更，請重新載入」', async ({
    page
  }) => {
    await mockSettingsPage(page);
    const sp2: MockCalls = await mockApi(page, 'PUT', '/api/sitter/profile', orderBusyReply());
    await step('PM-04 開設定頁', page, () => openSettings(page));
    await step(
      'PM-04 點儲存：sitter-profile-page-error「資料已變更，請重新載入」；SP2 恰 2 次且 body 相同',
      page,
      async () => {
        await page.getByTestId('sitter-profile-btn-save').click();
        await expect(page.getByTestId('sitter-profile-page-error')).toHaveText(
          '資料已變更，請重新載入'
        );
        expect(sp2, 'SP2 恰 2 次（前端依 Retry-After 自動重試一次）').toHaveLength(2);
        expect(sp2[1].body).toEqual(sp2[0].body);
        return sp2.map((c) => ({ status: c.status, body: c.body }));
      }
    );
  });

  test('PM-05 SP2 400 欄位錯誤：tags index=3 渲染在第 4 列內；serviceAreas 無 index 顯示「最多 30 個服務區域」', async ({
    page
  }) => {
    await mockSettingsPage(page, { ...SELF, tags: ['老貓照護', '餵藥', '怕生貓', '剪指甲'] });
    const sp2 = await mockApi(page, 'PUT', '/api/sitter/profile', [
      errorReply(400, 'VALIDATION_FAILED', { field: 'tags', index: 3, max: 10 }),
      errorReply(400, 'VALIDATION_FAILED', { field: 'serviceAreas', max: 30 })
    ]);
    const save = page.getByTestId('sitter-profile-btn-save');
    await step('PM-05 開設定頁：已有 4 個標籤', page, async () => {
      await openSettings(page);
      await expect(page.getByTestId('sitter-profile-tag-3')).toContainText('剪指甲');
    });
    await step(
      'PM-05 第一次儲存：sitter-profile-tag-3 列內 sitter-profile-error-tags「標籤最多 10 字」',
      page,
      async () => {
        await save.click();
        await expect(
          page.getByTestId('sitter-profile-tag-3').getByTestId('sitter-profile-error-tags')
        ).toHaveText('標籤最多 10 字');
        await expect(page.getByTestId('sitter-profile-error-tags')).toHaveCount(1);
        expect(sp2).toHaveLength(1);
      }
    );
    await step(
      'PM-05 第二次儲存：sitter-profile-error-serviceAreas「最多 30 個服務區域」',
      page,
      async () => {
        await save.click();
        await expect(page.getByTestId('sitter-profile-error-serviceAreas')).toHaveText(
          '最多 30 個服務區域'
        );
        await expect(
          page.getByTestId('sitter-profile-area-0').getByTestId('sitter-profile-error-serviceAreas')
        ).toHaveCount(0);
        expect(sp2).toHaveLength(2);
      }
    );
  });

  test('PM-06 SP2 403 ROLE_MISMATCH：頁面層「請切換至保母身分」', async ({ page }) => {
    await mockSettingsPage(page);
    await mockApi(page, 'PUT', '/api/sitter/profile', errorReply(403, 'ROLE_MISMATCH'));
    await step('PM-06 開設定頁', page, () => openSettings(page));
    await step('PM-06 點儲存：sitter-profile-page-error「請切換至保母身分」', page, async () => {
      await page.getByTestId('sitter-profile-btn-save').click();
      await expect(page.getByTestId('sitter-profile-page-error')).toHaveText('請切換至保母身分');
    });
  });

  test('PM-06 SP1 404 NOT_FOUND：頁面層「找不到保母資料」', async ({ page }) => {
    await mockSettingsPage(page);
    // 後註冊者優先：覆蓋 SP1
    await mockApi(page, 'GET', '/api/sitter/profile', errorReply(404, 'NOT_FOUND'));
    await step(
      'PM-06 開設定頁：SP1 404 → sitter-profile-page-error「找不到保母資料」',
      page,
      async () => {
        await page.goto('/sitter/profile-settings');
        await expect(page.getByTestId('sitter-profile-page-error')).toHaveText('找不到保母資料');
        await expect(page.getByTestId('sitter-profile-input-display-name')).toHaveCount(0);
      }
    );
  });

  test('PM-07 SP2 422 PROFILE_FORBIDDEN_KEYWORD tags index=1：錯誤渲染在第 2 列內', async ({
    page
  }) => {
    await mockSettingsPage(page);
    await mockApi(
      page,
      'PUT',
      '/api/sitter/profile',
      errorReply(422, 'PROFILE_FORBIDDEN_KEYWORD', { field: 'tags', index: 1, keyword: '皮下' })
    );
    await step('PM-07 開設定頁', page, () => openSettings(page));
    await step(
      'PM-07 點儲存：sitter-profile-tag-1 列內 sitter-profile-error-tags「內容含有禁止輸入之文字：皮下」',
      page,
      async () => {
        await page.getByTestId('sitter-profile-btn-save').click();
        await expect(
          page.getByTestId('sitter-profile-tag-1').getByTestId('sitter-profile-error-tags')
        ).toHaveText('內容含有禁止輸入之文字：皮下');
        await expect(page.getByTestId('sitter-profile-error-tags')).toHaveCount(1);
      }
    );
  });
});

test.describe('TS-018 §2.4 預約頁自介 Text Clamp（5 行）', () => {
  const LINES = [
    '第一行貓咪',
    '第二行貓咪',
    '第三行貓咪',
    '第四行貓咪',
    '第五行貓咪',
    '第六行貓咪'
  ];

  async function openBooking(page: Page, bio: string) {
    await mockSessionApis(page);
    await mockApi(
      page,
      'GET',
      apiPath.sitterPublicProfile(SITTER_ID),
      ok(
        buildSitterPublicProfile(SITTER_ID, 'BOOKABLE', {
          displayName: '公開保母',
          bio,
          tags: ['老貓照護'],
          serviceAreas: [{ city: '臺北市', district: '大安區' }]
        })
      )
    );
    await mockApi(
      page,
      'GET',
      apiPath.bookingContext(SITTER_ID),
      ok(buildBookingContext({ sitterId: SITTER_ID, bookability: 'BOOKABLE' }))
    );
    await page.goto(`/booking/${SITTER_ID}`);
    await expect(page.getByTestId('public-booking-sitter-name')).toHaveText('公開保母');
  }

  test('PM-08 自介 6 行：收合顯示前 5 行與「顯示更多」，展開 6 行「隱藏內容」，再收合', async ({
    page
  }) => {
    const bio = page.getByTestId('public-booking-sitter-bio');
    const toggle = page.getByTestId('public-booking-sitter-bio-toggle');
    await step(
      'PM-08 開 /booking/{sitterId}：只顯示前 5 行、切換鈕「顯示更多」aria-expanded=false',
      page,
      async () => {
        await openBooking(page, LINES.join('\n'));
        await expect(toggle).toHaveText('顯示更多');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        const lines = await bioLines(bio);
        expect(lines.total, '自介共 6 行（無自動折行）').toBe(6);
        expect(lines.visible, '收合時可見 5 行').toBe(5);
        return lines;
      }
    );
    await step(
      'PM-08 點切換鈕：完整 6 行、切換鈕「隱藏內容」aria-expanded=true',
      page,
      async () => {
        await toggle.click();
        await expect(toggle).toHaveText('隱藏內容');
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        const lines = await bioLines(bio);
        expect(lines.visible).toBe(6);
        return lines;
      }
    );
    await step('PM-08 再點一次：回到收合 5 行、「顯示更多」', page, async () => {
      await toggle.click();
      await expect(toggle).toHaveText('顯示更多');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      const lines = await bioLines(bio);
      expect(lines.visible).toBe(5);
      return lines;
    });
  });

  test('PM-09 自介恰 5 行：完整顯示、不出現切換鈕', async ({ page }) => {
    const bio = page.getByTestId('public-booking-sitter-bio');
    await step(
      'PM-09 開 /booking/{sitterId}：5 行全部可見、無 public-booking-sitter-bio-toggle',
      page,
      async () => {
        await openBooking(page, LINES.slice(0, 5).join('\n'));
        await expect(bio).toBeVisible();
        await expect(page.getByTestId('public-booking-sitter-bio-toggle')).toHaveCount(0);
        const lines = await bioLines(bio);
        expect(lines).toEqual({ total: 5, visible: 5 });
        return lines;
      }
    );
  });
});
