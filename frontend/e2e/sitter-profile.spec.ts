import { test, expect, type Page } from '@playwright/test';
import type {
  PublicProfileResponse,
  UpdatePublicProfileRequest
} from '../src/api/publicProfileApi';
import { step, apiStep } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import { apiPath, errorReply, mockApi, ok, type MockCalls } from './support/mockApi';
import { buildBookingContext, buildBookingPlan } from './support/orderFixtures';

/**
 * TS-018 保母公開檔案與敏感詞（mock）。
 * 過去本檔不 mock 任何 API、以 Demo 種子帳號打真後端（CI 時即正式站），且預約頁仍斷言舊版
 * 「下一步」按鈕；ORDER 重建後預約頁改由 E31 booking-context 決定可預約狀態（SD-ORDER §6.3 E31：
 * 隱藏的保母回 `bookability=UNAVAILABLE`、不回方案），頁首卡片仍讀公開檔案 API（gated 時後端回
 * `displayName=保母休息中`）。本檔改為全 mock，後端的敏感詞攔截 / gated 判斷由
 * SitterPublicProfileControllerTest、BookingContextIntegrationTest 負責。
 */
const SITTER_ID = '3d498178-14c0-4376-b81e-7fb02e615dda';
const PROFILE_PATH = `/api/sitter/profile/${SITTER_ID}`;
const KEYWORD = '買賣9527';
const NAME = '愛貓阿香保母';
const BIO = '提供十年專業貓咪照顧，細心又貼心。';

interface ProfileState {
  profile: PublicProfileResponse;
}

/** 公開檔案 GET / PUT：PUT 成功時寫回狀態並遞增 version；名稱或簡介含敏感詞時回 400（同後端訊息） */
async function mockProfileApis(
  page: Page,
  state: ProfileState,
  forbidden: () => string[]
): Promise<MockCalls> {
  await mockApi(page, 'GET', PROFILE_PATH, () => ok(state.profile));
  return mockApi(page, 'PUT', '/api/sitter/profile', (req) => {
    const body = req.postDataJSON() as UpdatePublicProfileRequest;
    if (forbidden().some((k) => body.displayName.includes(k) || body.bio.includes(k))) {
      return errorReply(400, 'MSG_DATA_INVALID_INPUT', undefined, {
        message: '內容包含敏感詞彙'
      });
    }
    state.profile = {
      ...state.profile,
      displayName: body.displayName,
      bio: body.bio,
      tags: body.tags,
      serviceAreas: body.serviceAreas,
      isVisible: body.isVisible,
      version: (state.profile.version ?? 0) + 1
    };
    return ok({ status: 'SUCCESS' });
  });
}

const initialProfile = (): PublicProfileResponse => ({
  gated: false,
  sitterId: SITTER_ID,
  displayName: '阿香',
  avatarUrl: '',
  bio: '',
  tags: [],
  serviceAreas: [],
  isOpen: true,
  kycStatus: 'VERIFIED',
  isVisible: true,
  version: 1
});

test.afterEach(({ page }) => assertNoUnmockedApi(page));

test.describe('TS-018 保母公開檔案與敏感詞', () => {
  test('TS-018-04 / 08：儲存公開檔案、管理員新增敏感詞後含敏感詞的暱稱被擋，預約頁顯示已存檔內容', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const state: ProfileState = { profile: initialProfile() };
    const keywords: string[] = [];
    const put = await mockProfileApis(page, state, () => keywords);

    await step('保母填寫暱稱、簡介、標籤、服務區域並儲存', page, async () => {
      await page.goto('/sitter/profile-settings');
      await expect(page.getByTestId('sitter-profile-input-display-name')).toHaveValue('阿香');
      await page.getByTestId('sitter-profile-input-display-name').fill(NAME);
      await page.getByTestId('sitter-profile-input-bio').fill(BIO);
      await page.getByTestId('sitter-profile-input-tag').fill('有耐性');
      await page.getByTestId('sitter-profile-btn-add-tag').click();
      await expect(page.getByTestId('sitter-profile-input-tag')).toHaveValue('');
      await page.getByTestId('sitter-profile-input-city').fill('台北市');
      await page.getByTestId('sitter-profile-input-district').fill('大安區');
      await page.getByTestId('sitter-profile-btn-add-area').click();
      await expect(page.getByTestId('sitter-profile-input-city')).toHaveValue('');
      await page.getByTestId('sitter-profile-btn-save').click();
      await expect(page.getByTestId('sitter-profile-message')).toHaveText(/公開檔案儲存成功/);
    });

    await apiStep('PUT /api/sitter/profile 帶齊表單內容與目前 version', async () => {
      expect(put).toHaveLength(1);
      expect(put[0].body).toEqual({
        displayName: NAME,
        bio: BIO,
        isVisible: true,
        tags: ['有耐性'],
        serviceAreas: [{ city: '台北市', district: '大安區' }],
        version: 1
      });
      return put[0].body;
    });

    // 管理員新增敏感詞（TS-018 步驟 8）
    const add = await mockApi(page, 'POST', '/api/admin/forbidden-keywords', (req) => {
      const { keyword } = req.postDataJSON() as { keyword: string };
      keywords.push(keyword);
      return ok({
        id: 'kw-1',
        keyword,
        createdBy: 'admin',
        createdAt: '2026-12-01T02:00:00Z'
      });
    });
    await mockApi(page, 'GET', '/api/admin/forbidden-keywords', () =>
      ok({
        content: keywords.map((k, i) => ({
          id: `kw-${i + 1}`,
          keyword: k,
          createdBy: 'admin',
          createdAt: '2026-12-01T02:00:00Z'
        })),
        totalElements: keywords.length,
        totalPages: 1,
        size: 10,
        number: 0
      })
    );

    await step('TS-018-08 切換為管理員，新增敏感詞顯示新增成功', page, async () => {
      await page.getByText('返回 Demo 首頁').click();
      await page.getByRole('button', { name: '切換為管理員' }).click();
      await expect(page.getByText('當前角色: 系統管理員')).toBeVisible();
      await page.getByTestId('btn-go-admin-keywords').click();
      await page.getByTestId('admin-keyword-input-add').fill(KEYWORD);
      await page.getByTestId('admin-keyword-btn-add').click();
      await expect(page.getByTestId('admin-keyword-message')).toHaveText(
        `成功新增敏感詞: "${KEYWORD}"`
      );
      expect(add.map((c) => c.body)).toEqual([{ keyword: KEYWORD }]);
    });

    await step(
      'TS-018-04 切回保母，暱稱含敏感詞儲存被擋，提示「內容包含敏感詞彙」',
      page,
      async () => {
        await page.getByText('返回 Demo 首頁').click();
        await page.getByRole('button', { name: '切換為保母' }).click();
        await expect(page.getByText('當前角色: 貓咪保母')).toBeVisible();
        await page.getByTestId('btn-go-sitter-profile-settings').click();
        await expect(page.getByTestId('sitter-profile-input-display-name')).toHaveValue(NAME);
        await page.getByTestId('sitter-profile-input-display-name').fill(`貓咪${KEYWORD}阿香`);
        await page.getByTestId('sitter-profile-btn-save').click();
        await expect(page.getByTestId('sitter-profile-message')).toHaveText('內容包含敏感詞彙');
        expect(state.profile.displayName).toBe(NAME);
      }
    );

    await step('恢復正常暱稱後儲存成功', page, async () => {
      await page.getByTestId('sitter-profile-input-display-name').fill(NAME);
      await page.getByTestId('sitter-profile-btn-save').click();
      await expect(page.getByTestId('sitter-profile-message')).toHaveText(/公開檔案儲存成功/);
      expect(put).toHaveLength(3);
      expect(put[2].status).toBe(200);
    });

    await mockApi(
      page,
      'GET',
      apiPath.bookingContext(SITTER_ID),
      ok(
        buildBookingContext({
          sitterId: SITTER_ID,
          plans: [buildBookingPlan({ planId: 'plan-1', title: '基礎照顧', unitPrice: 500 })]
        })
      )
    );
    await mockApi(page, 'GET', '/api/owner/favorites', ok([]));
    await mockApi(page, 'GET', '/api/pets', ok({ data: [] }));

    await step('切換為飼主開預約頁：頁首顯示已存檔的暱稱、簡介、標籤、服務區域', page, async () => {
      await page.getByText('返回 Demo 首頁').click();
      await page.getByRole('button', { name: '切換為飼主' }).click();
      await expect(page.getByText('當前角色: 愛貓飼主')).toBeVisible();
      await page.getByRole('button', { name: '進入預約精靈 (飼主端)' }).click();
      await expect(page.getByTestId('client-booking-sitter-name')).toHaveText(NAME);
      await expect(page.getByTestId('client-booking-sitter-bio')).toHaveText(BIO);
      await expect(page.getByTestId('client-booking-sitter-tags')).toHaveText('有耐性');
      await expect(page.getByTestId('client-booking-sitter-areas')).toHaveText(
        '服務區域：台北市大安區'
      );
      await expect(page.getByTestId('public-booking-plan-card-plan-1')).toBeVisible();
      await expect(page.getByTestId('public-booking-unavailable-message')).toHaveCount(0);
    });
  });

  test('TS-018-06：保母關閉公開後，飼主預約頁顯示「保母休息中」與不開放預約提示，不顯示方案', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const state: ProfileState = { profile: { ...initialProfile(), displayName: NAME, bio: BIO } };
    const put = await mockProfileApis(page, state, () => []);

    await step('保母關閉「公開檔案」並儲存', page, async () => {
      await page.goto('/sitter/profile-settings');
      const toggle = page.getByTestId('sitter-profile-toggle-visible');
      await expect(toggle).toBeChecked();
      await page.getByTestId('sitter-profile-toggle-visible-track').click();
      await expect(toggle).not.toBeChecked();
      await page.getByTestId('sitter-profile-btn-save').click();
      await expect(page.getByTestId('sitter-profile-message')).toHaveText(/公開檔案儲存成功/);
      expect(put).toHaveLength(1);
      expect(put[0].body).toMatchObject({ isVisible: false, version: 1 });
    });

    // 飼主視角：公開檔案 API 回 gated（後端 SitterPublicProfileServiceImpl：displayName=保母休息中、無敏感欄位），
    // E31 回 UNAVAILABLE 且不回方案（SD-ORDER §6.3 E31 判斷順序）
    await mockApi(
      page,
      'GET',
      PROFILE_PATH,
      ok({
        gated: true,
        displayName: '保母休息中',
        avatarUrl: '',
        bio: '',
        tags: [],
        serviceAreas: [],
        isOpen: false
      } satisfies PublicProfileResponse)
    );
    await mockApi(
      page,
      'GET',
      apiPath.bookingContext(SITTER_ID),
      ok(buildBookingContext({ sitterId: SITTER_ID, bookability: 'UNAVAILABLE', plans: [] }))
    );
    await mockApi(page, 'GET', '/api/owner/favorites', ok([]));
    await mockApi(page, 'GET', '/api/pets', ok({ data: [] }));

    await step(
      'TS-018-06 切換為飼主開預約頁：保母休息中、不開放預約、無方案與送出鈕',
      page,
      async () => {
        await page.getByText('返回 Demo 首頁').click();
        await page.getByRole('button', { name: '切換為飼主' }).click();
        await expect(page.getByText('當前角色: 愛貓飼主')).toBeVisible();
        await page.getByRole('button', { name: '進入預約精靈 (飼主端)' }).click();
        await expect(page.getByTestId('client-booking-sitter-name')).toHaveText('保母休息中');
        await expect(page.getByTestId('public-booking-unavailable-message')).toHaveText(
          '保母目前不開放預約'
        );
        await expect(page.locator('[data-testid^="public-booking-plan-card-"]')).toHaveCount(0);
        await expect(page.getByTestId('public-booking-btn-submit')).toHaveCount(0);
        await expect(page.getByTestId('client-booking-sitter-bio')).toHaveCount(0);
      }
    );
  });
});
