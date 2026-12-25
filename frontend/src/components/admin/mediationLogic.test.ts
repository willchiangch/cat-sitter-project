import { describe, expect, it } from 'vitest';
import type { OrderVisitItem } from '../../api/orderApi';
import {
  buildMediationRequest,
  mediationOutcomeHint,
  parseMediationAmount,
  predictMediationOutcome
} from './mediationLogic';

const v = (status: string): OrderVisitItem => ({
  visitId: `v-${status}`,
  serviceDate: '2026-12-01',
  planId: 'p',
  status,
  careLogSubmitted: false
});

describe('predictMediationOutcome（SD-ORDER §9.2，只依 E27 visits[]）', () => {
  it.each([
    [['DONE', 'PENDING'], 'COMPLETED'],
    [['CLOSED_BY_SYSTEM'], 'COMPLETED'],
    [['PENDING', 'CANCELLED'], 'CANCELLED'],
    [[], 'CANCELLED']
  ])('%j → %s', (statuses, expected) => {
    expect(predictMediationOutcome(statuses.map(v))).toBe(expected);
  });

  it('undefined 視為無行程 → 取消', () => {
    expect(predictMediationOutcome(undefined)).toBe('CANCELLED');
  });

  it('提示文字', () => {
    expect(mediationOutcomeHint('COMPLETED')).toBe('依目前行程，送出後訂單將結案');
    expect(mediationOutcomeHint('CANCELLED')).toBe('依目前行程，送出後訂單將取消');
  });
});

describe('parseMediationAmount（1–999,999 整數，空白 = 不登記）', () => {
  it.each([
    ['', true, undefined],
    ['  ', true, undefined],
    ['1', true, 1],
    ['999999', true, 999999],
    ['0', false, undefined],
    ['1000000', false, undefined],
    ['10.5', false, undefined],
    ['-3', false, undefined],
    ['１２', false, undefined],
    ['abc', false, undefined]
  ])('%j → valid=%s amount=%s', (raw, valid, amount) => {
    expect(parseMediationAmount(raw)).toEqual(amount === undefined ? { valid } : { valid, amount });
  });
});

describe('buildMediationRequest（E29 body）', () => {
  it('頂層 basis strip 後；無退款、無金額時只送 basis', () => {
    expect(buildMediationRequest({ basis: '　同意取消 ', refundDecisions: [] })).toEqual({
      basis: '同意取消'
    });
  });

  it('有金額時 adjustment 另帶同值 basis（M35 過渡 O-9）；有退款時帶 refundDecisions', () => {
    expect(
      buildMediationRequest({
        basis: '退第二天',
        amount: 500,
        refundDecisions: [{ paymentId: 'r1', exported: true }]
      })
    ).toEqual({
      basis: '退第二天',
      refundDecisions: [{ paymentId: 'r1', exported: true }],
      adjustment: { amount: 500, basis: '退第二天' }
    });
  });
});
