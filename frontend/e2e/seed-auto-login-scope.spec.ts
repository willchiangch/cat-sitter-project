import { test, expect, type Page } from '@playwright/test';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockSessionApis } from './support/mockSession';
import { apiPath, mockApi, ok } from './support/mockApi';
import { buildBookingContext, buildLedger, taipeiMonth } from './support/orderFixtures';

/**
 * 迴歸 (Backlog 第 2 批 C1 / 驗收 X2)：Demo 種子帳號自動登入只能在明確的 Demo 模式下發生。
 * 過去 RoleContext 只排除 /login、/register、/forgot-password、/reset-password，匿名訪客開保母公開頁、
 * 或直接開受保護頁面（通知信連結、/booking/{id}）都會在背景以 sitter@test.com 登入。
 * 規則見 src/contexts/seedAutoLogin.ts。
 *
 * SD-ORDER §9.1（使用者 2026-11-22 同意）：`/booking/{sitterId}` 改為匿名可開的公開預約頁（未登入不導去登入、
 * 送出時才導向登入）；保母公開檔案頁「立即預約」對匿名訪客直接導向預約頁，不再先導註冊。
 */
const sitterId = '3d498178-14c0-4376-b81e-7fb02e615dda';

function countSeedLogins(page: Page) {
  const counter = { count: 0 };
  page.on('request', (req) => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/auth/login') {
      counter.count++;
    }
  });
  return counter;
}

async function mockPublicProfile(page: Page) {
  const authHeaders: (string | undefined)[] = [];
  await page.route(`**/api/sitter/profile/${sitterId}`, async (route) => {
    authHeaders.push(route.request().headers()['authorization']);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        gated: false,
        sitterId,
        displayName: '公開頁測試保母',
        avatarUrl: '',
        bio: '匿名視角測試',
        tags: [],
        serviceAreas: [],
        isOpen: true
      })
    });
  });
  await page.route(`**/api/sitters/${sitterId}/plans`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] })
    });
  });
  return authHeaders;
}

/** 匿名預約頁會打的 E31（記錄 Authorization，匿名時必須不帶） */
async function mockBookingContext(page: Page) {
  const authHeaders: (string | undefined)[] = [];
  await mockApi(page, 'GET', apiPath.bookingContext(sitterId), (req) => {
    authHeaders.push(req.headers()['authorization']);
    return ok(buildBookingContext({ sitterId }));
  });
  return authHeaders;
}

test.describe('Demo 種子帳號自動登入範圍 (C1 / X2 迴歸)', () => {
  // N9：用了 mockSessionApis 的測試，漏 mock 的 /api 請求會被 catch-all 攔下回 501 並在這裡變紅
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('匿名訪客開保母公開頁：不送出任何登入請求，公開頁 API 不帶 token', async ({ page }) => {
    const logins = countSeedLogins(page);
    const authHeaders = await mockPublicProfile(page);
    const bookingAuth = await mockBookingContext(page);

    await step('匿名開 /sitter/{id}/profile', page, async () => {
      await page.goto(`/sitter/${sitterId}/profile`);
      await expect(page.getByTestId('public-profile-display-name')).toHaveText('公開頁測試保母');
      // RoleProvider 的自動登入 effect 在掛載當下就會發出請求，畫面渲染完成時若有登入一定已經送出
      expect(logins.count).toBe(0);
      expect(authHeaders.length).toBeGreaterThan(0);
      expect(authHeaders.every((h) => h === undefined)).toBe(true);
      expect(await page.evaluate(() => localStorage.getItem('accessToken'))).toBeNull();
    });

    await step(
      '點立即預約：直接進入匿名預約頁（不導註冊、不登入），E31 不帶 token',
      page,
      async () => {
        await page.getByTestId('public-profile-book-now-btn').click();
        await expect(page).toHaveURL(new RegExp(`/booking/${sitterId}$`));
        await expect(page.getByTestId('public-booking-login-hint')).toBeVisible();
        expect(logins.count).toBe(0);
        expect(bookingAuth.length).toBeGreaterThan(0);
        expect(bookingAuth.every((h) => h === undefined)).toBe(true);
        expect(await page.evaluate(() => localStorage.getItem('accessToken'))).toBeNull();
      }
    );
  });

  test('匿名訪客開登入/註冊/忘記密碼頁：不送出任何登入請求', async ({ page }) => {
    const logins = countSeedLogins(page);

    for (const path of ['/login', '/register', '/forgot-password']) {
      await step(`匿名開 ${path}`, page, async () => {
        await page.goto(path);
        await expect(page.getByRole('heading').first()).toBeVisible();
        expect(logins.count).toBe(0);
      });
    }
  });

  test('匿名訪客直接開受保護頁面：不自動登入，導去登入頁並帶 redirect 回原頁', async ({ page }) => {
    const logins = countSeedLogins(page);

    const path = '/owner/orders/a1023000-0000-0000-0000-000000000000';
    await step(`匿名開 ${path}`, page, async () => {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`/login\\?redirect=${encodeURIComponent(path)}$`));
      await expect(page.getByTestId('login-email-input')).toBeVisible();
      expect(logins.count).toBe(0);
      expect(await page.evaluate(() => localStorage.getItem('accessToken'))).toBeNull();
    });
  });

  test('匿名訪客直接開 /booking/{id}：公開預約頁照常顯示、不導去登入、不自動登入（SD-ORDER §9.1）', async ({
    page
  }) => {
    const logins = countSeedLogins(page);
    await mockSessionApis(page);
    await mockPublicProfile(page);
    const bookingAuth = await mockBookingContext(page);

    await step(
      `匿名開 /booking/${sitterId}：停在預約頁、顯示登入提示、E31 不帶 token`,
      page,
      async () => {
        await page.goto(`/booking/${sitterId}`);
        await expect(page).toHaveURL(new RegExp(`/booking/${sitterId}$`));
        await expect(page.getByTestId('public-booking-login-hint')).toHaveText(
          '送出前需先登入，登入後會回到此頁並保留已選內容'
        );
        await expect(page.getByTestId('login-email-input')).toHaveCount(0);
        expect(logins.count).toBe(0);
        expect(bookingAuth.every((h) => h === undefined)).toBe(true);
        expect(await page.evaluate(() => localStorage.getItem('accessToken'))).toBeNull();
      }
    );
  });

  test('Demo 入口 /demo 仍會以種子帳號自動登入；進入 Demo 模式後深連結沿用，公開頁仍不登入', async ({
    page
  }) => {
    const logins = countSeedLogins(page);
    await page.route('**/api/auth/login', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ accessToken: 'mock-seed-token', refreshToken: 'mock-seed-refresh' })
      });
    });
    const authHeaders = await mockPublicProfile(page);
    // 驗收 R3：登入後頁面的 API 全 mock（header 通知 / KYC + 帳務），否則假 token 打到後端 401 → refresh 失敗 →
    // token 被清，截圖是「載入失敗」反而像 session 失效。不用 mockDemoSession：本測試要從非 Demo 狀態開始
    await mockSessionApis(page);
    const month = taipeiMonth(new Date().toISOString());
    await mockApi(page, 'GET', apiPath.ledger(), (_req, url) =>
      ok(
        buildLedger({
          month: url.searchParams.get('month') ?? month,
          serverMonth: month,
          totalIncome: 2400,
          orders: [
            {
              orderId: 'a1023000-0000-0000-0000-0000000000e1',
              status: 'COMPLETED',
              ownerDisplayName: 'Demo 測試飼主',
              firstServiceDate: `${month}-01`,
              lastServiceDate: `${month}-02`,
              terminalAt: `${month}-03T02:00:00Z`,
              netPaid: 2400
            }
          ]
        })
      )
    );

    await step('開 /demo：送出種子登入，authMode=seed', page, async () => {
      await page.goto('/demo');
      await expect.poll(() => logins.count).toBeGreaterThan(0);
      await expect.poll(() => page.evaluate(() => localStorage.getItem('authMode'))).toBe('seed');
    });

    await step('Demo 模式中直接開受保護頁面：沿用種子 session（重新登入）', page, async () => {
      const before = logins.count;
      await page.goto('/sitter/ledger');
      await expect.poll(() => logins.count).toBeGreaterThan(before);
      await expect(page).toHaveURL(/\/sitter\/ledger$/);
      // 帳務內容真的以種子 session 渲染出來，且頁面穩定後 token 仍在（沒有被 401 → refresh 清掉）
      await expect(page.getByTestId('sitter-ledger-total-income')).toHaveText('$ 2,400');
      await expect(page.getByText('Demo 測試飼主')).toBeVisible();
      await expect(page.getByText('載入失敗，請稍後再試')).toHaveCount(0);
      expect(await page.evaluate(() => localStorage.getItem('accessToken'))).toBe(
        'mock-seed-token'
      );
    });

    await step('Demo 模式中開保母公開頁：仍不送登入請求', page, async () => {
      const before = logins.count;
      await page.goto(`/sitter/${sitterId}/profile`);
      await expect(page.getByTestId('public-profile-display-name')).toHaveText('公開頁測試保母');
      expect(logins.count).toBe(before);
      expect(authHeaders.length).toBeGreaterThan(0);
    });
  });

  test('種子自動登入具冪等性：StrictMode 下只送一次；共用種子帳號撞 409 時重送，不會被導去 /login (D4 迴歸)', async ({
    page
  }) => {
    const logins = countSeedLogins(page);
    let served = 0;
    // 第一次回 409（模擬別的分頁/平行 worker 同時登入同一個種子帳號撞樂觀鎖），之後才成功
    await page.route('**/api/auth/login', async (route) => {
      served++;
      if (served === 1) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            message: '內容已被更新，請重新整理後再試',
            error: 'MSG_DATA_CONCURRENCY_CONFLICT'
          })
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ accessToken: 'mock-seed-token', refreshToken: 'mock-seed-refresh' })
      });
    });

    // 登入後頁面打的 API 一律 mock：假 token 打到真後端會 401 → refresh 失敗 → axios 清掉 token
    await page.route('**/api/notifications/unread-count**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":0}' })
    );
    await page.route(/\/api\/notifications(\?.*)?$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: { content: [], page: 0, size: 10, totalElements: 0, totalPages: 0 }
        })
      })
    );
    await page.route('**/api/sitter/kyc/status', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { kycStatus: 'VERIFIED', rejectReason: '', submittedAt: '' } })
      })
    );

    await step('開 /demo：第一次 409、重送成功，停在 Demo 首頁', page, async () => {
      await page.goto('/demo');
      await expect(page.getByText('當前角色:')).toBeVisible();
      await expect(page).toHaveURL(/\/demo$/);
      expect(await page.evaluate(() => localStorage.getItem('accessToken'))).toBe(
        'mock-seed-token'
      );
      // dev StrictMode 的 effect 雙呼叫已去重：只有「409 那一次 + 重送一次」，不是兩組並發
      expect(logins.count).toBe(2);
    });
  });
});
