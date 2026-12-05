import { test, expect, type Page } from '@playwright/test';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import {
  apiPath,
  errorReply,
  mockApi,
  mockCareLog,
  mockModificationHistory,
  mockOrderDetail,
  mockVisits,
  ok,
  type MockCalls
} from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addMinutesIso,
  buildOrderDetail,
  buildSitterCareLog,
  buildVisitDetail,
  buildVisitList,
  buildVisitRow,
  taipeiDate
} from './support/orderFixtures';
import type { ChecklistItem, VisitDetail } from '../src/api/fulfillApi';

/**
 * TS-028 行程單日 SOP 檢核項 —— mock 版（只涵蓋畫面行為）。
 *
 * TS-028 整份是旅程型；這支只驗服務面板檢核項區塊（新增 / 刪除 / 拖曳排序 / 打勾的請求與畫面、
 * 可編輯時機的元素顯示、409 / 400 文案）與飼主訂單詳情的唯讀檢核項。初始帶入（O1 建單交易內）、
 * 寫入窗口判斷順序、越權、冪等回放、與排程的先後由 journeys/visit-checklist.spec.ts 與後端整合測試負責。
 */

const O = 'order-1';
const D0 = taipeiDate(MOCK_SERVER_TIME);
const tpe = (iso: string) =>
  new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

const EDIT: VisitDetail['allowedActions'] = ['START', 'RENAME', 'EDIT_CHECKLIST'];
const RUNNING: VisitDetail['allowedActions'] = [
  'COMPLETE',
  'RENAME',
  'EDIT_CHECKLIST',
  'CHECK_ITEM',
  'EDIT_CARE_LOG'
];

const items = (visitId: string, titles: string[], checked: number[] = []): ChecklistItem[] =>
  titles.map((title, i) => ({
    itemId: `${visitId}-i${i + 1}`,
    title,
    sortOrder: i,
    isCompleted: checked.includes(i),
    ...(checked.includes(i) ? { checkedAt: MOCK_SERVER_TIME } : {}),
    createdSource: 'SYSTEM'
  }));
const FEED = ['餵乾糧', '換貓砂', '清水碗'];

/**
 * 有狀態的檢核項 mock：F2 依目前 store 回應；F9 / F10 / F11 / F12 改 store 並記錄請求。
 * `status` / `allowedActions` 可在測試中途改（模擬開始行程後重抓）。
 */
async function checklistPanel(
  page: Page,
  init: {
    visitId: string;
    items: ChecklistItem[];
    status?: string;
    allowedActions?: VisitDetail['allowedActions'];
    orderStatus?: string;
  }
) {
  const s = {
    items: [...init.items],
    status: init.status ?? 'PENDING',
    allowedActions: init.allowedActions ?? EDIT,
    orderStatus: init.orderStatus ?? 'CONFIRMED'
  };
  const v = init.visitId;
  const detail = (): VisitDetail => {
    const d = buildVisitDetail({
      orderId: O,
      visitId: v,
      name: '到府餵食',
      serviceDate: D0,
      status: s.status,
      orderStatus: s.orderStatus,
      dateReached: true,
      allowedActions: s.allowedActions,
      ...(s.status !== 'PENDING' ? { startedAt: addMinutesIso(MOCK_SERVER_TIME, -30) } : {}),
      checklist: {
        total: s.items.length,
        completed: s.items.filter((i) => i.isCompleted).length,
        items: s.items
      }
    });
    if (s.status !== 'PENDING') delete d.zombieAt;
    return d;
  };
  const f2 = await mockApi(page, 'GET', apiPath.visit(O, v), () => ok(detail()));
  let seq = s.items.length;
  const f9 = await mockApi(page, 'POST', apiPath.checklistItems(O, v), (req) => {
    const title = (req.postDataJSON() as { title: string }).title;
    const item: ChecklistItem = {
      itemId: `${v}-new${++seq}`,
      title,
      sortOrder: s.items.length,
      isCompleted: false,
      createdSource: 'SITTER'
    };
    s.items.push(item);
    return ok(item, 201);
  });
  const f10 = await mockApi(
    page,
    'DELETE',
    new RegExp(`^${apiPath.checklistItems(O, v)}/[^/]+$`),
    (_req, url) => {
      const id = decodeURIComponent(url.pathname.split('/').pop()!);
      s.items = s.items.filter((i) => i.itemId !== id).map((i, idx) => ({ ...i, sortOrder: idx }));
      return ok({ items: s.items });
    }
  );
  const f11 = await mockApi(page, 'PUT', apiPath.checklistOrder(O, v), (req) => {
    const ids = (req.postDataJSON() as { itemIds: string[] }).itemIds;
    s.items = ids.map((id, idx) => ({ ...s.items.find((i) => i.itemId === id)!, sortOrder: idx }));
    return ok({ items: s.items });
  });
  const f12 = await mockApi(
    page,
    'PUT',
    new RegExp(`^${apiPath.checklistItems(O, v)}/[^/]+/check$`),
    (req, url) => {
      const id = decodeURIComponent(url.pathname.split('/').slice(-2)[0]);
      const checked = (req.postDataJSON() as { checked: boolean }).checked;
      s.items = s.items.map((i) => {
        if (i.itemId !== id) return i;
        const next: ChecklistItem = { ...i, isCompleted: checked };
        if (checked) next.checkedAt = addMinutesIso(MOCK_SERVER_TIME, 1);
        else delete next.checkedAt;
        return next;
      });
      return ok(s.items.find((i) => i.itemId === id));
    }
  );
  return { state: s, f2, f9, f10, f11, f12 };
}

async function openPanel(page: Page, visitId: string) {
  await page.goto(`/sitter/orders/${O}/visits/${visitId}`);
  await expect(page.getByTestId('sitter-visit-panel-checklist')).toBeVisible();
}

const rowTitles = (page: Page) =>
  page
    .locator('[data-testid^="sitter-visit-panel-checklist-item-"]')
    .evaluateAll((els) =>
      els.map((e) => (e.querySelector(':scope > div > div:first-child') as HTMLElement).innerText)
    );

test.describe('TS-028 帶入、新增、刪除、排序（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('K-04 / K-05 面板：無檢核項顯示空狀態；P1 行程 3 項依序、無勾選時間', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await checklistPanel(page, { visitId: 'vx3', items: [] });
    await checklistPanel(page, { visitId: 'vx1', items: items('vx1', FEED) });
    await step('K-04 VX3「尚無檢核項，可新增照護項目」', page, async () => {
      await openPanel(page, 'vx3');
      await expect(page.getByTestId('sitter-visit-panel-checklist-empty')).toHaveText(
        '尚無檢核項，可新增照護項目'
      );
    });
    await step('K-05 VX1 依序「餵乾糧」「換貓砂」「清水碗」', page, async () => {
      await openPanel(page, 'vx1');
      await expect.poll(() => rowTitles(page)).toEqual(FEED);
      await expect(
        page.locator('[data-testid^="sitter-visit-panel-checklist-checked-at-"]')
      ).toHaveCount(0);
    });
  });

  test('K-06 飼主訂單詳情展開 VX1、VX3：3 項皆 data-checked=false；VX3「保母未設定檢核項」', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    await mockOrderDetail(
      page,
      buildOrderDetail({ orderId: O, role: 'OWNER', status: 'CONFIRMED', allowedActions: [] })
    );
    await mockModificationHistory(page, O, []);
    const list = buildVisitList(
      [
        buildVisitRow({
          visitId: 'vx1',
          serviceDate: D0,
          checklist: { total: 3, completed: 0, items: items('vx1', FEED) },
          careLog: { submitted: false }
        }),
        buildVisitRow({
          visitId: 'vx3',
          serviceDate: D0,
          name: '陪玩',
          checklist: { total: 0, completed: 0, items: [] },
          careLog: { submitted: false }
        })
      ],
      { orderId: O }
    );
    await mockVisits(page, list);
    await step('K-06 展開兩列', page, async () => {
      await page.goto(`/owner/orders/${O}`);
      await page
        .getByTestId('owner-order-detail-visit-row-vx1')
        .getByRole('button', { name: /檢核項/ })
        .click();
      const box = page.getByTestId('owner-order-detail-visit-checklist-vx1');
      const lis = box.locator('[data-testid^="owner-order-detail-visit-checklist-item-"]');
      await expect(lis).toHaveCount(3);
      for (const [i, t] of FEED.entries()) {
        await expect(lis.nth(i)).toContainText(t);
        await expect(lis.nth(i)).toHaveAttribute('data-checked', 'false');
      }
      await page
        .getByTestId('owner-order-detail-visit-row-vx3')
        .getByRole('button', { name: /檢核項/ })
        .click();
      await expect(page.getByTestId('owner-order-detail-visit-checklist-vx3')).toHaveText(
        '保母未設定檢核項'
      );
      return { f1: list.visits.map((v) => ({ visitId: v.visitId, checklist: v.checklist })) };
    });
  });

  test('K-10 / K-11 / K-15 新增「  餵乾糧 50g  」「換貓砂」：F9 帶 key、去頭尾空白；無「套用」入口', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const p = await checklistPanel(page, {
      visitId: 've2',
      items: [],
      status: 'IN_PROGRESS',
      allowedActions: RUNNING,
      orderStatus: 'IN_PROGRESS'
    });
    await mockCareLog(page, O, buildSitterCareLog({ visitId: 've2', deadlineAt: undefined }));
    await step('K-10 輸入「  餵乾糧 50g  」點新增 → 新增一列、空狀態消失', page, async () => {
      await openPanel(page, 've2');
      await page.getByTestId('sitter-visit-panel-checklist-input-new').fill('  餵乾糧 50g  ');
      await page.getByTestId('sitter-visit-panel-checklist-btn-add').click();
      await expect.poll(() => rowTitles(page)).toEqual(['餵乾糧 50g']);
      await expect(page.getByTestId('sitter-visit-panel-checklist-empty')).toHaveCount(0);
      await expect(
        page.locator('[data-testid^="sitter-visit-panel-checklist-check-"]').first()
      ).not.toBeChecked();
      expect(p.f9).toHaveLength(1);
      expect(p.f9[0].idempotencyKey).toBeTruthy();
      expect(p.f9[0].body).toEqual({ title: '餵乾糧 50g' });
      return { f9: { key: p.f9[0].idempotencyKey, body: p.f9[0].body } };
    });
    await step('K-11 新增「換貓砂」→ 兩列依序', page, async () => {
      await page.getByTestId('sitter-visit-panel-checklist-input-new').fill('換貓砂');
      await page.getByTestId('sitter-visit-panel-checklist-btn-add').click();
      await expect.poll(() => rowTitles(page)).toEqual(['餵乾糧 50g', '換貓砂']);
      expect(p.f9).toHaveLength(2);
      expect(p.f9[1].idempotencyKey).not.toBe(p.f9[0].idempotencyKey);
    });
    await step('K-15 頁面無任何含「套用」的按鈕或連結', page, async () => {
      await expect(page.getByRole('button', { name: /套用/ })).toHaveCount(0);
      await expect(page.getByRole('link', { name: /套用/ })).toHaveCount(0);
    });
  });

  test('K-16 / K-17 / K-19 開始 → 勾 I1 → 刪除 I1 → 拖曳 I3 到 I2 之前（F11 body [I3, I2]）', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const [I1, I2, I3] = ['ve1-i1', 've1-i2', 've1-i3'];
    const p = await checklistPanel(page, { visitId: 've1', items: items('ve1', FEED) });
    await mockCareLog(page, O, buildSitterCareLog({ visitId: 've1', deadlineAt: undefined }));
    const f3 = await mockApi(
      page,
      'POST',
      apiPath.visitAction(O, 've1', 'start'),
      (): ReturnType<typeof ok> => {
        p.state.status = 'IN_PROGRESS';
        p.state.orderStatus = 'IN_PROGRESS';
        p.state.allowedActions = RUNNING;
        return ok({
          visitId: 've1',
          status: 'IN_PROGRESS',
          orderStatus: 'IN_PROGRESS',
          startedAt: MOCK_SERVER_TIME
        });
      }
    );
    await step('K-16 開始行程 → 執行中；勾 I1', page, async () => {
      await openPanel(page, 've1');
      await page.getByTestId('sitter-visit-panel-btn-start').click();
      await expect(page.getByTestId('sitter-visit-panel-status')).toHaveText('執行中');
      await page.getByTestId(`sitter-visit-panel-checklist-check-${I1}`).click();
      await expect(page.getByTestId(`sitter-visit-panel-checklist-check-${I1}`)).toBeChecked();
      expect(f3).toHaveLength(1);
      expect(p.f12[0].body).toEqual({ checked: true });
    });
    await step('K-17 點刪除 I1（已勾、方案帶入）→ 剩「換貓砂」「清水碗」', page, async () => {
      await page.getByTestId(`sitter-visit-panel-checklist-btn-delete-${I1}`).click();
      await expect(page.getByTestId(`sitter-visit-panel-checklist-item-${I1}`)).toHaveCount(0);
      await expect.poll(() => rowTitles(page)).toEqual(['換貓砂', '清水碗']);
      expect(p.f10).toHaveLength(1);
      expect(p.f10[0].path).toBe(apiPath.checklistItem(O, 've1', I1));
    });
    await step(
      'K-19 拖曳 I3 到 I2 之前 → 「清水碗」「換貓砂」，F11 恰一次 body [I3, I2]',
      page,
      async () => {
        await page
          .getByTestId(`sitter-visit-panel-checklist-drag-${I3}`)
          .dragTo(page.getByTestId(`sitter-visit-panel-checklist-item-${I2}`));
        await expect.poll(() => rowTitles(page)).toEqual(['清水碗', '換貓砂']);
        expect(p.f11).toHaveLength(1);
        expect(p.f11[0].body).toEqual({ itemIds: [I3, I2] });
        return { f11Body: p.f11[0].body };
      }
    );
  });

  test('K-20 飼主展開 VE1：依序「清水碗」「換貓砂」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderDetail(
      page,
      buildOrderDetail({ orderId: O, role: 'OWNER', status: 'IN_PROGRESS', allowedActions: [] })
    );
    await mockModificationHistory(page, O, []);
    const reordered = items('ve1', ['清水碗', '換貓砂']);
    await mockVisits(
      page,
      buildVisitList(
        [
          buildVisitRow({
            visitId: 've1',
            serviceDate: D0,
            status: 'IN_PROGRESS',
            checklist: { total: 2, completed: 0, items: reordered },
            careLog: { submitted: false }
          })
        ],
        { orderId: O, orderStatus: 'IN_PROGRESS' }
      )
    );
    await step('K-20 順序', page, async () => {
      await page.goto(`/owner/orders/${O}`);
      await page
        .getByTestId('owner-order-detail-visit-row-ve1')
        .getByRole('button', { name: /檢核項/ })
        .click();
      const lis = page.getByTestId('owner-order-detail-visit-checklist-ve1').locator('li');
      await expect(lis.nth(0)).toContainText('清水碗');
      await expect(lis.nth(1)).toContainText('換貓砂');
    });
  });
});

test.describe('TS-028 可編輯時機、上限與格式（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  for (const c of [
    { id: 'VF1', status: 'DONE' },
    { id: 'VF2', status: 'CLOSED_BY_SYSTEM' }
  ]) {
    test(`K-24 ${c.id}（${c.status}）面板：唯讀清單 3 項，無新增 / 刪除 / 拖曳元素`, async ({
      page
    }) => {
      await mockDemoSession(page, 'sitter');
      const vid = c.id.toLowerCase();
      await checklistPanel(page, {
        visitId: vid,
        items: items(vid, FEED),
        status: c.status,
        allowedActions: [],
        orderStatus: 'IN_PROGRESS'
      });
      if (c.status === 'DONE')
        await mockCareLog(
          page,
          O,
          buildSitterCareLog({ visitId: vid, deadlineAt: undefined, editable: false })
        );
      await step(`K-24 ${c.id} 面板`, page, async () => {
        await openPanel(page, vid);
        await expect.poll(() => rowTitles(page)).toEqual(FEED);
        for (const sel of [
          'sitter-visit-panel-checklist-input-new',
          'sitter-visit-panel-checklist-btn-add'
        ])
          await expect(page.getByTestId(sel)).toHaveCount(0);
        await expect(
          page.locator('[data-testid^="sitter-visit-panel-checklist-btn-delete-"]')
        ).toHaveCount(0);
        await expect(
          page.locator('[data-testid^="sitter-visit-panel-checklist-drag-"]')
        ).toHaveCount(0);
      });
    });
  }

  test('K-25 輸入 3 個空白點新增：顯示「請輸入 1–50 字」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const p = await checklistPanel(page, {
      visitId: 'vf3',
      items: items('vf3', FEED),
      orderStatus: 'IN_PROGRESS'
    });
    await step('K-25 三個空白 → 點新增 → 提示', page, async () => {
      await openPanel(page, 'vf3');
      await page.getByTestId('sitter-visit-panel-checklist-input-new').fill('   ');
      const add = page.getByTestId('sitter-visit-panel-checklist-btn-add');
      if (await add.isEnabled()) await add.click();
      await expect(page.getByTestId('sitter-visit-panel-checklist')).toContainText(
        '請輸入 1–50 字'
      );
      return { f9Calls: p.f9.length };
    });
  });

  test('K-27 未重新整理的面板新增，行程已取消 → 409「此行程已結束，無法修改」', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const p = await checklistPanel(page, {
      visitId: 'vf3',
      items: items('vf3', FEED),
      orderStatus: 'IN_PROGRESS'
    });
    const f9 = await mockApi(
      page,
      'POST',
      apiPath.checklistItems(O, 'vf3'),
      errorReply(409, 'VISIT_STATE_CONFLICT', { currentVisitStatus: 'CANCELLED' })
    );
    await step('K-27 輸入「餵藥」點新增', page, async () => {
      await openPanel(page, 'vf3');
      await page.getByTestId('sitter-visit-panel-checklist-input-new').fill('餵藥');
      await page.getByTestId('sitter-visit-panel-checklist-btn-add').click();
      await expect(page.getByTestId('sitter-visit-panel-checklist').getByRole('alert')).toHaveText(
        '此行程已結束，無法修改'
      );
      expect(f9).toHaveLength(1);
      await expect.poll(() => rowTitles(page)).toEqual(FEED);
      return { f9Status: f9[0].status, rowsAfter: p.state.items.length };
    });
  });

  test('K-31 已有 20 項再新增「第21項」→ F9 400 → 「每個行程最多 20 項」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const twenty = items(
      'vg1',
      Array.from({ length: 20 }, (_, i) => `任務${String(i + 1).padStart(2, '0')}`)
    );
    await checklistPanel(page, { visitId: 'vg1', items: twenty, orderStatus: 'IN_PROGRESS' });
    const f9 = await mockApi(
      page,
      'POST',
      apiPath.checklistItems(O, 'vg1'),
      errorReply(400, 'VALIDATION_FAILED', { field: 'items', max: 20 })
    );
    await step('K-31 輸入「第21項」點新增', page, async () => {
      await openPanel(page, 'vg1');
      await page.getByTestId('sitter-visit-panel-checklist-input-new').fill('第21項');
      // TS K-31：頁面送出 F9 並由伺服器回 400（不是前端先停用新增鈕）
      await expect(page.getByTestId('sitter-visit-panel-checklist-btn-add')).toBeEnabled();
      await page.getByTestId('sitter-visit-panel-checklist-btn-add').click();
      await expect.poll(() => f9.length).toBe(1);
      await expect(page.getByTestId('sitter-visit-panel-checklist').getByRole('alert')).toHaveText(
        '每個行程最多 20 項'
      );
    });
  });

  for (const c of [
    {
      id: 'K-33',
      label: '訂閱鎖定（FREE + 到期）的 IN_PROGRESS 行程',
      vid: 'vl',
      orderStatus: 'IN_PROGRESS',
      status: 'IN_PROGRESS'
    },
    {
      id: 'K-46',
      label: '訂單 DISPUTED 的 PENDING 行程',
      vid: 'vd3',
      orderStatus: 'DISPUTED',
      status: 'PENDING'
    }
  ]) {
    test(`${c.id} ${c.label}：新增成功`, async ({ page }) => {
      await mockDemoSession(page, 'sitter');
      const p = await checklistPanel(page, {
        visitId: c.vid,
        items: items(c.vid, FEED),
        status: c.status,
        orderStatus: c.orderStatus,
        allowedActions: c.status === 'PENDING' ? EDIT : RUNNING
      });
      if (c.status !== 'PENDING')
        await mockCareLog(page, O, buildSitterCareLog({ visitId: c.vid, deadlineAt: undefined }));
      const title = c.id === 'K-33' ? '餵藥' : '睡前餵藥';
      await step(`${c.id} 新增「${title}」`, page, async () => {
        await openPanel(page, c.vid);
        await page.getByTestId('sitter-visit-panel-checklist-input-new').fill(title);
        await page.getByTestId('sitter-visit-panel-checklist-btn-add').click();
        await expect.poll(() => rowTitles(page)).toEqual([...FEED, title]);
        expect(p.f9).toHaveLength(1);
      });
    });
  }
});

test.describe('TS-028 打勾（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('K-34 行程 PENDING（訂單 CONFIRMED）：勾選框停用、顯示「開始行程後才能打勾」', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await checklistPanel(page, { visitId: 'vk1', items: items('vk1', FEED) });
    await step('K-34 VK1 面板', page, async () => {
      await openPanel(page, 'vk1');
      const boxes = page.locator('[data-testid^="sitter-visit-panel-checklist-check-"]');
      await expect(boxes).toHaveCount(3);
      for (let i = 0; i < 3; i++) await expect(boxes.nth(i)).toBeDisabled();
      await expect(page.getByTestId('sitter-visit-panel-checklist')).toContainText(
        '開始行程後才能打勾'
      );
    });
  });

  test('K-35 ~ K-41 開始 → 勾 / 取消 I1（F12 不帶 key）→ 只勾 I2 → 結束框「尚有 2 項」→ 已完工、I2 勾選時間保留', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const [I1, I2] = ['vk1-i1', 'vk1-i2'];
    const p = await checklistPanel(page, { visitId: 'vk1', items: items('vk1', FEED) });
    await mockCareLog(page, O, buildSitterCareLog({ visitId: 'vk1', deadlineAt: undefined }));
    await mockApi(page, 'POST', apiPath.visitAction(O, 'vk1', 'start'), () => {
      Object.assign(p.state, {
        status: 'IN_PROGRESS',
        orderStatus: 'IN_PROGRESS',
        allowedActions: RUNNING
      });
      return ok({
        visitId: 'vk1',
        status: 'IN_PROGRESS',
        orderStatus: 'IN_PROGRESS',
        startedAt: MOCK_SERVER_TIME
      });
    });
    let f4: MockCalls = [];
    f4 = await mockApi(page, 'POST', apiPath.visitAction(O, 'vk1', 'complete'), () => {
      Object.assign(p.state, { status: 'DONE', allowedActions: ['RENAME', 'EDIT_CARE_LOG'] });
      return ok({
        visitId: 'vk1',
        status: 'DONE',
        completionSource: 'SITTER',
        completedAt: MOCK_SERVER_TIME
      });
    });
    const check = (id: string) => page.getByTestId(`sitter-visit-panel-checklist-check-${id}`);
    await step('K-35 點開始 → 執行中、勾選框可用', page, async () => {
      await openPanel(page, 'vk1');
      await page.getByTestId('sitter-visit-panel-btn-start').click();
      await expect(page.getByTestId('sitter-visit-panel-status')).toHaveText('執行中');
      await expect(check(I1)).toBeEnabled();
    });
    await step(
      'K-37 點 I1 → 已勾、顯示勾選時間（F12 恰一次、不帶 key、checked=true）',
      page,
      async () => {
        await check(I1).click();
        await expect(check(I1)).toBeChecked();
        const at = p.state.items.find((i) => i.itemId === I1)!.checkedAt!;
        await expect(page.getByTestId(`sitter-visit-panel-checklist-checked-at-${I1}`)).toHaveText(
          tpe(at)
        );
        expect(p.f12).toHaveLength(1);
        expect(p.f12[0].idempotencyKey).toBeUndefined();
        expect(p.f12[0].body).toEqual({ checked: true });
        return { f12Body: p.f12[0].body };
      }
    );
    await step('K-38 再點 I1 → 未勾、勾選時間消失（checked=false）', page, async () => {
      await check(I1).click();
      await expect(check(I1)).not.toBeChecked();
      await expect(page.getByTestId(`sitter-visit-panel-checklist-checked-at-${I1}`)).toHaveCount(
        0
      );
      expect(p.f12[1].body).toEqual({ checked: false });
    });
    await step('K-39 只勾 I2 → 結束框「尚有 2 項未打勾（不影響結束）」', page, async () => {
      await check(I2).click();
      await expect(check(I2)).toBeChecked();
      await page.getByTestId('sitter-visit-panel-btn-complete').click();
      await expect(page.getByTestId('sitter-visit-panel-complete-dialog')).toContainText(
        '尚有 2 項未打勾（不影響結束）'
      );
    });
    await step('K-40 確認 → 已完工', page, async () => {
      await page.getByTestId('sitter-visit-panel-btn-complete-confirm').click();
      await expect(page.getByTestId('sitter-visit-panel-status')).toHaveText('已完工');
      expect(f4).toHaveLength(1);
    });
    await step(
      'K-41 已完工：勾選框皆不可操作、I2 仍勾且顯示勾選時間、I1 / I3 未勾',
      page,
      async () => {
        const boxes = page.locator('[data-testid^="sitter-visit-panel-checklist-check-"]');
        for (let i = 0; i < 3; i++) await expect(boxes.nth(i)).toBeDisabled();
        await expect(check(I2)).toBeChecked();
        await expect(
          page.getByTestId(`sitter-visit-panel-checklist-checked-at-${I2}`)
        ).toBeVisible();
        await expect(check(I1)).not.toBeChecked();
        await expect(check('vk1-i3')).not.toBeChecked();
      }
    );
  });

  test('K-42 / K-44 VK2 勾 I1 成功；系統逾時結束後在未重新整理的面板勾 I2 → 「此行程已結束，無法修改」', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const p = await checklistPanel(page, {
      visitId: 'vk2',
      items: items('vk2', FEED),
      status: 'IN_PROGRESS',
      allowedActions: RUNNING,
      orderStatus: 'IN_PROGRESS'
    });
    await mockCareLog(page, O, buildSitterCareLog({ visitId: 'vk2', deadlineAt: undefined }));
    await step('K-42 勾 VK2 的 I1 → 已勾', page, async () => {
      await openPanel(page, 'vk2');
      await page.getByTestId('sitter-visit-panel-checklist-check-vk2-i1').click();
      await expect(page.getByTestId('sitter-visit-panel-checklist-check-vk2-i1')).toBeChecked();
      expect(p.f12).toHaveLength(1);
    });
    // FC1 先把 VK2 轉 DONE（SYSTEM）；面板未重新整理
    const f12 = await mockApi(
      page,
      'PUT',
      apiPath.checklistCheck(O, 'vk2', 'vk2-i2'),
      errorReply(409, 'VISIT_STATE_CONFLICT', {
        currentVisitStatus: 'DONE',
        completionSource: 'SYSTEM'
      })
    );
    await step('K-44 點 I2 → 409 文案', page, async () => {
      await page.getByTestId('sitter-visit-panel-checklist-check-vk2-i2').click();
      await expect(page.getByTestId('sitter-visit-panel-checklist').getByRole('alert')).toHaveText(
        '此行程已結束，無法修改'
      );
      expect(f12).toHaveLength(1);
      return { f12Status: f12[0].status };
    });
  });
});

test.describe('TS-028 飼主唯讀檢視（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('K-45 飼主展開 VV1 / VV2 / VV3：勾選狀態、空狀態、無任何編輯元素', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderDetail(
      page,
      buildOrderDetail({ orderId: O, role: 'OWNER', status: 'IN_PROGRESS', allowedActions: [] })
    );
    await mockModificationHistory(page, O, []);
    const rows = [
      buildVisitRow({
        visitId: 'vv1',
        serviceDate: D0,
        status: 'IN_PROGRESS',
        startedAt: MOCK_SERVER_TIME,
        checklist: { total: 3, completed: 1, items: items('vv1', FEED, [0]) },
        careLog: { submitted: false }
      }),
      buildVisitRow({
        visitId: 'vv2',
        serviceDate: D0,
        checklist: { total: 3, completed: 0, items: items('vv2', FEED) },
        careLog: { submitted: false }
      }),
      buildVisitRow({
        visitId: 'vv3',
        serviceDate: D0,
        name: '陪玩',
        checklist: { total: 0, completed: 0, items: [] },
        careLog: { submitted: false }
      })
    ];
    await mockVisits(page, buildVisitList(rows, { orderId: O, orderStatus: 'IN_PROGRESS' }));
    const expand = (visitId: string) =>
      page
        .getByTestId(`owner-order-detail-visit-row-${visitId}`)
        .getByRole('button', { name: /檢核項/ })
        .click();
    const item = (id: string) => page.getByTestId(`owner-order-detail-visit-checklist-item-${id}`);
    const noControls = async (visitId: string) =>
      expect(
        page
          .getByTestId(`owner-order-detail-visit-checklist-${visitId}`)
          .locator('input, textarea, button, select, [draggable="true"]')
      ).toHaveCount(0);
    await step('K-45 展開 VV1：I1 已勾（data-checked=true），I2、I3 未勾', page, async () => {
      await page.goto(`/owner/orders/${O}`);
      await expand('vv1');
      await expect(item('vv1-i1')).toHaveAttribute('data-checked', 'true');
      await expect(item('vv1-i2')).toHaveAttribute('data-checked', 'false');
      await expect(item('vv1-i3')).toHaveAttribute('data-checked', 'false');
      await noControls('vv1');
      await expect(page.locator('[data-testid^="sitter-visit-panel-checklist"]')).toHaveCount(0);
    });
    await step('K-45 展開 VV2（PENDING）：3 項皆未勾', page, async () => {
      await expand('vv2');
      for (const i of [1, 2, 3])
        await expect(item(`vv2-i${i}`)).toHaveAttribute('data-checked', 'false');
      await noControls('vv2');
    });
    await step('K-45 展開 VV3：「保母未設定檢核項」', page, async () => {
      await expand('vv3');
      await expect(page.getByTestId('owner-order-detail-visit-checklist-vv3')).toHaveText(
        '保母未設定檢核項'
      );
      await noControls('vv3');
    });
  });
});
