import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import Button from '../../components/ui/Button';
import KycStatusBadge from '../../components/ui/KycStatusBadge';
import KycDocuments, { DOCUMENTS_CARD_PADDING } from '../../components/kyc/KycDocuments';
import {
  CountedTextArea,
  KV,
  LoadingBlock,
  PageContainer,
  SectionCard
} from '../../components/orders/common';
import { SUCCESS_TEXT_COLOR } from '../../components/ui/statusTone';
import { adminKycSitterQueryKey, useAdminKycSitterQuery } from '../../hooks/useKyc';
import {
  approveKycRecord,
  rejectKycRecord,
  suspendSitter,
  unsuspendSitter,
  type KycStatus
} from '../../api/kycApi';
import { getApiError, payloadString, type ApiError } from '../../api/apiError';
import { errorMessage } from '../../api/errorMessages';
import { formatDateTimeSlash } from '../../utils/datetime';
import { codePointLength, isValidRequiredText, stripText } from '../../utils/text';

type ReasonField = 'rejectReason' | 'suspendReason' | 'unsuspendReason';

/** 原因欄規則與文案（SD-TRUST §6.3 K6–K8、§9.2 `VALIDATION_FAILED` 列） */
const REASON: Record<ReasonField, { max: number; message: string; slug: string; label: string }> = {
  rejectReason: {
    max: 500,
    message: '請填寫退件原因（最多 500 字）',
    slug: 'reject-reason',
    label: '退件原因'
  },
  suspendReason: {
    max: 300,
    message: '請填寫停權原因（最多 300 字）',
    slug: 'suspend-reason',
    label: '停權原因'
  },
  unsuspendReason: {
    max: 300,
    message: '請填寫解除停權原因（最多 300 字）',
    slug: 'unsuspend-reason',
    label: '解除停權原因'
  }
};

type Action = 'approve' | 'reject' | 'suspend' | 'unsuspend';

/** 每個動作成功後的保母狀態：409 `currentStatus` 等於此值 → 視為已完成（BR-23） */
const TARGET: Record<Action, KycStatus> = {
  approve: 'VERIFIED',
  reject: 'REJECTED',
  suspend: 'SUSPENDED',
  unsuspend: 'VERIFIED'
};

const STATE_CHANGED = '此申請狀態已變更';
const BUSY = '系統忙碌，請稍後再試';

/** K4–K8 錯誤碼 → ADMIN 端文案（SD-TRUST §9.2） */
const adminKycErrorText = (err: ApiError): string => {
  switch (err.code) {
    case 'KYC_STATE_CONFLICT':
      return STATE_CHANGED;
    case 'VALIDATION_FAILED': {
      const field = payloadString(err, 'field');
      if (field === 'rejectReason' || field === 'suspendReason' || field === 'unsuspendReason')
        return REASON[field].message;
      return errorMessage(err);
    }
    case 'STORAGE_UNAVAILABLE':
      return '檔案服務暫時無法使用，請稍後再試';
    case 'INTERNAL_ERROR':
    case 'ORDER_BUSY':
      return BUSY;
    case 'ROLE_MISMATCH':
      return '無權限';
    case 'NOT_FOUND':
      return '找不到此認證申請';
    default:
      return errorMessage(err);
  }
};

/**
 * ADMIN 保母認證詳情（SD-TRUST §9.1 `/admin/kyc/sitters/:sitterId`，K4–K8；審核與停權合併，技術決策 12）。
 * 動作區依 `kycStatus`：`PENDING_REVIEW` → 核准 / 退件；`VERIFIED` → 停權；`SUSPENDED` → 解除停權；其他無動作。
 * 409 `KYC_STATE_CONFLICT`：`currentStatus` 等於本次目標 → 不顯示錯誤、重抓 K4；否則「此申請狀態已變更」並重抓（BR-23）。
 */
const AdminKycDetail: React.FC<{ sitterId: string }> = ({ sitterId }) => {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const query = useAdminKycSitterQuery(sitterId);
  const detail = query.data;
  const [reasons, setReasons] = useState<Record<ReasonField, string>>({
    rejectReason: '',
    suspendReason: '',
    unsuspendReason: ''
  });
  const [touched, setTouched] = useState<Record<ReasonField, boolean>>({
    rejectReason: false,
    suspendReason: false,
    unsuspendReason: false
  });
  const [pending, setPending] = useState<Action | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const refetch = () => qc.invalidateQueries({ queryKey: adminKycSitterQueryKey(sitterId) });

  const reasonValid = (f: ReasonField) => isValidRequiredText(reasons[f], REASON[f].max);
  const reasonError = (f: ReasonField): string | null => {
    const len = codePointLength(stripText(reasons[f]));
    if (len > REASON[f].max) return REASON[f].message;
    return touched[f] && len === 0 ? REASON[f].message : null;
  };

  const run = async (action: Action, call: () => Promise<unknown>, field?: ReasonField) => {
    if (pending) return;
    setPending(action);
    setActionError(null);
    try {
      await call();
      if (field) {
        setReasons((r) => ({ ...r, [field]: '' }));
        setTouched((t) => ({ ...t, [field]: false }));
      }
    } catch (e) {
      const err = getApiError(e);
      if (err.code === 'KYC_STATE_CONFLICT') {
        const current = payloadString(err, 'currentStatus');
        if (current !== TARGET[action]) setActionError(STATE_CHANGED);
      } else {
        setActionError(adminKycErrorText(err));
      }
    } finally {
      setPending(null);
      refetch();
    }
  };

  const recordId = detail?.latestRecord?.recordId;
  const latest = detail?.latestRecord;
  const loadError = query.error ? adminKycErrorText(getApiError(query.error)) : null;
  const shownError = actionError ?? loadError;

  const reasonField = (f: ReasonField) => (
    <CountedTextArea
      id={`admin-kyc-sitter-input-${REASON[f].slug}`}
      label={REASON[f].label}
      value={reasons[f]}
      onChange={(v) => {
        setReasons((r) => ({ ...r, [f]: v }));
        setTouched((t) => ({ ...t, [f]: true }));
      }}
      max={REASON[f].max}
      testId={`admin-kyc-sitter-input-${REASON[f].slug}`}
      overLimitMessage={REASON[f].message}
      error={reasonError(f)}
      disabled={pending !== null}
    />
  );

  return (
    <PageContainer testId="admin-kyc-sitter-page">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.5rem'
        }}
      >
        <h2 style={{ margin: 0 }}>保母認證詳情</h2>
        <Button
          type="button"
          variant="secondary"
          data-testid="admin-kyc-detail-back-btn"
          onClick={() => navigate('/admin/kyc')}
          style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
        >
          返回待審清單
        </Button>
      </div>

      {shownError && (
        <p role="alert" className="field-error" data-testid="admin-kyc-sitter-error">
          {shownError}
        </p>
      )}

      <div className="btn-row">
        <Button
          type="button"
          variant="secondary"
          data-testid="admin-kyc-sitter-btn-reload"
          disabled={query.isFetching}
          onClick={() => {
            setActionError(null);
            refetch();
          }}
        >
          重新載入
        </Button>
      </div>

      {query.isLoading ? (
        <LoadingBlock />
      ) : detail ? (
        <>
          <SectionCard>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.5rem'
              }}
            >
              <span className="muted" style={{ fontWeight: 600 }}>
                認證狀態
              </span>
              <KycStatusBadge status={detail.kycStatus} testId="admin-kyc-sitter-status-badge" />
            </div>
            <KV label="註冊姓名" testId="admin-kyc-sitter-full-name">
              {detail.fullName}
            </KV>
            <KV label="Email" testId="admin-kyc-sitter-email">
              {detail.email}
            </KV>
            {latest && (
              <KV label="提交時間" testId="admin-kyc-sitter-submitted-at">
                {formatDateTimeSlash(latest.submittedAt)}
              </KV>
            )}
            {latest?.status === 'REJECTED' && latest.rejectReason && (
              <div className="surface-block">
                <span className="field-label">退件原因</span>
                <p
                  data-testid="admin-kyc-sitter-reject-reason"
                  style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                >
                  {latest.rejectReason}
                </p>
              </div>
            )}
            {detail.kycStatus === 'SUSPENDED' && detail.suspendReason && (
              <div className="surface-block">
                <span className="field-label">停權原因</span>
                <p
                  data-testid="admin-kyc-sitter-suspend-reason"
                  style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                >
                  {detail.suspendReason}
                </p>
              </div>
            )}
            {!latest && (
              <p className="muted" style={{ margin: 0 }} data-testid="admin-kyc-sitter-no-record">
                尚無認證資料
              </p>
            )}
          </SectionCard>

          {latest?.files && (
            <section className="card-layered stack" style={{ padding: DOCUMENTS_CARD_PADDING }}>
              <h3 className="section-title">證件</h3>
              <KycDocuments files={latest.files} prefix="admin-kyc-sitter" />
            </section>
          )}

          {detail.kycStatus === 'PENDING_REVIEW' && recordId && latest?.status === 'PENDING' && (
            <SectionCard title="審核">
              <div className="btn-row">
                <Button
                  type="button"
                  className="btn-primary"
                  data-testid="admin-kyc-sitter-btn-approve"
                  disabled={pending !== null}
                  onClick={() => run('approve', () => approveKycRecord(recordId))}
                >
                  {pending === 'approve' ? '處理中…' : '核准'}
                </Button>
              </div>
              {reasonField('rejectReason')}
              <div className="btn-row">
                <Button
                  type="button"
                  variant="danger-outline"
                  data-testid="admin-kyc-sitter-btn-reject"
                  disabled={pending !== null || !reasonValid('rejectReason')}
                  onClick={() =>
                    run(
                      'reject',
                      () => rejectKycRecord(recordId, stripText(reasons.rejectReason)),
                      'rejectReason'
                    )
                  }
                >
                  {pending === 'reject' ? '處理中…' : '退件'}
                </Button>
              </div>
            </SectionCard>
          )}

          {detail.kycStatus === 'VERIFIED' && (
            <SectionCard title="停權">
              {reasonField('suspendReason')}
              <div className="btn-row">
                <Button
                  type="button"
                  data-testid="admin-kyc-sitter-btn-suspend"
                  disabled={pending !== null || !reasonValid('suspendReason')}
                  style={{ background: 'var(--color-error)', color: 'var(--color-on-error)' }}
                  onClick={() =>
                    run(
                      'suspend',
                      () => suspendSitter(sitterId, stripText(reasons.suspendReason)),
                      'suspendReason'
                    )
                  }
                >
                  {pending === 'suspend' ? '處理中…' : '執行停權'}
                </Button>
              </div>
            </SectionCard>
          )}

          {detail.kycStatus === 'SUSPENDED' && (
            <SectionCard title="解除停權">
              {reasonField('unsuspendReason')}
              <div className="btn-row">
                <Button
                  type="button"
                  data-testid="admin-kyc-sitter-btn-unsuspend"
                  disabled={pending !== null || !reasonValid('unsuspendReason')}
                  style={{ background: SUCCESS_TEXT_COLOR, color: '#ffffff' }}
                  onClick={() =>
                    run(
                      'unsuspend',
                      () => unsuspendSitter(sitterId, stripText(reasons.unsuspendReason)),
                      'unsuspendReason'
                    )
                  }
                >
                  {pending === 'unsuspend' ? '處理中…' : '解除停權'}
                </Button>
              </div>
            </SectionCard>
          )}
        </>
      ) : null}
    </PageContainer>
  );
};

export default AdminKycDetail;
