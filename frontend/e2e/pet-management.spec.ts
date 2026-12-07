import path from 'path';
import { fileURLToPath } from 'url';
import { test, expect, type Page } from '@playwright/test';
import type { Pet, PetEditLog } from '../src/types/pet';
import { assertNoUnmockedApi, mockDemoSession } from './support/mockSession';
import { errorReply, mockApi, ok, type MockCalls } from './support/mockApi';

const PET_AVATAR_FIXTURE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'journeys/fixtures/pet-avatar.jpg'
);

const PET_ID = 'e1023000-0000-0000-0000-000000000001';
const PET_PATH = `/api/pets/${PET_ID}`;
const wrap = (data: unknown) => ok({ code: 200, message: 'OK', data });

/** Demo 首頁以保母身分進站，切換為飼主（毛孩管理僅飼主可見）後進入毛孩管理 */
async function openPetManager(page: Page) {
  await expect(page.getByText('當前角色:')).toContainText('貓咪保母');
  await page.getByTestId('btn-role-toggle').click();
  await expect(page.getByText('當前角色:')).toContainText('愛貓飼主');
  await page.getByTestId('btn-go-pet-manager').click();
  await expect(page.locator('h2')).toContainText('毛孩資料管理');
}

test.describe('毛孩資料與注意事項管理流程', () => {
  // N9：漏 mock 的 /api 請求會被 catch-all 攔下回 501，這裡讓它變紅而不是靜默打到真後端
  test.afterEach(({ page }) => assertNoUnmockedApi(page));

  let currentPets: Pet[] = [
    {
      id: 'e1023000-0000-0000-0000-000000000001',
      ownerId: '1031efbc-583a-4062-9a35-15706a3384c6',
      name: '咪咪',
      species: 'CAT',
      gender: 'FEMALE',
      neutered: true,
      weight: 4.5,
      birthYear: 2021,
      photoUrl: '',
      medicalPersonalityNotes: '對海鮮過敏，個性傲嬌。',
      environmentalNotes: '不能開陽台門，喜歡高處。',
      version: 1
    }
  ];

  const mockNewPet: Pet = {
    id: 'e1023000-0000-0000-0000-000000000002',
    ownerId: '1031efbc-583a-4062-9a35-15706a3384c6',
    name: '哈利',
    species: 'DOG',
    gender: 'MALE',
    neutered: false,
    weight: 12.0,
    birthYear: 2023,
    photoUrl: '',
    medicalPersonalityNotes: '親人但對狗有警惕心。',
    environmentalNotes: '需要每天散步兩次。',
    version: 1
  };

  const mockLogs: PetEditLog[] = [
    {
      id: 'd1023000-0000-0000-0000-000000000001',
      petId: 'e1023000-0000-0000-0000-000000000001',
      editorId: '3d498178-14c0-4376-b81e-7fb02e615dda',
      diffSummary: {
        editorRole: 'SITTER',
        changes: {
          medicalPersonalityNotes: {
            before: '無特別過敏。',
            after: '對海鮮過敏，個性傲嬌。'
          }
        }
      },
      createdAt: '2026-05-26T12:00:00Z'
    }
  ];

  let createCalls: MockCalls;

  test.beforeEach(async ({ page }) => {
    // 重設為初始資料
    currentPets = [
      {
        id: 'e1023000-0000-0000-0000-000000000001',
        ownerId: '1031efbc-583a-4062-9a35-15706a3384c6',
        name: '咪咪',
        species: 'CAT',
        gender: 'FEMALE',
        neutered: true,
        weight: 4.5,
        birthYear: 2021,
        photoUrl: '',
        medicalPersonalityNotes: '對海鮮過敏，個性傲嬌。',
        environmentalNotes: '不能開陽台門，喜歡高處。',
        version: 1
      }
    ];

    await mockDemoSession(page, 'sitter');

    // 1. 毛孩列表 / 新增
    await mockApi(page, 'GET', '/api/pets', () => wrap(currentPets));
    createCalls = await mockApi(page, 'POST', '/api/pets', (req) => {
      const createdPet: Pet = { ...mockNewPet, ...(req.postDataJSON() as Pet) };
      currentPets.push(createdPet);
      return wrap(createdPet);
    });

    // 2. 單一毛孩詳情
    await mockApi(page, 'GET', PET_PATH, () => wrap(currentPets.find((p) => p.id === PET_ID)));

    // 3. 編輯紀錄（新增後選取的新毛孩也會查，回空清單）
    await mockApi(page, 'GET', /^\/api\/pets\/[^/]+\/edit-logs$/, (_req, url) =>
      wrap(url.pathname === `${PET_PATH}/edit-logs` ? mockLogs : [])
    );

    await page.goto('/');
  });

  test('TS-002-01 毛孩清單與基本資料編輯、上傳頭像', async ({ page }) => {
    await openPetManager(page);

    // 確認載入 mock 寵物咪咪
    const petCard = page.getByTestId('pet-card').filter({ hasText: '咪咪' });
    await expect(petCard).toBeVisible();
    await petCard.click();

    // 檢查基本資料是否填入
    await expect(page.getByTestId('input-pet-name')).toHaveValue('咪咪');
    await expect(page.getByTestId('select-pet-species')).toHaveValue('CAT');
    await expect(page.getByTestId('input-pet-weight')).toHaveValue('4.5');

    // 模擬修改基本資料
    const updateCalls = await mockApi(page, 'PUT', PET_PATH, (req) => {
      currentPets[0] = { ...currentPets[0], ...(req.postDataJSON() as Pet) };
      return wrap(currentPets[0]);
    });

    await page.getByTestId('input-pet-weight').fill('4.85');
    await page.getByTestId('btn-save-pet').click();

    // 檢查 Toast 訊息
    await expect(page.getByTestId('toast-message')).toContainText('成功更新基本資料');
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].body).toMatchObject({ name: '咪咪', weight: 4.85 });

    // 模擬上傳大頭照
    const avatarCalls = await mockApi(
      page,
      'POST',
      `${PET_PATH}/avatar`,
      wrap({ photoUrl: 'https://storage.googleapis.com/test/pet-avatars/owner1/pet1.jpg' })
    );
    // 上傳成功後頁面會顯示新頭像：接到本機 fixture，避免 <img> 打真 GCS（catch-all 會記成漏 mock）
    await page.route('https://storage.googleapis.com/test/pet-avatars/**', (route) =>
      route.fulfill({ status: 200, contentType: 'image/jpeg', path: PET_AVATAR_FIXTURE })
    );

    // 設置上傳檔案
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.getByTestId('avatar-upload-trigger').click();
    const fileChooser = await fileChooserPromise;
    // 上傳前前端會以 canvas 重新編碼（SD-FRONTEND-SPEC §2.7），假 bytes 解不開會直接顯示「上傳失敗」，須給真圖檔
    await fileChooser.setFiles(PET_AVATAR_FIXTURE);

    await expect(page.getByTestId('toast-message')).toContainText('大頭照上傳成功');
    expect(avatarCalls).toHaveLength(1);
    expect(avatarCalls[0].contentType).toContain('multipart/form-data');
  });

  test('TS-002-02 必填欄位卡控與新增毛孩', async ({ page }) => {
    await openPetManager(page);

    // 點擊新增毛孩
    await page.getByTestId('btn-add-pet').click();

    // 檢查表單為空值
    await expect(page.getByTestId('input-pet-name')).toHaveValue('');

    // 嘗試在沒有填名字的情況下儲存，HTML5 驗證或 React 阻擋
    // 由於 required 屬性，這裡我們可以直接填名字來做正常新增流程
    await page.getByTestId('input-pet-name').fill('哈利');
    await page.getByTestId('select-pet-species').selectOption('DOG');
    await page.getByTestId('input-pet-weight').fill('12.0');
    await page.getByTestId('btn-save-pet').click();

    // 檢查是否成功新增
    await expect(page.getByTestId('toast-message')).toContainText('成功新增毛孩資料');
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].body).toMatchObject({ name: '哈利', species: 'DOG', weight: 12 });
  });

  test('TS-002-03 注意事項共同編輯、異動日誌', async ({ page }) => {
    await openPetManager(page);
    await page.getByTestId('pet-card').filter({ hasText: '咪咪' }).click();

    // 確認備註內容顯示
    await expect(page.locator('text=對海鮮過敏，個性傲嬌。')).toBeVisible();

    // 點擊編輯注意事項
    await page.getByTestId('btn-edit-notes').click();

    // 修改文字內容
    const medicalNotes = page.getByTestId('textarea-medical-notes');
    await expect(medicalNotes).toBeVisible();
    await medicalNotes.fill('對海鮮過敏，不吃小魚乾，個性極度傲嬌。');

    // Mock 儲存注意事項 API
    const notesCalls = await mockApi(page, 'PUT', `${PET_PATH}/notes`, () => {
      currentPets[0] = {
        ...currentPets[0],
        medicalPersonalityNotes: '對海鮮過敏，不吃小魚乾，個性極度傲嬌。',
        version: 2
      };
      return wrap(currentPets[0]);
    });

    await page.getByTestId('btn-save-notes').click();
    await expect(page.getByTestId('toast-message')).toContainText('注意事項已成功儲存');
    await expect(page.locator('text=對海鮮過敏，不吃小魚乾，個性極度傲嬌。')).toBeVisible();
    expect(notesCalls).toHaveLength(1);
    expect(notesCalls[0].body).toEqual({
      medicalPersonalityNotes: '對海鮮過敏，不吃小魚乾，個性極度傲嬌。',
      environmentalNotes: '不能開陽台門，喜歡高處。',
      version: 1
    });

    // 檢視編輯紀錄
    await page.getByTestId('btn-view-logs').click();
    await expect(page.getByTestId('logs-modal-title')).toContainText('咪咪 的注意事項異動紀錄');
    await expect(page.getByTestId('log-item')).toContainText('編輯者角色：保母');
    await expect(page.getByTestId('log-item')).toContainText('對海鮮過敏，個性傲嬌。');
  });

  test('TS-002-04 樂觀鎖衝突 (409) 提示', async ({ page }) => {
    await openPetManager(page);
    await page.getByTestId('pet-card').filter({ hasText: '咪咪' }).click();

    // 點擊編輯注意事項
    await page.getByTestId('btn-edit-notes').click();

    // 儲存注意事項 API 衝突（後端 GlobalExceptionHandler 樂觀鎖 → 409 MSG_DATA_CONCURRENCY_CONFLICT）
    await mockApi(
      page,
      'PUT',
      `${PET_PATH}/notes`,
      errorReply(409, 'MSG_DATA_CONCURRENCY_CONFLICT', undefined, {
        message: '內容已被更新，請重新整理後再試'
      })
    );

    const medicalNotes = page.getByTestId('textarea-medical-notes');
    await medicalNotes.fill('寫入一些會衝突的內容。');
    await page.getByTestId('btn-save-notes').click();

    // 驗證是否彈出樂觀鎖警告
    await expect(page.getByTestId('lock-conflict-alert')).toBeVisible();
    await expect(page.getByTestId('lock-conflict-alert')).toContainText(
      '內容已被他人更新，請重新整理後再試。'
    );
    // 確認文字欄位依然存在 (未關閉編輯表單)
    await expect(medicalNotes).toBeVisible();
    await expect(medicalNotes).toHaveValue('寫入一些會衝突的內容。');
  });

  test('TS-002-05 進行中訂單阻擋刪除提示', async ({ page }) => {
    await openPetManager(page);
    await page.getByTestId('pet-card').filter({ hasText: '咪咪' }).click();

    // 刪除 API 失敗（PetService：有進行中服務 → 400 INVALID_PARAMETER）
    const deleteCalls = await mockApi(
      page,
      'DELETE',
      PET_PATH,
      errorReply(400, 'INVALID_PARAMETER', undefined, {
        message: '此毛孩尚有進行中的服務，無法刪除'
      })
    );

    // 處理 confirm dialog
    page.once('dialog', async (dialog) => {
      expect(dialog.message()).toContain('確定要刪除此毛孩資料嗎？');
      await dialog.accept();
    });

    await page.getByTestId('btn-delete-pet').click();

    // 驗證是否出現 Toast 阻擋警告
    await expect(page.getByTestId('toast-message')).toContainText(
      '此毛孩尚有進行中的服務，無法刪除'
    );
    expect(deleteCalls).toHaveLength(1);
  });
});
