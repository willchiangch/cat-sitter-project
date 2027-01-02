import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import Button from '../../components/ui/Button';
import StatusBadge from '../../components/ui/StatusBadge';
import StatusChip from '../../components/ui/StatusChip';
import { modificationTone, subStatusTone } from '../../components/ui/statusTone';
import {
  adminTaskResolutionLabel,
  adminTaskStatusLabel,
  adminTaskTypeLabel,
  cancelReasonLabel,
  isMediatedModification,
  MODIFICATION_MEDIATED_NOTE,
  modificationChipDataAttrs,
  modificationDisplayLabel,
  modificationTypeLabel,
  partyLabel,
  visitStatusLabel
} from '../../components/ui/statusLabels';
import PaymentSection from '../../components/orders/PaymentSection';
import MediationResult from '../../components/orders/MediationResult';
import { OrderGroupsView, QuoteBreakdown } from '../../components/orders/OrderSections';
import {
  ConfirmSheet,
  CountedTextArea,
  ErrorText,
  KV,
  LoadingBlock,
  PageContainer,
  QueryErrorBlock,
  SectionCard
} from '../../components/orders/common';
import {
  buildMediationRequest,
  MEDIATION_AMOUNT_ERROR,
  MEDIATION_BASIS_MAX,
  mediationOutcomeHint,
  parseMediationAmount,
  predictMediationOutcome
} from '../../components/admin/mediationLogic';
import { adminTaskKeys, useAdminOrderQuery, useInvalidateOrder } from '../../hooks/useOrders';
import { useIdempotentAction } from '../../hooks/useIdempotentAction';
import { adminMediate } from '../../api/orderApi';
import type { OrderDetail } from '../../api/orderApi';
import { getApiError } from '../../api/apiError';
import { formatDateTime } from '../../utils/datetime';
import { formatServicePeriod } from '../../utils/servicePeriod';
import { formatMoney } from '../../utils/money';
import { isValidRequiredText } from '../../utils/text';

type MediationAction = ReturnType<typeof useIdempotentAction>;

/**
 * 平台調解（E29，O15 / O17；SD-ORDER §9.1、§9.2，PRD-020 §4.5）：
 * - 每筆 `SUBMITTED` 退款（取自同一次 E27 `payments`）必選已匯出 / 未匯出
 * - 調解退款選填 1–999,999 整數；調解依據必填 strip 後 1–500
 * - 「完成調解」只開確認框（預估結果依 E27 `visits[]`），確認才產生 Idempotency-Key 並送出
 */
const MediationBlock: React.FC<{
  detail: OrderDetail;
  action: MediationAction;
  onSettled: (ok: boolean, error: unknown) => void;
}> = ({ detail, action, onSettled }) => {
  const submittedRefunds = (detail.payments ?? []).filter(
    (p) => p.direction === 'REFUND' && p.status === 'SUBMITTED'
  );
  const [decisions, setDecisions] = useState<Record<string, boolean | undefined>>({});
  const [amountRaw, setAmountRaw] = useState('');
  const [basis, setBasis] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const lastSig = useRef<string | null>(null);

  const amount = parseMediationAmount(amountRaw);
  const valid =
    submittedRefunds.every((p) => decisions[p.paymentId] !== undefined) &&
    amount.valid &&
    isValidRequiredText(basis, MEDIATION_BASIS_MAX);
  const outcome = predictMediationOutcome(detail.visits);

  const submit = async () => {
    setConfirmOpen(false);
    const body = buildMediationRequest({
      basis,
      amount: amount.amount,
      refundDecisions: submittedRefunds.map((p) => ({
        paymentId: p.paymentId,
        exported: decisions[p.paymentId] === true
      }))
    });
    // 內容改過才換 key（SD-ORDER §9.2）：同內容重試（網路 / 5xx）沿用同一把
    const sig = JSON.stringify(body);
    if (lastSig.current !== sig) action.reset();
    lastSig.current = sig;
    let failure: unknown = null;
    const res = await action.run(async (key) => {
      try {
        return await adminMediate(detail.orderId, body, key);
      } catch (e) {
        failure = e;
        throw e;
      }
    });
    onSettled(!!res, failure);
  };

  return (
    <SectionCard title="平台調解">
      {submittedRefunds.map((p) => (
        <fieldset
          key={p.paymentId}
          className="surface-block stack"
          style={{ gap: '0.375rem', border: 'none', margin: 0 }}
        >
          <legend style={{ padding: 0, overflowWrap: 'anywhere' }}>
            退款 {formatMoney(p.amount)} 是否已實際匯出？
          </legend>
          <div className="btn-row">
            {[true, false].map((v) => (
              <label
                key={String(v)}
                style={{
                  display: 'flex',
                  gap: '0.25rem',
                  alignItems: 'center',
                  whiteSpace: 'nowrap'
                }}
              >
                <input
                  type="radio"
                  name={`refund-${p.paymentId}`}
                  checked={decisions[p.paymentId] === v}
                  onChange={() => setDecisions({ ...decisions, [p.paymentId]: v })}
                  data-testid={`admin-mediation-refund-${p.paymentId}-${v ? 'exported' : 'not-exported'}`}
                />
                {v ? '已匯出' : '未匯出'}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <div>
        <label className="field-label" htmlFor="mediation-amount">
          調解退款（選填）
        </label>
        <input
          id="mediation-amount"
          className="form-input"
          inputMode="numeric"
          value={amountRaw}
          onChange={(e) => setAmountRaw(e.target.value)}
          aria-invalid={amount.valid ? undefined : true}
          data-testid="admin-mediation-input-amount"
          style={{ width: '100%', minWidth: 0 }}
        />
        {!amount.valid && (
          <p role="alert" className="field-error" data-testid="admin-mediation-input-amount-error">
            {MEDIATION_AMOUNT_ERROR}
          </p>
        )}
      </div>
      <CountedTextArea
        id="mediation-basis"
        label="調解依據"
        value={basis}
        onChange={setBasis}
        max={MEDIATION_BASIS_MAX}
        rows={4}
        testId="admin-mediation-input-basis"
      />
      <div className="btn-row">
        <Button
          className="btn-primary"
          disabled={!valid || action.pending}
          onClick={() => setConfirmOpen(true)}
          data-testid="admin-mediation-btn-submit"
          style={{ whiteSpace: 'nowrap' }}
        >
          {action.pending ? '送出中…' : '完成調解'}
        </Button>
      </div>
      <ConfirmSheet
        isOpen={confirmOpen}
        title="確認調解"
        message={
          <div className="stack" style={{ gap: '0.25rem' }}>
            <span data-testid="admin-mediation-confirm-dialog-outcome">
              {mediationOutcomeHint(outcome)}
            </span>
            {amount.amount !== undefined && (
              <span data-testid="admin-mediation-confirm-dialog-amount">
                調解退款 {formatMoney(amount.amount)}
              </span>
            )}
          </div>
        }
        confirmText="確認送出"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={submit}
        pending={action.pending}
        testId="admin-mediation-confirm-dialog"
        confirmTestId="admin-mediation-confirm-dialog-btn-confirm"
        cancelTestId="admin-mediation-confirm-dialog-btn-cancel"
      />
    </SectionCard>
  );
};

/** 行程（E27 `visits[]` 唯讀，不另呼叫 F1；SD-ORDER §9.1 Q-3） */
const AdminVisitList: React.FC<{ detail: OrderDetail }> = ({ detail }) => {
  const visits = detail.visits ?? [];
  if (visits.length === 0) return null;
  const planTitle = (planId: string) =>
    detail.groups?.find((g) => g.planId === planId)?.planTitle ?? '—';
  return (
    <SectionCard title="行程">
      {visits.map((v) => (
        <div
          key={v.visitId}
          className="surface-block stack"
          style={{ gap: '0.25rem' }}
          data-testid={`admin-order-visit-${v.visitId}`}
        >
          <div
            className="btn-row"
            style={{ alignItems: 'center', justifyContent: 'space-between' }}
          >
            <span style={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>
              {v.serviceDate} {planTitle(v.planId)}
            </span>
            <StatusChip
              label={visitStatusLabel(v.status)}
              tone={subStatusTone(v.status)}
              status={v.status}
            />
          </div>
          {v.careLogSubmitted && (
            <Link
              to={`/orders/${detail.orderId}/visits/${v.visitId}/care-log`}
              data-testid={`admin-order-visit-${v.visitId}-care-log-link`}
              style={{ color: 'var(--color-primary)', fontSize: '0.875rem' }}
            >
              查看照護日誌
            </Link>
          )}
        </div>
      ))}
    </SectionCard>
  );
};

/**
 * ADMIN 訂單唯讀頁（SD-ORDER §9.1 `/admin/orders/:orderId`；E27、E10、E12、E13、E16、E29；PRD-020 §4.3）。
 * 寫入入口只依 E27 `allowedActions`（BR-5）；不提供任何「確認收款」按鈕（BR-6）。
 */
const AdminOrderPage: React.FC<{ orderId: string }> = ({ orderId }) => {
  const { data: detail, isLoading, error, refetch } = useAdminOrderQuery(orderId);
  const invalidate = useInvalidateOrder();
  const qc = useQueryClient();
  const mediation = useIdempotentAction();
  // E29 200 後、E27 重抓完成前舊 detail 仍含 MEDIATE：本地旗標先隱藏調解區，避免以新 key 重送得 409
  const [mediated, setMediated] = useState(false);

  if (isLoading)
    return (
      <PageContainer>
        <LoadingBlock />
      </PageContainer>
    );
  if (error || !detail)
    return (
      <PageContainer>
        <QueryErrorBlock
          error={error}
          context="adminOrder"
          onRetry={() => refetch()}
          testId="admin-order-error"
        />
      </PageContainer>
    );

  const actions = detail.allowedActions ?? [];
  const refresh = () =>
    Promise.all([invalidate(orderId), qc.invalidateQueries({ queryKey: adminTaskKeys.all })]);

  // E29 結果：成功 → 重抓 E27 渲染結果區塊；§9.4 標「重抓」的錯誤也重抓（錯誤訊息放在頁面層，不隨調解區消失）
  const onMediationSettled = (ok: boolean, failure: unknown) => {
    if (ok) {
      setMediated(true);
      void refresh();
      return;
    }
    const err = getApiError(failure);
    if (
      err.code === 'ORDER_STATE_CONFLICT' ||
      (err.code === 'VALIDATION_FAILED' && err.payload.field === 'refundDecisions')
    )
      void refresh();
  };

  const modifications = detail.modifications ?? [];
  const tasks = detail.adminTasks ?? [];
  const logs = detail.logs ?? [];

  return (
    <PageContainer testId="admin-order-detail">
      <div
        className="btn-row"
        style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}
      >
        <h2 style={{ margin: 0, color: 'var(--color-on-surface)' }}>訂單（管理端）</h2>
        <StatusBadge status={detail.status} />
      </div>
      <SectionCard>
        <KV label="訂單編號">{detail.orderId.slice(0, 8).toUpperCase()}</KV>
        <KV label="服務期間" testId="admin-order-service-period">
          {formatServicePeriod(detail.firstServiceDate, detail.lastServiceDate)}
        </KV>
        {detail.cancellation && (
          <KV label="取消">{cancelReasonLabel(detail.cancellation.reasonCode)}</KV>
        )}
        {detail.cancellation?.reason && <KV label="取消原因">{detail.cancellation.reason}</KV>}
      </SectionCard>

      {detail.mediation && (
        <MediationResult mediation={detail.mediation} testId="admin-order-mediation-result" />
      )}

      <QuoteBreakdown detail={detail} />
      <OrderGroupsView groups={detail.groups} />
      <AdminVisitList detail={detail} />
      <PaymentSection
        orderId={orderId}
        serverTime={detail.serverTime}
        viewerRole="ADMIN"
        adminCanVoid={actions.includes('VOID_INITIAL_PAYMENT')}
      />

      {actions.includes('MEDIATE') && !mediated && (
        <MediationBlock detail={detail} action={mediation} onSettled={onMediationSettled} />
      )}
      <ErrorText error={mediation.error} context="adminMediation" testId="admin-mediation-error" />

      {modifications.length > 0 && (
        <SectionCard title="變更紀錄">
          {modifications.map((m) => (
            <div
              key={m.modificationId}
              className="surface-block stack"
              style={{ gap: '0.25rem' }}
              data-testid={`modification-history-item-${m.modificationId}`}
            >
              <div
                className="btn-row"
                style={{ alignItems: 'center', justifyContent: 'space-between' }}
              >
                <span style={{ fontWeight: 600, minWidth: 0 }}>
                  {modificationTypeLabel(m.type)}（{partyLabel(m.initiatedBy)}提出）
                </span>
                <StatusChip
                  label={modificationDisplayLabel(m.status, m.endedReason)}
                  tone={modificationTone(m.status, m.endedReason)}
                  status={m.status}
                  testId={`modification-history-status-${m.modificationId}`}
                  dataAttrs={modificationChipDataAttrs(m.status, m.endedReason)}
                />
              </div>
              {isMediatedModification(m.status, m.endedReason) && (
                <span
                  className="muted"
                  data-testid={`modification-history-mediated-note-${m.modificationId}`}
                >
                  {MODIFICATION_MEDIATED_NOTE}
                </span>
              )}
              <span className="muted">{formatDateTime(m.createdAt)}</span>
              {m.reason && (
                <span className="muted" style={{ overflowWrap: 'anywhere' }}>
                  原因：{m.reason}
                </span>
              )}
            </div>
          ))}
        </SectionCard>
      )}

      {tasks.length > 0 && (
        <SectionCard title="待辦">
          {tasks.map((t) => (
            <div
              key={t.taskId}
              className="surface-block stack"
              style={{ gap: '0.25rem' }}
              data-testid={`admin-order-task-${t.taskId}`}
            >
              <div
                className="btn-row"
                style={{ alignItems: 'center', justifyContent: 'space-between' }}
              >
                <span style={{ fontWeight: 600, minWidth: 0 }}>{adminTaskTypeLabel(t.type)}</span>
                <span style={{ whiteSpace: 'nowrap' }}>{adminTaskStatusLabel(t.status)}</span>
              </div>
              {t.resolution && (
                <span className="muted">處理結果：{adminTaskResolutionLabel(t.resolution)}</span>
              )}
              <span className="muted">建立時間 {formatDateTime(t.createdAt)}</span>
            </div>
          ))}
        </SectionCard>
      )}

      <SectionCard title="稽核紀錄" testId="admin-order-logs">
        {logs.length === 0 ? (
          <span className="muted">尚無紀錄</span>
        ) : (
          logs.map((l, i) => (
            <div key={i} className="kv-row" data-testid={`admin-order-log-${i}`}>
              <span>{formatDateTime(l.createdAt)}</span>
              <span>
                {l.actionType}（{partyLabel(l.operatorRole)}）
              </span>
            </div>
          ))
        )}
      </SectionCard>
    </PageContainer>
  );
};

export default AdminOrderPage;
