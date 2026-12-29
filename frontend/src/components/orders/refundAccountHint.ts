/** 付款區塊檢視者角色（SD-ORDER §9.2「退款帳號提示」、§11.4）：飼主 / 保母頁取 E2 `role`，ADMIN 頁固定 `ADMIN` */
export type PaymentViewerRole = 'OWNER' | 'SITTER' | 'ADMIN';

export const REFUND_ACCOUNT_HINT_SITTER = '退款帳號請與飼主自行聯繫';
export const REFUND_ACCOUNT_HINT_OWNER = '請將退款帳號提供給保母';

const HINT_STATUSES = new Set(['UNPAID', 'SUBMITTED']);

/**
 * 退款帳號提示（PRD-007 AC-1.2、SD-ORDER §9.2 / M40）：只看 `purpose` + `status` + 檢視者角色，
 * 不看 `direction`、`method` 與訂單狀態。只有 `MODIFICATION_REFUND` 且 `UNPAID` / `SUBMITTED`
 * 時對 SITTER / OWNER 回文案；其他（含 ADMIN、`ADMIN_ADJUSTMENT`、`VERIFIED`、`VOID`、CHARGE、未知值）回 null。
 */
export const refundAccountHint = (
  purpose: string | null | undefined,
  status: string | null | undefined,
  viewerRole: string | null | undefined
): string | null => {
  if (purpose !== 'MODIFICATION_REFUND' || !status || !HINT_STATUSES.has(status)) return null;
  if (viewerRole === 'SITTER') return REFUND_ACCOUNT_HINT_SITTER;
  if (viewerRole === 'OWNER') return REFUND_ACCOUNT_HINT_OWNER;
  return null;
};
