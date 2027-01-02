import type {
  AccountSnapshot,
  BookingContext,
  BookingPlan,
  CreateOrderResponse,
  Evaluation,
  Ledger,
  ModificationDetail,
  ModificationPreview,
  OrderCardDto,
  OrderDetail,
  OrderGroup,
  OrderListResponse,
  OrderVisitItem,
  PaymentView,
  SubmissionItem
} from '../../src/api/orderApi';
import type {
  CareLogQuota,
  CareLogView,
  DashboardCard,
  MediaCreated,
  MediaItem,
  UploadSlot,
  UploadTarget,
  VisitDetail,
  VisitList,
  VisitRow
} from '../../src/api/fulfillApi';

/**
 * mock spec 用的回應樣板（SD-ORDER §6.3、SD-FULFILL §6.3 新契約），型別直接取自 `src/api/*`，
 * 契約一改 tsc 就會紅。每個 builder 只給「畫面能正常渲染」的最小預設值，測試關心的欄位一律由 overrides 明確給，
 * 不要依賴預設值做斷言（預設值改了不應讓別的 spec 的斷言意外通過）。
 *
 * 時間規則（SD-ORDER §9.2）：畫面「今天」、期限、可用動作一律看回應的 `serverTime` / `serverMonth`，
 * 不看瀏覽器時間。所以 fixture 預設 serverTime 是固定常數 {@link MOCK_SERVER_TIME}，需要不同「現在」的
 * spec 自己帶 serverTime，並讓所有日期欄位跟著它算（{@link taipeiDate} / {@link addDaysYmd}）。
 *
 * null 欄位規則（SD-ORDER §6.1 `non-null`）：後端不輸出 null 欄位，fixture 也不要放 `null`，用省略表示。
 */

/** fixture 預設的伺服器時間：2026-12-01 10:00（Asia/Taipei） */
export const MOCK_SERVER_TIME = '2026-12-01T02:00:00Z';

/** ISO instant → Asia/Taipei 的 `YYYY-MM-DD` */
export function taipeiDate(iso: string): string {
  return new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` 加減天數（純日期運算，不受時區影響） */
export function addDaysYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** ISO instant 加減分鐘 */
export function addMinutesIso(iso: string, minutes: number): string {
  return new Date(Date.parse(iso) + minutes * 60_000).toISOString();
}

/** Asia/Taipei 的 `YYYY-MM`（E3 / E4 / E30 的 serverMonth） */
export function taipeiMonth(iso: string): string {
  return taipeiDate(iso).slice(0, 7);
}

const MOCK_TODAY = taipeiDate(MOCK_SERVER_TIME);

// ---------------- E31 booking-context ----------------

export function buildBookingPlan(overrides: Partial<BookingPlan> = {}): BookingPlan {
  return {
    planId: 'plan-1',
    title: '到府貓咪照護',
    unitPrice: 600,
    petTypes: ['CAT'],
    ...overrides
  };
}

export function buildBookingContext(overrides: Partial<BookingContext> = {}): BookingContext {
  return {
    sitterId: 'sitter-1',
    bookability: 'BOOKABLE',
    plans: [buildBookingPlan()],
    serverTime: MOCK_SERVER_TIME,
    ...overrides
  };
}

// ---------------- E1 ----------------

export function buildCreateOrderResponse(
  overrides: Partial<CreateOrderResponse> = {}
): CreateOrderResponse {
  return {
    orderId: 'order-1',
    status: 'PENDING',
    baseAmount: 600,
    reviewExpiresAt: `${addDaysYmd(MOCK_TODAY, 1)}T16:00:00Z`,
    questionnaireStatus: 'COMPLETED',
    ...overrides
  };
}

// ---------------- E2 ----------------

export function buildOrderGroup(overrides: Partial<OrderGroup> = {}): OrderGroup {
  return {
    orderItemId: 'item-1',
    planId: 'plan-1',
    planTitle: '到府貓咪照護',
    unitPrice: 600,
    dates: [addDaysYmd(MOCK_TODAY, 3)],
    dailyCount: 1,
    pets: [{ petId: 'pet-1', name: '小橘', type: 'CAT', deleted: false }],
    ...overrides
  };
}

export function buildOrderVisitItem(overrides: Partial<OrderVisitItem> = {}): OrderVisitItem {
  return {
    visitId: 'visit-1',
    serviceDate: addDaysYmd(MOCK_TODAY, 3),
    planId: 'plan-1',
    status: 'PENDING',
    careLogSubmitted: false,
    ...overrides
  };
}

/**
 * E2 訂單詳情。`role` 決定畫面走飼主 / 保母分支；`allowedActions` 決定按鈕是否出現（畫面不自行判斷），
 * 測按鈕的 spec 必須明確給 allowedActions。`completionHint` 只對 OWNER 且 `IN_PROGRESS` 有意義。
 */
export function buildOrderDetail(overrides: Partial<OrderDetail> = {}): OrderDetail {
  const group = buildOrderGroup();
  return {
    orderId: 'order-1',
    status: 'PENDING',
    role: 'OWNER',
    counterpart: { userId: 'sitter-1', displayName: '王保母' },
    firstServiceDate: group.dates[0],
    lastServiceDate: group.dates[group.dates.length - 1],
    reviewExpiresAt: `${addDaysYmd(MOCK_TODAY, 1)}T16:00:00Z`,
    baseAmount: 600,
    groups: [group],
    visits: [buildOrderVisitItem()],
    questionnaireStatus: 'COMPLETED',
    payments: [],
    serverTime: MOCK_SERVER_TIME,
    allowedActions: [],
    ...overrides
  };
}

// ---------------- E3 / E4 ----------------

export function buildOrderCard(overrides: Partial<OrderCardDto> = {}): OrderCardDto {
  return {
    orderId: 'order-1',
    status: 'PENDING',
    counterpartName: '王保母',
    firstServiceDate: addDaysYmd(MOCK_TODAY, 3),
    lastServiceDate: addDaysYmd(MOCK_TODAY, 3),
    baseAmount: 600,
    hasOpenModification: false,
    createdAt: MOCK_SERVER_TIME,
    ...overrides
  };
}

/** E3 / E4 分頁回應；`serverMonth` 預設由 MOCK_SERVER_TIME 推得 */
export function buildOrderList(
  content: OrderCardDto[] = [],
  overrides: Partial<Omit<OrderListResponse, 'content'>> = {}
): OrderListResponse {
  return {
    content,
    page: 0,
    size: 20,
    totalElements: content.length,
    serverMonth: taipeiMonth(MOCK_SERVER_TIME),
    ...overrides
  };
}

// ---------------- E5 ----------------

export function buildEvaluation(overrides: Partial<Evaluation> = {}): Evaluation {
  return {
    orderId: 'order-1',
    status: 'PENDING',
    reviewExpiresAt: `${addDaysYmd(MOCK_TODAY, 1)}T16:00:00Z`,
    baseAmount: 600,
    owner: { displayName: '林飼主' },
    isRegularOwner: false,
    groups: [buildOrderGroup()],
    questionnaire: { status: 'COMPLETED', answers: [] },
    precheck: {
      subscriptionLocked: false,
      quotaReached: false,
      payoutAccountMissing: false,
      reviewExpired: false,
      planAllowsAdjustment: true
    },
    serverTime: MOCK_SERVER_TIME,
    ...overrides
  };
}

// ---------------- E10 / E12 ----------------

/** mock 預設的收款帳號快照 X（與 journeys/helpers `DEFAULT_PAYOUT_ACCOUNT` 同值） */
export const MOCK_ACCOUNT_SNAPSHOT: Readonly<Required<AccountSnapshot>> = Object.freeze({
  bankCode: '812',
  branch: '台北分行',
  accountNumber: '12345678901',
  accountName: '王小明'
});

/**
 * 依 SD-ORDER §6.3 E10「快照可見規則」（M41）判斷當事人（付款方 / 收款方）視角是否回 `accountSnapshot`：
 * 只有 CHARGE 且 `UNPAID` / `SUBMITTED`。ADMIN 不論狀態都回（CHARGE），不適用本函式。
 */
export const partySnapshotVisible = (p: Pick<PaymentView, 'direction' | 'status'>): boolean =>
  p.direction === 'CHARGE' && (p.status === 'UNPAID' || p.status === 'SUBMITTED');

/**
 * E10 / E27 payment。`accountSnapshot` 預設依「當事人視角」快照可見規則（{@link partySnapshotVisible}）：
 * CHARGE 且 `UNPAID` / `SUBMITTED` 帶 {@link MOCK_ACCOUNT_SNAPSHOT}，`VERIFIED` / `VOID` 或 REFUND 一律省略
 * （§6.1 null 不輸出 → 欄位不存在）。ADMIN 頁的 mock（CHARGE 不論狀態皆四欄）請明確傳
 * `accountSnapshot: MOCK_ACCOUNT_SNAPSHOT`（或 {@link asAdminPayment}）；overrides 明確給的 `accountSnapshot` 一律保留。
 */
export function buildPayment(overrides: Partial<PaymentView> = {}): PaymentView {
  const base: PaymentView = {
    paymentId: 'payment-1',
    direction: 'CHARGE',
    purpose: 'INITIAL',
    method: 'BANK_TRANSFER',
    amount: 600,
    status: 'UNPAID',
    dueAt: addMinutesIso(MOCK_SERVER_TIME, 24 * 60),
    createdAt: MOCK_SERVER_TIME,
    allowedActions: [],
    ...overrides
  };
  if (!('accountSnapshot' in overrides) && partySnapshotVisible(base))
    base.accountSnapshot = { ...MOCK_ACCOUNT_SNAPSHOT };
  return base;
}

/** ADMIN 視角（E27 / ADMIN 呼叫 E10）：CHARGE 不論狀態皆帶快照；REFUND 不帶（SD-ORDER E10 快照可見規則 ADMIN 列） */
export const asAdminPayment = (
  p: PaymentView,
  account: AccountSnapshot = MOCK_ACCOUNT_SNAPSHOT
): PaymentView => (p.direction === 'CHARGE' ? { ...p, accountSnapshot: { ...account } } : p);

/**
 * 當事人視角（飼主 / 保母）：依快照可見規則移除 `accountSnapshot`（例：測試中途把 mock 狀態改成 VERIFIED / VOID 時用）。
 * 回傳新物件，不改動輸入。
 */
export function asPartyPayment(p: PaymentView): PaymentView {
  if (partySnapshotVisible(p)) return p;
  const copy = { ...p };
  delete copy.accountSnapshot;
  return copy;
}

export function buildSubmission(overrides: Partial<SubmissionItem> = {}): SubmissionItem {
  return {
    submissionId: 'submission-1',
    status: 'SUBMITTED',
    lastFive: '12345',
    submittedAt: MOCK_SERVER_TIME,
    disclaimerAgreedAt: MOCK_SERVER_TIME,
    voided: false,
    ...overrides
  };
}

// ---------------- E19 / E32 / E33 ----------------

export function buildModificationDetail(
  overrides: Partial<ModificationDetail> = {}
): ModificationDetail {
  return {
    modificationId: 'mod-1',
    type: 'CHANGE',
    status: 'REQUESTED',
    initiatedBy: 'OWNER',
    reason: '行程調整',
    requestedContent: { removeVisitIds: [], addItems: [] },
    expiresAt: addMinutesIso(MOCK_SERVER_TIME, 72 * 60),
    allowedActions: [],
    ...overrides
  };
}

/**
 * E32 / E33 試算回應。預設 systemAmount = newTotalAmount = currentTotalAmount、diff = 0；
 * 金額相關 spec 請整組給（systemAmount / newTotalAmount / netPaid / diff 由後端一次算出，畫面不自行加總）。
 */
export function buildModificationPreview(
  overrides: Partial<ModificationPreview> = {}
): ModificationPreview {
  return {
    type: 'CHANGE',
    removeVisitIds: [],
    breakdown: { kept: [], added: [] },
    systemAmount: 600,
    surchargeAmount: 0,
    discountAmount: 0,
    newTotalAmount: 600,
    currentTotalAmount: 600,
    netPaid: 600,
    diff: 0,
    computedAt: MOCK_SERVER_TIME,
    ...overrides
  };
}

// ---------------- E30 ----------------

export function buildLedger(overrides: Partial<Ledger> = {}): Ledger {
  const month = taipeiMonth(MOCK_SERVER_TIME);
  return { month, serverMonth: month, totalIncome: 0, orders: [], ...overrides };
}

// ---------------- F1 / F2 / F6 / F7 ----------------

/**
 * F1 VisitRow。`careLog.deadlineAt` 只在 DONE 時有值（= completedAt + CARE_LOG_EDIT_HOURS），
 * 傳 status=DONE 時請一併給 completedAt 與 careLog（{@link buildDoneVisitRow} 已處理）。
 */
export function buildVisitRow(overrides: Partial<VisitRow> = {}): VisitRow {
  return {
    visitId: 'visit-1',
    orderItemId: 'item-1',
    planId: 'plan-1',
    serviceDate: addDaysYmd(MOCK_TODAY, 3),
    sequenceInDay: 1,
    slotsInDay: 1,
    name: '到府貓咪照護',
    status: 'PENDING',
    zombieAt: `${addDaysYmd(MOCK_TODAY, 4)}T16:00:00Z`,
    careLog: {},
    checklist: { total: 0, completed: 0, items: [] },
    ...overrides
  };
}

/** 已結束（DONE）的行程：completedAt 預設 MOCK_SERVER_TIME 前 1 小時，日誌期限 = completedAt + editHours */
export function buildDoneVisitRow(
  overrides: Partial<VisitRow> = {},
  opts: { editHours?: number; role?: 'SITTER' | 'OWNER'; submitted?: boolean } = {}
): VisitRow {
  const completedAt = overrides.completedAt ?? addMinutesIso(MOCK_SERVER_TIME, -60);
  const deadlineAt = addMinutesIso(completedAt, (opts.editHours ?? 24) * 60);
  const careLog =
    opts.role === 'OWNER'
      ? { submitted: !!opts.submitted, deadlineAt }
      : {
          ...(opts.submitted ? { status: 'SUBMITTED' } : {}),
          deadlineAt,
          expired: Date.parse(deadlineAt) <= Date.parse(MOCK_SERVER_TIME)
        };
  // zombieAt 只在 PENDING 輸出
  const base = buildVisitRow();
  delete base.zombieAt;
  return {
    ...base,
    status: 'DONE',
    startedAt: addMinutesIso(completedAt, -60),
    completedAt,
    completionSource: 'SITTER',
    careLog,
    ...overrides
  };
}

/** F1 回應是物件 `{ orderId, orderStatus, visits }`（不再是陣列，SD-FULFILL §6.3） */
export function buildVisitList(
  visits: VisitRow[] = [buildVisitRow()],
  overrides: Partial<Omit<VisitList, 'visits'>> = {}
): VisitList {
  return { orderId: 'order-1', orderStatus: 'CONFIRMED', visits, ...overrides };
}

export function buildVisitDetail(overrides: Partial<VisitDetail> = {}): VisitDetail {
  return {
    ...buildVisitRow(),
    defaultName: '到府貓咪照護 第 1 次',
    orderId: 'order-1',
    orderStatus: 'CONFIRMED',
    owner: { userId: 'owner-1', displayName: '林飼主' },
    pets: [{ petId: 'pet-1', name: '小橘' }],
    allowedActions: [],
    dateReached: false,
    zombieDeadlinePassed: false,
    ...overrides
  };
}

export function buildDashboardCard(overrides: Partial<DashboardCard> = {}): DashboardCard {
  return {
    visitId: 'visit-1',
    orderId: 'order-1',
    serviceDate: MOCK_TODAY,
    name: '到府貓咪照護',
    status: 'PENDING',
    zombieDeadlinePassed: false,
    counterpart: { userId: 'owner-1', displayName: '林飼主' },
    pets: [{ petId: 'pet-1', name: '小橘' }],
    ...overrides
  };
}

// ---------------- F13–F18 ----------------

export function buildCareLogQuota(overrides: Partial<CareLogQuota> = {}): CareLogQuota {
  return {
    planTier: 'PRO',
    imageLimit: 10,
    imageUsed: 0,
    videoLimit: 2,
    videoUsed: 0,
    ...overrides
  };
}

/** F13 MediaItem；`url` 用 storage.googleapis.com 形狀，mock spec 以 serveFixtureImage 接到本機圖檔 */
export function buildMediaItem(overrides: Partial<MediaItem> = {}): MediaItem {
  const mediaId = overrides.mediaId ?? 'media-1';
  return {
    mediaId,
    mediaType: 'IMAGE',
    sizeBytes: 8655,
    uploadedAt: MOCK_SERVER_TIME,
    url: mockSignedUrl(`pro/${MOCK_TODAY}/order-1/${mediaId}.webp`),
    urlExpiresAt: addMinutesIso(MOCK_SERVER_TIME, 15),
    purged: false,
    ...overrides
  };
}

/**
 * F13 日誌。SITTER 檢視含 status / deadlineAt / editable / submittable / quota；
 * OWNER / ADMIN 檢視只有 visitId / visitName / serviceDate / careLogId / text / submittedAt / media
 * （用 {@link buildOwnerCareLog}，不要把 SITTER 專屬欄位餵給飼主頁）。
 */
export function buildSitterCareLog(overrides: Partial<CareLogView> = {}): CareLogView {
  return {
    visitId: 'visit-1',
    visitName: '到府貓咪照護',
    serviceDate: MOCK_TODAY,
    deadlineAt: addMinutesIso(MOCK_SERVER_TIME, 23 * 60),
    expired: false,
    editable: true,
    submittable: false,
    quota: buildCareLogQuota(),
    media: [],
    ...overrides
  };
}

export function buildOwnerCareLog(overrides: Partial<CareLogView> = {}): CareLogView {
  return {
    visitId: 'visit-1',
    visitName: '到府貓咪照護',
    serviceDate: MOCK_TODAY,
    careLogId: 'care-log-1',
    text: '今天小橘吃完乾糧，精神很好。',
    submittedAt: MOCK_SERVER_TIME,
    media: [],
    ...overrides
  };
}

export function buildUploadSlot(overrides: Partial<UploadSlot> = {}): UploadSlot {
  return {
    uploadId: 'upload-1',
    receivedAt: MOCK_SERVER_TIME,
    expiresAt: addMinutesIso(MOCK_SERVER_TIME, 30),
    ...overrides
  };
}

/** F17 簽發目標；headers 依 SD-FULFILL §6.3（content-length-range 綁宣告大小、if-generation-match=0） */
export function buildUploadTarget(
  sizeBytes: number,
  contentType: string,
  overrides: Partial<UploadTarget> = {}
): UploadTarget {
  const uploadId = overrides.uploadId ?? 'upload-1';
  return {
    uploadId,
    alreadyCompleted: false,
    uploadUrl: mockSignedUrl(`pro/${MOCK_TODAY}/order-1/${uploadId}.webp`),
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
      'x-goog-content-length-range': `${sizeBytes},${sizeBytes}`,
      'x-goog-if-generation-match': '0'
    },
    urlExpiresAt: addMinutesIso(MOCK_SERVER_TIME, 15),
    ...overrides
  };
}

export function buildMediaCreated(overrides: Partial<MediaCreated> = {}): MediaCreated {
  return {
    mediaId: 'media-1',
    mediaType: 'IMAGE',
    sizeBytes: 8655,
    uploadedAt: MOCK_SERVER_TIME,
    careLogId: 'care-log-1',
    quota: buildCareLogQuota({ imageUsed: 1 }),
    ...overrides
  };
}

/** storage.googleapis.com 形狀的假簽名網址（mock spec 必須自行 route 它，否則會真的打到 GCS） */
export function mockSignedUrl(objectPath: string, bucket = 'e2e-mock-bucket'): string {
  return (
    `https://storage.googleapis.com/${bucket}/${objectPath}` +
    '?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Expires=900&X-Goog-Signature=e2emock'
  );
}
