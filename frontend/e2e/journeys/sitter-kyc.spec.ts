import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import type { CreateOrderRequest } from '../../src/api/orderApi';
import type {
  KycSubmitResult,
  KycTransitionResult,
  SitterKycMe,
  SitterKycSummary
} from '../../src/api/kycApi';
import { step, apiStep } from '../support/evidence';
import { PNG_MAGIC, JPEG_MAGIC } from '../support/imageFixtures';
import { addDaysYmd, taipeiDate } from '../support/orderFixtures';
import {
  type AccountRole,
  type ApiResult,
  type SitterSetupInput,
  type TestAccount,
  ALL_EMAIL_PREFERENCES_OFF,
  DEFAULT_PAYOUT_ACCOUNT,
  REMOVED_KYC_ENDPOINTS,
  auditsOf,
  awaitKycInspect,
  awaitOrderStatus,
  codePoints,
  dispatchEmailsFor,
  expectApiError,
  expectCalls,
  expectImageLoaded,
  expectNoUrl,
  fetchSignedUrl,
  forceVisitStatus,
  fulfillApi,
  guardTaipeiMidnight,
  inspectKyc,
  kycApi,
  kycApprove,
  kycCounts,
  kycFixture,
  kycLatestRecordId,
  kycNotificationsOf,
  kycReject,
  kycSubmit,
  kycSuspend,
  kycUnsuspend,
  listMyNotifications,
  newIdempotencyKey,
  newNotificationsSince,
  newRunId,
  notificationIds,
  objectKeyOfSignedUrl,
  openBrowserAs,
  orderApi,
  ownerSetup,
  pageText,
  parseMultipart,
  pngUpload,
  pollUntil,
  profileApi,
  provisionAndLogin,
  rawApi,
  redactUrl,
  responseBodyOf,
  runKycCron,
  serverNowMs,
  setBrowserAuth,
  sha256,
  sitterPlanApi,
  sitterSetup,
  switchRole,
  taipeiMidnightMs,
  tpeSlash,
  trackApiCalls,
  trackRawRequests,
  unwrap
} from './helpers';

/**
 * TS-017（Approved 2026-12-10）§2.1–§2.3：保母提交與查看、ADMIN 審核與停權、證件存取安全。
 * 打真後端（CI = 正式站），帳號一律 `@e2e-journey.test`。依 TS 子模組拆成 3 個互相獨立的 test
 * （不用 describe.serial：serial 在 retry 時整組重跑），各自 provision 只用到的 §1.1 帳號、各自 newRunId()。
 * 原本跨子模組共用的資料改在用到的 test 內自建：KY-16 的 S-rj 退件（API SUBMIT + REJECT）、
 * KY-26 / KY-42 的 S-rej R0 / R1（API 版 KY-08）、KY-27 / KY-28 的 S-new 待審（SUBMIT）、
 * KY-40 / KY-43 的 S-png 紀錄（API 版 KY-11）、KY-41 的上傳 bytes（重走 KY-02 畫面上傳並攔截 K1 原文）。
 * KY-45（等 305 秒）獨立一個 describe。§2.4 在 sitter-kyc-retention.spec.ts。步驟標籤以 TS 步驟 ID（KY-NN）開頭。
 */

const BADGE = {
  UNVERIFIED: '未認證',
  PENDING_REVIEW: '審核中',
  REJECTED: '未通過',
  SUSPENDED: '已停權',
  VERIFIED: '已認證'
} as const;
const BANNER_UNVERIFIED = '尚未完成實名認證，完成後才能接受預約';
const BANNER_PENDING = '資料審核中，審核結果將以通知告知';
const NOTICE = '證件僅供平台實名審核使用，只有您與平台管理員可檢視';
const OWNER_SUSPEND_TITLE = '保母暫停接受新預約';
const OWNER_SUSPEND_CONTENT =
  '保母 小明 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價';
const K1_PATH = '/api/sitter/kyc/submissions';
const PLAN_PRICE = 500;

const errOf = (r: ApiResult) => ({
  status: r.status,
  code: r.error?.code,
  payload: r.error?.payload
});

/** 依序比對多個錯誤回應，回傳證據 */
function expectErrors(
  results: ApiResult[],
  expected: { status: number; code: string; payload?: Record<string, unknown> }[]
) {
  expect(results).toHaveLength(expected.length);
  results.forEach((r, i) =>
    expectApiError(r, expected[i].status, expected[i].code, expected[i].payload)
  );
  return results.map(errOf);
}

interface SitterCtx {
  account: TestAccount;
  planId?: string;
}

interface OwnerCtx {
  account: TestAccount;
  catId: string;
}

async function provisionSitter(
  request: APIRequestContext,
  runId: string,
  alias: string,
  displayName: string,
  setup: Omit<SitterSetupInput, 'userId'> | null,
  opts: { roles?: AccountRole[]; sitterProfile?: boolean } = {}
): Promise<SitterCtx> {
  const account = await provisionAndLogin(request, {
    alias,
    roles: opts.roles ?? ['SITTER'],
    displayName,
    runId,
    ...(opts.sitterProfile === undefined ? {} : { sitterProfile: opts.sitterProfile })
  });
  if (!setup) return { account };
  const res = await sitterSetup(request, { userId: account.userId, ...setup });
  return { account, planId: res.plans.p1 };
}

async function provisionOwner(
  request: APIRequestContext,
  runId: string,
  alias: string,
  orderAffairEmail = true
): Promise<OwnerCtx> {
  const account = await provisionAndLogin(request, {
    alias,
    roles: ['OWNER'],
    displayName: `飼主${alias}`,
    runId
  });
  const set = await ownerSetup(request, {
    userId: account.userId,
    pets: [{ key: 'cat', name: `${alias}的貓`, type: 'CAT' }],
    emailPreferences: { ORDER_AFFAIR: orderAffairEmail }
  });
  return { account, catId: set.pets.cat };
}

/** 標準送單（TS-005 §1）：方案 P1 × 單日 × 每日 1 次 × 飼主的貓，expectedAmount = 500 */
const bookBody = (
  sitterId: string,
  planId: string,
  owner: OwnerCtx,
  date: string
): CreateOrderRequest => ({
  sitterId,
  groups: [{ planId, dates: [date], dailyCount: 1, petIds: [owner.catId] }],
  expectedAmount: PLAN_PRICE
});

/** 確認鏈（TS-017 §1.2）：E6 原價報價 → E11 憑證 → E14 核對 → CONFIRMED */
async function confirmChain(
  request: APIRequestContext,
  sitter: TestAccount,
  owner: TestAccount,
  orderId: string
) {
  const quoted = unwrap(
    await orderApi.quoteOrder(request, sitter, orderId, { expectedAmount: PLAN_PRICE }),
    'E6'
  );
  const paymentId = quoted.payment?.paymentId ?? '';
  await awaitOrderStatus(request, owner, orderId, ['PENDING_PAYMENT']);
  const sub = unwrap(
    await orderApi.submitPaymentProof(request, owner, orderId, paymentId, {
      lastFive: '12345',
      file: pngUpload()
    }),
    'E11'
  );
  unwrap(
    await orderApi.verifyPayment(request, sitter, orderId, paymentId, sub.submissionId),
    'E14'
  );
  await awaitOrderStatus(request, owner, orderId, ['CONFIRMED']);
}

const sitterKycUi = (page: Page) => ({
  badge: page.getByTestId('sitter-kyc-status-badge'),
  banner: page.getByTestId('sitter-kyc-banner'),
  notice: page.getByTestId('sitter-kyc-collection-notice'),
  form: page.getByTestId('sitter-kyc-form'),
  front: page.getByTestId('sitter-kyc-input-id-card-front'),
  selfie: page.getByTestId('sitter-kyc-input-selfie'),
  submit: page.getByTestId('sitter-kyc-btn-submit'),
  rejectReason: page.getByTestId('sitter-kyc-reject-reason')
});

const adminKycUi = (page: Page) => ({
  badge: page.getByTestId('admin-kyc-sitter-status-badge'),
  email: page.getByTestId('admin-kyc-sitter-email'),
  fullName: page.getByTestId('admin-kyc-sitter-full-name'),
  submittedAt: page.getByTestId('admin-kyc-sitter-submitted-at'),
  imgFront: page.getByTestId('admin-kyc-sitter-image-id-card-front'),
  imgSelfie: page.getByTestId('admin-kyc-sitter-image-selfie'),
  rejectReason: page.getByTestId('admin-kyc-sitter-reject-reason'),
  suspendReason: page.getByTestId('admin-kyc-sitter-suspend-reason'),
  approve: page.getByTestId('admin-kyc-sitter-btn-approve'),
  rejectInput: page.getByTestId('admin-kyc-sitter-input-reject-reason'),
  reject: page.getByTestId('admin-kyc-sitter-btn-reject'),
  suspendInput: page.getByTestId('admin-kyc-sitter-input-suspend-reason'),
  suspend: page.getByTestId('admin-kyc-sitter-btn-suspend'),
  unsuspendInput: page.getByTestId('admin-kyc-sitter-input-unsuspend-reason'),
  unsuspend: page.getByTestId('admin-kyc-sitter-btn-unsuspend'),
  error: page.getByTestId('admin-kyc-sitter-error')
});

/** 元素文字逐字（不經 toHaveText 的空白正規化，驗「無前後空白」） */
const exactText = async (page: Page, testId: string) =>
  (await page.getByTestId(testId).textContent()) ?? '';

const notNullish = (v: unknown) => v !== undefined && v !== null;

/** 頁面發出的第一次請求的回應 body */
async function firstBody<T>(calls: { responseBody?: unknown }[], label: string): Promise<T> {
  await expect.poll(() => calls.length, { message: `${label} 應發出請求` }).toBeGreaterThan(0);
  return responseBodyOf<T>(calls[0]);
}

/** KY-24 的 500 code point 退件原因 RR（KY-16 在 §2.1 test 自建 S-rj 退件時共用） */
const RR = '退件測試' + 'a'.repeat(495) + '🐱';

/** 「今天」取 E31 serverTime 換算（TS §0.1），並組 §1.1 的 sitter-setup 參數 */
async function setupBase(request: APIRequestContext, anySitterId: string) {
  const { serverTime } = await serverNowMs(request, anySitterId);
  const today = taipeiDate(serverTime);
  const at = (days: number) => new Date(taipeiMidnightMs(addDaysYmd(today, days))).toISOString();
  const base = { tier: 'FREE' as const, subscriptionExpiresAt: at(30) };
  const bookable = {
    ...base,
    profileVisible: true,
    payoutAccount: DEFAULT_PAYOUT_ACCOUNT,
    plans: [
      { key: 'p1', title: '到府餵食', unitPrice: PLAN_PRICE, petTypes: ['CAT'], active: true }
    ],
    emailPreferences: ALL_EMAIL_PREFERENCES_OFF
  };
  return { serverTime, today, at, base, bookable };
}

/** 每個 test 第一位保母：先 provision（無 setup）取 E31 serverTime，再補 §1.1 基本 setup */
async function provisionFirstSitter(
  request: APIRequestContext,
  runId: string,
  alias: string,
  displayName: string
) {
  const first = await provisionSitter(request, runId, alias, displayName, null);
  const t = await setupBase(request, first.account.userId);
  await sitterSetup(request, { userId: first.account.userId, ...t.base });
  return { first, ...t };
}

const provisionAdmin = (
  request: APIRequestContext,
  runId: string,
  alias: string,
  displayName: string
) => provisionAndLogin(request, { alias, roles: ['ADMIN'], displayName, runId });

/**
 * S-rej 的 R0 / R1（KY-08 結果的 API 版，§2.2 KY-26、§2.3 KY-42 自建用）：
 * SUBMIT → REJECT("  照片模糊  ") 得 R0 → 以 jpg-ok2 / png-ok2 重新 SUBMIT 得 R1（取代 R0）
 */
async function supersededPair(request: APIRequestContext, admin: TestAccount, sRej: TestAccount) {
  const sub0 = await kycSubmit(request, sRej);
  const rej = await kycReject(request, admin, sRej.userId, '  照片模糊  ');
  expect(rej.kycStatus).toBe('REJECTED');
  expect(rej.recordId).toBe(sub0.recordId);
  await awaitKycInspect(request, sRej.userId, (i) => i.kycStatus === 'REJECTED');
  const sub1 = await kycSubmit(request, sRej, {
    idCardFront: kycFixture('jpg-ok2'),
    selfie: kycFixture('png-ok2')
  });
  const kt1 = await awaitKycInspect(request, sRej.userId, (i) => i.records.length === 2);
  const rec0 = kt1.records.find((r) => r.recordId === sub0.recordId)!;
  const rec1 = kt1.records.find((r) => r.recordId === sub1.recordId)!;
  expect(rec0).toMatchObject({ status: 'REJECTED', rejectReason: '照片模糊' });
  expect(notNullish(rec0.supersededAt), 'R0 supersededAt 有值').toBe(true);
  expect(rec1.status).toBe('PENDING');
  expect(kt1.kycStatus).toBe('PENDING_REVIEW');
  return {
    r0: { recordId: sub0.recordId },
    r1: { recordId: sub1.recordId, submittedAt: sub1.submittedAt },
    kt1: kycCounts(kt1)
  };
}

test.describe('TS-017 保母實名認證與資格審查（KYC）', { tag: '@journey' }, () => {
  // §2.1 timeout：2026-12-11 deploy run 48778043515 retry 2 實測 provision 31 帳號 105 秒（約 3.4 秒 / 帳號）、
  // KY-01 ~ KY-15 合計約 155 秒、KY-16 約 6 秒。本 test 16 帳號約 55 秒 + KY-16 前置（SUBMIT + REJECT）約 10 秒，
  // 估約 230 秒；取 2 倍餘裕 480 秒（KY-12 上傳 20 MB / 21 MB 受 runner 上行頻寬影響最大，實測 36 秒）
  test('§2.1 保母提交與查看（KY-01 ~ KY-16）', async ({ request, browser }) => {
    test.setTimeout(480_000);
    const runId = newRunId();
    const jpgOk = kycFixture('jpg-ok');
    const jpgOk2 = kycFixture('jpg-ok2');
    const pngOk = kycFixture('png-ok');
    const pngOk2 = kycFixture('png-ok2');

    const p = await apiStep(
      '前置：provision §2.1 用的 §1.1 帳號（S-new、S-nokey、S-ver、S-sus、S-race、S-rej、S-file、S-max、S-png、S-dual、S-noprof、S-lock、S-rj、owner-X、owner-Z、admin）',
      async () => {
        const { first, serverTime, today, at, base, bookable } = await provisionFirstSitter(
          request,
          runId,
          's-new',
          '新保母'
        );
        const s = async (
          alias: string,
          name: string,
          setup: Omit<SitterSetupInput, 'userId'> | null,
          opts: { roles?: AccountRole[]; sitterProfile?: boolean } = {}
        ) => provisionSitter(request, runId, alias, name, setup, opts);
        return {
          serverTime,
          today,
          sNew: first,
          sNokey: await s('s-nokey', '無金鑰保母', base),
          sVer: await s('s-ver', '已認證保母', { ...base, kycStatus: 'VERIFIED' }),
          sSus: await s('s-sus', '已停權保母', { ...base, kycStatus: 'VERIFIED', suspended: true }),
          sRace: await s('s-race', '併發保母', base),
          sRej: await s('s-rej', '退件保母', base),
          sFile: await s('s-file', '檔案保母', base),
          sMax: await s('s-max', '上限保母', base),
          sPng: await s('s-png', '格式保母', base),
          sDual: await s('s-dual', '雙角色保母', base, { roles: ['OWNER', 'SITTER'] }),
          sNoprof: await s('s-noprof', '無檔案保母', null, { sitterProfile: false }),
          sLock: await s('s-lock', '鎖定保母', { tier: 'FREE', subscriptionExpiresAt: at(-1) }),
          sRj: await s('s-rj', '退件審核保母', bookable),
          ownerX: await provisionOwner(request, runId, 'owner-x'),
          ownerZ: await provisionOwner(request, runId, 'owner-z'),
          admin: await provisionAdmin(request, runId, 'admin', '審核員')
        };
      }
    );
    guardTaipeiMidnight(p.serverTime);
    const D = (n: number) => addDaysYmd(p.today, n);
    const { admin } = p;
    const sNew = p.sNew.account;
    const ownerZ = p.ownerZ.account;
    const ownerX = p.ownerX.account;
    // ================================================================ §2.1 子模組 1
    const sNewPage = await openBrowserAs(browser, sNew);
    const sNewK2 = trackApiCalls(sNewPage, 'GET', '/api/sitter/kyc/me');
    const sNewK9 = trackApiCalls(sNewPage, 'GET', '/api/sitter/kyc/summary');
    const sNewK1 = await trackRawRequests(sNewPage, 'POST', K1_PATH);
    const newUi = sitterKycUi(sNewPage);

    await step(
      'KY-01 S-new 開 /sitter/kyc：告知文案在表單上方、徽章未認證、橫幅、上傳欄位',
      sNewPage,
      async () => {
        await sNewPage.goto('/sitter/kyc');
        await expect(newUi.badge).toHaveText(BADGE.UNVERIFIED);
        await expect(newUi.notice).toHaveText(NOTICE);
        await expect(newUi.banner).toHaveText(BANNER_UNVERIFIED);
        await expect(newUi.front).toBeVisible();
        await expect(newUi.selfie).toBeVisible();
        await expect(newUi.submit).toBeVisible();
        await expect(newUi.rejectReason).toHaveCount(0);
        const notice = (await newUi.notice.boundingBox())!;
        const form = (await newUi.form.boundingBox())!;
        expect(notice.y + notice.height, '告知文案在表單上方').toBeLessThanOrEqual(form.y);
        return { noticeBottom: notice.y + notice.height, formTop: form.y };
      }
    );

    const kt1New0 = await apiStep(
      'KY-01 頁面發出的 K2 / K9：UNVERIFIED、K2 無 latestRecord、不含網址',
      async () => {
        const k2 = await firstBody<SitterKycMe>(sNewK2, 'K2');
        const k9 = await firstBody<SitterKycSummary>(sNewK9, 'K9');
        expect(sNewK2[0].status).toBe(200);
        expect(k2.kycStatus).toBe('UNVERIFIED');
        expect(k2).not.toHaveProperty('latestRecord');
        expectNoUrl(k2, 'K2');
        expect(sNewK9[0].status).toBe(200);
        expect(k9.kycStatus).toBe('UNVERIFIED');
        const kt1 = await inspectKyc(request, sNew.userId);
        return { k2, k9, kt1: kycCounts(kt1) };
      }
    );

    await step(
      'KY-02 S-new 選 jpg-ok / png-ok 送出：徽章審核中、橫幅、無工作天、表單消失',
      sNewPage,
      async () => {
        await newUi.front.setInputFiles(jpgOk);
        await newUi.selfie.setInputFiles(pngOk);
        await expect(newUi.submit).toBeEnabled();
        await newUi.submit.click();
        await expect(newUi.badge).toHaveText(BADGE.PENDING_REVIEW);
        await expect(newUi.banner).toHaveText(BANNER_PENDING);
        await expect(newUi.form).toHaveCount(0);
        await expect(sNewPage.locator('body')).not.toContainText('工作天');
      }
    );

    const captured = await apiStep(
      'KY-02 攔截 K1 原文（BODY-K / CT-K / K）、201 回應、KT1 紀錄 / 稽核 / 物件 / 通知',
      async () => {
        const [call] = await expectCalls(sNewK1, 1, 'K1');
        const res = await responseBodyOf<KycSubmitResult>(call);
        expect(call.status).toBe(201);
        expect(call.body, 'K1 request 原文').toBeTruthy();
        const bodyK = call.body!;
        const ctK = call.contentType ?? '';
        const key = call.idempotencyKey ?? '';
        expect(key, 'Idempotency-Key 有值').toBeTruthy();
        const parts = parseMultipart(bodyK, ctK);
        const bytesF = parts.idCardFront?.data;
        const bytesS = parts.selfie?.data;
        expect(
          bytesF?.subarray(0, 3).equals(JPEG_MAGIC),
          'idCardFront 以 JPEG magic bytes 開頭'
        ).toBe(true);
        expect(bytesS?.subarray(0, 8).equals(PNG_MAGIC), 'selfie 以 PNG magic bytes 開頭').toBe(
          true
        );
        expect(res.kycStatus).toBe('PENDING_REVIEW');
        expect(res.recordId).toBeTruthy();
        expect(res.submittedAt).toBeTruthy();
        expectNoUrl(res, 'K1 201 body');
        const kt1 = await awaitKycInspect(
          request,
          sNew.userId,
          (i) => i.kycStatus === 'PENDING_REVIEW'
        );
        expect(kt1.records).toHaveLength(1);
        expect(kt1.records[0]).toMatchObject({ recordId: res.recordId, status: 'PENDING' });
        expect(kt1.audits).toHaveLength(kt1New0.kt1.audits + 1);
        expect(kt1.audits.at(-1)).toMatchObject({
          action: 'KYC_SUBMITTED',
          operator: sNew.userId,
          beforeStatus: 'UNVERIFIED',
          afterStatus: 'PENDING_REVIEW',
          recordId: res.recordId
        });
        expect([...kt1.storageObjects].sort()).toEqual(
          [kt1.records[0].objectKeys.idCardFront, kt1.records[0].objectKeys.selfie].sort()
        );
        expect(kt1.notifications).toHaveLength(kt1New0.kt1.notifications);
        return {
          evidence: {
            response: res,
            contentType: ctK,
            bodyBytes: bodyK.length,
            idCardFront: { bytes: bytesF!.length, sha256: sha256(bytesF!) },
            selfie: { bytes: bytesS!.length, sha256: sha256(bytesS!) },
            kt1: {
              counts: kycCounts(kt1),
              records: kt1.records,
              audits: kt1.audits,
              storageObjects: kt1.storageObjects
            }
          },
          bodyK,
          ctK,
          key,
          bytesF: bytesF!,
          bytesS: bytesS!,
          rNew: res.recordId,
          submittedAt: res.submittedAt
        };
      }
    );
    const rNew = captured.rNew;

    await apiStep(
      'KY-03 同 key 原文重送 K1：回放同一 recordId / submittedAt（先於 409）、無新紀錄 / 稽核 / 物件',
      async () => {
        const before = kycCounts(await inspectKyc(request, sNew.userId));
        const res = await kycApi.submitRaw(
          request,
          sNew,
          captured.bodyK,
          captured.ctK,
          captured.key
        );
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ recordId: rNew, submittedAt: captured.submittedAt });
        expectNoUrl(res.raw, 'K1 回放 body');
        const after = kycCounts(await inspectKyc(request, sNew.userId));
        expect(after).toEqual({ ...before, records: 1, storageObjects: 2 });
        return { replay: res.body, before, after };
      }
    );

    await apiStep(
      'KY-04 同 key 不同內容（jpg-ok + png-ok2）→ 422 IDEMPOTENCY_KEY_REUSED',
      async () => {
        const res = await kycApi.submit(
          request,
          sNew,
          { idCardFront: jpgOk, selfie: pngOk2 },
          captured.key
        );
        expectApiError(res, 422, 'IDEMPOTENCY_KEY_REUSED');
        const kt1 = await inspectKyc(request, sNew.userId);
        expect(kt1.records).toHaveLength(1);
        expect(kt1.storageObjects).toHaveLength(2);
        return { error: errOf(res), kt1: kycCounts(kt1) };
      }
    );

    await apiStep(
      'KY-05 S-nokey 不帶 Idempotency-Key → 400 field=Idempotency-Key、無紀錄 / 物件',
      async () => {
        const res = await kycApi.submit(
          request,
          p.sNokey.account,
          { idCardFront: jpgOk, selfie: pngOk },
          null
        );
        expectApiError(res, 400, 'VALIDATION_FAILED', { field: 'Idempotency-Key' });
        const kt1 = await inspectKyc(request, p.sNokey.account.userId);
        expect(kt1.kycStatus).toBe('UNVERIFIED');
        expect(kt1.records).toHaveLength(0);
        expect(kt1.storageObjects).toHaveLength(0);
        return { error: errOf(res), kt1: kycCounts(kt1) };
      }
    );

    await apiStep(
      'KY-06 S-new / S-ver / S-sus 新 key 提交 → 409 KYC_STATE_CONFLICT（PENDING_REVIEW / VERIFIED / SUSPENDED）、資料不變',
      async () => {
        const targets = [
          { s: sNew, current: 'PENDING_REVIEW' },
          { s: p.sVer.account, current: 'VERIFIED' },
          { s: p.sSus.account, current: 'SUSPENDED' }
        ];
        const out = [];
        for (const t of targets) {
          const before = kycCounts(await inspectKyc(request, t.s.userId));
          const res = await kycApi.submit(request, t.s, { idCardFront: jpgOk, selfie: pngOk });
          expectApiError(res, 409, 'KYC_STATE_CONFLICT', { currentStatus: t.current });
          const after = kycCounts(await inspectKyc(request, t.s.userId));
          expect(after).toEqual(before);
          out.push({ sitter: t.s.email, error: errOf(res), before, after });
        }
        return out;
      }
    );

    await apiStep(
      'KY-07 S-race 兩把 key 同時提交：恰一個 201、一個 409；PENDING 紀錄 / 提交稽核恰 1、物件 = 成功紀錄',
      async () => {
        const sRace = p.sRace.account;
        const results = await Promise.all([
          kycApi.submit(request, sRace, { idCardFront: jpgOk, selfie: pngOk }),
          kycApi.submit(request, sRace, { idCardFront: jpgOk, selfie: pngOk })
        ]);
        const won = results.filter((r) => r.status === 201);
        const lost = results.filter((r) => r.status !== 201);
        expect(won, '恰一個 201').toHaveLength(1);
        expect(lost).toHaveLength(1);
        expectApiError(lost[0], 409, 'KYC_STATE_CONFLICT', { currentStatus: 'PENDING_REVIEW' });
        let kt1 = await inspectKyc(request, sRace.userId);
        let kc2: unknown;
        if (kt1.storageObjects.length > 2) {
          kc2 = unwrap(await runKycCron(request, 'KC2', sRace.userId), 'KC2');
          kt1 = await awaitKycInspect(request, sRace.userId, (i) => i.storageObjects.length <= 2);
        }
        const pending = kt1.records.filter((r) => r.status === 'PENDING');
        expect(pending).toHaveLength(1);
        expect(pending[0].recordId).toBe(won[0].body.recordId);
        expect(auditsOf(kt1, 'KYC_SUBMITTED')).toHaveLength(1);
        expect([...kt1.storageObjects].sort()).toEqual(
          [pending[0].objectKeys.idCardFront, pending[0].objectKeys.selfie].sort()
        );
        return {
          statuses: results.map(errOf),
          kc2,
          kt1: kycCounts(kt1),
          storageObjects: kt1.storageObjects
        };
      }
    );

    // ---- KY-08 S-rej 退件後重提
    const sRej = p.sRej.account;
    const r0 = await apiStep(
      'KY-08 前置：SUBMIT(S-rej) 得 R0 → REJECT(S-rej, "  照片模糊  ")',
      async () => {
        const sub = await kycSubmit(request, sRej);
        const rej = await kycReject(request, admin, sRej.userId, '  照片模糊  ');
        expect(rej.kycStatus).toBe('REJECTED');
        expect(rej.recordId).toBe(sub.recordId);
        const kt1 = await awaitKycInspect(request, sRej.userId, (i) => i.kycStatus === 'REJECTED');
        return { recordId: sub.recordId, kt1: kycCounts(kt1) };
      }
    );
    const sRejPage = await openBrowserAs(browser, sRej);
    const rejUi = sitterKycUi(sRejPage);
    const rejK2 = trackApiCalls(sRejPage, 'GET', '/api/sitter/kyc/me');
    const rejK9 = trackApiCalls(sRejPage, 'GET', '/api/sitter/kyc/summary');
    const rejK1 = trackApiCalls(sRejPage, 'POST', K1_PATH);
    await step(
      'KY-08 S-rej 開 /sitter/kyc（送出前）：退件原因「照片模糊」無前後空白、橫幅、徽章未通過、表單可用',
      sRejPage,
      async () => {
        await sRejPage.goto('/sitter/kyc');
        await expect(rejUi.badge).toHaveText(BADGE.REJECTED);
        await expect(rejUi.rejectReason).toBeVisible();
        expect(await exactText(sRejPage, 'sitter-kyc-reject-reason')).toBe('照片模糊');
        await expect(rejUi.banner).toBeVisible();
        expect(await exactText(sRejPage, 'sitter-kyc-banner')).toBe('實名認證未通過：照片模糊');
        await expect(rejUi.front).toBeEnabled();
        await expect(rejUi.selfie).toBeEnabled();
        await expect(rejUi.submit).toBeEnabled();
      }
    );
    await apiStep(
      'KY-08 送出前頁面 K2 / K9：REJECTED、latestRecord=R0、rejectReason="照片模糊"',
      async () => {
        const k2 = await firstBody<SitterKycMe>(rejK2, 'K2');
        const k9 = await firstBody<SitterKycSummary>(rejK9, 'K9');
        expect(k2.kycStatus).toBe('REJECTED');
        expect(k2.latestRecord?.recordId).toBe(r0.recordId);
        expect(k2.latestRecord?.rejectReason).toBe('照片模糊');
        expect(k9.rejectReason).toBe('照片模糊');
        return {
          k2: {
            kycStatus: k2.kycStatus,
            latestRecord: {
              recordId: k2.latestRecord?.recordId,
              rejectReason: k2.latestRecord?.rejectReason
            }
          },
          k9
        };
      }
    );
    await step('KY-08 選 jpg-ok2 / png-ok2 重新送出：徽章審核中', sRejPage, async () => {
      await rejUi.front.setInputFiles(jpgOk2);
      await rejUi.selfie.setInputFiles(pngOk2);
      await expect(rejUi.submit).toBeEnabled();
      await rejUi.submit.click();
      await expect(rejUi.badge).toHaveText(BADGE.PENDING_REVIEW);
    });
    await apiStep(
      'KY-08 K1 201（R1）；KT1：R0 REJECTED 且 supersededAt 有值、R1 PENDING、稽核 +1',
      async () => {
        const [call] = await expectCalls(rejK1, 1, 'K1');
        const res = await responseBodyOf<KycSubmitResult>(call);
        expect(call.status).toBe(201);
        expect(res.kycStatus).toBe('PENDING_REVIEW');
        const kt1 = await awaitKycInspect(request, sRej.userId, (i) => i.records.length === 2);
        const rec0 = kt1.records.find((r) => r.recordId === r0.recordId)!;
        const rec1 = kt1.records.find((r) => r.recordId === res.recordId)!;
        expect(rec0).toMatchObject({ status: 'REJECTED', rejectReason: '照片模糊' });
        expect(notNullish(rec0.supersededAt), 'R0 supersededAt 有值').toBe(true);
        expect(rec1.status).toBe('PENDING');
        expect(notNullish(rec1.supersededAt), 'R1 supersededAt 不存在').toBe(false);
        expect(kt1.audits).toHaveLength(r0.kt1.audits + 1);
        expect(kt1.audits.at(-1)).toMatchObject({
          action: 'KYC_SUBMITTED',
          beforeStatus: 'REJECTED',
          afterStatus: 'PENDING_REVIEW',
          recordId: res.recordId
        });
        return {
          recordId: res.recordId,
          submittedAt: res.submittedAt,
          records: kt1.records,
          audits: kt1.audits
        };
      }
    );
    await sRejPage.close();

    // ---- KY-09 ~ KY-12 檔案規則
    const sFile = p.sFile.account;
    const expectNoFileSideEffects = async (sitterId: string) => {
      const kt1 = await inspectKyc(request, sitterId);
      expect(kt1.kycStatus).toBe('UNVERIFIED');
      expect(kt1.records).toHaveLength(0);
      expect(kt1.storageObjects).toHaveLength(0);
      expect(kt1.audits).toHaveLength(0);
      return kycCounts(kt1);
    };
    await apiStep(
      'KY-09 HTML 偽裝 JPEG / SVG 偽裝 PNG / GIF → 422 KYC_FILE_TYPE_UNSUPPORTED（field 依序）',
      async () => {
        const results = [
          await kycApi.submit(request, sFile, {
            idCardFront: kycFixture('html-as-jpg'),
            selfie: pngOk
          }),
          await kycApi.submit(request, sFile, {
            idCardFront: jpgOk,
            selfie: kycFixture('svg-as-png')
          }),
          await kycApi.submit(request, sFile, { idCardFront: kycFixture('gif'), selfie: pngOk })
        ];
        const errors = expectErrors(results, [
          { status: 422, code: 'KYC_FILE_TYPE_UNSUPPORTED', payload: { field: 'idCardFront' } },
          { status: 422, code: 'KYC_FILE_TYPE_UNSUPPORTED', payload: { field: 'selfie' } },
          { status: 422, code: 'KYC_FILE_TYPE_UNSUPPORTED', payload: { field: 'idCardFront' } }
        ]);
        return { errors, kt1: await expectNoFileSideEffects(sFile.userId) };
      }
    );

    await apiStep(
      'KY-10 5,242,881 bytes → 422 KYC_FILE_TOO_LARGE（maxBytes=5242880）；S-max 恰 5,242,880 bytes → 201',
      async () => {
        const big = kycFixture('jpg-5242881');
        const edge = kycFixture('jpg-5242880');
        expect(big.buffer.length).toBe(5_242_881);
        expect(edge.buffer.length).toBe(5_242_880);
        const tooLarge = await kycApi.submit(request, sFile, { idCardFront: big, selfie: pngOk });
        expectApiError(tooLarge, 422, 'KYC_FILE_TOO_LARGE', {
          field: 'idCardFront',
          maxBytes: 5242880
        });
        const kt1File = await inspectKyc(request, sFile.userId);
        expect(kt1File.records).toHaveLength(0);
        expect(kt1File.storageObjects).toHaveLength(0);
        const ok = await kycApi.submit(request, p.sMax.account, {
          idCardFront: edge,
          selfie: pngOk
        });
        expect(ok.status).toBe(201);
        expect(ok.body.kycStatus).toBe('PENDING_REVIEW');
        return { tooLarge: errOf(tooLarge), sFile: kycCounts(kt1File), sMax: ok.body };
      }
    );

    const sPng = p.sPng.account;
    const pngAsJpg = kycFixture('png-as-jpg');
    await apiStep(
      'KY-11 PNG 宣告成 JPEG：依檔頭存 .png、K2 contentType=image/png、簽名網址 GET 內容與原檔相同',
      async () => {
        const res = await kycApi.submit(request, sPng, { idCardFront: pngAsJpg, selfie: jpgOk });
        expect(res.status).toBe(201);
        const kt1 = await inspectKyc(request, sPng.userId);
        const rec = kt1.records.find((r) => r.recordId === res.body.recordId)!;
        expect(rec.detectedFormats.idCardFront).toBe('PNG');
        expect(rec.objectKeys.idCardFront.endsWith('id-card-front.png')).toBe(true);
        expect(rec.objectKeys.selfie.endsWith('selfie.jpg')).toBe(true);
        const me = unwrap(await kycApi.me(request, sPng), 'K2');
        const front = me.latestRecord?.files?.idCardFront;
        expect(front?.contentType).toBe('image/png');
        const got = await fetchSignedUrl(request, front!.url);
        expect(got.status).toBe(200);
        expect(got.contentType).toBe('image/png');
        expect(got.sha256).toBe(sha256(pngAsJpg.buffer));
        return {
          recordId: res.body.recordId,
          objectKeys: rec.objectKeys,
          detectedFormats: rec.detectedFormats,
          signedGet: { ...got, url: redactUrl(front!.url) }
        };
      }
    );

    await apiStep(
      'KY-12 缺 part / 單檔 > 20 MB / 請求 > 21 MB → 400 VALIDATION_FAILED、無紀錄 / 物件',
      async () => {
        const results = [
          await kycApi.submit(request, sFile, { idCardFront: jpgOk }),
          await kycApi.submit(request, sFile, { selfie: pngOk }),
          await kycApi.submit(request, sFile, {
            idCardFront: kycFixture('bin-20mb1'),
            selfie: pngOk
          }),
          await kycApi.submit(request, sFile, {
            idCardFront: kycFixture('bin-10_6mb'),
            selfie: { ...kycFixture('bin-10_6mb'), name: 'bin-10_6mb-2.jpg' }
          })
        ];
        const errors = expectErrors(results, [
          { status: 400, code: 'VALIDATION_FAILED', payload: { field: 'selfie' } },
          { status: 400, code: 'VALIDATION_FAILED', payload: { field: 'idCardFront' } },
          { status: 400, code: 'VALIDATION_FAILED' },
          { status: 400, code: 'VALIDATION_FAILED' }
        ]);
        const kt1 = await inspectKyc(request, sFile.userId);
        expect(kt1.records).toHaveLength(0);
        expect(kt1.storageObjects).toHaveLength(0);
        return { errors, kt1: kycCounts(kt1) };
      }
    );

    await apiStep(
      'KY-13 判斷順序：403 先於 400、404 先於 400、400 先於 409、409 先於 422',
      async () => {
        const results = [
          await kycApi.submit(request, ownerZ, { idCardFront: jpgOk, selfie: pngOk }, null),
          await kycApi.submit(request, p.sNoprof.account, {}, null),
          await kycApi.submit(request, sNew, { idCardFront: jpgOk }),
          await kycApi.submit(request, sNew, {
            idCardFront: kycFixture('html-as-jpg'),
            selfie: pngOk
          })
        ];
        const errors = expectErrors(results, [
          { status: 403, code: 'ROLE_MISMATCH' },
          { status: 404, code: 'NOT_FOUND' },
          { status: 400, code: 'VALIDATION_FAILED', payload: { field: 'selfie' } },
          { status: 409, code: 'KYC_STATE_CONFLICT', payload: { currentStatus: 'PENDING_REVIEW' } }
        ]);
        const kt1 = await inspectKyc(request, sNew.userId);
        expect(kt1.records).toHaveLength(1);
        return { errors, sNew: kycCounts(kt1) };
      }
    );

    // ---- KY-14 雙角色切到保母
    const sDual = p.sDual.account;
    const dualContext = await browser.newContext();
    const dualPage = await dualContext.newPage();
    await setBrowserAuth(dualPage, sDual, 'client');
    const switchCalls = trackApiCalls(dualPage, 'POST', '/api/auth/switch-role');
    await step(
      'KY-14 S-dual 以飼主登入，切換為保母：顯示保母端、橫幅「尚未完成實名認證…」',
      dualPage,
      async () => {
        await dualPage.goto('/demo');
        await dualPage.getByTestId('btn-role-switch-sitter').click();
        await expect(dualPage.getByTestId('sitter-kyc-banner')).toHaveText(BANNER_UNVERIFIED);
        const [call] = await expectCalls(switchCalls, 1, 'switch-role');
        expect(call.requestBody).toEqual({ targetRole: 'SITTER' });
        expect(call.status).toBe(200);
        return { switchRole: { request: call.requestBody, status: call.status } };
      }
    );
    await step('KY-14 點 sitter-kyc-banner：導向 /sitter/kyc、徽章未認證', dualPage, async () => {
      await dualPage.getByTestId('sitter-kyc-banner').click();
      await expect(dualPage).toHaveURL((u) => u.pathname === '/sitter/kyc');
      await expect(dualPage.getByTestId('sitter-kyc-status-badge')).toHaveText(BADGE.UNVERIFIED);
    });
    await dualContext.close();
    await apiStep(
      'KY-14 UNVERIFIED 可儲存方案（POST /api/sitter/plans）；4 支舊 KYC 端點 404 NOT_FOUND',
      async () => {
        const dualSitter = await switchRole(request, sDual, 'SITTER');
        const created = await sitterPlanApi.create(request, dualSitter, {
          name: '到府餵食',
          price: PLAN_PRICE,
          durationMinutes: 60,
          defaultTasks: ['基本餵食'],
          applicablePetTypes: ['CAT'],
          isRestricted: false
        });
        expect(created.ok, `POST /api/sitter/plans ${created.status}`).toBe(true);
        const list = unwrap(await sitterPlanApi.list(request, dualSitter), 'GET /api/sitter/plans');
        expect(list.data.map((pl) => pl.name)).toContain('到府餵食');
        const removed = [];
        for (const ep of REMOVED_KYC_ENDPOINTS) {
          const res = await rawApi(
            request,
            dualSitter,
            ep.method,
            ep.path,
            ep.method === 'PUT' ? { isOpen: true } : undefined
          );
          expectApiError(res, 404, 'NOT_FOUND');
          removed.push({ ...ep, ...errOf(res) });
        }
        return { planCreate: created.status, plans: list.data.map((pl) => pl.name), removed };
      }
    );

    await apiStep(
      'KY-15 OWNER / ADMIN 403、匿名 401、無保母 profile 404（不建立）、皆不含網址；S-lock 鎖定仍可提交',
      async () => {
        const callAll = (a: TestAccount | undefined) =>
          Promise.all([
            kycApi.submit(request, a, { idCardFront: jpgOk, selfie: pngOk }),
            kycApi.me(request, a),
            kycApi.summary(request, a)
          ]);
        const owner = await callAll(ownerZ);
        const adm = await callAll(admin);
        const anon = await callAll(undefined);
        const noprof = await callAll(p.sNoprof.account);
        const all = [...owner, ...adm, ...anon, ...noprof];
        expectErrors(owner, Array(3).fill({ status: 403, code: 'ROLE_MISMATCH' }));
        expectErrors(adm, Array(3).fill({ status: 403, code: 'ROLE_MISMATCH' }));
        expectErrors(anon, Array(3).fill({ status: 401, code: 'UNAUTHENTICATED' }));
        expectErrors(noprof, Array(3).fill({ status: 404, code: 'NOT_FOUND' }));
        all.forEach((r, i) => expectNoUrl(r.raw, `拒絕回應 #${i}`));
        const kt1Noprof = await inspectKyc(request, p.sNoprof.account.userId);
        expect(kt1Noprof.profileExists).toBe(false);
        const lock = await kycSubmit(request, p.sLock.account);
        expect(lock.kycStatus).toBe('PENDING_REVIEW');
        return {
          ownerZ: owner.map(errOf),
          admin: adm.map(errOf),
          anonymous: anon.map(errOf),
          sNoprof: noprof.map(errOf),
          sNoprofProfileExists: kt1Noprof.profileExists,
          sLock: lock
        };
      }
    );

    // ---- KY-16（TS：S-rj 需為 KY-24 退件後的 REJECTED；KY-24 屬 §2.2 test，這裡以 API 自建同狀態）
    const sRj = p.sRj.account;
    await apiStep(
      'KY-16 前置：SUBMIT(S-rj) → REJECT(S-rj, RR)（KY-24 退件結果的 API 版）',
      async () => {
        await kycSubmit(request, sRj);
        const rej = await kycReject(request, admin, sRj.userId, RR);
        expect(rej.kycStatus).toBe('REJECTED');
        const kt1 = await awaitKycInspect(request, sRj.userId, (i) => i.kycStatus === 'REJECTED');
        expect(kt1.records.at(-1)).toMatchObject({ status: 'REJECTED', rejectReason: RR });
        return { recordId: rej.recordId, kt1: kycCounts(kt1) };
      }
    );

    await apiStep(
      'KY-16 匿名 E31：S-nokey / S-new / S-rj 皆 NOT_VERIFIED；owner-X 對 S-new 送單 403 SITTER_NOT_BOOKABLE',
      async () => {
        const views = [];
        for (const s of [p.sNokey.account, sNew, sRj]) {
          const ctx = unwrap(await orderApi.getBookingContext(request, s.userId), 'E31');
          expect(ctx.bookability).toBe('NOT_VERIFIED');
          views.push({ sitter: s.email, bookability: ctx.bookability });
        }
        // S-new 無方案（§1.1）：P1 以隨機 UUID 代入；bookability 檢查先於方案檢查（SD-ORDER E1）
        const e1 = await orderApi.createOrder(
          request,
          ownerX,
          bookBody(sNew.userId, newIdempotencyKey(), p.ownerX, D(3))
        );
        expectApiError(e1, 403, 'SITTER_NOT_BOOKABLE', { reason: 'NOT_VERIFIED' });
        const e3 = unwrap(await orderApi.listOrders(request, ownerX, { tab: 'EVALUATING' }), 'E3');
        expect(e3.totalElements).toBe(0);
        return { views, e1: errOf(e1), e3: e3.totalElements };
      }
    );
    await sNewPage.close();
  });

  // §2.2 timeout：同一 run retry 2 實測 KY-20 ~ KY-39 合計約 300 秒（KY-30 前置兩條確認 / 結案鏈 81 秒最重）；
  // 本 test 19 帳號 provision 約 65 秒 + KY-26 / KY-27 前置（S-rej R0 / R1、S-new SUBMIT）約 25 秒，估約 390 秒；
  // 取 2 倍餘裕 780 秒。KY-20 翻頁成本 = 待審頁數 × 一次 K3（實測 1 ~ 2 秒 / 頁），正式站待審通常 < 10 頁
  test('§2.2 ADMIN 審核與停權（KY-20 ~ KY-39）', async ({ request, browser }) => {
    test.setTimeout(780_000);
    const runId = newRunId();
    const jpgOk = kycFixture('jpg-ok');
    const pngOk = kycFixture('png-ok');

    const p = await apiStep(
      '前置：provision §2.2 用的 §1.1 帳號（S-new、S-nokey、S-rej、S-A / S-B / S-C、S-ap、S-rj、S-sm、S-us2、S-cc、S-cu、O1~O4、owner-X、admin / admin2）',
      async () => {
        const { first, serverTime, today, base, bookable } = await provisionFirstSitter(
          request,
          runId,
          's-new',
          '新保母'
        );
        const s = async (alias: string, name: string, setup: Omit<SitterSetupInput, 'userId'>) =>
          provisionSitter(request, runId, alias, name, setup);
        return {
          serverTime,
          today,
          sNew: first,
          sNokey: await s('s-nokey', '無金鑰保母', base),
          sRej: await s('s-rej', '退件保母', base),
          sA: await s('s-a', '待審甲', base),
          sB: await s('s-b', '待審乙', base),
          sC: await s('s-c', '待審丙', base),
          sAp: await s('s-ap', '核准保母', bookable),
          sRj: await s('s-rj', '退件審核保母', bookable),
          sSm: await s('s-sm', '小明', { ...bookable, tier: 'PRO' }),
          sUs2: await s('s-us2', '解除保母', { ...bookable, kycStatus: 'VERIFIED' }),
          sCc: await s('s-cc', '併發審核保母', base),
          sCu: await s('s-cu', '併發解除保母', { ...base, kycStatus: 'VERIFIED' }),
          o1: await provisionOwner(request, runId, 'o1'),
          o2: await provisionOwner(request, runId, 'o2'),
          o3: await provisionOwner(request, runId, 'o3', false),
          o4: await provisionOwner(request, runId, 'o4'),
          ownerX: await provisionOwner(request, runId, 'owner-x'),
          admin: await provisionAdmin(request, runId, 'admin', '審核員'),
          admin2: await provisionAdmin(request, runId, 'admin2', '審核員二')
        };
      }
    );
    guardTaipeiMidnight(p.serverTime);
    const D = (n: number) => addDaysYmd(p.today, n);
    const { admin, admin2 } = p;
    const sNew = p.sNew.account;
    const sRej = p.sRej.account;
    const ownerX = p.ownerX.account;
    // ================================================================ §2.2 子模組 2
    const adminPage = await openBrowserAs(browser, admin);
    const aUi = adminKycUi(adminPage);

    const sA = p.sA.account;
    const sB = p.sB.account;
    const sC = p.sC.account;
    const pending = await apiStep(
      'KY-20 前置 SUBMIT(S-A) → 伺服器時間過 1 秒 → SUBMIT(S-B)；S-C 提交後退件；K3 size=100 逐頁讀取',
      async () => {
        const a = await kycSubmit(request, sA);
        await pollUntil(
          () => serverNowMs(request, sA.userId),
          (t) => t.ms >= Date.parse(a.submittedAt) + 1000
        );
        const b = await kycSubmit(request, sB);
        await kycSubmit(request, sC);
        await kycReject(request, admin, sC.userId, '照片模糊');
        const all: { sitterId: string; submittedAt: string; recordId: string }[] = [];
        let total = Infinity;
        for (let page = 0; page * 100 < total; page++) {
          const res = unwrap(await kycApi.pending(request, admin, { page, size: 100 }), 'K3');
          total = res.totalElements;
          all.push(...res.content);
          if (res.content.length === 0) break;
        }
        const idxA = all.findIndex((r) => r.sitterId === sA.userId);
        const idxB = all.findIndex((r) => r.sitterId === sB.userId);
        expect(idxA, 'S-A 在待審清單').toBeGreaterThanOrEqual(0);
        expect(idxB, 'S-B 在待審清單').toBeGreaterThan(idxA);
        expect(
          all.some((r) => r.sitterId === sC.userId),
          'S-C（已退件）不在待審清單'
        ).toBe(false);
        for (let i = 1; i < all.length; i++) {
          expect(
            Date.parse(all[i].submittedAt),
            `第 ${i} 筆 submittedAt 非遞減`
          ).toBeGreaterThanOrEqual(Date.parse(all[i - 1].submittedAt));
        }
        const k4A = unwrap(await kycApi.sitter(request, admin, sA.userId), 'K4 S-A');
        const k4B = unwrap(await kycApi.sitter(request, admin, sB.userId), 'K4 S-B');
        expect(k4A.kycStatus).toBe('PENDING_REVIEW');
        expect(k4B.kycStatus).toBe('PENDING_REVIEW');
        const def = unwrap(await kycApi.pending(request, admin), 'K3 預設');
        expect(def.size).toBe(20);
        expect(def.content.length).toBeLessThanOrEqual(20);
        const tooBig = await kycApi.pending(request, admin, { size: 101 });
        expectApiError(tooBig, 400, 'VALIDATION_FAILED', { field: 'size', max: 100 });
        const kt1A = await inspectKyc(request, sA.userId);
        return {
          totalElements: total,
          idxA,
          idxB,
          submittedAtA: a.submittedAt,
          submittedAtB: b.submittedAt,
          defaultPage: { size: def.size, count: def.content.length },
          size101: errOf(tooBig),
          kt1SubmittedAtA: kt1A.records[0].submittedAt
        };
      }
    );

    const rowA = adminPage.getByTestId(`admin-kyc-pending-row-${sA.userId}`);
    const rowB = adminPage.getByTestId(`admin-kyc-pending-row-${sB.userId}`);
    const pendingRows = adminPage.locator('a[data-testid^="admin-kyc-pending-row-"]');
    const nextBtn = adminPage.getByTestId('admin-kyc-pending-btn-next-page');
    const pageLabel = adminPage
      .getByTestId('admin-kyc-pending-card')
      .getByText(/^第 \d+ \/ \d+ 頁$/);
    // 待審只有一頁時清單不渲染分頁列（AdminKycList：page > 0 || hasNext 才顯示）。不能直接 textContent()：
    // 舊版專案未設 actionTimeout，元素不存在會等到 test timeout（deploy run 48778043515 KY-20 卡 900 秒的原因；現已設 30 秒）
    const currentPage = async () => {
      if ((await pageLabel.count()) === 0) return { current: 1, total: 1 };
      const m = /^第 (\d+) \/ (\d+) 頁$/.exec((await pageLabel.textContent()) ?? '');
      expect(m, '分頁標籤格式「第 n / m 頁」').not.toBeNull();
      return { current: Number(m![1]), total: Number(m![2]) };
    };
    // 換頁時 query key 變更、清單先回到載入中（無 placeholderData），必須等到標籤 = 下一頁且列已渲染，
    // 否則載入中讀到 0 列會誤判、連按兩次而跳過一頁；沒有下一頁時 toBeEnabled 10 秒內失敗，不會卡到 test timeout
    const nextPage = async () => {
      const { current } = await currentPage();
      await expect(nextBtn, `第 ${current} 頁之後應有下一頁`).toBeEnabled();
      await nextBtn.click();
      await expect(pageLabel).toHaveText(new RegExp(`^第 ${current + 1} / \\d+ 頁$`));
      await expect(pendingRows.first()).toBeVisible();
    };
    await step(
      'KY-20 /admin/kyc 翻到 S-A 所在頁：Email、姓名、提交時間（Asia/Taipei）；無 S-C',
      adminPage,
      async () => {
        await adminPage.goto('/admin/kyc');
        await expect(pendingRows.first()).toBeVisible();
        let clicks = 0;
        while ((await rowA.count()) === 0) {
          await nextPage();
          clicks++;
        }
        await expect(rowA).toBeVisible();
        await expect(adminPage.getByTestId(`admin-kyc-pending-row-${sA.userId}-email`)).toHaveText(
          sA.email
        );
        await expect(
          adminPage.getByTestId(`admin-kyc-pending-row-${sA.userId}-full-name`)
        ).toHaveText(sA.displayName);
        await expect(
          adminPage.getByTestId(`admin-kyc-pending-row-${sA.userId}-submitted-at`)
        ).toHaveText(tpeSlash(pending.kt1SubmittedAtA));
        await expect(adminPage.getByTestId(`admin-kyc-pending-row-${sC.userId}`)).toHaveCount(0);
        return {
          page: await currentPage(),
          clicks,
          // K3 讀取當下依 idxA 推算的畫面頁碼（每頁 20）；兩次讀取之間他人審核會讓清單前移，只作證據不斷言
          pageFromK3: Math.floor(pending.idxA / 20) + 1
        };
      }
    );
    await step(
      'KY-20 S-B 列在 S-A 之後（同頁比 DOM 順序；不同頁則在較後頁）',
      adminPage,
      async () => {
        const order = await pendingRows.evaluateAll((els) =>
          els.map((e) => e.getAttribute('data-testid'))
        );
        const iA = order.indexOf(`admin-kyc-pending-row-${sA.userId}`);
        if ((await rowB.count()) > 0) {
          expect(order.indexOf(`admin-kyc-pending-row-${sB.userId}`)).toBeGreaterThan(iA);
          return { samePage: true, page: await currentPage() };
        }
        while ((await rowB.count()) === 0) await nextPage();
        await expect(rowB).toBeVisible();
        await expect(rowA).toHaveCount(0);
        return { samePage: false, page: await currentPage() };
      }
    );

    // ---- KY-21 核准
    const sAp = p.sAp.account;
    const ap0 = await apiStep('KY-21 前置：SUBMIT(S-ap)；匿名 E31 → NOT_VERIFIED', async () => {
      await kycSubmit(request, sAp);
      const ctx = unwrap(await orderApi.getBookingContext(request, sAp.userId), 'E31');
      expect(ctx.bookability).toBe('NOT_VERIFIED');
      const kt1 = await inspectKyc(request, sAp.userId);
      return { e31: ctx.bookability, kt1: kycCounts(kt1) };
    });
    const k5Calls = trackApiCalls(
      adminPage,
      'POST',
      /^\/api\/admin\/kyc\/records\/[^/]+\/approve$/
    );
    await step(
      'KY-21 ADMIN 開 S-ap 詳情：徽章審核中、Email、姓名、提交時間、兩張證件已載入',
      adminPage,
      async () => {
        await adminPage.goto(`/admin/kyc/sitters/${sAp.userId}`);
        await expect(aUi.badge).toHaveText(BADGE.PENDING_REVIEW);
        await expect(aUi.email).toContainText(sAp.email);
        await expect(aUi.fullName).toContainText(sAp.displayName);
        await expect(aUi.submittedAt).toContainText(/\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}/);
        await expectImageLoaded(aUi.imgFront);
        await expectImageLoaded(aUi.imgSelfie);
      }
    );
    await step('KY-21 點核准：徽章已認證', adminPage, async () => {
      await aUi.approve.click();
      await expect(aUi.badge).toHaveText(BADGE.VERIFIED);
      const [call] = await expectCalls(k5Calls, 1, 'K5');
      expect(call.status).toBe(200);
    });
    await apiStep(
      'KY-21 頁面 K5 恰 1 次 200；KT1：VERIFIED、紀錄 APPROVED、reviewer=admin、稽核 +1',
      async () => {
        expect(k5Calls).toHaveLength(1);
        const body = await responseBodyOf<KycTransitionResult>(k5Calls[0]);
        expect(body.kycStatus).toBe('VERIFIED');
        const kt1 = await awaitKycInspect(request, sAp.userId, (i) => i.kycStatus === 'VERIFIED');
        expect(kt1.records.at(-1)).toMatchObject({
          status: 'APPROVED',
          reviewerUserId: admin.userId
        });
        expect(kt1.audits).toHaveLength(ap0.kt1.audits + 1);
        expect(kt1.audits.at(-1)).toMatchObject({
          action: 'KYC_APPROVED',
          beforeStatus: 'PENDING_REVIEW',
          afterStatus: 'VERIFIED',
          operator: admin.userId
        });
        return { k5: body, record: kt1.records.at(-1), audit: kt1.audits.at(-1) };
      }
    );
    const sApPage = await openBrowserAs(browser, sAp);
    await step('KY-21 S-ap 開 /sitter/kyc：徽章已認證、無橫幅', sApPage, async () => {
      await sApPage.goto('/sitter/kyc');
      await expect(sApPage.getByTestId('sitter-kyc-status-badge')).toHaveText(BADGE.VERIFIED);
      await expect(sApPage.getByTestId('sitter-kyc-banner')).toHaveCount(0);
    });
    await sApPage.close();
    await apiStep(
      'KY-21 N1 標題「實名認證已通過」；DISPATCH 後 KT1 通知 mandatory、SUPPRESSED_TEST；匿名 E31 BOOKABLE',
      async () => {
        const n1 = await pollUntil(
          () => listMyNotifications(request, sAp, 'SITTER'),
          (l) => l.some((n) => n.title === '實名認證已通過')
        );
        expect(n1.filter((n) => n.title === '實名認證已通過')).toHaveLength(1);
        await dispatchEmailsFor(request, sAp.userId);
        const kt1 = await awaitKycInspect(request, sAp.userId, (i) =>
          kycNotificationsOf(i, 'KYC_APPROVED').every((n) => n.emailStatus !== 'PENDING')
        );
        const notes = kycNotificationsOf(kt1, 'KYC_APPROVED');
        expect(kt1.notifications).toHaveLength(ap0.kt1.notifications + 1);
        expect(notes).toHaveLength(1);
        expect(notes[0]).toMatchObject({
          recipientUserId: sAp.userId,
          recipientRole: 'SITTER',
          mandatory: true,
          linkPath: '/sitter/kyc',
          emailStatus: 'SUPPRESSED_TEST'
        });
        const ctx = unwrap(await orderApi.getBookingContext(request, sAp.userId), 'E31');
        expect(ctx.bookability).toBe('BOOKABLE');
        return {
          n1: n1.filter((n) => n.title === '實名認證已通過'),
          notification: notes[0],
          e31: ctx.bookability
        };
      }
    );

    await apiStep(
      'KY-22 同一 recordId 再送 K5 → 409 currentStatus=VERIFIED；稽核 / 通知不重複',
      async () => {
        const recordId = await kycLatestRecordId(request, admin, sAp.userId);
        const res = await kycApi.approve(request, admin, recordId);
        expectApiError(res, 409, 'KYC_STATE_CONFLICT', { currentStatus: 'VERIFIED' });
        const kt1 = await inspectKyc(request, sAp.userId);
        expect(kt1.kycStatus).toBe('VERIFIED');
        expect(auditsOf(kt1, 'KYC_APPROVED')).toHaveLength(1);
        expect(kycNotificationsOf(kt1, 'KYC_APPROVED')).toHaveLength(1);
        return { error: errOf(res), kt1: kycCounts(kt1) };
      }
    );

    const sRj = p.sRj.account;
    const rjRecord = await apiStep(
      'KY-23 退件原因空白 / 全形空白 / 501 字 / 缺欄位 → 400 field=rejectReason；資料不變',
      async () => {
        await kycSubmit(request, sRj);
        const recordId = await kycLatestRecordId(request, admin, sRj.userId);
        const tooLong = 'a'.repeat(500) + '🐱';
        expect(codePoints(tooLong)).toBe(501);
        const bodies: unknown[] = [
          { rejectReason: '' },
          { rejectReason: '   ' },
          { rejectReason: '　　' },
          { rejectReason: tooLong },
          {}
        ];
        const results: ApiResult[] = [];
        for (const b of bodies) results.push(await kycApi.reject(request, admin, recordId, b));
        const errors = expectErrors(results, [
          { status: 400, code: 'VALIDATION_FAILED', payload: { field: 'rejectReason' } },
          { status: 400, code: 'VALIDATION_FAILED', payload: { field: 'rejectReason' } },
          { status: 400, code: 'VALIDATION_FAILED', payload: { field: 'rejectReason' } },
          { status: 400, code: 'VALIDATION_FAILED', payload: { field: 'rejectReason', max: 500 } },
          { status: 400, code: 'VALIDATION_FAILED', payload: { field: 'rejectReason' } }
        ]);
        const kt1 = await inspectKyc(request, sRj.userId);
        expect(kt1.kycStatus).toBe('PENDING_REVIEW');
        expect(kt1.records.at(-1)?.status).toBe('PENDING');
        expect(kt1.audits.map((a) => a.action)).toEqual(['KYC_SUBMITTED']);
        expect(kt1.notifications).toHaveLength(0);
        return { recordId, errors, kt1: kycCounts(kt1) };
      }
    );

    // ---- KY-24 500 字退件原因
    expect(codePoints(RR)).toBe(500);
    const k6Calls = trackApiCalls(adminPage, 'POST', /^\/api\/admin\/kyc\/records\/[^/]+\/reject$/);
    await step(
      'KY-24 ADMIN 於 S-rj 詳情輸入 500 字原因 RR 點退件：徽章未通過',
      adminPage,
      async () => {
        await adminPage.goto(`/admin/kyc/sitters/${sRj.userId}`);
        await expect(aUi.badge).toHaveText(BADGE.PENDING_REVIEW);
        await aUi.rejectInput.fill(RR);
        await expect(aUi.reject).toBeEnabled();
        await aUi.reject.click();
        await expect(aUi.badge).toHaveText(BADGE.REJECTED);
        const [call] = await expectCalls(k6Calls, 1, 'K6');
        expect(call.status).toBe(200);
        return { k6Request: { rejectReasonCodePoints: codePoints(RR) } };
      }
    );
    const rjNotice = await apiStep(
      'KY-24 K6 200；KT1：REJECTED、rejectReason=RR、稽核 +1；N1 標題 / 內文',
      async () => {
        const body = await responseBodyOf<KycTransitionResult>(k6Calls[0]);
        expect(body.kycStatus).toBe('REJECTED');
        const kt1 = await awaitKycInspect(request, sRj.userId, (i) => i.kycStatus === 'REJECTED');
        expect(kt1.records.at(-1)).toMatchObject({ status: 'REJECTED', rejectReason: RR });
        expect(kt1.audits).toHaveLength(2);
        expect(kt1.audits.at(-1)).toMatchObject({
          action: 'KYC_REJECTED',
          beforeStatus: 'PENDING_REVIEW',
          afterStatus: 'REJECTED',
          reason: RR
        });
        const n1 = await pollUntil(
          () => listMyNotifications(request, sRj, 'SITTER'),
          (l) => l.some((n) => n.title === '實名認證未通過')
        );
        const note = n1.find((n) => n.title === '實名認證未通過')!;
        expect(note.content).toBe(`實名認證未通過：${RR}`);
        return {
          k6: body,
          audit: kt1.audits.at(-1),
          n1: { id: note.id, title: note.title, content: note.content, linkPath: note.linkPath }
        };
      }
    );
    const sRjPage = await openBrowserAs(browser, sRj);
    await step(
      'KY-24 S-rj 在站內通知清單點該則通知：導向 /sitter/kyc、退件原因 = RR',
      sRjPage,
      async () => {
        // KYC 通知為平台通知（無對象），在通知中心第二層「平台通知」（SD-NOTIFY §9.1）
        await sRjPage.goto('/sitter/notifications/platform');
        const item = sRjPage.getByTestId(`notification-item-${rjNotice.n1.id}`);
        await expect(item).toBeVisible();
        await item.click();
        await expect(sRjPage).toHaveURL((u) => u.pathname === '/sitter/kyc');
        await expect(sRjPage.getByTestId('sitter-kyc-reject-reason')).toBeVisible();
        expect(await exactText(sRjPage, 'sitter-kyc-reject-reason')).toBe(RR);
      }
    );
    await sRjPage.close();
    await apiStep(
      'KY-24 DISPATCH 後 KT1 通知（KYC_REJECTED、mandatory、SUPPRESSED_TEST、/sitter/kyc）；E31 / SP5 NOT_VERIFIED 且不含原因',
      async () => {
        await dispatchEmailsFor(request, sRj.userId);
        const kt1 = await awaitKycInspect(request, sRj.userId, (i) =>
          kycNotificationsOf(i, 'KYC_REJECTED').every((n) => n.emailStatus !== 'PENDING')
        );
        const notes = kycNotificationsOf(kt1, 'KYC_REJECTED');
        expect(kt1.notifications).toHaveLength(1);
        expect(notes[0]).toMatchObject({
          recipientUserId: sRj.userId,
          mandatory: true,
          emailStatus: 'SUPPRESSED_TEST',
          linkPath: '/sitter/kyc'
        });
        const views = [];
        for (const viewer of [undefined, ownerX]) {
          const e31 = await orderApi.getBookingContext(request, sRj.userId, viewer);
          const sp5 = await profileApi.getPublic(request, sRj.userId, viewer);
          expect(e31.body.bookability).toBe('NOT_VERIFIED');
          expect(sp5.body.bookability).toBe('NOT_VERIFIED');
          expect(e31.raw).not.toContain('退件測試');
          expect(sp5.raw).not.toContain('退件測試');
          views.push({
            viewer: viewer ? 'owner-X' : '匿名',
            e31: e31.body.bookability,
            sp5: sp5.body
          });
        }
        return { notification: notes[0], views };
      }
    );
    const ownerXPage = await openBrowserAs(browser, ownerX);
    await step('KY-24 owner-X 開 /booking/{S-rj}：整頁不含「退件測試」', ownerXPage, async () => {
      await ownerXPage.goto(`/booking/${sRj.userId}`);
      await expect(ownerXPage.getByTestId('public-booking-unavailable-message')).toBeVisible();
      expect(await pageText(ownerXPage)).not.toContain('退件測試');
    });
    await ownerXPage.close();

    await apiStep(
      'KY-25 同一紀錄再退件 → 409 currentStatus=REJECTED；原因 / 稽核 / 通知不變',
      async () => {
        const res = await kycApi.reject(request, admin, rjRecord.recordId, {
          rejectReason: '再退一次'
        });
        expectApiError(res, 409, 'KYC_STATE_CONFLICT', { currentStatus: 'REJECTED' });
        const kt1 = await inspectKyc(request, sRj.userId);
        expect(kt1.records.at(-1)?.rejectReason).toBe(RR);
        expect(auditsOf(kt1, 'KYC_REJECTED')).toHaveLength(1);
        expect(kycNotificationsOf(kt1, 'KYC_REJECTED')).toHaveLength(1);
        return { error: errOf(res), kt1: kycCounts(kt1) };
      }
    );

    // ---- KY-26 的 R0 / R1 原由 §2.1 KY-08 造出；本 test 以 API 自建同樣的取代關係
    const { r0, r1 } = await apiStep(
      'KY-26 前置：S-rej 依 KY-08 造 R0（REJECTED，「  照片模糊  」）→ R1（PENDING，取代 R0）',
      () => supersededPair(request, admin, sRej)
    );
    await apiStep(
      'KY-26 對已被取代的 R0 送 K5 / K6 → 409 currentStatus=PENDING_REVIEW；R0 / R1 不變',
      async () => {
        const before = await inspectKyc(request, sRej.userId);
        const approve = await kycApi.approve(request, admin, r0.recordId);
        const reject = await kycApi.reject(request, admin, r0.recordId, { rejectReason: '再審' });
        const errors = expectErrors(
          [approve, reject],
          Array(2).fill({
            status: 409,
            code: 'KYC_STATE_CONFLICT',
            payload: { currentStatus: 'PENDING_REVIEW' }
          })
        );
        const after = await inspectKyc(request, sRej.userId);
        expect(after.records.find((r) => r.recordId === r0.recordId)?.status).toBe('REJECTED');
        expect(after.records.find((r) => r.recordId === r1.recordId)?.status).toBe('PENDING');
        expect(kycCounts(after)).toEqual(kycCounts(before));
        return { errors, kt1: kycCounts(after) };
      }
    );

    // ---- KY-27 / KY-28 的 S-new（PENDING_REVIEW）原由 §2.1 KY-02 造出；本 test 以 SUBMIT 自建
    await apiStep(
      'KY-27 前置：SUBMIT(S-new) → PENDING_REVIEW；S-nokey 維持 UNVERIFIED',
      async () => {
        const sub = await kycSubmit(request, sNew);
        expect(sub.kycStatus).toBe('PENDING_REVIEW');
        const nokey = await inspectKyc(request, p.sNokey.account.userId);
        expect(nokey.kycStatus).toBe('UNVERIFIED');
        return { sNew: sub, sNokey: kycCounts(nokey) };
      }
    );
    await apiStep(
      'KY-27 K7 對 PENDING_REVIEW / UNVERIFIED / REJECTED → 409（currentStatus 依序）、資料不變',
      async () => {
        const targets = [
          { s: sNew, current: 'PENDING_REVIEW' },
          { s: p.sNokey.account, current: 'UNVERIFIED' },
          { s: sRj, current: 'REJECTED' }
        ];
        const out = [];
        for (const t of targets) {
          const before = kycCounts(await inspectKyc(request, t.s.userId));
          const res = await kycApi.suspend(request, admin, t.s.userId, { suspendReason: '測試' });
          expectApiError(res, 409, 'KYC_STATE_CONFLICT', { currentStatus: t.current });
          expect(kycCounts(await inspectKyc(request, t.s.userId))).toEqual(before);
          out.push({ sitter: t.s.email, error: errOf(res) });
        }
        return out;
      }
    );

    await apiStep(
      'KY-28 K8 對 VERIFIED / UNVERIFIED / PENDING_REVIEW / REJECTED → 409（currentStatus 依序）、資料不變',
      async () => {
        const targets = [
          { s: sAp, current: 'VERIFIED' },
          { s: p.sNokey.account, current: 'UNVERIFIED' },
          { s: sNew, current: 'PENDING_REVIEW' },
          { s: sRj, current: 'REJECTED' }
        ];
        const out = [];
        for (const t of targets) {
          const before = kycCounts(await inspectKyc(request, t.s.userId));
          const res = await kycApi.unsuspend(request, admin, t.s.userId, {
            unsuspendReason: '測試'
          });
          expectApiError(res, 409, 'KYC_STATE_CONFLICT', { currentStatus: t.current });
          expect(kycCounts(await inspectKyc(request, t.s.userId))).toEqual(before);
          out.push({ sitter: t.s.email, error: errOf(res) });
        }
        return out;
      }
    );

    // ---- KY-30 ~ KY-36 停權 / 解除
    const sSm = p.sSm.account;
    const planSm = p.sSm.planId!;
    const orders = await apiStep(
      'KY-30 前置：S-sm 經 SUBMIT + APPROVE 成 VERIFIED；造 §1.3 四類訂單',
      async () => {
        await kycSubmit(request, sSm);
        await kycApprove(request, admin, sSm.userId);
        await awaitKycInspect(request, sSm.userId, (i) => i.kycStatus === 'VERIFIED');
        const book = async (o: OwnerCtx, date: string) =>
          unwrap(
            await orderApi.createOrder(request, o.account, bookBody(sSm.userId, planSm, o, date)),
            `E1 ${date}`
          ).orderId;
        const o1 = await book(p.o1, D(0));
        await confirmChain(request, sSm, p.o1.account, o1);
        const visits1 = unwrap(await fulfillApi.listVisits(request, sSm, o1), 'F1');
        const v1 = visits1.visits.find((v) => v.serviceDate === D(0))!;
        expect(v1.status).toBe('PENDING');
        const o2 = await book(p.o2, D(1));
        await confirmChain(request, sSm, p.o2.account, o2);
        const visits2 = unwrap(await fulfillApi.listVisits(request, sSm, o2), 'F1');
        for (const v of visits2.visits) {
          unwrap(
            await forceVisitStatus(request, v.visitId, { status: 'IN_PROGRESS' }),
            'FT1 IN_PROGRESS'
          );
          unwrap(
            await forceVisitStatus(request, v.visitId, { status: 'DONE', careLogSubmitted: true }),
            'FT1 DONE'
          );
        }
        unwrap(await orderApi.completeOrder(request, p.o2.account, o2), 'E25');
        await awaitOrderStatus(request, p.o2.account, o2, ['COMPLETED']);
        const o3 = await book(p.o3, D(5));
        const o4a = await book(p.o4, D(6));
        const o4b = await book(p.o4, D(7));
        return { o1, v1: v1.visitId, o2, o3, o4a, o4b };
      }
    );
    await apiStep(
      'KY-30 K7 原因空白 / 全形空白 / 301 字 → 400 field=suspendReason；仍 VERIFIED',
      async () => {
        const long = '停'.repeat(301);
        const results: ApiResult[] = [];
        for (const r of ['', '　', long])
          results.push(await kycApi.suspend(request, admin, sSm.userId, { suspendReason: r }));
        const errors = expectErrors(
          results,
          Array(3).fill({
            status: 400,
            code: 'VALIDATION_FAILED',
            payload: { field: 'suspendReason' }
          })
        );
        const kt1 = await inspectKyc(request, sSm.userId);
        expect(kt1.kycStatus).toBe('VERIFIED');
        return { errors, kycStatus: kt1.kycStatus };
      }
    );

    const ownersSm = [p.o1, p.o2, p.o3, p.o4];
    const beforeSuspend = await apiStep(
      'KY-31 前置：記 O1~O4、S-sm 的站內通知快照（NCOUNT）',
      async () => {
        const ids: Record<string, string[]> = {};
        for (const o of ownersSm)
          ids[o.account.userId] = await notificationIds(request, o.account, 'OWNER');
        ids[sSm.userId] = await notificationIds(request, sSm, 'SITTER');
        const kt1 = await inspectKyc(request, sSm.userId);
        return {
          ids,
          kt1: kycCounts(kt1),
          counts: Object.fromEntries(Object.entries(ids).map(([k, v]) => [k, v.length]))
        };
      }
    );
    const k7Calls = trackApiCalls(
      adminPage,
      'POST',
      `/api/admin/kyc/sitters/${sSm.userId}/suspend`
    );
    await step(
      'KY-31 ADMIN 於 S-sm 詳情輸入「多次違規」點停權：徽章已停權、停權原因顯示',
      adminPage,
      async () => {
        await adminPage.goto(`/admin/kyc/sitters/${sSm.userId}`);
        await expect(aUi.badge).toHaveText(BADGE.VERIFIED);
        await aUi.suspendInput.fill('多次違規');
        await aUi.suspend.click();
        await expect(aUi.badge).toHaveText(BADGE.SUSPENDED);
        await expect(aUi.suspendReason).toHaveText('多次違規');
      }
    );
    await apiStep(
      'KY-31 頁面 K7 200；KT1 SUSPENDED、原因、最新紀錄仍 APPROVED、稽核 +1；SP1 仍 PUBLIC',
      async () => {
        const [call] = await expectCalls(k7Calls, 1, 'K7');
        expect(call.status).toBe(200);
        expect((await responseBodyOf<KycTransitionResult>(call)).kycStatus).toBe('SUSPENDED');
        const kt1 = await awaitKycInspect(request, sSm.userId, (i) => i.kycStatus === 'SUSPENDED');
        expect(kt1.suspendReason).toBe('多次違規');
        expect(kt1.records.at(-1)?.status).toBe('APPROVED');
        expect(kt1.audits).toHaveLength(beforeSuspend.kt1.audits + 1);
        expect(kt1.audits.at(-1)).toMatchObject({
          action: 'SITTER_SUSPENDED',
          beforeStatus: 'VERIFIED',
          afterStatus: 'SUSPENDED',
          reason: '多次違規',
          operator: admin.userId
        });
        const sp1 = unwrap(await profileApi.getSelf(request, sSm), 'SP1');
        expect(sp1.visibility).toBe('PUBLIC');
        return { k7: call.responseBody, audit: kt1.audits.at(-1), sp1Visibility: sp1.visibility };
      }
    );

    await apiStep(
      'KY-32 停權只擋新生意：E31 PAUSED（方案可見）、送單 / 報價 403 SUBSCRIPTION_LOCKED、開始行程 200',
      async () => {
        const ctx = unwrap(await orderApi.getBookingContext(request, sSm.userId), 'E31');
        expect(ctx.bookability).toBe('PAUSED');
        expect(ctx.plans?.length ?? 0).toBeGreaterThanOrEqual(1);
        const e1 = await orderApi.createOrder(
          request,
          ownerX,
          bookBody(sSm.userId, planSm, p.ownerX, D(3))
        );
        expectApiError(e1, 403, 'SUBSCRIPTION_LOCKED');
        const e3 = unwrap(await orderApi.listOrders(request, ownerX, { tab: 'EVALUATING' }), 'E3');
        expect(e3.totalElements).toBe(0);
        const f3 = await fulfillApi.startVisit(request, sSm, orders.o1, orders.v1);
        expect(f3.status).toBe(200);
        const f2 = unwrap(await fulfillApi.getVisit(request, sSm, orders.o1, orders.v1), 'F2');
        expect(f2.status).toBe('IN_PROGRESS');
        const e6 = await orderApi.quoteOrder(request, sSm, orders.o3, {
          expectedAmount: PLAN_PRICE
        });
        expectApiError(e6, 403, 'SUBSCRIPTION_LOCKED');
        const e2 = unwrap(await orderApi.getOrderDetail(request, p.o3.account, orders.o3), 'E2');
        expect(e2.status).toBe('PENDING');
        return {
          e31: { bookability: ctx.bookability, plans: ctx.plans?.length },
          e1: errOf(e1),
          e3: e3.totalElements,
          f3: f3.status,
          f2: f2.status,
          e6: errOf(e6),
          e2: e2.status
        };
      }
    );

    const sSmPage = await openBrowserAs(browser, sSm);
    await step(
      'KY-33 S-sm 開 /sitter/kyc：橫幅「帳號已暫停接受新預約：多次違規」、徽章已停權、無表單',
      sSmPage,
      async () => {
        await sSmPage.goto('/sitter/kyc');
        await expect(sSmPage.getByTestId('sitter-kyc-status-badge')).toHaveText(BADGE.SUSPENDED);
        await expect(sSmPage.getByTestId('sitter-kyc-banner')).toHaveText(
          '帳號已暫停接受新預約：多次違規'
        );
        await expect(sSmPage.getByTestId('sitter-kyc-form')).toHaveCount(0);
      }
    );
    await apiStep(
      'KY-33 通知：S-sm +1（含原因）；O1 / O3 / O4 各恰 1 則（不含原因）、O2 +0；DISPATCH 後 KT1 emailStatus',
      async () => {
        const smNew = await newNotificationsSince(
          request,
          sSm,
          'SITTER',
          beforeSuspend.ids[sSm.userId],
          1
        );
        expect(smNew).toHaveLength(1);
        expect(smNew[0].title).toBe('帳號已暫停接受新預約');
        expect(smNew[0].content).toContain('多次違規');
        const ownerNew: Record<string, unknown> = {};
        for (const o of [p.o1, p.o3, p.o4]) {
          const fresh = await newNotificationsSince(
            request,
            o.account,
            'OWNER',
            beforeSuspend.ids[o.account.userId],
            1
          );
          const suspendNotes = fresh.filter((n) => n.title === OWNER_SUSPEND_TITLE);
          expect(
            suspendNotes,
            `${o.account.email} 停權通知恰 1 則（BR-19 同一飼主只發一則）`
          ).toHaveLength(1);
          expect(suspendNotes[0].content).toBe(OWNER_SUSPEND_CONTENT);
          expect(suspendNotes[0].content).not.toContain('多次違規');
          expect(fresh, `${o.account.email} 新增恰 1 則`).toHaveLength(1);
          ownerNew[o.account.email] = fresh.map((n) => ({ title: n.title, content: n.content }));
        }
        const o2New = await newNotificationsSince(
          request,
          p.o2.account,
          'OWNER',
          beforeSuspend.ids[p.o2.account.userId]
        );
        expect(o2New, 'O2（COMPLETED）不通知').toHaveLength(0);
        for (const u of [sSm, p.o1.account, p.o3.account, p.o4.account])
          await dispatchEmailsFor(request, u.userId);
        const kt1 = await awaitKycInspect(
          request,
          sSm.userId,
          (i) =>
            i.notifications.length > 0 && i.notifications.every((n) => n.emailStatus !== 'PENDING')
        );
        const sitterNote = kycNotificationsOf(kt1, 'SITTER_SUSPENDED');
        expect(sitterNote).toHaveLength(1);
        expect(sitterNote[0]).toMatchObject({
          recipientUserId: sSm.userId,
          mandatory: true,
          linkPath: '/sitter/kyc',
          emailStatus: 'SUPPRESSED_TEST'
        });
        const ownerNotes = kycNotificationsOf(kt1, 'SITTER_SUSPENDED_OWNER');
        expect(ownerNotes).toHaveLength(3);
        const byOwner = Object.fromEntries(ownerNotes.map((n) => [n.recipientUserId, n]));
        for (const o of [p.o1, p.o3, p.o4]) {
          expect(byOwner[o.account.userId]).toMatchObject({
            recipientRole: 'OWNER',
            mandatory: false,
            linkPath: '/owner/orders',
            emailStatus: o === p.o3 ? 'SKIPPED_PREFERENCE' : 'SUPPRESSED_TEST'
          });
        }
        expect(byOwner[p.o2.account.userId]).toBeUndefined();
        return {
          sitter: smNew.map((n) => ({ title: n.title, content: n.content })),
          owners: ownerNew,
          o2: o2New.length,
          kt1Notifications: kt1.notifications
        };
      }
    );

    await apiStep(
      'KY-34 ADMIN 再停權 / S-sm 新 key 提交 → 皆 409 currentStatus=SUSPENDED；原因 / 稽核 / 紀錄 / 飼主通知不變',
      async () => {
        const before = await inspectKyc(request, sSm.userId);
        const again = await kycApi.suspend(request, admin, sSm.userId, {
          suspendReason: '再停一次'
        });
        const submit = await kycApi.submit(request, sSm, { idCardFront: jpgOk, selfie: pngOk });
        const errors = expectErrors(
          [again, submit],
          Array(2).fill({
            status: 409,
            code: 'KYC_STATE_CONFLICT',
            payload: { currentStatus: 'SUSPENDED' }
          })
        );
        const kt1 = await inspectKyc(request, sSm.userId);
        expect(kt1.suspendReason).toBe('多次違規');
        expect(auditsOf(kt1, 'SITTER_SUSPENDED')).toHaveLength(1);
        expect(kt1.records).toHaveLength(before.records.length);
        expect(kycNotificationsOf(kt1, 'SITTER_SUSPENDED_OWNER')).toHaveLength(3);
        return { errors, kt1: kycCounts(kt1) };
      }
    );

    await apiStep(
      'KY-35 K8 缺原因 / 空白 / 301 字 → 400 field=unsuspendReason；仍 SUSPENDED',
      async () => {
        const results = [
          await kycApi.unsuspend(request, admin, sSm.userId, {}),
          await kycApi.unsuspend(request, admin, sSm.userId, { unsuspendReason: '  ' }),
          await kycApi.unsuspend(request, admin, sSm.userId, { unsuspendReason: '解'.repeat(301) })
        ];
        const errors = expectErrors(
          results,
          Array(3).fill({
            status: 400,
            code: 'VALIDATION_FAILED',
            payload: { field: 'unsuspendReason' }
          })
        );
        expect((await inspectKyc(request, sSm.userId)).kycStatus).toBe('SUSPENDED');
        return { errors };
      }
    );

    const beforeUnsuspend = await apiStep(
      'KY-36 前置：sitter-setup 將 S-sm 設為隱藏；記 O1 / O3 / O4、S-sm 通知快照',
      async () => {
        await sitterSetup(request, { userId: sSm.userId, profileVisible: false });
        const ids: Record<string, string[]> = {};
        for (const o of [p.o1, p.o3, p.o4])
          ids[o.account.userId] = await notificationIds(request, o.account, 'OWNER');
        ids[sSm.userId] = await notificationIds(request, sSm, 'SITTER');
        const kt1 = await inspectKyc(request, sSm.userId);
        expect(kt1.kycStatus).toBe('SUSPENDED');
        return { ids, kt1: kycCounts(kt1) };
      }
    );
    const k8Calls = trackApiCalls(
      adminPage,
      'POST',
      `/api/admin/kyc/sitters/${sSm.userId}/unsuspend`
    );
    await step('KY-36 ADMIN 輸入「申訴成立」點解除停權：徽章已認證', adminPage, async () => {
      await adminPage.goto(`/admin/kyc/sitters/${sSm.userId}`);
      await expect(aUi.badge).toHaveText(BADGE.SUSPENDED);
      await aUi.unsuspendInput.fill('申訴成立');
      await aUi.unsuspend.click();
      await expect(aUi.badge).toHaveText(BADGE.VERIFIED);
    });
    await apiStep(
      'KY-36 頁面 K8 200（回應不含原因）；KT1 VERIFIED、稽核 +1（reason=申訴成立）',
      async () => {
        const [call] = await expectCalls(k8Calls, 1, 'K8');
        expect(call.status).toBe(200);
        const body = await responseBodyOf<KycTransitionResult>(call);
        expect(body.kycStatus).toBe('VERIFIED');
        expect(JSON.stringify(body)).not.toContain('申訴成立');
        const kt1 = await awaitKycInspect(request, sSm.userId, (i) => i.kycStatus === 'VERIFIED');
        expect(kt1.audits).toHaveLength(beforeUnsuspend.kt1.audits + 1);
        expect(kt1.audits.at(-1)).toMatchObject({
          action: 'SITTER_UNSUSPENDED',
          beforeStatus: 'SUSPENDED',
          afterStatus: 'VERIFIED',
          reason: '申訴成立'
        });
        return { k8: body, audit: kt1.audits.at(-1) };
      }
    );
    await step(
      'KY-36 S-sm 開 /sitter/kyc：徽章已認證、無橫幅、整頁不含「申訴成立」',
      sSmPage,
      async () => {
        await sSmPage.goto('/sitter/kyc');
        await expect(sSmPage.getByTestId('sitter-kyc-status-badge')).toHaveText(BADGE.VERIFIED);
        await expect(sSmPage.getByTestId('sitter-kyc-banner')).toHaveCount(0);
        expect(await pageText(sSmPage)).not.toContain('申訴成立');
      }
    );
    await sSmPage.close();
    await apiStep(
      'KY-36 S-sm 通知 +1「已恢復接受新預約」不含原因；K2 / K9 不含原因；KT1 通知；SP1 HIDDEN；E31 UNAVAILABLE；飼主 +0',
      async () => {
        const smNew = await newNotificationsSince(
          request,
          sSm,
          'SITTER',
          beforeUnsuspend.ids[sSm.userId],
          1
        );
        expect(smNew).toHaveLength(1);
        expect(smNew[0].title).toBe('已恢復接受新預約');
        expect(smNew[0].content).toBe('已恢復接受新預約');
        expect(JSON.stringify(smNew[0])).not.toContain('申訴成立');
        const k2 = await kycApi.me(request, sSm);
        const k9 = await kycApi.summary(request, sSm);
        expect(k2.raw).not.toContain('申訴成立');
        expect(k9.raw).not.toContain('申訴成立');
        await dispatchEmailsFor(request, sSm.userId);
        const kt1 = await awaitKycInspect(request, sSm.userId, (i) =>
          kycNotificationsOf(i, 'SITTER_UNSUSPENDED').some((n) => n.emailStatus !== 'PENDING')
        );
        const note = kycNotificationsOf(kt1, 'SITTER_UNSUSPENDED');
        expect(note).toHaveLength(1);
        expect(note[0]).toMatchObject({ mandatory: true, emailStatus: 'SUPPRESSED_TEST' });
        const sp1 = unwrap(await profileApi.getSelf(request, sSm), 'SP1');
        expect(sp1.visibility).toBe('HIDDEN');
        const ctx = unwrap(await orderApi.getBookingContext(request, sSm.userId), 'E31');
        expect(ctx.bookability).toBe('UNAVAILABLE');
        const owners: Record<string, number> = {};
        for (const o of [p.o1, p.o3, p.o4]) {
          const fresh = await newNotificationsSince(
            request,
            o.account,
            'OWNER',
            beforeUnsuspend.ids[o.account.userId]
          );
          expect(fresh, `${o.account.email} 解除停權不通知飼主`).toHaveLength(0);
          owners[o.account.email] = fresh.length;
        }
        return {
          sitter: smNew.map((n) => ({ title: n.title, content: n.content })),
          k2: k2.body.kycStatus,
          k9: k9.body,
          notification: note[0],
          sp1: sp1.visibility,
          e31: ctx.bookability,
          owners
        };
      }
    );

    await apiStep('KY-37 S-us2 停權 → E31 PAUSED → 解除 → E31 BOOKABLE', async () => {
      const s = p.sUs2.account;
      await kycSuspend(request, admin, s.userId, '測試停權');
      const paused = unwrap(await orderApi.getBookingContext(request, s.userId), 'E31');
      expect(paused.bookability).toBe('PAUSED');
      await kycUnsuspend(request, admin, s.userId, '測試解除');
      const bookable = unwrap(await orderApi.getBookingContext(request, s.userId), 'E31');
      expect(bookable.bookability).toBe('BOOKABLE');
      return { afterSuspend: paused.bookability, afterUnsuspend: bookable.bookability };
    });

    await apiStep(
      'KY-38 兩位 ADMIN 同時核准 / 退件同一紀錄：恰一個 200；結果一致、稽核與通知恰 1',
      async () => {
        const sCc = p.sCc.account;
        const sub = await kycSubmit(request, sCc);
        const [approve, reject] = await Promise.all([
          kycApi.approve(request, admin, sub.recordId),
          kycApi.reject(request, admin2, sub.recordId, { rejectReason: '併發退件' })
        ]);
        const wins = [approve, reject].filter((r) => r.status === 200);
        expect(wins, '恰一個 200').toHaveLength(1);
        const winner = wins[0] === approve ? 'VERIFIED' : 'REJECTED';
        const loser = wins[0] === approve ? reject : approve;
        expect(loser.status).toBe(409);
        expect(['KYC_STATE_CONFLICT', 'ORDER_BUSY']).toContain(loser.error?.code);
        if (loser.error?.code === 'KYC_STATE_CONFLICT')
          expect(loser.error.payload?.currentStatus).toBe(winner);
        const kt1 = await awaitKycInspect(request, sCc.userId, (i) => i.kycStatus === winner);
        expect(kt1.records.at(-1)?.status).toBe(winner === 'VERIFIED' ? 'APPROVED' : 'REJECTED');
        expect(auditsOf(kt1, 'KYC_APPROVED').length + auditsOf(kt1, 'KYC_REJECTED').length).toBe(1);
        expect(kt1.notifications).toHaveLength(1);
        return { approve: errOf(approve), reject: errOf(reject), winner, kt1: kycCounts(kt1) };
      }
    );

    await apiStep(
      'KY-39 兩位 ADMIN 同時解除停權：恰一個 200；SITTER_UNSUSPENDED 稽核 / 通知恰 1、原因 = 成功者',
      async () => {
        const sCu = p.sCu.account;
        await kycSuspend(request, admin, sCu.userId, '併發停權');
        const [a, b] = await Promise.all([
          kycApi.unsuspend(request, admin, sCu.userId, { unsuspendReason: 'A 解除' }),
          kycApi.unsuspend(request, admin2, sCu.userId, { unsuspendReason: 'B 解除' })
        ]);
        const wins = [a, b].filter((r) => r.status === 200);
        expect(wins, '恰一個 200').toHaveLength(1);
        const loser = wins[0] === a ? b : a;
        expect(loser.status).toBe(409);
        expect(['KYC_STATE_CONFLICT', 'ORDER_BUSY']).toContain(loser.error?.code);
        if (loser.error?.code === 'KYC_STATE_CONFLICT')
          expect(loser.error.payload?.currentStatus).toBe('VERIFIED');
        const kt1 = await awaitKycInspect(request, sCu.userId, (i) => i.kycStatus === 'VERIFIED');
        const audits = auditsOf(kt1, 'SITTER_UNSUSPENDED');
        expect(audits).toHaveLength(1);
        expect(audits[0].reason).toBe(wins[0] === a ? 'A 解除' : 'B 解除');
        expect(kycNotificationsOf(kt1, 'SITTER_UNSUSPENDED')).toHaveLength(1);
        return { a: errOf(a), b: errOf(b), audit: audits[0] };
      }
    );
    await adminPage.close();
  });

  // §2.3 timeout：同一 run retry 2 實測 KY-40 ~ KY-44 合計約 32 秒；本 test 8 帳號 provision 約 28 秒 +
  // 前置（S-png SUBMIT、S-new 畫面上傳、S-rej R0 / R1）約 40 秒，估約 100 秒；取約 2.5 倍餘裕 240 秒
  test('§2.3 證件存取安全（KY-40 ~ KY-44）', async ({ request, browser }) => {
    test.setTimeout(240_000);
    const runId = newRunId();
    const jpgOk = kycFixture('jpg-ok');
    const pngOk = kycFixture('png-ok');
    const pngAsJpg = kycFixture('png-as-jpg');

    const p = await apiStep(
      '前置：provision §2.3 用的 §1.1 帳號（S-new、S-png、S-rej、S-ver、S-ap、S-sm、owner-Z、admin）',
      async () => {
        const { first, base, bookable } = await provisionFirstSitter(
          request,
          runId,
          's-new',
          '新保母'
        );
        const s = async (alias: string, name: string, setup: Omit<SitterSetupInput, 'userId'>) =>
          provisionSitter(request, runId, alias, name, setup);
        return {
          sNew: first,
          sPng: await s('s-png', '格式保母', base),
          sRej: await s('s-rej', '退件保母', base),
          sVer: await s('s-ver', '已認證保母', { ...base, kycStatus: 'VERIFIED' }),
          // KY-44 只當 K7 / K8 的被拒對象、不需紀錄（TS §1）：S-ap 為 VERIFIED、S-sm 為 SUSPENDED，
          // 權限若失守 K7(S-ap) / K8(S-sm) 都會成功轉移，「資料不變」才有鑑別力
          sAp: await s('s-ap', '核准保母', { ...bookable, kycStatus: 'VERIFIED' }),
          sSm: await s('s-sm', '小明', {
            ...bookable,
            tier: 'PRO',
            kycStatus: 'VERIFIED',
            suspended: true
          }),
          ownerZ: await provisionOwner(request, runId, 'owner-z'),
          admin: await provisionAdmin(request, runId, 'admin', '審核員')
        };
      }
    );
    const { admin } = p;
    const sNew = p.sNew.account;
    const sPng = p.sPng.account;
    const sRej = p.sRej.account;
    const sAp = p.sAp.account;
    const sSm = p.sSm.account;
    const ownerZ = p.ownerZ.account;

    // ---- KY-40 / KY-43 用的 S-png 紀錄（KY-11 的 API 提交，§2.1 test 外自建）
    const sPngRecord = await apiStep(
      'KY-40 前置：S-png 以 API 提交 png-as-jpg / jpg-ok（同 KY-11），記下 recordId 與 KT1 物件鍵',
      async () => {
        const res = await kycApi.submit(request, sPng, { idCardFront: pngAsJpg, selfie: jpgOk });
        expect(res.status).toBe(201);
        const kt1 = await awaitKycInspect(
          request,
          sPng.userId,
          (i) => i.kycStatus === 'PENDING_REVIEW'
        );
        const rec = kt1.records.find((r) => r.recordId === res.body.recordId)!;
        expect(rec.detectedFormats.idCardFront).toBe('PNG');
        return { recordId: res.body.recordId, objectKeys: rec.objectKeys };
      }
    );

    // ================================================================ §2.3 子模組 3
    await apiStep(
      'KY-40 S-png 的簽名網址去掉 query、不帶憑證 GET → 401 / 403，不回原檔',
      async () => {
        const me = unwrap(await kycApi.me(request, sPng), 'K2');
        const files = me.latestRecord!.files!;
        const out = [];
        for (const [part, original] of [
          ['idCardFront', pngAsJpg.buffer],
          ['selfie', jpgOk.buffer]
        ] as const) {
          const url = files[part].url.split('?')[0];
          const got = await fetchSignedUrl(request, url);
          expect([401, 403]).toContain(got.status);
          expect(got.head.startsWith(PNG_MAGIC.toString('hex'))).toBe(false);
          expect(got.head.startsWith(JPEG_MAGIC.toString('hex'))).toBe(false);
          expect(got.sha256).not.toBe(sha256(original));
          out.push({ part, path: new URL(url).pathname, status: got.status });
        }
        return out;
      }
    );

    // ---- KY-41 要比對「KY-02 攔截到的畫面上傳 bytes」（TS 明定不與 fixture 比對），所以在本 test 重走畫面上傳
    const sNewPage = await openBrowserAs(browser, sNew);
    const sNewK1 = await trackRawRequests(sNewPage, 'POST', K1_PATH);
    const newUi = sitterKycUi(sNewPage);
    await step(
      'KY-41 前置：S-new 開 /sitter/kyc 選 jpg-ok / png-ok 送出（同 KY-02 畫面上傳）：徽章審核中',
      sNewPage,
      async () => {
        await sNewPage.goto('/sitter/kyc');
        await expect(newUi.badge).toHaveText(BADGE.UNVERIFIED);
        await newUi.front.setInputFiles(jpgOk);
        await newUi.selfie.setInputFiles(pngOk);
        await expect(newUi.submit).toBeEnabled();
        await newUi.submit.click();
        await expect(newUi.badge).toHaveText(BADGE.PENDING_REVIEW);
      }
    );
    await sNewPage.close();
    const captured = await apiStep(
      'KY-41 前置：攔截 K1 原文解析 BYTES-F（JPEG）/ BYTES-S（PNG），201 得 R-new',
      async () => {
        const [call] = await expectCalls(sNewK1, 1, 'K1');
        const res = await responseBodyOf<KycSubmitResult>(call);
        expect(call.status).toBe(201);
        expect(call.body, 'K1 request 原文').toBeTruthy();
        const parts = parseMultipart(call.body!, call.contentType ?? '');
        const bytesF = parts.idCardFront?.data;
        const bytesS = parts.selfie?.data;
        expect(
          bytesF?.subarray(0, 3).equals(JPEG_MAGIC),
          'idCardFront 以 JPEG magic bytes 開頭'
        ).toBe(true);
        expect(bytesS?.subarray(0, 8).equals(PNG_MAGIC), 'selfie 以 PNG magic bytes 開頭').toBe(
          true
        );
        expect(res.kycStatus).toBe('PENDING_REVIEW');
        return {
          evidence: {
            response: res,
            idCardFront: { bytes: bytesF!.length, sha256: sha256(bytesF!) },
            selfie: { bytes: bytesS!.length, sha256: sha256(bytesS!) }
          },
          bytesF: bytesF!,
          bytesS: bytesS!,
          rNew: res.recordId
        };
      }
    );
    const rNew = captured.rNew;
    const adminPage = await openBrowserAs(browser, admin);
    const aUi = adminKycUi(adminPage);
    await apiStep(
      'KY-41 本人 K2 與 ADMIN K4 的簽名網址：X-Goog-Signature、X-Goog-Expires=300；內容 = KY-02 攔截的上傳 bytes',
      async () => {
        const me = unwrap(await kycApi.me(request, sNew), 'K2');
        const k4 = unwrap(await kycApi.sitter(request, admin, sNew.userId), 'K4');
        const out = [];
        for (const [who, rec] of [
          ['S-new K2', me.latestRecord],
          ['admin K4', k4.latestRecord]
        ] as const) {
          expect(rec?.filesUrlExpiresAt, `${who} filesUrlExpiresAt`).toBeTruthy();
          for (const [part, expected] of [
            ['idCardFront', sha256(captured.bytesF)],
            ['selfie', sha256(captured.bytesS)]
          ] as const) {
            const url = rec!.files![part].url;
            expect(url).toContain('X-Goog-Signature');
            expect(url).toContain('X-Goog-Expires=300');
            const got = await fetchSignedUrl(request, url);
            expect(got.status).toBe(200);
            expect(got.sha256, `${who} ${part} 內容 = KY-02 上傳 bytes`).toBe(expected);
            out.push({ who, part, url: redactUrl(url), status: got.status, sha256: got.sha256 });
          }
        }
        return out;
      }
    );
    await step('KY-41 ADMIN 開 S-new 詳情：兩張證件已載入', adminPage, async () => {
      await adminPage.goto(`/admin/kyc/sitters/${sNew.userId}`);
      await expect(aUi.badge).toHaveText(BADGE.PENDING_REVIEW);
      await expectImageLoaded(aUi.imgFront);
      await expectImageLoaded(aUi.imgSelfie);
    });

    const { r0, r1 } = await apiStep(
      'KY-42 前置：S-rej 依 KY-08 造 R0（REJECTED，「  照片模糊  」）→ R1（PENDING，取代 R0）',
      () => supersededPair(request, admin, sRej)
    );
    const r1SubmittedAt = await apiStep(
      'KY-42 ADMIN K4 S-rej 只回最新一筆 R1；不含 R0 id、「照片模糊」、R0 物件鍵',
      async () => {
        const k4 = await kycApi.sitter(request, admin, sRej.userId);
        expect(k4.body.latestRecord?.recordId).toBe(r1.recordId);
        const kt1 = await inspectKyc(request, sRej.userId);
        const rec0 = kt1.records.find((r) => r.recordId === r0.recordId)!;
        expect(k4.raw).not.toContain(r0.recordId);
        expect(k4.raw).not.toContain('照片模糊');
        expect(k4.raw).not.toContain(rec0.objectKeys.idCardFront);
        expect(k4.raw).not.toContain(rec0.objectKeys.selfie);
        return k4.body.latestRecord!.submittedAt;
      }
    );
    await step(
      'KY-42 ADMIN 開 S-rej 詳情：提交時間 = R1、兩張圖已載入、無退件原因、頁面不含「照片模糊」',
      adminPage,
      async () => {
        await adminPage.goto(`/admin/kyc/sitters/${sRej.userId}`);
        await expect(aUi.badge).toHaveText(BADGE.PENDING_REVIEW);
        await expect(aUi.submittedAt).toContainText(tpeSlash(r1SubmittedAt));
        await expectImageLoaded(aUi.imgFront);
        await expectImageLoaded(aUi.imgSelfie);
        await expect(aUi.rejectReason).toHaveCount(0);
        expect(await pageText(adminPage)).not.toContain('照片模糊');
      }
    );

    await apiStep(
      'KY-43 S-png 帶他人 id 讀 K2 只回本人；S-png 打 K4 / K5、owner-Z 打 K2 → 403；S-new 不受影響',
      async () => {
        const before = await inspectKyc(request, sNew.userId);
        const me = await kycApi.me(request, sPng, { sitterId: sNew.userId, recordId: rNew });
        expect(me.status).toBe(200);
        expect(me.body.latestRecord?.recordId).toBe(sPngRecord.recordId);
        expect(objectKeyOfSignedUrl(me.body.latestRecord!.files!.idCardFront.url)).toBe(
          sPngRecord.objectKeys.idCardFront
        );
        expect(objectKeyOfSignedUrl(me.body.latestRecord!.files!.selfie.url)).toBe(
          sPngRecord.objectKeys.selfie
        );
        expect(me.raw).not.toContain(rNew);
        const denied = [
          await kycApi.sitter(request, sPng, sNew.userId),
          await kycApi.approve(request, sPng, rNew),
          await kycApi.me(request, ownerZ)
        ];
        const errors = expectErrors(denied, Array(3).fill({ status: 403, code: 'ROLE_MISMATCH' }));
        denied.forEach((r, i) => expectNoUrl(r.raw, `拒絕回應 #${i}`));
        const after = await inspectKyc(request, sNew.userId);
        expect(after.kycStatus).toBe(before.kycStatus);
        expect(after.audits).toHaveLength(before.audits.length);
        return { meRecordId: me.body.latestRecord?.recordId, errors };
      }
    );

    await apiStep(
      'KY-44 ADMIN 端點：SITTER / OWNER 403 ×12、匿名 401 ×6、不存在對象 404 ×6；被拒對象資料不變',
      async () => {
        const snapshot = async () => ({
          sNew: kycCounts(await inspectKyc(request, sNew.userId)),
          sAp: kycCounts(await inspectKyc(request, sAp.userId)),
          sSm: kycCounts(await inspectKyc(request, sSm.userId))
        });
        const before = await snapshot();
        const six = (a: TestAccount | undefined) =>
          Promise.all([
            kycApi.pending(request, a),
            kycApi.sitter(request, a, sNew.userId),
            kycApi.approve(request, a, rNew),
            kycApi.reject(request, a, rNew, { rejectReason: 'x' }),
            kycApi.suspend(request, a, sAp.userId, { suspendReason: 'x' }),
            kycApi.unsuspend(request, a, sSm.userId, { unsuspendReason: 'x' })
          ]);
        const sVer = await six(p.sVer.account);
        const owner = await six(ownerZ);
        const anon = await six(undefined);
        expectErrors([...sVer, ...owner], Array(12).fill({ status: 403, code: 'ROLE_MISMATCH' }));
        expectErrors(anon, Array(6).fill({ status: 401, code: 'UNAUTHENTICATED' }));
        const notFound = [
          await kycApi.approve(request, admin, newIdempotencyKey()),
          await kycApi.reject(request, admin, newIdempotencyKey(), { rejectReason: 'x' }),
          await kycApi.sitter(request, admin, newIdempotencyKey()),
          await kycApi.suspend(request, admin, newIdempotencyKey(), { suspendReason: 'x' }),
          await kycApi.unsuspend(request, admin, newIdempotencyKey(), { unsuspendReason: 'x' }),
          await kycApi.sitter(request, admin, ownerZ.userId)
        ];
        expectErrors(notFound, Array(6).fill({ status: 404, code: 'NOT_FOUND' }));
        expect(await snapshot()).toEqual(before);
        return {
          sVer: sVer.map(errOf),
          ownerZ: owner.map(errOf),
          anonymous: anon.map(errOf),
          admin404: notFound.map(errOf)
        };
      }
    );
    await adminPage.close();
  });

  // KY-45 單獨一個 describe：retries 0，避免 CI retries=2 時最壞 3 × 7 分鐘
  test.describe('KY-45 簽名網址過期', () => {
    test.describe.configure({ retries: 0 });

    test('KY-45 簽名網址 300 秒有效（長等待）', async ({ request }) => {
      // 專案預設 timeout 30 秒，test.slow() 只到 90 秒；provision + 330 秒 poll + 緩衝
      test.setTimeout(420_000);
      const runId = newRunId();
      const sitter = await apiStep('KY-45 前置：provision 保母並 SUBMIT', async () => {
        const s = await provisionSitter(request, runId, 's-exp', '過期網址保母', { tier: 'FREE' });
        const sub = await kycSubmit(request, s.account);
        return { account: s.account, recordId: sub.recordId };
      });
      const issued = await apiStep('KY-45 K2 取網址後立即 GET → 200', async () => {
        const me = unwrap(await kycApi.me(request, sitter.account), 'K2');
        const url = me.latestRecord!.files!.idCardFront.url;
        const at = Date.now();
        const got = await fetchSignedUrl(request, url);
        expect(got.status).toBe(200);
        return { url, at, sha: got.sha256, evidence: { url: redactUrl(url), status: got.status } };
      });
      await apiStep('KY-45 300 秒後同一網址 → 400 / 403（GCS 過期），不回原檔', async () => {
        // 每 15 秒重試同一網址，直到 GCS 回非 200（上限 330 秒；TS §5 #2 接受的長等待）
        const expired = await pollUntil(
          async () => ({
            ...(await fetchSignedUrl(request, issued.url)),
            elapsedMs: Date.now() - issued.at
          }),
          (r) => r.status !== 200,
          330_000,
          15_000
        );
        expect([400, 403]).toContain(expired.status);
        expect(expired.elapsedMs, '至少 300 秒內有效').toBeGreaterThanOrEqual(285_000);
        expect(expired.sha256).not.toBe(issued.sha);
        return { status: expired.status, elapsedSeconds: Math.round(expired.elapsedMs / 1000) };
      });
    });
  });
});
