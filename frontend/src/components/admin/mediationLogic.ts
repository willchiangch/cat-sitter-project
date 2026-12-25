import type { MediationRequest, OrderVisitItem } from '../../api/orderApi';
import { stripText } from '../../utils/text';

/**
 * 調解畫面的純函式（SD-ORDER §9.1 `/admin/orders/:orderId`、§9.2 調解確認框；PRD-020 §4.5）。
 */

export type MediationOutcome = 'COMPLETED' | 'CANCELLED';

/** 預估結果只依同一次 E27 `visits[]`：任一 `DONE` / `CLOSED_BY_SYSTEM` → 結案，否則取消（不另呼叫 API） */
export const predictMediationOutcome = (visits: OrderVisitItem[] | undefined): MediationOutcome =>
  (visits ?? []).some((v) => v.status === 'DONE' || v.status === 'CLOSED_BY_SYSTEM')
    ? 'COMPLETED'
    : 'CANCELLED';

export const mediationOutcomeHint = (outcome: MediationOutcome): string =>
  `依目前行程，送出後訂單將${outcome === 'COMPLETED' ? '結案' : '取消'}`;

export const MEDIATION_AMOUNT_MAX = 999999;
export const MEDIATION_BASIS_MAX = 500;
export const MEDIATION_AMOUNT_ERROR = '調解退款須為 1 至 999,999 的整數';

/**
 * 調解退款欄（選填）：空白（strip 後）= 不登記；其餘須為 1–999,999 的整數（只接受半形數字，不截斷輸入，
 * SD-FRONTEND-SPEC §2.9）。
 */
export const parseMediationAmount = (raw: string): { valid: boolean; amount?: number } => {
  const v = stripText(raw);
  if (v === '') return { valid: true };
  if (!/^[0-9]+$/.test(v)) return { valid: false };
  const n = Number(v);
  return n >= 1 && n <= MEDIATION_AMOUNT_MAX ? { valid: true, amount: n } : { valid: false };
};

/**
 * E29 body：頂層 `basis` 為 strip 後的依據；有 `SUBMITTED` 退款才帶 `refundDecisions`；
 * 有填調解退款時 `adjustment` 另帶 `basis`（M35 過渡 O-9，後端以頂層為準；M36 移除）。
 */
export const buildMediationRequest = (input: {
  basis: string;
  amount?: number;
  refundDecisions: { paymentId: string; exported: boolean }[];
}): MediationRequest => {
  const basis = stripText(input.basis);
  return {
    basis,
    ...(input.refundDecisions.length ? { refundDecisions: input.refundDecisions } : {}),
    ...(input.amount !== undefined ? { adjustment: { amount: input.amount, basis } } : {})
  };
};
