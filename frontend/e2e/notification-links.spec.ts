import { test, expect, type Page } from '@playwright/test';
import { apiStep, step, trackDialogs } from './support/evidence';
import {
  assertNoUnmockedApi,
  mockDemoSession,
  mockSessionApis,
  unsignedJwt
} from './support/mockSession';
import {
  apiPath,
  errorReply,
  mockApi,
  mockOrderList,
  ok,
  type MockCalls,
  type MockReply
} from './support/mockApi';
import { buildOrderDetail, buildVisitList } from './support/orderFixtures';
import type {
  NotificationGroupsResponse,
  NotificationItem,
  NotificationItemsResponse,
  NotificationSubjectGroup,
  UnreadCountResponse
} from '../src/api/notificationApi';

/**
 * TS-014 §2.5（NL-01 ~ NL-10）：通知中心的 mock 情境（真後端造不出的資料：不安全連結、舊路徑、錯誤回應、
 * 徽章邊界）。2026-12 整份重寫：舊 `/notifications` 平鋪列表與其角色前綴 testid 已移除
 * （PRD-014 G-1），改為兩層頁面 `/{role}/notifications`、`/{role}/notifications/{subjectKey}`（SD-NOTIFY §9.1）。
 * mock 的 NA1 / NA2 / NA4 / NA5 依 SD-NOTIFY §6.3 回應格式；NA5 mock 有狀態（呼叫後 NA2 / NA1 重抓回已讀）。
 * 導頁後的落地頁一併 mock，截圖前斷言業務內容（SD-FRONTEND-SPEC §4.1）。
 */

const SUBJECT = 'a1014000-0000-4000-8000-00000000a001';
const SUBJECT_B = 'a1014000-0000-4000-8000-00000000b002';
const ORDER_ID = 'a1014000-0000-4000-8000-0000000000d1';
const CREATED_AT = '2026-12-10T02:00:00Z';
const XSS_NAME = '<img src=x onerror=alert(1)>B';

const NA1 = '/api/notifications/groups';
const NA4 = '/api/notifications/unread-count';
const NA5 = /^\/api\/notifications\/[^/]+\/read$/;
const na2Path = (subjectKey: string) => `/api/notifications/groups/${subjectKey}/items`;
const idOfNa5 = (path: string) => path.split('/')[3];

const nid = (n: number) => `a1014000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function buildItem(overrides: Partial<NotificationItem> & { id: string }): NotificationItem {
  return {
    type: 'ORDER_ACTIVATED',
    category: 'ORDER_AFFAIR',
    title: '訂單啟動成功',
    content: '訂單啟動成功',
    linkPath: '/sitter/orders',
    isRead: false,
    createdAt: CREATED_AT,
    ...overrides
  };
}

const itemsPage = (subjectKey: string, items: NotificationItem[], name = '飼主A') =>
  ({
    ...(subjectKey === 'platform'
      ? {}
      : { subject: { subjectUserId: subjectKey, subjectDisplayName: name, subjectClosed: false } }),
    content: items,
    page: 0,
    size: 20,
    totalElements: items.length
  }) satisfies NotificationItemsResponse;

const groupOf = (
  subjectUserId: string,
  items: NotificationItem[],
  extra: Partial<NotificationSubjectGroup> = {}
): NotificationSubjectGroup => ({
  subjectUserId,
  subjectDisplayName: '飼主A',
  subjectClosed: false,
  unreadCount: items.filter((i) => !i.isRead).length,
  latest: { notificationId: items[0].id, title: items[0].title, createdAt: items[0].createdAt },
  ...extra
});

const groupsPage = (groups: NotificationSubjectGroup[]) =>
  ({
    content: groups,
    page: 0,
    size: 20,
    totalElements: groups.length
  }) satisfies NotificationGroupsResponse;

const unread = (n: number, otherRoleAvailable = false): UnreadCountResponse => ({
  unreadCount: n,
  otherRoleHasUnread: false,
  otherRoleAvailable
});

/**
 * 一個對象群組的有狀態 mock：NA1（群組未讀數依已讀狀態）、NA2（各則 `isRead`）、NA5（預設 200 並標已讀；
 * 可傳 `na5Reply` 改回錯誤）。回傳各端點的呼叫紀錄。
 */
async function mockSubjectCenter(
  page: Page,
  opts: {
    subject: string;
    subjectName: string;
    items: NotificationItem[];
    na5Reply?: MockReply;
    /** NA5 失敗後 NA2 重抓的內容（NL-03：通知已被刪除） */
    na2AfterNa5?: NotificationItem[];
  }
): Promise<{ na1: MockCalls; na2: MockCalls; na5: MockCalls; readIds: Set<string> }> {
  const readIds = new Set<string>();
  let na5Called = false;
  const current = () =>
    na5Called && opts.na2AfterNa5
      ? opts.na2AfterNa5
      : opts.items.map((i) => ({
          ...i,
          isRead: i.isRead || readIds.has(i.id),
          ...(readIds.has(i.id) ? { readAt: CREATED_AT } : {})
        }));
  const na1 = await mockApi(page, 'GET', NA1, () => {
    const items = current();
    return ok(
      groupsPage(
        items.length ? [groupOf(opts.subject, items, { subjectDisplayName: opts.subjectName })] : []
      )
    );
  });
  const na2 = await mockApi(page, 'GET', na2Path(opts.subject), () =>
    ok(itemsPage(opts.subject, current(), opts.subjectName))
  );
  const na5 = await mockApi(page, 'POST', NA5, (req) => {
    const id = idOfNa5(new URL(req.url()).pathname);
    na5Called = true;
    if (opts.na5Reply) return opts.na5Reply;
    readIds.add(id);
    return ok({ id, isRead: true, readAt: CREATED_AT });
  });
  return { na1, na2, na5, readIds };
}

/** 飼主訂單落地頁（SD-ORDER E2 + SD-FULFILL F1 + 異動 E18）與列表（E3，各分頁皆空） */
async function mockOwnerLandingPages(page: Page) {
  await mockApi(
    page,
    'GET',
    apiPath.order(ORDER_ID),
    ok(buildOrderDetail({ orderId: ORDER_ID, role: 'OWNER', status: 'CONFIRMED' }))
  );
  await mockApi(
    page,
    'GET',
    apiPath.visits(ORDER_ID),
    ok(buildVisitList(undefined, { orderId: ORDER_ID, orderStatus: 'CONFIRMED' }))
  );
  await mockApi(page, 'GET', apiPath.modifications(ORDER_ID), ok([]));
  await mockOrderList(page, 'owner', {});
}

/** 主框架導覽紀錄 + 對外部主機的請求（NL-01「主框架無跨 origin 導覽、無對 evil.example 的請求」） */
function trackNavigation(page: Page) {
  const mainFrameUrls: string[] = [];
  const externalRequests: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) mainFrameUrls.push(frame.url());
  });
  page.on('request', (r) => {
    if (new URL(r.url()).hostname.includes('evil.example')) externalRequests.push(r.url());
  });
  return { mainFrameUrls, externalRequests };
}

/** 頁面實際發出的請求（pathname）：NL-06 admin「無 NA4 / NA1 請求」用（mock 層的紀錄看不到被共用 mock 接走的請求） */
function trackRequestPaths(page: Page): string[] {
  const paths: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/')) paths.push(`${r.method()} ${u.pathname}`);
  });
  return paths;
}

const detail = (page: Page) => ({
  item: (id: string) => page.getByTestId(`notification-item-${id}`),
  dot: (id: string) => page.getByTestId(`notification-item-${id}-unread-dot`),
  actionError: page.getByTestId('notification-detail-action-error'),
  title: page.getByTestId('notification-detail-title')
});

test.describe('TS-014 §2.5 通知中心 mock 情境（NL-01 ~ NL-10）', () => {
  // SD-FRONTEND-SPEC §4.1：漏 mock 的 /api 請求會被 catch-all 攔下回 501，這裡讓它變紅
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('NL-01 不安全連結一律回目前角色第一層、仍標已讀、不對外導覽', async ({ page }) => {
    const vectors = [
      '//evil.example',
      '/\\evil.example',
      'https://evil.example',
      'javascript:alert(1)',
      '/%09/evil.example',
      '%2F%2Fevil.example'
    ];
    const items = vectors.map((linkPath, i) =>
      buildItem({
        id: nid(101 + i),
        title: `不安全連結 ${i + 1}`,
        content: `linkPath = ${linkPath}`,
        linkPath,
        // 依序由新到舊（NA2 `createdAt DESC`）
        createdAt: new Date(Date.parse(CREATED_AT) - i * 60_000).toISOString().replace('.000', '')
      })
    );
    const dialogs = trackDialogs(page);
    await mockDemoSession(page, 'sitter');
    const center = await mockSubjectCenter(page, {
      subject: SUBJECT,
      subjectName: '飼主A',
      items
    });
    const nav = trackNavigation(page);
    const ui = detail(page);
    let origin = '';

    for (const [i, vector] of vectors.entries()) {
      const target = items[i];
      await step(`NL-01 [${i + 1}/6] 點擊前：${vector} 那則未讀`, page, async () => {
        if (i === 0) {
          await page.goto(`/sitter/notifications/${SUBJECT}`);
          origin = new URL(page.url()).origin;
        } else {
          // 從第一層點群組回到第二層：NA2 重抓後上一則已讀
          await page.getByTestId(`notification-group-${SUBJECT}`).click();
          await expect(page).toHaveURL((u) => u.pathname === `/sitter/notifications/${SUBJECT}`);
          await expect(ui.item(items[i - 1].id)).toBeVisible();
          await expect(ui.dot(items[i - 1].id)).toHaveCount(0);
        }
        await expect(ui.title).toHaveText('飼主A');
        await expect(ui.item(target.id)).toBeVisible();
        await expect(ui.dot(target.id)).toBeVisible();
      });
      await step(`NL-01 [${i + 1}/6] 點擊後：${vector} → /sitter/notifications`, page, async () => {
        await ui.item(target.id).click();
        await expect(page).toHaveURL((u) => u.pathname === '/sitter/notifications');
        await expect(page.getByTestId(`notification-group-${SUBJECT}`)).toBeVisible();
        const remaining = vectors.length - i - 1;
        const groupUnread = page.getByTestId(`notification-group-${SUBJECT}-unread`);
        if (remaining > 0) await expect(groupUnread).toHaveText(String(remaining));
        else await expect(groupUnread).toHaveCount(0);
        expect(new URL(page.url()).origin).toBe(origin);
        const calls = center.na5.filter((c) => idOfNa5(c.path) === target.id);
        expect(calls, `NA5 ${target.id}`).toHaveLength(1);
        return { url: page.url(), na5: calls.map((c) => c.path) };
      });
    }

    await step('NL-01 重抓後最後一則未讀圓點也消失', page, async () => {
      await page.getByTestId(`notification-group-${SUBJECT}`).click();
      await expect(ui.item(items.at(-1)!.id)).toBeVisible();
      for (const it of items) await expect(ui.dot(it.id)).toHaveCount(0);
    });

    await apiStep(
      'NL-01 請求紀錄：每則 NA5 恰 1 次、無 evil.example 請求、無跨 origin 導覽、無 dialog',
      async () => {
        expect(center.na5.map((c) => idOfNa5(c.path))).toEqual(items.map((it) => it.id));
        expect(nav.externalRequests).toEqual([]);
        const crossOrigin = nav.mainFrameUrls.filter((u) => new URL(u).origin !== origin);
        expect(crossOrigin).toEqual([]);
        expect(dialogs).toEqual([]);
        return {
          na5: center.na5.map((c) => c.path),
          externalRequests: nav.externalRequests,
          mainFrameUrls: nav.mainFrameUrls,
          dialogs
        };
      }
    );
  });

  test('NL-02 舊路徑相容：/client/orders → /owner/orders、/client/orders/{id} → /owner/orders/{id}', async ({
    page
  }) => {
    const cases = [
      {
        item: buildItem({ id: nid(201), title: '舊路徑 列表', linkPath: '/client/orders' }),
        path: '/owner/orders',
        landed: () => expect(page.getByTestId('owner-orders-empty')).toHaveText('尚無訂單')
      },
      {
        item: buildItem({
          id: nid(202),
          title: '舊路徑 詳情',
          linkPath: `/client/orders/${ORDER_ID}`
        }),
        path: `/owner/orders/${ORDER_ID}`,
        landed: () => expect(page.getByTestId('order-status-badge')).toHaveText('已確認')
      },
      {
        item: buildItem({
          id: nid(203),
          title: '新路徑 詳情',
          linkPath: `/owner/orders/${ORDER_ID}`
        }),
        path: `/owner/orders/${ORDER_ID}`,
        landed: () => expect(page.getByTestId('order-status-badge')).toHaveText('已確認')
      }
    ];
    await mockDemoSession(page, 'client');
    const center = await mockSubjectCenter(page, {
      subject: SUBJECT,
      subjectName: '保母C',
      items: cases.map((c) => c.item)
    });
    await mockOwnerLandingPages(page);
    const ui = detail(page);

    for (const c of cases) {
      await step(`NL-02 點「${c.item.linkPath}」→ ${c.path}`, page, async () => {
        await page.goto(`/owner/notifications/${SUBJECT}`);
        await expect(ui.title).toHaveText('保母C');
        await ui.item(c.item.id).click();
        await expect(page).toHaveURL((u) => u.pathname === c.path);
        await c.landed();
        const calls = center.na5.filter((x) => idOfNa5(x.path) === c.item.id);
        expect(calls).toHaveLength(1);
        return { url: page.url(), na5: calls.length };
      });
    }
  });

  test('NL-03 NA5 回 404：顯示「此通知已不存在」、不導向、重抓列表', async ({ page }) => {
    const gone = buildItem({ id: nid(301), title: '已被清理的通知' });
    await mockDemoSession(page, 'sitter');
    const center = await mockSubjectCenter(page, {
      subject: SUBJECT,
      subjectName: '飼主A',
      items: [gone],
      na5Reply: errorReply(404, 'NOT_FOUND'),
      na2AfterNa5: []
    });
    const ui = detail(page);
    const target = `/sitter/notifications/${SUBJECT}`;

    const na2Before = await step('NL-03 開第二層：一則未讀', page, async () => {
      await page.goto(target);
      await expect(ui.item(gone.id)).toBeVisible();
      return center.na2.length;
    });
    await step('NL-03 點擊 → 404：提示且不導向，NA2 重抓 1 次', page, async () => {
      await ui.item(gone.id).click();
      await expect(ui.actionError).toHaveText('此通知已不存在');
      await expect.poll(() => center.na2.length).toBe(na2Before + 1);
      await expect(page.getByTestId('notification-detail-empty')).toHaveText('此對象目前沒有通知');
      await expect(page).toHaveURL((u) => u.pathname === target);
      expect(center.na5).toHaveLength(1);
      return {
        na5: center.na5.map((c) => ({ path: c.path, status: c.status })),
        na2Calls: { before: na2Before, after: center.na2.length }
      };
    });
  });

  test('NL-04 NA5 回 500：顯示錯誤、URL 不變', async ({ page }) => {
    const n = buildItem({ id: nid(401), title: '點了會失敗的通知' });
    await mockDemoSession(page, 'sitter');
    const center = await mockSubjectCenter(page, {
      subject: SUBJECT,
      subjectName: '飼主A',
      items: [n],
      na5Reply: errorReply(500, 'INTERNAL_ERROR')
    });
    const ui = detail(page);
    const target = `/sitter/notifications/${SUBJECT}`;

    await step('NL-04 點擊 → 500：「操作失敗，請稍後再試」、仍在第二層、仍未讀', page, async () => {
      await page.goto(target);
      await expect(ui.item(n.id)).toBeVisible();
      await ui.item(n.id).click();
      await expect(ui.actionError).toHaveText('操作失敗，請稍後再試');
      await expect(page).toHaveURL((u) => u.pathname === target);
      await expect(ui.dot(n.id)).toBeVisible();
      expect(center.na5).toHaveLength(1);
      return { url: page.url(), na5: center.na5.map((c) => ({ path: c.path, status: c.status })) };
    });
  });

  test('NL-05 第一層載入中 → 載入失敗 → 重試 → 目前沒有通知', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let serveEmpty = false;
    const na1Calls: number[] = [];
    await page.route(
      (url) => url.pathname === NA1,
      async (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        na1Calls.push(serveEmpty ? 200 : 500);
        // 第一發先卡住，截「載入中」骨架；放行後才回 500
        if (na1Calls.length === 1) await gate;
        const reply = serveEmpty ? ok(groupsPage([])) : errorReply(500, 'INTERNAL_ERROR');
        return route.fulfill({
          status: reply.status,
          contentType: 'application/json',
          body: JSON.stringify(reply.json)
        });
      }
    );

    await step('NL-05 NA1 延遲中：notification-groups-loading', page, async () => {
      await page.goto('/sitter/notifications');
      await expect(page.getByTestId('notification-groups-loading')).toBeVisible();
      await expect(page.getByTestId('notification-groups-error')).toHaveCount(0);
    });
    const failedCalls = await step('NL-05 NA1 回 500：「載入失敗，請稍後再試」', page, async () => {
      release();
      // 全域 QueryClient 對 5xx 重試 3 次（1 + 2 + 4 秒，SD-FRONTEND-SPEC §2.6 / main.tsx）才進錯誤狀態
      await expect(page.getByTestId('notification-groups-error')).toContainText(
        '載入失敗，請稍後再試',
        { timeout: 15_000 }
      );
      await expect(page.getByTestId('notification-groups-btn-retry')).toBeVisible();
      return na1Calls.length;
    });
    await step('NL-05 點重試 → 空資料：「目前沒有通知」', page, async () => {
      serveEmpty = true;
      await page.getByTestId('notification-groups-btn-retry').click();
      await expect(page.getByTestId('notification-groups-empty')).toHaveText('目前沒有通知');
      // 點重試恰好再打 1 次（TS 寫「NA1 共 2 次」，初次載入的次數含全域重試，見 TS-014 回報）
      expect(na1Calls).toHaveLength(failedCalls + 1);
      return { na1Calls, beforeRetry: failedCalls };
    });
  });

  test('NL-06 舊路由 /notifications（owner）→ /owner/notifications', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await step('NL-06 owner 開 /notifications → /owner/notifications', page, async () => {
      await page.goto('/notifications');
      await expect(page).toHaveURL((u) => u.pathname === '/owner/notifications');
      await expect(page.getByTestId('notification-groups-empty')).toHaveText('目前沒有通知');
    });
  });

  test('NL-06 舊路由 /notifications（sitter）→ /sitter/notifications；subjectKey 非法 → 第一層', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await step('NL-06 sitter 開 /notifications → /sitter/notifications', page, async () => {
      await page.goto('/notifications');
      await expect(page).toHaveURL((u) => u.pathname === '/sitter/notifications');
      await expect(page.getByTestId('notification-groups-empty')).toHaveText('目前沒有通知');
    });
    await step(
      'NL-06 sitter 開 /sitter/notifications/abc → /sitter/notifications',
      page,
      async () => {
        await page.goto('/sitter/notifications/abc');
        await expect(page).toHaveURL((u) => u.pathname === '/sitter/notifications');
        await expect(page.getByTestId('notification-groups-empty')).toHaveText('目前沒有通知');
        await expect(page.getByTestId('notification-detail-page')).toHaveCount(0);
      }
    );
  });

  test('NL-06 舊路由 /notifications（admin）→ /demo，無 NA4 / NA1 請求', async ({ page }) => {
    const apiPaths = trackRequestPaths(page);
    await mockDemoSession(page, 'admin');
    await step('NL-06 admin 開 /notifications → /demo', page, async () => {
      await page.goto('/notifications');
      await expect(page).toHaveURL((u) => u.pathname === '/demo');
      await expect(page.getByText('當前角色:')).toContainText('系統管理員');
      await expect(page.getByTestId('nav-bottom-notifications')).toHaveCount(0);
      const notifyCalls = apiPaths.filter((p) => p.includes('/api/notifications'));
      expect(notifyCalls).toEqual([]);
      return { apiPaths };
    });
  });

  test('NL-07 底部導覽徽章邊界：1 / 99 / 100 → 「1」「99」「99+」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    let count = 1;
    await mockApi(page, 'GET', NA4, () => ok(unread(count)));
    const badge = page.getByTestId('nav-bottom-notifications-badge');

    for (const [n, text] of [
      [1, '1'],
      [99, '99'],
      [100, '99+']
    ] as const) {
      await step(`NL-07 unreadCount=${n} → 徽章「${text}」`, page, async () => {
        count = n;
        if (n === 1) await page.goto('/sitter/notifications');
        else await page.reload();
        await expect(page.getByTestId('notification-groups-empty')).toBeVisible();
        await expect(badge).toHaveText(text);
        return { unreadCount: n, badge: await badge.textContent() };
      });
    }
  });

  test('NL-08 對象名稱：已註銷 →「已註銷使用者」、無名稱 →「未命名使用者」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const closedItem = buildItem({ id: nid(801), title: '已註銷對象的通知' });
    const noNameItem = buildItem({ id: nid(802), title: '無名稱對象的通知' });
    const closed: NotificationSubjectGroup = {
      subjectUserId: SUBJECT,
      subjectClosed: true,
      unreadCount: 1,
      latest: { notificationId: closedItem.id, title: closedItem.title, createdAt: CREATED_AT }
    };
    const noName: NotificationSubjectGroup = {
      subjectUserId: SUBJECT_B,
      subjectClosed: false,
      unreadCount: 1,
      latest: { notificationId: noNameItem.id, title: noNameItem.title, createdAt: CREATED_AT }
    };
    await mockApi(page, 'GET', NA1, ok(groupsPage([closed, noName])));

    await step('NL-08 第一層兩群組名稱', page, async () => {
      await page.goto('/sitter/notifications');
      await expect(page.getByTestId(`notification-group-${SUBJECT}-name`)).toHaveText(
        '已註銷使用者'
      );
      await expect(page.getByTestId(`notification-group-${SUBJECT_B}-name`)).toHaveText(
        '未命名使用者'
      );
    });
  });

  test('NL-09 第二層內容純文字、保留換行（xss-name 不渲染成元素）', async ({ page }) => {
    const dialogs = trackDialogs(page);
    await mockDemoSession(page, 'sitter');
    const content = `您已婉拒 ${XSS_NAME} 的預約\n原因：時間無法配合`;
    const n = buildItem({ id: nid(901), title: `您已婉拒 ${XSS_NAME} 的預約`, content });
    await mockSubjectCenter(page, { subject: SUBJECT, subjectName: XSS_NAME, items: [n] });

    await step('NL-09 內容兩行、字面顯示 xss-name、item 內 img 0 個、無 dialog', page, async () => {
      await page.goto(`/sitter/notifications/${SUBJECT}`);
      const item = page.getByTestId(`notification-item-${n.id}`);
      const body = page.getByTestId(`notification-item-${n.id}-content`);
      await expect(body).toBeVisible();
      expect(await body.textContent()).toBe(content);
      const lines = (await body.innerText()).split('\n');
      expect(lines).toEqual([`您已婉拒 ${XSS_NAME} 的預約`, '原因：時間無法配合']);
      await expect(item.locator('img')).toHaveCount(0);
      await expect(page.getByTestId(`notification-item-${n.id}-title`)).toHaveText(n.title);
      expect(dialogs).toEqual([]);
      return { lines, imgCount: 0, dialogs };
    });
  });

  test('NL-10(a) NA4 失敗：不提示，交由 RequireRole 導 /demo', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    const na4 = await mockApi(page, 'GET', NA4, errorReply(500, 'INTERNAL_ERROR'));

    await step(
      'NL-10(a) 保母開 /owner/orders/{id}：無 role-switch-prompt，導 /demo',
      page,
      async () => {
        await page.goto(`/owner/orders/${ORDER_ID}`);
        await expect(page).toHaveURL((u) => u.pathname === '/demo');
        await expect(page.getByText('當前角色:')).toContainText('貓咪保母');
        await expect(page.getByTestId('role-switch-prompt')).toHaveCount(0);
        expect(na4.length).toBeGreaterThanOrEqual(1);
        return { na4: na4.map((c) => c.status) };
      }
    );
  });

  test('NL-10(b) 守衛確認切換但 switch-role 失敗：視同取消，導 /sitter/notifications 並顯示錯誤', async ({
    page
  }) => {
    // 守衛的確認走 RoleContext.setRole：只有正式登入（authMode=manual）才打 switch-role，種子模式改登種子帳號，
    // 所以這裡用 manual session（同 manual-role-switch.spec.ts），不用 mockDemoSession
    await page.addInitScript(
      (token) => {
        if (!sessionStorage.getItem('__seeded')) {
          sessionStorage.setItem('__seeded', '1');
          localStorage.setItem('accessToken', token);
          localStorage.setItem('refreshToken', 'mock-refresh');
          localStorage.setItem('authMode', 'manual');
          localStorage.setItem('userRole', 'sitter');
        }
      },
      unsignedJwt({ sub: 'dual@e2e.mock', role: 'SITTER', userId: SUBJECT })
    );
    await mockSessionApis(page);
    await mockApi(page, 'GET', NA4, ok(unread(0, true)));
    const switchRole = await mockApi(
      page,
      'POST',
      '/api/auth/switch-role',
      errorReply(500, 'INTERNAL_ERROR')
    );

    await step('NL-10(b) 保母開 /owner/orders/{id}：顯示切換對話框', page, async () => {
      await page.goto(`/owner/orders/${ORDER_ID}`);
      await expect(page.getByTestId('role-switch-prompt')).toBeVisible();
      await expect(page.getByTestId('role-switch-prompt-message')).toHaveText(
        '此頁面屬於飼主身分，是否切換？'
      );
      await expect(page.getByTestId('order-status-badge')).toHaveCount(0);
    });
    await step(
      'NL-10(b) 點確認 → switch-role 500：導 /sitter/notifications 並顯示錯誤',
      page,
      async () => {
        await page.getByTestId('role-switch-prompt-btn-confirm').click();
        await expect(page).toHaveURL((u) => u.pathname === '/sitter/notifications');
        await expect(page.getByTestId('role-switch-error')).toHaveText('切換身分失敗，請稍後再試');
        await expect(page.getByTestId('role-switch-prompt')).toHaveCount(0);
        await expect(page.getByTestId('notification-groups-empty')).toHaveText('目前沒有通知');
        expect(switchRole).toHaveLength(1);
        return {
          switchRole: switchRole.map((c) => ({ body: c.body, status: c.status })),
          authModeManual: await page.evaluate(() => localStorage.getItem('authMode') === 'manual')
        };
      }
    );
  });
});
