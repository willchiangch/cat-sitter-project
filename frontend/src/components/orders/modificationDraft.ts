import type {
  ModificationAddItem,
  ModificationContent,
  ModificationEndedReason,
  OrderDetail,
  QuoteModificationRequest
} from '../../api/orderApi';
import { formatMoney } from '../../utils/money';
import { isMediatedModification, MODIFICATION_NOT_EXECUTED_SUFFIX } from '../ui/statusLabels';
import { stripText } from '../../utils/text';

export interface ModificationDraft {
  removeVisitIds: string[];
  addItems: ModificationAddItem[];
}

/** 本訂單的方案（E2 groups 依 planId 去重）與毛孩（各群組毛孩聯集，排除已刪除） */
export const orderPlansAndPets = (detail: OrderDetail) => {
  const plans = new Map<
    string,
    { planId: string; title: string; unitPrice?: number; from?: string; to?: string }
  >();
  const pets = new Map<string, { petId: string; name: string }>();
  for (const g of detail.groups ?? []) {
    if (!plans.has(g.planId))
      plans.set(g.planId, {
        planId: g.planId,
        title: g.planTitle,
        unitPrice: g.unitPrice,
        from: g.bookableFrom,
        to: g.bookableTo
      });
    for (const p of g.pets) if (!p.deleted) pets.set(p.petId, { petId: p.petId, name: p.name });
  }
  return { plans: [...plans.values()], pets: [...pets.values()] };
};

/** 解析不到行程時的顯示文字；不得退回顯示 visitId（TS-JOURNEY-04 J4-16） */
export const UNKNOWN_VISIT_LABEL = '已移除的行程';

/**
 * 協商頁「減少」清單文字：「{服務日期} {方案名稱}」。
 * 先取 E19 removeVisits（含已取消行程），再退回 E2 visits[] / groups[]（只含有效行程），都找不到才顯示固定文字。
 */
export const removedVisitLabels = (content: ModificationContent, detail: OrderDetail): string[] => {
  const resolved = new Map((content.removeVisits ?? []).map((v) => [v.visitId, v]));
  const visits = new Map((detail.visits ?? []).map((v) => [v.visitId, v]));
  const plans = new Map((detail.groups ?? []).map((g) => [g.planId, g.planTitle]));
  return (content.removeVisitIds ?? []).map((id) => {
    const r = resolved.get(id);
    const v = r ?? visits.get(id);
    if (!v) return UNKNOWN_VISIT_LABEL;
    const title = r?.planTitle ?? plans.get(v.planId);
    return title ? `${v.serviceDate} ${title}` : v.serviceDate;
  });
};

export const diffText = (diff: number | undefined): string => {
  if (diff === undefined) return '—';
  if (diff > 0) return `應補款 ${formatMoney(diff)}`;
  if (diff < 0) return `應退款 ${formatMoney(-diff)}`;
  return '無差額';
};

/**
 * 協商頁「金額」卡差額文字（PRD-020 AC-3.7、SD-ORDER §9.2「協商頁差額加註」）：
 * 調解結束（`isMediatedModification`）且 `diff` 已定義且 ≠ 0 時接「（未執行）」；其餘同 `diffText`。
 * 只給協商頁用；試算（`ModificationPreviewAmounts`）仍用 `diffText`（PRD-020 CQ-21）。
 */
export const modificationDetailDiffText = (
  diff: number | undefined,
  status: string | null | undefined,
  endedReason?: ModificationEndedReason | null
): string => {
  const text = diffText(diff);
  return diff !== undefined && diff !== 0 && isMediatedModification(status, endedReason)
    ? `${text}${MODIFICATION_NOT_EXECUTED_SUFFIX}`
    : text;
};

export const isDraftValid = (draft: ModificationDraft) =>
  (draft.removeVisitIds.length > 0 || draft.addItems.length > 0) &&
  draft.addItems.every((i) => !!i.date && !!i.planId && i.petIds.length > 0 && i.dailyCount >= 1);

/** 保母加減欄位（E17 SITTER / E20 / E32 / E33 共用）：只有 CUSTOM_ALLOWED 且任一 > 0 才帶 */
export interface AdjustmentDraft {
  surcharge: string;
  discount: string;
  reason: string;
}

export const adjustmentBody = (
  adj: AdjustmentDraft,
  customAllowed: boolean
): Pick<QuoteModificationRequest, 'surchargeAmount' | 'discountAmount' | 'adjustmentReason'> => {
  const s = adj.surcharge === '' ? 0 : Number(adj.surcharge);
  const d = adj.discount === '' ? 0 : Number(adj.discount);
  if (!customAllowed || (s <= 0 && d <= 0)) return {};
  return {
    ...(s > 0 ? { surchargeAmount: s } : {}),
    ...(d > 0 ? { discountAmount: d } : {}),
    adjustmentReason: stripText(adj.reason)
  };
};
