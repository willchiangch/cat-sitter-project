import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PreferencesPage } from './PreferencesPage';

/**
 * SD-NOTIFY §9.1 `/preferences`、§13.10 N-3（PRD-014 AC-3.1、BR-18、CQ-27）：NA7 三類依序渲染，
 * 「信任圈與轉介」可切換並有說明；帳號與安全停用；未知類別不渲染；NA8 送 `REFERRAL`。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { state } = vi.hoisted(() => ({
  state: { items: [] as unknown[], mutate: null as unknown as Mock<(vars: unknown) => void> }
}));

vi.mock('../../hooks/useNotifications', () => ({
  useNotificationPreferencesQuery: () => ({
    isPending: false,
    isError: false,
    isFetching: false,
    data: { items: state.items },
    refetch: vi.fn()
  }),
  useUpdateNotificationPreferenceMutation: () => ({
    isPending: false,
    mutate: (vars: unknown) => state.mutate(vars)
  })
}));

let container: HTMLDivElement;
let root: Root;
const q = (testId: string) =>
  container.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  state.mutate = vi.fn<(vars: unknown) => void>();
  state.items = [
    { category: 'ORDER_AFFAIR', enableEmail: true, editable: true },
    { category: 'REFERRAL', enableEmail: false, editable: true },
    { category: 'ACCOUNT_AUTH', enableEmail: true, editable: false },
    { category: 'SERVICE_RECORD', enableEmail: true, editable: true }
  ];
  act(() => root.render(<PreferencesPage />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('PreferencesPage', () => {
  it('三個開關依 NA7 順序；未知類別不渲染', () => {
    const switches = Array.from(
      container.querySelectorAll<HTMLInputElement>(
        '[data-testid="preferences-page"] [role="switch"]'
      )
    );
    expect(switches.map((s) => s.dataset.testid)).toEqual([
      'preferences-toggle-order-affair-email',
      'preferences-toggle-referral-email',
      'preferences-toggle-account-auth-email'
    ]);
  });

  it('信任圈與轉介：標籤、說明、可切換；帳號與安全停用', () => {
    const referral = q('preferences-toggle-referral-email')!;
    expect(container.querySelector(`label[for="${referral.id}"]`)?.textContent).toContain(
      '信任圈與轉介'
    );
    expect(q('preferences-referral-note')?.textContent).toBe('保母夥伴邀請、婉拒後的轉介推薦');
    expect(referral.checked).toBe(false);
    expect(referral.disabled).toBe(false);
    expect(q('preferences-toggle-account-auth-email')!.disabled).toBe(true);
  });

  it('點信任圈與轉介 → NA8 { REFERRAL, true }', () => {
    act(() => q('preferences-toggle-referral-email')!.click());
    expect(state.mutate).toHaveBeenCalledTimes(1);
    expect(state.mutate.mock.calls[0][0]).toEqual({ category: 'REFERRAL', enableEmail: true });
  });
});
