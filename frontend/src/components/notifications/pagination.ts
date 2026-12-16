import { NOTIFICATION_PAGE_SIZE } from '../../hooks/useNotifications';

/** 總頁數（至少 1，避免分頁顯示「x / 0」） */
export const totalPagesOf = (totalElements: number, size = NOTIFICATION_PAGE_SIZE): number =>
  Math.max(1, Math.ceil(totalElements / size));

/**
 * 頁碼超出最後一頁（手改 `?page=`、或返回時群組 / 通知已被 NC2 清理）→ 回傳應改導的頁碼（最後一頁，
 * 沒資料則 0）；在範圍內回 null。第 0 頁永遠在範圍內（空資料由空狀態處理）。
 */
export const outOfRangePageTarget = (
  page: number,
  totalElements: number,
  size = NOTIFICATION_PAGE_SIZE
): number | null => {
  if (page <= 0) return null;
  const last = Math.max(0, Math.ceil(totalElements / size) - 1);
  return page > last ? last : null;
};
