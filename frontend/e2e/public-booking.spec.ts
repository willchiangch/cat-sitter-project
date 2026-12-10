import { test, expect, type Page } from '@playwright/test';
import type {
  BookingContext,
  BookingQuestion,
  CreateOrderRequest,
  OrderDetail
} from '../src/api/orderApi';
import { step } from './support/evidence';
import {
  assertNoUnmockedApi,
  mockDemoSession,
  mockSessionApis,
  unsignedJwt
} from './support/mockSession';
import {
  apiPath,
  buildSitterPublicProfile,
  errorReply,
  mockApi,
  ok,
  type MockCalls
} from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addDaysYmd,
  buildBookingContext,
  buildBookingPlan,
  buildCreateOrderResponse,
  buildOrderDetail,
  taipeiDate
} from './support/orderFixtures';

/**
 * TS-005 公開預約頁與送出預約（mock）。
 * TS-005 整份為旅程型（打真後端）；本檔只放「畫面依 E31 / E1 回應渲染、前端組 E1 請求」可在 mock 下驗證的步驟：
 * PB-01、PB-02、PB-04、PB-07、PB-11、PB-19、PB-28、PB-32、PB-34~37、PB-39、PB-46~49、PB-53、PB-56、PB-58、
 * PB-60~62、PB-64、PB-70、PB-71、PB-76、PB-77、PB-79、PB-86、PB-E02。門禁 / 權限 / 冪等 / 通知 / 我的最愛等
 * 後端行為由 journey `public-booking-*.spec.ts` 與後端 IT 負責。
 * （取代舊 client-booking.spec.ts、public-booking-questionnaire.spec.ts：舊端點 / 舊契約。）
 */

const SITTER_ID = 'a0000005-0000-4000-8000-00000000517e';
const TODAY = taipeiDate(MOCK_SERVER_TIME);
const D = (n: number) => addDaysYmd(TODAY, n);
const slash = (ymd: string) => ymd.replace(/-/g, '/');

const P1 = buildBookingPlan({
  planId: 'plan-p1',
  title: '貓咪到府',
  unitPrice: 500,
  petTypes: ['CAT']
});
const P2 = buildBookingPlan({
  planId: 'plan-p2',
  title: '狗狗到府',
  unitPrice: 800,
  petTypes: ['DOG']
});
const P3 = buildBookingPlan({
  planId: 'plan-p3',
  title: '一般到府',
  unitPrice: 500,
  petTypes: ['CAT']
});

const PET_A = { id: 'pet-a', name: '貓 A', species: 'CAT' };
const PET_B = { id: 'pet-b', name: '貓 B', species: 'CAT' };
const PET_C = { id: 'pet-c', name: '狗 C', species: 'DOG' };

const Q1: BookingQuestion = {
  questionId: 'q1',
  text: '貓咪是否會咬人',
  type: 'RADIO',
  options: ['是', '否'],
  required: true,
  sortOrder: 1
};
const Q2: BookingQuestion = {
  questionId: 'q2',
  text: '餵食習慣',
  type: 'INPUT',
  required: true,
  sortOrder: 2
};
const Q3: BookingQuestion = {
  questionId: 'q3',
  text: '其他備註',
  type: 'TEXTAREA',
  required: false,
  sortOrder: 3
};
const Q5: BookingQuestion = {
  questionId: 'q5',
  text: '是否同意拍照',
  type: 'INPUT',
  required: true,
  sortOrder: 4
};

const ctxOf = (overrides: Partial<BookingContext> = {}): BookingContext =>
  buildBookingContext({ sitterId: SITTER_ID, plans: [P1, P2], ...overrides });

interface BookingMock {
  e31: { authorization: string | undefined }[];
  e1: MockCalls;
}

/**
 * 預約頁會打的 API：E31、公開檔案（頁首）、我的最愛（登入飼主）、毛孩（登入飼主）、E1，
 * 以及送單成功後落地的 `/owner/orders/{orderId}`（E2）。本檔局部 helper。
 */
async function mockBookingPage(
  page: Page,
  opts: {
    /** authorized = 請求帶 Authorization（匿名 / 登入飼主回不同內容） */
    ctx: (authorized: boolean) => BookingContext;
    pets?: { id: string; name: string; species: string }[];
    e1?: Parameters<typeof mockApi>[3];
  }
): Promise<BookingMock> {
  const e31: BookingMock['e31'] = [];
  await mockApi(page, 'GET', apiPath.bookingContext(SITTER_ID), (req) => {
    const authorization = req.headers()['authorization'];
    e31.push({ authorization });
    return ok(opts.ctx(!!authorization));
  });
  // 頁首 SP5（SD-SUPPLY §6.3）與 E31 同一個 bookability：受限時只回 sitterId / bookability
  await mockApi(page, 'GET', apiPath.sitterPublicProfile(SITTER_ID), (req) =>
    ok(buildSitterPublicProfile(SITTER_ID, opts.ctx(!!req.headers()['authorization']).bookability))
  );
  await mockApi(page, 'GET', '/api/owner/favorites', ok([]));
  await mockApi(page, 'GET', '/api/pets', ok({ data: opts.pets ?? [PET_A, PET_B, PET_C] }));
  const e1 = await mockApi(
    page,
    'POST',
    apiPath.orders(),
    opts.e1 ?? ok(buildCreateOrderResponse({ orderId: 'order-new', baseAmount: 4600 }), 201)
  );
  await mockApi(page, 'GET', /^\/api\/orders\/order-new(-\d)?$/, (_r, url) =>
    ok(
      buildOrderDetail({
        orderId: url.pathname.split('/').pop()!,
        role: 'OWNER',
        status: 'PENDING',
        counterpart: { userId: SITTER_ID, displayName: '王保母' }
      } satisfies Partial<OrderDetail>)
    )
  );
  return { e31, e1 };
}

const group = (page: Page, i: number) => page.getByTestId(`public-booking-group-${i}`);
const submitBtn = (page: Page) => page.getByTestId('public-booking-btn-submit');
const estimate = (page: Page) => page.getByTestId('public-booking-estimate-amount');

/** 在群組 i 的月曆點選日期（必要時往後翻月） */
async function pickDate(page: Page, i: number, ymd: string) {
  const btn = page.getByTestId(`public-booking-group-${i}-date-${ymd}`);
  for (let n = 0; n < 14 && (await btn.count()) === 0; n++) {
    await group(page, i).getByRole('button', { name: '下個月' }).click();
  }
  await btn.click();
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
}

async function addGroup(page: Page, planId: string) {
  const before = await page
    .locator('[data-testid^="public-booking-group-"][data-testid$="-plan"]')
    .count();
  await page.getByTestId(`public-booking-plan-card-${planId}-btn-add`).click();
  await expect(group(page, before)).toBeVisible();
  return before;
}

const e1Body = (calls: MockCalls, i = 0) => calls[i].body as CreateOrderRequest;

test.afterEach(({ page }) => assertNoUnmockedApi(page));

test.describe('TS-005 §2.1 預約頁可預約判斷與門禁畫面', () => {
  test('PB-01 / PB-02：匿名瀏覽與試算、送出導向登入、登入後回本頁保留內容', async ({ page }) => {
    await mockSessionApis(page);
    const m = await mockBookingPage(page, {
      ctx: (authorized) =>
        ctxOf({
          plans: [P1, P2],
          ...(authorized
            ? {
                questionnaire: {
                  required: true,
                  questions: [{ ...Q3, questionId: 'qa', text: '其他說明', sortOrder: 1 }]
                }
              }
            : {})
        }),
      pets: [PET_A]
    });
    await mockApi(
      page,
      'POST',
      '/api/auth/login',
      ok({ accessToken: unsignedJwt({ role: 'OWNER', sub: 'owner-x' }), refreshToken: 'mock-r' })
    );

    await step(
      'PB-01 匿名開預約頁：2 張方案卡、試算 $ 500、無毛孩與問卷、E31 無 token',
      page,
      async () => {
        await page.goto(`/booking/${SITTER_ID}`);
        await expect(page.getByTestId(`public-booking-plan-card-${P1.planId}`)).toBeVisible();
        await expect(
          page.locator('[data-testid^="public-booking-plan-card-"][data-testid$="-btn-add"]')
        ).toHaveCount(2);
        await expect(page.getByTestId('public-booking-login-hint')).toHaveText(
          '送出前需先登入，登入後會回到此頁並保留已選內容'
        );
        await addGroup(page, P1.planId);
        await pickDate(page, 0, D(4));
        await expect(estimate(page)).toHaveText('$ 500');
        await expect(
          page.locator('[data-testid^="public-booking-group-0-pet-checkbox-"]')
        ).toHaveCount(0);
        await expect(page.locator('[data-testid^="public-booking-question-"]')).toHaveCount(0);
        expect(m.e31.length).toBeGreaterThan(0);
        expect(m.e31.every((r) => r.authorization === undefined)).toBe(true);
        return { e31Authorization: m.e31.map((r) => r.authorization ?? null) };
      }
    );

    await step('PB-02 匿名點送出：導向登入頁並帶 redirect，未發出 E1', page, async () => {
      await submitBtn(page).click();
      await expect(page).toHaveURL(
        new RegExp(`/login\\?redirect=${encodeURIComponent(`/booking/${SITTER_ID}`)}$`)
      );
      await expect(page.getByTestId('login-email-input')).toBeVisible();
      expect(m.e1).toHaveLength(0);
    });

    await step(
      'PB-02 以 owner-X 登入：回到預約頁，群組 0 保留 P1 與 D+4，毛孩已勾選、出現問卷',
      page,
      async () => {
        await page.getByTestId('login-email-input').fill('owner-x@e2e-journey.test');
        await page.getByTestId('login-password-input').fill('Passw0rd!');
        await page.getByTestId('login-submit-btn').click();
        await expect(page).toHaveURL(new RegExp(`/booking/${SITTER_ID}$`));
        await expect(group(page, 0)).toBeVisible();
        await expect(page.getByTestId('public-booking-group-0-plan')).toHaveValue(P1.planId);
        await expect(page.getByTestId(`public-booking-group-0-date-${D(4)}`)).toHaveAttribute(
          'aria-pressed',
          'true'
        );
        await expect(
          page.getByTestId(`public-booking-group-0-pet-checkbox-${PET_A.id}`)
        ).toBeChecked();
        await expect(page.getByTestId('public-booking-question-qa')).toBeVisible();
        expect(m.e1).toHaveLength(0);
      }
    );
  });

  for (const [id, bookability, message, plansVisible] of [
    ['PB-04', 'NOT_VERIFIED', '此保母尚未完成實名認證，暫不開放預約', false],
    ['PB-07', 'UNAVAILABLE', '保母目前不開放預約', false],
    ['PB-19', 'PAUSED', '保母目前暫停接受新預約', true],
    ['PB-28', 'SELF', '這是您自己的預約頁，無法預約', true]
  ] as const) {
    test(`${id}：bookability=${bookability} → 「${message}」`, async ({ page }) => {
      await mockDemoSession(page, 'client');
      await mockBookingPage(page, {
        ctx: () => ctxOf({ bookability, plans: plansVisible ? [P1, P2] : [] })
      });
      await step(
        `${id} 開預約頁：不可預約訊息、方案卡${plansVisible ? '可見且送出停用' : '數量 0'}`,
        page,
        async () => {
          await page.goto(`/booking/${SITTER_ID}`);
          await expect(page.getByTestId('public-booking-unavailable-message')).toHaveText(message);
          const cards = page.locator(
            '[data-testid^="public-booking-plan-card-"][data-testid$="-btn-add"]'
          );
          if (plansVisible) {
            await expect(cards).toHaveCount(2);
            await expect(submitBtn(page)).toBeDisabled();
          } else {
            await expect(cards).toHaveCount(0);
          }
        }
      );
    });
  }

  test('PB-11：方案卡集合與 E31 plans 一致（owner-X / owner-Y / 匿名）', async ({ page }) => {
    let plans = [P1, P2, P3];
    await mockSessionApis(page);
    await mockBookingPage(page, { ctx: () => ctxOf({ plans }) });
    const shownPlanIds = () =>
      page
        .locator('[data-testid^="public-booking-plan-card-"][data-testid$="-btn-add"]')
        .evaluateAll((els) =>
          els.map((e) =>
            (e.getAttribute('data-testid') ?? '')
              .replace('public-booking-plan-card-', '')
              .replace('-btn-add', '')
          )
        );
    for (const [viewer, list] of [
      ['owner-X', [P1, P2, P3]],
      ['owner-Y', [P3]],
      ['匿名', [P2, P3]]
    ] as const) {
      await step(`PB-11 ${viewer} 開預約頁：方案卡 = E31 plans`, page, async () => {
        plans = [...list];
        await page.goto(`/booking/${SITTER_ID}`);
        await expect(
          page.locator('[data-testid^="public-booking-plan-card-"][data-testid$="-btn-add"]')
        ).toHaveCount(list.length);
        const shown = await shownPlanIds();
        expect(shown).toEqual(list.map((p) => p.planId));
        return { viewer, shown };
      });
    }
  });

  test('PB-32：SITTER 身分開預約頁 → 提示切換為飼主、送出停用、不導頁', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const m = await mockBookingPage(page, { ctx: () => ctxOf() });
    await step(
      'PB-32 SITTER 選 P1、D+4：顯示「請切換為飼主身分後再預約」，送出停用',
      page,
      async () => {
        await page.goto(`/booking/${SITTER_ID}`);
        await addGroup(page, P1.planId);
        await pickDate(page, 0, D(4));
        await expect(page.getByText('請切換為飼主身分後再預約')).toBeVisible();
        await expect(submitBtn(page)).toBeDisabled();
        await expect(page).toHaveURL(new RegExp(`/booking/${SITTER_ID}$`));
        expect(m.e1).toHaveLength(0);
      }
    );
  });

  test('PB-E02：E31 回 404 → 「找不到此保母」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const randomId = 'f0000000-0000-4000-8000-00000000beef';
    await mockApi(page, 'GET', apiPath.bookingContext(randomId), errorReply(404, 'NOT_FOUND'));
    await mockApi(page, 'GET', apiPath.sitterPublicProfile(randomId), errorReply(404, 'NOT_FOUND'));
    await mockApi(page, 'GET', '/api/owner/favorites', ok([]));
    await mockApi(page, 'GET', '/api/pets', ok({ data: [PET_A] }));
    await step('PB-E02 開不存在保母的預約頁：顯示「找不到此保母」', page, async () => {
      await page.goto(`/booking/${randomId}`);
      await expect(page.getByRole('alert')).toContainText('找不到此保母');
    });
  });
});

test.describe('TS-005 §2.2 預約內容', () => {
  test('PB-34 ~ PB-36：兩個群組試算 $ 4,600、加毛孩不變、刪群組後 $ 3,000', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockBookingPage(page, { ctx: () => ctxOf() });

    await step(
      'PB-34 群組 0 = P1 D+4~D+6 每日 2 次只勾 A；群組 1 = P2 D+8、D+11 每日 1 次只勾 C',
      page,
      async () => {
        await page.goto(`/booking/${SITTER_ID}`);
        await addGroup(page, P1.planId);
        for (const d of [D(4), D(5), D(6)]) await pickDate(page, 0, d);
        await page.getByTestId('public-booking-group-0-daily-count').selectOption('2');
        await page.getByTestId(`public-booking-group-0-pet-checkbox-${PET_B.id}`).uncheck();
        await page.getByTestId(`public-booking-group-0-pet-checkbox-${PET_C.id}`).uncheck();
        await addGroup(page, P2.planId);
        await pickDate(page, 1, D(8));
        await pickDate(page, 1, D(11));
        await page.getByTestId(`public-booking-group-1-pet-checkbox-${PET_A.id}`).uncheck();
        await page.getByTestId(`public-booking-group-1-pet-checkbox-${PET_B.id}`).uncheck();
        await expect(group(page, 0)).toBeVisible();
        await expect(group(page, 1)).toBeVisible();
        await expect(estimate(page)).toHaveText('$ 4,600');
        await expect(page.getByText('最終總額由保母評估後確認')).toBeVisible();
      }
    );

    await step('PB-35 群組 0 再勾貓 B：試算仍 $ 4,600', page, async () => {
      await page.getByTestId(`public-booking-group-0-pet-checkbox-${PET_B.id}`).check();
      await expect(estimate(page)).toHaveText('$ 4,600');
    });

    await step('PB-36 刪除群組 1：群組 1 消失、試算 $ 3,000', page, async () => {
      await page.getByTestId('public-booking-group-1-btn-remove').click();
      await expect(group(page, 1)).toHaveCount(0);
      await expect(estimate(page)).toHaveText('$ 3,000');
    });
  });

  test('PB-37 / PB-39：日期選擇器範圍以 serverTime 為準（D-1 停用、D+0 可選、D+365 可選、D+366 停用）', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const m = await mockBookingPage(page, { ctx: () => ctxOf() });
    await step('PB-37 開日期選擇器：D-1 停用、D+0 可選', page, async () => {
      await page.goto(`/booking/${SITTER_ID}`);
      await addGroup(page, P1.planId);
      await expect(page.getByTestId(`public-booking-group-0-date-${D(0)}`)).toBeEnabled();
      await group(page, 0).getByRole('button', { name: '上個月' }).click();
      await expect(page.getByTestId(`public-booking-group-0-date-${D(-1)}`)).toBeDisabled();
      return { serverTime: MOCK_SERVER_TIME, today: D(0), e31Calls: m.e31.length };
    });
    await step('PB-39 翻到一年後：D+365 可選、D+366 停用', page, async () => {
      const target = page.getByTestId(`public-booking-group-0-date-${D(366)}`);
      for (let n = 0; n < 16 && (await target.count()) === 0; n++) {
        await group(page, 0).getByRole('button', { name: '下個月' }).click();
      }
      await expect(page.getByTestId(`public-booking-group-0-date-${D(365)}`)).toBeEnabled();
      await expect(target).toBeDisabled();
    });
  });

  test('PB-46 ~ PB-48：毛孩預設全勾、方案不適用提示、送出只帶勾選的毛孩', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const m = await mockBookingPage(page, {
      ctx: () => ctxOf(),
      e1: ok(buildCreateOrderResponse({ orderId: 'order-new', baseAmount: 800 }), 201)
    });
    await step('PB-46 新增群組 0：A、B、C 皆勾選，無已刪除毛孩 D', page, async () => {
      await page.goto(`/booking/${SITTER_ID}`);
      await addGroup(page, P1.planId);
      for (const p of [PET_A, PET_B, PET_C]) {
        await expect(page.getByTestId(`public-booking-group-0-pet-checkbox-${p.id}`)).toBeChecked();
      }
      await expect(page.getByTestId('public-booking-group-0-pet-checkbox-pet-d')).toHaveCount(0);
    });
    await step(
      'PB-47 取消 C、改選 P2（狗）、D+4、每日 1 次：出現寵物類型不符提示',
      page,
      async () => {
        await page.getByTestId(`public-booking-group-0-pet-checkbox-${PET_C.id}`).uncheck();
        await page.getByTestId('public-booking-group-0-plan').selectOption(P2.planId);
        await pickDate(page, 0, D(4));
        await expect(page.getByTestId('public-booking-pet-type-warning')).toHaveText(
          '您沒有適合此方案的寵物，請先至個人檔案新增或選擇其他方案'
        );
      }
    );
    await step('PB-48 點送出：導向 /owner/orders/{orderId}，E1 petIds = {A, B}', page, async () => {
      await submitBtn(page).click();
      await expect(page).toHaveURL(/\/owner\/orders\/order-new$/);
      await expect(page.getByTestId('order-status-badge')).toHaveText('待評估');
      expect(m.e1).toHaveLength(1);
      expect(e1Body(m.e1).groups[0].petIds.sort()).toEqual([PET_A.id, PET_B.id]);
      return { e1Body: m.e1[0].body };
    });
  });

  test('PB-49：飼主沒有毛孩 → 提示並停用送出', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockBookingPage(page, { ctx: () => ctxOf(), pets: [] });
    await step(
      'PB-49 選 P1、D+4：送出停用、「您尚未新增毛孩，請先至個人檔案新增」',
      page,
      async () => {
        await page.goto(`/booking/${SITTER_ID}`);
        await addGroup(page, P1.planId);
        await pickDate(page, 0, D(4));
        await expect(page.getByTestId('public-booking-no-pet-message')).toHaveText(
          '您尚未新增毛孩，請先至個人檔案新增'
        );
        await expect(submitBtn(page)).toBeDisabled();
      }
    );
  });

  test('PB-53：送出時方案已停用 → PLAN_NOT_BOOKABLE 提示', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const m = await mockBookingPage(page, {
      ctx: () => ctxOf(),
      e1: errorReply(422, 'PLAN_NOT_BOOKABLE')
    });
    await step(
      'PB-53 選 P1、D+4 送出：顯示「此方案目前無法預約，請重新整理後再選擇」',
      page,
      async () => {
        await page.goto(`/booking/${SITTER_ID}`);
        await addGroup(page, P1.planId);
        await pickDate(page, 0, D(4));
        await submitBtn(page).click();
        await expect(page.getByRole('alert')).toHaveText('此方案目前無法預約，請重新整理後再選擇');
        await expect(page).toHaveURL(new RegExp(`/booking/${SITTER_ID}$`));
        expect(m.e1).toHaveLength(1);
      }
    );
  });
});

test.describe('TS-005 §2.3 事前問卷與送出預約', () => {
  test('PB-56：兩群組送出 → E1 恰 1 次、expectedAmount=4600、不含 ownerId，導向訂單詳情', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const m = await mockBookingPage(page, { ctx: () => ctxOf() });
    await step(
      'PB-56 組好兩群組並送出：無問卷、導向 /owner/orders/{orderId}（評估中）',
      page,
      async () => {
        await page.goto(`/booking/${SITTER_ID}`);
        await addGroup(page, P1.planId);
        for (const d of [D(4), D(5), D(6)]) await pickDate(page, 0, d);
        await page.getByTestId('public-booking-group-0-daily-count').selectOption('2');
        await page.getByTestId(`public-booking-group-0-pet-checkbox-${PET_C.id}`).uncheck();
        await addGroup(page, P2.planId);
        await pickDate(page, 1, D(8));
        await pickDate(page, 1, D(11));
        await page.getByTestId(`public-booking-group-1-pet-checkbox-${PET_A.id}`).uncheck();
        await page.getByTestId(`public-booking-group-1-pet-checkbox-${PET_B.id}`).uncheck();
        await expect(page.locator('[data-testid^="public-booking-question-"]')).toHaveCount(0);
        await submitBtn(page).click();
        await expect(page).toHaveURL(/\/owner\/orders\/order-new$/);
        await expect(page.getByTestId('order-status-badge')).toHaveText('待評估');
        expect(m.e1).toHaveLength(1);
        const body = e1Body(m.e1);
        expect(body.expectedAmount).toBe(4600);
        expect(body).not.toHaveProperty('ownerId');
        expect(body.sitterId).toBe(SITTER_ID);
        expect(body.groups).toEqual([
          {
            planId: P1.planId,
            dates: [D(4), D(5), D(6)],
            dailyCount: 2,
            petIds: [PET_A.id, PET_B.id]
          },
          { planId: P2.planId, dates: [D(8), D(11)], dailyCount: 1, petIds: [PET_C.id] }
        ]);
        expect(m.e1[0].idempotencyKey).toBeTruthy();
        return { e1Body: body, idempotencyKeyPresent: !!m.e1[0].idempotencyKey };
      }
    );
  });

  test('PB-58：首日 D+4 → 回覆期限 D+4 00:00、無緊急提示', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockBookingPage(page, { ctx: () => ctxOf() });
    await step(
      'PB-58 選 P1、首日 D+4：「保母需於 {D+4} 00:00 前回覆，逾時將自動取消」',
      page,
      async () => {
        await page.goto(`/booking/${SITTER_ID}`);
        await addGroup(page, P1.planId);
        await pickDate(page, 0, D(4));
        await expect(page.getByTestId('public-booking-review-expires-at')).toHaveText(
          `保母需於 ${slash(D(4))} 00:00 前回覆，逾時將自動取消`
        );
        await expect(page.getByTestId('public-booking-urgent-hint')).toHaveCount(0);
      }
    );
  });

  test('PB-60：首日 = 今天 → 緊急提示、回覆期限 = serverTime + 2h', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockBookingPage(page, { ctx: () => ctxOf() });
    await step('PB-60 選 P1、首日 D+0：緊急提示、期限 = serverTime + 2h', page, async () => {
      await page.goto(`/booking/${SITTER_ID}`);
      await addGroup(page, P1.planId);
      await pickDate(page, 0, D(0));
      await expect(page.getByTestId('public-booking-urgent-hint')).toHaveText(
        '距服務日很近，保母可能來不及回覆'
      );
      // MOCK_SERVER_TIME = 台北 10:00 → +2h = 12:00
      await expect(page.getByTestId('public-booking-review-expires-at')).toHaveText(
        `保母需於 ${slash(D(0))} 12:00 前回覆，逾時將自動取消`
      );
    });
  });

  test('PB-61 / PB-62：PRICE_CHANGED → 提示並更新試算，再送出以新 key 與新金額成功', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    let unit = 500;
    const m = await mockBookingPage(page, {
      ctx: () => ctxOf({ plans: [{ ...P1, unitPrice: unit }, P2] }),
      e1: [
        () => {
          unit = 600;
          return errorReply(409, 'PRICE_CHANGED', { baseAmount: 3600 });
        },
        ok(buildCreateOrderResponse({ orderId: 'order-new', baseAmount: 3600 }), 201)
      ]
    });
    await step(
      'PB-61 P1、D+4~D+6、每日 2 次（$ 3,000）送出：價格已更新提示、試算更新為 $ 3,600',
      page,
      async () => {
        await page.goto(`/booking/${SITTER_ID}`);
        await addGroup(page, P1.planId);
        for (const d of [D(4), D(5), D(6)]) await pickDate(page, 0, d);
        await page.getByTestId('public-booking-group-0-daily-count').selectOption('2');
        await expect(estimate(page)).toHaveText('$ 3,000');
        await submitBtn(page).click();
        await expect(page.getByRole('alert')).toHaveText('方案價格已更新，請確認新金額後再送出');
        await expect(estimate(page)).toHaveText('$ 3,600');
        expect(m.e1).toHaveLength(1);
        expect(e1Body(m.e1).expectedAmount).toBe(3000);
      }
    );
    await step('PB-62 再次送出：新 key、expectedAmount=3600，導向訂單詳情', page, async () => {
      await submitBtn(page).click();
      await expect(page).toHaveURL(/\/owner\/orders\/order-new$/);
      expect(m.e1).toHaveLength(2);
      expect(e1Body(m.e1, 1).expectedAmount).toBe(3600);
      expect(m.e1[1].idempotencyKey).not.toBe(m.e1[0].idempotencyKey);
      return { expectedAmounts: m.e1.map((c) => (c.body as CreateOrderRequest).expectedAmount) };
    });
  });

  test('PB-64：試算超過 $ 999,999 → 送出停用與金額上限提示', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const P9 = buildBookingPlan({
      planId: 'plan-p9',
      title: '高價方案',
      unitPrice: 6000,
      petTypes: ['CAT']
    });
    await mockBookingPage(page, { ctx: () => ctxOf({ plans: [P9] }), pets: [PET_A] });
    await step('PB-64 P9、D+1~D+60、每日 3 次：$ 1,080,000、送出停用、上限提示', page, async () => {
      await page.goto(`/booking/${SITTER_ID}`);
      await addGroup(page, P9.planId);
      for (let n = 1; n <= 60; n++) await pickDate(page, 0, D(n));
      await page.getByTestId('public-booking-group-0-daily-count').selectOption('3');
      await expect(estimate(page)).toHaveText('$ 1,080,000');
      await expect(submitBtn(page)).toBeDisabled();
      await expect(page.getByTestId('public-booking-amount-limit-message')).toHaveText(
        '單筆預約金額不可超過 $ 999,999，請拆成多筆預約'
      );
    });
  });

  test('PB-70 / PB-71：問卷依 sortOrder 顯示、必填未答時停用，作答後送出', async ({ page }) => {
    await mockDemoSession(page, 'client');
    const m = await mockBookingPage(page, {
      ctx: () => ctxOf({ questionnaire: { required: true, questions: [Q3, Q1, Q2] } }),
      e1: ok(buildCreateOrderResponse({ orderId: 'order-new', baseAmount: 500 }), 201)
    });
    await step(
      'PB-70 選 P1、D+4：依序 Q1、Q2、Q3，Q1、Q2 標必填，未答時送出停用',
      page,
      async () => {
        await page.goto(`/booking/${SITTER_ID}`);
        await addGroup(page, P1.planId);
        await pickDate(page, 0, D(4));
        const qs = page.locator('[data-testid^="public-booking-question-"]');
        await expect(qs).toHaveCount(3);
        const ids = await qs.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
        expect(ids).toEqual([
          'public-booking-question-q1',
          'public-booking-question-q2',
          'public-booking-question-q3'
        ]);
        await expect(page.getByTestId('public-booking-question-q1')).toContainText('必填');
        await expect(page.getByTestId('public-booking-question-q2')).toContainText('必填');
        await expect(page.getByTestId('public-booking-question-q3')).not.toContainText('必填');
        await expect(submitBtn(page)).toBeDisabled();
        return { order: ids };
      }
    );
    await step(
      'PB-71 Q1 選「是」、Q2 填「每天餵兩次」、Q3 留空送出：導向訂單詳情',
      page,
      async () => {
        await page.getByTestId('public-booking-question-q1').getByLabel('是').check();
        await page
          .getByTestId('public-booking-question-q2')
          .getByRole('textbox')
          .fill('每天餵兩次');
        await submitBtn(page).click();
        await expect(page).toHaveURL(/\/owner\/orders\/order-new$/);
        expect(e1Body(m.e1).answers).toEqual([
          { questionId: 'q1', value: '是' },
          { questionId: 'q2', value: '每天餵兩次' }
        ]);
        return { answers: e1Body(m.e1).answers };
      }
    );
  });

  test('PB-76 / PB-77：QUESTIONNAIRE_CHANGED → 提示、重新載入問卷並保留已填答案，補答後送出', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    const m = await mockBookingPage(page, {
      ctx: () => ctxOf({ questionnaire: { required: true, questions: [Q1, Q2, Q3] } }),
      e1: [
        errorReply(409, 'QUESTIONNAIRE_CHANGED', { questions: [Q1, Q2, Q3, Q5] }),
        ok(buildCreateOrderResponse({ orderId: 'order-new', baseAmount: 500 }), 201)
      ]
    });
    await step(
      'PB-76 填 Q1~Q3 後送出收到 QUESTIONNAIRE_CHANGED：提示、出現 Q5、已填答案保留',
      page,
      async () => {
        await page.goto(`/booking/${SITTER_ID}`);
        await addGroup(page, P1.planId);
        await pickDate(page, 0, D(4));
        await page.getByTestId('public-booking-question-q1').getByLabel('是').check();
        await page
          .getByTestId('public-booking-question-q2')
          .getByRole('textbox')
          .fill('每天餵兩次');
        await page.getByTestId('public-booking-question-q3').getByRole('textbox').fill('備註');
        await submitBtn(page).click();
        await expect(page.getByRole('alert')).toHaveText('保母的問卷已更新，請確認後再送出');
        await expect(page.getByTestId('public-booking-question-q5')).toBeVisible();
        await expect(page.getByTestId('public-booking-question-q1').getByLabel('是')).toBeChecked();
        await expect(
          page.getByTestId('public-booking-question-q2').getByRole('textbox')
        ).toHaveValue('每天餵兩次');
        await expect(
          page.getByTestId('public-booking-question-q3').getByRole('textbox')
        ).toHaveValue('備註');
        await expect(submitBtn(page)).toBeDisabled();
      }
    );
    await step('PB-77 補答 Q5「好」送出：導向訂單詳情', page, async () => {
      await page.getByTestId('public-booking-question-q5').getByRole('textbox').fill('好');
      await submitBtn(page).click();
      await expect(page).toHaveURL(/\/owner\/orders\/order-new$/);
      expect(m.e1).toHaveLength(2);
      expect(e1Body(m.e1, 1).answers).toContainEqual({ questionId: 'q5', value: '好' });
      return { answers: e1Body(m.e1, 1).answers };
    });
  });

  test('PB-79：選項被刪除 → QUESTIONNAIRE_CHANGED 提示', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockBookingPage(page, {
      ctx: () => ctxOf({ questionnaire: { required: true, questions: [Q1, Q2] } }),
      e1: errorReply(409, 'QUESTIONNAIRE_CHANGED', {
        questions: [{ ...Q1, options: ['是'] }, Q2]
      })
    });
    await step('PB-79 Q1 選「否」送出、保母已刪除「否」：顯示問卷已更新提示', page, async () => {
      await page.goto(`/booking/${SITTER_ID}`);
      await addGroup(page, P1.planId);
      await pickDate(page, 0, D(4));
      await page.getByTestId('public-booking-question-q1').getByLabel('否').check();
      await page.getByTestId('public-booking-question-q2').getByRole('textbox').fill('每天餵兩次');
      await submitBtn(page).click();
      await expect(page.getByRole('alert')).toHaveText('保母的問卷已更新，請確認後再送出');
      await expect(page.getByTestId('public-booking-question-q1').getByLabel('否')).toHaveCount(0);
    });
  });

  test('PB-86：熟客免填 → 不出現問卷', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockBookingPage(page, {
      ctx: () => ctxOf({ questionnaire: { required: false, exemptReason: 'REGULAR_OWNER' } })
    });
    await step('PB-86 選 P1、D+4：不出現 public-booking-question-*', page, async () => {
      await page.goto(`/booking/${SITTER_ID}`);
      await addGroup(page, P1.planId);
      await pickDate(page, 0, D(4));
      await expect(page.locator('[data-testid^="public-booking-question-"]')).toHaveCount(0);
      await expect(submitBtn(page)).toBeEnabled();
    });
  });
});
