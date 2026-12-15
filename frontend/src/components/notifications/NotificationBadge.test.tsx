import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import NotificationBadge from './NotificationBadge';
import { badgeText } from './badgeText';

/** PRD-014 AC-2.6 情境 2、BR-15（SD-NOTIFY §9.3）：0 → 不渲染；1–99 → 數字；≥ 100 → 99+ */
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

const badge = () =>
  container.querySelector<HTMLSpanElement>('[data-testid="nav-bottom-notifications-badge"]');

describe('badgeText', () => {
  it.each([
    [0, null],
    [undefined, null],
    [1, '1'],
    [99, '99'],
    [100, '99+'],
    [120, '99+']
  ])('%s → %s', (count, expected) => {
    expect(badgeText(count)).toBe(expected);
  });
});

describe('NotificationBadge', () => {
  it('未讀 0 不渲染', () => {
    act(() => root.render(<NotificationBadge count={0} testId="nav-bottom-notifications-badge" />));
    expect(badge()).toBeNull();
  });

  it('1–99 顯示數字', () => {
    act(() => root.render(<NotificationBadge count={3} testId="nav-bottom-notifications-badge" />));
    expect(badge()?.textContent).toBe('3');
  });

  it('≥ 100 顯示 99+', () => {
    act(() =>
      root.render(<NotificationBadge count={120} testId="nav-bottom-notifications-badge" />)
    );
    expect(badge()?.textContent).toBe('99+');
  });
});
