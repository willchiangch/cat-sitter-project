import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Button from '../../components/ui/Button';
import {
  LoadingBlock,
  PageContainer,
  QueryErrorBlock,
  SectionCard
} from '../../components/orders/common';
import { usePendingKycQuery } from '../../hooks/useKyc';
import { formatDateTimeSlash } from '../../utils/datetime';
import { stripText } from '../../utils/text';

const PAGE_SIZE = 20;

/**
 * ADMIN 待審清單（SD-TRUST §9.1 `/admin/kyc`，K3）：`submittedAt` 舊到新、每頁 20 筆，時間 Asia/Taipei `YYYY/MM/DD HH:mm`。
 * 下方 sitterId 查詢框是 PRD-020「保母管理」入口完成前的過渡入口（CQ-6），進入 `/admin/kyc/sitters/:sitterId`
 * 對非待審保母停權 / 解除停權。
 */
const AdminKycList: React.FC = () => {
  const navigate = useNavigate();
  const [page, setPage] = useState(0);
  const [lookupId, setLookupId] = useState('');
  const query = usePendingKycQuery(page, PAGE_SIZE);
  const data = query.data;
  const hasNext = !!data && (data.page + 1) * data.size < data.totalElements;
  // 非第一頁回空清單（該頁最後一筆已被審核，K3 不再列出）→ 退到最後一個有資料的頁
  if (data && !query.isFetching && page > 0 && data.content.length === 0)
    setPage(Math.max(0, Math.ceil(data.totalElements / data.size) - 1));
  const trimmedLookup = stripText(lookupId);

  return (
    <PageContainer testId="admin-kyc-pending-page">
      <h2 style={{ margin: 0 }}>實名認證審核</h2>

      <SectionCard title="待審核申請" testId="admin-kyc-pending-card">
        {query.isLoading ? (
          <LoadingBlock />
        ) : query.error ? (
          <QueryErrorBlock error={query.error} onRetry={() => query.refetch()} />
        ) : !data || data.content.length === 0 ? (
          <p className="muted" style={{ margin: 0 }} data-testid="admin-kyc-pending-empty">
            目前沒有待審核的認證申請
          </p>
        ) : (
          <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {data.content.map((r) => {
              const rowId = `admin-kyc-pending-row-${r.sitterId}`;
              return (
                <li key={r.recordId}>
                  <Link
                    to={`/admin/kyc/sitters/${encodeURIComponent(r.sitterId)}`}
                    data-testid={rowId}
                    className="surface-block"
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.25rem',
                      color: 'var(--color-on-surface)',
                      textDecoration: 'none',
                      minWidth: 0
                    }}
                  >
                    <span
                      data-testid={`${rowId}-full-name`}
                      style={{ fontWeight: 700, overflowWrap: 'anywhere' }}
                    >
                      {r.fullName}
                    </span>
                    <span
                      className="muted"
                      data-testid={`${rowId}-email`}
                      style={{ overflowWrap: 'anywhere' }}
                    >
                      {r.email}
                    </span>
                    <span className="muted" style={{ fontSize: '0.8125rem' }}>
                      提交時間：
                      <span data-testid={`${rowId}-submitted-at`}>
                        {formatDateTimeSlash(r.submittedAt)}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {data && (page > 0 || hasNext) && (
          <div
            className="btn-row"
            style={{ alignItems: 'center', justifyContent: 'space-between' }}
          >
            <Button
              type="button"
              variant="secondary"
              data-testid="admin-kyc-pending-btn-prev-page"
              disabled={page === 0 || query.isFetching}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
            >
              上一頁
            </Button>
            <span className="muted" style={{ whiteSpace: 'nowrap' }}>
              第 {page + 1} / {Math.max(1, Math.ceil(data.totalElements / data.size))} 頁
            </span>
            <Button
              type="button"
              variant="secondary"
              data-testid="admin-kyc-pending-btn-next-page"
              disabled={!hasNext || query.isFetching}
              onClick={() => setPage((p) => p + 1)}
            >
              下一頁
            </Button>
          </div>
        )}
      </SectionCard>

      <SectionCard title="以保母 ID 查詢（停權 / 解除停權）" testId="admin-kyc-lookup-card">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmedLookup) navigate(`/admin/kyc/sitters/${encodeURIComponent(trimmedLookup)}`);
          }}
        >
          <div>
            <label className="field-label" htmlFor="admin-kyc-lookup-input-sitter-id">
              保母 ID
            </label>
            <input
              id="admin-kyc-lookup-input-sitter-id"
              className="form-input"
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
              data-testid="admin-kyc-lookup-input-sitter-id"
              autoComplete="off"
            />
          </div>
          <div className="btn-row">
            <Button
              type="submit"
              className="btn-primary"
              data-testid="admin-kyc-lookup-btn-submit"
              disabled={!trimmedLookup}
            >
              查詢
            </Button>
          </div>
        </form>
      </SectionCard>
    </PageContainer>
  );
};

export default AdminKycList;
