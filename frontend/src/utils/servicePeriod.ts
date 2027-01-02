/**
 * 服務期間顯示（SD-FRONTEND-SPEC §6.4.2、SD-ORDER CQ-59 / M41）：`last` 缺或與 `first` 同一天 → 只顯示 `first`；
 * 不同日 →「{first} ~ {last}」。日期為 API 的 `YYYY-MM-DD`，不做時區換算。
 * 首末日口徑由後端依 PRD-009 BR-27 決定（有效行程首末；無有效行程為原預約首末日；兩欄皆不為 null），
 * 頁面不得自行改日期來源。`first` 缺 →「—」只是資料異常防呆，不是業務情境。
 */
export const formatServicePeriod = (
  first: string | null | undefined,
  last: string | null | undefined
): string => {
  if (!first) return '—';
  if (!last || last === first) return first;
  return `${first} ~ ${last}`;
};
