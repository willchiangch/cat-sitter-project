import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import Button from '../../components/ui/Button';
import StatusChip from '../../components/ui/StatusChip';
import {
  isMediatedModification,
  MODIFICATION_MEDIATED_NOTE,
  modificationChipDataAttrs,
  modificationDisplayLabel,
  modificationTypeLabel,
  partyLabel
} from '../../components/ui/statusLabels';
import PaymentSection from '../../components/orders/PaymentSection';
import ModificationEditor from '../../components/orders/ModificationEditor';
import AdjustmentFields from '../../components/orders/AdjustmentFields';
import ModificationPreviewAmounts from '../../components/orders/ModificationPreviewAmounts';
import {
  adjustmentBody,
  modificationDetailDiffText,
  isDraftValid,
  removedVisitLabels,
  type AdjustmentDraft,
  type ModificationDraft
} from '../../components/orders/modificationDraft';
import {
  CountedTextArea,
  ErrorText,
  KV,
  LoadingBlock,
  PageContainer,
  QueryErrorBlock,
  SectionCard
} from '../../components/orders/common';
import {
  orderKeys,
  useInvalidateOrder,
  useModificationQuery,
  useOrderDetailQuery
} from '../../hooks/useOrders';
import { useIdempotentAction } from '../../hooks/useIdempotentAction';
import { useLatestDebounced } from '../../hooks/useLatestDebounced';
import {
  acceptModification,
  openPaymentDispute,
  previewModificationQuote,
  quoteModification,
  rejectModification,
  withdrawModification
} from '../../api/orderApi';
import type {
  ModificationContent,
  ModificationDetail,
  OrderDetail,
  QuoteModificationRequest
} from '../../api/orderApi';
import { formatMoney } from '../../utils/money';
import { formatDateTime, isPast } from '../../utils/datetime';
import { codePointLength, isValidRequiredText, isWithinLimit, stripText } from '../../utils/text';
import { INFO_BANNER_STYLE, modificationTone } from '../../components/ui/statusTone';

const ContentView: React.FC<{
  title: string;
  content?: ModificationContent;
  detail: OrderDetail;
  testId: string;
}> = ({ title, content, detail, testId }) => {
  if (!content) return null;
  const plans = new Map((detail.groups ?? []).map((g) => [g.planId, g.planTitle]));
  const removed = removedVisitLabels(content, detail);
  const added = content.addItems ?? [];
  return (
    <div className="stack" style={{ gap: '0.25rem' }} data-testid={testId}>
      <strong style={{ fontSize: '0.875rem' }}>{title}</strong>
      {removed.length > 0 && (
        <span
          className="muted"
          style={{ overflowWrap: 'anywhere' }}
          data-testid={`${testId}-removed`}
        >
          減少：{removed.join('、')}
        </span>
      )}
      {added.length > 0 && (
        <span className="muted" style={{ overflowWrap: 'anywhere' }}>
          新增：
          {added.map((a) => `${a.date} ${plans.get(a.planId) ?? ''} × ${a.dailyCount}`).join('、')}
        </span>
      )}
      {removed.length === 0 && added.length === 0 && <span className="muted">—</span>}
    </div>
  );
};

/**
 * 保母報價表單（E33 試算 + E20，PRD-016 §4.3）：新內容預填飼主期望內容。
 * 金額一律取 E33 試算（SD-ORDER §9.2）：內容、加減金額、調整原因變動後防抖 400 ms，只採最後一次回應；
 * 送出成功後以 E20 回應的金額覆蓋 E19 快取，再重抓。
 */
const QuoteForm: React.FC<{ detail: OrderDetail; mod: ModificationDetail; onDone: () => void }> = ({
  detail,
  mod,
  onDone
}) => {
  const qc = useQueryClient();
  const cancelAll = mod.type === 'CANCEL_ALL';
  const [draft, setDraft] = useState<ModificationDraft>({
    removeVisitIds: mod.requestedContent?.removeVisitIds ?? [],
    addItems: mod.requestedContent?.addItems ?? []
  });
  const [adj, setAdj] = useState<AdjustmentDraft>({ surcharge: '', discount: '', reason: '' });
  const action = useIdempotentAction();
  const adjBody = adjustmentBody(adj, detail.modificationPricingMode === 'CUSTOM_ALLOWED');
  const hasAdj = Object.keys(adjBody).length > 0;
  const contentReady = cancelAll || isDraftValid(draft);
  const body: QuoteModificationRequest = {
    ...(cancelAll ? {} : { removeVisitIds: draft.removeVisitIds, addItems: draft.addItems }),
    ...adjBody
  };
  const preview = useLatestDebounced(contentReady ? body : null, (b, signal) =>
    previewModificationQuote(detail.orderId, mod.modificationId, b, signal)
  );
  const valid =
    contentReady &&
    (!hasAdj || isValidRequiredText(adj.reason, 200)) &&
    preview.status === 'success';

  return (
    <SectionCard title="報價">
      {cancelAll ? (
        <p className="muted" style={{ margin: 0 }}>
          整筆取消：取消報價當下所有待執行行程
        </p>
      ) : (
        <ModificationEditor detail={detail} draft={draft} onChange={setDraft} />
      )}
      <AdjustmentFields
        detail={detail}
        surcharge={adj.surcharge}
        discount={adj.discount}
        reason={adj.reason}
        onChange={(p) => setAdj({ ...adj, ...p })}
      />
      <ModificationPreviewAmounts
        state={preview}
        role="SITTER"
        testIdPrefix="modification-quote-preview"
      />
      <ErrorText error={action.error} context="modificationQuote" />
      <div className="btn-row">
        <Button
          className="btn-primary"
          disabled={!valid || action.pending}
          onClick={async () => {
            const res = await action.run((key) =>
              quoteModification(detail.orderId, mod.modificationId, body, key)
            );
            if (!res) return;
            qc.setQueryData<ModificationDetail>(
              orderKeys.modification(detail.orderId, mod.modificationId),
              (prev) =>
                prev && {
                  ...prev,
                  status: res.status,
                  systemAmount: res.systemAmount,
                  newTotalAmount: res.newTotalAmount,
                  netPaid: res.netPaid,
                  diff: res.diff,
                  expiresAt: res.expiresAt ?? prev.expiresAt,
                  allowedActions: []
                }
            );
            onDone();
          }}
          data-testid="modification-btn-quote"
        >
          {action.pending ? '送出中…' : '送出報價'}
        </Button>
      </div>
    </SectionCard>
  );
};

/**
 * 協商頁（SD-ORDER §9.1 `/orders/:orderId/modifications/:modificationId`，E19、E20–E24；
 * 取代 `/sitter/orders/:orderId/quote`、`/owner/orders/:orderId/modification-confirm`）。
 * 動作依 E19 `allowedActions`（後端已依 PRD-016 §4.6 與逾期計算）。
 */
const ModificationDetailPage: React.FC<{ orderId: string; modificationId: string }> = ({
  orderId,
  modificationId
}) => {
  const navigate = useNavigate();
  const orderQ = useOrderDetailQuery(orderId);
  const modQ = useModificationQuery(orderId, modificationId);
  const invalidate = useInvalidateOrder();
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeText, setDisputeText] = useState('');
  const reject = useIdempotentAction();
  const withdraw = useIdempotentAction();
  const accept = useIdempotentAction();
  const dispute = useIdempotentAction();

  if (orderQ.isLoading || modQ.isLoading)
    return (
      <PageContainer>
        <LoadingBlock />
      </PageContainer>
    );
  if (orderQ.error || modQ.error || !orderQ.data || !modQ.data)
    return (
      <PageContainer>
        <QueryErrorBlock
          error={orderQ.error ?? modQ.error}
          context="modification"
          onRetry={() => {
            orderQ.refetch();
            modQ.refetch();
          }}
        />
      </PageContainer>
    );

  const detail = orderQ.data;
  const mod = modQ.data;
  const isSitter = detail.role === 'SITTER';
  const actions = mod.allowedActions ?? [];
  const open = mod.status === 'REQUESTED' || mod.status === 'QUOTED';
  const expired = mod.status === 'EXPIRED' || (open && isPast(mod.expiresAt, detail.serverTime));
  const refresh = () => invalidate(orderId);
  const backHref = `/${isSitter ? 'sitter' : 'owner'}/orders/${orderId}`;
  const disputed = detail.status === 'DISPUTED';
  // 必填欄位留空按送出 → 欄位下方錯誤、不送出；超過上限由 CountedTextArea 立即標示並停用送出（SD-FRONTEND-SPEC §2.9）
  const rejectBlank = codePointLength(stripText(rejectReason)) === 0;
  const disputeBlank = codePointLength(stripText(disputeText)) === 0;

  return (
    <PageContainer testId="modification-detail">
      <div className="btn-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, color: 'var(--color-on-surface)' }}>訂單變更</h2>
        <StatusChip
          label={modificationDisplayLabel(mod.status, mod.endedReason)}
          tone={modificationTone(mod.status, mod.endedReason)}
          status={mod.status}
          testId="modification-detail-status"
          dataAttrs={modificationChipDataAttrs(mod.status, mod.endedReason)}
        />
      </div>
      {isMediatedModification(mod.status, mod.endedReason) && (
        <p role="status" className="muted" data-testid="modification-detail-mediated-note">
          {MODIFICATION_MEDIATED_NOTE}
        </p>
      )}

      <SectionCard>
        <KV label="類型">{modificationTypeLabel(mod.type)}</KV>
        <KV label="提出者">{partyLabel(mod.initiatedBy)}</KV>
        {mod.reason && <KV label="原因">{mod.reason}</KV>}
        {open && (
          <KV label="回應期限" testId="modification-detail-expires-at">
            {formatDateTime(mod.expiresAt)}
          </KV>
        )}
        {mod.endedAt && <KV label="結束時間">{formatDateTime(mod.endedAt)}</KV>}
        {mod.rejectReason && <KV label="拒絕原因">{mod.rejectReason}</KV>}
        <ContentView
          title="期望內容"
          content={mod.requestedContent}
          detail={detail}
          testId="modification-detail-requested-content"
        />
        <ContentView
          title="報價內容"
          content={mod.quotedContent}
          detail={detail}
          testId="modification-detail-quoted-content"
        />
      </SectionCard>

      {mod.newTotalAmount !== undefined && (
        <SectionCard title="金額" testId="modification-detail-diff">
          {mod.systemAmount !== undefined && (
            <KV label="系統計算新總額">{formatMoney(mod.systemAmount)}</KV>
          )}
          {!!mod.surchargeAmount && <KV label="加價">{formatMoney(mod.surchargeAmount)}</KV>}
          {!!mod.discountAmount && <KV label="折扣">{formatMoney(-mod.discountAmount)}</KV>}
          {mod.adjustmentReason && <KV label="調整原因">{mod.adjustmentReason}</KV>}
          <KV label="新總額">{formatMoney(mod.newTotalAmount)}</KV>
          {mod.netPaid !== undefined && <KV label="已收淨額">{formatMoney(mod.netPaid)}</KV>}
          <KV label="差額">{modificationDetailDiffText(mod.diff, mod.status, mod.endedReason)}</KV>
        </SectionCard>
      )}

      {disputed && (
        <div
          role="status"
          style={INFO_BANNER_STYLE}
          data-testid="modification-detail-disputed-banner"
        >
          訂單爭議處理中，請等候平台處理
        </div>
      )}
      {mod.initiatedBy === 'SYSTEM' && mod.status === 'AWAITING_REFUND' && (
        <p role="status" className="muted" data-testid="modification-detail-system-refund-message">
          此退款由系統建立，無法撤回
        </p>
      )}

      {expired && (
        <p role="status" className="muted" data-testid="modification-detail-expired-message">
          此變更請求已逾期
        </p>
      )}

      {mod.status === 'SETTLED' && (
        // 退款結算 →「變更已完成」；補款 / 差額 0 →「變更已生效」（PRD-023 §4.3 / §4.4、TS-JOURNEY-04 J4-11 / J4-20）
        <p role="status" className="muted" data-testid="modification-detail-result-message">
          {mod.payment?.direction === 'REFUND' ? '變更已完成' : '變更已生效'}
        </p>
      )}

      {!expired && actions.includes('QUOTE') && (
        <QuoteForm detail={detail} mod={mod} onDone={refresh} />
      )}

      {!expired &&
        (actions.includes('ACCEPT') ||
          actions.includes('REJECT') ||
          actions.includes('WITHDRAW')) && (
          <div className="stack">
            <div className="btn-row">
              {actions.includes('ACCEPT') && (
                <Button
                  className="btn-primary"
                  disabled={accept.pending}
                  onClick={async () => {
                    const res = await accept.run((key) =>
                      acceptModification(orderId, modificationId, key)
                    );
                    if (res) refresh();
                  }}
                  data-testid="modification-btn-accept"
                >
                  {accept.pending ? '處理中…' : '同意變更'}
                </Button>
              )}
              {actions.includes('REJECT') && !rejectOpen && (
                <Button
                  variant="danger-outline"
                  onClick={async () => {
                    if (isSitter) {
                      setRejectOpen(true);
                      return;
                    }
                    const res = await reject.run((key) =>
                      rejectModification(orderId, modificationId, undefined, key)
                    );
                    if (res) refresh();
                  }}
                  disabled={reject.pending}
                  data-testid="modification-btn-reject"
                >
                  拒絕變更
                </Button>
              )}
              {actions.includes('WITHDRAW') && (
                <Button
                  variant="secondary"
                  disabled={withdraw.pending}
                  onClick={async () => {
                    const res = await withdraw.run((key) =>
                      withdrawModification(orderId, modificationId, key)
                    );
                    if (res) refresh();
                  }}
                  data-testid="modification-btn-withdraw"
                >
                  撤回請求
                </Button>
              )}
            </div>
            {rejectOpen && (
              <div className="stack">
                <CountedTextArea
                  id="mod-reject-reason"
                  label="拒絕原因（必填）"
                  value={rejectReason}
                  onChange={setRejectReason}
                  max={200}
                  error={rejectBlank ? '請填寫拒絕原因' : null}
                  testId="modification-input-reject-reason"
                />
                <div className="btn-row">
                  <Button variant="secondary" onClick={() => setRejectOpen(false)}>
                    取消
                  </Button>
                  <Button
                    variant="danger-outline"
                    disabled={reject.pending || !isValidRequiredText(rejectReason, 200)}
                    onClick={async () => {
                      const res = await reject.run((key) =>
                        rejectModification(orderId, modificationId, stripText(rejectReason), key)
                      );
                      if (res) {
                        setRejectOpen(false);
                        refresh();
                      }
                    }}
                    data-testid="modification-btn-reject-confirm"
                  >
                    {reject.pending ? '送出中…' : '確認拒絕'}
                  </Button>
                </div>
              </div>
            )}
            <ErrorText
              error={accept.error ?? reject.error ?? withdraw.error}
              context={accept.error ? 'settlement' : 'modification'}
            />
          </div>
        )}

      {mod.payment && (
        <PaymentSection
          orderId={orderId}
          serverTime={detail.serverTime}
          viewerRole={detail.role}
          title={mod.payment.direction === 'REFUND' ? '退款' : '補款'}
          filter={(p) => p.paymentId === mod.payment!.paymentId}
          refundDisputeHref={
            !isSitter && !disputed
              ? `/orders/${orderId}/modifications/${modificationId}`
              : undefined
          }
        />
      )}

      {(actions.includes('PAYMENT_DISPUTE') || mod.disputeAvailableAt) && (
        <SectionCard title="款項爭議">
          {mod.disputeAvailableAt && (
            <KV label="可申報時間" testId="payment-dispute-available-at">
              {formatDateTime(mod.disputeAvailableAt)}
            </KV>
          )}
          {actions.includes('PAYMENT_DISPUTE') && !disputeOpen && (
            <div className="btn-row">
              <Button
                variant="danger-outline"
                onClick={() => {
                  setDisputeOpen(true);
                }}
                data-testid="modification-btn-payment-dispute"
              >
                申報款項爭議
              </Button>
            </div>
          )}
          {disputeOpen && (
            <div className="stack">
              <CountedTextArea
                id="payment-dispute"
                label="爭議說明"
                value={disputeText}
                onChange={setDisputeText}
                max={500}
                rows={5}
                error={disputeBlank ? '請填寫爭議說明（500 字以內）' : null}
                testId="payment-dispute-input-description"
              />
              <ErrorText error={dispute.error} context="paymentDispute" />
              <div className="btn-row">
                <Button variant="secondary" onClick={() => setDisputeOpen(false)}>
                  取消
                </Button>
                <Button
                  variant="danger-outline"
                  disabled={dispute.pending || disputeBlank || !isWithinLimit(disputeText, 500)}
                  onClick={async () => {
                    const res = await dispute.run((key) =>
                      openPaymentDispute(orderId, stripText(disputeText), key)
                    );
                    if (res) {
                      setDisputeOpen(false);
                      await refresh();
                      // 申報成功回訂單詳情（顯示爭議橫幅，TS-024 PD-02 / PD-04）
                      navigate(backHref);
                    }
                  }}
                  data-testid="payment-dispute-btn-submit"
                >
                  {dispute.pending ? '送出中…' : '送出'}
                </Button>
              </div>
            </div>
          )}
        </SectionCard>
      )}

      <div className="btn-row">
        <Button variant="secondary" onClick={() => navigate(backHref)}>
          返回訂單
        </Button>
      </div>
    </PageContainer>
  );
};

export default ModificationDetailPage;
