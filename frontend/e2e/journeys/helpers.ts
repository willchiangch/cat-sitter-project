import fs from 'fs';
import path from 'path';
import { createHash, randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, APIResponse, Browser, Locator, Page } from '@playwright/test';
import type { ApiErrorBody } from '../../src/api/apiError';
import { withRedactedErrors } from '../support/redact';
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
import type {
  AdminKycSitterDetail,
  KycPage,
  KycStatus,
  KycSubmitResult,
  KycTransitionResult,
  PendingKycItem,
  SitterKycMe,
  SitterKycSummary
} from '../../src/api/kycApi';
import type {
  ForbiddenKeyword,
  ForbiddenKeywordPage,
  ProfileVisibility,
  PublicSitterProfile,
  SelfProfileView,
  ServiceAreaCatalog
} from '../../src/api/publicProfileApi';
import { apiStep } from '../support/evidence';
import { type FilePart, kycFixture, makeNoisePng } from '../support/imageFixtures';
import { addDaysYmd, taipeiDate } from '../support/orderFixtures';

export { makeNoisePng, kycFixture, profileFixture, sha256 } from '../support/imageFixtures';
export type { FilePart, KycFixtureName, ProfileFixtureName } from '../support/imageFixtures';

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
async function sendWithInfraRetry(rawSend: () => Promise<APIResponse>): Promise<APIResponse> {
  // Playwright 請求逾時 / 連線失敗的錯誤訊息 call log 會列出 X-Internal-Secret、Authorization 標頭值，
  // 錯誤離開 helper 前先遮蔽（e2e-cycle 20261217 安全警示，redact.ts）
  const send = () => withRedactedErrors(rawSend);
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

/** provision + login（ADMIN 優先為 currentRole，其次 roles[0]） */
export async function provisionAndLogin(
  request: APIRequestContext,
  opts: ProvisionOptions
): Promise<TestAccount> {
  const created = await provisionAccount(request, opts);
  const primary: AccountRole = opts.roles.includes('ADMIN') ? 'ADMIN' : opts.roles[0];
  return login(request, created.email, created.password, {
    userId: created.userId,
    displayName: opts.displayName,
    role: primary
  });
}

/**
 * 解 access token（JWT）payload 的 `role` claim，不驗簽、不印 token 本身；解不出來回 null。
 * 證據 / 失敗訊息需要「這顆 token 到底簽成什麼角色」時用（e2e-cycle 20261217 F1）。
 */
export function tokenRoleClaim(accessToken: string | undefined): string | null {
  try {
    const payload = (accessToken ?? '').split('.')[1];
    if (!payload) return null;
    const claim = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))?.role;
    return typeof claim === 'string' ? claim : null;
  } catch {
    return null;
  }
}

/**
 * `POST /api/auth/switch-role`：雙角色帳號取得另一個 currentRole 的 token（SD-ORDER G4a 測試用）。
 * 後端只收 `CLIENT` / `SITTER`（AuthService.switchRole），簽出的 token role claim 必須是 OWNER / SITTER（SD-001 §API 1）。
 * TestAccount.role 直接取自 token claim，不自行改寫：過去這裡把 CLIENT 一律寫成 OWNER，蓋掉了後端
 * 簽出 `role=CLIENT`（飼主 API 全部 403 ROLE_MISMATCH）的真實 bug（e2e-cycle 20261217 F1）。
 * claim 與目標不符直接丟錯，錯誤訊息帶 claim，不帶 token。
 */
export async function switchRole(
  request: APIRequestContext,
  account: TestAccount,
  targetRole: 'CLIENT' | 'SITTER'
): Promise<TestAccount> {
  const res = await request.post('/api/auth/switch-role', {
    headers: apiAuthed(account),
    data: { targetRole }
  });
  if (!res.ok()) throw new Error(`switch-role ${res.status()}: ${await res.text()}`);
  const body = (await res.json()) as AuthBody;
  const claim = tokenRoleClaim(body.accessToken);
  const expected: AccountRole = targetRole === 'CLIENT' ? 'OWNER' : 'SITTER';
  if (claim !== expected) {
    throw new Error(
      `switch-role ${targetRole} 簽出的 token role claim=${claim ?? '(無法解析)'}，預期 ${expected}`
    );
  }
  return {
    ...account,
    role: claim,
    accessToken: body.accessToken,
    refreshToken: body.refreshToken ?? account.refreshToken
  };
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
  /** true = SUSPENDED（原因固定「E2E 測試停權」）；false 且未帶 kycStatus = VERIFIED（SD-TRUST §6.4） */
  suspended?: boolean;
  /** 只寫 kyc_standings，不建紀錄（PENDING_REVIEW / REJECTED 無 latestRecord，SD-TRUST 決策 13） */
  kycStatus?: 'UNVERIFIED' | 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED';
  /** true 時名稱未儲存者以 publicDisplayName 或帳號名稱補上再設 PUBLIC；false = HIDDEN（SD-SUPPLY §10.2） */
  profileVisible?: boolean;
  /** 直接寫公開顯示名稱（不做敏感詞檢查，SD-SUPPLY §10.2） */
  publicDisplayName?: string;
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
  const res = await withRedactedErrors(() =>
    request.get(`/api/internal/test-data/orders/${encodeURIComponent(orderId)}/inspect`, {
      headers: internalHeaders()
    })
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
  /** 原始回應 body 字串（「原始 body 字串不含…」類斷言用） */
  raw: string;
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
  /** 單次請求逾時（ms）；未給時 multipart 用 120s，其餘吃 actionTimeout 30s。已知較慢的呼叫才放寬 */
  timeout?: number;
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
  // 錯誤（逾時等）的 call log 含標頭值，離開前遮蔽（redact.ts）
  const res = await withRedactedErrors(() =>
    request.fetch(url, {
      method,
      headers,
      // multipart 可能是 20 MB 以上的大檔（KY-12），上傳時間不能受 actionTimeout 限制
      ...(opts.multipart ? { multipart: opts.multipart } : {}),
      ...(opts.timeout || opts.multipart ? { timeout: opts.timeout ?? 120_000 } : {}),
      ...(opts.data !== undefined ? { data: opts.data } : {})
    })
  );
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
    idempotencyKey: key,
    raw: text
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
  /** 送單時的原預約首末日（groups[].dates 最早 / 最晚；PRD-009 BR-27 無有效行程時的服務期間） */
  booked: { first: string; last: string };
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
  const allDates = groups.flatMap((g) => g.dates).sort();
  const result: BootstrappedOrder = {
    orderId: created.orderId,
    baseAmount: created.baseAmount,
    booked: { first: allDates[0], last: allDates[allDates.length - 1] }
  };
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

/** NT1 收件角色（DB `role_target`；後端只收 OWNER / SITTER） */
export type NotificationRecipientRole = 'OWNER' | 'SITTER';

/**
 * NT1 `GET /api/internal/test-data/notifications` 的一列（SD-NOTIFY §6.6；null 欄位不輸出）。
 * `id` 為 `notificationId` 的別名、`linkPath` 缺欄時補空字串（呼叫端沿用 `n.id`、`n.linkPath.includes(...)`）。
 */
export interface NotificationItem {
  id: string;
  notificationId: string;
  type: string;
  category: string;
  recipientRole: NotificationRecipientRole;
  subjectUserId?: string;
  relatedOrderId?: string;
  mandatory: boolean;
  title: string;
  content: string;
  linkPath: string;
  isRead: boolean;
  readAt?: string;
  emailStatus: string;
  emailAttempts: number;
  emailNextAttemptAt?: string;
  emailLastError?: string;
  createdAt: string;
}

interface AwaitNotificationOptions {
  /** 通知類型（SD-NOTIFY §7.1 N-xx 的 type） */
  type?: string;
  category?: string;
  /** 收件角色（NT1 `recipientRole`）；省略 = 該帳號兩種角色的通知都查 */
  role?: NotificationRecipientRole;
  predicate?: (notification: NotificationItem) => boolean;
  timeoutMs?: number;
}

/** 輪詢收件者的站內通知（NT1），直到出現符合條件的一則（核對標題 / 內文 / 連結用） */
export async function awaitNotification(
  request: APIRequestContext,
  account: TestAccount,
  options: AwaitNotificationOptions
): Promise<NotificationItem> {
  const match = (n: NotificationItem) =>
    (!options.category || n.category === options.category) &&
    (!options.predicate || options.predicate(n));
  const found = await pollUntil(
    async () => {
      const res = await notifyTestApi.list(request, account.userId, {
        recipientRole: options.role,
        type: options.type,
        size: 50
      });
      return res.ok ? res.body.content.find(match) : undefined;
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
 * 匿名預約頁打 E31（`/api/sitters/{id}/booking-context`）與 SP5（`/api/sitters/{id}/profile`，SD-SUPPLY）。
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

/** 收件者自己的站內通知列表（NT1 `recipientUserId` + `recipientRole`，第 0 頁 50 筆） */
export async function listMyNotifications(
  request: APIRequestContext,
  account: TestAccount,
  role: NotificationRecipientRole
): Promise<NotificationItem[]> {
  const res = await notifyTestApi.list(request, account.userId, { recipientRole: role, size: 50 });
  return unwrap(res, `NT1 ${role}`).content;
}

/** 收件者自己的站內通知總數（NT1 `totalElements`，TS-014 §0.1 計數基準、TS-017 / TS-JOURNEY-05 `NCOUNT(U)`） */
export async function countMyNotifications(
  request: APIRequestContext,
  account: TestAccount,
  role: NotificationRecipientRole
): Promise<number> {
  const res = await notifyTestApi.list(request, account.userId, { recipientRole: role, size: 1 });
  return unwrap(res, `NT1 ${role}`).totalElements;
}

/**
 * 「步驟前後新增的通知」：以通知 id 比對快照（NT1 第 0 頁 50 筆，測試帳號通知遠少於 50 則），
 * 輪詢到新增數 ≥ expectAtLeast（通知於交易內 enqueue，但跨實例讀取有不一致視窗）。
 */
export async function newNotificationsSince(
  request: APIRequestContext,
  account: TestAccount,
  role: NotificationRecipientRole,
  beforeIds: string[],
  expectAtLeast = 0
): Promise<NotificationItem[]> {
  const fresh = async () =>
    (await listMyNotifications(request, account, role)).filter((n) => !beforeIds.includes(n.id));
  if (expectAtLeast === 0) return fresh();
  return pollUntil(fresh, (list) => list.length >= expectAtLeast);
}

export const notificationIds = async (
  request: APIRequestContext,
  account: TestAccount,
  role: NotificationRecipientRole
): Promise<string[]> => (await listMyNotifications(request, account, role)).map((n) => n.id);

// ============================================================================
// 7a. SD-NOTIFY（NA1–NA8、NT1–NT3、NC1 / NC2；TS-014 §0）
// ============================================================================

/** NT1 原始回應列（`notificationId`，`linkPath` 可能缺欄） */
type RawNotificationRow = Omit<NotificationItem, 'id' | 'linkPath'> & { linkPath?: string };

export interface NotificationPage<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
}

const toNotificationItem = (row: RawNotificationRow): NotificationItem => ({
  ...row,
  id: row.notificationId,
  linkPath: row.linkPath ?? ''
});

const qs = (params: Record<string, string | number | undefined>): string => {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== '');
  return entries.length ? `?${entries.map(([k, v]) => `${k}=${enc(String(v))}`).join('&')}` : '';
};

/** NT2 body（SD-NOTIFY §6.6；`subjectUserId` 省略 / null = 平台通知） */
export interface SeedNotificationInput {
  recipientUserId: string;
  recipientRole: NotificationRecipientRole;
  subjectUserId?: string | null;
  type: string;
  params?: Record<string, string>;
  relatedOrderId?: string;
  linkPath: string;
  /** 1–150，預設 1 */
  count?: number;
  /** ISO instant；TS-014 §0.1 一律用 E31 `serverTime` 推算的相對時間 */
  createdAt?: string;
  isRead?: boolean;
}

/** 內部端點的 secret 狀態：負向測試（ND-05）用 `missing` / `wrong`，其餘一律 `valid` */
export type InternalSecretMode = 'valid' | 'missing' | 'wrong';

const secretOpts = (
  mode: InternalSecretMode = 'valid'
): Pick<SendOptions, 'internal' | 'headers'> =>
  mode === 'valid'
    ? { internal: true }
    : mode === 'wrong'
      ? { headers: { 'X-Internal-Secret': 'e2e-wrong-secret' } }
      : {};

/**
 * NT1–NT3（SD-NOTIFY §6.6；帶 `X-Internal-Secret`、只接受 `@e2e-journey.test` 帳號，否則 404；不丟錯）。
 * TS-014 所有「DB 僅 n 筆」「狀態為 X」的斷言都以 NT1 查（§0.3）。
 */
export const notifyTestApi = {
  /** NT1：依 `created_at DESC, id DESC`；`size` 上限 100 */
  list: async (
    r: APIRequestContext,
    recipientUserId: string,
    opts: {
      recipientRole?: NotificationRecipientRole;
      type?: string;
      page?: number;
      size?: number;
    } = {}
  ): Promise<ApiResult<NotificationPage<NotificationItem>>> => {
    const res = await send<NotificationPage<RawNotificationRow>>(
      r,
      'GET',
      `/api/internal/test-data/notifications${qs({
        recipientUserId,
        recipientRole: opts.recipientRole,
        type: opts.type,
        page: opts.page ?? 0,
        size: opts.size ?? 50
      })}`,
      { internal: true }
    );
    if (!res.ok) return res as unknown as ApiResult<NotificationPage<NotificationItem>>;
    return { ...res, body: { ...res.body, content: res.body.content.map(toNotificationItem) } };
  },
  /**
   * NT2：經真實 `enqueue` 造通知，回 `{ notificationIds }`。
   * SD-NOTIFY §6.6 規定同一交易內逐筆 enqueue，正式站約 280ms/筆：NF-21 的 120 則約 34s，
   * 超過預設 30s（e2e-cycle 20261217 F2，伺服器端其實都 200 完成），count > 20 放寬到 90s
   */
  seed: (r: APIRequestContext, body: SeedNotificationInput) =>
    send<{ notificationIds: string[] }>(r, 'POST', '/api/internal/test-data/notifications', {
      internal: true,
      data: body,
      timeout: (body.count ?? 1) > 20 ? 90_000 : undefined
    }),
  /** NT3：平移 `created_at`（負值 = 提前） */
  shiftTime: (r: APIRequestContext, notificationId: string, minutes: number) =>
    send<{ notificationId: string }>(
      r,
      'POST',
      `/api/internal/test-data/notifications/${enc(notificationId)}/shift-time`,
      { internal: true, data: { minutes } }
    )
};

/** TS-014 §1.3 `SEED(...)`：NT2 成功取 id 清單（前置用，失敗丟錯） */
export async function seedNotifications(
  request: APIRequestContext,
  body: SeedNotificationInput
): Promise<string[]> {
  return unwrap(await notifyTestApi.seed(request, body), `NT2 ${body.type}`).notificationIds;
}

/** NT1 讀單則（以 id 在第 0 頁 100 筆內找；測試帳號通知遠少於 100 則） */
export async function findTestNotification(
  request: APIRequestContext,
  recipientUserId: string,
  notificationId: string,
  recipientRole?: NotificationRecipientRole
): Promise<NotificationItem | undefined> {
  const res = await notifyTestApi.list(request, recipientUserId, { recipientRole, size: 100 });
  return unwrap(res, 'NT1').content.find((n) => n.id === notificationId);
}

/**
 * NC1 `POST /api/internal/cron/notifications/email-dispatch`（不丟錯）。
 * 正式站安全守則（TS-014 §0.1 #2）：**必帶** `recipientUserId` 或 `orderId`，兩者皆無直接丟錯不送出。
 */
export function runEmailDispatch(
  request: APIRequestContext,
  scope: { recipientUserId?: string; orderId?: string },
  secret: InternalSecretMode = 'valid'
): Promise<ApiResult<CronResult>> {
  if (!scope.recipientUserId && !scope.orderId) {
    throw new Error('NC1 必帶 recipientUserId 或 orderId（TS-014 §0.1 正式站安全守則 #2）');
  }
  return send<CronResult>(
    request,
    'POST',
    `/api/internal/cron/${CRON_JOBS.C11}${qs({ orderId: scope.orderId, recipientUserId: scope.recipientUserId })}`,
    secretOpts(secret)
  );
}

/**
 * NC2 `POST /api/internal/cron/notifications/cleanup`（不丟錯）。
 * 正式站安全守則（TS-014 §0.1 #1、SD-NOTIFY CQ-14）：**一律帶 `?recipientUserId=`**，不帶參數是全站清理，
 * 這裡沒有不帶參數的入口（空字串直接丟錯）。連 403 的負向測試也帶。`orderId` 只給 NF-27 驗 400 用。
 */
export function runNotificationCleanup(
  request: APIRequestContext,
  recipientUserId: string,
  opts: { orderId?: string; secret?: InternalSecretMode } = {}
): Promise<ApiResult<CronResult>> {
  if (!recipientUserId) {
    throw new Error('NC2 必帶 recipientUserId（TS-014 §0.1 正式站安全守則 #1）');
  }
  return send<CronResult>(
    request,
    'POST',
    `/api/internal/cron/notifications/cleanup${qs({ recipientUserId, orderId: opts.orderId })}`,
    secretOpts(opts.secret)
  );
}

/** NA1 回應（SD-NOTIFY §6.3） */
export interface NotificationLatestView {
  notificationId: string;
  title: string;
  createdAt: string;
}
export interface NotificationGroupView {
  subjectUserId: string;
  subjectDisplayName?: string;
  subjectClosed: boolean;
  unreadCount: number;
  latest: NotificationLatestView;
}
export interface NotificationGroupsView extends NotificationPage<NotificationGroupView> {
  platform?: { unreadCount: number; latest: NotificationLatestView };
}
/** NA2 / NA3 回應 */
export interface NotificationCenterItem {
  id: string;
  type: string;
  category: string;
  title: string;
  content: string;
  linkPath?: string;
  isRead: boolean;
  readAt?: string;
  createdAt: string;
}
export interface NotificationItemsView extends NotificationPage<NotificationCenterItem> {
  subject?: { subjectUserId: string; subjectDisplayName?: string; subjectClosed?: boolean };
}
export interface UnreadCountView {
  unreadCount: number;
  otherRoleHasUnread: boolean;
  otherRoleAvailable: boolean;
}
export interface NotificationPreferencesView {
  items: { category: string; enableEmail: boolean; editable: boolean }[];
}

type PageQuery = { page?: number; size?: number; [extra: string]: string | number | undefined };

/**
 * NA1–NA8（SD-NOTIFY §6.2；不丟錯）。account 省略 = 不帶 token（401 測試）。
 * `query` 可夾帶舊參數（例 `role: 'SITTER'`，EX-5 驗證後端忽略）；分頁的非法值（`size=101`、`page=-1`）同樣經 `query` 傳。
 */
export const notifyApi = {
  /** NA1 */
  groups: (r: APIRequestContext, account: TestAccount | undefined, query: PageQuery = {}) =>
    send<NotificationGroupsView>(r, 'GET', `/api/notifications/groups${qs(query)}`, { account }),
  /** NA2（`subjectKey = 'platform'` → NA3） */
  items: (
    r: APIRequestContext,
    account: TestAccount | undefined,
    subjectKey: string,
    query: PageQuery = {}
  ) =>
    send<NotificationItemsView>(
      r,
      'GET',
      `/api/notifications/groups/${enc(subjectKey)}/items${qs(query)}`,
      { account }
    ),
  /** NA4 */
  unreadCount: (
    r: APIRequestContext,
    account: TestAccount | undefined,
    query: Record<string, string> = {}
  ) => send<UnreadCountView>(r, 'GET', `/api/notifications/unread-count${qs(query)}`, { account }),
  /** NA5 */
  markRead: (r: APIRequestContext, account: TestAccount | undefined, notificationId: string) =>
    send<{ id: string; isRead: boolean; readAt: string }>(
      r,
      'POST',
      `/api/notifications/${enc(notificationId)}/read`,
      { account }
    ),
  /** NA6 */
  readAll: (r: APIRequestContext, account: TestAccount | undefined) =>
    send<{ updated: number }>(r, 'POST', '/api/notifications/read-all', { account }),
  /** NA7 */
  getPreferences: (r: APIRequestContext, account: TestAccount | undefined) =>
    send<NotificationPreferencesView>(r, 'GET', '/api/notifications/preferences', { account }),
  /** NA8：body 原樣送出（驗證測試會送缺欄 / 錯型別） */
  putPreferences: (r: APIRequestContext, account: TestAccount | undefined, body: unknown) =>
    send<NotificationPreferencesView>(r, 'PUT', '/api/notifications/preferences', {
      account,
      data: body
    })
};

/**
 * `sitter-setup` / `owner-setup` 只寫 `emailPreferences`（SD-NOTIFY §6.6 `NotificationTestSupport.setEmailPreferences`；
 * 不丟錯）：可寫五類；`ACCOUNT_AUTH=false` 或未知類別 → 400 `field=emailPreferences.{類別}`、整筆 rollback。
 * `side` 決定走哪支 setup（只有 SITTER profile 的帳號用 `sitter`）。
 */
export function setupEmailPreferences(
  request: APIRequestContext,
  side: 'sitter' | 'owner',
  userId: string,
  emailPreferences: Record<string, boolean>
): Promise<ApiResult<unknown>> {
  return send(request, 'POST', `/api/internal/test-data/${side}-setup`, {
    internal: true,
    data: { userId, emailPreferences }
  });
}

// ============================================================================
// 8. SD-TRUST（K1–K9、KT1–KT3、KC1 / KC2、C11 ?recipientUserId=）
// ============================================================================

/**
 * PRD-014 所有可關閉的 Email 偏好類別一律關（TS-017 §1.1 S-ap / S-sm `emailPreferences`）。
 * ACCOUNT_AUTH 不可關：帶 false 會 400 `field=emailPreferences.ACCOUNT_AUTH`（SD-NOTIFY §6.6，取代舊 DB 約束的 field=body）。
 */
export const ALL_EMAIL_PREFERENCES_OFF: Record<string, boolean> = {
  ORDER_AFFAIR: false,
  SUBSCRIPTION_MAINTENANCE: false,
  SERVICE_RECORD: false,
  REFERRAL: false
};

const KYC_SUBMIT_PATH = '/api/sitter/kyc/submissions';

/**
 * SD-TRUST K1–K9（不丟錯；account 省略 = 不帶 token）。
 * K1 的 key：省略（undefined）= 自動產生新 UUID；`null` = 不帶 `Idempotency-Key` 標頭（KY-05、KY-13）。
 */
export const kycApi = {
  /** K1 `POST /api/sitter/kyc/submissions`（multipart `idCardFront`、`selfie`；缺哪個 part 就不給） */
  submit: (
    r: APIRequestContext,
    a: TestAccount | undefined,
    parts: { idCardFront?: FilePart; selfie?: FilePart },
    key?: string | null
  ) =>
    send<KycSubmitResult>(r, 'POST', KYC_SUBMIT_PATH, {
      account: a,
      idempotencyKey: key === null ? undefined : (key ?? true),
      multipart: {
        ...(parts.idCardFront ? { idCardFront: parts.idCardFront } : {}),
        ...(parts.selfie ? { selfie: parts.selfie } : {})
      }
    }),
  /** K1 原文重送（KY-03：畫面攔截到的 multipart body 與 Content-Type 原樣回放，不重新組 multipart） */
  submitRaw: (
    r: APIRequestContext,
    a: TestAccount,
    body: Buffer,
    contentType: string,
    key: string
  ) =>
    send<KycSubmitResult>(r, 'POST', KYC_SUBMIT_PATH, {
      account: a,
      idempotencyKey: key,
      headers: { 'Content-Type': contentType },
      data: body
    }),
  /** K2 `GET /api/sitter/kyc/me`（query 給多帶參數的越權測試，KY-43） */
  me: (r: APIRequestContext, a?: TestAccount, query?: Record<string, string>) =>
    send<SitterKycMe>(
      r,
      'GET',
      `/api/sitter/kyc/me${query ? `?${new URLSearchParams(query)}` : ''}`,
      { account: a }
    ),
  /** K9 `GET /api/sitter/kyc/summary` */
  summary: (r: APIRequestContext, a?: TestAccount) =>
    send<SitterKycSummary>(r, 'GET', '/api/sitter/kyc/summary', { account: a }),
  /** K3 `GET /api/admin/kyc/pending?page=&size=`（params 省略 = 不帶 query） */
  pending: (r: APIRequestContext, a?: TestAccount, params?: { page?: number; size?: number }) => {
    const q = new URLSearchParams(
      Object.entries(params ?? {})
        .filter(([, v]) => v !== undefined)
        .map(([key, val]) => [key, String(val)])
    ).toString();
    return send<KycPage<PendingKycItem>>(r, 'GET', `/api/admin/kyc/pending${q ? `?${q}` : ''}`, {
      account: a
    });
  },
  /** K4 `GET /api/admin/kyc/sitters/{sitterId}` */
  sitter: (r: APIRequestContext, a: TestAccount | undefined, sitterId: string) =>
    send<AdminKycSitterDetail>(r, 'GET', `/api/admin/kyc/sitters/${enc(sitterId)}`, {
      account: a
    }),
  /** K5（無 body、不收 Idempotency-Key） */
  approve: (r: APIRequestContext, a: TestAccount | undefined, recordId: string) =>
    send<KycTransitionResult>(r, 'POST', `/api/admin/kyc/records/${enc(recordId)}/approve`, {
      account: a
    }),
  /** K6（body 原樣送，測缺欄位時給 `{}`） */
  reject: (r: APIRequestContext, a: TestAccount | undefined, recordId: string, body: unknown) =>
    send<KycTransitionResult>(r, 'POST', `/api/admin/kyc/records/${enc(recordId)}/reject`, {
      account: a,
      data: body
    }),
  /** K7 */
  suspend: (r: APIRequestContext, a: TestAccount | undefined, sitterId: string, body: unknown) =>
    send<KycTransitionResult>(r, 'POST', `/api/admin/kyc/sitters/${enc(sitterId)}/suspend`, {
      account: a,
      data: body
    }),
  /** K8（欄位 `unsuspendReason`） */
  unsuspend: (r: APIRequestContext, a: TestAccount | undefined, sitterId: string, body: unknown) =>
    send<KycTransitionResult>(r, 'POST', `/api/admin/kyc/sitters/${enc(sitterId)}/unsuspend`, {
      account: a,
      data: body
    })
};

/** SD-TRUST §6.2 已刪除的舊端點（帶有效 token 一律 404 `NOT_FOUND`，KY-14） */
export const REMOVED_KYC_ENDPOINTS: { method: 'GET' | 'POST' | 'PUT'; path: string }[] = [
  { method: 'PUT', path: '/api/sitter/kyc/open' },
  { method: 'GET', path: '/api/sitter/kyc/open' },
  { method: 'GET', path: '/api/sitter/kyc/status' },
  { method: 'POST', path: '/api/sitter/kyc' }
];

/** 任意方法 / 路徑（舊端點 404 檢查用） */
export const rawApi = (
  r: APIRequestContext,
  a: TestAccount | undefined,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  data?: unknown
) => send<unknown>(r, method, path, { account: a, data });

/** TS-017 §1.2 `SUBMIT(S, key?)`：API 送 `jpg-ok` + `png-ok`（可換檔），201 才回，含本次 key */
export async function kycSubmit(
  request: APIRequestContext,
  sitter: TestAccount,
  opts: { key?: string; idCardFront?: FilePart; selfie?: FilePart } = {}
): Promise<KycSubmitResult & { idempotencyKey: string }> {
  const res = await kycApi.submit(
    request,
    sitter,
    {
      idCardFront: opts.idCardFront ?? kycFixture('jpg-ok'),
      selfie: opts.selfie ?? kycFixture('png-ok')
    },
    opts.key
  );
  const body = unwrap(res, `K1 SUBMIT ${sitter.email}`);
  return { ...body, idempotencyKey: res.idempotencyKey ?? '' };
}

/** K4 取最新 recordId（TS-017 §1.2「取 latestRecord.recordId」） */
export async function kycLatestRecordId(
  request: APIRequestContext,
  admin: TestAccount,
  sitterId: string
): Promise<string> {
  const detail = unwrap(await kycApi.sitter(request, admin, sitterId), 'K4');
  const id = detail.latestRecord?.recordId;
  if (!id) throw new Error(`K4 ${sitterId} 沒有 latestRecord`);
  return id;
}

/** `APPROVE(S)`：K4 → K5 */
export async function kycApprove(
  request: APIRequestContext,
  admin: TestAccount,
  sitterId: string
): Promise<KycTransitionResult & { recordId: string }> {
  const recordId = await kycLatestRecordId(request, admin, sitterId);
  const body = unwrap(await kycApi.approve(request, admin, recordId), 'K5 APPROVE');
  return { ...body, recordId };
}

/** `REJECT(S, reason)`：K4 → K6 */
export async function kycReject(
  request: APIRequestContext,
  admin: TestAccount,
  sitterId: string,
  rejectReason: string
): Promise<KycTransitionResult & { recordId: string }> {
  const recordId = await kycLatestRecordId(request, admin, sitterId);
  const body = unwrap(await kycApi.reject(request, admin, recordId, { rejectReason }), 'K6 REJECT');
  return { ...body, recordId };
}

/** `SUSPEND(S, reason)`：K7 */
export const kycSuspend = async (
  request: APIRequestContext,
  admin: TestAccount,
  sitterId: string,
  suspendReason: string
) => unwrap(await kycApi.suspend(request, admin, sitterId, { suspendReason }), 'K7 SUSPEND');

/** `UNSUSPEND(S, reason)`：K8 */
export const kycUnsuspend = async (
  request: APIRequestContext,
  admin: TestAccount,
  sitterId: string,
  unsuspendReason: string
) => unwrap(await kycApi.unsuspend(request, admin, sitterId, { unsuspendReason }), 'K8 UNSUSPEND');

export interface KycInspectRecord {
  recordId: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  submittedAt: string;
  supersededAt?: string | null;
  filesDeletedAt?: string | null;
  rejectReason?: string | null;
  reviewerUserId?: string | null;
  reviewedAt?: string | null;
  objectKeys: { idCardFront: string; selfie: string };
  detectedFormats: { idCardFront?: string | null; selfie?: string | null };
}

export interface KycInspectAudit {
  action: string;
  /** userId 或 `SYSTEM` */
  operator: string;
  recordId?: string | null;
  beforeStatus?: string | null;
  afterStatus?: string | null;
  reason?: string | null;
  deletionCause?: string | null;
  createdAt: string;
}

export interface KycInspectNotification {
  notificationId: string;
  type: string;
  recipientUserId: string;
  recipientRole: string;
  mandatory: boolean;
  emailStatus?: string;
  linkPath?: string;
  createdAt: string;
}

/** KT1 回應（SD-TRUST §6.4） */
export interface KycInspection {
  sitterId: string;
  profileExists: boolean;
  kycStatus: KycStatus;
  suspendReason?: string | null;
  accountClosedAt?: string | null;
  records: KycInspectRecord[];
  audits: KycInspectAudit[];
  storageObjects: string[];
  notifications: KycInspectNotification[];
}

/** KT1 `GET /api/internal/test-data/kyc/sitters/{sitterId}/inspect`（唯讀；已註銷的測試保母仍 200） */
export async function inspectKyc(
  request: APIRequestContext,
  sitterId: string
): Promise<KycInspection> {
  const res = await withRedactedErrors(() =>
    request.get(`/api/internal/test-data/kyc/sitters/${enc(sitterId)}/inspect`, {
      headers: internalHeaders()
    })
  );
  if (!res.ok()) throw new Error(`KT1 inspect ${sitterId} ${res.status()}: ${await res.text()}`);
  return (await res.json()) as KycInspection;
}

/** 輪詢 KT1 直到 predicate 成立（ADMIN 轉移後跨實例讀取、C11 後 emailStatus 更新） */
export const awaitKycInspect = (
  request: APIRequestContext,
  sitterId: string,
  predicate: (i: KycInspection) => boolean,
  timeoutMs = 15000
): Promise<KycInspection> => pollUntil(() => inspectKyc(request, sitterId), predicate, timeoutMs);

/** 「計數基準」（TS-017 §0.1）：records / audits / storageObjects / notifications 數量與狀態快照 */
export const kycCounts = (i: KycInspection) => ({
  kycStatus: i.kycStatus,
  records: i.records.length,
  audits: i.audits.length,
  storageObjects: i.storageObjects.length,
  notifications: i.notifications.length
});

export const auditsOf = (i: KycInspection, action: string) =>
  i.audits.filter((a) => a.action === action);

export const kycNotificationsOf = (i: KycInspection, type: string) =>
  i.notifications.filter((n) => n.type === type);

/** KT2 `POST /kyc/records/{recordId}/shift-time`（`SUPERSEDED_AT` / `SUBMITTED_AT`，minutes 負值 = 提前；204） */
export const shiftKycRecordTime = (
  request: APIRequestContext,
  recordId: string,
  body: { target: 'SUPERSEDED_AT' | 'SUBMITTED_AT'; minutes: number }
) =>
  send<undefined>(
    request,
    'POST',
    `/api/internal/test-data/kyc/records/${enc(recordId)}/shift-time`,
    {
      internal: true,
      data: body
    }
  );

/** KT3 `POST /api/internal/test-data/accounts/{userId}/close`（SD-IDENTITY 擁有、SD-TRUST 過渡實作；204） */
export const closeTestAccount = (request: APIRequestContext, userId: string) =>
  send<undefined>(request, 'POST', `/api/internal/test-data/accounts/${enc(userId)}/close`, {
    internal: true
  });

/** KC1 證件保存期限排程 / KC2 KYC 孤兒物件排程，一律帶 `?sitterId=`（只處理該測試保母） */
export const runKycCron = (request: APIRequestContext, job: 'KC1' | 'KC2', sitterId: string) =>
  send<CronResult>(
    request,
    'POST',
    `/api/internal/cron/${job === 'KC1' ? 'kyc/file-retention' : 'storage/kyc-orphans'}?sitterId=${enc(sitterId)}`,
    { internal: true }
  );

/**
 * TS-017 §1.2 `DISPATCH(U)`：C11 `?recipientUserId=`（SD-NOTIFY 過渡，SD-TRUST §7.2）。
 * 讀 KT1 `notifications[].emailStatus` 前必須先對該收件者呼叫一次（未呼叫前為 PENDING）。
 */
export async function dispatchEmailsFor(
  request: APIRequestContext,
  recipientUserId: string
): Promise<CronResult> {
  return unwrap(
    await send<CronResult>(
      request,
      'POST',
      `/api/internal/cron/${CRON_JOBS.C11}?recipientUserId=${enc(recipientUserId)}`,
      { internal: true }
    ),
    `C11 email-dispatch recipientUserId=${recipientUserId}`
  );
}

/** 「不含網址」（TS-017 §0.1）：字串不含 `http`、`X-Goog-` */
export function expectNoUrl(value: unknown, label: string) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  expect(text, `${label} 不應含網址`).not.toContain('http');
  expect(text, `${label} 不應含簽名參數`).not.toContain('X-Goog-');
}

/** 簽名網址 → 物件鍵（`https://storage.googleapis.com/{bucket}/{objectKey}?…`） */
export function objectKeyOfSignedUrl(url: string): string {
  const parts = decodeURIComponent(new URL(url).pathname).split('/').filter(Boolean);
  return parts.slice(1).join('/');
}

/** 證據用：簽名網址只留 path 與不敏感參數 */
export const redactUrl = (src: string) => redactSignedUrl(src);

/** 下載簽名網址（不帶任何憑證），回 status / content-type / SHA-256 / 開頭 bytes */
export async function fetchSignedUrl(request: APIRequestContext, url: string) {
  const res = await request.fetch(url, { method: 'GET', headers: {} });
  const body = await res.body();
  return {
    status: res.status(),
    contentType: res.headers()['content-type'],
    sha256: createHash('sha256').update(body).digest('hex'),
    head: body.subarray(0, 8).toString('hex'),
    bytes: body.length
  };
}

/** 畫面 `YYYY/MM/DD HH:mm`（Asia/Taipei，SD-TRUST §9.2） */
export function tpeSlash(iso: string): string {
  return tpe(iso).replace(/-/g, '/');
}

/** 字串長度以 Unicode code point 計（BR-5） */
export const codePoints = (s: string) => [...s].length;

/** `<img>` 已載入（naturalWidth > 0） */
export async function expectImageLoaded(img: Locator) {
  await expect(img).toBeVisible();
  await expect
    .poll(() =>
      img.evaluate(
        (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0
      )
    )
    .toBe(true);
}

export interface RawCall {
  method: string;
  path: string;
  /** 原始 request body（multipart 含 boundary 與檔案 bytes） */
  body: Buffer | null;
  contentType: string | undefined;
  idempotencyKey: string | undefined;
  hasAuthorization: boolean;
  status?: number;
  responseBody?: unknown;
}

/**
 * 保存頁面發出請求的「原文」（KY-02：K1 multipart 原文、Content-Type、Idempotency-Key），
 * 與 trackApiCalls 不同的是 body 保留 bytes。回應非同步填入，斷言前先 expect.poll。
 * 用 page.route 攔截才拿得到 body：Chromium 對含 File / Blob 的 FormData 不在
 * requestWillBeSent 帶 postDataEntries，page.on('request') 的 postDataBuffer() 會是 null；
 * 有攔截時走 Fetch.requestPaused，body 完整。handler 用 fallback() 交給其他 route / 網路。
 */
export async function trackRawRequests(
  page: Page,
  method: string,
  pathname: string
): Promise<RawCall[]> {
  const calls: RawCall[] = [];
  const byRequest = new Map<unknown, RawCall>();
  await page.route(
    (url) => url.pathname === pathname,
    async (route) => {
      const req = route.request();
      if (req.method() === method.toUpperCase() && !byRequest.has(req)) {
        const headers = req.headers();
        const call: RawCall = {
          method: req.method(),
          path: pathname,
          body: req.postDataBuffer(),
          contentType: headers['content-type'],
          idempotencyKey: headers['idempotency-key'],
          hasAuthorization: !!headers['authorization']
        };
        calls.push(call);
        byRequest.set(req, call);
      }
      await route.fallback();
    }
  );
  page.on('response', async (res) => {
    const call = byRequest.get(res.request());
    if (!call) return;
    call.status = res.status();
    call.responseBody = await res.json().catch(() => undefined);
  });
  return calls;
}

/** multipart/form-data 原文 → part 名稱對應的 bytes（KY-02 取出 BYTES-F / BYTES-S） */
export function parseMultipart(
  body: Buffer,
  contentType: string
): Record<string, { filename?: string; contentType?: string; data: Buffer }> {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  if (!boundary) throw new Error(`Content-Type 沒有 boundary：${contentType}`);
  const delimiter = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
  const parts: Record<string, { filename?: string; contentType?: string; data: Buffer }> = {};
  let pos = body.indexOf(delimiter);
  while (pos !== -1) {
    const start = pos + delimiter.length;
    if (body.subarray(start, start + 2).toString() === '--') break;
    const next = body.indexOf(delimiter, start);
    if (next === -1) break;
    const chunk = body.subarray(start + 2, next - 2); // 去掉開頭 CRLF 與結尾 CRLF
    const headerEnd = chunk.indexOf('\r\n\r\n');
    const headerText = chunk.subarray(0, headerEnd).toString('utf8');
    const name = /name="([^"]*)"/i.exec(headerText)?.[1];
    if (name) {
      parts[name] = {
        filename: /filename="([^"]*)"/i.exec(headerText)?.[1],
        contentType: /content-type:\s*([^\r\n]+)/i.exec(headerText)?.[1]?.trim(),
        data: chunk.subarray(headerEnd + 4)
      };
    }
    pos = next;
  }
  return parts;
}

/** 頁面內容（含 header）文字：「整頁不含…」斷言用 */
export const pageText = (page: Page) => page.locator('body').innerText();

// ============================================================================
// 9. SD-SUPPLY（SP1–SP6、ST1）與 SD-003 現行方案端點
// ============================================================================

export interface SaveProfileBody {
  displayName: string;
  bio: string | null;
  tags: string[];
  serviceAreas: { city: string; district: string }[];
}

/** SD-SUPPLY SP1–SP6（不丟錯；SP5 / SP6 account 省略 = 匿名） */
export const profileApi = {
  /** SP1 `GET /api/sitter/profile` */
  getSelf: (r: APIRequestContext, sitter: TestAccount | undefined) =>
    send<SelfProfileView>(r, 'GET', '/api/sitter/profile', { account: sitter }),
  /** SP2 `PUT /api/sitter/profile`（四鍵整筆覆寫；body 原樣送） */
  save: (r: APIRequestContext, sitter: TestAccount | undefined, body: SaveProfileBody | unknown) =>
    send<SelfProfileView>(r, 'PUT', '/api/sitter/profile', { account: sitter, data: body }),
  /** SP3 `POST /api/sitter/profile/avatar`（part `file`） */
  uploadAvatar: (r: APIRequestContext, sitter: TestAccount | undefined, file: FilePart) =>
    send<SelfProfileView>(r, 'POST', '/api/sitter/profile/avatar', {
      account: sitter,
      multipart: { file }
    }),
  /** SP4 `PUT /api/sitter/profile/visibility` */
  setVisibility: (
    r: APIRequestContext,
    sitter: TestAccount | undefined,
    visibility: ProfileVisibility
  ) =>
    send<SelfProfileView>(r, 'PUT', '/api/sitter/profile/visibility', {
      account: sitter,
      data: { visibility }
    }),
  /** SP5 `GET /api/sitters/{sitterId}/profile`（匿名可讀） */
  getPublic: (r: APIRequestContext, sitterId: string, viewer?: TestAccount) =>
    send<PublicSitterProfile>(r, 'GET', `/api/sitters/${enc(sitterId)}/profile`, {
      account: viewer
    }),
  /** SP6 `GET /api/service-areas` */
  serviceAreas: (r: APIRequestContext, a: TestAccount) =>
    send<ServiceAreaCatalog>(r, 'GET', '/api/service-areas', { account: a })
};

/** ST1 `GET /api/internal/test-data/sitters/{sitterId}/avatar-objects` */
export async function avatarObjects(
  request: APIRequestContext,
  sitterId: string
): Promise<{ objectKey: string; contentType: string; sizeBytes: number; createdAt: string }[]> {
  const res = await withRedactedErrors(() =>
    request.get(`/api/internal/test-data/sitters/${enc(sitterId)}/avatar-objects`, {
      headers: internalHeaders()
    })
  );
  if (!res.ok()) throw new Error(`ST1 ${sitterId} ${res.status()}: ${await res.text()}`);
  return ((await res.json()) as { objects?: [] }).objects ?? [];
}

/** SP1 → SP2 body 的四鍵（TS-JOURNEY-05「PF0 的四欄但 bio 改…」） */
export const profileBodyOf = (
  self: SelfProfileView,
  override: Partial<SaveProfileBody> = {}
): SaveProfileBody => ({
  displayName: self.displayName ?? '',
  bio: self.bio ?? null,
  tags: self.tags,
  serviceAreas: self.serviceAreas,
  ...override
});

/** 「不含檔案內容」：SP5 鍵集合恰為 {sitterId, bookability}（SD-SUPPLY §6.3） */
export function expectRestrictedProfile(profile: unknown, bookability: string) {
  expect(Object.keys(profile as object).sort()).toEqual(['bookability', 'sitterId']);
  expect((profile as { bookability: string }).bookability).toBe(bookability);
}

/** 「完整檔案」：SP5 與本人 SP1 的五欄相同（avatarUrl 皆不存在亦算相同），且無 isOpen / gated / visibility */
export function expectFullProfile(publicProfile: PublicSitterProfile, self: SelfProfileView) {
  const pick = (p: Partial<SelfProfileView>) => ({
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
    bio: p.bio,
    tags: p.tags,
    serviceAreas: p.serviceAreas
  });
  expect(pick(publicProfile)).toEqual(pick(self));
  for (const key of ['isOpen', 'gated', 'visibility']) {
    expect(publicProfile, `SP5 不應有 ${key}`).not.toHaveProperty(key);
  }
}

export interface SitterPlanBody {
  name: string;
  price: number;
  durationMinutes: number;
  defaultTasks: string[];
  applicablePetTypes: string[];
  isRestricted: boolean;
}

export interface SitterPlanRow extends SitterPlanBody {
  id: string;
  isActive: boolean;
}

/** SD-003 現行方案端點（舊包裝 `{ data }`；PRD-003 尚未重建） */
export const sitterPlanApi = {
  /** `POST /api/sitter/plans` */
  create: (r: APIRequestContext, sitter: TestAccount, body: SitterPlanBody) =>
    send<{ data: SitterPlanRow }>(r, 'POST', '/api/sitter/plans', { account: sitter, data: body }),
  /** `GET /api/sitter/plans` */
  list: (r: APIRequestContext, sitter: TestAccount) =>
    send<{ data: SitterPlanRow[] }>(r, 'GET', '/api/sitter/plans', { account: sitter }),
  /** `GET /api/sitters/{sitterId}/plans`（匿名可讀） */
  listPublic: (r: APIRequestContext, sitterId: string) =>
    send<{ data: SitterPlanRow[] }>(r, 'GET', `/api/sitters/${enc(sitterId)}/plans`)
};

/** 「回應一致」：比對 body 全部鍵與值，排除指定鍵（預設 sitterId、serverTime、traceId、timestamp） */
export function comparable(
  value: unknown,
  exclude: string[] = ['sitterId', 'serverTime', 'traceId', 'timestamp']
): unknown {
  if (Array.isArray(value)) return value.map((v) => comparable(v, exclude));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !exclude.includes(key))
        .map(([key, v]) => [key, comparable(v, exclude)])
    );
  }
  return value;
}

/** E31 serverTime（匿名讀任一保母）→ 伺服器現在 epoch ms */
export async function serverNowMs(request: APIRequestContext, anySitterId: string) {
  const ctx = unwrap(await orderApi.getBookingContext(request, anySitterId), 'E31 serverTime');
  return { serverTime: ctx.serverTime, ms: Date.parse(ctx.serverTime) };
}

/** trackApiCalls / trackRawRequests 的回應 body 是非同步填入的：等到有值再取 */
export async function responseBodyOf<T>(call: { responseBody?: unknown }): Promise<T> {
  await expect
    .poll(() => call.responseBody !== undefined, { message: '等待頁面請求的回應 body' })
    .toBe(true);
  return call.responseBody as T;
}

/** 等到頁面某請求至少發出 n 次（trackApiCalls / trackRawRequests 陣列） */
export async function expectCalls<T>(calls: T[], n: number, label: string): Promise<T[]> {
  await expect.poll(() => calls.length, { message: `${label} 應發出 ${n} 次` }).toBe(n);
  return calls;
}

/** 預約頁群組 i 的月曆翻到 ymd 所在月份並點選（DateMultiPicker `public-booking-group-{i}-date-{ymd}`） */
export async function pickBookingDate(page: Page, groupIndex: number, ymd: string) {
  const btn = page.getByTestId(`public-booking-group-${groupIndex}-date-${ymd}`);
  for (let n = 0; n < 14 && (await btn.count()) === 0; n++) {
    await page
      .getByTestId(`public-booking-group-${groupIndex}`)
      .getByRole('button', { name: '下個月' })
      .click();
  }
  await btn.click();
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
}

/** 預約頁頁首（SD-SUPPLY §9.3 `public-booking-sitter-*`）的元素數 */
export const sitterHeaderCount = (page: Page) =>
  page.locator('[data-testid^="public-booking-sitter-"]').count();

// ============================================================================
// 10. TS-018：公開檔案帳號前置、敏感詞（SK1–SK3、ST2）
// ============================================================================

/** ISO instant：現在 + n 天（訂閱到期日 `D+30` / `D-1`） */
export const daysFromNow = (n: number) => new Date(Date.now() + n * 86400_000).toISOString();

/** TS-018 §0.2 標準檔案 */
export const STANDARD_PROFILE: SaveProfileBody = {
  displayName: '測試保母',
  bio: '標準自介',
  tags: ['老貓照護'],
  serviceAreas: [{ city: '臺北市', district: '大安區' }]
};

/** TS-018 §1.1 `S-edit` 的 sitter-setup：FREE、VERIFIED、訂閱 D+30 */
export const editableSitterSetup = (): Omit<SitterSetupInput, 'userId'> => ({
  tier: 'FREE',
  kycStatus: 'VERIFIED',
  subscriptionExpiresAt: daysFromNow(30)
});

export interface ProfileSitter {
  /** SITTER token（雙角色帳號已 switch-role 成 SITTER） */
  account: TestAccount;
  /** sitter-setup 回的 key → planId */
  plans: Record<string, string>;
  /** SP3 上傳後的 avatarUrl */
  avatarUrl?: string;
}

/**
 * TS-018 §1 前置：provision → sitter-setup（null = 不呼叫）→ 「已備檔」SP2 → 頭像 SP3 → 「已公開」SP4 PUBLIC。
 * 檔案內容一律走真實 SP2 / SP3 / SP4（不使用 sitter-setup.profileVisible，SD-SUPPLY D-9）；
 * 鎖定 / 停權由呼叫端在之後另行 sitter-setup。
 */
export async function provisionProfileSitter(
  request: APIRequestContext,
  opts: {
    runId: string;
    alias: string;
    roles?: AccountRole[];
    accountName?: string;
    sitterProfile?: boolean;
    setup?: Omit<SitterSetupInput, 'userId'> | null;
    profile?: SaveProfileBody;
    avatar?: FilePart;
    publish?: boolean;
  }
): Promise<ProfileSitter> {
  const roles = opts.roles ?? ['SITTER'];
  let account = await provisionAndLogin(request, {
    alias: opts.alias,
    roles,
    displayName: opts.accountName ?? `${opts.alias}帳號`,
    runId: opts.runId,
    ...(opts.sitterProfile === undefined ? {} : { sitterProfile: opts.sitterProfile })
  });
  if (account.role !== 'SITTER' && roles.includes('SITTER')) {
    account = await switchRole(request, account, 'SITTER');
  }
  const setup =
    opts.setup === null
      ? { plans: {}, questions: {} }
      : await sitterSetup(request, { userId: account.userId, ...(opts.setup ?? {}) });
  const result: ProfileSitter = { account, plans: setup.plans };
  if (opts.profile) unwrap(await profileApi.save(request, account, opts.profile), 'SP2 備檔');
  if (opts.avatar) {
    const view = unwrap(await profileApi.uploadAvatar(request, account, opts.avatar), 'SP3 頭像');
    result.avatarUrl = view.avatarUrl;
  }
  if (opts.publish) unwrap(await profileApi.setVisibility(request, account, 'PUBLIC'), 'SP4 公開');
  return result;
}

/** 「檔案不變」（TS-018 §0.2）：SP1 與先前記錄完全相同 */
export async function expectProfileUnchanged(
  request: APIRequestContext,
  sitter: TestAccount,
  before: SelfProfileView
): Promise<SelfProfileView> {
  const now = unwrap(await profileApi.getSelf(request, sitter), 'SP1');
  expect(now, '檔案不變').toEqual(before);
  return now;
}

/** 每次執行的敏感詞後綴 `{k}`：6 個小寫英文字母（TS-018 §0.2） */
export function randomLetters(n = 6): string {
  return Array.from({ length: n }, () =>
    String.fromCharCode(97 + Math.floor(Math.random() * 26))
  ).join('');
}

/** `{K全}`：ASCII 英數轉全形大寫（例 `qwerty` → `ＱＷＥＲＴＹ`） */
export const toFullWidthUpper = (s: string) =>
  [...s.toUpperCase()]
    .map((c) => (/[A-Z0-9]/.test(c) ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c))
    .join('');

const KEYWORD_PATH = '/api/admin/forbidden-keywords';

/** SD-SUPPLY SK1–SK3（不丟錯；account 省略 = 不帶 token） */
export const keywordApi = {
  /** SK1 `GET /api/admin/forbidden-keywords?q=&page=&size=`（未給的參數不帶） */
  list: (
    r: APIRequestContext,
    a: TestAccount | undefined,
    params: { q?: string; page?: number; size?: number } = {}
  ) => {
    const q = new URLSearchParams(
      Object.entries(params)
        .filter(([, val]) => val !== undefined)
        .map(([key, val]) => [key, String(val)])
    ).toString();
    return send<ForbiddenKeywordPage>(r, 'GET', `${KEYWORD_PATH}${q ? `?${q}` : ''}`, {
      account: a
    });
  },
  /** SK2（keyword 原樣送） */
  add: (r: APIRequestContext, a: TestAccount | undefined, keyword: unknown) =>
    send<ForbiddenKeyword>(r, 'POST', KEYWORD_PATH, { account: a, data: { keyword } }),
  /** SK3（204） */
  remove: (r: APIRequestContext, a: TestAccount | undefined, keywordId: string) =>
    send<undefined>(r, 'DELETE', `${KEYWORD_PATH}/${enc(keywordId)}`, { account: a })
};

export interface KeywordAudit {
  action: string;
  operatorUserId: string;
  keywordId: string;
  keyword: string;
  createdAt: string;
}

/** ST2 `GET /api/internal/test-data/forbidden-keywords/{keywordId}/audits`（createdAt 升冪） */
export async function keywordAudits(
  request: APIRequestContext,
  keywordId: string
): Promise<KeywordAudit[]> {
  const res = await withRedactedErrors(() =>
    request.get(`/api/internal/test-data/forbidden-keywords/${enc(keywordId)}/audits`, {
      headers: internalHeaders()
    })
  );
  if (!res.ok()) throw new Error(`ST2 ${keywordId} ${res.status()}: ${await res.text()}`);
  return ((await res.json()) as { audits?: KeywordAudit[] }).audits ?? [];
}

/**
 * afterAll 清詞：admin 以 SK1（`q`、size 100）找出原詞含 q 的詞並逐一 SK3。
 * 只刪原詞（不分大小寫）含 q 的詞，避免誤刪；回傳刪除的詞（證據 / log 用）。
 */
export async function deleteKeywordsContaining(
  request: APIRequestContext,
  admin: TestAccount,
  q: string
): Promise<string[]> {
  const deleted: string[] = [];
  for (let round = 0; round < 10; round++) {
    const page = unwrap(await keywordApi.list(request, admin, { q, size: 100 }), 'SK1 清詞');
    const targets = page.content.filter((k) => k.keyword.toLowerCase().includes(q.toLowerCase()));
    if (targets.length === 0) break;
    for (const k of targets) {
      const res = await keywordApi.remove(request, admin, k.keywordId);
      if (res.status === 204) deleted.push(k.keyword);
    }
  }
  return deleted;
}

/** TS-018 §1.1 方案 P1（單價 500、CAT） */
export const P1_PLAN: SetupPlan = {
  key: 'p1',
  title: '到府貓咪照護',
  unitPrice: 500,
  petTypes: ['CAT'],
  active: true
};

/**
 * TS-018 §1.1 `U`：OWNER + SITTER；FREE、PENDING_REVIEW、P1；SITTER token 備檔「雙角色保母」不公開；
 * 之後訂閱 D-1 鎖定；以 switch-role 分別取得 currentRole=OWNER / SITTER 的 token。
 */
export async function provisionDualRoleU(
  request: APIRequestContext,
  runId: string
): Promise<{ owner: TestAccount; sitter: TestAccount; userId: string }> {
  const u = await provisionProfileSitter(request, {
    runId,
    alias: 'u-dual',
    roles: ['OWNER', 'SITTER'],
    setup: {
      tier: 'FREE',
      kycStatus: 'PENDING_REVIEW',
      subscriptionExpiresAt: daysFromNow(30),
      plans: [P1_PLAN]
    },
    profile: { ...STANDARD_PROFILE, displayName: '雙角色保母' }
  });
  await sitterSetup(request, { userId: u.account.userId, subscriptionExpiresAt: daysFromNow(-1) });
  const owner = await switchRole(request, u.account, 'CLIENT');
  const sitter = await switchRole(request, owner, 'SITTER');
  return { owner, sitter, userId: u.account.userId };
}
