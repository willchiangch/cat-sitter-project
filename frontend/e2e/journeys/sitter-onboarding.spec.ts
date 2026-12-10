import { test, expect } from '@playwright/test';
import type {
  KycSubmitResult,
  KycTransitionResult,
  SitterKycMe,
  SitterKycSummary
} from '../../src/api/kycApi';
import { step, apiStep, snap } from '../support/evidence';
import {
  type TestAccount,
  expectCalls,
  expectImageLoaded,
  expectStillAnonymous,
  inspectKyc,
  kycApi,
  kycFixture,
  money,
  newRunId,
  openBrowserAs,
  orderApi,
  pageText,
  profileApi,
  provisionAndLogin,
  responseBodyOf,
  sitterPlanApi,
  switchRole,
  trackApiCalls,
  trackLoginRequests,
  unwrap
} from './helpers';

/**
 * TS-JOURNEY-01：保母上架全流程（2026-12-10 依 SD-TRUST / SD-SUPPLY 改寫）。
 * 打真後端 + 真資料庫（正式站）：provision → 切換保母（lazy 建 profile）→ KYC 提交（K1）→ ADMIN 核准（K5）
 * → 公開檔案（SP2 + SP4）→ 上架方案 → 匿名開 `/booking/{sitterId}` 看到真實資料、`bookability=BOOKABLE`。
 * 已不存在「開啟接單」（`PUT /api/sitter/kyc/open`）與 `gated` / `isOpen`（PRD-017 BR-22、PRD-018 §9.1 X-5）。
 * 步驟標籤以 TS 步驟編號開頭，KYC 證據沿用 TS 指定名稱（A-02 …）。
 */

/** K1 / K2 / K9 的頁面請求 */
const KYC = {
  me: '/api/sitter/kyc/me',
  summary: '/api/sitter/kyc/summary',
  submit: '/api/sitter/kyc/submissions'
};

async function lastBody<T>(calls: { responseBody?: unknown }[], label: string): Promise<T> {
  await expect.poll(() => calls.length, { message: `${label} 應發出請求` }).toBeGreaterThan(0);
  return responseBodyOf<T>(calls[calls.length - 1]);
}

test.describe('Journey A: 保母上架全流程 (TS-JOURNEY-01)', { tag: '@journey' }, () => {
  test.setTimeout(300_000);

  test('保母從註冊到公開檔案上架，全流程可正常運作', async ({ request, browser }) => {
    const runId = newRunId();

    // 1. provision（略過 OTP）+ 真實登入；不預建 SITTER profile，讓步驟 2 的 switch-role lazy 建立
    const provisioned = await apiStep(
      '1 provision-account 建立 @e2e-journey.test 帳號並真實登入',
      async () => {
        const account = await provisionAndLogin(request, {
          alias: 'journey-a-sitter',
          roles: ['SITTER'],
          displayName: 'Journey保母A',
          runId,
          sitterProfile: false
        });
        expect(account.email.endsWith('@e2e-journey.test')).toBe(true);
        expect(account.accessToken).toBeTruthy();
        const kt1 = await inspectKyc(request, account.userId);
        expect(kt1.profileExists, '切換前尚無保母 profile').toBe(false);
        return { account, profileExistsBefore: kt1.profileExists };
      }
    );

    const sitter: TestAccount = await apiStep(
      '2 POST /api/auth/switch-role {targetRole: SITTER}：lazy 建立 SITTER profile、KYC 無列 = UNVERIFIED',
      async () => {
        const switched = await switchRole(request, provisioned.account, 'SITTER');
        const kt1 = await inspectKyc(request, switched.userId);
        expect(kt1.profileExists).toBe(true);
        expect(kt1.kycStatus).toBe('UNVERIFIED');
        expect(kt1.records).toHaveLength(0);
        return switched;
      }
    );

    // 3. UI：提交 KYC
    const sitterPage = await openBrowserAs(browser, sitter);
    const k2Calls = trackApiCalls(sitterPage, 'GET', KYC.me);
    const k9Calls = trackApiCalls(sitterPage, 'GET', KYC.summary);
    const k1Calls = trackApiCalls(sitterPage, 'POST', KYC.submit);
    const badge = sitterPage.getByTestId('sitter-kyc-status-badge');
    const banner = sitterPage.getByTestId('sitter-kyc-banner');

    await step('3 開 /sitter/kyc：等頁面 K2 / K9 回應後徽章為「未認證」', sitterPage, async () => {
      await sitterPage.goto('/sitter/kyc');
      await expect.poll(() => k2Calls.length).toBeGreaterThan(0);
      await expect.poll(() => k9Calls.length).toBeGreaterThan(0);
      await expect(badge).toHaveText('未認證');
      await expect(sitterPage.getByTestId('sitter-kyc-form')).toBeVisible();
    });
    await apiStep('3 A-02 送出前 KYC 狀態（頁面發出的 K2 / K9）', async () => {
      const k2 = await lastBody<SitterKycMe>(k2Calls, 'K2');
      const k9 = await lastBody<SitterKycSummary>(k9Calls, 'K9');
      expect(k2Calls[0].status).toBe(200);
      expect(k2.kycStatus).toBe('UNVERIFIED');
      expect(k2).not.toHaveProperty('latestRecord');
      expect(k9.kycStatus).toBe('UNVERIFIED');
      return { k2, k9 };
    });
    await step('3 選證件正面與自拍照片', sitterPage, async () => {
      await sitterPage
        .getByTestId('sitter-kyc-input-id-card-front')
        .setInputFiles(kycFixture('jpg-ok'));
      await sitterPage.getByTestId('sitter-kyc-input-selfie').setInputFiles(kycFixture('png-ok'));
      await expect(sitterPage.getByTestId('sitter-kyc-btn-submit')).toBeEnabled();
    });
    const k2Before = k2Calls.length;
    const k9Before = k9Calls.length;
    await step(
      '3 點送出：徽章「審核中」、頂部橫幅「資料審核中，審核結果將以通知告知」、不含「尚未完成」（U3）',
      sitterPage,
      async () => {
        await sitterPage.getByTestId('sitter-kyc-btn-submit').click();
        await expect(badge).toHaveText('審核中');
        await expect(banner).toHaveText('資料審核中，審核結果將以通知告知');
        await expect(banner).not.toContainText('尚未完成');
      }
    );
    await apiStep(
      '3 A-02 送出後 KYC 狀態（K1 201；頁面重抓的 K2 / K9 皆 PENDING_REVIEW）',
      async () => {
        const [k1] = await expectCalls(k1Calls, 1, 'K1');
        expect(k1.status).toBe(201);
        const created = await responseBodyOf<KycSubmitResult>(k1);
        expect(created.kycStatus).toBe('PENDING_REVIEW');
        await expect.poll(() => k2Calls.length).toBeGreaterThan(k2Before);
        await expect.poll(() => k9Calls.length).toBeGreaterThan(k9Before);
        const k2 = await lastBody<SitterKycMe>(k2Calls, 'K2');
        const k9 = await lastBody<SitterKycSummary>(k9Calls, 'K9');
        expect(k2.kycStatus).toBe('PENDING_REVIEW');
        expect(k9.kycStatus).toBe('PENDING_REVIEW');
        return {
          k1: created,
          k2: { kycStatus: k2.kycStatus, recordId: k2.latestRecord?.recordId },
          k9
        };
      }
    );

    // 4. API：admin 撈待審清單（K3）找到這筆申請
    const admin = await provisionAndLogin(request, {
      alias: 'journey-a-admin',
      roles: ['ADMIN'],
      displayName: 'Journey管理員A',
      runId
    });
    const recordId = await apiStep(
      '4 ADMIN GET /api/admin/kyc/pending（K3）撈到這筆申請',
      async () => {
        let total = Infinity;
        for (let page = 0; page * 100 < total; page++) {
          const res = unwrap(await kycApi.pending(request, admin, { page, size: 100 }), 'K3');
          total = res.totalElements;
          const hit = res.content.find((r) => r.sitterId === sitter.userId);
          if (hit) return hit.recordId;
          if (res.content.length === 0) break;
        }
        throw new Error(`K3 待審清單找不到 sitterId=${sitter.userId}`);
      }
    );

    // 5. UI：admin 於後台核准
    const adminPage = await openBrowserAs(browser, admin);
    const k5Calls = trackApiCalls(adminPage, 'POST', `/api/admin/kyc/records/${recordId}/approve`);
    const row = adminPage.getByTestId(`admin-kyc-pending-row-${sitter.userId}`);
    const pageLabel = adminPage
      .getByTestId('admin-kyc-pending-card')
      .getByText(/^第 \d+ \/ \d+ 頁$/);
    const adminBadge = adminPage.getByTestId('admin-kyc-sitter-status-badge');
    const approveBtn = adminPage.getByTestId('admin-kyc-sitter-btn-approve');
    await step('5 /admin/kyc 翻到這位保母的待審列', adminPage, async () => {
      await adminPage.goto('/admin/kyc');
      await expect(
        adminPage.locator('a[data-testid^="admin-kyc-pending-row-"]').first()
      ).toBeVisible();
      for (let i = 0; i < 200 && (await row.count()) === 0; i++) {
        const before = await pageLabel.textContent();
        await adminPage.getByTestId('admin-kyc-pending-btn-next-page').click();
        await expect(pageLabel).not.toHaveText(before ?? '');
      }
      await expect(row).toBeVisible();
      await expect(
        adminPage.getByTestId(`admin-kyc-pending-row-${sitter.userId}-email`)
      ).toHaveText(sitter.email);
    });
    await step(
      '5 點待審列進入 /admin/kyc/sitters/{sitterId}：審核中、證件照可見且未溢出（U1）',
      adminPage,
      async () => {
        await row.click();
        await expect(adminPage).toHaveURL(
          (u) => u.pathname === `/admin/kyc/sitters/${sitter.userId}`
        );
        await expect(approveBtn).toBeVisible();
        await expect(adminBadge).toHaveText('審核中');
        const main = (await adminPage.locator('main').boundingBox())!;
        const boxes: Record<string, { width: number; right: number }> = {};
        for (const testId of [
          'admin-kyc-sitter-image-id-card-front',
          'admin-kyc-sitter-image-selfie'
        ]) {
          const img = adminPage.getByTestId(testId);
          await expectImageLoaded(img);
          const box = (await img.boundingBox())!;
          expect(box.width, `${testId} 寬度`).toBeGreaterThan(250);
          expect(box.x + box.width, `${testId} 右緣`).toBeLessThanOrEqual(main.x + main.width);
          boxes[testId] = { width: box.width, right: box.x + box.width };
        }
        return { main: { right: main.x + main.width }, boxes };
      }
    );
    await step(
      '5 點核准：徽章「已認證」、核准鈕消失（VERIFIED 動作區只有停權，U2）',
      adminPage,
      async () => {
        await approveBtn.click();
        await expect(adminBadge).toHaveText('已認證');
        await expect(approveBtn).toHaveCount(0);
        await expect(adminPage.getByTestId('admin-kyc-sitter-btn-suspend')).toBeVisible();
      }
    );
    await apiStep('5 頁面發出的 K5 200、kycStatus=VERIFIED', async () => {
      const [call] = await expectCalls(k5Calls, 1, 'K5');
      expect(call.status).toBe(200);
      const body = await responseBodyOf<KycTransitionResult>(call);
      expect(body.kycStatus).toBe('VERIFIED');
      return body;
    });
    await adminPage.close();

    // 6.5 API：公開檔案（SP2 四鍵）→ 公開（SP4）
    const profile = {
      displayName: `Journey保母A-${runId}`.slice(0, 20),
      bio: 'Journey A 自動化測試用保母自介',
      tags: ['細心', '老貓照護'],
      serviceAreas: [{ city: '臺北市', district: '大安區' }]
    };
    await apiStep(
      '6.5 SP2 寫入公開檔案（四鍵）→ SP4 visibility=PUBLIC；SP1 有顯示名稱且 PUBLIC',
      async () => {
        const sp2 = await profileApi.save(request, sitter, profile);
        expect(sp2.status).toBe(200);
        const sp4 = await profileApi.setVisibility(request, sitter, 'PUBLIC');
        expect(sp4.status).toBe(200);
        const sp1 = unwrap(await profileApi.getSelf(request, sitter), 'SP1');
        expect(sp1.displayName).toBe(profile.displayName);
        expect(sp1.visibility).toBe('PUBLIC');
        return { sp2: sp2.status, sp4: sp4.status, sp1 };
      }
    );

    // 7. UI：建立多個服務方案（寵物類型與價格都不同，測得出欄位串錯）
    const plans = [
      { name: `Journey方案A-常態照護-${runId}`, price: 600, petType: 'CAT', petLabel: '🐱 貓咪' },
      { name: `Journey方案A-陪伴散步-${runId}`, price: 900, petType: 'DOG', petLabel: '🐶 狗狗' }
    ];
    await step(
      '7 /sitter/plans 上架 CAT $600、DOG $900 兩個方案（無容量欄位、價格不溢出卡片）',
      sitterPage,
      async () => {
        await sitterPage.goto('/sitter/plans');
        const layout: Record<string, { cardRight: number; priceRight: number }> = {};
        for (const plan of plans) {
          await sitterPage.getByTestId('sitter-plan-btn-add').click();
          await expect(sitterPage.getByTestId('sitter-plan-input-name')).toBeVisible();
          await sitterPage.getByTestId('sitter-plan-input-name').fill(plan.name);
          await sitterPage.getByTestId('sitter-plan-input-price').fill(String(plan.price));
          // 系統不做每日容量控管（PRD-005 / PRD-006）：表單不得出現容量欄位
          await expect(sitterPage.getByTestId('sitter-plan-input-capacity')).toHaveCount(0);
          await sitterPage.getByTestId('sitter-plan-input-duration').fill('60');
          // 新增方案時預設已勾 CAT：CAT 方案不用點；非 CAT 方案先取消 CAT 再點目標類型
          if (plan.petType !== 'CAT') {
            await sitterPage.getByTestId('sitter-plan-checkbox-pet-CAT').click();
            await sitterPage.getByTestId(`sitter-plan-checkbox-pet-${plan.petType}`).click();
          }
          await snap(sitterPage, `7 方案表單：${plan.name}`);
          await sitterPage.getByTestId('sitter-plan-btn-save').click();
          const card = sitterPage
            .locator('[data-testid^="sitter-plan-card-"]')
            .filter({ hasText: plan.name });
          await expect(card).toBeVisible();
          await expect(card).toContainText(plan.petLabel);
          // U7：價格區塊不得溢出卡片右邊界
          const cardBox = (await card.boundingBox())!;
          const priceBox = (await card
            .locator('[data-testid^="sitter-plan-price-"]')
            .boundingBox())!;
          expect(priceBox.x + priceBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
          for (const other of plans.filter((o) => o.petType !== plan.petType)) {
            await expect(card).not.toContainText(other.petLabel);
          }
          layout[plan.name] = {
            cardRight: cardBox.x + cardBox.width,
            priceRight: priceBox.x + priceBox.width
          };
        }
        return layout;
      }
    );
    const planIds = await apiStep('7 GET /api/sitter/plans 取兩個方案的 planId', async () => {
      const list = unwrap(await sitterPlanApi.list(request, sitter), 'GET /api/sitter/plans').data;
      const ids = plans.map((pl) => list.find((x) => x.name === pl.name)?.id ?? '');
      ids.forEach((id, i) => expect(id, `方案 ${plans[i].name} 已建立`).toBeTruthy());
      return ids;
    });
    await sitterPage.close();

    // 8. UI：未登入瀏覽器打開預約頁 /booking/{sitterId}（= 公開檔案頁，PRD-018 BR-9）
    const anonContext = await browser.newContext();
    const anonPage = await anonContext.newPage();
    const anonLogins = trackLoginRequests(anonPage);
    await step(
      '8 全新未登入 context 開 /booking/{sitterId}：顯示名稱、標籤依序、兩張方案卡 $ 600 / $ 900、無不可預約訊息',
      anonPage,
      async () => {
        await anonPage.goto(`/booking/${sitter.userId}`);
        await expect(anonPage.getByTestId('public-booking-sitter-name')).toHaveText(
          profile.displayName
        );
        for (const [n, tag] of profile.tags.entries()) {
          await expect(anonPage.getByTestId(`public-booking-sitter-tag-${n}`)).toHaveText(tag);
        }
        for (const [i, plan] of plans.entries()) {
          const card = anonPage.getByTestId(`public-booking-plan-card-${planIds[i]}`);
          await expect(card).toBeVisible();
          await expect(card).toContainText(money(plan.price));
        }
        await expect(anonPage.getByTestId('public-booking-unavailable-message')).toHaveCount(0);
        expect(await pageText(anonPage)).not.toContain('保母休息中');
        // C1 迴歸：匿名頁不得在背景登入、公開 API 不帶 Authorization、localStorage 無 token
        await expectStillAnonymous(anonPage, anonLogins);
      }
    );
    await apiStep(
      '8 匿名 SP5 / E31 BOOKABLE、顯示名稱、無 isOpen / gated；公開方案清單（價格、寵物類型、預設任務 U6）',
      async () => {
        const sp5 = unwrap(await profileApi.getPublic(anonContext.request, sitter.userId), 'SP5');
        expect(sp5.bookability).toBe('BOOKABLE');
        expect(sp5.displayName).toBe(profile.displayName);
        expect(sp5).not.toHaveProperty('isOpen');
        expect(sp5).not.toHaveProperty('gated');
        const e31 = unwrap(
          await orderApi.getBookingContext(anonContext.request, sitter.userId),
          'E31'
        );
        expect(e31.bookability).toBe('BOOKABLE');
        const published = unwrap(
          await sitterPlanApi.listPublic(anonContext.request, sitter.userId),
          '公開方案'
        ).data;
        for (const plan of plans) {
          const found = published.find((x) => x.name === plan.name);
          expect(found, `公開方案清單應包含 ${plan.name}`).toBeTruthy();
          if (!found) continue;
          expect(found.isActive).toBe(true);
          expect(Number(found.price)).toBe(plan.price);
          expect(found.applicablePetTypes).toEqual([plan.petType]);
          // U6：預設 SOP 依寵物類型給，狗狗方案不得帶「清理砂盆」
          if (plan.petType === 'DOG') {
            expect(found.defaultTasks).toContain('散步遛狗');
            expect(found.defaultTasks).not.toContain('清理砂盆');
          } else {
            expect(found.defaultTasks).toContain('清理砂盆');
          }
        }
        return { sp5, e31: { bookability: e31.bookability, plans: e31.plans }, published };
      }
    );
    await anonContext.close();
  });
});
