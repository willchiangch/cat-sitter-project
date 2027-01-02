import { test, expect, type Page } from '@playwright/test';
import type { Ledger, LedgerOrder } from '../src/api/orderApi';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import { apiPath, mockApi, ok, type MockCalls } from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addDaysYmd,
  addMinutesIso,
  buildLedger,
  buildOrderCard,
  buildOrderDetail,
  buildOrderList,
  buildVisitList,
  taipeiDate,
  taipeiMonth
} from './support/orderFixtures';
import { servicePeriodText } from './support/paymentAssertions';

/**
 * TS-009 §2.4 保母帳務總覽（mock）：OC-60~OC-65；§2.6 OC-84（收款列服務期間取有效行程首末日，BR-27）。
 * 畫面依 E30 `serverMonth` / `totalIncome` / `orders` 渲染；「哪些訂單算收入」「淨額計算」由後端 E30 決定，
 * 由 journey `order-completion.spec.ts`（journeys/）與後端 IT 驗證。OC-66~68（400 / 權限 / 方案不影響）屬 API 斷言，不在本檔。
 */

const SERVER_MONTH = taipeiMonth(MOCK_SERVER_TIME);
const TODAY = taipeiDate(MOCK_SERVER_TIME);
const D = (n: number) => addDaysYmd(TODAY, n);
const L1 = 'b1c2d3e4-0000-4000-8000-000000000011';
const L4 = 'c4d5e6f7-0000-4000-8000-000000000044';
const tpe = (iso: string) =>
  new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

const l1: LedgerOrder = {
  orderId: L1,
  status: 'COMPLETED',
  ownerDisplayName: '飼主A',
  firstServiceDate: D(-3),
  lastServiceDate: D(-2),
  terminalAt: addMinutesIso(MOCK_SERVER_TIME, -120),
  netPaid: 1000
};
const l4: LedgerOrder = {
  orderId: L4,
  status: 'COMPLETED',
  ownerDisplayName: '飼主A',
  firstServiceDate: D(-3),
  lastServiceDate: D(-2),
  terminalAt: addMinutesIso(MOCK_SERVER_TIME, -10),
  netPaid: 0
};

/** E30：只有 serverMonth 有資料，其餘月份空（本檔局部 helper） */
async function mockLedgerByMonth(page: Page, current: () => Ledger): Promise<MockCalls> {
  return mockApi(page, 'GET', apiPath.ledger(), (_r, url) => {
    const month = url.searchParams.get('month') ?? '';
    return ok(
      month === SERVER_MONTH
        ? current()
        : buildLedger({ month, serverMonth: SERVER_MONTH, totalIncome: 0, orders: [] })
    );
  });
}

const item = (page: Page, id: string) => page.getByTestId(`sitter-ledger-item-${id}`);

test.afterEach(({ page }) => assertNoUnmockedApi(page));

test.describe('TS-009 §2.4 保母帳務總覽', () => {
  test('OC-60 ~ OC-62 / OC-64：預設月份、總收入、列內容、點列進詳情、調解後排序、切到無資料月份', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    let orders: LedgerOrder[] = [l1];
    const e30 = await mockLedgerByMonth(page, () =>
      buildLedger({ month: SERVER_MONTH, serverMonth: SERVER_MONTH, totalIncome: 1000, orders })
    );
    // OC-61 落地頁
    await mockApi(
      page,
      'GET',
      apiPath.order(L1),
      ok(
        buildOrderDetail({
          orderId: L1,
          role: 'SITTER',
          status: 'COMPLETED',
          completedAt: l1.terminalAt,
          counterpart: { userId: 'owner-a', displayName: '飼主A' }
        })
      )
    );
    await mockApi(
      page,
      'GET',
      apiPath.visits(L1),
      ok(buildVisitList([], { orderId: L1, orderStatus: 'COMPLETED' }))
    );
    await mockApi(page, 'GET', apiPath.modifications(L1), ok([]));

    await step(
      `OC-60 開 /sitter/ledger：月份 = serverMonth、總收入 $ 1,000、只有 L1 且欄位齊全（服務期間「${servicePeriodText(D(-3), D(-2))}」）`,
      page,
      async () => {
        await page.goto('/sitter/ledger');
        await expect(page.getByTestId('sitter-ledger-select-month')).toHaveValue(SERVER_MONTH);
        await expect(page.getByTestId('sitter-ledger-total-income')).toHaveText('$ 1,000');
        await expect(page.locator('[data-testid^="sitter-ledger-item-"]')).toHaveCount(1);
        const row = item(page, L1);
        await expect(row).toContainText(`#${L1.slice(0, 8).toUpperCase()}`);
        await expect(row).toContainText('飼主A');
        await expect(row).toContainText(servicePeriodText(D(-3), D(-2)));
        await expect(row.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(row).toContainText(tpe(l1.terminalAt!).slice(0, 10));
        await expect(row).toContainText('$ 1,000');
        expect(e30.at(-1)?.query.month).toBe(SERVER_MONTH);
        return { requestedMonths: e30.map((c) => c.query.month) };
      }
    );

    await step('OC-61 點 L1 列的訂單編號：導向 /sitter/orders/{L1}', page, async () => {
      await item(page, L1)
        .getByText(`#${L1.slice(0, 8).toUpperCase()}`)
        .click();
      await expect(page).toHaveURL(new RegExp(`/sitter/orders/${L1}$`));
      await expect(page.getByTestId('order-status-badge')).toHaveText('已結案');
    });

    await step(
      'OC-62 調解後重新整理帳務：L4（$ 0）在 L1 前、總收入仍 $ 1,000、無分頁元件',
      page,
      async () => {
        orders = [l4, l1];
        await page.goto('/sitter/ledger');
        const rows = page.locator('[data-testid^="sitter-ledger-item-"]');
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(0)).toHaveAttribute('data-testid', `sitter-ledger-item-${L4}`);
        await expect(rows.nth(1)).toHaveAttribute('data-testid', `sitter-ledger-item-${L1}`);
        await expect(item(page, L4).getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(item(page, L4)).toContainText('$ 0');
        await expect(page.getByTestId('sitter-ledger-total-income')).toHaveText('$ 1,000');
        await expect(page.getByRole('button', { name: /載入更多|下一頁/ })).toHaveCount(0);
      }
    );

    await step(
      'OC-64 月份選 serverMonth 往前 3 個月：總收入 $ 0、「本月沒有已結束的訂單」',
      page,
      async () => {
        const [y, m] = SERVER_MONTH.split('-').map(Number);
        const back3 = new Date(Date.UTC(y, m - 1 - 3, 1)).toISOString().slice(0, 7);
        await page.getByTestId('sitter-ledger-select-month').fill(back3);
        await expect(page.getByTestId('sitter-ledger-empty')).toHaveText('本月沒有已結束的訂單');
        await expect(page.getByTestId('sitter-ledger-total-income')).toHaveText('$ 0');
        expect(e30.some((c) => c.query.month === back3)).toBe(true);
        return { month: back3 };
      }
    );
  });

  test('OC-63：保母訂單歷史分頁不顯示總收入', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.sitterOrders(), (_r, url) =>
      ok(
        url.searchParams.get('tab') === 'HISTORY'
          ? buildOrderList([
              buildOrderCard({
                orderId: L1,
                status: 'COMPLETED',
                counterpartName: '飼主A',
                netPaid: 1000,
                terminalAt: l1.terminalAt
              })
            ])
          : buildOrderList()
      )
    );
    await step('OC-63 開 /sitter/orders 點歷史分頁：有 L1 卡片、無總收入', page, async () => {
      await page.goto('/sitter/orders');
      await page.getByTestId('sitter-orders-tab-history').click();
      await expect(page.getByTestId(`sitter-order-card-${L1}`)).toBeVisible();
      await expect(page.getByTestId('sitter-ledger-total-income')).toHaveCount(0);
      await expect(page.getByText('總收入')).toHaveCount(0);
    });
  });
});

test.describe('TS-009 §2.6 收款列服務期間（SP1）', () => {
  /** SP1 送單 d1 ~ d3；V1（d1）因變更 CANCELLED → E30 首末 = d2、d3 */
  const SP1 = 'd5e6f7a8-0000-4000-8000-000000000081';
  const SP = { d1: D(-2), d2: D(-1), d3: D(0) };

  test('OC-84：收款列 SP1 服務期間 = d2 ~ d3、不含 d1、已結案、$ 1,500', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const sp1: LedgerOrder = {
      orderId: SP1,
      status: 'COMPLETED',
      ownerDisplayName: '飼主A',
      firstServiceDate: SP.d2,
      lastServiceDate: SP.d3,
      terminalAt: addMinutesIso(MOCK_SERVER_TIME, -5),
      netPaid: 1500
    };
    const e30 = await mockLedgerByMonth(page, () =>
      buildLedger({
        month: SERVER_MONTH,
        serverMonth: SERVER_MONTH,
        totalIncome: 1500,
        orders: [sp1]
      })
    );
    const period = servicePeriodText(SP.d2, SP.d3);
    await step(
      `OC-84 開 /sitter/ledger：sitter-ledger-item-{SP1} 含「${period}」、不含 ${SP.d1}、已結案、$ 1,500`,
      page,
      async () => {
        await page.goto('/sitter/ledger');
        await expect(page.getByTestId('sitter-ledger-select-month')).toHaveValue(SERVER_MONTH);
        const row = item(page, SP1);
        await expect(row).toContainText(period);
        await expect(row).not.toContainText(SP.d1);
        await expect(row.getByTestId('order-status-badge')).toHaveText('已結案');
        await expect(row).toContainText('$ 1,500');
        expect(e30.at(-1)?.query.month).toBe(SERVER_MONTH);
        return { row: await row.innerText() };
      }
    );
  });
});

test.describe('TS-009 OC-65 瀏覽器時區 / 時鐘與伺服器月份不同', () => {
  test.use({ timezoneId: 'UTC' });

  test('OC-65：瀏覽器月份 ≠ serverMonth 時改以 serverMonth 查詢並選取', async ({ page }) => {
    // 瀏覽器時間 = 上個月最後一天（台北 23:00），伺服器已是 SERVER_MONTH
    await page.clock.setFixedTime(new Date(`${addDaysYmd(`${SERVER_MONTH}-01`, -1)}T15:00:00Z`));
    await mockDemoSession(page, 'sitter');
    const e30 = await mockLedgerByMonth(page, () =>
      buildLedger({
        month: SERVER_MONTH,
        serverMonth: SERVER_MONTH,
        totalIncome: 1000,
        orders: [l1]
      })
    );
    await step(
      'OC-65 UTC 時區開 /sitter/ledger：月份選單 = serverMonth、最後一次 E30 以 serverMonth 查詢',
      page,
      async () => {
        await page.goto('/sitter/ledger');
        await expect(page.getByTestId('sitter-ledger-select-month')).toHaveValue(SERVER_MONTH);
        await expect(item(page, L1)).toBeVisible();
        const months = e30.map((c) => c.query.month);
        expect(months.at(-1)).toBe(SERVER_MONTH);
        return { requestedMonths: months };
      }
    );
  });
});
