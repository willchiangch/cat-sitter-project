/**
 * 狀態碼 → 中文顯示文字的唯一對照表（SD-FRONTEND-SPEC §6.4）。
 *
 * 畫面上任何狀態文字一律從這裡取，新增狀態碼時只改這一個檔案。查無對照時顯示「未知狀態」而不是英文碼。
 * 2026-11-22：訂單只剩 baseline §3.1 七個主狀態（刪除已廢止的 PAID / MODIFYING / REFUND_VERIFY），
 * 行程移除舊值 CONFIRMED；新增付款、憑證、變更、照護日誌子流程狀態。
 */

import type { ModificationEndedReason, QuestionnaireExemptReason } from '../../api/orderApi';
const UNKNOWN = '未知狀態';

/** 訂單 orders.status（baseline §3.1） */
export const ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING: '待評估',
  PENDING_PAYMENT: '待付款',
  CONFIRMED: '已確認',
  IN_PROGRESS: '服務進行中',
  DISPUTED: '爭議處理中',
  COMPLETED: '已結案',
  CANCELLED: '已取消'
};

/** 付款 payments.status（baseline §3.3） */
export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  UNPAID: '待付款',
  SUBMITTED: '待核對',
  VERIFIED: '已確認',
  VOID: '已作廢'
};

/** 憑證 payment_submissions.status（baseline §3.3） */
export const SUBMISSION_STATUS_LABELS: Record<string, string> = {
  SUBMITTED: '待核對',
  ACCEPTED: '已確認',
  REJECTED: '已駁回'
};

/** 變更 modification_requests.status（baseline §3.4） */
export const MODIFICATION_STATUS_LABELS: Record<string, string> = {
  REQUESTED: '待保母報價',
  QUOTED: '待飼主回應',
  AWAITING_SUPPLEMENT: '待補款',
  AWAITING_REFUND: '待退款',
  SETTLED: '已生效',
  REJECTED: '已拒絕',
  WITHDRAWN: '已撤回',
  EXPIRED: '已逾期'
};

/** 照護日誌 visit_service_reports.status（PRD-022）；逾期為衍生狀態 */
export const CARE_LOG_STATUS_LABELS: Record<string, string> = {
  DRAFT: '草稿',
  SUBMITTED: '已送出'
};
export const CARE_LOG_EXPIRED_LABEL = '已逾期，未送出';

/** 行程 visits.status（baseline §6） */
export const VISIT_STATUS_LABELS: Record<string, string> = {
  PENDING: '待執行',
  IN_PROGRESS: '執行中',
  DONE: '已完工',
  CLOSED_BY_SYSTEM: '系統結案',
  CANCELLED: '已取消'
};
/** `DONE` 且完成來源 `SYSTEM` 的加註（PRD-008 BR-17、SD-FULFILL） */
export const VISIT_AUTO_COMPLETED_NOTE = '系統自動結束';

/**
 * 保母認證 kyc_standings.kyc_status（SD-TRUST §9.2 / PRD-017 BR-14 徽章字；保母端與 ADMIN 端同一組）。
 * `REJECTED` 為「未通過」（SD-TRUST 定案；SD-FRONTEND-SPEC §6.4 表內舊字「被駁回」以模組 SD 為準）。
 */
export const KYC_STATUS_LABELS: Record<string, string> = {
  UNVERIFIED: '未認證',
  PENDING_REVIEW: '審核中',
  VERIFIED: '已認證',
  REJECTED: '未通過',
  SUSPENDED: '已停權'
};

/** 單筆 KYC 申請 kyc_records.status（管理端審核） */
export const KYC_RECORD_STATUS_LABELS: Record<string, string> = {
  PENDING: '待審核',
  APPROVED: '已通過',
  REJECTED: '被駁回'
};

/** 變更類型（E17 `type`） */
export const MODIFICATION_TYPE_LABELS: Record<string, string> = {
  CHANGE: '變更行程',
  CANCEL_ALL: '整筆取消'
};

/** 付款用途（E10 `purpose`）；畫面標題用 */
export const PAYMENT_PURPOSE_LABELS: Record<string, string> = {
  INITIAL: '訂單付款',
  SUPPLEMENT: '補款',
  MODIFICATION_REFUND: '退款',
  ADMIN_ADJUSTMENT: '平台調整'
};

/** 發起方 / 操作方 */
export const PARTY_LABELS: Record<string, string> = {
  OWNER: '飼主',
  SITTER: '保母',
  ADMIN: '平台',
  SYSTEM: '系統'
};

/** 取消原因（E2 `cancellation.reasonCode`，SD-ORDER §6.3） */
export const CANCEL_REASON_LABELS: Record<string, string> = {
  OWNER_WITHDRAWN: '飼主已撤回預約',
  SITTER_DECLINED: '保母已婉拒此預約',
  REVIEW_EXPIRED: '保母未於期限內回覆，預約已自動取消',
  SITTER_CANCELLED: '保母已取消訂單',
  PAYMENT_EXPIRED: '付款逾期，訂單已取消',
  ADMIN_VOIDED: '平台已作廢付款，訂單已取消',
  MODIFICATION: '訂單已因變更取消',
  ADMIN_MEDIATED: '平台調解後取消'
};

/** ADMIN 待辦類型（E28 `type`；PRD-020 §4.2 字面） */
export const ADMIN_TASK_TYPE_LABELS: Record<string, string> = {
  INITIAL_PAYMENT_UNVERIFIED: '首次付款待核對',
  MODIFICATION_PAYMENT_DISPUTE: '款項爭議',
  SERVICE_DISPUTE: '服務爭議'
};
export const ADMIN_TASK_STATUS_LABELS: Record<string, string> = {
  OPEN: '待處理',
  RESOLVED: '已處理'
};
/** ADMIN 待辦處理結果（E27 / E28 `resolution`；PRD-020 §4.2 字面） */
export const ADMIN_TASK_RESOLUTION_LABELS: Record<string, string> = {
  SITTER_VERIFIED: '保母已確認',
  SITTER_REJECTED: '保母已駁回',
  ADMIN_VOIDED: '平台已作廢',
  ADMIN_MEDIATED: '平台已調解'
};

/** 調解結果（E2 / E27 `mediation.outcome`；PRD-020 §4.6） */
export const MEDIATION_OUTCOME_LABELS: Record<string, string> = {
  COMPLETED: '已結案',
  CANCELLED: '已取消'
};

const label = (map: Record<string, string>, status: string | null | undefined) =>
  (status && map[status]) || UNKNOWN;

export const orderStatusLabel = (s: string | null | undefined) => label(ORDER_STATUS_LABELS, s);
export const paymentStatusLabel = (s: string | null | undefined) => label(PAYMENT_STATUS_LABELS, s);
export const submissionStatusLabel = (s: string | null | undefined) =>
  label(SUBMISSION_STATUS_LABELS, s);
export const modificationStatusLabel = (s: string | null | undefined) =>
  label(MODIFICATION_STATUS_LABELS, s);
export const careLogStatusLabel = (s: string | null | undefined) =>
  label(CARE_LOG_STATUS_LABELS, s);
export const visitStatusLabel = (s: string | null | undefined) => label(VISIT_STATUS_LABELS, s);
export const kycStatusLabel = (s: string | null | undefined) => label(KYC_STATUS_LABELS, s);
export const kycRecordStatusLabel = (s: string | null | undefined) =>
  label(KYC_RECORD_STATUS_LABELS, s);
export const modificationTypeLabel = (s: string | null | undefined) =>
  label(MODIFICATION_TYPE_LABELS, s);
export const paymentPurposeLabel = (s: string | null | undefined) =>
  label(PAYMENT_PURPOSE_LABELS, s);
export const partyLabel = (s: string | null | undefined) => label(PARTY_LABELS, s);
export const cancelReasonLabel = (s: string | null | undefined) => label(CANCEL_REASON_LABELS, s);
export const adminTaskTypeLabel = (s: string | null | undefined) =>
  label(ADMIN_TASK_TYPE_LABELS, s);
export const adminTaskStatusLabel = (s: string | null | undefined) =>
  label(ADMIN_TASK_STATUS_LABELS, s);
export const adminTaskResolutionLabel = (s: string | null | undefined) =>
  label(ADMIN_TASK_RESOLUTION_LABELS, s);
export const mediationOutcomeLabel = (s: string | null | undefined) =>
  label(MEDIATION_OUTCOME_LABELS, s);

/**
 * 調解結束的變更（PRD-020 BR-19、SD-ORDER §9.2）：`REJECTED` 且 `endedReason=ADMIN_MEDIATED`。
 * 不是新狀態碼（`data-status` 仍為 `REJECTED`）；三個頁面一律經此判斷，不得各自寫條件。
 */
export const isMediatedModification = (
  status: string | null | undefined,
  endedReason?: ModificationEndedReason | null
): boolean => status === 'REJECTED' && endedReason === 'ADMIN_MEDIATED';

export const MODIFICATION_MEDIATED_LABEL = '平台調解結束';
/** 調解結束說明：一律同一句，不依變更內容分流（SD-ORDER §9.2） */
export const MODIFICATION_MEDIATED_NOTE = '已取消的行程維持取消，款項以平台調解結果為準';
/** 調解結束變更在協商頁差額後的加註（PRD-020 AC-3.7）；全形括號，與金額間不加空白 */
export const MODIFICATION_NOT_EXECUTED_SUFFIX = '（未執行）';

/** 變更狀態顯示文字（狀態碼, 衍生 `endedReason`）；非調解結束沿用 `modificationStatusLabel` */
export const modificationDisplayLabel = (
  status: string | null | undefined,
  endedReason?: ModificationEndedReason | null
): string =>
  isMediatedModification(status, endedReason)
    ? MODIFICATION_MEDIATED_LABEL
    : modificationStatusLabel(status);

/** 變更狀態 chip 的衍生屬性（`StatusChip` `dataAttrs`）：調解結束帶 `data-ended-reason` */
export const modificationChipDataAttrs = (
  status: string | null | undefined,
  endedReason?: ModificationEndedReason | null
): Record<`data-${string}`, string> | undefined =>
  isMediatedModification(status, endedReason)
    ? { 'data-ended-reason': 'ADMIN_MEDIATED' }
    : undefined;

/** 行程狀態完整文字：`DONE` + `SYSTEM` 另加「系統自動結束」 */
export const visitStatusFullLabel = (
  status: string | null | undefined,
  completionSource?: string | null
): string =>
  status === 'DONE' && completionSource === 'SYSTEM'
    ? `${visitStatusLabel(status)}（${VISIT_AUTO_COMPLETED_NOTE}）`
    : visitStatusLabel(status);

/** 問卷免填原因（E5 `questionnaire.exemptReason`，SD-ORDER §9.2）：三值明確對映，不得以二分寫法推導 */
export const QUESTIONNAIRE_EXEMPT_LABELS: Record<QuestionnaireExemptReason, string> = {
  REGULAR_OWNER: '免填：熟客',
  SITTER_LISTED: '免填：熟客名單',
  NO_ACTIVE_QUESTIONS: '免填：保母無題目'
};
export const QUESTIONNAIRE_EXEMPT_FALLBACK = '免填';

const warnedExemptReasons = new Set<string>();

/** 未知值只顯示「免填」並 console.warn（同一值只警告一次；不得落入「保母無題目」） */
export const questionnaireExemptLabel = (reason: string | null | undefined): string => {
  const text =
    reason && Object.hasOwn(QUESTIONNAIRE_EXEMPT_LABELS, reason)
      ? QUESTIONNAIRE_EXEMPT_LABELS[reason as QuestionnaireExemptReason]
      : undefined;
  if (text) return text;
  const key = String(reason);
  if (!warnedExemptReasons.has(key)) {
    warnedExemptReasons.add(key);
    console.warn('[questionnaireExemptLabel] unknown exemptReason', reason);
  }
  return QUESTIONNAIRE_EXEMPT_FALLBACK;
};
