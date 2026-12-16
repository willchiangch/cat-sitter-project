import { test, expect, type Page } from '@playwright/test';
import type { OrderDetail, PaymentView } from '../src/api/orderApi';
import type { VisitRow } from '../src/api/fulfillApi';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession, serveFixtureImage } from './support/mockSession';
import {
  apiPath,
  mockApi,
  mockBookingContext,
  mockEvaluation,
  mockLedger,
  mockModificationHistory,
  mockOrderDetail,
  mockOrderList,
  mockPayments,
  mockSubmissions,
  mockVisits,
  ok
} from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addMinutesIso,
  buildBookingContext,
  buildBookingPlan,
  buildDoneVisitRow,
  buildEvaluation,
  buildLedger,
  buildOrderCard,
  buildOrderDetail,
  buildOrderList,
  buildOwnerCareLog,
  buildPayment,
  buildSitterCareLog,
  buildVisitDetail,
  buildVisitList,
  buildVisitRow,
  addDaysYmd,
  taipeiDate
} from './support/orderFixtures';
import {
  type ContrastResult,
  buttonLookOf,
  contrastOf,
  effectiveGradientContrastOf,
  expectInside,
  expectNoHorizontalOverflow,
  expectNoOverlap,
  expectProjectButton,
  expectSingleLine,
  expectStandardPageInset,
  gradientContrastOf,
  textLineCount
} from './support/layout';

/**
 * Backlog 第 6 批 G5（驗收截圖 N1、N3~N7）：390px AppShell 內容溢出、低對比按鈕、管理員主題沒有按鈕底色。
 * 溢出以「<main> 內容區沒有被撐寬」+ 指定元素落在所屬卡片內判定；對比度以實際渲染色計算（WCAG AA 4.5:1）。
 * N2（KYC 核准後按鈕停用樣式）在 admin-kyc-detail.spec.ts，N8（協商結清空狀態）在 order-modification.spec.ts。
 */
const LONG_ID = '1792818105095';
const SITTER_ID = '3d498178-14c0-4376-b81e-7fb02e615dda';
const ORDER_ID = 'a1023000-0000-0000-0000-0000000000f5';

const json = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body)
});

/** K3 待審清單（SD-TRUST §6.3，GLOBAL 格式） */
async function mockKycPending(page: Page, content: object[]) {
  await page.route('**/api/admin/kyc/pending**', (route) =>
    route.fulfill(json({ content, page: 0, size: 20, totalElements: content.length }))
  );
}

/** 保母 KYC 頁：K2（頁面）與 K9（橫幅）同一狀態（SD-TRUST §10.3） */
async function mockSitterKyc(page: Page, get: () => { kycStatus: string; me?: object }) {
  await page.route('**/api/sitter/kyc/me', (route) =>
    route.fulfill(json({ kycStatus: get().kycStatus, ...(get().me ?? {}) }))
  );
  await page.route('**/api/sitter/kyc/summary', (route) => {
    const { kycStatus, me } = get();
    const m = (me ?? {}) as { suspendReason?: string; latestRecord?: { rejectReason?: string } };
    return route.fulfill(
      json({
        kycStatus,
        ...(m.suspendReason ? { suspendReason: m.suspendReason } : {}),
        ...(m.latestRecord?.rejectReason ? { rejectReason: m.latestRecord.rejectReason } : {})
      })
    );
  });
}

/** K4 保母認證詳情（SD-TRUST §6.3） */
async function mockAdminKycSitter(page: Page, sitterId: string, body: object) {
  await page.route(`**/api/admin/kyc/sitters/${sitterId}`, (route) =>
    route.fulfill(json({ sitterId, ...body }))
  );
}

/**
 * 預約頁（/booking/{id}）mock：長顯示名稱、沒有頭像、一個貓咪方案、一隻貓。
 * ORDER 重建後方案 / 問卷 / 可預約狀態改由 E31 booking-context 一次取得（SD-ORDER §6.3 E31），
 * 舊 /api/sitters/{id}/plans、/questions 不再呼叫；頁首卡片讀 SP5 `/api/sitters/{id}/profile`（SD-SUPPLY §9.1）。
 */
const BOOKING_PLAN_ID = 'p-n3';
const BOOKING_PET = { id: 'pet-n14', name: '咪咪', species: 'CAT' };
async function mockLongNameBookingPage(page: Page) {
  // 頁首讀 SP5（SD-SUPPLY §6.3），無頭像 → 預設頭像
  await mockApi(
    page,
    'GET',
    `/api/sitters/${SITTER_ID}/profile`,
    ok({
      sitterId: SITTER_ID,
      bookability: 'BOOKABLE',
      displayName: `Journey保母A公開顯示名稱-${LONG_ID}`,
      bio: '版面測試',
      tags: [],
      serviceAreas: []
    })
  );
  await mockBookingContext(
    page,
    buildBookingContext({
      sitterId: SITTER_ID,
      plans: [buildBookingPlan({ planId: BOOKING_PLAN_ID, title: '基礎照顧', unitPrice: 600 })]
    })
  );
  await mockApi(page, 'GET', '/api/owner/favorites', ok([]));
  await mockApi(page, 'GET', '/api/pets', ok({ data: [BOOKING_PET] }));
}

/** 預約頁「新增日期群組」後的第 0 群組（SD-ORDER §9.1 `/booking/:sitterId`） */
async function addBookingGroup(page: Page) {
  await page.getByTestId('public-booking-btn-add-group').click();
  const group = page.getByTestId('public-booking-group-0');
  await expect(group.getByTestId('public-booking-group-0-plan')).toHaveValue(BOOKING_PLAN_ID);
  return group;
}

/**
 * 飼主訂單詳情 `/owner/orders/{id}` 的 mock（取代舊契約 mockOwnerOrderDetail）：
 * E2 訂單詳情 + F1 行程（物件回應）+ E18 變更歷史 + E10 付款（有 payments 時）。
 */
async function mockOwnerOrderPage(
  page: Page,
  detail: OrderDetail,
  opts: { visits?: VisitRow[]; payments?: PaymentView[] } = {}
) {
  await mockOrderDetail(page, detail);
  await mockVisits(
    page,
    buildVisitList(opts.visits ?? [], { orderId: detail.orderId, orderStatus: detail.status })
  );
  await mockModificationHistory(page, detail.orderId, []);
  if (opts.payments) await mockPayments(page, detail.orderId, opts.payments);
}

/** 保母訂單詳情 `/sitter/orders/{id}` 的 mock：E2 + F1 + E18（PENDING 另加 E5） */
async function mockSitterOrderPage(page: Page, detail: OrderDetail, visits: VisitRow[] = []) {
  await mockOrderDetail(page, detail);
  await mockVisits(
    page,
    buildVisitList(visits, { orderId: detail.orderId, orderStatus: detail.status })
  );
  await mockModificationHistory(page, detail.orderId, []);
  if (detail.status === 'PENDING')
    await mockEvaluation(page, buildEvaluation({ orderId: detail.orderId }));
}

/** 保母服務面板 `/sitter/orders/{id}/visits/{visitId}`（F2 + F13）：IN_PROGRESS 行程、可編輯的日誌草稿 */
async function mockCareLogPanel(page: Page, visitId: string) {
  const detail = buildVisitDetail({
    orderId: ORDER_ID,
    visitId,
    name: '早上服務',
    serviceDate: taipeiDate(MOCK_SERVER_TIME),
    status: 'IN_PROGRESS',
    startedAt: addMinutesIso(MOCK_SERVER_TIME, -30),
    orderStatus: 'IN_PROGRESS',
    dateReached: true,
    allowedActions: ['COMPLETE', 'RENAME', 'EDIT_CHECKLIST', 'CHECK_ITEM', 'EDIT_CARE_LOG']
  });
  delete detail.zombieAt;
  await mockApi(page, 'GET', apiPath.visit(ORDER_ID, visitId), ok(detail));
  await mockApi(
    page,
    'GET',
    apiPath.careLog(ORDER_ID, visitId),
    ok(
      buildSitterCareLog({
        visitId,
        visitName: '早上服務',
        careLogId: `cl-${visitId}`,
        status: 'DRAFT',
        text: '',
        deadlineAt: undefined
      })
    )
  );
}

test.describe('G5 版面溢出與對比度', () => {
  // N9：漏 mock 的 /api 請求會被 catch-all 攔下回 501，這裡讓它變紅而不是靜默打到正式站
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  // 2026-12-10 起停權 / 解除改在 /admin/kyc/sitters/:sitterId，清單頁下方為 sitterId 查詢卡（SD-TRUST §9.1 CQ-6）
  test('N1：/admin/kyc 單欄排版，查詢卡在殼內，空清單文字不再一字一行', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await mockKycPending(page, []);

    await step('空清單：兩張卡都在殼內、空狀態文字為單行寬度', page, async () => {
      await page.goto('/admin/kyc');
      const empty = page.getByTestId('admin-kyc-pending-empty');
      await expect(empty).toHaveText('目前沒有待審核的認證申請');
      await expectNoHorizontalOverflow(page);
      await expectInside(
        page.getByTestId('admin-kyc-lookup-card'),
        page.locator('main'),
        '保母 ID 查詢卡'
      );
      await expectSingleLine(page.getByTestId('admin-kyc-lookup-btn-submit'), '查詢');
      // 過去欄寬被擠到只剩一兩個字：文字高度 > 寬度。現在至少要有 150px 寬
      const box = (await empty.boundingBox())!;
      expect(box.width, '空狀態文字寬度').toBeGreaterThan(150);
    });
  });

  test('N1：/admin/kyc 長 Email 的待審列落在卡片內，整列可點進詳情', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await mockKycPending(page, [
      {
        recordId: 'r-long',
        sitterId: 's-long',
        fullName: `journey-a-sitter-${LONG_ID}`,
        email: `journey-a-sitter-${LONG_ID}-k9edxl@e2e-journey.test`,
        submittedAt: '2026-10-24T00:00:00Z'
      }
    ]);

    await step('待審列：Email 換行、整列在卡片內並連到詳情', page, async () => {
      await page.goto('/admin/kyc');
      const row = page.getByTestId('admin-kyc-pending-row-s-long');
      await expect(page.getByTestId('admin-kyc-pending-row-s-long-email')).toHaveText(
        `journey-a-sitter-${LONG_ID}-k9edxl@e2e-journey.test`
      );
      await expectNoHorizontalOverflow(page);
      const card = page.getByTestId('admin-kyc-pending-card');
      await expectInside(row, card, '待審列');
      await expectInside(page.getByTestId('admin-kyc-pending-row-s-long-email'), card, 'Email');
      await expect(row).toHaveAttribute('href', '/admin/kyc/sitters/s-long');
    });
  });

  test('N3：預約頁保母卡片長顯示名稱換行，愛心留在卡片內', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockLongNameBookingPage(page);

    await step('保母卡片：名稱、愛心都在卡片內', page, async () => {
      await page.goto(`/booking/${SITTER_ID}`);
      await expect(page.getByTestId('public-booking-sitter-name')).toHaveText(
        `Journey保母A公開顯示名稱-${LONG_ID}`
      );
      await expectNoHorizontalOverflow(page);
      const card = page.getByTestId('public-booking-sitter-header');
      await expectInside(page.getByTestId('public-booking-sitter-name'), card, '保母名稱');
      await expectInside(page.getByTestId('client-booking-favorite-toggle'), card, '愛心');
    });
  });

  test('N14：預約頁保母卡長名稱不被頭像擠成多行、日期欄不被照護對象區塊擠壞', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockLongNameBookingPage(page);
    const placeholderRequests: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('via.placeholder.com')) placeholderRequests.push(r.url());
    });

    await step('保母卡：頭像與愛心同列，名稱佔滿卡片寬度、最多兩行', page, async () => {
      await page.goto(`/booking/${SITTER_ID}`);
      const name = page.getByTestId('public-booking-sitter-name');
      await expect(name).toHaveText(`Journey保母A公開顯示名稱-${LONG_ID}`);
      // 沒有頭像：名稱首字佔位，不再打外部 placeholder 服務
      const avatar = page.getByTestId('public-booking-sitter-avatar');
      await expect(avatar).toHaveText('J');
      await expect(avatar).toHaveAttribute('data-default', 'true');
      expect(placeholderRequests).toEqual([]);
      const card = page.getByTestId('public-booking-sitter-header');
      await expectInside(name, card, '保母名稱');
      await expectInside(page.getByTestId('client-booking-favorite-toggle'), card, '愛心');
      // 過去名稱欄只剩約 100px，同一個名稱是 6 行。新版標題 line-height 為 normal（無法用高度 / 行高換算），
      // 改以文字行框數計算（layout.ts textLineCount）
      const lines = await textLineCount(name);
      expect(lines, '名稱行數').toBeLessThanOrEqual(2);
      return { lines, name: await name.boundingBox() };
    });

    // ORDER 重建後預約頁改為「日期群組」卡片（方案下拉 + 月曆 + 已選日期摘要 + 照顧的毛孩，上下排列，
    // SD-ORDER §9.1 `/booking/:sitterId`）；舊「排程配置」左右兩欄已移除。原意（日期不被照護對象區塊擠壞）
    // 改量測：已選日期摘要單行、毛孩區在摘要下方不重疊、月曆格不超出群組卡片
    const day = addDaysYmd(taipeiDate(MOCK_SERVER_TIME), 3);
    await step('日期群組：已選日期摘要單行，照顧的毛孩在下方不重疊，月曆不撐寬', page, async () => {
      const group = await addBookingGroup(page);
      const dayBtn = group.getByTestId(`public-booking-group-0-date-${day}`);
      await dayBtn.click();
      await expect(dayBtn).toHaveAttribute('aria-pressed', 'true');
      const summary = group.getByText(`已選 1 天：${day}`);
      await expect(summary).toBeVisible();
      const pet = group.getByTestId(`public-booking-group-0-pet-checkbox-${BOOKING_PET.id}`);
      await expect(pet).toBeChecked();
      const petLabel = pet.locator('xpath=..');
      await expect(petLabel).toHaveText(BOOKING_PET.name);
      await expectNoHorizontalOverflow(page);
      await expectSingleLine(summary, '已選日期摘要');
      await expectNoOverlap(summary, petLabel, '已選日期與照顧的毛孩');
      const summaryBox = (await summary.boundingBox())!;
      const petBox = (await petLabel.boundingBox())!;
      expect(petBox.y, '毛孩區在日期摘要下方').toBeGreaterThanOrEqual(
        summaryBox.y + summaryBox.height
      );
      await expectInside(dayBtn, group, '已選日期格');
      await expectInside(
        group.getByTestId(`public-booking-group-0-date-${day.slice(0, 8)}31`),
        group,
        '月底日期格'
      );
      return { summary: summaryBox, pet: petBox };
    });
  });

  test('N4：照護記事本管理頁分區卡片與「儲存備忘錄」不超出殼', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await page.route('**/api/care-notes/templates', (route) => route.fulfill(json({ data: [] })));
    await page.route(
      (url) => url.pathname === '/api/care-notes/s-1/o-1',
      (route) =>
        route.fulfill(
          json({
            data: {
              careNoteId: 'c-1',
              sitterId: 's-1',
              ownerId: 'o-1',
              sections: {
                SERVICE: [
                  {
                    id: 'i-1',
                    sectionType: 'SERVICE',
                    title: `Journey B 記事本測試內容-${LONG_ID}`,
                    content: `Journey B 記事本測試內容-${LONG_ID}`,
                    sortOrder: 0
                  }
                ]
              }
            }
          })
        )
    );
    await page.route(
      (url) => url.pathname === '/api/care-media/s-1/o-1',
      (route) => route.fulfill(json({ data: [] }))
    );

    await step('記事本管理頁：沒有元素超出 <main> 內容區', page, async () => {
      await page.goto('/care-notes/manage/s-1/o-1');
      await expect(page.getByTestId('sitter-carenote-save-btn')).toHaveText('儲存備忘錄');
      await expect(page.getByTestId('sitter-carenote-item-title')).toHaveValue(
        `Journey B 記事本測試內容-${LONG_ID}`
      );
      await expectNoHorizontalOverflow(page);
      await expectInside(
        page.getByTestId('sitter-carenote-save-btn'),
        page.locator('main'),
        '儲存備忘錄'
      );
      // 驗收截圖附帶觀察（.e2e-runs/20261024-1939）：紅色「移除」疊在標題輸入框右上角，
      // expectNoHorizontalOverflow 抓不到卡片內的重疊
      await expect(page.getByTestId('sitter-carenote-item-remove')).toHaveText('移除');
      await expectNoOverlap(
        page.getByTestId('sitter-carenote-item-remove'),
        page.getByTestId('sitter-carenote-item-title'),
        '「移除」與標題輸入框'
      );
      // 驗收 N17：過去頁面容器 padding '1rem 0'，內容比其他頁左右各寬 24px
      await expectStandardPageInset(page, '記事本管理頁');
    });
  });

  // fix-batch13 K4（驗收 20261026-0007 BC-04 11）：過去撤單後評估頁有原生「返回訂單列表」按鈕。
  // ORDER 重建後 `/sitter/eval/{id}` 轉址到 `/sitter/orders/{id}`（SD-ORDER §9.1），CANCELLED 訂單不再有該按鈕，
  // 改顯示取消結果橫幅（INFO_BANNER_STYLE）。原意（撤單後頁面可讀）改量測：轉址後橫幅文字對比 ≥ 4.5、不溢出
  test('K4：撤單後保母開舊評估連結 → 轉址訂單詳情，取消結果橫幅對比 ≥ 4.5、不溢出', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockSitterOrderPage(
      page,
      buildOrderDetail({
        orderId: ORDER_ID,
        role: 'SITTER',
        status: 'CANCELLED',
        counterpart: { userId: 'owner-k4', displayName: '撤單測試飼主' },
        cancellation: { cancelledBy: 'OWNER', reasonCode: 'OWNER_WITHDRAWN' }
      })
    );

    await step('取消結果橫幅 computed style', page, async () => {
      await page.goto(`/sitter/eval/${ORDER_ID}`);
      await expect(page).toHaveURL(new RegExp(`/sitter/orders/${ORDER_ID}$`));
      await expect(page.getByTestId('order-status-badge')).toHaveText('已取消');
      const banner = page.getByTestId('sitter-order-detail-cancel-result');
      await expect(banner).toBeVisible();
      await expect(banner).not.toHaveText('');
      const c = await contrastOf(banner);
      expect(c.backgroundImage).toBe('none');
      expect(c.ratio, `${c.color} on ${c.backgroundColor}`).toBeGreaterThanOrEqual(4.5);
      await expectInside(banner, page.locator('main'), '取消結果橫幅');
      await expectNoHorizontalOverflow(page);
      return { text: await banner.textContent(), contrast: c };
    });
  });

  // fix-batch13 K6（驗收 20261026-0007 BR-01 02）：婉拒面板的按鈕是原生灰框、原因欄沒有標籤；
  // Button 的 danger-outline / secondary 用了未定義的 var(--color-danger) / var(--color-text)。
  // ORDER 重建後婉拒改為 BottomSheet（PRD-027 §4.1，SD-ORDER E7）：原因欄標籤「原因」、「確認婉拒」danger-outline、
  // 「取消」secondary；確認鈕在原因為空時停用（停用 opacity 0.5），先點快速原因再量
  test('K6：婉拒面板原因欄有標籤，「確認婉拒」「取消」為專案按鈕樣式且對比 ≥ 4.5', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockSitterOrderPage(
      page,
      buildOrderDetail({
        orderId: ORDER_ID,
        role: 'SITTER',
        status: 'PENDING',
        counterpart: { userId: 'owner-k6', displayName: '陳先生' },
        allowedActions: ['QUOTE', 'DECLINE']
      })
    );

    await step('展開婉拒面板，量測標籤與兩顆按鈕', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      await page.getByTestId('sitter-order-eval-btn-decline').click();
      // 標籤以 for/id 綁定到原因欄（getByLabel 找得到的就是那個 textarea）
      const byLabel = page.getByLabel('原因', { exact: true });
      await expect(byLabel).toHaveAttribute('data-testid', 'sitter-order-decline-input-reason');
      await expect(byLabel).toBeVisible();
      await page.getByTestId('sitter-order-decline-btn-quick-reason-1').click();
      await expect(byLabel).toHaveValue('檔期已滿');

      const submit = page.getByTestId('sitter-order-decline-btn-confirm');
      const cancel = page.getByRole('button', { name: '取消', exact: true });
      await expect(submit).toHaveText('確認婉拒');
      await expect(submit).toBeEnabled();
      await expect(cancel).toHaveCount(1);
      const style = (el: Element) => {
        const cs = getComputedStyle(el);
        return {
          borderStyle: cs.borderTopStyle,
          borderColor: cs.borderTopColor,
          color: cs.color,
          radius: cs.borderTopLeftRadius,
          fontFamily: cs.fontFamily
        };
      };
      const s = await submit.evaluate(style);
      const c = await cancel.evaluate(style);
      expect(s.borderStyle, '確認婉拒：紅色細框').toBe('solid');
      expect(s.borderColor).toBe('rgb(176, 37, 0)');
      expect(s.color).toBe('rgb(176, 37, 0)');
      expect(c.borderStyle, '取消：沒有原生 outset 框').toBe('none');
      expect(c.color).toBe('rgb(45, 47, 46)');
      for (const v of [s, c]) {
        expect(v.radius).toBe('9999px');
        expect(v.fontFamily).toContain('Plus Jakarta Sans');
      }
      const submitContrast = await contrastOf(submit);
      const cancelContrast = await contrastOf(cancel);
      expect(submitContrast.ratio).toBeGreaterThanOrEqual(4.5);
      expect(cancelContrast.ratio).toBeGreaterThanOrEqual(4.5);
      await expectNoOverlap(submit, cancel, '確認婉拒與取消');
      await expectNoHorizontalOverflow(page);
      return {
        確認婉拒: { ...s, contrast: submitContrast },
        取消: { ...c, contrast: cancelContrast }
      };
    });
  });

  // fix-batch13 K10（fix-batch12 另外發現 #3、驗收 20261026-0007 截圖新問題 9）：第 12 批已知的低對比色，
  // 逐一以 computed style 量測。舊值：KYC 駁回標題 #fbbf24、停權標題 #f87171、爭議橫幅 #d97706/#fef3c7、
  // 結案橫幅 #16a34a/#dcfce7、錯誤字 #ef4444、空狀態 #9ca3af、日誌徽章「執行中」#d97706/#fef3c7
  const expectAA = async (locator: ReturnType<Page['getByTestId']>, label: string) => {
    const c = await contrastOf(locator);
    expect(c.backgroundImage, `${label} 不應是漸層底`).toBe('none');
    expect(c.ratio, `${label} ${c.color} on ${c.backgroundColor}`).toBeGreaterThanOrEqual(4.5);
    // N4（fix-batch14）：整組量測值（color / backgroundColor / ratio）經 step() 回傳值寫進 JSON 證據
    return c;
  };

  // 2026-12-10 起 KYC 頁依 SD-TRUST §9：未通過顯示 sitter-kyc-reject-reason、停權狀態由 sitter-kyc-banner 說明
  // （PRD-017 BR-14 字面）；原意（說明文字對比 ≥ 4.5）改量測這兩個元素
  test('K10：保母 KYC 頁「未通過」原因與「已停權」橫幅對比 ≥ 4.5:1', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    let state: { kycStatus: string; me?: object } = {
      kycStatus: 'REJECTED',
      me: {
        latestRecord: {
          recordId: 'r-k10',
          status: 'REJECTED',
          submittedAt: '2026-10-01T00:00:00Z',
          rejectReason: '證件照模糊'
        }
      }
    };
    await mockSitterKyc(page, () => state);

    await step('未通過：退件原因', page, async () => {
      await page.goto('/sitter/kyc');
      const reason = page.getByTestId('sitter-kyc-reject-reason');
      await expect(reason).toHaveText('證件照模糊');
      return await expectAA(reason, '退件原因');
    });

    state = { kycStatus: 'SUSPENDED', me: { suspendReason: '多次違規' } };
    await step('已停權：頂部橫幅', page, async () => {
      await page.goto('/sitter/kyc');
      const banner = page.getByTestId('sitter-kyc-banner');
      await expect(banner).toHaveText('帳號已暫停接受新預約：多次違規');
      return await expectAA(banner, '停權橫幅');
    });
  });

  // ORDER 重建後飼主詳情的狀態橫幅統一用 INFO_BANNER_STYLE（DISPUTED：owner-order-detail-disputed-banner；
  // COMPLETED：「已結案」+ owner-order-detail-completed-at，SD-ORDER §9.1 / PRD-009）
  for (const [status, label, text] of [
    ['DISPUTED', '爭議處理中', '訂單爭議處理中，請等候平台處理'],
    ['COMPLETED', '已結案', '已結案']
  ] as const) {
    test(`K10：飼主訂單詳情 ${status} 橫幅對比 ≥ 4.5:1`, async ({ page }) => {
      await mockDemoSession(page, 'client');
      await mockOwnerOrderPage(
        page,
        buildOrderDetail({
          orderId: ORDER_ID,
          role: 'OWNER',
          status,
          ...(status === 'COMPLETED' ? { completedAt: MOCK_SERVER_TIME } : {})
        }),
        { visits: [buildDoneVisitRow({}, { role: 'OWNER', submitted: true })] }
      );

      await step(`${status} 橫幅`, page, async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(page.getByTestId('order-status-badge')).toHaveText(label);
        const banner =
          status === 'DISPUTED'
            ? page.getByTestId('owner-order-detail-disputed-banner')
            : page.getByTestId('owner-order-detail-completed-at').locator('xpath=..');
        await expect(banner).toContainText(text);
        return await expectAA(banner, `${status} 橫幅`);
      });
    });
  }

  // ORDER 重建後付款表單（PaymentSection，SD-ORDER E11）在未勾免責 / 後五碼不足時直接停用送出鈕，
  // 不再顯示「必須勾選…」錯誤；仍以 --color-error 顯示的是後五碼格式錯誤「請輸入 5 位數字」
  test('K10：飼主付款表單錯誤訊息（--color-error）對比 ≥ 4.5:1', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const payment = buildPayment({ paymentId: 'pay-k10', allowedActions: ['UPLOAD'] });
    await mockOwnerOrderPage(
      page,
      buildOrderDetail({
        orderId: ORDER_ID,
        role: 'OWNER',
        status: 'PENDING_PAYMENT',
        payments: [payment]
      }),
      { payments: [payment] }
    );
    await mockSubmissions(page, ORDER_ID, 'pay-k10', []);

    await step('後五碼只填 2 碼：錯誤訊息', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      const block = page.getByTestId('payment-block-pay-k10');
      await block.getByTestId('proof-last5-input').fill('12');
      const err = block.getByText('請輸入 5 位數字');
      await expect(err).toBeVisible();
      await expect(err).toHaveCSS('color', 'rgb(176, 37, 0)');
      await expect(block.getByTestId('proof-submit-btn')).toBeDisabled();
      return await expectAA(err, '付款錯誤訊息');
    });
  });

  test('K10：帳務總覽空狀態「本月沒有已結束的訂單」對比 ≥ 4.5:1', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockLedger(page, (month) => buildLedger(month ? { month } : {}));

    await step('帳務總覽空狀態', page, async () => {
      await page.goto('/sitter/ledger');
      const empty = page.getByTestId('sitter-ledger-empty');
      await expect(empty).toHaveText('本月沒有已結束的訂單');
      return await expectAA(empty, '帳務空狀態');
    });
  });

  // 舊日誌回報頁（/visit-reports/manage）已改為服務面板內的日誌區塊（SD-FULFILL §9.1）：
  // 「執行中」徽章 = 行程狀態 sitter-visit-panel-status、warning 色調的日誌「草稿」= sitter-care-log-status
  test('K10：服務面板「執行中」行程徽章、日誌「草稿」徽章對比 ≥ 4.5:1', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockCareLogPanel(page, 'v-k10');

    await step('執行中徽章與草稿徽章', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}/visits/v-k10`);
      const visitBadge = page.getByTestId('sitter-visit-panel-status');
      await expect(visitBadge).toHaveText('執行中');
      const logBadge = page.getByTestId('sitter-care-log-status');
      await expect(logBadge).toHaveText('草稿');
      return {
        執行中: await expectAA(visitBadge, '執行中徽章'),
        草稿: await expectAA(logBadge, '草稿徽章')
      };
    });
  });

  // fix-batch13 K9（驗收 20261026-0007 A-04 08、11）：白字配 #ef4444（3.76）/ #10b981（2.54）
  // 2026-12-10 起停權 / 解除在 /admin/kyc/sitters/:sitterId 依狀態只出現其中一顆（SD-TRUST §9.1）
  test('K9：管理端停權工具「執行停權」「解除停權」白字對底色對比 ≥ 4.5:1', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    let kycStatus = 'VERIFIED';
    await page.route('**/api/admin/kyc/sitters/s-k9', (route) =>
      route.fulfill(
        json({
          sitterId: 's-k9',
          email: 'k9@example.test',
          fullName: 'K9 保母',
          kycStatus,
          ...(kycStatus === 'SUSPENDED' ? { suspendReason: '測試' } : {})
        })
      )
    );

    await step('停權工具兩顆按鈕的對比度', page, async () => {
      const measured: Record<string, ContrastResult> = {};
      for (const [id, label, status] of [
        ['admin-kyc-sitter-btn-suspend', '執行停權', 'VERIFIED'],
        ['admin-kyc-sitter-btn-unsuspend', '解除停權', 'SUSPENDED']
      ]) {
        kycStatus = status;
        await page.goto('/admin/kyc/sitters/s-k9');
        const btn = page.getByTestId(id);
        await expect(btn).toHaveText(label);
        // 未填原因時按鈕停用（opacity 0.5），量的是填好原因後可按的樣式
        await page
          .getByTestId(
            status === 'VERIFIED'
              ? 'admin-kyc-sitter-input-suspend-reason'
              : 'admin-kyc-sitter-input-unsuspend-reason'
          )
          .fill('測試原因');
        await expect(btn).toBeEnabled();
        const c = await contrastOf(btn);
        expect(c.backgroundImage).toBe('none');
        expect(c.color, `${label} 白字`).toBe('rgb(255, 255, 255)');
        expect(c.ratio, `${label} ${c.color} on ${c.backgroundColor}`).toBeGreaterThanOrEqual(4.5);
        measured[label] = c;
      }
      return measured;
    });
  });

  // fix-batch13 K7（驗收 20261026-0007 D1 18、21）：日期換兩行時頭像被 flex 壓成橢圓。
  // ORDER 重建後訂單卡（OrderListPage，SD-ORDER §9.1 E4）不再顯示飼主頭像，改為「對方名稱 + 狀態徽章」同列、
  // 服務期間另起一行。原意（長內容不把同列元素擠變形）改量測：長名稱換行但徽章單行、徽章與名稱不重疊、都在卡片內
  test('K7：保母訂單卡長飼主名稱換行時，狀態徽章仍單行且留在卡片內', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const first = taipeiDate(MOCK_SERVER_TIME);
    await mockOrderList(page, 'sitter', {
      EVALUATING: buildOrderList([
        buildOrderCard({
          orderId: ORDER_ID,
          status: 'PENDING',
          counterpartName: `Journey飼主d1-${LONG_ID}-長名稱換行測試`,
          firstServiceDate: first,
          lastServiceDate: addDaysYmd(first, 1),
          baseAmount: 1200
        })
      ])
    });

    await step('評估中卡片：名稱換行、徽章單行不變形', page, async () => {
      await page.goto('/sitter/orders');
      const card = page.getByTestId(`sitter-order-card-${ORDER_ID}`);
      await expect(card).toContainText(`${first} ~ ${addDaysYmd(first, 1)}`);
      const badge = card.getByTestId('order-status-badge');
      await expect(badge).toHaveText('待評估');
      const name = card.getByText(`Journey飼主d1-${LONG_ID}-長名稱換行測試`);
      await expect(name).toBeVisible();
      await expectSingleLine(badge, '狀態徽章');
      await expectNoOverlap(name, badge, '飼主名稱與徽章');
      await expectInside(badge, card, '狀態徽章');
      await expectInside(name, card, '飼主名稱');
      const box = (await badge.boundingBox())!;
      expect(box.width, '徽章寬應大於高（沒有被擠成直排）').toBeGreaterThan(box.height);
      await expectNoHorizontalOverflow(page);
      return { badge: box, name: await name.boundingBox() };
    });
  });

  // fix-batch13 K8（驗收 20261026-0007 B-04 09）：日曆卡約 200px 寬，月份標題斷成「2026年10 / 月」。
  // ORDER 重建後月曆在日期群組卡片內（DateMultiPicker，SD-FRONTEND-SPEC §2.4：標題 nowrap、兩側鈕 flexShrink 0），
  // 月份以 E31 serverTime 決定（SD-ORDER §9.2），不看瀏覽器時間
  test('K8：預約日曆月份標題單行，不與左右切換鈕重疊', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockLongNameBookingPage(page);

    await step('新增日期群組後日曆月份標題為單行', page, async () => {
      await page.goto(`/booking/${SITTER_ID}`);
      const group = await addBookingGroup(page);
      const [y, m] = taipeiDate(MOCK_SERVER_TIME).split('-').map(Number);
      const label = group.getByText(`${y} 年 ${m} 月`, { exact: true });
      await expect(label).toBeVisible();
      const prevBtn = group.getByRole('button', { name: '上個月' });
      const nextBtn = group.getByRole('button', { name: '下個月' });
      const { height, fontSize, overflow } = await label.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        fontSize: parseFloat(getComputedStyle(el).fontSize),
        overflow: el.scrollWidth > el.clientWidth
      }));
      expect(height, `月份標題單行（${height}px）`).toBeLessThan(fontSize * 1.8);
      expect(overflow).toBe(false);
      await expectNoOverlap(label, prevBtn, '月份標題與上個月鈕');
      await expectNoOverlap(label, nextBtn, '月份標題與下個月鈕');
      // 切換鈕維持 32px 正圓，沒有被標題擠扁
      const prev = (await prevBtn.boundingBox())!;
      expect(Math.round(prev.width)).toBe(32);
      expect(Math.round(prev.height)).toBe(32);
      await expectNoHorizontalOverflow(page);
      return { height, fontSize, prev };
    });
  });

  // fix-batch13 K8（驗收 20261026-0007 B-08 27）：排序鈕一欄 + 「移除」預留 2.5rem，內容欄只剩約 130px
  test('K8：記事本管理頁條目的標題 / 內容欄吃滿條目寬度，長內容不被斷成窄欄', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await page.route('**/api/care-notes/templates', (route) => route.fulfill(json({ data: [] })));
    const content = `Journey B 記事本測試內容-${LONG_ID}77`;
    await page.route(
      (url) => url.pathname === '/api/care-notes/s-1/o-1',
      (route) =>
        route.fulfill(
          json({
            data: {
              careNoteId: 'c-1',
              sitterId: 's-1',
              ownerId: 'o-1',
              sections: {
                OTHER: [
                  { id: 'i-1', sectionType: 'OTHER', title: '注意事項', content, sortOrder: 0 }
                ]
              }
            }
          })
        )
    );
    await page.route(
      (url) => url.pathname === '/api/care-media/s-1/o-1',
      (route) => route.fulfill(json({ data: [] }))
    );

    await step('條目輸入欄寬度 ≥ 200px、≥ 條目內容區 95%，「移除」不壓到輸入欄', page, async () => {
      await page.goto('/care-notes/manage/s-1/o-1');
      const contentBox = page.getByTestId('sitter-carenote-item-content');
      await expect(contentBox).toHaveValue(content);
      const measure = await contentBox.evaluate((el) => {
        const item = el.closest('[data-testid="sitter-carenote-item"]')!;
        const cs = getComputedStyle(item);
        const inner =
          item.getBoundingClientRect().width -
          parseFloat(cs.paddingLeft) -
          parseFloat(cs.paddingRight);
        return { width: el.getBoundingClientRect().width, inner };
      });
      expect(measure.width, `內容欄寬（過去約 130px）`).toBeGreaterThanOrEqual(200);
      expect(measure.width / measure.inner, '內容欄佔條目內容區比例').toBeGreaterThanOrEqual(0.95);
      const titleBox = (await page.getByTestId('sitter-carenote-item-title').boundingBox())!;
      expect(titleBox.width).toBeGreaterThanOrEqual(200);
      await expectNoOverlap(
        page.getByTestId('sitter-carenote-item-remove'),
        page.getByTestId('sitter-carenote-item-title'),
        '「移除」與標題輸入框'
      );
      await expectNoOverlap(
        page.getByTestId('sitter-carenote-item-remove'),
        contentBox,
        '「移除」與內容輸入框'
      );
      await expectNoHorizontalOverflow(page);
    });
  });

  test('N17：標準頁面（方案設定）的內容左右內縮是 48px，作為 KYC 詳情 / 記事本管理頁的對照', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await page.route('**/api/sitter/plans', (route) => route.fulfill(json({ data: [] })));

    await step('方案設定頁：<main> 1.5rem + 頁面容器 1.5rem', page, async () => {
      await page.goto('/sitter/plans');
      await expect(page.getByTestId('sitter-plan-btn-add')).toBeVisible();
      await expectStandardPageInset(page, '方案設定頁');
    });
  });

  // 驗收 A5（N17 漏網）：飼主記事本檢視、帳號設定、通知中心的頁面容器過去是 padding '1rem 0' / '1.5rem 0'，
  // 內容邊界 469–810，其他頁 493–787。改用 PAGE_PADDING
  test('N17：記事本檢視 / 帳號設定 / 通知中心的內容左右內縮是 48px', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await page.route(
      (url) => url.pathname === '/api/care-notes/s-1/o-1',
      (route) =>
        route.fulfill(
          json({
            data: {
              careNoteId: 'c-1',
              sitterId: 's-1',
              ownerId: 'o-1',
              sections: {
                SERVICE: [
                  {
                    id: 'i-1',
                    sectionType: 'SERVICE',
                    title: '餵食',
                    content: '早晚各一次',
                    sortOrder: 0
                  }
                ]
              }
            }
          })
        )
    );
    await page.route(
      (url) => url.pathname === '/api/care-media/s-1/o-1',
      (route) => route.fulfill(json({ data: [] }))
    );
    await page.route('**/api/auth/webauthn/credentials', (route) => route.fulfill(json([])));

    await step('飼主記事本檢視頁：內容左右內縮 48px', page, async () => {
      await page.goto('/care-notes/view/s-1/o-1');
      await expect(page.getByTestId('client-carenote-section-SERVICE')).toBeVisible();
      await expectStandardPageInset(page, '記事本檢視頁');
    });

    await step('帳號設定頁：內容左右內縮 48px', page, async () => {
      await page.goto('/account-settings');
      await expect(page.getByTestId('account-settings-deactivate-btn')).toBeVisible();
      await expectStandardPageInset(page, '帳號設定頁');
    });

    // 通知中心第一層（SD-NOTIFY §9.1）：飼主 /owner/notifications，NA1 由 mockDemoSession 回空清單
    await step('通知中心：內容左右內縮 48px', page, async () => {
      await page.goto('/owner/notifications');
      await expect(page.getByTestId('notification-groups-page')).toBeVisible();
      await expect(page.getByTestId('notification-groups-empty')).toHaveText('目前沒有通知');
      await expectStandardPageInset(page, '通知中心');
    });
  });

  test('U1：帳號設定「確認註銷」紅底白字，對比度 ≥ 4.5:1', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await page.route('**/api/auth/webauthn/credentials', (route) => route.fulfill(json([])));

    await step('帳號設定：展開註銷確認，「確認註銷」文字對紅底 ≥ 4.5:1', page, async () => {
      await page.goto('/account-settings');
      await page.getByTestId('account-settings-deactivate-btn').click();
      const btn = page.getByTestId('account-settings-deactivate-confirm-btn');
      await expect(btn).toHaveText('確認註銷');
      // 過去 --color-on-error 未定義，color 繼承到父層深紅字：深紅字配深紅底（驗收截圖新問題 2）
      const c = await contrastOf(btn);
      expect(c.backgroundImage).toBe('none');
      expect(c.backgroundColor).toBe('rgb(176, 37, 0)');
      expect(c.ratio, `確認註銷 ${c.color} on ${c.backgroundColor}`).toBeGreaterThanOrEqual(4.5);
    });
  });

  // ORDER 重建後飼主詳情不再有 order-total-amount（PRD-007 BR-1），總額在報價明細「目前總額」
  // （order-detail-quote-current-total，SD-ORDER E2 `quote`）；金額格式仍走 formatMoney（SD-FRONTEND-SPEC §6.4.1）
  test('U2：金額的「$」與數字之間是不斷行空白，窄欄也不會斷成「$ / 1,200」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOwnerOrderPage(
      page,
      buildOrderDetail({
        orderId: ORDER_ID,
        role: 'OWNER',
        status: 'CONFIRMED',
        baseAmount: 1200,
        quote: {
          original: { baseAmount: 1200, totalAmount: 1200, quotedAt: MOCK_SERVER_TIME },
          adjustments: [],
          totalAmount: 1200
        }
      })
    );

    await step('訂單詳情目前總額：U+00A0 分隔，壓到 1px 寬仍只佔一行', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      const amount = page.getByTestId('order-detail-quote-current-total');
      await expect(amount).toHaveText('$ 1,200');
      const probe = await amount.evaluate((el) => {
        const text = el.textContent ?? '';
        // 複製一份放進 1px 寬的容器，量它被迫換行後的行數（驗收截圖：D1 08/11/12「總額: $ / 1,200」）
        const box = document.createElement('div');
        box.style.cssText = 'position:absolute;left:-9999px;top:0;width:1px;';
        const span = document.createElement('span');
        span.style.font = getComputedStyle(el).font;
        span.textContent = text;
        box.appendChild(span);
        document.body.appendChild(box);
        const lines = span.getClientRects().length;
        box.remove();
        return { codePoints: [...text].map((c) => c.codePointAt(0)), lines };
      });
      expect(probe.codePoints[1], '「$」後面是 U+00A0').toBe(0xa0);
      expect(probe.lines, '1px 寬時仍不換行').toBe(1);
      return probe;
    });
  });

  // fix-batch12 U7（驗收截圖新問題 8）：KYC 徽章沿用深色主題的 rgba 底 + 淺色字，淺色主題下對比約 1.4~2.1
  test('U7：保母 KYC 頁各狀態徽章對比度 ≥ 4.5:1', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    let kycStatus = 'PENDING_REVIEW';
    // 已送件的狀態會載入證件照（K2 簽名網址，SD-TRUST §9.2）
    const mediaUrl = 'https://storage.googleapis.com/kyc/u7-media.jpg?X-Goog-Signature=mock';
    await mockSitterKyc(page, () => ({
      kycStatus,
      me: {
        latestRecord: {
          recordId: 'r-u7',
          status: kycStatus === 'PENDING_REVIEW' ? 'PENDING' : 'APPROVED',
          submittedAt: '2026-10-01T00:00:00Z',
          files: {
            idCardFront: { url: mediaUrl, contentType: 'image/jpeg' },
            selfie: { url: mediaUrl, contentType: 'image/jpeg' }
          }
        }
      }
    }));
    await serveFixtureImage(page, mediaUrl, 'kyc-selfie.jpg');
    // 徽章字依 SD-TRUST §9.2 / PRD-017 BR-14（REJECTED「未通過」）
    const cases: Array<[string, string]> = [
      ['PENDING_REVIEW', '審核中'],
      ['VERIFIED', '已認證'],
      ['REJECTED', '未通過'],
      ['SUSPENDED', '已停權']
    ];
    for (const [status, label] of cases) {
      kycStatus = status;
      await step(`KYC 徽章「${label}」對比度 ≥ 4.5:1`, page, async () => {
        await page.goto('/sitter/kyc');
        const badge = page.getByTestId('sitter-kyc-status-badge');
        await expect(badge).toHaveText(label);
        const c = await contrastOf(badge);
        expect(c.backgroundImage).toBe('none');
        expect(c.ratio, `${label} ${c.color} on ${c.backgroundColor}`).toBeGreaterThanOrEqual(4.5);
      });
    }
  });

  // ORDER 重建後列表共用 OrderListPage（SD-ORDER §9.1 E3 / E4），空狀態文字「尚無訂單」、
  // testid `${role}-orders-empty`
  test('U7：保母訂單列表空狀態「尚無訂單」對比度 ≥ 4.5:1', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderList(page, 'sitter', {});

    await step('保母訂單列表空狀態', page, async () => {
      await page.goto('/sitter/orders');
      const empty = page.getByTestId('sitter-orders-empty');
      await expect(empty).toHaveText('尚無訂單');
      const c = await contrastOf(empty);
      expect(c.ratio, `${c.color} on ${c.backgroundColor}`).toBeGreaterThanOrEqual(4.5);
      return c;
    });
  });

  test('U7：飼主訂單列表空狀態「尚無訂單」對比度 ≥ 4.5:1', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderList(page, 'owner', {});

    await step('飼主訂單列表空狀態', page, async () => {
      await page.goto('/owner/orders');
      const empty = page.getByTestId('owner-orders-empty');
      await expect(empty).toHaveText('尚無訂單');
      const c = await contrastOf(empty);
      expect(c.ratio, `${c.color} on ${c.backgroundColor}`).toBeGreaterThanOrEqual(4.5);
      return c;
    });
  });

  // 舊日誌回報頁（/visit-reports/manage）已改為服務面板內的日誌區塊（CareLogEditor，SD-FULFILL §9.1）：
  // 「上傳」鈕在選檔前停用；量測其版面（單行、在面板內）與日誌狀態徽章不被擠成直排
  test('N5：服務面板日誌區「上傳」按鈕單行留在面板內，日誌狀態徽章不被擠成直排', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockCareLogPanel(page, 'v-n5');

    await step('執行中行程的日誌區：上傳按鈕與徽章版面', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}/visits/v-n5`);
      const upload = page.getByTestId('sitter-care-log-btn-upload');
      await expect(upload).toHaveText('上傳');
      await expect(upload).toBeDisabled();
      await expectNoHorizontalOverflow(page);
      await expectSingleLine(upload, '上傳');
      await expectInside(upload, page.getByTestId('sitter-visit-panel'), '上傳按鈕');
      await expectNoOverlap(
        upload,
        page.getByTestId('sitter-care-log-input-file'),
        '上傳按鈕與選檔欄'
      );
      // 徽章「草稿」要單行：寬大於高（過去被擠成一字一行，高度約三倍）
      const badge = page.getByTestId('sitter-care-log-status');
      await expect(badge).toHaveText('草稿');
      await expectSingleLine(badge, '日誌狀態徽章');
      const box = (await badge.boundingBox())!;
      expect(box.width, '徽章寬應大於高').toBeGreaterThan(box.height);
      return { upload: await upload.boundingBox(), badge: box };
    });
  });

  // 舊飼主日誌檢視頁（/visit-reports/view，含「已送出」徽章）已改為 `/orders/{id}/visits/{visitId}/care-log`
  // （CareLogViewPage，SD-FULFILL §9.1 F13）：飼主只看得到已送出的日誌，頁面不再有狀態徽章。
  // 原意（標題列不把旁邊元素擠成兩行）改量測：長行程名稱換行但留在卡片內、「返回訂單」單行、不溢出
  test('N12：飼主日誌檢視頁長行程名稱換行留在卡片內，「返回訂單」單行', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const visitName = `Journey早上服務-${LONG_ID}-長名稱換行測試`;
    await mockApi(
      page,
      'GET',
      apiPath.careLog(ORDER_ID, 'v-n12'),
      ok(
        buildOwnerCareLog({
          visitId: 'v-n12',
          visitName,
          text: '貓咪精神很好，已完成餵食與清砂。'
        })
      )
    );

    await step('已送出日誌：標題換行、內容與返回鈕版面', page, async () => {
      await page.goto(`/orders/${ORDER_ID}/visits/v-n12/care-log`);
      const view = page.getByTestId('owner-care-log-view');
      await expect(view).toContainText('貓咪精神很好');
      const title = page.getByTestId('owner-care-log-visit-name');
      await expect(title).toHaveText(visitName);
      await expectNoHorizontalOverflow(page);
      await expectInside(title, view, '行程名稱');
      const back = page.getByRole('button', { name: '返回訂單' });
      await expect(back).toBeVisible();
      const look = await expectProjectButton(back, '返回訂單');
      await expectSingleLine(back, '返回訂單');
      return { title: await title.boundingBox(), look };
    });
  });

  // 舊日誌頁的「暫存草稿」改為服務面板日誌區的 sitter-care-log-btn-save（Button secondary，SD-FULFILL §9.1）
  test('N18：保母服務面板日誌區「暫存草稿」文字對比度 ≥ 4.5:1', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockCareLogPanel(page, 'v-n18');

    await step('保母主題：「暫存草稿」文字對比度', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}/visits/v-n18`);
      const btn = page.getByTestId('sitter-care-log-btn-save');
      await expect(btn).toHaveText('暫存草稿');
      await expect(btn).toBeEnabled();
      const c = await contrastOf(btn);
      expect(c.backgroundImage, '暫存草稿不應疊漸層').toBe('none');
      expect(c.ratio, `暫存草稿（${c.color} on ${c.backgroundColor}）`).toBeGreaterThanOrEqual(4.5);
      return c;
    });
  });

  // OrderListPage 分頁籤（SD-ORDER §9.1）：預設選中「評估中」，選中底色 primary-container
  test('N18：飼主主題 primary-container 底的分頁文字對比度 ≥ 4.5:1', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderList(page, 'owner', {});

    await step('飼主訂單管理：選中的「評估中」分頁', page, async () => {
      await page.goto('/owner/orders');
      const tab = page.getByTestId('owner-orders-tab-evaluating');
      await expect(tab).toHaveText('評估中');
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByTestId('owner-orders-empty')).toHaveText('尚無訂單');
      const c = await contrastOf(tab);
      // 過去 #005e9f 對 #b3d4ff 約 4.44:1
      expect(c.ratio, `評估中分頁（${c.color} on ${c.backgroundColor}）`).toBeGreaterThanOrEqual(
        4.5
      );
      return c;
    });
  });

  // ORDER 重建後飼主詳情按鈕依 allowedActions（SD-ORDER E2）：「申請變更」（REQUEST_MODIFICATION，secondary）、
  // 「回報問題」（REPORT_SERVICE_ISSUE，danger-outline，只在 IN_PROGRESS 的結案區塊；取代舊「申報爭議」）
  test('N6：飼主訂單詳情「申請變更」「回報問題」實色底、文字對比度 ≥ 4.5:1', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOwnerOrderPage(
      page,
      buildOrderDetail({
        orderId: ORDER_ID,
        role: 'OWNER',
        status: 'IN_PROGRESS',
        allowedActions: ['REQUEST_MODIFICATION', 'REPORT_SERVICE_ISSUE']
      })
    );

    await step('IN_PROGRESS 訂單詳情的次要按鈕', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(page.getByTestId('order-status-badge')).toHaveText('服務進行中');
      const measured: Record<string, ContrastResult> = {};
      for (const [testId, label] of [
        ['owner-order-detail-btn-modify', '申請變更'],
        ['owner-order-detail-btn-report-issue', '回報問題']
      ]) {
        const btn = page.getByTestId(testId);
        await expect(btn).toHaveText(label);
        const c = await contrastOf(btn);
        // 有漸層時 background-color 不是實際看到的底色，算出的對比度沒有意義
        expect(c.backgroundImage, `${label} 不應疊漸層`).toBe('none');
        expect(
          c.ratio,
          `${label} 對比度（${c.color} on ${c.backgroundColor}）`
        ).toBeGreaterThanOrEqual(4.5);
        measured[label] = c;
      }
      return measured;
    });
  });

  test('N7：管理員身分 /demo 的切換鈕與功能入口有底色，文字對漸層兩端對比度 ≥ 4.5:1', async ({
    page
  }) => {
    await mockDemoSession(page, 'admin');

    await step('管理員 /demo 的按鈕樣式', page, async () => {
      await page.goto('/demo');
      await expect(page.getByText('當前角色:')).toContainText('系統管理員');
      for (const name of ['切換為管理員', '進入 KYC 審核清單 (管理端)']) {
        const btn = page.getByRole('button', { name });
        await expect(btn).toBeVisible();
        const g = await gradientContrastOf(btn);
        expect(
          g.stops.length,
          `${name} 應有漸層底色（過去 admin 主題沒有 --color-primary-gradient）`
        ).toBe(2);
        expect(
          g.minRatio,
          `${name} 文字 ${g.color} 對 ${g.stops.join(' / ')}`
        ).toBeGreaterThanOrEqual(4.5);
      }
      // 驗收截圖附帶觀察（.e2e-runs/20261024-1939）：沒被選中的切換鈕過去用 opacity 0.6 表示，
      // 白字壓在變淡的灰底上約 3:1。對比度要把 opacity 與後方底色混色算進去
      for (const name of ['切換為保母', '切換為飼主']) {
        const btn = page.getByRole('button', { name });
        await expect(btn).toBeVisible();
        const g = await effectiveGradientContrastOf(btn);
        expect(
          g.minRatio,
          `未選中「${name}」實際對比度（opacity ${g.opacity}、底 ${g.backdrop}、色標 ${g.stops.join(' / ') || '無漸層'}）`
        ).toBeGreaterThanOrEqual(4.5);
      }
    });
  });
  // fix-batch14 L2（驗收 20261026-1517 截圖新問題 1 / A-04 10）：「返回待審清單」是 className="btn-secondary" 的
  // 原生 <button>，但 .btn-secondary 從未定義 → 直角、灰框、系統字
  test('L2：KYC 詳情「返回待審清單」為專案 Button secondary，單行不換行', async ({ page }) => {
    const kycSitterId = 'b2000000-0000-0000-0000-0000000014a1';
    const frontUrl = 'https://storage.googleapis.com/kyc/l2-front.jpg?X-Goog-Signature=mock';
    const selfieUrl = 'https://storage.googleapis.com/kyc/l2-selfie.jpg?X-Goog-Signature=mock';
    await mockDemoSession(page, 'admin');
    await mockAdminKycSitter(page, kycSitterId, {
      fullName: 'L2 返回鈕測試保母',
      email: 'l2-back@example.test',
      kycStatus: 'PENDING_REVIEW',
      latestRecord: {
        recordId: 'b1000000-0000-0000-0000-0000000014a1',
        status: 'PENDING',
        submittedAt: '2026-10-24T00:00:00Z',
        files: {
          idCardFront: { url: frontUrl, contentType: 'image/jpeg' },
          selfie: { url: selfieUrl, contentType: 'image/jpeg' }
        }
      }
    });
    await serveFixtureImage(page, frontUrl, 'kyc-id-front.jpg');
    await serveFixtureImage(page, selfieUrl, 'kyc-selfie.jpg');

    await step('返回鈕樣式與版面', page, async () => {
      await page.goto(`/admin/kyc/sitters/${kycSitterId}`);
      await expect(page.getByText('L2 返回鈕測試保母')).toBeVisible();
      const back = page.getByTestId('admin-kyc-detail-back-btn');
      await expect(back).toHaveText('返回待審清單');
      const look = await expectProjectButton(back, '返回待審清單');
      await expectSingleLine(back, '返回待審清單');
      await expectInside(back, page.locator('main'), '返回待審清單');
      await expectNoHorizontalOverflow(page);
      return look;
    });
  });

  // fix-batch14 L2（驗收 20261026-1517 截圖新問題 2 / ui 80df3 01）：原生 <button> 左右各 1rem，390px 殼內斷成兩行。
  // ORDER 重建後月份改為帶標籤的 <input type=month>（sitter-ledger-select-month，SD-ORDER E30 / PRD-009 AC-3.4），
  // 三者以 btn-row alignItems flex-end 排成一列：改以「底緣對齊」判斷同一列
  test('L2：帳務總覽「← 上個月」「下個月 →」單行、專案按鈕樣式，與月份同一列不重疊', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockLedger(page, (month) => buildLedger(month ? { month } : {}));

    await step('月份切換列量測', page, async () => {
      await page.goto('/sitter/ledger');
      await expect(page.getByTestId('sitter-ledger-empty')).toHaveText('本月沒有已結束的訂單');
      const prev = page.getByTestId('ledger-prev-month-btn');
      const next = page.getByTestId('ledger-next-month-btn');
      const month = page.getByTestId('sitter-ledger-select-month');
      await expect(prev).toHaveText('← 上個月');
      await expect(next).toHaveText('下個月 →');
      await expect(month).toHaveValue(taipeiDate(MOCK_SERVER_TIME).slice(0, 7));
      const looks = {
        prev: await expectProjectButton(prev, '上個月'),
        next: await expectProjectButton(next, '下個月')
      };
      await expectSingleLine(prev, '上個月');
      await expectSingleLine(next, '下個月');
      await expectNoOverlap(prev, month, '上個月與月份');
      await expectNoOverlap(month, next, '月份與下個月');
      // 三者同一列：底緣差 < 2px
      const boxes = await Promise.all([prev, month, next].map((l) => l.boundingBox()));
      const bottoms = boxes.map((b) => b!.y + b!.height);
      expect(Math.max(...bottoms) - Math.min(...bottoms), '三者同一列（底緣對齊）').toBeLessThan(2);
      const monthWidth = boxes[1]!.width;
      expect(monthWidth, '月份欄寬度').toBeGreaterThanOrEqual(80);
      await expectNoHorizontalOverflow(page);
      return { looks, boxes };
    });
  });

  // fix-batch14 L2（驗收 20261026-1517 截圖新問題 4 / B 27、C 02、D1 21）：
  // 「10/27/2026（待執行）」被「打卡 / 回報」擠到「待執 / 行）」中間斷行。
  // ORDER 重建後行程列移到保母訂單詳情（OrderVisitList，SD-FULFILL §9.1 F1）：上列行程名稱、下列日期 + 狀態
  // （各自 nowrap），整列可點進服務面板，不再有「打卡 / 回報」鈕。原意改量測：日期與狀態各自單行、不重疊、
  // 狀態在日期右側同一列、長行程名稱換行不擠壓日期
  test('L2：保母訂單詳情行程列日期與狀態各自不斷行、不重疊，長名稱不擠壓日期', async ({ page }) => {
    const serviceDate = addDaysYmd(taipeiDate(MOCK_SERVER_TIME), 3);
    await mockDemoSession(page, 'sitter');
    await mockSitterOrderPage(
      page,
      buildOrderDetail({ orderId: ORDER_ID, role: 'SITTER', status: 'CONFIRMED' }),
      [
        buildVisitRow({
          visitId: 'v-l2',
          serviceDate,
          name: `Journey到府貓咪照護-${LONG_ID}-長行程名稱`,
          status: 'PENDING'
        })
      ]
    );

    await step('行程列量測', page, async () => {
      await page.goto(`/sitter/orders/${ORDER_ID}`);
      const label = page.getByTestId('sitter-order-visit-label-v-l2');
      await expect(label).toHaveText(`Journey到府貓咪照護-${LONG_ID}-長行程名稱`);
      const row = page.getByRole('link').filter({ has: label });
      await expect(row).toHaveCount(1);
      const date = page.getByTestId('sitter-order-visit-date-v-l2');
      const status = page.getByTestId('sitter-order-visit-status-v-l2');
      await expect(date).toHaveText(serviceDate);
      await expect(status).toHaveText('待執行');
      await expectSingleLine(date, '日期');
      await expectSingleLine(status, '狀態');
      await expectNoOverlap(date, status, '日期與狀態');
      await expectNoOverlap(label, date, '行程名稱與日期');
      const [db, sb, lb] = [
        (await date.boundingBox())!,
        (await status.boundingBox())!,
        (await label.boundingBox())!
      ];
      expect(db.y, '日期在名稱下方').toBeGreaterThanOrEqual(lb.y + lb.height - 0.5);
      expect(sb.x, '狀態在日期右側').toBeGreaterThanOrEqual(db.x + db.width);
      const statusContrast = await contrastOf(status);
      expect(statusContrast.ratio, '狀態文字對比').toBeGreaterThanOrEqual(4.5);
      await expectInside(date, row, '日期');
      await expectInside(status, row, '狀態');
      await expectNoHorizontalOverflow(page);
      return { label: lb, date: db, status: sb, statusContrast };
    });
  });

  // fix-batch14 L2（全專案原生 <button> 盤點）：題目列 5 顆按鈕沒有任何底色 / 框線重設（灰底、outset 框、系統字）
  test('L2：問卷題目列的排序 / 啟停 / 編輯 / 刪除為專案按鈕樣式且不換行', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await page.route('**/api/sitter/questions', (route) =>
      route.fulfill(
        json([
          {
            id: 'q-l2-1',
            questionText: '貓咪是否有固定的飲食時間？',
            answerType: 'RADIO',
            options: ['有', '沒有'],
            required: true,
            sortOrder: 0,
            isActive: true,
            version: 0
          },
          {
            id: 'q-l2-2',
            questionText: '有沒有特別需要注意的行為？',
            answerType: 'TEXTAREA',
            options: [],
            required: false,
            sortOrder: 1,
            isActive: false,
            version: 0
          }
        ])
      )
    );

    await step('第一題的五顆按鈕量測', page, async () => {
      await page.goto('/sitter/questions');
      const looks: Record<string, unknown> = {};
      for (const [id, text] of [
        ['question-move-up-q-l2-1', '↑'],
        ['question-move-down-q-l2-1', '↓'],
        ['question-toggle-active-q-l2-1', '停用'],
        ['question-edit-q-l2-1', '編輯']
      ]) {
        const btn = page.getByTestId(id);
        await expect(btn).toHaveText(text);
        looks[id] = await expectProjectButton(btn, text);
        await expectSingleLine(btn, text);
      }
      const del = page.getByTestId('question-delete-q-l2-1');
      await expect(del).toHaveText('刪除');
      looks['question-delete-q-l2-1'] = await expectProjectButton(del, '刪除', 'danger-outline');
      await expectSingleLine(del, '刪除');
      // 第一題的「↑」停用（Button 停用 opacity 0.5），第二題已停用顯示「啟用」
      await expect(page.getByTestId('question-move-up-q-l2-1')).toBeDisabled();
      await expect(page.getByTestId('question-toggle-active-q-l2-2')).toHaveText('啟用');
      await expectNoHorizontalOverflow(page);
      return looks;
    });
  });

  // fix-batch14 L2：毛孩新增表單的「取消」是 className="btn-secondary"（未定義）的原生 <button>
  test('L2：毛孩新增表單「取消」為專案 Button secondary', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await page.route(
      (url) => url.pathname === '/api/pets',
      (route) => route.fulfill(json({ code: 200, message: 'OK', data: [] }))
    );

    await step('開啟新增表單，量測取消鈕', page, async () => {
      await page.goto('/pets');
      await page.getByTestId('btn-add-pet').first().click();
      const cancel = page.getByTestId('btn-cancel-add-pet');
      await expect(cancel).toHaveText('取消');
      const look = await expectProjectButton(cancel, '取消');
      await expectSingleLine(cancel, '取消');
      await expectNoOverlap(cancel, page.getByTestId('btn-save-pet'), '取消與儲存');
      await expectNoHorizontalOverflow(page);
      return look;
    });
  });

  // fix-batch14 L2：原生 <button> 不繼承字型（UA 13.33px 系統字）。global.css 加 button { font-family: inherit }
  test('L2：只有 inline 樣式的原生 <button>（訂單分頁籤）繼承頁面字型，不是系統字', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockOrderList(page, 'sitter', {});

    await step('分頁籤字型', page, async () => {
      await page.goto('/sitter/orders');
      const tab = page.getByTestId('sitter-orders-tab-active');
      await expect(tab).toHaveText('進行中');
      await expect(page.getByTestId('sitter-orders-empty')).toHaveText('尚無訂單');
      const fonts = await tab.evaluate((el) => ({
        button: getComputedStyle(el).fontFamily,
        parent: getComputedStyle(el.parentElement!).fontFamily
      }));
      expect(fonts.button, '分頁籤字型＝父層字型').toBe(fonts.parent);
      expect(fonts.button).toContain('Manrope');
      return fonts;
    });
  });
  // fix-batch14 N5（驗收 20261026-1517）：K4 / K6 讓 Button 吃到 .btn 基底與 fullWidth 後，以下畫面從未截圖驗證。
  // ORDER 重建後預約頁沒有「新增其他方案 → 返回上頁」流程，改為「新增日期群組」/「刪除此群組」
  // （Button secondary，SD-ORDER §9.1 `/booking/:sitterId`），量測同一組按鈕基底與單行
  test('N5：預約頁「新增日期群組」→「刪除此群組」單行、專案按鈕基底', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockLongNameBookingPage(page);

    await step('新增日期群組，量測新增鈕與刪除群組鈕', page, async () => {
      await page.goto(`/booking/${SITTER_ID}`);
      const add = page.getByTestId('public-booking-btn-add-group');
      await expect(add).toHaveText('新增日期群組');
      const group = await addBookingGroup(page);
      const remove = group.getByTestId('public-booking-group-0-btn-remove');
      await expect(remove).toHaveText('刪除此群組');
      const looks: Record<string, unknown> = {};
      for (const [btn, name] of [
        [add, '新增日期群組'],
        [remove, '刪除此群組']
      ] as const) {
        const look = await buttonLookOf(btn);
        expect(look.classes).toContain('btn');
        expect(look.fontFamily).toContain('Plus Jakarta Sans');
        expect(look.borderTopStyle, `${name} 沒有原生 outset 框`).toBe('none');
        await expectSingleLine(btn, name);
        const contrast = await contrastOf(btn);
        expect(contrast.ratio, `${name} 對比`).toBeGreaterThanOrEqual(4.5);
        looks[name] = { look, contrast };
      }
      await expectInside(remove, group, '刪除此群組');
      await expectNoHorizontalOverflow(page);
      return looks;
    });

    await step('點「刪除此群組」回到沒有群組的狀態，新增鈕仍在', page, async () => {
      await page.getByTestId('public-booking-group-0-btn-remove').click();
      await expect(page.getByTestId('public-booking-group-0')).toHaveCount(0);
      await expect(page.getByTestId('public-booking-btn-add-group')).toBeEnabled();
    });
  });

  // 2026-12-10 起依 SD-SUPPLY §9：SP1 / SP6、區域改縣市 + 行政區下拉、「新增服務區域」獨立一列、
  // 公開 / 隱藏為 role="switch"；原意（按鈕單行、不撐寬、輸入框不被擠扁、頭像 / 開關不變形）不變
  test('N5：保母公開檔案設定「新增」標籤 / 區域鈕單行、不撐寬、輸入框不被擠扁', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(
      page,
      'GET',
      '/api/sitter/profile',
      ok({
        sitterId: SITTER_ID,
        visibility: 'PUBLIC',
        displayName: `版面測試保母-${LONG_ID}`,
        bio: '版面測試',
        tags: ['貓咪專門'],
        serviceAreas: [{ city: '臺北市', district: '大安區' }]
      })
    );
    await mockApi(
      page,
      'GET',
      '/api/service-areas',
      ok({
        version: '2014-12-25',
        cities: [
          { city: '臺北市', districts: ['中正區', '大安區'] },
          { city: '新北市', districts: ['板橋區'] }
        ]
      })
    );

    await step('新增標籤 / 區域列量測', page, async () => {
      await page.goto('/sitter/profile-settings');
      await expect(page.getByTestId('sitter-profile-input-tag')).toBeVisible();
      const measured: Record<string, unknown> = {};
      const addTag = page.getByTestId('sitter-profile-btn-add-tag');
      await expect(addTag).toHaveText('新增');
      measured.addTag = await expectProjectButton(addTag, '新增標籤');
      await expectSingleLine(addTag, '新增標籤');
      const tagInput = page.getByTestId('sitter-profile-input-tag');
      await expectNoOverlap(addTag, tagInput, '新增標籤鈕與輸入框');
      const tagBox = (await tagInput.boundingBox())!;
      expect(tagBox.width, '標籤輸入框寬度').toBeGreaterThanOrEqual(80);

      await page.getByTestId('sitter-profile-input-city').selectOption('新北市');
      await page.getByTestId('sitter-profile-input-district').selectOption('板橋區');
      const addArea = page.getByTestId('sitter-profile-btn-add-area');
      await expect(addArea).toHaveText('新增服務區域');
      measured.addArea = await expectProjectButton(addArea, '新增服務區域');
      await expectSingleLine(addArea, '新增服務區域');
      for (const id of ['sitter-profile-input-city', 'sitter-profile-input-district']) {
        const box = (await page.getByTestId(id).boundingBox())!;
        expect(box.width, `${id} 寬度`).toBeGreaterThanOrEqual(80);
        await expectInside(page.getByTestId(id), page.locator('main'), id);
      }
      // 頭像與公開開關固定尺寸不被壓縮（過去頭像 66×96 橢圓、開關被擠窄）
      const avatar = (await page.getByTestId('sitter-profile-avatar-img').boundingBox())!;
      expect([Math.round(avatar.width), Math.round(avatar.height)], '頭像').toEqual([72, 72]);
      const toggle = page.getByTestId('sitter-profile-visibility-toggle');
      await expect(toggle).toHaveAttribute('role', 'switch');
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await expect(toggle).toHaveAttribute('data-visibility', 'PUBLIC');
      const track = (await toggle.boundingBox())!;
      expect(Math.round(track.width), '公開開關寬').toBe(52);
      measured.avatar = avatar;
      measured.toggle = track;
      const save = page.getByTestId('sitter-profile-btn-save');
      await expect(save).toHaveText('儲存');
      await expectSingleLine(save, '儲存');
      await expectNoHorizontalOverflow(page);
      return measured;
    });
  });

  test('N5：管理端敏感詞管理的新增 / 搜尋 / 分頁鈕單行、不撐寬', async ({ page }) => {
    await mockDemoSession(page, 'admin');
    await page.route(
      (url) => url.pathname === '/api/admin/forbidden-keywords',
      (route) =>
        route.fulfill(
          json({
            content: Array.from({ length: 20 }, (_, i) => ({
              keywordId: `kw-${i}`,
              keyword: `敏感詞${i}`,
              createdAt: '2026-10-20T00:00:00Z'
            })),
            page: 0,
            size: 20,
            totalElements: 22
          })
        )
    );

    await step('新增列、搜尋列、分頁列量測', page, async () => {
      await page.goto('/admin/forbidden-keywords');
      await expect(page.getByTestId('admin-keyword-page-label')).toHaveText('第 1 / 2 頁');
      const add = page.getByTestId('admin-keyword-btn-add');
      const search = page.getByTestId('admin-keyword-btn-search');
      const prev = page.getByTestId('admin-keyword-btn-prev');
      const next = page.getByTestId('admin-keyword-btn-next');
      await expect(add).toHaveText('新增');
      await expect(search).toHaveText('搜尋');
      await expect(prev).toHaveText('上一頁');
      await expect(next).toHaveText('下一頁');
      const looks = {
        search: await expectProjectButton(search, '搜尋'),
        prev: await expectProjectButton(prev, '上一頁'),
        next: await expectProjectButton(next, '下一頁')
      };
      for (const [l, name] of [
        [add, '新增'],
        [search, '搜尋'],
        [prev, '上一頁'],
        [next, '下一頁'],
        [page.getByTestId('admin-keyword-page-label'), '頁碼']
      ] as const) {
        await expectSingleLine(l, name);
      }
      await expect(prev).toBeDisabled();
      // 多欄表格改堆疊清單（SD-FRONTEND-SPEC §2.4）：每列在 main 內
      await expectInside(page.getByTestId('admin-keyword-row-kw-0'), page.locator('main'), '列');
      await expectNoOverlap(add, page.getByTestId('admin-keyword-input-add'), '新增鈕與輸入框');
      await expectNoOverlap(
        search,
        page.getByTestId('admin-keyword-input-search'),
        '搜尋鈕與輸入框'
      );
      const searchInput = (await page.getByTestId('admin-keyword-input-search').boundingBox())!;
      expect(searchInput.width, '搜尋框寬度').toBeGreaterThanOrEqual(80);
      await expectNoHorizontalOverflow(page);
      return { looks, searchInput };
    });
  });

  test('N5：管理端訂閱方案管理的查詢 / 覆寫鈕單行、不撐寬', async ({ page }) => {
    const subSitterId = '3d498178-14c0-4376-b81e-7fb02e6150a5';
    await mockDemoSession(page, 'admin');
    await page.route(
      (url) => url.pathname === `/api/admin/subscriptions/${subSitterId}`,
      (route) =>
        route.fulfill(
          json({
            sitterId: subSitterId,
            planTier: 'PRO',
            expiredAt: '2026-12-31T00:00:00Z',
            monthlyOrderCount: 3
          })
        )
    );

    await step('查詢一位保母後量測查詢鈕與覆寫鈕', page, async () => {
      await page.goto('/admin/subscription');
      await page.getByTestId('admin-sub-input-sitter-id').fill(subSitterId);
      await page.getByTestId('admin-sub-btn-lookup').click();
      await expect(page.getByTestId('admin-sub-select-plan')).toHaveValue('PRO');
      const lookup = page.getByTestId('admin-sub-btn-lookup');
      const save = page.getByTestId('admin-sub-btn-save');
      await expect(lookup).toHaveText('查詢');
      await expect(save).toHaveText('確認覆寫方案');
      await expectSingleLine(lookup, '查詢');
      await expectSingleLine(save, '確認覆寫方案');
      await expectNoOverlap(
        lookup,
        page.getByTestId('admin-sub-input-sitter-id'),
        '查詢鈕與輸入框'
      );
      const input = (await page.getByTestId('admin-sub-input-sitter-id').boundingBox())!;
      expect(input.width, 'UUID 輸入框寬度').toBeGreaterThanOrEqual(120);
      await expectNoHorizontalOverflow(page);
      return {
        lookup: await buttonLookOf(lookup),
        save: await buttonLookOf(save),
        input
      };
    });
  });
});
