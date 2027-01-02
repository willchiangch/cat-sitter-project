import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from '../../components/ui/Button';
import { adminTaskResolutionLabel, adminTaskTypeLabel } from '../../components/ui/statusLabels';
import { LoadingBlock, PageContainer, QueryErrorBlock } from '../../components/orders/common';
import { useAdminTasksQuery } from '../../hooks/useOrders';
import type { AdminTaskStatus } from '../../api/orderApi';
import { formatDateTime } from '../../utils/datetime';

const TABS: { status: AdminTaskStatus; id: string; label: string; empty: string }[] = [
  { status: 'OPEN', id: 'open', label: '待處理', empty: '目前沒有待辦' },
  { status: 'RESOLVED', id: 'resolved', label: '已處理', empty: '目前沒有已處理的待辦' }
];

/**
 * ADMIN 待辦（SD-ORDER §9.1 `/admin/tasks`，E28；PRD-020 §4.2、BR-3）：ADMIN 登入後的預設頁。
 * 「待處理」（預設，`status=OPEN`）/「已處理」（`status=RESOLVED`）兩分頁，皆依建立時間由舊到新、每頁 20 筆；
 * 整列可點進 `/admin/orders/{orderId}`；已處理分頁另顯示處理結果。
 */
const AdminTasksPage: React.FC = () => {
  const navigate = useNavigate();
  const [status, setStatus] = useState<AdminTaskStatus>('OPEN');
  const [page, setPage] = useState(0);
  const { data, isLoading, error, refetch } = useAdminTasksQuery(status, page);
  const totalPages = data ? Math.max(1, Math.ceil(data.totalElements / data.size)) : 1;
  const tab = TABS.find((t) => t.status === status)!;
  const open = (orderId: string) => navigate(`/admin/orders/${orderId}`);

  return (
    <PageContainer>
      <h2 style={{ margin: 0, color: 'var(--color-on-surface)' }}>待辦</h2>
      <div className="btn-row" role="tablist">
        {TABS.map((t) => {
          const selected = t.status === status;
          return (
            <Button
              key={t.status}
              variant="secondary"
              role="tab"
              aria-selected={selected}
              onClick={() => {
                setStatus(t.status);
                setPage(0);
              }}
              data-testid={`admin-tasks-tab-${t.id}`}
              style={{
                padding: '0.5rem 1rem',
                whiteSpace: 'nowrap',
                flexShrink: 0,
                background: selected
                  ? 'var(--color-primary-container)'
                  : 'var(--color-surface-low)',
                color: selected
                  ? 'var(--color-on-primary-container)'
                  : 'var(--color-on-surface-variant)'
              }}
            >
              {t.label}
            </Button>
          );
        })}
      </div>
      {isLoading ? (
        <LoadingBlock />
      ) : error ? (
        <QueryErrorBlock error={error} onRetry={() => refetch()} />
      ) : !data || data.content.length === 0 ? (
        <p
          className="muted"
          style={{ textAlign: 'center', margin: 0 }}
          data-testid="admin-tasks-empty"
        >
          {tab.empty}
        </p>
      ) : (
        <>
          {data.content.map((t) => (
            <div
              key={t.taskId}
              className="card-layered stack"
              style={{ padding: '1rem', cursor: 'pointer', gap: '0.25rem' }}
              role="link"
              tabIndex={0}
              onClick={() => open(t.orderId)}
              onKeyDown={(e) => e.key === 'Enter' && open(t.orderId)}
              data-testid={`admin-task-item-${t.taskId}`}
            >
              <strong>{adminTaskTypeLabel(t.type)}</strong>
              <span className="muted">訂單 {t.orderId.slice(0, 8).toUpperCase()}</span>
              <span className="muted">建立時間 {formatDateTime(t.createdAt)}</span>
              {status === 'RESOLVED' && (
                <span style={{ color: 'var(--color-on-surface)' }}>
                  處理結果：{adminTaskResolutionLabel(t.resolution)}
                </span>
              )}
            </div>
          ))}
          <div className="btn-row" style={{ justifyContent: 'center', alignItems: 'center' }}>
            <Button
              variant="secondary"
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
              data-testid="admin-tasks-btn-prev-page"
              style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
            >
              上一頁
            </Button>
            <span
              className="muted"
              style={{ whiteSpace: 'nowrap' }}
              data-testid="admin-tasks-page-indicator"
            >
              {page + 1} / {totalPages}
            </span>
            <Button
              variant="secondary"
              disabled={page + 1 >= totalPages}
              onClick={() => setPage(page + 1)}
              data-testid="admin-tasks-btn-next-page"
              style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
            >
              下一頁
            </Button>
          </div>
        </>
      )}
    </PageContainer>
  );
};

export default AdminTasksPage;
