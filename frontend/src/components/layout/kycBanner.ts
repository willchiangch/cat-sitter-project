import type { SitterKycSummary } from '../../api/kycApi';

/**
 * 保母認證橫幅文案（SD-TRUST §9.2，PRD-017 BR-14 字面）。`VERIFIED` 無橫幅；頁面不得出現「工作天」。
 */
export const kycBannerText = (s: SitterKycSummary): string | null => {
  switch (s.kycStatus) {
    case 'UNVERIFIED':
      return '尚未完成實名認證，完成後才能接受預約';
    case 'PENDING_REVIEW':
      return '資料審核中，審核結果將以通知告知';
    case 'REJECTED':
      return `實名認證未通過：${s.rejectReason ?? ''}`;
    case 'SUSPENDED':
      return `帳號已暫停接受新預約：${s.suspendReason ?? ''}`;
    default:
      return null;
  }
};
