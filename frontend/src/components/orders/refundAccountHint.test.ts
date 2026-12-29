import { describe, expect, it } from 'vitest';
import {
  REFUND_ACCOUNT_HINT_OWNER,
  REFUND_ACCOUNT_HINT_SITTER,
  refundAccountHint
} from './refundAccountHint';

/** SD-ORDER §9.2「退款帳號提示」真值表（PRD-007 AC-1.2、M40）：4 purpose × 4 status × 3 角色 = 48 組 */
const PURPOSES = ['MODIFICATION_REFUND', 'ADMIN_ADJUSTMENT', 'INITIAL', 'SUPPLEMENT'] as const;
const STATUSES = ['UNPAID', 'SUBMITTED', 'VERIFIED', 'VOID'] as const;
const ROLES = ['SITTER', 'OWNER', 'ADMIN'] as const;

const expected = (purpose: string, status: string, role: string): string | null => {
  if (purpose !== 'MODIFICATION_REFUND') return null;
  if (status !== 'UNPAID' && status !== 'SUBMITTED') return null;
  if (role === 'SITTER') return '退款帳號請與飼主自行聯繫';
  if (role === 'OWNER') return '請將退款帳號提供給保母';
  return null;
};

describe('refundAccountHint 真值表', () => {
  const cases = PURPOSES.flatMap((p) => STATUSES.flatMap((s) => ROLES.map((r) => [p, s, r])));

  it('共 48 組，只有 4 組回文案', () => {
    expect(cases).toHaveLength(48);
    expect(cases.filter(([p, s, r]) => refundAccountHint(p, s, r) !== null)).toHaveLength(4);
  });

  it.each(cases)('%s × %s × %s', (purpose, status, role) => {
    expect(refundAccountHint(purpose, status, role)).toBe(expected(purpose, status, role));
  });

  it('文案常數與 SD 一致', () => {
    expect(REFUND_ACCOUNT_HINT_SITTER).toBe('退款帳號請與飼主自行聯繫');
    expect(REFUND_ACCOUNT_HINT_OWNER).toBe('請將退款帳號提供給保母');
  });

  it('未知 purpose / status / 角色 → null', () => {
    expect(refundAccountHint('UNKNOWN', 'UNPAID', 'SITTER')).toBeNull();
    expect(refundAccountHint('MODIFICATION_REFUND', 'EXPIRED', 'SITTER')).toBeNull();
    expect(refundAccountHint('MODIFICATION_REFUND', 'UNPAID', 'GUEST')).toBeNull();
    expect(refundAccountHint(undefined, 'UNPAID', 'OWNER')).toBeNull();
    expect(refundAccountHint('MODIFICATION_REFUND', undefined, 'OWNER')).toBeNull();
    expect(refundAccountHint('MODIFICATION_REFUND', 'UNPAID', undefined)).toBeNull();
  });
});
