import { describe, expect, it } from 'vitest';
import { outOfRangePageTarget, totalPagesOf } from './pagination';

describe('notification pagination', () => {
  it('totalPagesOf 至少 1', () => {
    expect(totalPagesOf(0, 20)).toBe(1);
    expect(totalPagesOf(20, 20)).toBe(1);
    expect(totalPagesOf(21, 20)).toBe(2);
  });

  it.each<[number, number, number | null]>([
    [0, 0, null],
    [0, 100, null],
    [1, 25, null],
    [2, 25, 1],
    [5, 25, 1],
    [3, 0, 0],
    [1, 20, 0]
  ])('page %i、總數 %i → %s', (page, total, expected) => {
    expect(outOfRangePageTarget(page, total, 20)).toBe(expected);
  });
});
