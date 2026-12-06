import { test, expect } from '@playwright/test';
import { step } from './support/evidence';
import { contrastOf } from './support/layout';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import { apiPath, mockApi, mockPayments, mockSubmissions, ok } from './support/mockApi';
import {
  buildOrderDetail,
  buildPayment,
  buildSubmission,
  buildVisitList
} from './support/orderFixtures';

/**
 * Backlog 第 3 批 U8（驗收 N3）迴歸，TS-007 §0 指定保留並改指向新付款區塊：
 * 保母訂單詳情付款區塊（`payment-block-{paymentId}`）的「駁回憑證」`btn-reject-payment` 必須是實色底、
 * 文字對背景對比度 ≥ 4.5:1（WCAG AA）。過去是棕字配 .btn-primary 金色漸層。
 */
const ORDER_ID = 'a0000007-0000-4000-8000-0000000000a8';
const PAY_ID = 'payment-a8';

test.afterEach(({ page }) => assertNoUnmockedApi(page));

test('U8：付款區塊「駁回憑證」按鈕實色底、對比度 ≥ 4.5:1', async ({ page }) => {
  await mockDemoSession(page, 'sitter');
  const payment = buildPayment({
    paymentId: PAY_ID,
    amount: 1200,
    status: 'SUBMITTED',
    currentSubmissionId: 'sub-a8',
    allowedActions: ['VERIFY', 'REJECT']
  });
  await mockApi(
    page,
    'GET',
    apiPath.order(ORDER_ID),
    ok(
      buildOrderDetail({
        orderId: ORDER_ID,
        role: 'SITTER',
        status: 'PENDING_PAYMENT',
        baseAmount: 1200,
        payments: [payment],
        allowedActions: []
      })
    )
  );
  await mockPayments(page, ORDER_ID, [payment]);
  await mockSubmissions(page, ORDER_ID, PAY_ID, [buildSubmission({ submissionId: 'sub-a8' })]);
  await mockApi(
    page,
    'GET',
    apiPath.visits(ORDER_ID),
    ok(buildVisitList([], { orderId: ORDER_ID }))
  );

  await step('保母訂單詳情付款區塊：駁回憑證按鈕的實際渲染對比度', page, async () => {
    await page.goto(`/sitter/orders/${ORDER_ID}`);
    const btn = page.getByTestId(`payment-block-${PAY_ID}`).getByTestId('btn-reject-payment');
    await expect(btn).toBeVisible();
    await expect(btn).toHaveText('駁回憑證');
    const result = await contrastOf(btn);
    // 有漸層時 backgroundColor 不代表實際看到的底色，算出來的對比度沒有意義
    expect(result.backgroundImage).toBe('none');
    expect(result.ratio).toBeGreaterThanOrEqual(4.5);
    return result;
  });
});
