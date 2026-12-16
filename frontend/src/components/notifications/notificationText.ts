import { getApiError } from '../../api/apiError';

/**
 * 通知中心對象名稱（SD-NOTIFY §9.2、BR-24、CQ-10）：
 * `subjectClosed` →「已註銷使用者」；無名稱 →「未命名使用者」。
 */
export const subjectNameOf = (subject: {
  subjectDisplayName?: string;
  subjectClosed?: boolean;
}): string => {
  if (subject.subjectClosed) return '已註銷使用者';
  const name = subject.subjectDisplayName?.trim();
  return name ? name : '未命名使用者';
};

/** 載入錯誤文案（SD-NOTIFY §9.1）：403 `ROLE_MISMATCH` →「請切換至{角色}身分」，其餘「載入失敗，請稍後再試」 */
export const notificationErrorText = (error: unknown, roleName: string): string =>
  getApiError(error).code === 'ROLE_MISMATCH' ? `請切換至${roleName}身分` : '載入失敗，請稍後再試';
