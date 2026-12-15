import React, { useState } from 'react';
import { useLocation, useNavigate, type RouteObject } from 'react-router-dom';
import Button from '../../components/ui/Button';
import { PAGE_PADDING } from '../../components/layout/pageLayout';
import { useRole } from '../../contexts/useRole';
import {
  useMarkNotificationReadMutation,
  useNotificationItemsQuery
} from '../../hooks/useNotifications';
import { PLATFORM_SUBJECT_KEY, type NotificationItem } from '../../api/notificationApi';
import { getApiError } from '../../api/apiError';
import { formatDateTime } from '../../utils/datetime';
import {
  notificationsHomeOf,
  roleDisplayName
} from '../../components/notifications/notificationRoutes';
import {
  notificationErrorText,
  subjectNameOf
} from '../../components/notifications/notificationText';
import { resolveNotificationLink } from '../../components/notifications/resolveNotificationLink';
import { outOfRangePageTarget, totalPagesOf } from '../../components/notifications/pagination';

interface DetailLocationState {
  /** 第一層頁碼，返回時保留（SD-NOTIFY §9.2「第二層」） */
  groupsPage?: number;
}

const ItemRow: React.FC<{
  item: NotificationItem;
  disabled: boolean;
  onClick: (item: NotificationItem) => void;
}> = ({ item, disabled, onClick }) => (
  <Button
    variant="secondary"
    data-testid={`notification-item-${item.id}`}
    disabled={disabled}
    onClick={() => onClick(item)}
    style={{
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'stretch',
      gap: '0.375rem',
      width: '100%',
      padding: '1rem 1.25rem',
      borderRadius: 'var(--radius-lg)',
      textAlign: 'left',
      fontFamily: 'var(--font-body)',
      fontWeight: 400,
      fontSize: '0.9375rem',
      color: 'var(--color-on-surface)',
      background: item.isRead ? 'var(--color-surface-low)' : 'var(--color-surface-lowest)',
      boxShadow: 'var(--shadow-ambient)',
      opacity: 1,
      cursor: disabled ? 'wait' : 'pointer'
    }}
  >
    <span style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem' }}>
      <span
        data-testid={`notification-item-${item.id}-title`}
        style={{ flex: 1, minWidth: 0, fontWeight: 700, overflowWrap: 'anywhere' }}
      >
        {item.title}
      </span>
      {!item.isRead && (
        <span
          data-testid={`notification-item-${item.id}-unread-dot`}
          aria-label="未讀"
          style={{
            flexShrink: 0,
            width: '0.5rem',
            height: '0.5rem',
            marginTop: '0.4rem',
            borderRadius: '50%',
            background: 'var(--color-primary)'
          }}
        />
      )}
    </span>
    {/* 純文字渲染、保留換行（SD-NOTIFY §9.2；不用 dangerouslySetInnerHTML） */}
    <span
      data-testid={`notification-item-${item.id}-content`}
      style={{
        display: 'block',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        color: 'var(--color-on-surface-variant)',
        fontSize: '0.875rem',
        lineHeight: 1.5
      }}
    >
      {item.content}
    </span>
    <span
      data-testid={`notification-item-${item.id}-time`}
      style={{ display: 'block', color: 'var(--color-on-surface-variant)', fontSize: '0.75rem' }}
    >
      {formatDateTime(item.createdAt)}
    </span>
  </Button>
);

/**
 * 通知中心第二層（SD-NOTIFY §9.1、§9.2；PRD-014 AC-2.3、2.4）：某對象（或平台通知）的通知由新到舊。
 * 進入不呼叫 NA5；點單則 → NA5 → 舊路徑相容 → getSafeRedirectTarget → matchRoutes，不匹配導回第一層。
 */
export const NotificationDetailPage: React.FC<{
  subjectKey: string;
  knownRoutes: RouteObject[];
}> = ({ subjectKey, knownRoutes }) => {
  const { currentRole } = useRole();
  const navigate = useNavigate();
  const location = useLocation();
  const [page, setPage] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const query = useNotificationItemsQuery(currentRole, subjectKey, page);
  const markRead = useMarkNotificationReadMutation(currentRole);
  const base = notificationsHomeOf(currentRole);
  const roleName = roleDisplayName(currentRole);
  const isPlatform = subjectKey === PLATFORM_SUBJECT_KEY;

  const groupsPage = (location.state as DetailLocationState | null)?.groupsPage ?? 0;
  const onBack = () => navigate(groupsPage > 0 ? `${base}?page=${groupsPage}` : base);

  const title = isPlatform
    ? '平台通知'
    : query.data
      ? subjectNameOf(query.data.subject ?? { subjectClosed: false })
      : '';

  const onItemClick = async (item: NotificationItem) => {
    if (markRead.isPending) return;
    setActionError(null);
    try {
      await markRead.mutateAsync(item.id);
    } catch (e) {
      const err = getApiError(e);
      if (err.code === 'NOT_FOUND') {
        // EX-24：已被保留期限清理 → 提示並重抓列表
        setActionError('此通知已不存在');
        query.refetch();
      } else if (err.code === 'ROLE_MISMATCH') {
        setActionError(`請切換至${roleName}身分`);
      } else {
        setActionError('操作失敗，請稍後再試');
      }
      return;
    }
    navigate(resolveNotificationLink(item.linkPath, base, knownRoutes));
  };

  const data = query.data;
  const totalPages = data ? totalPagesOf(data.totalElements) : 1;
  // 換頁後通知被清理（NC2）或 404 重抓後總數變少 → 頁碼超出最後一頁時退回最後一頁
  const redirectPage = data ? outOfRangePageTarget(page, data.totalElements) : null;
  // render 期間依新資料調整 state（React「依前次 render 調整 state」模式，不經 effect 多一輪 render）
  if (redirectPage !== null) setPage(redirectPage);

  return (
    <div style={{ padding: PAGE_PADDING }} className="stack" data-testid="notification-detail-page">
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
        <Button
          variant="secondary"
          data-testid="notification-detail-btn-back"
          onClick={onBack}
          style={{
            padding: '0.5rem 1rem',
            fontSize: '0.875rem',
            whiteSpace: 'nowrap',
            flexShrink: 0
          }}
        >
          返回
        </Button>
        <h2
          data-testid="notification-detail-title"
          style={{
            margin: 0,
            flex: 1,
            minWidth: 0,
            fontSize: '1.25rem',
            color: 'var(--color-on-surface)',
            overflowWrap: 'anywhere'
          }}
        >
          {title}
        </h2>
      </div>

      {actionError && (
        <p role="alert" className="field-error" data-testid="notification-detail-action-error">
          {actionError}
        </p>
      )}

      {query.isPending || redirectPage !== null ? (
        <div
          data-testid="notification-detail-loading"
          role="status"
          aria-label="載入中"
          className="stack"
        >
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              style={{
                height: '5.5rem',
                borderRadius: 'var(--radius-lg)',
                background: 'var(--color-surface-low)'
              }}
            />
          ))}
        </div>
      ) : query.isError ? (
        <div role="alert" data-testid="notification-detail-error" className="surface-block stack">
          <p style={{ margin: 0, color: 'var(--color-error)', fontWeight: 600 }}>
            {notificationErrorText(query.error, roleName)}
          </p>
          {getApiError(query.error).code !== 'ROLE_MISMATCH' && (
            <div className="btn-row">
              <Button
                variant="secondary"
                data-testid="notification-detail-btn-retry"
                disabled={query.isFetching}
                onClick={() => query.refetch()}
              >
                重試
              </Button>
            </div>
          )}
        </div>
      ) : query.data.content.length === 0 && page === 0 ? (
        <p
          className="muted"
          data-testid="notification-detail-empty"
          style={{ textAlign: 'center', padding: '2rem 0', margin: 0 }}
        >
          此對象目前沒有通知
        </p>
      ) : (
        <>
          <div className="stack">
            {query.data.content.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                disabled={markRead.isPending}
                onClick={onItemClick}
              />
            ))}
          </div>
          {(totalPages > 1 || page > 0) && (
            <div className="btn-row" style={{ justifyContent: 'center', alignItems: 'center' }}>
              <Button
                variant="secondary"
                data-testid="notification-detail-btn-prev"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                上一頁
              </Button>
              <span className="muted" style={{ whiteSpace: 'nowrap' }}>
                {Math.min(page + 1, totalPages)} / {totalPages}
              </span>
              <Button
                variant="secondary"
                data-testid="notification-detail-btn-next"
                disabled={page >= totalPages - 1}
                onClick={() => setPage((p) => p + 1)}
              >
                下一頁
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default NotificationDetailPage;
