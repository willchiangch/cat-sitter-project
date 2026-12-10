import path from 'path';
import { fileURLToPath } from 'url';
import { test, expect } from '@playwright/test';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession, serveFixtureImage } from './support/mockSession';
import { mockApi, ok, type MockCalls } from './support/mockApi';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'journeys/fixtures');
const SITTER_ID = '3d498178-14c0-4376-b81e-7fb02e615dda';
const AVATAR_URL = `https://storage.googleapis.com/avatars/${SITTER_ID}/new-upload.jpg`;

/**
 * 審查修正（SD-SUPPLY §9.2）：`/sitter/profile-settings` 的表單只在首次載入與 SP2 儲存成功時由伺服器資料同步。
 * 過去 SP3（換頭像）/ SP4（公開切換）的回應寫回 query 快取後整個表單被重設，未儲存的自介等內容消失。
 */
const SAVED = {
  sitterId: SITTER_ID,
  visibility: 'HIDDEN',
  displayName: '已存名稱',
  bio: '已存自介',
  tags: ['老貓照護'],
  serviceAreas: [{ city: '臺北市', district: '大安區' }]
};

test.describe('保母公開檔案設定：換頭像 / 切換公開不蓋掉未儲存內容', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('輸入自介與名稱 → 上傳頭像 → 切公開：未儲存內容仍在、頭像與開關更新', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', '/api/sitter/profile', ok(SAVED));
    await mockApi(
      page,
      'GET',
      '/api/service-areas',
      ok({ version: '2014-12-25', cities: [{ city: '臺北市', districts: ['大安區'] }] })
    );
    // SP3 / SP4 回應同 SP1：伺服器上仍是「已存」內容（未儲存的編輯不在伺服器）
    const sp3: MockCalls = await mockApi(
      page,
      'POST',
      '/api/sitter/profile/avatar',
      ok({ ...SAVED, avatarUrl: AVATAR_URL })
    );
    const sp4: MockCalls = await mockApi(
      page,
      'PUT',
      '/api/sitter/profile/visibility',
      ok({ ...SAVED, avatarUrl: AVATAR_URL, visibility: 'PUBLIC' })
    );
    await serveFixtureImage(page, AVATAR_URL, 'kyc-selfie.jpg');

    const bio = page.getByTestId('sitter-profile-input-bio');
    const name = page.getByTestId('sitter-profile-input-display-name');

    await step('開設定頁後修改自介與名稱（不儲存）', page, async () => {
      await page.goto('/sitter/profile-settings');
      await expect(bio).toHaveValue('已存自介');
      await bio.fill('尚未儲存的新自介');
      await name.fill('尚未儲存的新名稱');
    });

    await step('上傳頭像：頭像換新，自介與名稱維持未儲存的內容', page, async () => {
      await page
        .getByTestId('sitter-profile-input-avatar')
        .setInputFiles(path.join(FIXTURES, 'kyc-selfie.jpg'));
      await expect(page.getByTestId('sitter-profile-avatar-img')).toHaveAttribute(
        'src',
        AVATAR_URL
      );
      expect(sp3).toHaveLength(1);
      await expect(bio).toHaveValue('尚未儲存的新自介');
      await expect(name).toHaveValue('尚未儲存的新名稱');
    });

    await step('切公開：開關為 PUBLIC，自介與名稱仍是未儲存的內容', page, async () => {
      await page.getByTestId('sitter-profile-visibility-toggle').click();
      await expect(page.getByTestId('sitter-profile-visibility-toggle')).toHaveAttribute(
        'data-visibility',
        'PUBLIC'
      );
      expect(sp4).toHaveLength(1);
      await expect(bio).toHaveValue('尚未儲存的新自介');
      await expect(name).toHaveValue('尚未儲存的新名稱');
    });
  });
});
