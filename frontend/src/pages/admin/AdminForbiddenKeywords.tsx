import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import Button from '../../components/ui/Button';
import {
  ConfirmSheet,
  LoadingBlock,
  PageContainer,
  SectionCard
} from '../../components/orders/common';
import { SUCCESS_TEXT_COLOR } from '../../components/ui/statusTone';
import { useForbiddenKeywordsQuery } from '../../hooks/usePublicProfile';
import {
  addForbiddenKeyword,
  deleteForbiddenKeyword,
  type ForbiddenKeyword
} from '../../api/publicProfileApi';
import { getApiError, payloadString, type ApiError } from '../../api/apiError';
import { errorMessage } from '../../api/errorMessages';
import { codePointLength, stripText } from '../../utils/text';

const PAGE_SIZE = 20;
const KEYWORD_MAX = 20;

/** SK1–SK3 錯誤碼 → 文案（SD-SUPPLY §9.5） */
const keywordErrorText = (err: ApiError): string => {
  switch (err.code) {
    case 'FORBIDDEN_KEYWORD_DUPLICATE': {
      const existing = payloadString(err, 'existingKeyword');
      return existing ? `此敏感詞已存在：${existing}` : '此敏感詞已存在';
    }
    case 'NOT_FOUND':
      return '找不到此敏感詞';
    case 'ROLE_MISMATCH':
      return '無權限';
    default:
      return errorMessage(err);
  }
};

/**
 * ADMIN 敏感詞庫管理（SD-SUPPLY §9.1 `/admin/forbidden-keywords`，SK1–SK3）。只有新增與刪除，無編輯（PRD-018 §9.1 X-8）。
 * 搜尋為原詞不分大小寫子字串（不正規化，CQ-2）；新增的正規化重複由伺服器回 409，錯誤訊息附上既有詞。
 */
const AdminForbiddenKeywords: React.FC = () => {
  const qc = useQueryClient();
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [newKeyword, setNewKeyword] = useState('');
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<ForbiddenKeyword | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const query = useForbiddenKeywordsQuery(q, page, PAGE_SIZE);
  const data = query.data;
  const hasNext = !!data && (data.page + 1) * data.size < data.totalElements;
  // 非第一頁回空清單（最後一筆被刪 / 他人同時刪除）→ 退到最後一個有資料的頁
  if (data && !query.isFetching && page > 0 && data.content.length === 0)
    setPage(Math.max(0, Math.ceil(data.totalElements / data.size) - 1));
  const newLen = codePointLength(stripText(newKeyword));
  const newTooLong = newLen > KEYWORD_MAX;

  const refresh = () => qc.invalidateQueries({ queryKey: ['forbidden-keywords'] });

  const onSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setPage(0);
    setQ(stripText(searchInput));
  };

  const onAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adding || newLen === 0 || newTooLong) return;
    setActionError(null);
    setSuccess(null);
    setAdding(true);
    try {
      const created = await addForbiddenKeyword(newKeyword);
      setNewKeyword('');
      setSearchInput('');
      setQ('');
      setPage(0);
      setSuccess(`已新增敏感詞：${created.keyword}`);
      refresh();
    } catch (err) {
      setActionError(keywordErrorText(getApiError(err)));
    } finally {
      setAdding(false);
    }
  };

  const onConfirmDelete = async () => {
    if (!confirmTarget || deleting) return;
    setActionError(null);
    setSuccess(null);
    setDeleting(true);
    try {
      await deleteForbiddenKeyword(confirmTarget.keywordId);
      setSuccess(`已刪除敏感詞：${confirmTarget.keyword}`);
      // 刪掉非第一頁的最後一筆 → 回上一頁
      if (page > 0 && data?.content.length === 1) setPage((p) => Math.max(0, p - 1));
    } catch (err) {
      setActionError(keywordErrorText(getApiError(err)));
    } finally {
      setDeleting(false);
      setConfirmTarget(null);
      refresh();
    }
  };

  const listError = query.error ? keywordErrorText(getApiError(query.error)) : null;
  const shownError = actionError ?? listError;

  return (
    <PageContainer testId="admin-keyword-page">
      <h2 style={{ margin: 0 }}>敏感詞庫管理</h2>

      {shownError && (
        <p role="alert" className="field-error" data-testid="admin-keyword-error">
          {shownError}
        </p>
      )}
      {success && (
        <p role="status" style={{ margin: 0, color: SUCCESS_TEXT_COLOR, fontWeight: 600 }}>
          {success}
        </p>
      )}

      <SectionCard title="新增敏感詞">
        <form onSubmit={onAdd} className="stack">
          <div>
            <label className="field-label" htmlFor="admin-keyword-input-add">
              敏感詞（1–20 字）
            </label>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input
                id="admin-keyword-input-add"
                className="form-input"
                value={newKeyword}
                aria-invalid={newTooLong || undefined}
                onChange={(e) => setNewKeyword(e.target.value)}
                data-testid="admin-keyword-input-add"
                style={{ flex: 1, minWidth: 0 }}
              />
              <Button
                type="submit"
                className="btn-primary"
                data-testid="admin-keyword-btn-add"
                disabled={adding || newLen === 0 || newTooLong}
                style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
              >
                {adding ? '新增中…' : '新增'}
              </Button>
            </div>
            {newTooLong && (
              <p role="alert" className="field-error">
                最多 {KEYWORD_MAX} 字
              </p>
            )}
          </div>
        </form>
      </SectionCard>

      <SectionCard title="詞庫">
        <form onSubmit={onSearch}>
          <label htmlFor="admin-keyword-input-search" className="field-label">
            搜尋（原詞，不分大小寫）
          </label>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <input
              id="admin-keyword-input-search"
              className="form-input"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              data-testid="admin-keyword-input-search"
              style={{ flex: 1, minWidth: 0 }}
            />
            <Button
              type="submit"
              variant="secondary"
              data-testid="admin-keyword-btn-search"
              style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
            >
              搜尋
            </Button>
          </div>
        </form>

        {query.isLoading ? (
          <LoadingBlock />
        ) : !data || data.content.length === 0 ? (
          !listError && (
            <p className="muted" style={{ margin: 0 }} data-testid="admin-keyword-empty">
              尚無敏感詞
            </p>
          )
        ) : (
          <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: '0.5rem' }}>
            {data.content.map((item) => (
              <li
                key={item.keywordId}
                className="surface-block"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  padding: '0.5rem 0.75rem'
                }}
              >
                <span
                  data-testid={`admin-keyword-row-${item.keywordId}`}
                  style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', fontWeight: 600 }}
                >
                  {item.keyword}
                </span>
                <Button
                  type="button"
                  variant="danger-outline"
                  aria-label={`刪除敏感詞 ${item.keyword}`}
                  data-testid={`admin-keyword-btn-delete-${item.keywordId}`}
                  disabled={deleting}
                  onClick={() => setConfirmTarget(item)}
                  style={{ padding: '0.375rem', lineHeight: 0, flexShrink: 0 }}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </Button>
              </li>
            ))}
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
              data-testid="admin-keyword-btn-prev"
              disabled={page === 0 || query.isFetching}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
            >
              上一頁
            </Button>
            <span
              className="muted"
              style={{ whiteSpace: 'nowrap' }}
              data-testid="admin-keyword-page-label"
            >
              第 {page + 1} / {Math.max(1, Math.ceil(data.totalElements / data.size))} 頁
            </span>
            <Button
              type="button"
              variant="secondary"
              data-testid="admin-keyword-btn-next"
              disabled={!hasNext || query.isFetching}
              onClick={() => setPage((p) => p + 1)}
            >
              下一頁
            </Button>
          </div>
        )}
      </SectionCard>

      <ConfirmSheet
        isOpen={!!confirmTarget}
        title="刪除敏感詞"
        message={`確定要刪除「${confirmTarget?.keyword ?? ''}」嗎？刪除後保母的檔案將不再檢查此詞。`}
        confirmText="刪除"
        danger
        pending={deleting}
        onConfirm={onConfirmDelete}
        onCancel={() => setConfirmTarget(null)}
        confirmTestId="admin-keyword-dialog-delete-confirm"
      />
    </PageContainer>
  );
};

export default AdminForbiddenKeywords;
