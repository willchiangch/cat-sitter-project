import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Button from '../../components/ui/Button';
import {
  CountedTextArea,
  LoadingBlock,
  PageContainer,
  QueryErrorBlock,
  SectionCard
} from '../../components/orders/common';
import { STATUS_TONE_STYLE, SUCCESS_TEXT_COLOR } from '../../components/ui/statusTone';
import { getReferralCandidates, createReferral } from '../../api/trustCircleApi';
import { getApiError } from '../../api/apiError';
import { isWithinLimit } from '../../utils/text';

interface SitterReferralProps {
  ownerId: string;
  /** 有值 = 婉拒後轉介（PRD-027 BR-3 第二步，SD-010 §1.3 B）；無值 = 非訂單關聯轉介（SD-010 §1.3 D） */
  orderId?: string;
}

/** PRD-027 EX-16：轉介失敗不回滾婉拒，一律顯示同一文案、可重試（不讀後端 message） */
const REFERRAL_FAILED = '轉介未送出，請稍後再試';
/** 409 REFERRAL_ALREADY_SENT：同訂單只能轉介一次，不切成功畫面（避免誤以為新選的夥伴也已轉介） */
const REFERRAL_ALREADY_SENT = '此訂單已轉介過';

/** 推薦語上限：strip 後 200 code point（PRD-010 BR-12、SD-TRUST §2.6.1 P10-0，CQ-21） */
const MESSAGE_MAX = 200;

/**
 * 轉介信任圈夥伴（PRD-010 B、PRD-027 BR-3 / EX-16，SD-010 §1.2–1.3）。
 * 婉拒（O3）成立後，由婉拒對話框的 `sitter-order-decline-btn-referral` 帶 `?orderId=` 進入；此時只送 `orderId`，
 * 飼主由後端從訂單反查。轉介是獨立請求，失敗不影響已成立的婉拒。
 */
const SitterReferral: React.FC<SitterReferralProps> = ({ ownerId, orderId }) => {
  const candidatesQuery = useQuery({
    queryKey: ['referral-candidates', ownerId],
    queryFn: () => getReferralCandidates(ownerId),
    enabled: !!ownerId
  });
  const candidates = candidatesQuery.data ?? [];

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [alreadySent, setAlreadySent] = useState(false);

  const messageValid = isWithinLimit(message, MESSAGE_MAX);

  const toggleSelect = (sitterId: string) => {
    setSelectedIds((prev) =>
      prev.includes(sitterId) ? prev.filter((id) => id !== sitterId) : [...prev, sitterId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || alreadySent || !messageValid) return;
    setSubmitError(null);
    if (selectedIds.length === 0) {
      setSubmitError('請至少選擇一位推薦對象');
      return;
    }
    setSubmitting(true);
    try {
      await createReferral({
        ...(orderId ? { orderId } : { ownerId }),
        recommendedSitterIds: selectedIds,
        message
      });
      setSubmitted(true);
    } catch (err) {
      // 同訂單已轉介過（409 REFERRAL_ALREADY_SENT，SD-TRUST §2.6.1）：專用文案並停用送出；其餘一律通用文案（EX-16）
      const apiError = getApiError(err);
      if (apiError.status === 409 && apiError.code === 'REFERRAL_ALREADY_SENT') {
        setAlreadySent(true);
        setSubmitError(REFERRAL_ALREADY_SENT);
      } else {
        setSubmitError(REFERRAL_FAILED);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageContainer testId="sitter-referral-page">
      <div className="stack" style={{ gap: '0.375rem' }}>
        <h2 style={{ margin: 0 }}>轉介信任圈夥伴</h2>
        <p className="muted" style={{ margin: 0 }}>
          {orderId ? '已婉拒此預約。' : ''}
          從信任圈中選擇推薦對象，飼主與被推薦保母都會收到系統通知。
        </p>
      </div>

      {submitted ? (
        <SectionCard testId="referral-success-banner">
          <p role="status" style={{ margin: 0, fontWeight: 700, color: SUCCESS_TEXT_COLOR }}>
            轉介已送出
          </p>
        </SectionCard>
      ) : candidatesQuery.isLoading ? (
        <LoadingBlock />
      ) : candidatesQuery.error ? (
        <QueryErrorBlock error={candidatesQuery.error} onRetry={() => candidatesQuery.refetch()} />
      ) : candidates.length === 0 ? (
        <p className="muted" data-testid="sitter-referral-empty">
          信任圈內沒有可推薦的對象（可能尚未建立信任關係，或對象已將此飼主列入黑名單）
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="stack">
          <SectionCard title="推薦對象">
            <div className="stack" style={{ gap: '0.5rem' }} data-testid="referral-candidate-list">
              {candidates.map((c) => (
                <label
                  key={c.sitterId}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    flexWrap: 'wrap'
                  }}
                  data-testid={`referral-candidate-${c.sitterId}`}
                >
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(c.sitterId)}
                    onChange={() => toggleSelect(c.sitterId)}
                    data-testid={`referral-candidate-checkbox-${c.sitterId}`}
                  />
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{c.displayName}</span>
                  {!c.available && (
                    <span
                      style={{
                        ...STATUS_TONE_STYLE.warning,
                        fontSize: '0.75rem',
                        padding: '0.125rem 0.5rem',
                        borderRadius: '9999px',
                        whiteSpace: 'nowrap',
                        flexShrink: 0
                      }}
                    >
                      目前停權 / 休息中
                    </span>
                  )}
                </label>
              ))}
            </div>
          </SectionCard>

          <SectionCard>
            <CountedTextArea
              id="referral-message"
              label="推薦語"
              value={message}
              onChange={setMessage}
              max={MESSAGE_MAX}
              placeholder="例如：這位保母也很細心，特別擅長照顧老貓"
              overLimitMessage="推薦語最多 200 字"
              testId="referral-message-input"
              counterTestId="referral-message-counter"
            />
          </SectionCard>

          {submitError && (
            <p role="alert" className="field-error" data-testid="referral-error">
              {submitError}
            </p>
          )}

          <Button
            type="submit"
            className="btn-primary"
            fullWidth
            disabled={submitting || alreadySent || !messageValid}
            data-testid="referral-submit-btn"
          >
            {submitting ? '送出中…' : '送出轉介'}
          </Button>
        </form>
      )}
    </PageContainer>
  );
};

export default SitterReferral;
