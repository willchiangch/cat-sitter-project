import { expect, type Locator, type Page } from '@playwright/test';
import type { AccountSnapshot, PaymentView } from '../../src/api/orderApi';
import { MOCK_ACCOUNT_SNAPSHOT } from './orderFixtures';

/**
 * 付款區塊收款帳號快照與服務期間的共用斷言（mock spec 與 journey spec 共用）。
 *
 * 收款帳號快照（PRD-007 BR-2、SD-ORDER §6.3 E10「快照可見規則」、§9.2「收款帳號快照」，M41）：
 * - 「快照四欄」= `payment-block-{paymentId}` 可見後，其內 `payment-account-snapshot` 恰 1 個且含四欄值。
 * - 「快照為 0」= 先斷言 `payment-block-{paymentId}` 可見（不可見即失敗，不得以數量 0 放行），
 *   再斷言其內 `payment-account-snapshot` 數量 0、且容器內不含帳號與戶名。
 * - API 面：有快照 = `accountSnapshot` 與帳號 toEqual；無快照 = `not.toHaveProperty('accountSnapshot')`
 *   （§6.1 null 不輸出，欄位不存在；不得用 toBeNull）。
 *
 * 服務期間（PRD-009 BR-27、SD-FRONTEND-SPEC §6.4.2、SD-ORDER §9.3，M41）：三頁 testid 見 {@link SERVICE_PERIOD_TESTID}。
 */

/** TS-007 / TS-009 / TS-020 帳號 X（812 / 台北分行 / 12345678901 / 王小明） */
export const ACCOUNT_X: Readonly<Required<AccountSnapshot>> = MOCK_ACCOUNT_SNAPSHOT;

const fields = (a: AccountSnapshot) =>
  [a.bankCode, a.branch, a.accountNumber, a.accountName].filter((v): v is string => !!v);

/** 「快照四欄」：容器可見、快照恰 1 個且含四欄值；回傳量測值供證據 JSON */
export async function expectSnapshotFour(block: Locator, account: AccountSnapshot = ACCOUNT_X) {
  await expect(block).toBeVisible();
  const snap = block.getByTestId('payment-account-snapshot');
  await expect(snap).toHaveCount(1);
  for (const v of fields(account)) await expect(snap).toContainText(v);
  return { snapshotCount: await snap.count(), snapshot: await snap.innerText() };
}

/** 「快照為 0」：容器先可見，再斷言快照數量 0、容器內不含帳號與戶名 */
export async function expectSnapshotZero(block: Locator, account: AccountSnapshot = ACCOUNT_X) {
  await expect(block).toBeVisible();
  const snap = block.getByTestId('payment-account-snapshot');
  await expect(snap).toHaveCount(0);
  if (account.accountNumber) await expect(block).not.toContainText(account.accountNumber);
  if (account.accountName) await expect(block).not.toContainText(account.accountName);
  return { blockVisible: true, snapshotCount: await snap.count() };
}

/** API：該筆 payment 存在且 `accountSnapshot` 四欄 = account */
export function expectApiSnapshot(
  p: PaymentView | undefined,
  account: AccountSnapshot = ACCOUNT_X
): PaymentView {
  expect(p, 'payment 應存在').toBeTruthy();
  expect(p?.accountSnapshot).toEqual(account);
  return p as PaymentView;
}

/** API：該筆 payment 存在且回應不含 `accountSnapshot` 欄位（不是 null） */
export function expectApiNoSnapshot(p: PaymentView | undefined): PaymentView {
  expect(p, 'payment 應存在').toBeTruthy();
  expect(p).not.toHaveProperty('accountSnapshot');
  return p as PaymentView;
}

/** 依 paymentId 取一筆（找不到即失敗） */
export function paymentOf(pays: PaymentView[] | undefined, paymentId: string): PaymentView {
  const p = (pays ?? []).find((x) => x.paymentId === paymentId);
  expect(p, `payment ${paymentId}`).toBeTruthy();
  return p as PaymentView;
}

// ---------------- 服務期間 ----------------

export type ServicePeriodView = 'OWNER' | 'SITTER' | 'ADMIN';

/** 三頁頁首服務期間 testid（SD-ORDER §9.3，M41；testid 落在值的 span） */
export const SERVICE_PERIOD_TESTID: Record<ServicePeriodView, string> = {
  OWNER: 'owner-order-detail-service-period',
  SITTER: 'sitter-order-detail-service-period',
  ADMIN: 'admin-order-service-period'
};

/**
 * 服務期間期望文字（SD-FRONTEND-SPEC §6.4.2）：同一天只顯示一個日期，否則「{first} ~ {last}」。
 * 刻意不 import `src/utils/servicePeriod`：期望值要獨立於被測實作。
 */
export const servicePeriodText = (first: string, last: string = first): string =>
  first === last ? first : `${first} ~ ${last}`;

/** 頁首服務期間文字 = servicePeriodText(first, last)；回傳 testid 與實際文字 */
export async function expectServicePeriod(
  page: Page,
  view: ServicePeriodView,
  first: string,
  last: string = first
) {
  const testId = SERVICE_PERIOD_TESTID[view];
  const el = page.getByTestId(testId);
  await expect(el).toHaveText(servicePeriodText(first, last));
  return { testId, text: await el.innerText() };
}

/** 原預約首末日（送單時的 groups[].dates 取最早 / 最晚；不以當下 serverTime 重算） */
export function bookedPeriod(groups: { dates: string[] }[]): { first: string; last: string } {
  const all = groups.flatMap((g) => g.dates).sort();
  expect(all.length, '送單日期不可為空').toBeGreaterThan(0);
  return { first: all[0], last: all[all.length - 1] };
}
