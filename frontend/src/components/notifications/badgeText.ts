/**
 * 未讀數徽章文字（SD-NOTIFY §9.3、BR-15）：0 → 不渲染；1–99 → 數字；≥ 100 → 「99+」。
 * API 回實數不封頂，封頂只在畫面。
 */
export const badgeText = (count: number | null | undefined): string | null => {
  if (!count || count <= 0 || !Number.isFinite(count)) return null;
  return count >= 100 ? '99+' : String(Math.floor(count));
};
