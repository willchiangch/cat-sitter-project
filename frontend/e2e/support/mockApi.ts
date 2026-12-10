import type { Page, Request, Route } from '@playwright/test';
import type { ApiErrorBody } from '../../src/api/apiError';
import type {
  BookingContext,
  Evaluation,
  Ledger,
  ModificationDetail,
  OrderDetail,
  OrderListResponse,
  PaymentView,
  SubmissionItem
} from '../../src/api/orderApi';
import type {
  CareLogView,
  MediaCreated,
  UploadSlot,
  UploadTarget,
  VisitDetail,
  VisitList
} from '../../src/api/fulfillApi';
import { serveFixtureImage } from './mockSession';

/**
 * mock spec 的 API 路由工具（新契約：SD-GLOBAL-SPEC §2.6 錯誤格式、SD-ORDER §6.3、SD-FULFILL §6.3）。
 *
 * 用法：先 `mockDemoSession(page, role)`（catch-all + header API），再用本檔的 `mockApi` / `mockXxx` 接頁面 API。
 * - 每個 mock 只接「method + pathname 完全相符」的請求，其他 method 一律 `route.fallback()` 交給前面註冊的
 *   route（最後落到 catch-all 501 → assertNoUnmockedApi 紅），不會默默吃掉 GET / POST 的另一半。
 * - 回傳的 `MockCalls` 記錄每次實際收到的請求（body、query、Idempotency-Key），給「頁面恰好呼叫一次」
 *   「重試沿用同一把 key」這類斷言用；Playwright 的 page.route 後註冊者優先，同一路徑需要換回應時直接再 mock 一次。
 * - 回應可以是陣列：依序回應，用完後重複最後一個（例：先 ORDER_BUSY 再 200，驗前端同 key 自動重試）。
 */

export interface MockReply {
  status?: number;
  /** JSON body；省略 = 無 body（200 / 204 皆可） */
  json?: unknown;
  headers?: Record<string, string>;
}

export interface MockCall {
  method: string;
  path: string;
  query: Record<string, string>;
  /** JSON body（multipart / 無 body 時為 undefined） */
  body: unknown;
  /** multipart 請求的原始 content-type（E11 用，body 不解析） */
  contentType: string | undefined;
  idempotencyKey: string | undefined;
  status: number;
}

export type MockCalls = MockCall[];

type ReplySpec = MockReply | ((req: Request, url: URL) => MockReply);

export type PathMatcher = string | RegExp;

function matches(pathname: string, path: PathMatcher): boolean {
  return typeof path === 'string' ? pathname === path : path.test(pathname);
}

function parseBody(req: Request): unknown {
  const ct = req.headers()['content-type'] ?? '';
  if (!ct.includes('application/json')) return undefined;
  try {
    return req.postDataJSON();
  } catch {
    return undefined;
  }
}

/**
 * 通用 mock：`method` + `path`（完整 pathname，例 `/api/orders/o-1`；或 RegExp）。
 * replies 為單一回應、回應陣列（依序，最後一個重複），或依請求動態產生回應的函式。
 */
export async function mockApi(
  page: Page,
  method: string,
  path: PathMatcher,
  replies: ReplySpec | ReplySpec[]
): Promise<MockCalls> {
  const calls: MockCalls = [];
  const queue = Array.isArray(replies) ? replies : [replies];
  await page.route(
    (url) => matches(url.pathname, path),
    async (route: Route) => {
      const req = route.request();
      if (req.method() !== method.toUpperCase()) return route.fallback();
      const url = new URL(req.url());
      const spec = queue[Math.min(calls.length, queue.length - 1)];
      const reply = typeof spec === 'function' ? spec(req, url) : spec;
      const status = reply.status ?? 200;
      const headers = req.headers();
      calls.push({
        method: req.method(),
        path: url.pathname,
        query: Object.fromEntries(url.searchParams.entries()),
        body: parseBody(req),
        contentType: headers['content-type'],
        idempotencyKey: headers['idempotency-key'],
        status
      });
      return route.fulfill({
        status,
        headers: reply.headers,
        contentType: 'application/json',
        body: reply.json === undefined ? '' : JSON.stringify(reply.json)
      });
    }
  );
  return calls;
}

/** 200 + JSON 的簡寫 */
export const ok = (json: unknown, status = 200): MockReply => ({ status, json });

/** traceId 依 SD-GLOBAL-SPEC §2.6 為 32 位小寫十六進位 */
const MOCK_TRACE_ID = 'e2e0000000000000000000000000mock';

/** 新格式錯誤 body：`{ code, message, payload, traceId, timestamp }`（payload 空時不輸出，同後端 non-null 規則） */
export function apiErrorBody(
  code: string,
  payload?: Record<string, unknown>,
  message = `mock ${code}`
): ApiErrorBody {
  return {
    code,
    message,
    ...(payload && Object.keys(payload).length ? { payload } : {}),
    traceId: MOCK_TRACE_ID,
    timestamp: '2026-12-01T02:00:00Z'
  };
}

/**
 * 錯誤回應。`retryAfter` 會帶 `Retry-After` 標頭（ORDER_BUSY 固定 1，RATE_LIMITED 為剩餘秒數），
 * 前端 getApiError 讀標頭決定自動重試等待時間。
 */
export function errorReply(
  status: number,
  code: string,
  payload?: Record<string, unknown>,
  opts: { retryAfter?: number; message?: string } = {}
): MockReply {
  return {
    status,
    json: apiErrorBody(code, payload, opts.message),
    headers: opts.retryAfter !== undefined ? { 'Retry-After': String(opts.retryAfter) } : undefined
  };
}

/** 409 ORDER_BUSY + Retry-After: 1（SD-ORDER §6.1；前端以同一把 key 自動重試一次） */
export const orderBusyReply = (): MockReply =>
  errorReply(409, 'ORDER_BUSY', undefined, { retryAfter: 1 });

/** 429 RATE_LIMITED + Retry-After（SD-GLOBAL-SPEC §2.6，必帶、整數秒 ≥ 1） */
export const rateLimitedReply = (retryAfter = 30): MockReply =>
  errorReply(429, 'RATE_LIMITED', undefined, { retryAfter });

/** 409 狀態衝突（`currentStatus` payload，畫面依它選文案） */
export const stateConflictReply = (
  code: 'ORDER_STATE_CONFLICT' | 'PAYMENT_STATE_CONFLICT' | 'MODIFICATION_STATE_CONFLICT',
  currentStatus: string
): MockReply => errorReply(409, code, { currentStatus });

/** 409 DEADLINE_PASSED（`deadline` 決定文案） */
export const deadlinePassedReply = (deadline: string, deadlineAt: string): MockReply =>
  errorReply(409, 'DEADLINE_PASSED', { deadline, deadlineAt });

/** 便利：對某路徑回錯誤（等同 mockApi + errorReply） */
export function mockApiError(
  page: Page,
  method: string,
  path: PathMatcher,
  status: number,
  code: string,
  payload?: Record<string, unknown>,
  opts?: { retryAfter?: number; message?: string }
): Promise<MockCalls> {
  return mockApi(page, method, path, errorReply(status, code, payload, opts));
}

// ======================= 路徑 =======================

const enc = encodeURIComponent;

/** 新契約 API 路徑（給 mockApi / trackApiCalls 共用，避免各 spec 手拼） */
export const apiPath = {
  bookingContext: (sitterId: string) => `/api/sitters/${enc(sitterId)}/booking-context`,
  /** SD-SUPPLY SP5（預約頁頁首，匿名可讀） */
  sitterPublicProfile: (sitterId: string) => `/api/sitters/${enc(sitterId)}/profile`,
  orders: () => '/api/orders',
  order: (orderId: string) => `/api/orders/${enc(orderId)}`,
  ownerOrders: () => '/api/orders/owner',
  sitterOrders: () => '/api/orders/sitter',
  evaluation: (orderId: string) => `/api/orders/${enc(orderId)}/evaluation`,
  quote: (orderId: string) => `/api/orders/${enc(orderId)}/quote`,
  decline: (orderId: string) => `/api/orders/${enc(orderId)}/decline`,
  withdraw: (orderId: string) => `/api/orders/${enc(orderId)}/withdraw`,
  sitterCancel: (orderId: string) => `/api/orders/${enc(orderId)}/sitter-cancel`,
  payments: (orderId: string) => `/api/orders/${enc(orderId)}/payments`,
  submissions: (orderId: string, paymentId: string) =>
    `/api/orders/${enc(orderId)}/payments/${enc(paymentId)}/submissions`,
  proofUrl: (orderId: string, paymentId: string, submissionId: string) =>
    `/api/orders/${enc(orderId)}/payments/${enc(paymentId)}/submissions/${enc(submissionId)}/proof-url`,
  verifyPayment: (orderId: string, paymentId: string) =>
    `/api/orders/${enc(orderId)}/payments/${enc(paymentId)}/verify`,
  rejectPayment: (orderId: string, paymentId: string) =>
    `/api/orders/${enc(orderId)}/payments/${enc(paymentId)}/reject`,
  adminVoid: (orderId: string, paymentId: string) =>
    `/api/admin/orders/${enc(orderId)}/payments/${enc(paymentId)}/void`,
  modifications: (orderId: string) => `/api/orders/${enc(orderId)}/modifications`,
  modificationPreview: (orderId: string) => `/api/orders/${enc(orderId)}/modifications/preview`,
  modification: (orderId: string, modificationId: string) =>
    `/api/orders/${enc(orderId)}/modifications/${enc(modificationId)}`,
  modificationAction: (
    orderId: string,
    modificationId: string,
    action: 'quote' | 'reject' | 'withdraw' | 'accept'
  ) => `/api/orders/${enc(orderId)}/modifications/${enc(modificationId)}/${action}`,
  modificationQuotePreview: (orderId: string, modificationId: string) =>
    `/api/orders/${enc(orderId)}/modifications/${enc(modificationId)}/quote/preview`,
  paymentDisputes: (orderId: string) => `/api/orders/${enc(orderId)}/payment-disputes`,
  complete: (orderId: string) => `/api/orders/${enc(orderId)}/complete`,
  serviceDisputes: (orderId: string) => `/api/orders/${enc(orderId)}/service-disputes`,
  adminOrder: (orderId: string) => `/api/admin/orders/${enc(orderId)}`,
  adminTasks: () => '/api/admin/tasks',
  mediation: (orderId: string) => `/api/admin/orders/${enc(orderId)}/mediation`,
  ledger: () => '/api/orders/sitter/ledger',
  // SD-FULFILL
  visits: (orderId: string) => `/api/orders/${enc(orderId)}/visits`,
  visit: (orderId: string, visitId: string) => `/api/orders/${enc(orderId)}/visits/${enc(visitId)}`,
  visitAction: (orderId: string, visitId: string, action: 'start' | 'complete' | 'name') =>
    `/api/orders/${enc(orderId)}/visits/${enc(visitId)}/${action}`,
  sitterDashboard: () => '/api/visits/sitter/dashboard',
  ownerToday: () => '/api/visits/owner/today',
  checklist: (orderId: string, visitId: string) =>
    `/api/orders/${enc(orderId)}/visits/${enc(visitId)}/checklist`,
  checklistItems: (orderId: string, visitId: string) =>
    `/api/orders/${enc(orderId)}/visits/${enc(visitId)}/checklist/items`,
  checklistItem: (orderId: string, visitId: string, itemId: string) =>
    `/api/orders/${enc(orderId)}/visits/${enc(visitId)}/checklist/items/${enc(itemId)}`,
  checklistCheck: (orderId: string, visitId: string, itemId: string) =>
    `/api/orders/${enc(orderId)}/visits/${enc(visitId)}/checklist/items/${enc(itemId)}/check`,
  checklistOrder: (orderId: string, visitId: string) =>
    `/api/orders/${enc(orderId)}/visits/${enc(visitId)}/checklist/order`,
  careLog: (orderId: string, visitId: string) =>
    `/api/orders/${enc(orderId)}/visits/${enc(visitId)}/care-log`,
  careLogDraft: (orderId: string, visitId: string) =>
    `/api/orders/${enc(orderId)}/visits/${enc(visitId)}/care-log/draft`,
  careLogSubmit: (orderId: string, visitId: string) =>
    `/api/orders/${enc(orderId)}/visits/${enc(visitId)}/care-log/submit`,
  mediaUploads: (orderId: string, visitId: string) =>
    `/api/orders/${enc(orderId)}/visits/${enc(visitId)}/care-log/media-uploads`,
  mediaUploadTarget: (orderId: string, visitId: string, uploadId: string) =>
    `/api/orders/${enc(orderId)}/visits/${enc(visitId)}/care-log/media-uploads/${enc(uploadId)}/target`,
  mediaUploadComplete: (orderId: string, visitId: string, uploadId: string) =>
    `/api/orders/${enc(orderId)}/visits/${enc(visitId)}/care-log/media-uploads/${enc(uploadId)}/complete`,
  careLogMedia: (orderId: string, visitId: string, mediaId: string) =>
    `/api/orders/${enc(orderId)}/visits/${enc(visitId)}/care-log/media/${enc(mediaId)}`
} as const;

// ======================= 常用頁面 mock =======================

/** E31（公開預約頁）。匿名與登入飼主都會打；匿名時不應帶 Authorization（見 journeys/helpers trackAnonymousApi） */
export const mockBookingContext = (page: Page, ctx: BookingContext) =>
  mockApi(page, 'GET', apiPath.bookingContext(ctx.sitterId), ok(ctx));

/**
 * SP5 預約頁頁首（SD-SUPPLY §6.3）：`NOT_VERIFIED` / `UNAVAILABLE` 只回 `sitterId`、`bookability`，
 * 其他回完整檔案（未給的欄位不輸出）。頁首只依 SP5 渲染，與 E31 各自 mock。
 */
export const buildSitterPublicProfile = (
  sitterId: string,
  bookability: BookingContext['bookability'],
  profile: {
    displayName?: string;
    avatarUrl?: string;
    bio?: string;
    tags?: string[];
    serviceAreas?: { city: string; district: string }[];
  } = { displayName: '王保母' }
) =>
  bookability === 'NOT_VERIFIED' || bookability === 'UNAVAILABLE'
    ? { sitterId, bookability }
    : { sitterId, bookability, tags: [], serviceAreas: [], ...profile };

export const mockSitterPublicProfile = (
  page: Page,
  sitterId: string,
  bookability: BookingContext['bookability'] = 'BOOKABLE',
  profile?: Parameters<typeof buildSitterPublicProfile>[2]
) =>
  mockApi(
    page,
    'GET',
    apiPath.sitterPublicProfile(sitterId),
    ok(buildSitterPublicProfile(sitterId, bookability, profile))
  );

/** E2 訂單詳情（OWNER / SITTER 共用同一端點，`role` 欄決定畫面分支） */
export const mockOrderDetail = (page: Page, detail: OrderDetail) =>
  mockApi(page, 'GET', apiPath.order(detail.orderId), ok(detail));

/**
 * E3 / E4 列表。`byTab` 依 query `tab` 回不同內容（沒列到的 tab 回空清單、同一個 serverMonth），
 * 測歷史分頁篩選 / 分頁的 spec 改用函式形式自行讀 query。
 */
export function mockOrderList(
  page: Page,
  side: 'owner' | 'sitter',
  byTab: Partial<Record<'EVALUATING' | 'ACTIVE' | 'HISTORY', OrderListResponse>>,
  serverMonth = '2026-12'
): Promise<MockCalls> {
  return mockApi(
    page,
    'GET',
    side === 'owner' ? apiPath.ownerOrders() : apiPath.sitterOrders(),
    (_req, url) => {
      const tab = (url.searchParams.get('tab') ?? 'EVALUATING') as keyof typeof byTab;
      return ok(byTab[tab] ?? { content: [], page: 0, size: 20, totalElements: 0, serverMonth });
    }
  );
}

export const mockEvaluation = (page: Page, evaluation: Evaluation) =>
  mockApi(page, 'GET', apiPath.evaluation(evaluation.orderId), ok(evaluation));

/** E10 付款清單 */
export const mockPayments = (page: Page, orderId: string, payments: PaymentView[]) =>
  mockApi(page, 'GET', apiPath.payments(orderId), ok(payments));

/** E12 submission 歷史 */
export const mockSubmissions = (
  page: Page,
  orderId: string,
  paymentId: string,
  submissions: SubmissionItem[]
) => mockApi(page, 'GET', apiPath.submissions(orderId, paymentId), ok(submissions));

/**
 * E13 憑證簽名網址 + 該網址的圖片內容（接到 journeys/fixtures 的圖檔）。
 * 不接圖片的話 <img> 會真的去打 storage.googleapis.com（不在 /api catch-all 範圍內）。
 */
export async function mockProofUrl(
  page: Page,
  orderId: string,
  paymentId: string,
  submissionId: string,
  fixture = 'report-photo.jpg'
): Promise<MockCalls> {
  const url =
    `https://storage.googleapis.com/e2e-mock-bucket/payment-proofs/2026-12-01/${orderId}/${paymentId}/${submissionId}.jpg` +
    '?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Expires=300&X-Goog-Signature=e2emock';
  await serveFixtureImage(page, url, fixture);
  return mockApi(
    page,
    'GET',
    apiPath.proofUrl(orderId, paymentId, submissionId),
    ok({ url, expiresAt: '2026-12-01T02:05:00Z' })
  );
}

/** E19 變更明細 */
export const mockModification = (page: Page, orderId: string, detail: ModificationDetail) =>
  mockApi(page, 'GET', apiPath.modification(orderId, detail.modificationId), ok(detail));

/** E18 變更歷史 */
export const mockModificationHistory = (
  page: Page,
  orderId: string,
  items: NonNullable<OrderDetail['modifications']>
) => mockApi(page, 'GET', apiPath.modifications(orderId), ok(items));

/**
 * E32 / E33 試算。回應可給函式（依 body 算出不同結果）或回應陣列；精靈每次內容變動防抖 400ms 後打一次，
 * 斷言「只採用最後一次回應」時看回傳的 calls。
 */
export function mockModificationPreview(
  page: Page,
  orderId: string,
  replies: ReplySpec | ReplySpec[],
  modificationId?: string
): Promise<MockCalls> {
  return mockApi(
    page,
    'POST',
    modificationId
      ? apiPath.modificationQuotePreview(orderId, modificationId)
      : apiPath.modificationPreview(orderId),
    replies
  );
}

/** E30 */
export const mockLedger = (page: Page, ledger: Ledger | ((month: string) => Ledger)) =>
  mockApi(page, 'GET', apiPath.ledger(), (_req, url) =>
    ok(typeof ledger === 'function' ? ledger(url.searchParams.get('month') ?? '') : ledger)
  );

/** F1（回應是物件，不是陣列） */
export const mockVisits = (page: Page, list: VisitList) =>
  mockApi(page, 'GET', apiPath.visits(list.orderId), ok(list));

/** F2 服務面板 */
export const mockVisitDetail = (page: Page, detail: VisitDetail) =>
  mockApi(page, 'GET', apiPath.visit(detail.orderId, detail.visitId), ok(detail));

/** F13 日誌 */
export const mockCareLog = (page: Page, orderId: string, careLog: CareLogView) =>
  mockApi(page, 'GET', apiPath.careLog(orderId, careLog.visitId), ok(careLog));

export interface CareLogUploadMock {
  /** F16 申請槽位（body 為 `{ file: { mediaType, contentType, sizeBytes, sha256, durationSeconds? }, caption? }`） */
  slot: MockCalls;
  /** F17 取簽名目標 */
  target: MockCalls;
  /** 直傳 GCS 的 PUT（記錄 headers 與實際 bytes 數，斷言前端帶了 F17 指定的標頭） */
  put: { url: string; headers: Record<string, string>; bytes: number }[];
  /** F18 完成 */
  complete: MockCalls;
}

/**
 * 日誌媒體三段式直傳（SD-FULFILL §9.3：F16 → F17 → PUT 簽名網址 → F18）的完整 mock。
 * - target 的 headers 依 F16 宣告值產生（content-length-range 綁宣告大小），回傳的 `put` 可斷言前端照帶
 * - putStatus 可給 412（物件已存在，前端應視為已上傳直接 F18）或 403 / 500（前端應顯示「上傳失敗，請稍候重試」）
 * - complete 可給回應陣列（例：先 `orderBusyReply()` 再成功，驗「F18 ORDER_BUSY 同槽位直接重打 F18、不重傳」）
 */
export async function mockCareLogUpload(
  page: Page,
  opts: {
    orderId: string;
    visitId: string;
    slot: UploadSlot;
    media: MediaCreated;
    target?: Partial<UploadTarget>;
    putStatus?: number;
    complete?: ReplySpec | ReplySpec[];
    slotReply?: ReplySpec | ReplySpec[];
  }
): Promise<CareLogUploadMock> {
  const { orderId, visitId, slot, media } = opts;
  const uploadUrl =
    opts.target?.uploadUrl ??
    `https://storage.googleapis.com/e2e-mock-bucket/pro/2026-12-01/${orderId}/${slot.uploadId}` +
      '?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Expires=900&X-Goog-Signature=e2emock';
  const declared: { size: number; contentType: string } = { size: 0, contentType: 'image/webp' };
  const put: CareLogUploadMock['put'] = [];

  const slotCalls = await mockApi(
    page,
    'POST',
    apiPath.mediaUploads(orderId, visitId),
    opts.slotReply ??
      ((req) => {
        const file = (parseBody(req) as { file?: { sizeBytes?: number; contentType?: string } })
          ?.file;
        declared.size = file?.sizeBytes ?? 0;
        declared.contentType = file?.contentType ?? declared.contentType;
        return ok(slot, 201);
      })
  );
  const targetCalls = await mockApi(
    page,
    'GET',
    apiPath.mediaUploadTarget(orderId, visitId, slot.uploadId),
    () =>
      ok({
        uploadId: slot.uploadId,
        alreadyCompleted: false,
        uploadUrl,
        method: 'PUT',
        headers: {
          'Content-Type': declared.contentType,
          'x-goog-content-length-range': `${declared.size},${declared.size}`,
          'x-goog-if-generation-match': '0'
        },
        urlExpiresAt: slot.expiresAt,
        ...opts.target
      } satisfies UploadTarget)
  );
  await page.route(
    (url) => url.href.split('?')[0] === uploadUrl.split('?')[0],
    async (route) => {
      const req = route.request();
      if (req.method() !== 'PUT') return route.fallback();
      put.push({
        url: req.url(),
        headers: req.headers(),
        bytes: req.postDataBuffer()?.length ?? 0
      });
      return route.fulfill({ status: opts.putStatus ?? 200, body: '' });
    }
  );
  const completeCalls = await mockApi(
    page,
    'POST',
    apiPath.mediaUploadComplete(orderId, visitId, slot.uploadId),
    opts.complete ?? ok(media, 201)
  );
  return { slot: slotCalls, target: targetCalls, put, complete: completeCalls };
}
