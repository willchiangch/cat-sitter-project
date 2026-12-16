import path from 'path';
import { fileURLToPath } from 'url';
import { expect, type Page } from '@playwright/test';

export interface MockSession {
  /** 沒有被任何 page.route 接手、落到 context 層 catch-all 的 /api/** 請求（`METHOD /path?query`） */
  unmockedApi: string[];
  /**
   * 斷言本測試沒有漏 mock 的 API。每支用 mockDemoSession 的 spec 都必須呼叫（e2e:lint 檢查），
   * 建議放 test.afterEach 或每個 test 結尾。
   */
  assertNoUnmockedApi: () => void;
}

const UNMOCKED_STATUS = 501;

/** NA4 預設：無未讀、無另一角色（SD-NOTIFY §6.3；守衛不提示、徽章與圓點不顯示） */
export const EMPTY_UNREAD_COUNT = {
  unreadCount: 0,
  otherRoleHasUnread: false,
  otherRoleAvailable: false
};

/** NA1 預設：無平台、無群組（第一層顯示「目前沒有通知」） */
export const EMPTY_NOTIFICATION_GROUPS = { content: [], page: 0, size: 20, totalElements: 0 };
const sessions = new WeakMap<Page, MockSession>();

/**
 * 給 `test.afterEach(({ page }) => assertNoUnmockedApi(page))` 用：該 page 沒呼叫過 mockSessionApis /
 * mockDemoSession 就略過。e2e:lint 規定：用到這兩者的 spec 必須呼叫 assertNoUnmockedApi。
 */
export function assertNoUnmockedApi(page: Page) {
  sessions.get(page)?.assertNoUnmockedApi();
}

/**
 * 已登入頁面共用的 API mock + 漏 mock 偵測，不動 localStorage、不攔 login（給自己控制登入流程的 spec 用，
 * 例如 seed-auto-login-scope 要從匿名狀態開始數 login 次數）。一般 spec 請用 {@link mockDemoSession}。
 *
 * 攔截每頁都會打的通知未讀數（NA4）/ KYC 狀態 API 與通知中心第一層（NA1），避免假 token 打到真後端 401 → refresh 失敗 → token 被清掉。
 * 頁面本身的 API 由各 spec 自己 mock。
 *
 * 漏 mock 偵測（驗收 N9）：CI 的 mock spec 是對正式站跑的，過去漏 mock 的 API 會帶假 token 打到正式後端，
 * 401 → /api/auth/refresh 401/400 → token 被清，畫面變錯誤頁卻沒有任何斷言失敗。現在：
 * - context 層註冊 `/api/` catch-all（page.route 一律優先於 context.route，不管註冊順序），
 *   沒被 page.route 接手的請求一律回 501 `E2E_UNMOCKED_API`、記進 unmockedApi，不會送到任何後端
 * - `/api/auth/refresh` 也攔下回 401 `E2E_MOCK_REFRESH` 並記錄：mock spec 走到 refresh 代表有 API 回了 401，
 *   需要測 refresh 行為的 spec 請自行 page.route 覆蓋（後註冊者優先）
 * - assertNoUnmockedApi() 斷言兩者皆為空
 */
export async function mockSessionApis(page: Page): Promise<MockSession> {
  const unmockedApi: string[] = [];
  const describe = (url: string, method: string) => {
    const u = new URL(url);
    return `${method} ${u.pathname}${u.search}`;
  };
  // 用 pathname 判斷：regex /\/api\// 會誤攔 vite dev server 的 /src/api/*.ts 模組
  await page.context().route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => {
      const req = route.request();
      const what = describe(req.url(), req.method());
      unmockedApi.push(what);
      return route.fulfill({
        status: UNMOCKED_STATUS,
        contentType: 'application/json',
        // 新錯誤格式（SD-GLOBAL-SPEC §2.6）：前端 getApiError 讀 code
        body: JSON.stringify({ code: 'E2E_UNMOCKED_API', message: `mock spec 未 mock：${what}` })
      });
    }
  );
  // 簽名網址（憑證 E13、日誌媒體 F13 GET、直傳 F17 PUT）指向 storage.googleapis.com，不在 /api 範圍內：
  // 沒被 page.route（serveFixtureImage / mockProofUrl / mockCareLogUpload）接手的一律 404 並記錄，不打真 GCS
  await page.context().route(
    (url) => url.hostname === 'storage.googleapis.com',
    (route) => {
      const req = route.request();
      unmockedApi.push(
        `${req.method()} ${new URL(req.url()).origin}${new URL(req.url()).pathname}`
      );
      return route.fulfill({ status: 404, body: '' });
    }
  );
  await page.route('**/api/auth/refresh', (route) => {
    unmockedApi.push(describe(route.request().url(), route.request().method()));
    return route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'E2E_MOCK_REFRESH',
        message: 'mock spec 走到 refresh：有 API 回了 401，請檢查 mock'
      })
    });
  });
  // 通知（SD-NOTIFY §6.3）：底部導覽徽章 / 角色守衛每頁打 NA4；通知中心第一層 NA1 預設空清單。
  // 各 spec 需要別的值時用 mockApi 再 route（後註冊者優先）
  await page.route('**/api/notifications/unread-count**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(EMPTY_UNREAD_COUNT)
    })
  );
  await page.route(
    (url) => url.pathname === '/api/notifications/groups',
    (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(EMPTY_NOTIFICATION_GROUPS)
          })
        : route.fallback()
  );
  // 保母角色 AppHeader 會查 K9 認證摘要（橫幅，SD-TRUST §9.1）；各 spec 需要別的狀態時自行再 route（後註冊者優先）。
  // 開 /sitter/kyc 的 spec 須同時 mock K2 `/api/sitter/kyc/me`，兩者狀態一致（SD-TRUST §10.3）
  await page.route('**/api/sitter/kyc/summary', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ kycStatus: 'VERIFIED' })
    })
  );
  const session: MockSession = {
    unmockedApi,
    assertNoUnmockedApi: () =>
      expect(
        unmockedApi,
        '以下 /api 或 GCS 簽名網址請求沒有被 mock（catch-all 回 501 / 404）'
      ).toEqual([])
  };
  sessions.set(page, session);
  return session;
}

/**
 * mock E2E 共用：以 Demo 模式 (authMode=seed) 進站，種子登入回假 token，其餘同 {@link mockSessionApis}
 * （header API mock + 漏 mock 偵測）。
 */
export async function mockDemoSession(
  page: Page,
  role: 'sitter' | 'client' | 'admin'
): Promise<MockSession> {
  await page.addInitScript((r) => {
    if (!localStorage.getItem('authMode')) {
      localStorage.setItem('authMode', 'seed');
      localStorage.setItem('userRole', r);
    }
  }, role);
  await page.route('**/api/auth/login', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ accessToken: `mock-${role}-token`, refreshToken: 'mock-refresh' })
    })
  );
  return mockSessionApis(page);
}

/*
 * 訂單 / 行程頁面的 mock（舊 mockOwnerOrderDetail / mockOwnerOrderList 依舊契約，已移除）：
 * 回應樣板見 ./orderFixtures.ts（buildOrderDetail、buildVisitList…），路由見 ./mockApi.ts
 * （mockOrderDetail、mockOrderList、mockVisits、mockCareLogUpload…）。導頁後的落地頁一樣要 mock，
 * 並在截圖前斷言業務內容（例如 order-status-badge）已渲染（SD-FRONTEND-SPEC §4.1）。
 */

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '../journeys/fixtures');

/** 把一個假的簽名網址接到本機 fixture 圖片（GCS 簽名網址的替身） */
export async function serveFixtureImage(page: Page, url: string, fixture: string) {
  await page.route(url, (route) =>
    route.fulfill({ status: 200, contentType: 'image/jpeg', path: path.join(FIXTURES, fixture) })
  );
}

/**
 * mock 登入回應用的「可解碼、未簽名」JWT（`header.payload.sig`，base64url）。
 * 前端只解 payload 的 role claim（manualRoleSwitch.ts 的 ROLE_CLAIM_TO_APP_ROLE），不驗簽。
 * 過去 mock 回 `accessToken: 'fake'`，解不出 role，畫面靠 RoleContext 預設值（保母）而測不到角色有沒有生效（驗收 A1）。
 */
export function unsignedJwt(claims: Record<string, unknown>): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.e2e-unsigned`;
}
