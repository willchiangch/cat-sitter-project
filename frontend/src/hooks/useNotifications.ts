import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getNotificationGroupItems,
  getNotificationGroups,
  getNotificationPreferences,
  getUnreadCount,
  markAllNotificationsRead,
  markNotificationRead,
  updateNotificationPreference,
  type EmailPreferenceCategory,
  type NotificationGroupsResponse,
  type NotificationItemsResponse,
  type NotificationPreferencesResponse,
  type UnreadCountResponse
} from '../api/notificationApi';
import type { Role } from '../contexts/useRole';

/**
 * 通知 query key（SD-NOTIFY §9.2「快取失效」）：一律帶目前角色，切換角色後不會讀到另一角色的快取。
 * - 第一層 `['notifications', role, 'groups', page]`
 * - 第二層 `['notifications', role, 'items', subjectKey, page]`
 * - 未讀數 `['notifications', 'unread-count', role]`
 */
export const notificationKeys = {
  role: (role: Role) => ['notifications', role] as const,
  groups: (role: Role, page: number) => ['notifications', role, 'groups', page] as const,
  items: (role: Role, subjectKey: string, page: number) =>
    ['notifications', role, 'items', subjectKey, page] as const,
  unreadCount: (role: Role) => ['notifications', 'unread-count', role] as const,
  preferences: ['notification-preferences'] as const
};

/** 每頁筆數（SD-NOTIFY §9.2：每頁 20） */
export const NOTIFICATION_PAGE_SIZE = 20;

export const useNotificationGroupsQuery = (role: Role, page: number) =>
  useQuery<NotificationGroupsResponse, Error>({
    queryKey: notificationKeys.groups(role, page),
    queryFn: () => getNotificationGroups(page, NOTIFICATION_PAGE_SIZE),
    staleTime: 30_000,
    refetchOnWindowFocus: true
  });

export const useNotificationItemsQuery = (role: Role, subjectKey: string, page: number) =>
  useQuery<NotificationItemsResponse, Error>({
    queryKey: notificationKeys.items(role, subjectKey, page),
    queryFn: () => getNotificationGroupItems(subjectKey, page, NOTIFICATION_PAGE_SIZE),
    staleTime: 30_000,
    refetchOnWindowFocus: true
  });

/**
 * NA4 未讀數輪詢（SD-NOTIFY §9.3）：staleTime 30 秒、每 60 秒、視窗聚焦重抓、背景不輪詢。
 * ADMIN 一律不呼叫（避免 403）。不重試：失敗時路由守衛（§9.4）要立即「不提示、交給 RequireRole」，
 * 不能因全域 5xx 重試（1 + 2 + 4 秒）卡在載入中；徽章靠下一輪 60 秒輪詢補上。
 */
export const useUnreadCountQuery = (role: Role, enabled = true) =>
  useQuery<UnreadCountResponse, Error>({
    queryKey: notificationKeys.unreadCount(role),
    queryFn: getUnreadCount,
    enabled: enabled && role !== 'admin',
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    retry: false
  });

/** NA5 / NA6 成功後：該角色的列表與未讀數一起失效（SD-NOTIFY §9.2） */
const invalidateRole = (queryClient: ReturnType<typeof useQueryClient>, role: Role) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: notificationKeys.role(role) }),
    queryClient.invalidateQueries({ queryKey: notificationKeys.unreadCount(role) })
  ]);

export const useMarkNotificationReadMutation = (role: Role) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) => markNotificationRead(notificationId),
    onSuccess: () => invalidateRole(queryClient, role)
  });
};

export const useMarkAllNotificationsReadMutation = (role: Role) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: markAllNotificationsRead,
    onSuccess: () => invalidateRole(queryClient, role)
  });
};

export const useNotificationPreferencesQuery = () =>
  useQuery<NotificationPreferencesResponse, Error>({
    queryKey: notificationKeys.preferences,
    queryFn: getNotificationPreferences,
    staleTime: 60_000
  });

export const useUpdateNotificationPreferenceMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      category,
      enableEmail
    }: {
      category: EmailPreferenceCategory;
      enableEmail: boolean;
    }) => updateNotificationPreference(category, enableEmail),
    // NA8 回整份偏好（同 NA7），直接寫入快取
    onSuccess: (data) => queryClient.setQueryData(notificationKeys.preferences, data)
  });
};
