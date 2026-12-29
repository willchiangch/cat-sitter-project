/**
 * 服務期間顯示（SD-FRONTEND-SPEC §6.4.2、SD-ORDER CQ-59）：`last` 缺或與 `first` 同一天 → 只顯示 `first`；
 * 不同日 →「{first} ~ {last}」；`first` 缺 →「—」。日期為 API 的 `YYYY-MM-DD`，不做時區換算。
 */
export const formatServicePeriod = (
  first: string | null | undefined,
  last: string | null | undefined
): string => {
  if (!first) return '—';
  if (!last || last === first) return first;
  return `${first} ~ ${last}`;
};
