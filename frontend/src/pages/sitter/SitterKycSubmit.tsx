import React, { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import Button from '../../components/ui/Button';
import KycStatusBadge from '../../components/ui/KycStatusBadge';
import KycDocuments, { DOCUMENTS_CARD_PADDING } from '../../components/kyc/KycDocuments';
import { LoadingBlock, PageContainer, SectionCard } from '../../components/orders/common';
import { INFO_BANNER_STYLE } from '../../components/ui/statusTone';
import { KYC_QUERY_ROOT, useSitterKycMeQuery, useSitterKycSummaryQuery } from '../../hooks/useKyc';
import { useIdempotentAction } from '../../hooks/useIdempotentAction';
import { submitKyc } from '../../api/kycApi';
import { getApiError, payloadString, type ApiError } from '../../api/apiError';
import { errorMessage } from '../../api/errorMessages';
import { prepareKycFile } from '../../utils/imageFormat';
import { formatDateTimeSlash } from '../../utils/datetime';

type Part = 'idCardFront' | 'selfie';

interface PickedFile {
  file: File | null;
  error: string | null;
  preparing: boolean;
}

const EMPTY_PICK: PickedFile = { file: null, error: null, preparing: false };

const MSG = {
  type: '僅支援 JPG / PNG',
  size: '檔案不可超過 5 MB',
  missing: '請選擇檔案',
  state: '目前狀態無法提交',
  storage: '檔案服務暫時無法使用，請稍後再試',
  busy: '系統忙碌，請稍後再試',
  reused: '請重新送出',
  role: '請切換至保母身分',
  notFound: '找不到保母資料'
} as const;

const PART_SLUG: Record<Part, string> = { idCardFront: 'id-card-front', selfie: 'selfie' };

/** K1 / K2 錯誤碼 → 文案與位置（SD-TRUST §9.2 錯誤碼表保母端欄） */
const kycErrorText = (err: ApiError): { field?: Part; text: string } => {
  const field = payloadString(err, 'field');
  const part = field === 'idCardFront' || field === 'selfie' ? field : undefined;
  switch (err.code) {
    case 'KYC_STATE_CONFLICT':
      return { text: MSG.state };
    case 'KYC_FILE_TYPE_UNSUPPORTED':
      return { field: part, text: MSG.type };
    case 'KYC_FILE_TOO_LARGE':
      return { field: part, text: MSG.size };
    case 'VALIDATION_FAILED':
      return part ? { field: part, text: MSG.missing } : { text: errorMessage(err) };
    case 'STORAGE_UNAVAILABLE':
      return { text: MSG.storage };
    case 'INTERNAL_ERROR':
    case 'ORDER_BUSY':
      return { text: MSG.busy };
    case 'IDEMPOTENCY_KEY_REUSED':
      return { text: MSG.reused };
    case 'ROLE_MISMATCH':
      return { text: MSG.role };
    case 'NOT_FOUND':
      return { text: MSG.notFound };
    default:
      return { text: errorMessage(err) };
  }
};

/**
 * 保母實名認證頁（SD-TRUST §9.1 `/sitter/kyc`，K2 + K1）。
 * 選檔即依序：檔頭判定 JPEG / PNG → 重新編碼（維持格式、長邊 ≤ 4096）→ 以重編碼後 bytes 檢查 ≤ 5 MB；
 * `Idempotency-Key` 在按下送出時產生，同一次送出的重試（503 / 500 / ORDER_BUSY / IN_PROGRESS）沿用，改選檔案後換新 key。
 */
const SitterKycSubmit: React.FC = () => {
  const qc = useQueryClient();
  const meQuery = useSitterKycMeQuery();
  const summaryQuery = useSitterKycSummaryQuery(true);
  const action = useIdempotentAction();
  const [picked, setPicked] = useState<Record<Part, PickedFile>>({
    idCardFront: EMPTY_PICK,
    selfie: EMPTY_PICK
  });

  const me = meQuery.data;
  const status = me?.kycStatus ?? summaryQuery.data?.kycStatus;
  const showForm = status === 'UNVERIFIED' || status === 'REJECTED';
  const latest = me?.latestRecord;

  const refetchKyc = () => qc.invalidateQueries({ queryKey: KYC_QUERY_ROOT });

  // 每欄最新一次選檔的序號：前一次 prepareKycFile 較晚完成時丟棄，只保留最後一次選的檔案
  const pickSeq = useRef<Record<Part, number>>({ idCardFront: 0, selfie: 0 });

  const onPick = async (part: Part, file: File | null) => {
    action.reset();
    const seq = ++pickSeq.current[part];
    if (!file) {
      setPicked((p) => ({ ...p, [part]: EMPTY_PICK }));
      return;
    }
    setPicked((p) => ({ ...p, [part]: { file: null, error: null, preparing: true } }));
    const res = await prepareKycFile(file);
    if (seq !== pickSeq.current[part]) return;
    setPicked((p) => ({
      ...p,
      [part]: res.ok
        ? { file: res.file, error: null, preparing: false }
        : { file: null, error: res.reason === 'SIZE' ? MSG.size : MSG.type, preparing: false }
    }));
  };

  const preparing = picked.idCardFront.preparing || picked.selfie.preparing;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const front = picked.idCardFront;
    const selfie = picked.selfie;
    // 只選一張即送出 → 另一欄「請選擇檔案」；有欄位錯誤不送出
    const next = { ...picked };
    if (!front.file && !front.error) next.idCardFront = { ...front, error: MSG.missing };
    if (!selfie.file && !selfie.error) next.selfie = { ...selfie, error: MSG.missing };
    setPicked(next);
    if (!front.file || !selfie.file) return;
    const frontFile = front.file;
    const selfieFile = selfie.file;
    const res = await action.run(async (key) => {
      try {
        return await submitKyc(frontFile, selfieFile, key);
      } catch (e) {
        // 409 KYC_STATE_CONFLICT：「目前狀態無法提交」並重抓 K2（與 K9 橫幅）
        if (getApiError(e).code === 'KYC_STATE_CONFLICT') refetchKyc();
        throw e;
      }
    });
    if (res) {
      setPicked({ idCardFront: EMPTY_PICK, selfie: EMPTY_PICK });
      refetchKyc();
    }
  };

  // 送出錯誤（action.error）→ 欄位或頁面錯誤
  const submitErr = action.error ? kycErrorText(getApiError(action.error)) : null;
  const fieldError = (part: Part) =>
    picked[part].error ?? (submitErr?.field === part ? submitErr.text : null);
  const shownPageError = submitErr && !submitErr.field ? submitErr.text : null;
  const loadError = meQuery.error ? kycErrorText(getApiError(meQuery.error)).text : null;

  return (
    <PageContainer testId="sitter-kyc-page">
      <h2 style={{ margin: 0 }}>實名認證</h2>

      {meQuery.isLoading ? (
        <LoadingBlock text="載入認證狀態中…" />
      ) : (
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
              目前認證狀態
            </span>
            {status && <KycStatusBadge status={status} testId="sitter-kyc-status-badge" />}
          </div>
          {status === 'REJECTED' && latest?.rejectReason && (
            <div className="surface-block">
              <span className="field-label">未通過原因</span>
              <p
                data-testid="sitter-kyc-reject-reason"
                style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
              >
                {latest.rejectReason}
              </p>
            </div>
          )}
          {status === 'SUSPENDED' && me?.suspendReason && (
            <div className="surface-block">
              <span className="field-label">停權原因</span>
              <p style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {me.suspendReason}
              </p>
            </div>
          )}
          {latest && (
            <p className="muted" style={{ margin: 0 }}>
              最近提交時間：{formatDateTimeSlash(latest.submittedAt)}
            </p>
          )}
        </SectionCard>
      )}

      {(loadError || shownPageError) && (
        <p role="alert" className="field-error" data-testid="sitter-kyc-error">
          {shownPageError ?? loadError}
        </p>
      )}

      {!meQuery.isLoading && (
        <div className="btn-row">
          <Button
            type="button"
            variant="secondary"
            data-testid="sitter-kyc-btn-reload"
            disabled={meQuery.isFetching}
            onClick={() => {
              action.reset();
              refetchKyc();
            }}
          >
            重新載入
          </Button>
        </div>
      )}

      {latest?.files && (
        <section className="card-layered stack" style={{ padding: DOCUMENTS_CARD_PADDING }}>
          <h3 className="section-title">已提交的證件</h3>
          <KycDocuments files={latest.files} prefix="sitter-kyc" />
        </section>
      )}

      {showForm && (
        <>
          <p role="note" data-testid="sitter-kyc-collection-notice" style={INFO_BANNER_STYLE}>
            證件僅供平台實名審核使用，只有您與平台管理員可檢視
          </p>
          <SectionCard title={status === 'REJECTED' ? '重新提交認證資料' : '提交認證資料'}>
            <form data-testid="sitter-kyc-form" onSubmit={onSubmit} noValidate className="stack">
              {(['idCardFront', 'selfie'] as const).map((part) => {
                const id = `sitter-kyc-input-${PART_SLUG[part]}`;
                const err = fieldError(part);
                return (
                  <div key={part}>
                    <label className="field-label" htmlFor={id}>
                      {part === 'idCardFront' ? '身分證正面照片' : '五官清晰的半身自拍照'}
                    </label>
                    <input
                      id={id}
                      type="file"
                      accept="image/jpeg,image/png"
                      className="form-input"
                      data-testid={id}
                      aria-invalid={err ? true : undefined}
                      onChange={(e) => onPick(part, e.target.files?.[0] ?? null)}
                    />
                    <p className="muted" style={{ margin: '0.25rem 0 0', fontSize: '0.75rem' }}>
                      JPG / PNG，5 MB 以內
                    </p>
                    {err && (
                      <p role="alert" className="field-error" data-testid={`${id}-error`}>
                        {err}
                      </p>
                    )}
                  </div>
                );
              })}
              <Button
                type="submit"
                className="btn-primary"
                fullWidth
                data-testid="sitter-kyc-btn-submit"
                disabled={action.pending || preparing}
              >
                {action.pending ? '送出中…' : '送出認證資料'}
              </Button>
            </form>
          </SectionCard>
        </>
      )}
    </PageContainer>
  );
};

export default SitterKycSubmit;
