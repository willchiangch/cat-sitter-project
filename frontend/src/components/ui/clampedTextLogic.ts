/**
 * Text Clamp 的判斷（SD-FRONTEND-SPEC §2.10、SD-SUPPLY §9.4）：套 `-webkit-line-clamp` 後
 * `scrollHeight > clientHeight + 1` 才算溢出（+1 容許次像素誤差；恰好 N 行不顯示切換）。
 */
export const isClampOverflowing = (scrollHeight: number, clientHeight: number): boolean =>
  scrollHeight > clientHeight + 1;

export const CLAMP_TOGGLE_LABEL = { collapsed: '顯示更多', expanded: '隱藏內容' } as const;

export const DEFAULT_CLAMP_LINES = 5;
