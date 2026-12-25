import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import MediationResult from './MediationResult';

/** SD-ORDER §9.2 調解結果區塊（PRD-020 §4.6、AC-2.3、AC-3.3；CQ-54） */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const text = () =>
  container
    .querySelector('[data-testid="owner-order-detail-mediation-result"]')
    ?.textContent?.replace(/\u00a0/g, ' ');

describe('MediationResult', () => {
  it('O15：已結案、Asia/Taipei 時間、手動與補登金額（補登加註）、依據', () => {
    act(() =>
      root.render(
        <MediationResult
          testId="owner-order-detail-mediation-result"
          mediation={{
            outcome: 'COMPLETED',
            mediatedAt: '2026-12-05T06:30:00Z',
            basis: '雙方同意退還第二天費用\n第二行',
            adjustments: [
              { paymentId: 'a1', amount: 500, source: 'EXPORTED_REFUND' },
              { paymentId: 'a2', amount: 1000, source: 'MANUAL' }
            ]
          }}
        />
      )
    );
    const t = text()!;
    expect(t).toContain('平台調解結果');
    expect(t).toContain('已結案');
    expect(t).toContain('2026-12-05 14:30');
    expect(t).toContain('$ 500（已匯出退款補登）');
    expect(t).toContain('$ 1,000');
    expect(t).not.toContain('$ 1,000（');
    expect(t).toContain('雙方同意退還第二天費用\n第二行');
    expect(container.querySelector('button')).toBeNull();
  });

  it('無調解退款、缺依據 →「無調解退款」「（未記錄）」', () => {
    act(() =>
      root.render(
        <MediationResult
          testId="owner-order-detail-mediation-result"
          mediation={{ outcome: 'CANCELLED', mediatedAt: '2026-12-05T06:30:00Z', adjustments: [] }}
        />
      )
    );
    const t = text()!;
    expect(t).toContain('已取消');
    expect(t).toContain('無調解退款');
    expect(t).toContain('（未記錄）');
  });
});
