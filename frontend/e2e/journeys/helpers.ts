import fs from 'fs';
import path from 'path';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import { deflateSync } from 'zlib';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, APIResponse, Browser, Locator, Page } from '@playwright/test';
import type { ApiErrorBody } from '../../src/api/apiError';
import type {
  AcceptedModification,
  BookingContext,
  CancelledResponse,
  CompletedResponse,
  CreateOrderRequest,
  CreateOrderResponse,
  DisputedResponse,
  EndedModification,
  Evaluation,
  InitiateModificationRequest,
  InitiatedModification,
  Ledger,
  MediationRequest,
  ModificationDetail,
  ModificationPreview,
  ModificationSummary,
  OrderDetail,
  OrderListParams,
  OrderListResponse,
  OrderStatus,
  Page as ApiPage,
  AdminTaskItem,
  PaymentView,
  PreviewModificationRequest,
  ProofUrl,
  QuoteModificationRequest,
  QuoteRequest,
  QuoteResponse,
  RejectedResponse,
  SubmissionItem,
  SubmittedResponse,
  VerifiedResponse
} from '../../src/api/orderApi';
import type {
  CareLogQuota,
  CareLogView,
  ChecklistItem,
  DashboardCard,
  MediaCreated,
  MediaUploadRequest,
  UploadSlot,
  UploadTarget,
  VisitDetail,
  VisitList
} from '../../src/api/fulfillApi';
import { apiStep } from '../support/evidence';
import { addDaysYmd, taipeiDate } from '../support/orderFixtures';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * 真後端 journey 共用工具（frontend/e2e/journeys/）。打的是真後端 + 真資料庫（CI = 正式站），
 * 帳號一律 `@e2e-journey.test`，由 `/api/internal/test-data/**`（SD-ORDER §10.4、SD-FULFILL §6.3 FT1 / FT2）建立；
 * 跑完由 `POST /api/internal/cron/test-data/cleanup-e2e-journeys` 清除。
 *
 * 區塊：
 * 1. 帳號（provision / login / 切角色 / 瀏覽器登入）
 * 2. 測試造資料（sitter-setup / owner-setup / inspect / shift-time / FT1 / FT2 / 排程觸發）
 * 3. 業務 API（E1–E33、F1–F19；不丟錯，回 ApiResult 給 spec 斷言錯誤碼）
 * 4. 組合前置（bootstrapParties / bootstrapOrder）
 * 5. 輪詢（pollUntil / awaitOrderStatus / awaitInspect / awaitNotification）
 * 6. 瀏覽器端觀測（trackApiCalls、匿名狀態、預約草稿、簽名網址圖片）
 * 7. journey 共用小工具（金額 / 台北時間格式、跨日防護、測試圖檔、Email 投遞、爭議視窗平移）
 */

// ============================================================================
// 0. 內部標頭與冷啟動保護
// ============================================================================

/**
 * `X-Internal-Secret` 只從環境變數 INTERNAL_CRON_SECRET 讀（CI secret / 本機自行 export），不得寫進檔案、
 * 證據或 log（CLAUDE.md 硬性規則 6）。延遲到第一次呼叫才檢查，import 本檔不會因缺值而整支 spec 載入失敗。
 * apiStep 的證據遮蔽規則會遮 key 含 secret 的值，但仍不要把 headers 物件放進 apiStep 回傳值。
 */
function internalHeaders(): Record<string, string> {
  const secret = process.env.INTERNAL_CRON_SECRET;
  if (!secret) {
    throw new Error('缺少環境變數 INTERNAL_CRON_SECRET：journey 測試的 /api/internal/** 需要它');
  }
  return { 'X-Internal-Secret': secret };
}

/**
 * Cloud Run 冷啟動保護：服務縮到 0 時，多個 worker 同時打第一發 request，超出可用 instance 的那幾發會被
 * Google Frontend 直接 abort 成 429「Rate exceeded.」或 503，body 是純文字/HTML，request 沒進 container，重送安全。
 * 後端自己的 429（JSON `RATE_LIMITED` / `ACCOUNT_LOCKED`）是真實業務結果，**body 是 JSON 的一律不重試**。
 * 只用在每個 journey 最前面的 bootstrap 請求（provision / login），不要拿去包業務斷言。
 */
const COLD_START_STATUSES = [429, 503];
const COLD_START_DELAYS_MS = [3000, 6000, 12000];

/**
 * Firebase Hosting → Cloud Run（GFE）的暫時性錯誤：502/503/504 + HTML 錯誤頁，request 沒進 container
 * （.e2e-runs/20261024-1939 F2）。一樣 **body 是 JSON 的一律不重試**。只包前置 API。
 */
const GATEWAY_ERROR_STATUSES = [502, 503, 504];
const GATEWAY_RETRY_DELAYS_MS = [2000, 4000];

async function isNonJsonError(res: APIResponse, statuses: number[]): Promise<boolean> {
  if (!statuses.includes(res.status())) return false;
  if ((res.headers()['content-type'] ?? '').includes('application/json')) return false;
  try {
    JSON.parse(await res.text());
    return false;
  } catch {
    return true;
  }
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 前置用：GFE 冷啟 abort（429/503 非 JSON）與 gateway 錯誤頁（502/503/504 非 JSON）退避重送 */
async function sendWithInfraRetry(send: () => Promise<APIResponse>): Promise<APIResponse> {
  let res = await send();
  for (const ms of COLD_START_DELAYS_MS) {
    if (!(await isNonJsonError(res, COLD_START_STATUSES))) break;
    await delay(ms);
    res = await send();
  }
  for (const ms of GATEWAY_RETRY_DELAYS_MS) {
    if (!(await isNonJsonError(res, GATEWAY_ERROR_STATUSES))) break;
    await delay(ms);
    res = await send();
  }
  return res;
}

// ============================================================================
// 1. 帳號
// ============================================================================

export type AccountRole = 'OWNER' | 'SITTER' | 'ADMIN';

export interface TestAccount {
  email: string;
  password: string;
  userId: string;
  displayName: string;
  /** 目前 token 的 currentRole（login 後 = roles[0]，ADMIN 優先；switchRole 後更新） */
  role: AccountRole;
  accessToken: string;
  refreshToken: string;
}

// 統一密碼：帳號每次即時建立、用完即丟
const TEST_PASSWORD = 'JourneyTest-2026!';

/** 本次 worker 的 runId：`{時間戳 base36}{亂數}`，TS 要求 email = `{代號}-{runId}@e2e-journey.test` */
export function newRunId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function uniqueTestEmail(alias: string, runId = newRunId()): string {
  return `${alias}-${runId}@e2e-journey.test`.toLowerCase();
}

export interface ProvisionOptions {
  /** TS 的帳號代號（例 `owner`、`sitterNoPay`），組成 email 前綴 */
  alias: string;
  roles: AccountRole[];
  displayName: string;
  /** false = 有 SITTER 角色但沒有保母 profile（SD-ORDER §10.4） */
  sitterProfile?: boolean;
  runId?: string;
}

/** `POST /api/internal/test-data/provision-account`：建立「等同 OTP 已驗證」的帳號，回 userId（不登入） */
export async function provisionAccount(
  request: APIRequestContext,
  opts: ProvisionOptions
): Promise<{ email: string; password: string; userId: string }> {
  const email = uniqueTestEmail(opts.alias, opts.runId);
  const res = await sendWithInfraRetry(() =>
    request.post('/api/internal/test-data/provision-account', {
      timeout: 60000,
      headers: internalHeaders(),
      data: {
        email,
        password: TEST_PASSWORD,
        displayName: opts.displayName,
        roles: opts.roles,
        ...(opts.sitterProfile === undefined ? {} : { sitterProfile: opts.sitterProfile })
      }
    })
  );
  if (!res.ok()) throw new Error(`provision-account ${res.status()}: ${await res.text()}`);
  const { userId } = (await res.json()) as { userId: string };
  return { email, password: TEST_PASSWORD, userId };
}

interface AuthBody {
  accessToken: string;
  refreshToken?: string;
  userId?: string;
  role?: string;
}

const toAccountRole = (r: string | undefined, fallback: AccountRole): AccountRole =>
  r === 'OWNER' || r === 'CLIENT' ? 'OWNER' : r === 'SITTER' || r === 'ADMIN' ? r : fallback;

/** 走真實 `POST /api/auth/login` 取 token */
export async function login(
  request: APIRequestContext,
  email: string,
  password: string,
  meta: { userId?: string; displayName?: string; role?: AccountRole } = {}
): Promise<TestAccount> {
  const res = await sendWithInfraRetry(() =>
    request.post('/api/auth/login', { timeout: 60000, data: { email, password } })
  );
  if (!res.ok()) throw new Error(`login ${email} ${res.status()}: ${await res.text()}`);
  const body = (await res.json()) as AuthBody;
  return {
    email,
    password,
    userId: meta.userId ?? body.userId ?? '',
    displayName: meta.displayName ?? '',
    role: toAccountRole(body.role, meta.role ?? 'OWNER'),
    accessToken: body.accessToken,
    refreshToken: body.refreshToken ?? ''
  };
}

/**
 * provision + login。新寫法傳 options 物件；舊寫法 `(request, scenario, role, fullName)` 保留給尚未改寫的
 * TS-JOURNEY-01 / 05 spec。
 */
export async function provisionAndLogin(
  request: APIRequestContext,
  opts: ProvisionOptions
): Promise<TestAccount>;
export async function provisionAndLogin(
  request: APIRequestContext,
  scenario: string,
  role: AccountRole,
  fullName: string
): Promise<TestAccount>;
export async function provisionAndLogin(
  request: APIRequestContext,
  optsOrScenario: ProvisionOptions | string,
  role?: AccountRole,
  fullName?: string
): Promise<TestAccount> {
  const opts: ProvisionOptions =
    typeof optsOrScenario === 'string'
      ? {
          alias: `journey-${optsOrScenario}-${(role ?? 'OWNER').toLowerCase()}`,
          roles: [role ?? 'OWNER'],
          displayName: fullName ?? optsOrScenario
        }
      : optsOrScenario;
  const created = await provisionAccount(request, opts);
  const primary: AccountRole = opts.roles.includes('ADMIN') ? 'ADMIN' : opts.roles[0];
  return login(request, created.email, created.password, {
    userId: created.userId,
    displayName: opts.displayName,
    role: primary
  });
}

/** `POST /api/auth/switch-role`：雙角色帳號取得另一個 currentRole 的 token（SD-ORDER G4a 測試用） */
export async function switchRole(
  request: APIRequestContext,
  account: TestAccount,
  targetRole: 'OWNER' | 'SITTER'
): Promise<TestAccount> {
  const res = await request.post('/api/auth/switch-role', {
    headers: apiAuthed(account),
    data: { targetRole }
  });
  if (!res.ok()) throw new Error(`switch-role ${res.status()}: ${await res.text()}`);
  const body = (await res.json()) as AuthBody;
  return {
    ...account,
    role: targetRole,
    accessToken: body.accessToken,
    refreshToken: body.refreshToken ?? account.refreshToken
  };
}

/**
 * @deprecated 只給尚未改寫的 TS-JOURNEY-01 / 05（KYC 審核）。新 TS 一律 `provisionAndLogin({ roles: ['ADMIN'] })`。
 */
export async function loginAsSeedAdmin(request: APIRequestContext): Promise<TestAccount> {
  return login(request, 'admin@test.com', 'password', { role: 'ADMIN', displayName: 'admin' });
}

export function apiAuthed(account: TestAccount): Record<string, string> {
  return { Authorization: `Bearer ${account.accessToken}` };
}

/**
 * 把 API 取得的 token 寫進瀏覽器 localStorage，之後 page.goto() 直接是登入狀態
 * （寫法比照 LoginPage.tsx：authMode='manual' 避免被種子帳號自動登入蓋掉；userRole 決定 RoleContext 角色）。
 * cookie 化（SD-FRONTEND-SPEC §2.1.1）上線後需改寫此函式。
 */
export async function setBrowserAuth(
  page: Page,
  account: TestAccount,
  role: 'client' | 'sitter' | 'admin' = account.role === 'SITTER'
    ? 'sitter'
    : account.role === 'ADMIN'
      ? 'admin'
      : 'client'
) {
  await page.goto('/login');
  await page.evaluate(
    ([token, refresh, r]) => {
      localStorage.setItem('accessToken', token);
      localStorage.setItem('refreshToken', refresh);
      localStorage.setItem('authMode', 'manual');
      localStorage.setItem('userRole', r);
    },
    [account.accessToken, account.refreshToken, role] as const
  );
}

/** 走真實 /login 頁面登入（goto + 填表 + 送出），可帶 redirect */
export async function loginUI(page: Page, email: string, password: string, redirectPath?: string) {
  const target = redirectPath ? `/login?redirect=${encodeURIComponent(redirectPath)}` : '/login';
  await page.goto(target);
  await submitLoginForm(page, email, password);
}

/** 在「已經在 /login 頁」時填表送出（匿名預約被導去登入後用，保留目前 URL 的 redirect 參數與 sessionStorage） */
export async function submitLoginForm(page: Page, email: string, password: string) {
  await page.getByTestId('login-email-input').fill(email);
  await page.getByTestId('login-password-input').fill(password);
  await page.getByTestId('login-submit-btn').click();
}

// ============================================================================
// 2. 測試造資料（/api/internal/test-data/**，SD-ORDER §10.4、SD-FULFILL §6.3）
// ============================================================================

export interface PayoutAccountInput {
  bankCode: string;
  branch: string;
  accountNumber: string;
  accountName: string;
}

/** TS-JOURNEY-02 帳號 X */
export const DEFAULT_PAYOUT_ACCOUNT: PayoutAccountInput = {
  bankCode: '812',
  branch: '台北分行',
  accountNumber: '12345678901',
  accountName: '王小明'
};

export interface SetupPlan {
  key: string;
  title?: string;
  unitPrice?: number;
  /** 例 ['CAT']、['CAT','DOG'] */
  petTypes?: string[];
  /** `YYYY-MM-DD`；兩者都給才會寫入（後端同時覆寫 start / end） */
  bookableFrom?: string;
  bookableTo?: string;
  active?: boolean;
  /** 可含空白 / 超過 20 項 / 超長字串（PRD-028 截斷測試） */
  defaultTasks?: string[];
}

export interface SetupQuestion {
  key: string;
  /** INPUT / TEXTAREA / RADIO / CHECKBOX（後端預設 INPUT） */
  type?: string;
  text?: string;
  options?: string[];
  required?: boolean;
  active?: boolean;
  sortOrder?: number;
}

export interface SitterSetupInput {
  userId: string;
  tier?: 'FREE' | 'BASIC' | 'PRO' | 'ULTIMATE';
  /** ISO instant */
  subscriptionExpiresAt?: string;
  suspended?: boolean;
  kycStatus?: 'UNVERIFIED' | 'PENDING' | 'VERIFIED' | 'REJECTED';
  profileVisible?: boolean;
  payoutAccount?: PayoutAccountInput;
  /** true = 清除收款帳號（JSON null 無法表達「刪除」，後端以此旗標處理） */
  clearPayoutAccount?: boolean;
  plans?: SetupPlan[];
  questions?: SetupQuestion[];
  gatekeeper?: {
    globalBlacklist?: string[];
    globalWhitelist?: string[];
    plans?: { planKey: string; blacklist?: string[]; whitelist?: string[] }[];
  };
  /** 例 `{ ORDER_AFFAIR: true }`（值 = Email 開 / 關） */
  emailPreferences?: Record<string, boolean>;
  trustCirclePartnerIds?: string[];
}

export interface SitterSetupResult {
  /** key → planId */
  plans: Record<string, string>;
  /** key → questionId */
  questions: Record<string, string>;
}

const keyMap = (rows: { key: string; [k: string]: string }[] | undefined, idField: string) =>
  Object.fromEntries((rows ?? []).map((r) => [r.key, r[idField]]));

/** `POST /sitter-setup`（upsert：只覆寫出現的欄位；陣列依 key 逐項 upsert，停用用 active=false） */
export async function sitterSetup(
  request: APIRequestContext,
  input: SitterSetupInput
): Promise<SitterSetupResult> {
  const res = await sendWithInfraRetry(() =>
    request.post('/api/internal/test-data/sitter-setup', {
      headers: internalHeaders(),
      data: input
    })
  );
  if (!res.ok()) throw new Error(`sitter-setup ${res.status()}: ${await res.text()}`);
  const body = (await res.json()) as {
    plans?: { key: string; planId: string }[];
    questions?: { key: string; questionId: string }[];
  };
  return { plans: keyMap(body.plans, 'planId'), questions: keyMap(body.questions, 'questionId') };
}

export interface SetupPet {
  key: string;
  name?: string;
  /** CAT / DOG（後端預設 CAT） */
  type?: string;
  deleted?: boolean;
}

export interface OwnerSetupInput {
  userId: string;
  pets?: SetupPet[];
  favoriteSitterIds?: string[];
  /** 自動建立占位保母填入我的最愛（滿 50 位情境） */
  favoriteFillerCount?: number;
  emailPreferences?: Record<string, boolean>;
}

/** `POST /owner-setup` → `{ pets: key → petId, fillerSitterIds }` */
export async function ownerSetup(
  request: APIRequestContext,
  input: OwnerSetupInput
): Promise<{ pets: Record<string, string>; fillerSitterIds: string[] }> {
  const res = await sendWithInfraRetry(() =>
    request.post('/api/internal/test-data/owner-setup', { headers: internalHeaders(), data: input })
  );
  if (!res.ok()) throw new Error(`owner-setup ${res.status()}: ${await res.text()}`);
  const body = (await res.json()) as {
    pets?: { key: string; petId: string }[];
    fillerSitterIds?: string[];
  };
  return { pets: keyMap(body.pets, 'petId'), fillerSitterIds: body.fillerSitterIds ?? [] };
}

export interface InspectOrderLog {
  actionType: string;
  operatorRole: string;
  operatorUserId?: string;
  payload?: Record<string, unknown>;
  createdAt: string;
}

export interface InspectNotification {
  type?: string;
  recipientUserId: string;
  recipientRole: string;
  mandatory: boolean;
  /** PENDING / SENT / SKIPPED_PREFERENCE / FAILED / NOT_APPLICABLE / SUPPRESSED_TEST */
  emailStatus?: string;
  createdAt: string;
}

export interface OrderInspection {
  orderId: string;
  status: OrderStatus;
  totalAmount?: number;
  completionBasisAt?: string;
  orderLogs: InspectOrderLog[];
  notifications: InspectNotification[];
  adminTasks: {
    taskId: string;
    type: string;
    status: string;
    resolution?: string;
    createdAt: string;
    resolvedAt?: string;
  }[];
  payments: {
    paymentId: string;
    direction: string;
    purpose: string;
    amount: number;
    status: string;
    remindAt?: string;
    remindedAt?: string;
    escalateAt?: string;
    escalatedAt?: string;
    verifiedAt?: string;
    voidedAt?: string;
  }[];
  /** SD-FULFILL §10.2 */
  fulfill: {
    visits: {
      visitId: string;
      serviceDate: string;
      planId: string;
      status: string;
      completionSource?: string;
      startedAt?: string;
      completedAt?: string;
      closedAt?: string;
      cancelledAt?: string;
      customName?: string;
    }[];
    careLogs: {
      visitId: string;
      careLogId: string;
      status: string;
      submittedAt?: string;
      createdBy?: string;
      updatedBy?: string;
    }[];
    media: {
      mediaId: string;
      visitId: string;
      mediaType: string;
      sizeBytes: number;
      durationSeconds?: number;
      objectKey: string;
      purged: boolean;
    }[];
    checklistItems: {
      itemId: string;
      visitId: string;
      title: string;
      sortOrder: number;
      isCompleted: boolean;
      checkedAt?: string;
      createdSource: string;
      createdBy?: string;
      updatedBy?: string;
      updatedAt?: string;
    }[];
    uploads: {
      uploadId: string;
      visitId: string;
      status: string;
      receivedAt: string;
      expiresAt: string;
      failureCode?: string;
      objectDeletedAt?: string;
    }[];
  };
}

/** `GET /orders/{orderId}/inspect`（唯讀；只對 @e2e-journey.test 訂單，其他 404） */
export async function inspectOrder(
  request: APIRequestContext,
  orderId: string
): Promise<OrderInspection> {
  const res = await request.get(
    `/api/internal/test-data/orders/${encodeURIComponent(orderId)}/inspect`,
    { headers: internalHeaders() }
  );
  if (!res.ok()) throw new Error(`inspect ${orderId} ${res.status()}: ${await res.text()}`);
  return (await res.json()) as OrderInspection;
}

/** 排除測試造資料的 log（`TEST_VISIT_FORCED`、`TEST_TIME_SHIFTED`），依 createdAt 排序後的業務 log */
export function businessLogs(inspection: OrderInspection): InspectOrderLog[] {
  return inspection.orderLogs
    .filter((l) => !l.actionType.startsWith('TEST_'))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/** inspect 內某 actionType 的 log 筆數（「log +n」用：操作前後各取一次相減） */
export const countLogs = (inspection: OrderInspection, actionType: string) =>
  inspection.orderLogs.filter((l) => l.actionType === actionType).length;

/** inspect 內某通知 type 的筆數（可再限定收件者） */
export const countNotifications = (
  inspection: OrderInspection,
  type: string,
  recipientUserId?: string
) =>
  inspection.notifications.filter(
    (n) => n.type === type && (!recipientUserId || n.recipientUserId === recipientUserId)
  ).length;

export type OrderShiftTarget =
  | 'REVIEW_EXPIRES_AT'
  | 'PAYMENT_DUE_AT'
  | 'ESCALATE_AT'
  | 'REMIND_AT'
  | 'MODIFICATION_EXPIRES_AT'
  | 'SUBMISSION_AT'
  | 'COMPLETION_BASIS_AT';

/**
 * `POST /orders/{orderId}/shift-time`（SD-ORDER §10.4）：minutes 負值 = 提前。
 * PAYMENT_DUE_AT / ESCALATE_AT / REMIND_AT 必帶 paymentId；SUBMISSION_AT 必帶 submissionId；
 * MODIFICATION_EXPIRES_AT 必帶 modificationId。寫一筆 `TEST_TIME_SHIFTED` log。
 * 與 FT1 / FT2 並用時先呼叫 FT1 / FT2，再平移 COMPLETION_BASIS_AT（後者會被前者的重算覆蓋）。
 */
export async function shiftOrderTime(
  request: APIRequestContext,
  orderId: string,
  body: {
    target: OrderShiftTarget;
    minutes: number;
    paymentId?: string;
    submissionId?: string;
    modificationId?: string;
  }
): Promise<ApiResult<Record<string, unknown>>> {
  return send(request, 'POST', `/api/internal/test-data/orders/${enc(orderId)}/shift-time`, {
    internal: true,
    data: body
  });
}

/**
 * FT1 `POST /visits/{visitId}/force-status`（SD-FULFILL §6.3）：PENDING → IN_PROGRESS / DONE / CLOSED_BY_SYSTEM /
 * CANCELLED、IN_PROGRESS → DONE；其他 409。`careLogSubmitted=true` 搭配 DONE 會建立已送出日誌。時間欄 ISO instant。
 */
export async function forceVisitStatus(
  request: APIRequestContext,
  visitId: string,
  body: {
    status: 'IN_PROGRESS' | 'DONE' | 'CLOSED_BY_SYSTEM' | 'CANCELLED';
    startedAt?: string;
    completedAt?: string;
    completionSource?: 'SITTER' | 'SYSTEM';
    closedAt?: string;
    cancelledAt?: string;
    careLogSubmitted?: boolean;
  }
): Promise<ApiResult<Record<string, unknown>>> {
  return send(request, 'POST', `/api/internal/test-data/visits/${enc(visitId)}/force-status`, {
    internal: true,
    data: body
  });
}

/**
 * FT2 `POST /visits/{visitId}/shift-time`：STARTED_AT / COMPLETED_AT / CLOSED_AT 用 minutes（負值 = 提前）；
 * SERVICE_DATE 用 days（同 order_item 整群組一起平移）。
 */
export async function shiftVisitTime(
  request: APIRequestContext,
  visitId: string,
  body:
    | { target: 'STARTED_AT' | 'COMPLETED_AT' | 'CLOSED_AT'; minutes: number }
    | { target: 'SERVICE_DATE'; days: number }
): Promise<ApiResult<Record<string, unknown>>> {
  return send(request, 'POST', `/api/internal/test-data/visits/${enc(visitId)}/shift-time`, {
    internal: true,
    data: body
  });
}

/**
 * 排程端點（SD-ORDER §8.1、SD-FULFILL FC1 / FC2、SD-NOTIFY C11）。
 * C9 / C10 不接受 orderId、會處理全站資料，E2E 不得呼叫，故不列入。
 */
export const CRON_JOBS = {
  C1: 'orders/review-expiry',
  C2: 'payments/reminder',
  C3: 'payments/initial-expiry',
  C4: 'payments/escalation',
  C5: 'modifications/expiry',
  C6: 'modifications/supplement-expiry',
  C7: 'visits/zombie',
  C8: 'orders/auto-complete',
  C11: 'notifications/email-dispatch',
  FC1: 'visits/in-progress-timeout',
  FC2: 'storage/care-log-orphans'
} as const;

export type CronJob = keyof typeof CRON_JOBS;

export interface CronResult {
  job: string;
  processed: number;
  skipped: number;
  failed: number;
  startedAt: string;
  finishedAt: string;
}

/**
 * 觸發排程，**一律帶 orderId**（只處理該測試訂單；非測試訂單 404）。不帶 orderId 的自動觸發會掃全站候選，
 * 正式站上 E2E 不得這樣呼叫，所以這裡沒有不帶 orderId 的入口。
 */
export async function runCron(
  request: APIRequestContext,
  job: CronJob,
  orderId: string
): Promise<ApiResult<CronResult>> {
  return send(request, 'POST', `/api/internal/cron/${CRON_JOBS[job]}?orderId=${enc(orderId)}`, {
    internal: true
  });
}

/** C11 後讀 inspect：「Email 應寄」= emailStatus SUPPRESSED_TEST（收件者為測試網域，不呼叫 Resend） */
export async function dispatchEmailsAndInspect(
  request: APIRequestContext,
  orderId: string
): Promise<OrderInspection> {
  unwrap(await runCron(request, 'C11', orderId), 'C11 email-dispatch');
  return inspectOrder(request, orderId);
}

// ============================================================================
// 3. 業務 API（不丟錯；spec 自行斷言 status / code / payload）
// ============================================================================

export interface ApiResult<T = unknown> {
  status: number;
  ok: boolean;
  /** 2xx 時為回應 body（無 body 為 undefined） */
  body: T;
  /** 非 2xx 時解析出的錯誤 body（SD-GLOBAL-SPEC §2.6 `{ code, message, payload, traceId, timestamp }`） */
  error?: ApiErrorBody;
  /** `Retry-After`（ORDER_BUSY / RATE_LIMITED） */
  retryAfter?: string;
  /** 本次送出的 Idempotency-Key（冪等端點才有；回放測試用同一把重送） */
  idempotencyKey?: string;
}

/** 2xx 取 body，否則丟出帶 status / code 的錯誤（前置步驟用） */
export function unwrap<T>(result: ApiResult<T>, label = 'API'): T {
  if (!result.ok) {
    throw new Error(
      `${label} 失敗 ${result.status} ${result.error?.code ?? ''}: ${JSON.stringify(result.error ?? result.body)}`
    );
  }
  return result.body;
}

/** 斷言錯誤回應的 status + code（+ payload 子集），回傳 error body 供 apiStep 證據 */
export function expectApiError(
  result: ApiResult,
  status: number,
  code: string,
  payload?: Record<string, unknown>
): ApiErrorBody {
  expect(result.status, `HTTP 狀態（code=${result.error?.code}）`).toBe(status);
  expect(result.error?.code).toBe(code);
  if (payload) expect(result.error?.payload ?? {}).toMatchObject(payload);
  return result.error ?? {};
}

export const newIdempotencyKey = (): string => randomUUID();

const enc = encodeURIComponent;

interface SendOptions {
  account?: TestAccount;
  internal?: boolean;
  data?: unknown;
  multipart?: Record<
    string,
    string | number | boolean | { name: string; mimeType: string; buffer: Buffer }
  >;
  /** 冪等端點：給字串用該 key；給 true 自動產生 */
  idempotencyKey?: string | true;
  headers?: Record<string, string>;
}

async function send<T>(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  opts: SendOptions = {}
): Promise<ApiResult<T>> {
  const key =
    opts.idempotencyKey === true ? newIdempotencyKey() : (opts.idempotencyKey ?? undefined);
  const headers: Record<string, string> = {
    ...(opts.account ? apiAuthed(opts.account) : {}),
    ...(opts.internal ? internalHeaders() : {}),
    ...(key ? { 'Idempotency-Key': key } : {}),
    ...opts.headers
  };
  const res = await request.fetch(url, {
    method,
    headers,
    ...(opts.multipart ? { multipart: opts.multipart } : {}),
    ...(opts.data !== undefined ? { data: opts.data } : {})
  });
  const text = await res.text();
  let parsed: unknown = undefined;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  const ok = res.ok();
  return {
    status: res.status(),
    ok,
    body: (ok ? parsed : undefined) as T,
    error: ok
      ? undefined
      : parsed && typeof parsed === 'object'
        ? (parsed as ApiErrorBody)
        : { message: String(parsed ?? '') },
    retryAfter: res.headers()['retry-after'],
    idempotencyKey: key
  };
}

const o = (orderId: string) => `/api/orders/${enc(orderId)}`;
const m = (orderId: string, modId: string) => `${o(orderId)}/modifications/${enc(modId)}`;
const pay = (orderId: string, paymentId: string) => `${o(orderId)}/payments/${enc(paymentId)}`;
const v = (orderId: string, visitId: string) => `${o(orderId)}/visits/${enc(visitId)}`;

type Key = string | undefined;
const k = (key: Key): string | true => key ?? true;

/**
 * SD-ORDER E1–E33（函式名同 src/api/orderApi.ts，多帶 request 與呼叫者帳號）。
 * 冪等端點最後一個參數是 Idempotency-Key（省略 = 自動產生；回放測試傳入上一次 result.idempotencyKey）。
 */
export const orderApi = {
  /** E31（account 省略 = 匿名） */
  getBookingContext: (r: APIRequestContext, sitterId: string, account?: TestAccount) =>
    send<BookingContext>(r, 'GET', `/api/sitters/${enc(sitterId)}/booking-context`, { account }),
  /** E1 */
  createOrder: (r: APIRequestContext, owner: TestAccount, body: CreateOrderRequest, key?: Key) =>
    send<CreateOrderResponse>(r, 'POST', '/api/orders', {
      account: owner,
      data: body,
      idempotencyKey: k(key)
    }),
  /** E2 */
  getOrderDetail: (r: APIRequestContext, a: TestAccount, orderId: string) =>
    send<OrderDetail>(r, 'GET', o(orderId), { account: a }),
  /** E3 / E4（side 省略 = 依 a.role；測錯角色 ROLE_MISMATCH 時明確指定） */
  listOrders: (
    r: APIRequestContext,
    a: TestAccount,
    params: OrderListParams,
    side: 'owner' | 'sitter' = a.role === 'SITTER' ? 'sitter' : 'owner'
  ) => {
    const q = new URLSearchParams(
      Object.entries(params)
        .filter(([, val]) => val !== undefined)
        .map(([key, val]) => [key, String(val)])
    );
    return send<OrderListResponse>(r, 'GET', `/api/orders/${side}?${q}`, { account: a });
  },
  /** E5 */
  getEvaluation: (r: APIRequestContext, sitter: TestAccount, orderId: string) =>
    send<Evaluation>(r, 'GET', `${o(orderId)}/evaluation`, { account: sitter }),
  /** E6 */
  quoteOrder: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    body: QuoteRequest,
    key?: Key
  ) =>
    send<QuoteResponse>(r, 'POST', `${o(orderId)}/quote`, {
      account: sitter,
      data: body,
      idempotencyKey: k(key)
    }),
  /** E7 */
  declineOrder: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    reason: string,
    key?: Key
  ) =>
    send<CancelledResponse>(r, 'POST', `${o(orderId)}/decline`, {
      account: sitter,
      data: { reason },
      idempotencyKey: k(key)
    }),
  /** E8 */
  withdrawOrder: (
    r: APIRequestContext,
    owner: TestAccount,
    orderId: string,
    body: { expectedStatus: OrderStatus | string; reason?: string },
    key?: Key
  ) =>
    send<CancelledResponse>(r, 'POST', `${o(orderId)}/withdraw`, {
      account: owner,
      data: body,
      idempotencyKey: k(key)
    }),
  /** E9 */
  sitterCancelOrder: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    reason: string,
    key?: Key
  ) =>
    send<CancelledResponse>(r, 'POST', `${o(orderId)}/sitter-cancel`, {
      account: sitter,
      data: { reason },
      idempotencyKey: k(key)
    }),
  /** E10 */
  listPayments: (r: APIRequestContext, a: TestAccount, orderId: string) =>
    send<PaymentView[]>(r, 'GET', `${o(orderId)}/payments`, { account: a }),
  /**
   * E11（multipart）。file 預設 journeys/fixtures/report-photo.jpg；給 `{ name, mimeType, buffer }` 測格式 / 大小錯誤。
   * disclaimerAgreed 預設 'true'，測 400 時可傳其他字串。
   */
  submitPaymentProof: (
    r: APIRequestContext,
    a: TestAccount,
    orderId: string,
    paymentId: string,
    body: {
      lastFive: string;
      file?: { name: string; mimeType: string; buffer: Buffer };
      disclaimerAgreed?: string;
    },
    key?: Key
  ) =>
    send<SubmittedResponse>(r, 'POST', `${pay(orderId, paymentId)}/submissions`, {
      account: a,
      idempotencyKey: k(key),
      multipart: {
        disclaimerAgreed: body.disclaimerAgreed ?? 'true',
        lastFive: body.lastFive,
        file: body.file ?? fixtureFile('report-photo.jpg')
      }
    }),
  /** E12 */
  listSubmissions: (r: APIRequestContext, a: TestAccount, orderId: string, paymentId: string) =>
    send<SubmissionItem[]>(r, 'GET', `${pay(orderId, paymentId)}/submissions`, { account: a }),
  /** E13 */
  getProofUrl: (
    r: APIRequestContext,
    a: TestAccount,
    orderId: string,
    paymentId: string,
    submissionId: string
  ) =>
    send<ProofUrl>(
      r,
      'GET',
      `${pay(orderId, paymentId)}/submissions/${enc(submissionId)}/proof-url`,
      { account: a }
    ),
  /** E14 */
  verifyPayment: (
    r: APIRequestContext,
    a: TestAccount,
    orderId: string,
    paymentId: string,
    submissionId: string,
    key?: Key
  ) =>
    send<VerifiedResponse>(r, 'POST', `${pay(orderId, paymentId)}/verify`, {
      account: a,
      data: { submissionId },
      idempotencyKey: k(key)
    }),
  /** E15 */
  rejectPayment: (
    r: APIRequestContext,
    a: TestAccount,
    orderId: string,
    paymentId: string,
    body: { submissionId: string; reason: string },
    key?: Key
  ) =>
    send<RejectedResponse>(r, 'POST', `${pay(orderId, paymentId)}/reject`, {
      account: a,
      data: body,
      idempotencyKey: k(key)
    }),
  /** E16 */
  adminVoidPayment: (
    r: APIRequestContext,
    admin: TestAccount,
    orderId: string,
    paymentId: string,
    reason: string,
    key?: Key
  ) =>
    send<{ orderId: string; status: OrderStatus; cancelledBy: string; paymentStatus: string }>(
      r,
      'POST',
      `/api/admin/orders/${enc(orderId)}/payments/${enc(paymentId)}/void`,
      { account: admin, data: { reason }, idempotencyKey: k(key) }
    ),
  /** E17 */
  initiateModification: (
    r: APIRequestContext,
    a: TestAccount,
    orderId: string,
    body: InitiateModificationRequest,
    key?: Key
  ) =>
    send<InitiatedModification>(r, 'POST', `${o(orderId)}/modifications`, {
      account: a,
      data: body,
      idempotencyKey: k(key)
    }),
  /** E18 */
  listModifications: (r: APIRequestContext, a: TestAccount, orderId: string) =>
    send<ModificationSummary[]>(r, 'GET', `${o(orderId)}/modifications`, { account: a }),
  /** E19 */
  getModification: (r: APIRequestContext, a: TestAccount, orderId: string, modId: string) =>
    send<ModificationDetail>(r, 'GET', m(orderId, modId), { account: a }),
  /** E20 */
  quoteModification: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    modId: string,
    body: QuoteModificationRequest,
    key?: Key
  ) =>
    send<InitiatedModification>(r, 'POST', `${m(orderId, modId)}/quote`, {
      account: sitter,
      data: body,
      idempotencyKey: k(key)
    }),
  /** E21（OWNER 不需 reason） */
  rejectModification: (
    r: APIRequestContext,
    a: TestAccount,
    orderId: string,
    modId: string,
    reason?: string,
    key?: Key
  ) =>
    send<EndedModification>(r, 'POST', `${m(orderId, modId)}/reject`, {
      account: a,
      data: reason === undefined ? {} : { reason },
      idempotencyKey: k(key)
    }),
  /** E22 */
  withdrawModification: (
    r: APIRequestContext,
    a: TestAccount,
    orderId: string,
    modId: string,
    key?: Key
  ) =>
    send<EndedModification>(r, 'POST', `${m(orderId, modId)}/withdraw`, {
      account: a,
      idempotencyKey: k(key)
    }),
  /** E23 */
  acceptModification: (
    r: APIRequestContext,
    owner: TestAccount,
    orderId: string,
    modId: string,
    key?: Key
  ) =>
    send<AcceptedModification>(r, 'POST', `${m(orderId, modId)}/accept`, {
      account: owner,
      idempotencyKey: k(key)
    }),
  /** E24 */
  openPaymentDispute: (
    r: APIRequestContext,
    a: TestAccount,
    orderId: string,
    description: string,
    key?: Key
  ) =>
    send<DisputedResponse>(r, 'POST', `${o(orderId)}/payment-disputes`, {
      account: a,
      data: { description },
      idempotencyKey: k(key)
    }),
  /** E25 */
  completeOrder: (r: APIRequestContext, owner: TestAccount, orderId: string, key?: Key) =>
    send<CompletedResponse>(r, 'POST', `${o(orderId)}/complete`, {
      account: owner,
      idempotencyKey: k(key)
    }),
  /** E26 */
  openServiceDispute: (
    r: APIRequestContext,
    owner: TestAccount,
    orderId: string,
    description: string,
    key?: Key
  ) =>
    send<DisputedResponse>(r, 'POST', `${o(orderId)}/service-disputes`, {
      account: owner,
      data: { description },
      idempotencyKey: k(key)
    }),
  /** E27 */
  getAdminOrder: (r: APIRequestContext, admin: TestAccount, orderId: string) =>
    send<OrderDetail>(r, 'GET', `/api/admin/orders/${enc(orderId)}`, { account: admin }),
  /** E28 */
  listAdminTasks: (
    r: APIRequestContext,
    admin: TestAccount,
    params: { status?: string; type?: string; page?: number; size?: number } = {}
  ) => {
    const q = new URLSearchParams(
      Object.entries(params)
        .filter(([, val]) => val !== undefined)
        .map(([key, val]) => [key, String(val)])
    );
    return send<ApiPage<AdminTaskItem>>(r, 'GET', `/api/admin/tasks?${q}`, { account: admin });
  },
  /** E29 */
  adminMediate: (
    r: APIRequestContext,
    admin: TestAccount,
    orderId: string,
    body: MediationRequest,
    key?: Key
  ) =>
    send<{ orderId: string; status: OrderStatus; adjustmentPaymentIds: string[] }>(
      r,
      'POST',
      `/api/admin/orders/${enc(orderId)}/mediation`,
      { account: admin, data: body, idempotencyKey: k(key) }
    ),
  /** E30 */
  getSitterLedger: (r: APIRequestContext, sitter: TestAccount, month: string) =>
    send<Ledger>(r, 'GET', `/api/orders/sitter/ledger?month=${enc(month)}`, { account: sitter }),
  /** E32（不冪等、不帶 key） */
  previewModification: (
    r: APIRequestContext,
    a: TestAccount,
    orderId: string,
    body: PreviewModificationRequest
  ) =>
    send<ModificationPreview>(r, 'POST', `${o(orderId)}/modifications/preview`, {
      account: a,
      data: body
    }),
  /** E33 */
  previewModificationQuote: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    modId: string,
    body: QuoteModificationRequest
  ) =>
    send<ModificationPreview>(r, 'POST', `${m(orderId, modId)}/quote/preview`, {
      account: sitter,
      data: body
    })
};

/** E28 的 SD-ORDER 模組分頁上限（SD-GLOBAL-SPEC 分頁；超過回 400 VALIDATION_FAILED） */
export const ADMIN_TASK_PAGE_SIZE = 50;

/**
 * E28 翻頁找待辦：size 50，由第 0 頁翻到最後一頁（依 totalElements 計算），回傳第一筆符合 pred 者，
 * 找不到回 undefined。E28 依 created_at 由舊到新，正式站 OPEN 待辦多於一頁時新建的那筆在後面的頁，
 * 只看第 0 頁會找不到（肯定斷言逾時）或誤判不存在（否定斷言假陽性）。
 */
export async function findAdminTask(
  r: APIRequestContext,
  admin: TestAccount,
  params: { status?: string; type?: string },
  pred: (t: AdminTaskItem) => boolean
): Promise<AdminTaskItem | undefined> {
  let totalPages = 1;
  for (let page = 0; page < totalPages; page++) {
    const res = unwrap(
      await orderApi.listAdminTasks(r, admin, { ...params, page, size: ADMIN_TASK_PAGE_SIZE }),
      'E28'
    );
    const hit = res.content.find(pred);
    if (hit) return hit;
    totalPages = Math.ceil(res.totalElements / ADMIN_TASK_PAGE_SIZE);
  }
  return undefined;
}

/** SD-FULFILL F1–F19（函式名同 src/api/fulfillApi.ts） */
export const fulfillApi = {
  /** F1（物件 `{ orderId, orderStatus, visits }`） */
  listVisits: (r: APIRequestContext, a: TestAccount, orderId: string) =>
    send<VisitList>(r, 'GET', `${o(orderId)}/visits`, { account: a }),
  /** F2 */
  getVisit: (r: APIRequestContext, a: TestAccount, orderId: string, visitId: string) =>
    send<VisitDetail>(r, 'GET', v(orderId, visitId), { account: a }),
  /** F3 */
  startVisit: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    visitId: string,
    key?: Key
  ) =>
    send<{ visitId: string; status: string; startedAt: string; orderStatus: string }>(
      r,
      'POST',
      `${v(orderId, visitId)}/start`,
      { account: sitter, idempotencyKey: k(key) }
    ),
  /** F4 */
  completeVisit: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    visitId: string,
    key?: Key
  ) =>
    send<{
      visitId: string;
      status: string;
      completedAt: string;
      completionSource: string;
      careLogDeadlineAt?: string;
    }>(r, 'POST', `${v(orderId, visitId)}/complete`, { account: sitter, idempotencyKey: k(key) }),
  /** F5（name 傳非字串測 400 時用 unknown） */
  renameVisit: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    visitId: string,
    name: unknown
  ) =>
    send<{ visitId: string; name: string; customName?: string }>(
      r,
      'PUT',
      `${v(orderId, visitId)}/name`,
      { account: sitter, data: { name } }
    ),
  /** F6 */
  getSitterDashboard: (r: APIRequestContext, sitter: TestAccount) =>
    send<{ today: DashboardCard[]; overdue: DashboardCard[] }>(
      r,
      'GET',
      '/api/visits/sitter/dashboard',
      { account: sitter }
    ),
  /** F7 */
  getOwnerToday: (r: APIRequestContext, owner: TestAccount) =>
    send<{ today: DashboardCard[] }>(r, 'GET', '/api/visits/owner/today', { account: owner }),
  /** F8 */
  getChecklist: (r: APIRequestContext, a: TestAccount, orderId: string, visitId: string) =>
    send<{ visitId: string; items: ChecklistItem[] }>(
      r,
      'GET',
      `${v(orderId, visitId)}/checklist`,
      {
        account: a
      }
    ),
  /** F9 */
  addChecklistItem: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    visitId: string,
    title: string,
    key?: Key
  ) =>
    send<ChecklistItem>(r, 'POST', `${v(orderId, visitId)}/checklist/items`, {
      account: sitter,
      data: { title },
      idempotencyKey: k(key)
    }),
  /** F10 */
  deleteChecklistItem: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    visitId: string,
    itemId: string
  ) =>
    send<{ visitId: string; items: ChecklistItem[] }>(
      r,
      'DELETE',
      `${v(orderId, visitId)}/checklist/items/${enc(itemId)}`,
      { account: sitter }
    ),
  /** F11 */
  reorderChecklist: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    visitId: string,
    itemIds: unknown[]
  ) =>
    send<{ visitId: string; items: ChecklistItem[] }>(
      r,
      'PUT',
      `${v(orderId, visitId)}/checklist/order`,
      {
        account: sitter,
        data: { itemIds }
      }
    ),
  /** F12（checked 傳字串 "true" 測 400 時用 unknown） */
  checkChecklistItem: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    visitId: string,
    itemId: string,
    checked: unknown
  ) =>
    send<{ itemId: string; isCompleted: boolean; checkedAt?: string }>(
      r,
      'PUT',
      `${v(orderId, visitId)}/checklist/items/${enc(itemId)}/check`,
      { account: sitter, data: { checked } }
    ),
  /** F13 */
  getCareLog: (r: APIRequestContext, a: TestAccount, orderId: string, visitId: string) =>
    send<CareLogView>(r, 'GET', `${v(orderId, visitId)}/care-log`, { account: a }),
  /** F14 */
  saveCareLogDraft: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    visitId: string,
    text: string
  ) =>
    send<{ careLogId: string; status: string; text: string; updatedAt: string }>(
      r,
      'PUT',
      `${v(orderId, visitId)}/care-log/draft`,
      { account: sitter, data: { text } }
    ),
  /** F15 */
  submitCareLog: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    visitId: string,
    text: string,
    key?: Key
  ) =>
    send<{ careLogId: string; status: string; submittedAt: string }>(
      r,
      'POST',
      `${v(orderId, visitId)}/care-log/submit`,
      { account: sitter, data: { text }, idempotencyKey: k(key) }
    ),
  /** F16 */
  requestMediaUpload: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    visitId: string,
    body: MediaUploadRequest,
    key?: Key
  ) =>
    send<UploadSlot>(r, 'POST', `${v(orderId, visitId)}/care-log/media-uploads`, {
      account: sitter,
      data: body,
      idempotencyKey: k(key)
    }),
  /** F17 */
  getUploadTarget: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    visitId: string,
    uploadId: string
  ) =>
    send<UploadTarget>(
      r,
      'GET',
      `${v(orderId, visitId)}/care-log/media-uploads/${enc(uploadId)}/target`,
      { account: sitter }
    ),
  /** F18 */
  completeMediaUpload: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    visitId: string,
    uploadId: string
  ) =>
    send<MediaCreated>(
      r,
      'POST',
      `${v(orderId, visitId)}/care-log/media-uploads/${enc(uploadId)}/complete`,
      { account: sitter }
    ),
  /** F19 */
  deleteCareLogMedia: (
    r: APIRequestContext,
    sitter: TestAccount,
    orderId: string,
    visitId: string,
    mediaId: string
  ) =>
    send<{ mediaId: string; quota: CareLogQuota }>(
      r,
      'DELETE',
      `${v(orderId, visitId)}/care-log/media/${enc(mediaId)}`,
      { account: sitter }
    )
};

/** journeys/fixtures 內的圖檔（multipart / 直傳用） */
export function fixtureFile(name: string, mimeType = 'image/jpeg') {
  return { name, mimeType, buffer: fs.readFileSync(path.join(__dirname, 'fixtures', name)) };
}

export interface CareLogUploadResult {
  slot: ApiResult<UploadSlot>;
  target?: ApiResult<UploadTarget>;
  /** 直傳 PUT 的 HTTP 狀態（alreadyCompleted 時略過為 undefined；412 = 物件已存在，視為已上傳） */
  putStatus?: number;
  complete?: ApiResult<MediaCreated>;
}

/**
 * 以 API 走完日誌媒體三段式直傳（SD-FULFILL §9.3 步驟 3）：F16 → F17 →（alreadyCompleted 略過）PUT 簽名網址 → F18。
 * 任一步非 2xx 即停並回傳到該步為止的結果（spec 斷言錯誤碼）。宣告值預設取自實際檔案（sha256 / size）。
 * 給 UI 步驟的前置資料用；主線的上傳請走 UI（sitter-care-log 頁面）。
 */
export async function uploadCareLogMedia(
  request: APIRequestContext,
  sitter: TestAccount,
  orderId: string,
  visitId: string,
  opts: {
    fixture?: string;
    buffer?: Buffer;
    mediaType?: 'IMAGE' | 'VIDEO';
    contentType?: string;
    durationSeconds?: number;
    caption?: string;
    /** 覆寫宣告值（測宣告 / 實際不符） */
    declared?: Partial<MediaUploadRequest['file']>;
    key?: string;
  } = {}
): Promise<CareLogUploadResult> {
  const buffer = opts.buffer ?? fixtureFile(opts.fixture ?? 'report-photo.jpg').buffer;
  const contentType = opts.contentType ?? 'image/jpeg';
  const file: MediaUploadRequest['file'] = {
    mediaType: opts.mediaType ?? 'IMAGE',
    contentType,
    sizeBytes: buffer.length,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    ...(opts.durationSeconds !== undefined ? { durationSeconds: opts.durationSeconds } : {}),
    ...opts.declared
  };
  const slot = await fulfillApi.requestMediaUpload(
    request,
    sitter,
    orderId,
    visitId,
    { file, ...(opts.caption !== undefined ? { caption: opts.caption } : {}) },
    opts.key
  );
  if (!slot.ok) return { slot };
  const target = await fulfillApi.getUploadTarget(
    request,
    sitter,
    orderId,
    visitId,
    slot.body.uploadId
  );
  if (!target.ok) return { slot, target };
  let putStatus: number | undefined;
  if (!target.body.alreadyCompleted && target.body.uploadUrl) {
    const put = await request.fetch(target.body.uploadUrl, {
      method: 'PUT',
      headers: target.body.headers ?? {},
      data: buffer
    });
    putStatus = put.status();
    if (!put.ok() && putStatus !== 412) return { slot, target, putStatus };
  }
  const complete = await fulfillApi.completeMediaUpload(
    request,
    sitter,
    orderId,
    visitId,
    slot.body.uploadId
  );
  return { slot, target, putStatus, complete };
}

// ============================================================================
// 4. 組合前置
// ============================================================================

export interface JourneyParties {
  sitter: TestAccount;
  owner: TestAccount;
  /** sitter-setup 回的 key → planId */
  plans: Record<string, string>;
  questions: Record<string, string>;
  /** owner-setup 回的 key → petId */
  pets: Record<string, string>;
  /** E31 serverTime（Asia/Taipei 今天 = taipeiDate(serverTime)） */
  serverTime: string;
}

/**
 * 建立「可預約保母 + 飼主」兩個帳號（純 API）。預設值對齊 TS-JOURNEY-02 / 03 / 04 的帳號表：
 * 保母 PRO、訂閱 30 天、VERIFIED、公開、收款帳號 X、方案 p1（到府貓咪照護 $600 CAT）、Email 偏好開；
 * 飼主一隻貓 cat1（小橘）。TS 指定的值不同時用 overrides 覆寫（陣列整個取代，不合併）。
 */
export async function bootstrapParties(
  request: APIRequestContext,
  opts: {
    runId?: string;
    sitterAlias?: string;
    ownerAlias?: string;
    sitterName?: string;
    ownerName?: string;
    sitter?: Omit<SitterSetupInput, 'userId'>;
    owner?: Omit<OwnerSetupInput, 'userId'>;
  } = {}
): Promise<JourneyParties> {
  const runId = opts.runId ?? newRunId();
  const sitter = await provisionAndLogin(request, {
    alias: opts.sitterAlias ?? 'sitter',
    roles: ['SITTER'],
    displayName: opts.sitterName ?? '旅程保母',
    runId
  });
  const owner = await provisionAndLogin(request, {
    alias: opts.ownerAlias ?? 'owner',
    roles: ['OWNER'],
    displayName: opts.ownerName ?? '旅程飼主',
    runId
  });
  const setup = await sitterSetup(request, {
    userId: sitter.userId,
    tier: 'PRO',
    subscriptionExpiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
    suspended: false,
    kycStatus: 'VERIFIED',
    profileVisible: true,
    payoutAccount: DEFAULT_PAYOUT_ACCOUNT,
    plans: [{ key: 'p1', title: '到府貓咪照護', unitPrice: 600, petTypes: ['CAT'], active: true }],
    emailPreferences: { ORDER_AFFAIR: true },
    ...opts.sitter
  });
  const ownerSet = await ownerSetup(request, {
    userId: owner.userId,
    pets: [{ key: 'cat1', name: '小橘', type: 'CAT' }],
    emailPreferences: { ORDER_AFFAIR: true },
    ...opts.owner
  });
  const ctx = unwrap(
    await orderApi.getBookingContext(request, sitter.userId, owner),
    'E31 booking-context'
  );
  return {
    sitter,
    owner,
    plans: setup.plans,
    questions: setup.questions,
    pets: ownerSet.pets,
    serverTime: ctx.serverTime
  };
}

/** 伺服器的 Asia/Taipei 今天 + offset 天（`YYYY-MM-DD`），日期一律以 serverTime 為準 */
export const serverDate = (parties: Pick<JourneyParties, 'serverTime'>, offsetDays: number) =>
  addDaysYmd(taipeiDate(parties.serverTime), offsetDays);

export interface BootstrappedOrder {
  orderId: string;
  baseAmount: number;
  /** INITIAL payment（until ≥ PENDING_PAYMENT） */
  paymentId?: string;
  /** until = CONFIRMED 時被確認的 submission */
  submissionId?: string;
}

/**
 * 純 API 把訂單推到指定狀態（E1 → E6 → E11 → E14），每步後以 awaitOrderStatus 等跨身分讀取一致。
 * groups 省略 = 方案 plans.p1 × serverDate(+3) × 1 次 × 全部毛孩；expectedAmount 由 E31 單價算出。
 * 主線要走 UI 的步驟不要用這個；它是給「從某狀態開始」的分支 test 的前置。
 */
export async function bootstrapOrder(
  request: APIRequestContext,
  parties: JourneyParties,
  opts: {
    until: 'PENDING' | 'PENDING_PAYMENT' | 'CONFIRMED';
    groups?: CreateOrderRequest['groups'];
    answers?: CreateOrderRequest['answers'];
    quote?: Omit<QuoteRequest, 'expectedAmount'>;
    lastFive?: string;
  }
): Promise<BootstrappedOrder> {
  const { sitter, owner } = parties;
  const groups = opts.groups ?? [
    {
      planId: parties.plans.p1,
      dates: [serverDate(parties, 3)],
      dailyCount: 1,
      petIds: Object.values(parties.pets)
    }
  ];
  const ctx = unwrap(await orderApi.getBookingContext(request, sitter.userId, owner), 'E31');
  const price = new Map((ctx.plans ?? []).map((p) => [p.planId, p.unitPrice]));
  const expectedAmount = groups.reduce(
    (sum, g) => sum + (price.get(g.planId) ?? 0) * g.dates.length * g.dailyCount,
    0
  );
  const created = unwrap(
    await orderApi.createOrder(request, owner, {
      sitterId: sitter.userId,
      groups,
      ...(opts.answers ? { answers: opts.answers } : {}),
      expectedAmount
    }),
    'E1 createOrder'
  );
  const result: BootstrappedOrder = { orderId: created.orderId, baseAmount: created.baseAmount };
  await awaitOrderStatus(request, sitter, created.orderId, ['PENDING']);
  if (opts.until === 'PENDING') return result;

  const quoted = unwrap(
    await orderApi.quoteOrder(request, sitter, created.orderId, {
      expectedAmount: created.baseAmount,
      ...opts.quote
    }),
    'E6 quoteOrder'
  );
  result.paymentId = quoted.payment?.paymentId;
  await awaitOrderStatus(request, owner, created.orderId, ['PENDING_PAYMENT']);
  if (opts.until === 'PENDING_PAYMENT') return result;

  const paymentId = result.paymentId ?? '';
  const submitted = unwrap(
    await orderApi.submitPaymentProof(request, owner, created.orderId, paymentId, {
      lastFive: opts.lastFive ?? '12345'
    }),
    'E11 submitPaymentProof'
  );
  result.submissionId = submitted.submissionId;
  unwrap(
    await orderApi.verifyPayment(
      request,
      sitter,
      created.orderId,
      paymentId,
      submitted.submissionId
    ),
    'E14 verifyPayment'
  );
  await awaitOrderStatus(request, owner, created.orderId, ['CONFIRMED']);
  return result;
}

// ============================================================================
// 5. 輪詢
// ============================================================================

/**
 * 通用輪詢：重複執行 fn() 直到 predicate 成立或逾時。
 * 正式環境（Cloud Run 多實例 + Supabase 連線池）上「不同身分 / session 幾乎同時讀寫同一筆資料」有幾秒不一致視窗
 * （訂單列表、照護記事本都實測踩過），跨身分讀寫一律用 poll，不要立即斷言。
 */
export async function pollUntil<T>(
  fn: () => Promise<T>,
  predicate: (value: T) => boolean,
  timeoutMs = 15000,
  intervalMs = 500
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T;
  do {
    last = await fn();
    if (predicate(last)) return last;
    await delay(intervalMs);
  } while (Date.now() < deadline);
  throw new Error(`pollUntil timed out after ${timeoutMs}ms, last value=${JSON.stringify(last)}`);
}

/** 輪詢 E2 直到 status 進入期望集合（以 account 的身分讀；ADMIN 請用 E27 自行 poll） */
export async function awaitOrderStatus(
  request: APIRequestContext,
  account: TestAccount,
  orderId: string,
  expectedStatuses: OrderStatus[],
  timeoutMs = 15000
): Promise<OrderDetail> {
  const res = await pollUntil(
    () => orderApi.getOrderDetail(request, account, orderId),
    (r) => r.ok && expectedStatuses.includes(r.body.status),
    timeoutMs
  );
  return res.body;
}

/** 輪詢 inspect 直到 predicate 成立（通知是 AFTER_COMMIT 寫入、排程結果跨實例，都要 poll） */
export function awaitInspect(
  request: APIRequestContext,
  orderId: string,
  predicate: (inspection: OrderInspection) => boolean,
  timeoutMs = 15000
): Promise<OrderInspection> {
  return pollUntil(() => inspectOrder(request, orderId), predicate, timeoutMs);
}

/** 站內通知列表項（GET /api/notifications，舊包裝格式 `{ data: { content } }`，SD-NOTIFY 未重建） */
export interface NotificationItem {
  id: string;
  title: string;
  content: string;
  category: string;
  type?: string;
  isRead: boolean;
  createdAt: string;
  linkUrl: string;
  roleTarget: string;
}

interface AwaitNotificationOptions {
  /** 新通知以 type 比對（SD-ORDER §7.2 類型代碼）；舊通知只有 category */
  type?: string;
  category?: string;
  role?: 'OWNER' | 'SITTER';
  predicate?: (notification: NotificationItem) => boolean;
  timeoutMs?: number;
}

/** 輪詢收件者自己的站內通知列表，直到出現符合條件的一則（核對標題 / 內文 / 連結用） */
export async function awaitNotification(
  request: APIRequestContext,
  account: TestAccount,
  options: AwaitNotificationOptions
): Promise<NotificationItem> {
  const query = options.role ? `?page=0&size=50&role=${options.role}` : '?page=0&size=50';
  const match = (n: NotificationItem) =>
    (!options.type || n.type === options.type) &&
    (!options.category || n.category === options.category) &&
    (!options.predicate || options.predicate(n));
  const found = await pollUntil(
    async () => {
      const res = await request.get(`/api/notifications${query}`, { headers: apiAuthed(account) });
      if (!res.ok()) return undefined;
      const body = (await res.json()) as { data?: { content?: NotificationItem[] } };
      return (body.data?.content ?? []).find(match);
    },
    (n) => n !== undefined,
    options.timeoutMs ?? 15000,
    1000
  );
  return found as NotificationItem;
}

// ============================================================================
// 6. 瀏覽器端觀測
// ============================================================================

export interface TrackedCall {
  method: string;
  path: string;
  query: Record<string, string>;
  /** JSON request body（multipart / 無 body 為 undefined） */
  requestBody: unknown;
  idempotencyKey: string | undefined;
  hasAuthorization: boolean;
  status: number;
  /** 回應 JSON（非同步填入；斷言前請先 expect.poll 等 calls 長度） */
  responseBody?: unknown;
}

/**
 * 記錄頁面實際發出的 API（method + pathname 完全相符或 RegExp），含 Idempotency-Key 與回應。
 * 用途：「頁面發出的 E6 恰 1 次、key ≠ 先前 API 用過的 K1」「body 不帶 ownerId」「回應 200 且 status=…」。
 */
export function trackApiCalls(
  page: Page,
  method: string,
  pathMatcher: string | RegExp
): TrackedCall[] {
  const calls: TrackedCall[] = [];
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== method.toUpperCase()) return;
    const url = new URL(res.url());
    const hit =
      typeof pathMatcher === 'string'
        ? url.pathname === pathMatcher
        : pathMatcher.test(url.pathname);
    if (!hit) return;
    const headers = req.headers();
    let requestBody: unknown;
    try {
      requestBody = (headers['content-type'] ?? '').includes('application/json')
        ? req.postDataJSON()
        : undefined;
    } catch {
      requestBody = undefined;
    }
    const call: TrackedCall = {
      method: req.method(),
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      requestBody,
      idempotencyKey: headers['idempotency-key'],
      hasAuthorization: !!headers['authorization'],
      status: res.status()
    };
    calls.push(call);
    call.responseBody = await res.json().catch(() => undefined);
  });
  return calls;
}

/** 恰好一次、狀態碼符合，回傳該次呼叫（給 apiStep 當證據） */
export async function expectSingleCall(
  calls: TrackedCall[],
  label: string,
  expectedStatus: number
): Promise<TrackedCall> {
  await expect.poll(() => calls.length, { message: `${label} 應發出請求` }).toBeGreaterThan(0);
  expect(calls, `${label} 應恰好呼叫一次`).toHaveLength(1);
  expect(calls[0].status, `${label} 回應狀態`).toBe(expectedStatus);
  return calls[0];
}

export interface AnonymousTracker {
  /** POST /api/auth/login 次數（舊欄位名，TS-JOURNEY-01 / 05 沿用） */
  count: number;
  refreshCount: number;
  /** 本頁發出的 /api 請求（`METHOD /path`） */
  apiCalls: string[];
  /** 其中帶了 Authorization 的 */
  authorizedApiCalls: string[];
}

/**
 * C1 迴歸（X2）：匿名頁面不得在背景登入 / 換發，公開 API 不得帶 Authorization。
 * 匿名預約頁打 E31（`/api/sitters/{id}/booking-context`）、公開檔案頁打 `/api/sitter/profile/{id}`。
 */
export function trackLoginRequests(page: Page): AnonymousTracker {
  const tracker: AnonymousTracker = {
    count: 0,
    refreshCount: 0,
    apiCalls: [],
    authorizedApiCalls: []
  };
  page.on('request', (req) => {
    const pathname = new URL(req.url()).pathname;
    if (!pathname.startsWith('/api/')) return;
    if (req.method() === 'POST' && pathname === '/api/auth/login') tracker.count++;
    if (pathname === '/api/auth/refresh') tracker.refreshCount++;
    const what = `${req.method()} ${pathname}`;
    tracker.apiCalls.push(what);
    if (req.headers()['authorization']) tracker.authorizedApiCalls.push(what);
  });
  return tracker;
}

/** 匿名頁渲染完成後呼叫：沒登入、沒換發、有打公開 API 且都沒帶 token、瀏覽器內沒有 token */
export async function expectStillAnonymous(page: Page, tracker: AnonymousTracker) {
  expect(tracker.count, '匿名頁不應送出登入').toBe(0);
  expect(tracker.refreshCount, '匿名頁不應換發 token').toBe(0);
  expect(tracker.apiCalls.length, '匿名頁應有打公開 API').toBeGreaterThan(0);
  expect(tracker.authorizedApiCalls, '公開 API 不應帶 Authorization').toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('accessToken'))).toBeNull();
}

/**
 * 匿名送出預約後暫存的草稿（SD-ORDER §9.1、utils/bookingDraft.ts：sessionStorage `booking-draft:{sitterId}`，
 * 只存 planId / dates / dailyCount）。登入回到預約頁還原後即清除（再讀應為 null）。
 */
export async function readBookingDraft(
  page: Page,
  sitterId: string
): Promise<{ planId: string; dates: string[]; dailyCount: number }[] | null> {
  const raw = await page.evaluate(
    (key) => sessionStorage.getItem(key),
    `booking-draft:${sitterId}`
  );
  return raw
    ? (JSON.parse(raw) as { planId: string; dates: string[]; dailyCount: number }[])
    : null;
}

/** 匿名送出後應停在 `/login?redirect=/booking/{sitterId}`（redirect 經 getSafeRedirectTarget） */
export async function expectLoginRedirectToBooking(page: Page, sitterId: string) {
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === '/login' &&
      url.searchParams.get('redirect') === `/booking/${encodeURIComponent(sitterId)}`
  );
  await expect(page.getByTestId('login-email-input')).toBeVisible();
}

/** 證據用：只留 path 與不敏感的 X-Goog-Algorithm / X-Goog-Date / X-Goog-Expires，簽名與 Credential 一律遮蔽 */
function redactSignedUrl(src: string) {
  const url = new URL(src);
  const keep = ['X-Goog-Algorithm', 'X-Goog-Date', 'X-Goog-Expires'];
  const query: Record<string, string> = {};
  for (const [key, val] of url.searchParams) query[key] = keep.includes(key) ? val : '***';
  return { origin: url.origin, path: url.pathname, query };
}

/** testid 可能掛在 <img> 本身或外層容器（例 PaymentSection 的 submission-history-image-{id} 是 div） */
async function resolveImg(target: Locator): Promise<Locator> {
  const tag = await target.evaluate((el) => el.tagName);
  return tag === 'IMG' ? target : target.locator('img').first();
}

/**
 * 私有 GCS 物件的 <img>：src 必須是 V4 簽名網址（storage.googleapis.com + X-Goog-Signature、路徑符合
 * objectPath），圖片真的載入成功（naturalWidth > 0），且同一物件不帶簽名打要 403（證明物件私有）。
 * 結果（遮簽名）以 apiStep 留證據。
 */
export async function expectSignedGcsImage(target: Locator, objectPath: RegExp, label: string) {
  const img = await resolveImg(target);
  await expect(img).toHaveAttribute(
    'src',
    /^https:\/\/storage\.googleapis\.com\/[^?]+\?.*X-Goog-Signature=/
  );
  const src = (await img.getAttribute('src')) ?? '';
  expect(new URL(src).pathname, `${label}：物件路徑`).toMatch(objectPath);
  await expect
    .poll(() =>
      img.evaluate(
        (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0
      )
    )
    .toBe(true);
  // 物件此刻剛載入成功，必定存在，所以 403 只能代表「無權限」，不會是物件已被清掉
  return apiStep(label, async () => {
    const unsignedUrl = src.split('?')[0];
    const unsigned = await img.page().request.get(unsignedUrl);
    expect(unsigned.status(), `不帶簽名打 ${unsignedUrl} 應被拒絕`).toBe(403);
    return {
      signedSrc: redactSignedUrl(src),
      imageLoaded: true,
      unsignedRequest: { path: new URL(unsignedUrl).pathname, status: unsigned.status() }
    };
  });
}

/** 付款 / 退款憑證（PRD-007、E13）：`submission-history-image-{submissionId}`，物件在 `payment-proofs/` 下 */
export function expectSignedPaymentProof(
  scope: Locator | Page,
  submissionId: string,
  label = '憑證預覽為私有物件簽名網址'
) {
  return expectSignedGcsImage(
    scope.getByTestId(`submission-history-image-${submissionId}`),
    /\/payment-proofs\/\d{4}-\d{2}-\d{2}\/[^/]+\/[^/]+\/[^/]+$/,
    label
  );
}

/** 日誌媒體（F13 MediaItem.url）：物件鍵 `{planTier}/{date}/{orderId}/{uploadId}.{ext}`（SD-FULFILL §4.4） */
export function expectSignedCareLogMedia(
  target: Locator,
  orderId: string,
  label = '日誌照片為私有物件簽名網址'
) {
  return expectSignedGcsImage(
    target,
    new RegExp(`/(free|basic|pro|ultimate)/\\d{4}-\\d{2}-\\d{2}/${orderId}/[^/]+$`),
    label
  );
}

// ============================================================================
// 7. journey 共用小工具（TS-JOURNEY-02 / 03 / 04 改寫時新增）
// ============================================================================

/** 畫面金額（SD-FRONTEND-SPEC §6.4.1）：`$ 1,800`（`$` 後為 U+00A0），負數 `-$ 800` */
export const money = (n: number): string =>
  `${n < 0 ? '-' : ''}$\u00A0${Math.abs(n).toLocaleString('en-US')}`;

/** TS 記號 TPE(x)：ISO instant → Asia/Taipei `YYYY-MM-DD HH:mm` */
export function tpe(iso: string): string {
  const d = new Date(Date.parse(iso) + 8 * 3600_000).toISOString();
  return `${d.slice(0, 10)} ${d.slice(11, 16)}`;
}

/** `YYYY-MM-DD` 當天 00:00 Asia/Taipei 的 epoch ms */
export const taipeiMidnightMs = (ymd: string): number => Date.parse(`${ymd}T00:00:00+08:00`);

/**
 * 跨日防護（TS-JOURNEY-02 §0.2 / 03 §1.4 / 04 §5-1）：serverTime 換算台北時間落在 23:50–00:10 時跳過本 test，
 * 避免 D0 在執行中跨日。正式站無法注入時鐘，且等待 20 分鐘超出 test timeout，故以 runtime skip 註記。
 */
export function guardTaipeiMidnight(serverTime: string) {
  const hhmm = tpe(serverTime).slice(11);
  test.skip(
    hhmm >= '23:50' || hhmm < '00:10',
    `serverTime 台北 ${hhmm} 落在 23:50–00:10 跨日窗，D0 可能於執行中跨日（TS §0 跨日避開）`
  );
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/**
 * spec 自產測試圖（TS-JOURNEY-02 §1.2「帶正確 magic bytes 的 PNG，不放 repo」）：RGB 雜訊圖，
 * 雜訊幾乎無法壓縮，檔案大小 ≈ width × height × 3（260² ≈ 200 KB、410² ≈ 500 KB）。
 */
export function makeNoisePng(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  const raw = randomBytes((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) raw[y * (width * 3 + 1)] = 0; // filter: none
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

/** multipart / setInputFiles 用的 PNG（預設約 200 KB） */
export const pngUpload = (name = 'proof.png', side = 260) => ({
  name,
  mimeType: 'image/png',
  buffer: makeNoisePng(side, side)
});

/** 開一個新的瀏覽器 context 並以 account 的 token 登入（多角色同時操作用） */
export async function openBrowserAs(browser: Browser, account: TestAccount): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await setBrowserAuth(page, account);
  return page;
}

/** 記錄整頁導覽（document request）次數：斷言「不整頁 reload」用 */
export function trackDocumentNavigations(page: Page): { count: number } {
  const counter = { count: 0 };
  page.on('request', (req) => {
    if (req.isNavigationRequest() && req.resourceType() === 'document') counter.count++;
  });
  return counter;
}

export interface LogTransition {
  entity: string;
  id: string;
  from?: string | null;
  to: string;
}

/** order_logs payload.transitions（OrderLogWriter.transition：`{ entity, id, from, to }`） */
export const transitionsOf = (log: InspectOrderLog | undefined): LogTransition[] =>
  ((log?.payload?.transitions as LogTransition[] | undefined) ?? []).slice();

/** 某 log 內符合 entity / from / to 的 transition 筆數 */
export const countTransitions = (
  log: InspectOrderLog | undefined,
  entity: string,
  from: string | null,
  to: string
) =>
  transitionsOf(log).filter((t) => t.entity === entity && (t.from ?? null) === from && t.to === to)
    .length;

/**
 * 「Email 應寄」（TS-JOURNEY-02 §0.2、03 [EMAIL]、04 斷言來源）：等通知寫入（AFTER_COMMIT）→ 觸發 C11 `?orderId=` →
 * 輪詢 inspect 直到指定 type 的通知全部 `emailStatus=SUPPRESSED_TEST`。回傳最後一次 inspect。
 */
export async function awaitEmailSuppressed(
  request: APIRequestContext,
  orderId: string,
  types: string[]
): Promise<OrderInspection> {
  await awaitInspect(request, orderId, (i) =>
    types.every((t) => i.notifications.some((n) => n.type === t))
  );
  unwrap(await runCron(request, 'C11', orderId), 'C11 email-dispatch');
  return awaitInspect(request, orderId, (i) =>
    i.notifications
      .filter((n) => types.includes(n.type ?? ''))
      .every((n) => n.emailStatus === 'SUPPRESSED_TEST')
  );
}

/**
 * TS-JOURNEY-03 §1.4 `SHIFT-WINDOW(order, Δ)`：讀 inspect `completionBasisAt` 與 E2 `serverTime`，以 SHIFT-BASIS
 * 平移使 `completionBasisAt + 48h = serverTime + Δ 分`。必須在該訂單最後一次 F4 / FC1 / FT2 之後呼叫。
 */
export async function shiftDisputeWindow(
  request: APIRequestContext,
  account: TestAccount,
  orderId: string,
  deltaMinutes: number
): Promise<{ minutes: number; completionBasisAt: string; serverTime: string }> {
  const ins = await inspectOrder(request, orderId);
  if (!ins.completionBasisAt) throw new Error(`訂單 ${orderId} 尚無 completionBasisAt`);
  const serverTime = unwrap(await orderApi.getOrderDetail(request, account, orderId)).serverTime;
  const windowEnd = Date.parse(ins.completionBasisAt) + 48 * 3600_000;
  const target = Date.parse(serverTime) + deltaMinutes * 60_000;
  const minutes = Math.round((target - windowEnd) / 60_000);
  unwrap(
    await shiftOrderTime(request, orderId, { target: 'COMPLETION_BASIS_AT', minutes }),
    'shift-time COMPLETION_BASIS_AT'
  );
  return { minutes, completionBasisAt: ins.completionBasisAt, serverTime };
}

/** 收件者自己的站內通知列表（現行 GET /api/notifications?role=，SD-NOTIFY 未重建） */
export async function listMyNotifications(
  request: APIRequestContext,
  account: TestAccount,
  role: 'OWNER' | 'SITTER'
): Promise<NotificationItem[]> {
  const res = await request.get(`/api/notifications?page=0&size=50&role=${role}`, {
    headers: apiAuthed(account)
  });
  if (!res.ok()) throw new Error(`notifications ${res.status()}: ${await res.text()}`);
  const body = (await res.json()) as { data?: { content?: NotificationItem[] } };
  return body.data?.content ?? [];
}
