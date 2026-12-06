import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { test, expect, type Page } from '@playwright/test';
import { step } from './support/evidence';
import { assertNoUnmockedApi, mockDemoSession, serveFixtureImage } from './support/mockSession';
import {
  apiPath,
  mockApi,
  mockCareLogUpload,
  mockModificationHistory,
  mockOrderDetail,
  mockVisits,
  ok,
  type MockCalls
} from './support/mockApi';
import {
  MOCK_SERVER_TIME,
  addMinutesIso,
  buildCareLogQuota,
  buildDoneVisitRow,
  buildMediaCreated,
  buildMediaItem,
  buildOrderDetail,
  buildOwnerCareLog,
  buildSitterCareLog,
  buildUploadSlot,
  buildVisitDetail,
  buildVisitList,
  taipeiDate
} from './support/orderFixtures';
import type { CareLogView, MediaItem, VisitDetail } from '../src/api/fulfillApi';

/**
 * TS-022 照護日誌 —— mock 版（只涵蓋畫面行為）。
 *
 * TS-022 整份是旅程型；這支只驗服務面板日誌區塊（開放條件、計數器、暫存、送出、唯讀、額度提示、
 * 前端縮圖壓縮、三段式直傳的請求順序與重試）與飼主 / ADMIN 日誌檢視頁。後端判斷（期限、額度重驗、
 * 實際內容檢驗、冪等回放、越權、order_logs、通知）由 journeys/care-log.spec.ts 與後端整合測試負責。
 *
 * 檔案：TS §1.3 的 jpg500 / webp800 等以本機 fixture（journeys/fixtures/report-photo.jpg）或瀏覽器 canvas
 * 即時產生的圖代替；mock 不檢查實際大小，只驗前端宣告與流程。
 */

const A = 'order-1';
const D0 = taipeiDate(MOCK_SERVER_TIME);
const V1 = 'v1';
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'journeys/fixtures');
const JPG500 = fs.readFileSync(path.join(FIXTURES, 'report-photo.jpg'));

const tpe = (iso: string) =>
  new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

const IN_PROGRESS_ACTIONS: VisitDetail['allowedActions'] = [
  'COMPLETE',
  'RENAME',
  'EDIT_CHECKLIST',
  'CHECK_ITEM',
  'EDIT_CARE_LOG'
];
const DONE_ACTIONS: VisitDetail['allowedActions'] = ['RENAME', 'EDIT_CARE_LOG', 'SUBMIT_CARE_LOG'];

function panel(o: Partial<VisitDetail> & { visitId: string }): VisitDetail {
  const v = buildVisitDetail({
    orderId: A,
    name: '早上服務',
    customName: '早上服務',
    serviceDate: D0,
    status: 'IN_PROGRESS',
    startedAt: addMinutesIso(MOCK_SERVER_TIME, -30),
    orderStatus: 'IN_PROGRESS',
    dateReached: true,
    allowedActions: IN_PROGRESS_ACTIONS,
    checklist: { total: 0, completed: 0, items: [] },
    ...o
  });
  if (v.status !== 'PENDING') delete v.zombieAt;
  return v;
}

/** 媒體簽名網址接到本機 fixture（不打 GCS） */
async function serveMedia(page: Page, media: MediaItem[]) {
  for (const m of media) if (m.url) await serveFixtureImage(page, m.url, 'report-photo.jpg');
}

/** 在瀏覽器以 canvas 產生圖檔（webp800 / jpg4m / noise-big 的替身） */
async function canvasImage(
  page: Page,
  o: {
    w: number;
    h: number;
    type: 'image/jpeg' | 'image/webp' | 'image/png';
    quality?: number;
    noise?: boolean;
  }
): Promise<Buffer> {
  const b64 = await page.evaluate(async (opt) => {
    const c = document.createElement('canvas');
    c.width = opt.w;
    c.height = opt.h;
    const ctx = c.getContext('2d')!;
    if (opt.noise) {
      const img = ctx.createImageData(opt.w, opt.h);
      const buf = new Uint32Array(img.data.buffer);
      let s = 1234567;
      for (let i = 0; i < buf.length; i++) {
        s = (s * 1103515245 + 12345) >>> 0;
        buf[i] = (s & 0x00ffffff) | 0xff000000;
      }
      ctx.putImageData(img, 0, 0);
    } else {
      const g = ctx.createLinearGradient(0, 0, opt.w, opt.h);
      g.addColorStop(0, '#f6c');
      g.addColorStop(1, '#3af');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, opt.w, opt.h);
    }
    const blob: Blob = await new Promise((r) =>
      c.toBlob((b) => r(b!), opt.type, opt.quality ?? 0.92)
    );
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }, o);
  return Buffer.from(b64, 'base64');
}

async function openPanel(page: Page, visitId: string) {
  await page.goto(`/sitter/orders/${A}/visits/${visitId}`);
  await expect(page.getByTestId('sitter-visit-panel-status')).toBeVisible();
}

const BASIC = buildCareLogQuota({
  planTier: 'BASIC',
  imageLimit: 5,
  imageUsed: 0,
  videoLimit: 0,
  videoUsed: 0
});

test.describe('TS-022 開放條件與草稿（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('CL-02 / CL-15 行程 IN_PROGRESS：可編輯、送出鈕停用並顯示「行程結束後才能送出」', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.visit(A, V1), ok(panel({ visitId: V1 })));
    await mockApi(
      page,
      'GET',
      apiPath.careLog(A, V1),
      ok(
        buildSitterCareLog({
          visitId: V1,
          visitName: '早上服務',
          careLogId: 'cl-1',
          status: 'DRAFT',
          text: '草稿',
          deadlineAt: undefined,
          editable: true,
          submittable: false,
          quota: BASIC
        })
      )
    );
    await step('CL-02 / CL-15 V1 面板日誌區塊', page, async () => {
      await openPanel(page, V1);
      await expect(page.getByTestId('sitter-care-log-input-text')).toBeVisible();
      await expect(page.getByTestId('sitter-care-log-btn-save')).toBeVisible();
      await expect(page.getByTestId('sitter-care-log-btn-submit')).toBeDisabled();
      await expect(page.getByTestId('sitter-visit-panel')).toContainText('行程結束後才能送出');
    });
  });

  test('CL-02 日誌區塊標頭顯示行程名稱「早上服務」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.visit(A, V1), ok(panel({ visitId: V1 })));
    await mockApi(
      page,
      'GET',
      apiPath.careLog(A, V1),
      ok(
        buildSitterCareLog({
          visitId: V1,
          visitName: '早上服務',
          deadlineAt: undefined,
          quota: BASIC
        })
      )
    );
    await step('CL-02 日誌區塊（含 sitter-care-log-input-text 的 section）標頭', page, async () => {
      await openPanel(page, V1);
      const section = page
        .locator('section')
        .filter({ has: page.getByTestId('sitter-care-log-input-text') });
      await expect(section.locator('h3').first()).toHaveText('早上服務');
    });
  });

  for (const c of [
    { id: 'CL-03', status: 'PENDING', label: 'PENDING' },
    { id: 'CL-04', status: 'CLOSED_BY_SYSTEM', label: '系統結案' }
  ]) {
    test(`${c.id} 行程 ${c.label}：面板無日誌編輯入口`, async ({ page }) => {
      await mockDemoSession(page, 'sitter');
      await mockApi(
        page,
        'GET',
        apiPath.visit(A, 'vx'),
        ok(
          panel({
            visitId: 'vx',
            status: c.status,
            startedAt: undefined,
            allowedActions: c.status === 'PENDING' ? ['START', 'RENAME', 'EDIT_CHECKLIST'] : []
          })
        )
      );
      await step(`${c.id} 面板`, page, async () => {
        await openPanel(page, 'vx');
        await expect(page.getByTestId('sitter-care-log-input-text')).toHaveCount(0);
        await expect(page.getByTestId('sitter-care-log-btn-save')).toHaveCount(0);
      });
    });
  }

  test('CL-05 / CL-06 計數器 0 → 1000 / 1000、超過不再增加；改「乾乾吃完半碗」暫存 → 6 / 1000、F14 body', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.visit(A, V1), ok(panel({ visitId: V1 })));
    await mockApi(
      page,
      'GET',
      apiPath.careLog(A, V1),
      ok(
        buildSitterCareLog({
          visitId: V1,
          visitName: '早上服務',
          deadlineAt: undefined,
          quota: BASIC
        })
      )
    );
    const f14 = await mockApi(
      page,
      'PUT',
      apiPath.careLogDraft(A, V1),
      ok({ careLogId: 'cl-1', status: 'DRAFT', text: '乾乾吃完半碗' })
    );
    const input = page.getByTestId('sitter-care-log-input-text');
    const counter = page.getByTestId('sitter-care-log-text-counter');
    await step('CL-05 初始「0 / 1000」→ 填「貓」×1000 →「1000 / 1000」', page, async () => {
      await openPanel(page, V1);
      await expect(counter).toHaveText('0 / 1000');
      await input.fill('貓'.repeat(1000));
      await expect(counter).toHaveText('1000 / 1000');
    });
    await step('CL-05 再按「a」仍「1000 / 1000」、內容 1000 code point', page, async () => {
      await input.press('End');
      await input.press('a');
      await expect(counter).toHaveText('1000 / 1000');
      const len = [...(await input.inputValue())].length;
      expect(len).toBe(1000);
      return { codePoints: len };
    });
    await step('CL-06 清空輸入「乾乾吃完半碗」暫存 →「6 / 1000」', page, async () => {
      await input.fill('乾乾吃完半碗');
      await page.getByTestId('sitter-care-log-btn-save').click();
      await expect(page.getByTestId('sitter-visit-panel')).toContainText('已暫存草稿');
      await expect(counter).toHaveText('6 / 1000');
      expect(f14).toHaveLength(1);
      expect(f14[0].body).toEqual({ text: '乾乾吃完半碗' });
      return { f14Body: f14[0].body };
    });
  });

  test('CL-09 上傳兩張照片（F16 → F17 → PUT → F18 依序），未暫存的文字「未存」保留', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.visit(A, V1), ok(panel({ visitId: V1 })));
    const slot2 = buildUploadSlot({ uploadId: 'up-2' });
    const slot1 = buildUploadSlot({ uploadId: 'up-1' });
    const m1 = buildMediaItem({ mediaId: 'm1', caption: '吃飯中' });
    const m2 = buildMediaItem({ mediaId: 'm2', caption: '睡午覺' });
    const up2 = await mockCareLogUpload(page, {
      orderId: A,
      visitId: V1,
      slot: slot2,
      media: buildMediaCreated({
        mediaId: 'm2',
        caption: '睡午覺',
        quota: { ...BASIC, imageUsed: 2 }
      })
    });
    const up1 = await mockCareLogUpload(page, {
      orderId: A,
      visitId: V1,
      slot: slot1,
      media: buildMediaCreated({
        mediaId: 'm1',
        caption: '吃飯中',
        quota: { ...BASIC, imageUsed: 1 }
      }),
      slotReply: [ok(slot1, 201), ok(slot2, 201)]
    });
    await serveMedia(page, [m1, m2]);
    const done = () => up1.complete.length + up2.complete.length;
    await mockApi(page, 'GET', apiPath.careLog(A, V1), () =>
      ok(
        buildSitterCareLog({
          visitId: V1,
          visitName: '早上服務',
          careLogId: 'cl-1',
          status: 'DRAFT',
          text: '乾乾吃完一碗',
          deadlineAt: undefined,
          quota: { ...BASIC, imageUsed: done() },
          media: [m1, m2].slice(0, done())
        })
      )
    );
    const webp = await (async () => {
      await openPanel(page, V1);
      return canvasImage(page, { w: 800, h: 600, type: 'image/webp', quality: 0.9 });
    })();
    await step('CL-09 文字改「未存」（不暫存），選 webp800、說明「吃飯中」上傳', page, async () => {
      await page.getByTestId('sitter-care-log-input-text').fill('未存');
      await page
        .getByTestId('sitter-care-log-input-file')
        .setInputFiles({ name: 'webp800.webp', mimeType: 'image/webp', buffer: webp });
      await page.getByTestId('sitter-care-log-input-caption').fill('吃飯中');
      await page.getByTestId('sitter-care-log-btn-upload').click();
      await expect(page.getByTestId('sitter-care-log-media-item-m1')).toBeVisible();
    });
    await step('CL-09 再上傳 jpg500、說明「睡午覺」→ 兩筆媒體，文字仍「未存」', page, async () => {
      await page
        .getByTestId('sitter-care-log-input-file')
        .setInputFiles({ name: 'jpg500.jpg', mimeType: 'image/jpeg', buffer: JPG500 });
      await page.getByTestId('sitter-care-log-input-caption').fill('睡午覺');
      await page.getByTestId('sitter-care-log-btn-upload').click();
      await expect(page.getByTestId('sitter-care-log-media-item-m2')).toBeVisible();
      await expect(page.locator('[data-testid^="sitter-care-log-media-item-"]')).toHaveCount(2);
      await expect(page.getByTestId('sitter-care-log-input-text')).toHaveValue('未存');
      const slots = up1.slot;
      expect(slots).toHaveLength(2);
      for (const s of slots) {
        const body = s.body as {
          file: { mediaType: string; sizeBytes: number; contentType: string; sha256: string };
          caption?: string;
        };
        expect(s.idempotencyKey).toBeTruthy();
        expect(body.file.mediaType).toBe('IMAGE');
        expect(body.file.sizeBytes).toBeLessThan(1048576);
        expect(body.file.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
      expect(slots[0].idempotencyKey).not.toBe(slots[1].idempotencyKey);
      expect((slots[0].body as { caption: string }).caption).toBe('吃飯中');
      expect((slots[1].body as { caption: string }).caption).toBe('睡午覺');
      expect([up1.target.length, up1.put.length, up1.complete.length]).toEqual([1, 1, 1]);
      expect([up2.target.length, up2.put.length, up2.complete.length]).toEqual([1, 1, 1]);
      expect(up1.put[0].headers['x-goog-if-generation-match']).toBe('0');
      return {
        f16: slots.map((s) => ({ key: s.idempotencyKey, body: s.body })),
        put: [...up1.put, ...up2.put].map((p) => ({
          bytes: p.bytes,
          contentType: p.headers['content-type']
        }))
      };
    });
  });

  test('CL-09 / CL-40 / CL-42 額度文字格式「照片 n / 5　影片 0 / 0」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.visit(A, V1), ok(panel({ visitId: V1 })));
    await mockApi(
      page,
      'GET',
      apiPath.careLog(A, V1),
      ok(
        buildSitterCareLog({
          visitId: V1,
          deadlineAt: undefined,
          quota: { ...BASIC, imageUsed: 2 }
        })
      )
    );
    await step('CL-09 sitter-care-log-quota', page, async () => {
      await openPanel(page, V1);
      await expect(page.getByTestId('sitter-care-log-quota')).toHaveText('照片 2 / 5　影片 0 / 0');
    });
  });
});

test.describe('TS-022 送出與唯讀（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  const deadlineAt = addMinutesIso(MOCK_SERVER_TIME, 23 * 60);
  const donePanel = (o: Partial<VisitDetail> = {}) =>
    panel({
      visitId: V1,
      status: 'DONE',
      completedAt: addMinutesIso(MOCK_SERVER_TIME, -60),
      completionSource: 'SITTER',
      careLog: { status: 'DRAFT', deadlineAt, expired: false },
      allowedActions: DONE_ACTIONS,
      ...o
    });
  const media = [
    buildMediaItem({ mediaId: 'm1', caption: '吃飯中' }),
    buildMediaItem({ mediaId: 'm2', caption: '睡午覺' })
  ];

  test('CL-16 行程結束後：送出鈕啟用、顯示「請於 {deadlineAt} 前送出」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.visit(A, V1), ok(donePanel()));
    await mockApi(
      page,
      'GET',
      apiPath.careLog(A, V1),
      ok(
        buildSitterCareLog({
          visitId: V1,
          careLogId: 'cl-1',
          status: 'DRAFT',
          text: '乾乾吃完一碗',
          deadlineAt,
          submittable: true,
          quota: BASIC
        })
      )
    );
    await step('CL-16 送出鈕啟用 + 期限文案', page, async () => {
      await openPanel(page, V1);
      await expect(page.getByTestId('sitter-care-log-btn-submit')).toBeEnabled();
      await expect(page.getByTestId('sitter-care-log-deadline')).toHaveText(
        `請於 ${tpe(deadlineAt)} 前送出`
      );
    });
  });

  test('CL-18 輸入「已餵藥」送出 → F15 恰一次（body text、帶 key），送出後無暫存 / 送出 / 上傳 / 刪除媒體', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    let f15: MockCalls = [];
    const submittedAt = MOCK_SERVER_TIME;
    await mockApi(page, 'GET', apiPath.visit(A, V1), () =>
      ok(
        donePanel(
          f15.length
            ? { careLog: { status: 'SUBMITTED', deadlineAt }, allowedActions: ['RENAME'] }
            : {}
        )
      )
    );
    await mockApi(page, 'GET', apiPath.careLog(A, V1), () =>
      ok(
        f15.length
          ? buildSitterCareLog({
              visitId: V1,
              careLogId: 'cl-1',
              status: 'SUBMITTED',
              text: '已餵藥',
              submittedAt,
              deadlineAt,
              editable: false,
              submittable: false,
              quota: { ...BASIC, imageUsed: 2 },
              media
            })
          : buildSitterCareLog({
              visitId: V1,
              careLogId: 'cl-1',
              status: 'DRAFT',
              text: '未存',
              deadlineAt,
              submittable: true,
              quota: { ...BASIC, imageUsed: 2 },
              media
            })
      )
    );
    await serveMedia(page, media);
    f15 = await mockApi(
      page,
      'POST',
      apiPath.careLogSubmit(A, V1),
      ok({ careLogId: 'cl-1', status: 'SUBMITTED', submittedAt })
    );
    await step('CL-18 改「已餵藥」→ 送出 → 確認', page, async () => {
      await openPanel(page, V1);
      await page.getByTestId('sitter-care-log-input-text').fill('已餵藥');
      await page.getByTestId('sitter-care-log-btn-submit').click();
      await page.getByRole('button', { name: '確認送出' }).click();
      await expect(page.getByTestId('sitter-care-log-status')).toHaveText('已送出');
      await expect(page.getByTestId('sitter-care-log-btn-save')).toHaveCount(0);
      await expect(page.getByTestId('sitter-care-log-btn-submit')).toHaveCount(0);
      await expect(page.getByTestId('sitter-care-log-btn-upload')).toHaveCount(0);
      await expect(page.locator('[data-testid^="sitter-care-log-btn-delete-media-"]')).toHaveCount(
        0
      );
      expect(f15).toHaveLength(1);
      expect(f15[0].idempotencyKey).toBeTruthy();
      expect(f15[0].body).toEqual({ text: '已餵藥' });
      return { f15Body: f15[0].body };
    });
    await step('CL-18 送出後面板無 sitter-care-log-input-text', page, async () => {
      await expect(page.getByTestId('sitter-care-log-input-text')).toHaveCount(0);
    });
  });

  test('CL-27 逾期未送出：唯讀顯示狀態、名稱、文字、照片，無任何輸入框與按鈕', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(
      page,
      'GET',
      apiPath.visit(A, 'w2'),
      ok(
        donePanel({
          visitId: 'w2',
          careLog: {
            status: 'DRAFT',
            deadlineAt: addMinutesIso(MOCK_SERVER_TIME, -1),
            expired: true
          },
          allowedActions: []
        })
      )
    );
    await mockApi(
      page,
      'GET',
      apiPath.careLog(A, 'w2'),
      ok(
        buildSitterCareLog({
          visitId: 'w2',
          visitName: '早上服務',
          careLogId: 'cl-w2',
          status: 'DRAFT',
          text: '乾乾吃完',
          deadlineAt: addMinutesIso(MOCK_SERVER_TIME, -1),
          expired: true,
          editable: false,
          submittable: false,
          quota: { ...BASIC, imageUsed: 2 },
          media
        })
      )
    );
    await serveMedia(page, media);
    await step(
      'CL-27 W2 逾期：「已逾期，未送出」、行程名稱、文字「乾乾吃完」、2 張照片',
      page,
      async () => {
        await openPanel(page, 'w2');
        await expect(page.getByTestId('sitter-care-log-status')).toHaveText('已逾期，未送出');
        await expect(page.getByTestId('sitter-visit-panel')).toContainText('早上服務');
        await expect(page.locator('[data-testid^="sitter-care-log-media-item-"] img')).toHaveCount(
          2
        );
        await expect(page.getByTestId('sitter-care-log-text')).toHaveText('乾乾吃完');
        await expect(
          page.locator('[data-testid^="sitter-care-log-btn-delete-media-"]')
        ).toHaveCount(0);
        await expect(page.getByTestId('sitter-care-log-btn-upload')).toHaveCount(0);
      }
    );
    await step('CL-27 無任何輸入框與按鈕（輸入框、暫存、送出）', page, async () => {
      await expect(page.getByTestId('sitter-care-log-btn-save')).toHaveCount(0);
      await expect(page.getByTestId('sitter-care-log-btn-submit')).toHaveCount(0);
      await expect(page.getByTestId('sitter-care-log-input-text')).toHaveCount(0);
      await expect(page.getByTestId('sitter-visit-panel').locator('textarea')).toHaveCount(0);
    });
  });

  test('CL-28 飼主訂單詳情：W2（逾期未送出）無查看日誌、W1（已送出）有', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockOrderDetail(
      page,
      buildOrderDetail({ orderId: A, role: 'OWNER', status: 'IN_PROGRESS', allowedActions: [] })
    );
    await mockModificationHistory(page, A, []);
    await mockVisits(
      page,
      buildVisitList(
        [
          buildDoneVisitRow({ visitId: 'w1', serviceDate: D0 }, { role: 'OWNER', submitted: true }),
          buildDoneVisitRow({ visitId: 'w2', serviceDate: D0 }, { role: 'OWNER', submitted: false })
        ],
        { orderId: A, orderStatus: 'IN_PROGRESS' }
      )
    );
    await step('CL-28 查看日誌只在 W1', page, async () => {
      await page.goto(`/owner/orders/${A}`);
      await expect(page.getByTestId('owner-order-detail-visit-row-w2')).toBeVisible();
      await expect(page.getByTestId('owner-order-detail-btn-view-log-w2')).toHaveCount(0);
      await expect(page.getByTestId('owner-order-detail-btn-view-log-w1')).toBeVisible();
    });
  });

  test('CL-30 系統逾時結束：自動結束標記、送出鈕啟用、「請於 {completedAt + 24h} 前送出」', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    const completedAt = addMinutesIso(MOCK_SERVER_TIME, -5);
    const dl = addMinutesIso(completedAt, 24 * 60);
    await mockApi(
      page,
      'GET',
      apiPath.visit(A, 'p2'),
      ok(
        donePanel({
          visitId: 'p2',
          completedAt,
          completionSource: 'SYSTEM',
          careLog: { deadlineAt: dl, expired: false }
        })
      )
    );
    await mockApi(
      page,
      'GET',
      apiPath.careLog(A, 'p2'),
      ok(
        buildSitterCareLog({
          visitId: 'p2',
          careLogId: 'cl-p2',
          status: 'DRAFT',
          text: '系統結束後補送',
          deadlineAt: dl,
          submittable: true,
          quota: BASIC
        })
      )
    );
    await step('CL-30 P2 面板', page, async () => {
      await openPanel(page, 'p2');
      await expect(page.getByTestId('sitter-visit-panel-auto-completed-label')).toBeVisible();
      await expect(page.getByTestId('sitter-care-log-btn-submit')).toBeEnabled();
      await expect(page.getByTestId('sitter-care-log-deadline')).toHaveText(
        `請於 ${tpe(dl)} 前送出`
      );
    });
  });
});

test.describe('TS-022 媒體額度與前端檢查（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  test('CL-35 FREE 快照：無上傳鈕、「此訂單方案僅支援文字回報」', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(
      page,
      'GET',
      apiPath.visit(A, 'f1'),
      ok(panel({ visitId: 'f1', name: '到府餵食', customName: undefined }))
    );
    await mockApi(
      page,
      'GET',
      apiPath.careLog(A, 'f1'),
      ok(
        buildSitterCareLog({
          visitId: 'f1',
          deadlineAt: undefined,
          quota: buildCareLogQuota({ planTier: 'FREE', imageLimit: 0, videoLimit: 0 })
        })
      )
    );
    await step('CL-35 F1 面板', page, async () => {
      await openPanel(page, 'f1');
      await expect(page.getByTestId('sitter-care-log-btn-upload')).toHaveCount(0);
      await expect(page.getByTestId('sitter-care-log-quota')).toHaveText(
        '此訂單方案僅支援文字回報'
      );
    });
  });

  test('CL-40 照片額度已滿：選檔後顯示「此行程照片額度已用完」，不發出 F16', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.visit(A, 'q1'), ok(panel({ visitId: 'q1' })));
    const full = Array.from({ length: 5 }, (_, i) => buildMediaItem({ mediaId: `q${i}` }));
    await serveMedia(page, full);
    await mockApi(
      page,
      'GET',
      apiPath.careLog(A, 'q1'),
      ok(
        buildSitterCareLog({
          visitId: 'q1',
          careLogId: 'cl-q',
          status: 'DRAFT',
          deadlineAt: undefined,
          quota: { ...BASIC, imageUsed: 5 },
          media: full
        })
      )
    );
    const f16 = await mockApi(
      page,
      'POST',
      apiPath.mediaUploads(A, 'q1'),
      ok(buildUploadSlot(), 201)
    );
    await step('CL-40 選 jpg500 → 額度用完提示、無 F16', page, async () => {
      await openPanel(page, 'q1');
      await page
        .getByTestId('sitter-care-log-input-file')
        .setInputFiles({ name: 'jpg500.jpg', mimeType: 'image/jpeg', buffer: JPG500 });
      await expect(page.getByTestId('sitter-visit-panel')).toContainText('此行程照片額度已用完');
      expect(f16).toHaveLength(0);
    });
  });

  test('CL-42 刪除媒體 m1 → 自列表消失；再上傳一張 → 新媒體出現', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.visit(A, 'q1'), ok(panel({ visitId: 'q1' })));
    const all = Array.from({ length: 5 }, (_, i) => buildMediaItem({ mediaId: `m${i + 1}` }));
    const m6 = buildMediaItem({ mediaId: 'm6' });
    await serveMedia(page, [...all, m6]);
    let f19: MockCalls = [];
    const up = await mockCareLogUpload(page, {
      orderId: A,
      visitId: 'q1',
      slot: buildUploadSlot({ uploadId: 'up-6' }),
      media: buildMediaCreated({ mediaId: 'm6', quota: { ...BASIC, imageUsed: 5 } })
    });
    await mockApi(page, 'GET', apiPath.careLog(A, 'q1'), () => {
      const list = [
        ...all.filter((m) => !(f19.length && m.mediaId === 'm1')),
        ...(up.complete.length ? [m6] : [])
      ];
      return ok(
        buildSitterCareLog({
          visitId: 'q1',
          careLogId: 'cl-q',
          status: 'DRAFT',
          deadlineAt: undefined,
          quota: { ...BASIC, imageUsed: list.length },
          media: list
        })
      );
    });
    f19 = await mockApi(
      page,
      'DELETE',
      apiPath.careLogMedia(A, 'q1', 'm1'),
      ok({ mediaId: 'm1', quota: { ...BASIC, imageUsed: 4 } })
    );
    await step('CL-42 點刪除 m1 → m1 消失', page, async () => {
      await openPanel(page, 'q1');
      await page.getByTestId('sitter-care-log-btn-delete-media-m1').click();
      await expect(page.getByTestId('sitter-care-log-media-item-m1')).toHaveCount(0);
      await expect(page.locator('[data-testid^="sitter-care-log-media-item-"]')).toHaveCount(4);
      expect(f19).toHaveLength(1);
    });
    await step('CL-42 再上傳一張 → m6 出現（F16 → F17 → PUT → F18）', page, async () => {
      await page
        .getByTestId('sitter-care-log-input-file')
        .setInputFiles({ name: 'jpg500.jpg', mimeType: 'image/jpeg', buffer: JPG500 });
      await page.getByTestId('sitter-care-log-btn-upload').click();
      await expect(page.getByTestId('sitter-care-log-media-item-m6')).toBeVisible();
      expect([up.slot.length, up.target.length, up.put.length, up.complete.length]).toEqual([
        1, 1, 1, 1
      ]);
    });
  });

  test('CL-60b 大張相機照：前端縮圖 + 壓縮，F16 宣告 image/webp 且 < 1 MB', async ({ page }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.visit(A, 't2'), ok(panel({ visitId: 't2' })));
    const m = buildMediaItem({ mediaId: 'mt' });
    await serveMedia(page, [m]);
    const pro = buildCareLogQuota({ planTier: 'PRO', imageLimit: 10, videoLimit: 2 });
    const up = await mockCareLogUpload(page, {
      orderId: A,
      visitId: 't2',
      slot: buildUploadSlot({ uploadId: 'up-t' }),
      media: buildMediaCreated({ mediaId: 'mt', quota: { ...pro, imageUsed: 1 } })
    });
    await mockApi(page, 'GET', apiPath.careLog(A, 't2'), () =>
      ok(
        buildSitterCareLog({
          visitId: 't2',
          deadlineAt: undefined,
          quota: { ...pro, imageUsed: up.complete.length },
          media: up.complete.length ? [m] : []
        })
      )
    );
    await openPanel(page, 't2');
    const big = await canvasImage(page, {
      w: 4032,
      h: 3024,
      type: 'image/jpeg',
      quality: 0.98,
      noise: false
    });
    await step('CL-60b 選 4032×3024 JPEG 上傳 → 完成', page, async () => {
      await page
        .getByTestId('sitter-care-log-input-file')
        .setInputFiles({ name: 'jpg4m.jpg', mimeType: 'image/jpeg', buffer: big });
      await page.getByTestId('sitter-care-log-btn-upload').click();
      await expect(page.getByTestId('sitter-care-log-media-item-mt')).toBeVisible();
      const file = (up.slot[0].body as { file: { contentType: string; sizeBytes: number } }).file;
      expect(file.contentType).toBe('image/webp');
      expect(file.sizeBytes).toBeLessThan(1048576);
      expect(up.put[0].bytes).toBe(file.sizeBytes);
      return { originalBytes: big.length, declared: file };
    });
  });

  test('CL-60c 壓到品質 0.5 仍 ≥ 1 MB 的雜訊圖：選檔後顯示「照片需小於 1MB」，不發出 F16', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.visit(A, 't2'), ok(panel({ visitId: 't2' })));
    await mockApi(
      page,
      'GET',
      apiPath.careLog(A, 't2'),
      ok(
        buildSitterCareLog({
          visitId: 't2',
          deadlineAt: undefined,
          quota: buildCareLogQuota({ planTier: 'PRO', imageLimit: 10, videoLimit: 2 })
        })
      )
    );
    const f16 = await mockApi(
      page,
      'POST',
      apiPath.mediaUploads(A, 't2'),
      ok(buildUploadSlot(), 201)
    );
    await openPanel(page, 't2');
    const noise = await canvasImage(page, { w: 2048, h: 2048, type: 'image/png', noise: true });
    await step('CL-60c 選 noise-big → 「照片需小於 1MB」', page, async () => {
      await page
        .getByTestId('sitter-care-log-input-file')
        .setInputFiles({ name: 'noise-big.png', mimeType: 'image/png', buffer: noise });
      await expect(page.getByTestId('sitter-visit-panel')).toContainText('照片需小於 1MB');
      expect(f16).toHaveLength(0);
      return { noiseBytes: noise.length };
    });
  });

  test('CL-61 直傳 GCS 失敗 → 「上傳失敗，請稍候重試」與重試鈕；重試不再送 F16、沿用同一 uploadId 完成', async ({
    page
  }) => {
    await mockDemoSession(page, 'sitter');
    await mockApi(page, 'GET', apiPath.visit(A, 't2'), ok(panel({ visitId: 't2' })));
    const m = buildMediaItem({ mediaId: 'mr' });
    await serveMedia(page, [m]);
    const pro = buildCareLogQuota({ planTier: 'PRO', imageLimit: 10, videoLimit: 2 });
    const slot = buildUploadSlot({ uploadId: 'up-r' });
    const up = await mockCareLogUpload(page, {
      orderId: A,
      visitId: 't2',
      slot,
      media: buildMediaCreated({ mediaId: 'mr', quota: { ...pro, imageUsed: 1 } }),
      putStatus: 503
    });
    await mockApi(page, 'GET', apiPath.careLog(A, 't2'), () =>
      ok(
        buildSitterCareLog({
          visitId: 't2',
          deadlineAt: undefined,
          quota: { ...pro, imageUsed: up.complete.length },
          media: up.complete.length ? [m] : []
        })
      )
    );
    await step('CL-61 第一次 PUT 失敗 → 錯誤文案、保留檔案、出現重試鈕', page, async () => {
      await openPanel(page, 't2');
      await page
        .getByTestId('sitter-care-log-input-file')
        .setInputFiles({ name: 'jpg500.jpg', mimeType: 'image/jpeg', buffer: JPG500 });
      await page.getByTestId('sitter-care-log-btn-upload').click();
      await expect(page.getByTestId('sitter-visit-panel').getByRole('alert')).toHaveText(
        '上傳失敗，請稍候重試'
      );
      await expect(page.getByTestId('sitter-care-log-btn-upload')).toHaveText('重試上傳');
      expect(
        await page
          .getByTestId('sitter-care-log-input-file')
          .evaluate((el) => (el as HTMLInputElement).files?.[0]?.name)
      ).toBe('jpg500.jpg');
      expect(up.complete).toHaveLength(0);
    });
    // 解除攔截：之後的 PUT 成功（後註冊的 route 優先）
    const okPut: string[] = [];
    await page.route(
      (url) => url.hostname === 'storage.googleapis.com' && url.pathname.includes('up-r'),
      (route) => {
        if (route.request().method() !== 'PUT') return route.fallback();
        okPut.push(route.request().url());
        return route.fulfill({ status: 200, body: '' });
      }
    );
    await step(
      'CL-61 點重試 → 媒體出現；F16 整個步驟恰 1 次，沿用同一槽位 F17 → PUT → F18',
      page,
      async () => {
        await page.getByTestId('sitter-care-log-btn-upload').click();
        await expect(page.getByTestId('sitter-care-log-media-item-mr')).toBeVisible();
        expect(up.slot).toHaveLength(1);
        expect(up.target).toHaveLength(2);
        expect(okPut).toHaveLength(1);
        expect(okPut[0]).toContain('up-r');
        expect(up.complete).toHaveLength(1);
        return {
          f16Calls: up.slot.length,
          f17Calls: up.target.length,
          f18Calls: up.complete.length
        };
      }
    );
  });
});

test.describe('TS-022 飼主 / ADMIN 日誌檢視（mock）', () => {
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  const media = [
    buildMediaItem({ mediaId: 'm1', caption: '吃飯中' }),
    buildMediaItem({ mediaId: 'm2', caption: '睡午覺' })
  ];
  const submittedAt = '2026-12-01T03:21:00Z';
  const ownerLog = (o: Partial<CareLogView> = {}) =>
    buildOwnerCareLog({
      visitId: V1,
      visitName: '早上服務',
      serviceDate: D0,
      text: '已餵藥',
      submittedAt,
      media,
      ...o
    });

  const loadedImages = (page: Page) =>
    page
      .getByTestId('owner-care-log-view')
      .locator('img')
      .evaluateAll((els) => els.map((e) => (e as HTMLImageElement).naturalWidth));

  test('CL-75 飼主訂單詳情 → 查看日誌：名稱、文字、2 張照片已載入、說明、送出時間', async ({
    page
  }) => {
    await mockDemoSession(page, 'client');
    await mockOrderDetail(
      page,
      buildOrderDetail({ orderId: A, role: 'OWNER', status: 'IN_PROGRESS', allowedActions: [] })
    );
    await mockModificationHistory(page, A, []);
    await mockVisits(
      page,
      buildVisitList(
        [
          buildDoneVisitRow(
            { visitId: V1, serviceDate: D0, name: '早上服務' },
            { role: 'OWNER', submitted: true }
          ),
          {
            ...buildDoneVisitRow(
              { visitId: 'v3', serviceDate: D0 },
              { role: 'OWNER', submitted: false }
            ),
            status: 'IN_PROGRESS'
          }
        ],
        { orderId: A, orderStatus: 'IN_PROGRESS' }
      )
    );
    const f13 = await mockApi(page, 'GET', apiPath.careLog(A, V1), ok(ownerLog()));
    await serveMedia(page, media);
    await step('CL-75 V1 有查看日誌、V3（DRAFT）沒有', page, async () => {
      await page.goto(`/owner/orders/${A}`);
      await expect(page.getByTestId(`owner-order-detail-btn-view-log-${V1}`)).toBeVisible();
      await expect(page.getByTestId('owner-order-detail-visit-row-v3')).toBeVisible();
      await expect(page.getByTestId('owner-order-detail-btn-view-log-v3')).toHaveCount(0);
    });
    await step('CL-75 點查看日誌 → owner-care-log-view 內容與照片', page, async () => {
      await page.getByTestId(`owner-order-detail-btn-view-log-${V1}`).click();
      await expect(page).toHaveURL(new RegExp(`/orders/${A}/visits/${V1}/care-log$`));
      const view = page.getByTestId('owner-care-log-view');
      await expect(page.getByTestId('owner-care-log-visit-name')).toHaveText('早上服務');
      await expect(view).toContainText('已餵藥');
      await expect(view).toContainText('吃飯中');
      await expect(view).toContainText('睡午覺');
      await expect(view).toContainText(tpe(submittedAt));
      await expect.poll(() => loadedImages(page)).toHaveLength(2);
      await expect.poll(async () => (await loadedImages(page)).every((w) => w > 0)).toBe(true);
      return { f13Calls: f13.length, naturalWidths: await loadedImages(page) };
    });
  });

  for (const c of [
    { id: 'CL-63', role: 'admin' as const, label: 'ADMIN 檢視 DISPUTED 訂單已送出日誌（唯讀）' },
    { id: 'CL-65', role: 'client' as const, label: '飼主檢視 DISPUTED 訂單日誌，圖片載入' },
    { id: 'CL-67', role: 'client' as const, label: '飼主檢視 COMPLETED 訂單日誌仍可查看' }
  ]) {
    test(`${c.id} ${c.label}`, async ({ page }) => {
      await mockDemoSession(page, c.role);
      const p2 = [buildMediaItem({ mediaId: 'p2' })];
      await mockApi(
        page,
        'GET',
        apiPath.careLog(A, 'd1'),
        ok(ownerLog({ visitId: 'd1', text: 'D1 已送出', media: p2 }))
      );
      await serveMedia(page, p2);
      await step(`${c.id} /orders/{D}/visits/{D1}/care-log`, page, async () => {
        await page.goto(`/orders/${A}/visits/d1/care-log`);
        const view = page.getByTestId('owner-care-log-view');
        await expect(view).toContainText('D1 已送出');
        await expect.poll(() => loadedImages(page)).toEqual([expect.any(Number)]);
        expect((await loadedImages(page))[0]).toBeGreaterThan(0);
        await expect(view.locator('input, textarea')).toHaveCount(0);
        await expect(view.getByRole('button', { name: /送出|暫存|刪除|上傳/ })).toHaveCount(0);
      });
    });
  }

  test('CL-77 飼主檢視未自訂名稱的行程：visit-name「到府餵食」', async ({ page }) => {
    await mockDemoSession(page, 'client');
    await mockApi(
      page,
      'GET',
      apiPath.careLog(A, 'f2'),
      ok(ownerLog({ visitId: 'f2', visitName: '到府餵食', media: [] }))
    );
    await step('CL-77 owner-care-log-visit-name', page, async () => {
      await page.goto(`/orders/${A}/visits/f2/care-log`);
      await expect(page.getByTestId('owner-care-log-visit-name')).toHaveText('到府餵食');
    });
  });
});
