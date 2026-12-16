import React, { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Button from '../../components/ui/Button';
import { PAGE_PADDING } from '../../components/layout/pageLayout';
import { useRole } from '../../contexts/useRole';
import {
  useMarkAllNotificationsReadMutation,
  useNotificationGroupsQuery
} from '../../hooks/useNotifications';
import { PLATFORM_SUBJECT_KEY, type NotificationLatest } from '../../api/notificationApi';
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
import { outOfRangePageTarget, totalPagesOf } from '../../components/notifications/pagination';

const parsePage = (raw: string | null): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : 0;
};

const GroupRow: React.FC<{
  testKey: string;
  to: string;
  backPage: number;
  name: string;
  unreadCount: number;
  latest: NotificationLatest;
}> = ({ testKey, to, backPage, name, unreadCount, latest }) => (
  <Link
    to={to}
    state={{ groupsPage: backPage }}
    data-testid={`notification-group-${testKey}`}
    className="card-layered"
    style={{
      display: 'flex',
      flexDirection: 'column',
      gap: '0.375rem',
      padding: '1rem 1.25rem',
      textDecoration: 'none',
      color: 'var(--color-on-surface)',
      border: 'none',
      background: unreadCount > 0 ? 'var(--color-surface-lowest)' : 'var(--color-surface-low)'
    }}
  >
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
      <span
        data-testid={`notification-group-${testKey}-name`}
        style={{ flex: 1, minWidth: 0, fontWeight: 700, overflowWrap: 'anywhere' }}
      >
        {name}
      </span>
      {unreadCount > 0 && (
        <span
          data-testid={`notification-group-${testKey}-unread`}
          aria-label={`${unreadCount} 則未讀`}
          style={{
            flexShrink: 0,
            whiteSpace: 'nowrap',
            minWidth: '1.5rem',
            padding: '0.125rem 0.5rem',
            boxSizing: 'border-box',
            borderRadius: '9999px',
            background: 'var(--color-primary)',
            color: 'var(--color-on-primary)',
            fontSize: '0.75rem',
            fontWeight: 700,
            textAlign: 'center'
          }}
        >
          {unreadCount}
        </span>
      )}
    </div>
    <span
      data-testid={`notification-group-${testKey}-latest-title`}
      className="muted"
      style={{ overflowWrap: 'anywhere' }}
    >
      {latest.title}
    </span>
    <span
      data-testid={`notification-group-${testKey}-latest-time`}
      className="muted"
      style={{ fontSize: '0.75rem' }}
    >
      {formatDateTime(latest.createdAt)}
    </span>
  </Link>
);

/**
 * 通知中心第一層（SD-NOTIFY §9.1、§9.2；PRD-014 AC-2.1、2.2、2.6、2.8）：
 * `/sitter/notifications`、`/owner/notifications` 共用；依對象彙整，平台通知只在第 1 頁置頂；頁碼放 `?page=`
 * 讓第二層返回時保留。
 */
export const NotificationGroupsPage: React.FC = () => {
  const { currentRole } = useRole();
  const [searchParams, setSearchParams] = useSearchParams();
  const page = parsePage(searchParams.get('page'));
  const query = useNotificationGroupsQuery(currentRole, page);
  const readAll = useMarkAllNotificationsReadMutation(currentRole);
  const base = notificationsHomeOf(currentRole);
  const roleName = roleDisplayName(currentRole);

  const goPage = (next: number, replace = false) =>
    setSearchParams(next > 0 ? { page: String(next) } : {}, { replace });

  const data = query.data;
  const totalPages = data ? totalPagesOf(data.totalElements) : 1;
  // `?page=` 超出最後一頁 → 以 replace 改導最後一頁（不留歷史）；改導前顯示載入骨架，不出現「6 / 1」
  const redirectPage = data ? outOfRangePageTarget(page, data.totalElements) : null;
  useEffect(() => {
    if (redirectPage === null) return;
    setSearchParams(redirectPage > 0 ? { page: String(redirectPage) } : {}, { replace: true });
  }, [redirectPage, setSearchParams]);
  const isEmpty = !!data && page === 0 && !data.platform && data.content.length === 0;

  return (
    <div style={{ padding: PAGE_PADDING }} className="stack" data-testid="notification-groups-page">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          flexWrap: 'wrap'
        }}
      >
        <h2 style={{ margin: 0, color: 'var(--color-on-surface)' }}>通知</h2>
        <Button
          variant="secondary"
          data-testid="notification-groups-btn-read-all"
          disabled={readAll.isPending}
          onClick={() => readAll.mutate()}
          style={{ padding: '0.5rem 1rem', fontSize: '0.875rem', whiteSpace: 'nowrap' }}
        >
          {readAll.isPending ? '處理中…' : '全部已讀'}
        </Button>
      </div>

      {readAll.isError && (
        <p role="alert" className="field-error" data-testid="notification-groups-read-all-error">
          {notificationErrorText(readAll.error, roleName)}
        </p>
      )}

      {query.isPending || redirectPage !== null ? (
        <div
          data-testid="notification-groups-loading"
          role="status"
          aria-label="載入中"
          className="stack"
        >
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              style={{
                height: '4.5rem',
                borderRadius: 'var(--radius-lg)',
                background: 'var(--color-surface-low)'
              }}
            />
          ))}
        </div>
      ) : query.isError ? (
        <div role="alert" data-testid="notification-groups-error" className="surface-block stack">
          <p style={{ margin: 0, color: 'var(--color-error)', fontWeight: 600 }}>
            {notificationErrorText(query.error, roleName)}
          </p>
          {getApiError(query.error).code !== 'ROLE_MISMATCH' && (
            <div className="btn-row">
              <Button
                variant="secondary"
                data-testid="notification-groups-btn-retry"
                disabled={query.isFetching}
                onClick={() => query.refetch()}
              >
                重試
              </Button>
            </div>
          )}
        </div>
      ) : isEmpty ? (
        <p
          className="muted"
          data-testid="notification-groups-empty"
          style={{ textAlign: 'center', padding: '2rem 0', margin: 0 }}
        >
          目前沒有通知
        </p>
      ) : (
        <>
          <div className="stack">
            {query.data.platform && (
              <GroupRow
                testKey={PLATFORM_SUBJECT_KEY}
                to={`${base}/${PLATFORM_SUBJECT_KEY}`}
                backPage={page}
                name="平台通知"
                unreadCount={query.data.platform.unreadCount}
                latest={query.data.platform.latest}
              />
            )}
            {query.data.content.map((g) => (
              <GroupRow
                key={g.subjectUserId}
                testKey={g.subjectUserId}
                to={`${base}/${g.subjectUserId}`}
                backPage={page}
                name={subjectNameOf(g)}
                unreadCount={g.unreadCount}
                latest={g.latest}
              />
            ))}
          </div>
          {(totalPages > 1 || page > 0) && (
            <div className="btn-row" style={{ justifyContent: 'center', alignItems: 'center' }}>
              <Button
                variant="secondary"
                data-testid="notification-groups-btn-prev"
                disabled={page === 0}
                onClick={() => goPage(page - 1)}
              >
                上一頁
              </Button>
              <span className="muted" style={{ whiteSpace: 'nowrap' }}>
                {Math.min(page + 1, totalPages)} / {totalPages}
              </span>
              <Button
                variant="secondary"
                data-testid="notification-groups-btn-next"
                disabled={page >= totalPages - 1}
                onClick={() => goPage(page + 1)}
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

export default NotificationGroupsPage;
