import { test, expect, type Page } from '@playwright/test';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession, serveFixtureImage } from './support/mockSession';
import { contrastOf, expectStandardPageInset } from './support/layout';

/**
 * Backlog 第 3 批 U1：AdminKycDetail 在 390px 的 AppShell 裡溢出，證件照/自拍被裁掉，管理員看不到要審的照片。
 * 2026-12-10 起詳情頁改以 sitterId 定位（`/admin/kyc/sitters/:sitterId`，K4–K8，SD-TRUST §9.1），審核與停權合併。
 */
const recordId = 'b1000000-0000-0000-0000-00000000c0de';
const sitterId = 'b2000000-0000-0000-0000-00000000c0de';
const FRONT_URL = 'https://storage.googleapis.com/kyc/id-front.jpg?X-Goog-Signature=mock';
const SELFIE_URL = 'https://storage.googleapis.com/kyc/selfie.jpg?X-Goog-Signature=mock';

/** K4：狀態可由呼叫端改變（模擬核准後重抓） */
async function mockKycDetail(page: Page, state: { kycStatus: string; recordStatus: string }) {
  await mockDemoSession(page, 'admin');
  await page.route(`**/api/admin/kyc/sitters/${sitterId}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sitterId,
        fullName: 'KYC 版面測試保母',
        email: 'kyc-layout@example.test',
        kycStatus: state.kycStatus,
        latestRecord: {
          recordId,
          status: state.recordStatus,
          submittedAt: '2026-10-24T00:00:00Z',
          files: {
            idCardFront: { url: FRONT_URL, contentType: 'image/jpeg' },
            selfie: { url: SELFIE_URL, contentType: 'image/jpeg' }
          },
          filesUrlExpiresAt: '2026-10-24T00:05:00Z'
        }
      })
    })
  );
  await serveFixtureImage(page, FRONT_URL, 'kyc-id-front.jpg');
  await serveFixtureImage(page, SELFIE_URL, 'kyc-selfie.jpg');
}

test.describe('管理端 KYC 審核詳情 (U1/U2)', () => {
  // N9：漏 mock 的 /api 請求會被 catch-all 攔下回 501，這裡讓它變紅而不是靜默打到正式站
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('U1：證件照與自拍完整顯示在 AppShell 可視範圍內，不被裁切', async ({ page }) => {
    await mockKycDetail(page, { kycStatus: 'PENDING_REVIEW', recordStatus: 'PENDING' });

    await step('開保母認證詳情頁', page, async () => {
      await page.goto(`/admin/kyc/sitters/${sitterId}`);
      await expect(page.getByTestId('admin-kyc-sitter-full-name')).toHaveText('KYC 版面測試保母');
    });

    await step('兩張照片都已載入，寬度足夠、完全落在 <main> 的左右邊界內', page, async () => {
      const main = await page.locator('main').boundingBox();
      expect(main).not.toBeNull();
      for (const testId of [
        'admin-kyc-sitter-image-id-card-front',
        'admin-kyc-sitter-image-selfie'
      ]) {
        const img = page.getByTestId(testId);
        await expect(img).toBeVisible();
        await expect
          .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
          .toBe(true);
        const box = await img.boundingBox();
        expect(box, testId).not.toBeNull();
        // 390px 行動版內容寬約 294px：照片至少 250px 寬才看得清楚
        expect(box!.width, `${testId} 寬度`).toBeGreaterThan(250);
        expect(box!.x, `${testId} 左緣`).toBeGreaterThanOrEqual(main!.x);
        expect(box!.x + box!.width, `${testId} 右緣`).toBeLessThanOrEqual(main!.x + main!.width);
      }
      // 審核按鈕也要在可視寬度內
      const approve = await page.getByTestId('admin-kyc-sitter-btn-approve').boundingBox();
      expect(approve!.x + approve!.width).toBeLessThanOrEqual(main!.x + main!.width);
      // 驗收 N17：頁面容器維持標準內距，照片靠縮小證件卡自身內距保持 > 250px
      await expectStandardPageInset(page, 'KYC 審核詳情頁');
    });
  });

  test('U2：核准送出中按鈕鎖住，成功後徽章即為「已認證」、留在詳情頁', async ({ page }) => {
    const state = { kycStatus: 'PENDING_REVIEW', recordStatus: 'PENDING' };
    await mockKycDetail(page, state);
    const approvals: (string | null)[] = [];
    let release: () => void = () => {};
    const released = new Promise<void>((r) => (release = r));
    await page.route(`**/api/admin/kyc/records/${recordId}/approve`, async (route) => {
      approvals.push(route.request().postData());
      await released;
      state.kycStatus = 'VERIFIED';
      state.recordStatus = 'APPROVED';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ sitterId, recordId, kycStatus: 'VERIFIED' })
      });
    });

    await step('開詳情頁：徽章為審核中', page, async () => {
      await page.goto(`/admin/kyc/sitters/${sitterId}`);
      await expect(page.getByTestId('admin-kyc-sitter-status-badge')).toHaveText('審核中');
      // fix-batch12 U7：過去淺藍字配淺藍底（#60a5fa，約 2:1）
      const c = await contrastOf(page.getByTestId('admin-kyc-sitter-status-badge'));
      expect(c.ratio, `審核中徽章 ${c.color} on ${c.backgroundColor}`).toBeGreaterThanOrEqual(4.5);
    });

    await step('點核准：送出中兩顆審核按鈕都停用且看得出停用（N2）', page, async () => {
      await page.getByTestId('admin-kyc-sitter-btn-approve').click();
      const approveBtn = page.getByTestId('admin-kyc-sitter-btn-approve');
      await expect(approveBtn).toBeDisabled();
      await expect(approveBtn).toHaveCSS('opacity', '0.45');
      await expect(approveBtn).toHaveCSS('cursor', 'not-allowed');
      const rejectBtn = page.getByTestId('admin-kyc-sitter-btn-reject');
      await expect(rejectBtn).toBeDisabled();
      await expect(rejectBtn).toHaveCSS('cursor', 'not-allowed');
      release();
    });

    await step('核准完成：徽章「已認證」、審核區消失、仍在詳情頁', page, async () => {
      const badge = page.getByTestId('admin-kyc-sitter-status-badge');
      await expect(badge).toHaveText('已認證');
      // fix-batch12 U7：已通過徽章過去 #34d399 約 1.6:1
      const c = await contrastOf(badge);
      expect(c.ratio, `已認證徽章 ${c.color} on ${c.backgroundColor}`).toBeGreaterThanOrEqual(4.5);
      await expect(page.getByTestId('admin-kyc-sitter-btn-approve')).toHaveCount(0);
      await expect(page.getByTestId('admin-kyc-sitter-btn-suspend')).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/admin/kyc/sitters/${sitterId}$`));
      // K5 無 body、恰 1 次（SD-TRUST §6.3）
      expect(approvals).toEqual([null]);
    });
  });
});
