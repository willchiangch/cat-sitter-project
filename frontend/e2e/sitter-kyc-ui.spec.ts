import { test, expect, type Locator, type Page } from '@playwright/test';
import type {
  AdminKycSitterDetail,
  KycPage,
  KycStatus,
  PendingKycItem,
  SitterKycMe,
  SitterKycSummary
} from '../src/api/kycApi';
import { step } from './support/evidence';
import { kycFixture } from './support/imageFixtures';
import { errorReply, mockApi, ok, orderBusyReply, type MockCalls } from './support/mockApi';
import { assertNoUnmockedApi, mockDemoSession, serveFixtureImage } from './support/mockSession';

/**
 * TS-017 §2.5（KYU-01 ~ KYU-15）：保母 KYC 頁與 ADMIN 審核頁的畫面文案與前端錯誤處理（mock 後端）。
 * 保母端每一列同時 mock K2（`/api/sitter/kyc/me`）與 K9（`/api/sitter/kyc/summary`，AppHeader 橫幅），
 * 兩者狀態一致（SD-TRUST §10.3）。錯誤文案依 SD-TRUST §9.2。
 */

const K1 = '/api/sitter/kyc/submissions';
const K2 = '/api/sitter/kyc/me';
const K9 = '/api/sitter/kyc/summary';
const K3 = '/api/admin/kyc/pending';
const k4Path = (sitterId: string) => `/api/admin/kyc/sitters/${sitterId}`;
const recordPath = (recordId: string, action: 'approve' | 'reject') =>
  `/api/admin/kyc/records/${recordId}/${action}`;
const sitterActionPath = (sitterId: string, action: 'suspend' | 'unsuspend') =>
  `/api/admin/kyc/sitters/${sitterId}/${action}`;

const BANNER: Record<KycStatus, (reason?: string) => string | null> = {
  UNVERIFIED: () => '尚未完成實名認證，完成後才能接受預約',
  PENDING_REVIEW: () => '資料審核中，審核結果將以通知告知',
  REJECTED: (r) => `實名認證未通過：${r}`,
  SUSPENDED: (r) => `帳號已暫停接受新預約：${r}`,
  VERIFIED: () => null
};
const BADGE: Record<KycStatus, string> = {
  UNVERIFIED: '未認證',
  PENDING_REVIEW: '審核中',
  REJECTED: '未通過',
  SUSPENDED: '已停權',
  VERIFIED: '已認證'
};
const NOTICE = '證件僅供平台實名審核使用，只有您與平台管理員可檢視';

const SUBMITTED_AT = '2026-12-01T02:00:00Z';
const signedUrl = (part: string) =>
  `https://storage.googleapis.com/e2e-mock-bucket/kyc/s-1/r-1/${part}.jpg` +
  '?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Expires=300&X-Goog-Signature=e2emock';

interface KycState {
  status: KycStatus;
  rejectReason?: string;
  suspendReason?: string;
}

const recordStatusOf = (s: KycStatus) =>
  s === 'PENDING_REVIEW' ? 'PENDING' : s === 'REJECTED' ? 'REJECTED' : 'APPROVED';

/** K2 回應（SD-TRUST §6.3：從未提交不輸出 latestRecord；suspendReason 只在 SUSPENDED） */
function k2Body(s: KycState): SitterKycMe {
  const base: SitterKycMe = {
    kycStatus: s.status,
    ...(s.status === 'SUSPENDED' ? { suspendReason: s.suspendReason } : {})
  };
  if (s.status === 'UNVERIFIED') return base;
  const recordStatus = recordStatusOf(s.status);
  return {
    ...base,
    latestRecord: {
      recordId: 'r-1',
      status: recordStatus,
      submittedAt: SUBMITTED_AT,
      ...(recordStatus === 'REJECTED' ? { rejectReason: s.rejectReason } : {}),
      files: {
        idCardFront: { url: signedUrl('id-card-front'), contentType: 'image/jpeg' },
        selfie: { url: signedUrl('selfie'), contentType: 'image/jpeg' }
      },
      filesUrlExpiresAt: '2026-12-01T02:05:00Z'
    }
  };
}

/** K9 回應（rejectReason 只在 REJECTED、suspendReason 只在 SUSPENDED；不含網址） */
const k9Body = (s: KycState): SitterKycSummary => ({
  kycStatus: s.status,
  ...(s.status === 'REJECTED' ? { rejectReason: s.rejectReason } : {}),
  ...(s.status === 'SUSPENDED' ? { suspendReason: s.suspendReason } : {})
});

/** K2 + K9 同一份狀態；state.current 改了之後兩者下一次回應一起變 */
async function mockSitterKyc(page: Page, state: { current: KycState }) {
  await serveFixtureImage(page, signedUrl('id-card-front'), 'kyc-id-front.jpg');
  await serveFixtureImage(page, signedUrl('selfie'), 'kyc-selfie.jpg');
  const me = await mockApi(page, 'GET', K2, () => ok(k2Body(state.current)));
  const summary = await mockApi(page, 'GET', K9, () => ok(k9Body(state.current)));
  return { me, summary };
}

const created = () =>
  ok({ recordId: 'r-1', kycStatus: 'PENDING_REVIEW', submittedAt: SUBMITTED_AT }, 201);

const sitterUi = (page: Page) => ({
  badge: page.getByTestId('sitter-kyc-status-badge'),
  banner: page.getByTestId('sitter-kyc-banner'),
  notice: page.getByTestId('sitter-kyc-collection-notice'),
  form: page.getByTestId('sitter-kyc-form'),
  front: page.getByTestId('sitter-kyc-input-id-card-front'),
  selfie: page.getByTestId('sitter-kyc-input-selfie'),
  submit: page.getByTestId('sitter-kyc-btn-submit'),
  frontError: page.getByTestId('sitter-kyc-input-id-card-front-error'),
  selfieError: page.getByTestId('sitter-kyc-input-selfie-error'),
  pageError: page.getByTestId('sitter-kyc-error'),
  rejectReason: page.getByTestId('sitter-kyc-reject-reason')
});

/** 選合法兩檔（jpg-ok、png-ok），等前端重新編碼完成（送出鈕恢復可按） */
async function pickValidFiles(page: Page) {
  const ui = sitterUi(page);
  await ui.front.setInputFiles(kycFixture('jpg-ok'));
  await ui.selfie.setInputFiles(kycFixture('png-ok'));
  await expect(ui.submit).toBeEnabled();
}

const fileCount = (input: Locator) =>
  input.evaluate((el) => (el as HTMLInputElement).files?.length ?? 0);

async function openKycPage(page: Page, state: KycState) {
  const ui = sitterUi(page);
  await page.goto('/sitter/kyc');
  await expect(ui.badge).toHaveText(BADGE[state.status]);
  const bannerText = BANNER[state.status](state.rejectReason ?? state.suspendReason);
  if (bannerText) await expect(ui.banner).toHaveText(bannerText);
  else await expect(ui.banner).toHaveCount(0);
}

const keysOf = (calls: MockCalls) => calls.map((c) => c.idempotencyKey);

test.describe('TS-017 §2.5 保母 KYC 畫面文案與前端錯誤處理（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('KYU-01 UNVERIFIED：告知文案在表單上方、徽章未認證、橫幅、上傳欄位', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const { me, summary } = await mockSitterKyc(page, { current: { status: 'UNVERIFIED' } });
    const ui = sitterUi(page);
    await step(
      'KYU-01 開 /sitter/kyc：未認證、告知文案位於表單上方、無退件原因',
      page,
      async () => {
        await openKycPage(page, { status: 'UNVERIFIED' });
        await expect(ui.notice).toHaveText(NOTICE);
        await expect(ui.front).toBeVisible();
        await expect(ui.selfie).toBeVisible();
        await expect(ui.submit).toBeVisible();
        await expect(ui.rejectReason).toHaveCount(0);
        const notice = (await ui.notice.boundingBox())!;
        const form = (await ui.form.boundingBox())!;
        expect(notice.y + notice.height, '告知文案在表單上方').toBeLessThanOrEqual(form.y);
        return {
          noticeBottom: notice.y + notice.height,
          formTop: form.y,
          k2Calls: me.length,
          k9Calls: summary.length
        };
      }
    );
  });

  test('KYU-02 PENDING_REVIEW：徽章審核中、橫幅、無工作天字樣、無表單', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockSitterKyc(page, { current: { status: 'PENDING_REVIEW' } });
    const ui = sitterUi(page);
    await step(
      'KYU-02 審核中：橫幅「資料審核中…」、整頁不含「工作天」、無上傳表單',
      page,
      async () => {
        await openKycPage(page, { status: 'PENDING_REVIEW' });
        await expect(page.getByTestId('sitter-kyc-image-id-card-front')).toBeVisible();
        await expect(ui.form).toHaveCount(0);
        await expect(page.locator('body')).not.toContainText('工作天');
      }
    );
  });

  test('KYU-03 REJECTED：退件原因、橫幅含原因、徽章未通過、表單可用', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const state: KycState = { status: 'REJECTED', rejectReason: '照片模糊' };
    await mockSitterKyc(page, { current: state });
    const ui = sitterUi(page);
    await step('KYU-03 未通過：退件原因「照片模糊」、可重新上傳', page, async () => {
      await openKycPage(page, state);
      await expect(ui.rejectReason).toHaveText('照片模糊');
      await expect(ui.form).toBeVisible();
      await expect(ui.front).toBeEnabled();
      await expect(ui.selfie).toBeEnabled();
      await expect(ui.submit).toBeEnabled();
    });
  });

  test('KYU-04 SUSPENDED：橫幅含停權原因、徽章已停權、無表單', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const state: KycState = { status: 'SUSPENDED', suspendReason: '多次違規' };
    await mockSitterKyc(page, { current: state });
    await step('KYU-04 已停權：橫幅「帳號已暫停接受新預約：多次違規」', page, async () => {
      await openKycPage(page, state);
      await expect(sitterUi(page).form).toHaveCount(0);
    });
  });

  test('KYU-05 VERIFIED：無橫幅、徽章已認證、無表單', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockSitterKyc(page, { current: { status: 'VERIFIED' } });
    await step('KYU-05 已認證：無 sitter-kyc-banner、無表單', page, async () => {
      await openKycPage(page, { status: 'VERIFIED' });
      await expect(sitterUi(page).form).toHaveCount(0);
    });
  });

  test('KYU-06 前端檔案檢查：格式、重繪後大小、缺檔皆不送出', async ({ page }) => {
    test.slow(); // 4096 px 雜訊 PNG 在瀏覽器重新編碼需數秒
    await mockDemoSession(page, 'sitter');
    await mockSitterKyc(page, { current: { status: 'UNVERIFIED' } });
    const k1 = await mockApi(page, 'POST', K1, created());
    const ui = sitterUi(page);
    await openKycPage(page, { status: 'UNVERIFIED' });

    await step('KYU-06 證件正面選 GIF：「僅支援 JPG / PNG」', page, async () => {
      await ui.front.setInputFiles(kycFixture('gif'));
      await expect(ui.frontError).toHaveText('僅支援 JPG / PNG');
      return { k1Calls: k1.length };
    });
    await step(
      'KYU-06 改選 4096 px 雜訊 PNG（重繪後仍 > 5 MB）：「檔案不可超過 5 MB」',
      page,
      async () => {
        const f = kycFixture('png-noise-4096');
        expect(f.buffer.length).toBeGreaterThan(5_242_880);
        await ui.front.setInputFiles(f);
        await expect(ui.frontError).toHaveText('檔案不可超過 5 MB');
        return { fixtureBytes: f.buffer.length, k1Calls: k1.length };
      }
    );
    await step(
      'KYU-06 改選 jpg-ok、自拍不選即送出：自拍欄「請選擇檔案」、未發出 K1',
      page,
      async () => {
        await ui.front.setInputFiles(kycFixture('jpg-ok'));
        await expect(ui.frontError).toHaveCount(0);
        await expect(ui.submit).toBeEnabled();
        await ui.submit.click();
        await expect(ui.selfieError).toHaveText('請選擇檔案');
        expect(k1, '三種情況頁面皆不應發出 K1').toHaveLength(0);
        return { k1Calls: k1.length };
      }
    );
  });

  test('KYU-07 送出遇 409 KYC_STATE_CONFLICT：顯示錯誤並重新載入為審核中', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const state = { current: { status: 'UNVERIFIED' } as KycState };
    const { me } = await mockSitterKyc(page, state);
    const k1 = await mockApi(page, 'POST', K1, () => {
      state.current = { status: 'PENDING_REVIEW' };
      return errorReply(409, 'KYC_STATE_CONFLICT', { currentStatus: 'PENDING_REVIEW' });
    });
    const ui = sitterUi(page);
    await openKycPage(page, { status: 'UNVERIFIED' });
    await pickValidFiles(page);
    const k2Before = me.length;

    await step('KYU-07 送出 → 「目前狀態無法提交」、徽章審核中、K2 再呼叫 1 次', page, async () => {
      await ui.submit.click();
      await expect(ui.pageError).toHaveText('目前狀態無法提交');
      await expect(ui.badge).toHaveText('審核中');
      await expect.poll(() => me.length).toBe(k2Before + 1);
      return { k1Status: k1.map((c) => c.status), k2Before, k2After: me.length };
    });
  });

  test('KYU-08 503 / 500 後重試沿用同一把 Idempotency-Key，第三次成功', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const state = { current: { status: 'UNVERIFIED' } as KycState };
    await mockSitterKyc(page, state);
    const k1 = await mockApi(page, 'POST', K1, [
      errorReply(503, 'STORAGE_UNAVAILABLE'),
      errorReply(500, 'INTERNAL_ERROR'),
      () => {
        state.current = { status: 'PENDING_REVIEW' };
        return created();
      }
    ]);
    const ui = sitterUi(page);
    await openKycPage(page, { status: 'UNVERIFIED' });
    await pickValidFiles(page);

    await step(
      'KYU-08 第 1 次 503：「檔案服務暫時無法使用，請稍後再試」、已選檔案保留',
      page,
      async () => {
        await ui.submit.click();
        await expect(ui.pageError).toHaveText('檔案服務暫時無法使用，請稍後再試');
        expect(await fileCount(ui.front)).toBe(1);
        expect(await fileCount(ui.selfie)).toBe(1);
        return { calls: k1.length, keys: keysOf(k1) };
      }
    );
    await step('KYU-08 第 2 次 500：「系統忙碌，請稍後再試」、已選檔案保留', page, async () => {
      await ui.submit.click();
      await expect.poll(() => k1.length).toBe(2);
      await expect(ui.pageError).toHaveText('系統忙碌，請稍後再試');
      expect(await fileCount(ui.front)).toBe(1);
      expect(await fileCount(ui.selfie)).toBe(1);
      return { calls: k1.length, keys: keysOf(k1) };
    });
    await step(
      'KYU-08 第 3 次 201：徽章審核中；3 次 K1 的 Idempotency-Key 相同',
      page,
      async () => {
        await ui.submit.click();
        await expect(ui.badge).toHaveText('審核中');
        expect(k1).toHaveLength(3);
        expect(k1[0].idempotencyKey).toBeTruthy();
        expect(new Set(keysOf(k1)).size, '重試沿用同一把 key').toBe(1);
        return { calls: k1.map((c) => ({ status: c.status, key: c.idempotencyKey })) };
      }
    );
  });

  test('KYU-09 伺服器 422：格式 / 大小錯誤顯示在對應欄位', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockSitterKyc(page, { current: { status: 'UNVERIFIED' } });
    const k1 = await mockApi(page, 'POST', K1, [
      errorReply(422, 'KYC_FILE_TYPE_UNSUPPORTED', { field: 'idCardFront' }),
      errorReply(422, 'KYC_FILE_TOO_LARGE', { field: 'selfie', maxBytes: 5242880 })
    ]);
    const ui = sitterUi(page);
    await openKycPage(page, { status: 'UNVERIFIED' });
    await pickValidFiles(page);

    await step(
      'KYU-09 422 KYC_FILE_TYPE_UNSUPPORTED field=idCardFront：證件欄「僅支援 JPG / PNG」',
      page,
      async () => {
        await ui.submit.click();
        await expect(ui.frontError).toHaveText('僅支援 JPG / PNG');
        await expect(ui.selfieError).toHaveCount(0);
        return { calls: k1.length };
      }
    );
    await step(
      'KYU-09 422 KYC_FILE_TOO_LARGE field=selfie：自拍欄「檔案不可超過 5 MB」',
      page,
      async () => {
        await ui.submit.click();
        await expect(ui.selfieError).toHaveText('檔案不可超過 5 MB');
        await expect(ui.frontError).toHaveCount(0);
        expect(k1).toHaveLength(2);
        return { calls: k1.length };
      }
    );
  });

  test('KYU-10 待審清單：舊到新排序、Asia/Taipei 時間', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    const rows: PendingKycItem[] = [
      {
        recordId: 'r-a',
        sitterId: 's-a',
        email: 'sitter-a@example.test',
        fullName: '王小明',
        submittedAt: '2026-12-01T02:00:00Z'
      },
      {
        recordId: 'r-b',
        sitterId: 's-b',
        email: 'sitter-b@example.test',
        fullName: '李小華',
        submittedAt: '2026-12-02T01:00:00Z'
      }
    ];
    const k3 = await mockApi(
      page,
      'GET',
      K3,
      ok({ content: rows, page: 0, size: 20, totalElements: 2 } satisfies KycPage<PendingKycItem>)
    );
    await step(
      'KYU-10 /admin/kyc：A 在 B 之前、時間「2026/12/01 10:00」「2026/12/02 09:00」',
      page,
      async () => {
        await page.goto('/admin/kyc');
        await expect(page.getByTestId('admin-kyc-pending-row-s-a-submitted-at')).toHaveText(
          '2026/12/01 10:00'
        );
        await expect(page.getByTestId('admin-kyc-pending-row-s-b-submitted-at')).toHaveText(
          '2026/12/02 09:00'
        );
        for (const r of rows) {
          await expect(page.getByTestId(`admin-kyc-pending-row-${r.sitterId}-email`)).toHaveText(
            r.email
          );
          await expect(
            page.getByTestId(`admin-kyc-pending-row-${r.sitterId}-full-name`)
          ).toHaveText(r.fullName);
        }
        const order = await page
          .locator('a[data-testid^="admin-kyc-pending-row-"]')
          .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
        expect(order).toEqual(['admin-kyc-pending-row-s-a', 'admin-kyc-pending-row-s-b']);
        return { domOrder: order, k3Query: k3.map((c) => c.query) };
      }
    );
  });

  test('KYU-11 待審清單為空：「目前沒有待審核的認證申請」', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await mockApi(page, 'GET', K3, ok({ content: [], page: 0, size: 20, totalElements: 0 }));
    await step('KYU-11 /admin/kyc 空清單', page, async () => {
      await page.goto('/admin/kyc');
      await expect(page.getByTestId('admin-kyc-pending-empty')).toHaveText(
        '目前沒有待審核的認證申請'
      );
      await expect(page.locator('a[data-testid^="admin-kyc-pending-row-"]')).toHaveCount(0);
    });
  });

  /** ADMIN 詳情 K4：依 state.current 回應；PENDING_REVIEW 帶 PENDING 紀錄（動作區才會出現核准 / 退件） */
  async function mockAdminDetail(page: Page, sitterId: string, state: { current: KycState }) {
    const body = (): AdminKycSitterDetail => {
      const s = state.current;
      return {
        sitterId,
        email: `${sitterId}@example.test`,
        fullName: '王小明',
        kycStatus: s.status,
        ...(s.status === 'SUSPENDED' ? { suspendReason: s.suspendReason } : {}),
        ...(s.status === 'UNVERIFIED'
          ? {}
          : {
              latestRecord: {
                recordId: `r-${sitterId}`,
                status: recordStatusOf(s.status),
                submittedAt: SUBMITTED_AT,
                ...(s.status === 'REJECTED' ? { rejectReason: s.rejectReason } : {})
              }
            })
      };
    };
    return mockApi(page, 'GET', k4Path(sitterId), () => ok(body()));
  }

  const adminUi = (page: Page) => ({
    badge: page.getByTestId('admin-kyc-sitter-status-badge'),
    error: page.getByTestId('admin-kyc-sitter-error')
  });

  test('KYU-12 ADMIN 重送 409 且 currentStatus = 目標：不顯示錯誤、重抓後顯示目標狀態', async ({
    page
  }) => {
    await mockDemoSession(page, 'admin');
    const ui = adminUi(page);
    const groups = [
      {
        sitterId: 's-g1',
        from: { status: 'PENDING_REVIEW' } as KycState,
        to: { status: 'VERIFIED' } as KycState,
        label: 'KYU-12 組 1 核准 → K5 409（currentStatus=VERIFIED）→ 已認證',
        act: async (calls: { k5: MockCalls }) => {
          await page.getByTestId('admin-kyc-sitter-btn-approve').click();
          await expect.poll(() => calls.k5.length).toBe(1);
        }
      },
      {
        sitterId: 's-g2',
        from: { status: 'PENDING_REVIEW' } as KycState,
        to: { status: 'REJECTED', rejectReason: '照片模糊' } as KycState,
        label: 'KYU-12 組 2 退件 → K6 409（currentStatus=REJECTED）→ 未通過',
        act: async (calls: { k6: MockCalls }) => {
          await page.getByTestId('admin-kyc-sitter-input-reject-reason').fill('照片模糊');
          await page.getByTestId('admin-kyc-sitter-btn-reject').click();
          await expect.poll(() => calls.k6.length).toBe(1);
        }
      },
      {
        sitterId: 's-g3',
        from: { status: 'VERIFIED' } as KycState,
        to: { status: 'SUSPENDED', suspendReason: '多次違規' } as KycState,
        label: 'KYU-12 組 3 停權 → K7 409（currentStatus=SUSPENDED）→ 已停權',
        act: async (calls: { k7: MockCalls }) => {
          await page.getByTestId('admin-kyc-sitter-input-suspend-reason').fill('多次違規');
          await page.getByTestId('admin-kyc-sitter-btn-suspend').click();
          await expect.poll(() => calls.k7.length).toBe(1);
        }
      },
      {
        sitterId: 's-g4',
        from: { status: 'SUSPENDED', suspendReason: '多次違規' } as KycState,
        to: { status: 'VERIFIED' } as KycState,
        label: 'KYU-12 組 4 解除停權 → K8 409（currentStatus=VERIFIED）→ 已認證',
        act: async (calls: { k8: MockCalls }) => {
          await page.getByTestId('admin-kyc-sitter-input-unsuspend-reason').fill('申訴成立');
          await page.getByTestId('admin-kyc-sitter-btn-unsuspend').click();
          await expect.poll(() => calls.k8.length).toBe(1);
        }
      }
    ];

    for (const g of groups) {
      const state = { current: g.from };
      const k4 = await mockAdminDetail(page, g.sitterId, state);
      const conflict = () => {
        state.current = g.to;
        return errorReply(409, 'KYC_STATE_CONFLICT', { currentStatus: g.to.status });
      };
      const calls = {
        k5: await mockApi(page, 'POST', recordPath(`r-${g.sitterId}`, 'approve'), conflict),
        k6: await mockApi(page, 'POST', recordPath(`r-${g.sitterId}`, 'reject'), conflict),
        k7: await mockApi(page, 'POST', sitterActionPath(g.sitterId, 'suspend'), conflict),
        k8: await mockApi(page, 'POST', sitterActionPath(g.sitterId, 'unsuspend'), conflict)
      };
      await page.goto(`/admin/kyc/sitters/${g.sitterId}`);
      await expect(ui.badge).toHaveText(BADGE[g.from.status]);
      const k4Before = k4.length;
      await step(g.label, page, async () => {
        await g.act(calls);
        await expect(ui.badge).toHaveText(BADGE[g.to.status]);
        await expect(ui.error).toHaveCount(0);
        await expect.poll(() => k4.length).toBe(k4Before + 1);
        return { k4Before, k4After: k4.length };
      });
    }
  });

  test('KYU-13 ADMIN 409 且 currentStatus ≠ 目標：「此申請狀態已變更」並重抓', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    const ui = adminUi(page);
    const state = { current: { status: 'PENDING_REVIEW' } as KycState };
    const k4 = await mockAdminDetail(page, 's-13', state);
    const k5 = await mockApi(page, 'POST', recordPath('r-s-13', 'approve'), () => {
      state.current = { status: 'REJECTED', rejectReason: '照片模糊' };
      return errorReply(409, 'KYC_STATE_CONFLICT', { currentStatus: 'REJECTED' });
    });
    await page.goto('/admin/kyc/sitters/s-13');
    await expect(ui.badge).toHaveText('審核中');
    const k4Before = k4.length;
    await step(
      'KYU-13 核准 → K5 409（REJECTED）：錯誤訊息、徽章未通過、K4 再呼叫 1 次',
      page,
      async () => {
        await page.getByTestId('admin-kyc-sitter-btn-approve').click();
        await expect(ui.error).toHaveText('此申請狀態已變更');
        await expect(ui.badge).toHaveText('未通過');
        await expect.poll(() => k4.length).toBe(k4Before + 1);
        return { k5: k5.map((c) => c.status), k4Before, k4After: k4.length };
      }
    );
  });

  test('KYU-14 保母端 K2 503：顯示檔案服務錯誤、不顯示證件圖', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', K9, ok({ kycStatus: 'PENDING_REVIEW' }));
    await mockApi(page, 'GET', K2, errorReply(503, 'STORAGE_UNAVAILABLE'));
    await step(
      'KYU-14 保母 /sitter/kyc：sitter-kyc-error 含「檔案服務暫時無法使用」',
      page,
      async () => {
        await page.goto('/sitter/kyc');
        await expect(page.getByTestId('sitter-kyc-error')).toContainText('檔案服務暫時無法使用');
        await expect(page.locator('img[src*="storage.googleapis.com"]')).toHaveCount(0);
      }
    );
  });

  test('KYU-14 ADMIN 端 K4 503：顯示檔案服務錯誤、不顯示證件圖', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await mockApi(page, 'GET', k4Path('s-14'), errorReply(503, 'STORAGE_UNAVAILABLE'));
    await step(
      'KYU-14 ADMIN /admin/kyc/sitters/{id}：admin-kyc-sitter-error 含「檔案服務暫時無法使用」',
      page,
      async () => {
        await page.goto('/admin/kyc/sitters/s-14');
        await expect(page.getByTestId('admin-kyc-sitter-error')).toContainText(
          '檔案服務暫時無法使用'
        );
        await expect(page.locator('img[src*="storage.googleapis.com"]')).toHaveCount(0);
      }
    );
  });

  test('KYU-15 K1 持續 ORDER_BUSY：同 key 自動重試一次後顯示系統忙碌', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockSitterKyc(page, { current: { status: 'UNVERIFIED' } });
    // 攔截不限次數：每次都回 409 ORDER_BUSY + Retry-After: 1
    const k1 = await mockApi(page, 'POST', K1, orderBusyReply());
    const ui = sitterUi(page);
    await openKycPage(page, { status: 'UNVERIFIED' });
    await pickValidFiles(page);
    await step(
      'KYU-15 送出：K1 恰 2 次、兩次 key 相同、「系統忙碌，請稍後再試」',
      page,
      async () => {
        await ui.submit.click();
        await expect(ui.pageError).toHaveText('系統忙碌，請稍後再試');
        expect(k1).toHaveLength(2);
        expect(k1[0].idempotencyKey).toBeTruthy();
        expect(k1[1].idempotencyKey).toBe(k1[0].idempotencyKey);
        return { calls: k1.map((c) => ({ status: c.status, key: c.idempotencyKey })) };
      }
    );
  });
});
