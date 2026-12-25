import React from 'react';
import type { OrderMediation } from '../../api/orderApi';
import { mediationOutcomeLabel } from '../ui/statusLabels';
import { formatDateTime } from '../../utils/datetime';
import { formatMoney } from '../../utils/money';
import { KV, SectionCard } from './common';

/** 已匯出退款的等額自動補登加註（PRD-020 §4.6、SD-ORDER §9.2 Q-2） */
const EXPORTED_REFUND_NOTE = '（已匯出退款補登）';

/**
 * 平台調解結果區塊（SD-ORDER §9.2、PRD-020 §4.6 / BR-15）：飼主、保母、ADMIN 三處內容相同，只換 testid。
 * 依據以 React 文字節點呈現（SEC-WEB-6）、`pre-wrap` 保留換行；舊資料缺依據顯示「（未記錄）」（CQ-54）。
 * 區塊內無任何操作按鈕。
 */
const MediationResult: React.FC<{ mediation: OrderMediation; testId: string }> = ({
  mediation,
  testId
}) => {
  const adjustments = mediation.adjustments ?? [];
  return (
    <SectionCard title="平台調解結果" testId={testId}>
      <KV label="結果">{mediationOutcomeLabel(mediation.outcome)}</KV>
      <KV label="調解時間">{formatDateTime(mediation.mediatedAt)}</KV>
      <div className="kv-row">
        <span>調解退款</span>
        {adjustments.length === 0 ? (
          <span>無調解退款</span>
        ) : (
          <span className="stack" style={{ gap: '0.125rem', alignItems: 'flex-end' }}>
            {adjustments.map((a) => (
              <span key={a.paymentId} style={{ whiteSpace: 'nowrap' }}>
                {formatMoney(a.amount)}
                {a.source === 'EXPORTED_REFUND' ? EXPORTED_REFUND_NOTE : ''}
              </span>
            ))}
          </span>
        )}
      </div>
      <div className="stack" style={{ gap: '0.25rem' }}>
        <span className="muted">調解依據</span>
        <p
          style={{
            margin: 0,
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            color: 'var(--color-on-surface)'
          }}
        >
          {mediation.basis ?? '（未記錄）'}
        </p>
      </div>
    </SectionCard>
  );
};

export default MediationResult;
