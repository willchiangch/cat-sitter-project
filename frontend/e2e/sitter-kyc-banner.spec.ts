import path from 'path';
import { fileURLToPath } from 'url';
import { test, expect } from '@playwright/test';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession, serveFixtureImage } from './support/mockSession';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'journeys/fixtures');

/**
 * Backlog 第 3 批 U3：保母送出 KYC 後頁面徽章已是「審核中」，AppHeader 的橫幅卻還掛著送出前抓的
 * 「尚未完成實名認證」。2026-12-10 起橫幅讀 K9、頁面讀 K2（SD-TRUST §9.1），送出成功後兩者一起失效重抓。
 */
test.describe('保母 KYC 頁橫幅依 kycStatus 顯示 (U3)', () => {
  // N9：漏 mock 的 /api 請求會被 catch-all 攔下回 501，這裡讓它變紅而不是靜默打到正式站
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('送出 KYC 後，頁面徽章與頂部橫幅同時變成審核中', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    let kycStatus = 'UNVERIFIED';
    const mediaUrl = 'https://storage.googleapis.com/kyc/sitter-media.jpg?X-Goog-Signature=mock';
    // K9（橫幅）與 K2（頁面）同一份狀態（SD-TRUST §10.3）
    await page.route('**/api/sitter/kyc/summary', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ kycStatus })
      })
    );
    await page.route('**/api/sitter/kyc/me', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          kycStatus === 'UNVERIFIED'
            ? { kycStatus }
            : {
                kycStatus,
                latestRecord: {
                  recordId: 'r-1',
                  status: 'PENDING',
                  submittedAt: '2026-10-24T00:00:00Z',
                  files: {
                    idCardFront: { url: mediaUrl, contentType: 'image/jpeg' },
                    selfie: { url: mediaUrl, contentType: 'image/jpeg' }
                  },
                  filesUrlExpiresAt: '2026-10-24T00:05:00Z'
                }
              }
        )
      })
    );
    await page.route('**/api/sitter/kyc/submissions', async (route) => {
      kycStatus = 'PENDING_REVIEW';
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          recordId: 'r-1',
          kycStatus: 'PENDING_REVIEW',
          submittedAt: '2026-10-24T00:00:00Z'
        })
      });
    });
    await serveFixtureImage(page, mediaUrl, 'kyc-selfie.jpg');

    const badge = page.getByTestId('sitter-kyc-status-badge');
    const banner = page.getByTestId('sitter-kyc-banner');

    await step('未認證：徽章「未認證」、橫幅提示尚未完成認證', page, async () => {
      await page.goto('/sitter/kyc');
      await expect(badge).toHaveText('未認證');
      await expect(banner).toHaveText('尚未完成實名認證，完成後才能接受預約');
    });

    await step('送出 KYC：徽章與橫幅都變成審核中，不再提示尚未完成認證', page, async () => {
      await page
        .getByTestId('sitter-kyc-input-id-card-front')
        .setInputFiles(path.join(FIXTURES, 'kyc-id-front.jpg'));
      await page
        .getByTestId('sitter-kyc-input-selfie')
        .setInputFiles(path.join(FIXTURES, 'kyc-selfie.jpg'));
      await page.getByTestId('sitter-kyc-btn-submit').click();
      await expect(badge).toHaveText('審核中');
      await expect(banner).toHaveText('資料審核中，審核結果將以通知告知');
      await expect(page.getByTestId('sitter-kyc-form')).toHaveCount(0);
      await expect(page).toHaveURL(/\/sitter\/kyc$/);
    });
  });

  test('KYC 狀態 API 失敗時不顯示橫幅（不再一律當成未認證）', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await page.route('**/api/sitter/kyc/summary', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'INTERNAL_ERROR', message: 'boom' })
      })
    );
    await step('開 Demo 首頁：沒有 KYC 橫幅', page, async () => {
      const statusRes = page.waitForResponse((r) => r.url().includes('/api/sitter/kyc/summary'));
      await page.goto('/demo');
      expect((await statusRes).status()).toBe(500);
      await expect(page.getByText('當前角色:')).toContainText('貓咪保母');
      await expect(page.getByTestId('sitter-kyc-banner')).toHaveCount(0);
    });
  });
});
