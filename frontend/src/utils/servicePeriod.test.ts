import { describe, expect, it } from 'vitest';
import { formatServicePeriod } from './servicePeriod';

/** SD-FRONTEND-SPEC §6.4.2、SD-ORDER CQ-59 */
describe('formatServicePeriod', () => {
  it('同一天 → 只顯示一個日期', () => {
    expect(formatServicePeriod('2026-12-31', '2026-12-31')).toBe('2026-12-31');
  });
  it('不同日 →「first ~ last」', () => {
    expect(formatServicePeriod('2026-12-30', '2026-12-31')).toBe('2026-12-30 ~ 2026-12-31');
  });
  it('last 缺 → 只顯示 first', () => {
    expect(formatServicePeriod('2026-12-31', undefined)).toBe('2026-12-31');
  });
  it('first 缺 →「—」', () => {
    expect(formatServicePeriod(undefined, '2026-12-31')).toBe('—');
    expect(formatServicePeriod(undefined, undefined)).toBe('—');
  });
});
