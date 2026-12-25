import axiosClient from './axiosClient';

/**
 * 通知中心與通知偏好 API（SD-NOTIFY §6，NA1–NA8）。
 * 成功回應直接是本檔定義的 JSON（不再有舊包裝 `{ code, message, data }`，SD-NOTIFY §6.1）；
 * 錯誤依 SD-GLOBAL-SPEC §2.6，以 `getApiError` 解析。角色一律由後端取 token `currentRole`，
 * 前端**不帶** `role` 參數（SD-NOTIFY §6.1、PRD-014 G-2）。
 */

export interface NotificationLatest {
  notificationId: string;
  title: string;
  createdAt: string;
}

export interface NotificationPlatformGroup {
  unreadCount: number;
  latest: NotificationLatest;
}

export interface NotificationSubjectGroup {
  subjectUserId: string;
  /** `subjectClosed = true` 或名稱查無時不輸出（SD-NOTIFY §6.3 NA1、CQ-10） */
  subjectDisplayName?: string;
  subjectClosed: boolean;
  unreadCount: number;
  latest: NotificationLatest;
}

/** NA1 `GET /api/notifications/groups` */
export interface NotificationGroupsResponse {
  /** 只在 `page = 0` 且目前角色有平台通知時輸出，不計入 `content` 與 `totalElements` */
  platform?: NotificationPlatformGroup;
  content: NotificationSubjectGroup[];
  page: number;
  size: number;
  totalElements: number;
}

export interface NotificationSubject {
  subjectUserId: string;
  subjectDisplayName?: string;
  subjectClosed?: boolean;
}

export interface NotificationItem {
  id: string;
  type: string;
  category: string;
  title: string;
  content: string;
  /** 站內路徑；舊資料或缺欄時不輸出（SD-GLOBAL-SPEC §4.4 待辦 (3) 改為缺欄） */
  linkPath?: string;
  isRead: boolean;
  readAt?: string;
  createdAt: string;
}

/** NA2 / NA3（NA3 不輸出 `subject`） */
export interface NotificationItemsResponse {
  subject?: NotificationSubject;
  content: NotificationItem[];
  page: number;
  size: number;
  totalElements: number;
}

/** NA4 `GET /api/notifications/unread-count` */
export interface UnreadCountResponse {
  unreadCount: number;
  otherRoleHasUnread: boolean;
  otherRoleAvailable: boolean;
}

/** NA5 `POST /api/notifications/{id}/read` */
export interface MarkReadResponse {
  id: string;
  isRead: boolean;
  readAt: string;
}

/** NA6 `POST /api/notifications/read-all` */
export interface ReadAllResponse {
  updated: number;
}

/**
 * NA7 只回這三類、固定此順序 `ORDER_AFFAIR` → `REFERRAL` → `ACCOUNT_AUTH`（SD-NOTIFY §6.3 NA7、BR-18；
 * 2026-12-24 起含 `REFERRAL`，§13.10 N-3）；NA8 接受 `ORDER_AFFAIR`、`REFERRAL`（`ACCOUNT_AUTH` 只接受 true）
 */
export type EmailPreferenceCategory = 'ORDER_AFFAIR' | 'REFERRAL' | 'ACCOUNT_AUTH';

export interface NotificationPreferenceItem {
  category: EmailPreferenceCategory;
  enableEmail: boolean;
  editable: boolean;
}

/** NA7 / NA8 回應 */
export interface NotificationPreferencesResponse {
  items: NotificationPreferenceItem[];
}

/** 第二層的對象鍵：subjectUserId（UUID）或平台通知 */
export const PLATFORM_SUBJECT_KEY = 'platform';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 第二層路由 `:subjectKey` 驗證：UUID 或 `platform`，其餘直接導回第一層（SD-NOTIFY §9.1） */
export const isValidSubjectKey = (key: string | undefined): key is string =>
  !!key && (key === PLATFORM_SUBJECT_KEY || UUID_RE.test(key));

export const getNotificationGroups = async (
  page: number,
  size: number
): Promise<NotificationGroupsResponse> => {
  const res = await axiosClient.get<NotificationGroupsResponse>('/notifications/groups', {
    params: { page, size }
  });
  return res.data;
};

/** NA2（對象）或 NA3（`subjectKey = platform`） */
export const getNotificationGroupItems = async (
  subjectKey: string,
  page: number,
  size: number
): Promise<NotificationItemsResponse> => {
  const path =
    subjectKey === PLATFORM_SUBJECT_KEY
      ? '/notifications/groups/platform/items'
      : `/notifications/groups/${encodeURIComponent(subjectKey)}/items`;
  const res = await axiosClient.get<NotificationItemsResponse>(path, { params: { page, size } });
  return res.data;
};

export const getUnreadCount = async (): Promise<UnreadCountResponse> => {
  const res = await axiosClient.get<Partial<UnreadCountResponse>>('/notifications/unread-count');
  const body = res.data ?? {};
  // 欄位缺漏（例：舊後端或舊 mock 回 `{ data: 0 }`）一律視為 0 / false，不讓徽章或守衛誤判
  return {
    unreadCount: typeof body.unreadCount === 'number' ? body.unreadCount : 0,
    otherRoleHasUnread: body.otherRoleHasUnread === true,
    otherRoleAvailable: body.otherRoleAvailable === true
  };
};

export const markNotificationRead = async (notificationId: string): Promise<MarkReadResponse> => {
  const res = await axiosClient.post<MarkReadResponse>(
    `/notifications/${encodeURIComponent(notificationId)}/read`
  );
  return res.data;
};

export const markAllNotificationsRead = async (): Promise<ReadAllResponse> => {
  const res = await axiosClient.post<ReadAllResponse>('/notifications/read-all');
  return res.data;
};

export const getNotificationPreferences = async (): Promise<NotificationPreferencesResponse> => {
  const res = await axiosClient.get<NotificationPreferencesResponse>('/notifications/preferences');
  return res.data;
};

/** NA8：只送 `category` + `enableEmail`（不再送站內欄位，BR-2） */
export const updateNotificationPreference = async (
  category: EmailPreferenceCategory,
  enableEmail: boolean
): Promise<NotificationPreferencesResponse> => {
  const res = await axiosClient.put<NotificationPreferencesResponse>('/notifications/preferences', {
    category,
    enableEmail
  });
  return res.data;
};
