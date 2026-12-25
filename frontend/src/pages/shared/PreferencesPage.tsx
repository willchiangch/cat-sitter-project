import React, { useState } from 'react';
import Button from '../../components/ui/Button';
import { PAGE_PADDING } from '../../components/layout/pageLayout';
import {
  useNotificationPreferencesQuery,
  useUpdateNotificationPreferenceMutation
} from '../../hooks/useNotifications';
import type {
  EmailPreferenceCategory,
  NotificationPreferenceItem
} from '../../api/notificationApi';

/**
 * 通知偏好（SD-NOTIFY §9.1 `/preferences`；PRD-014 AC-3.1、3.2、3.4、3.6；BR-2、BR-18）。
 * 三類 Email 開關（帳號層級，不分角色；NA7 順序 訂單事務 → 信任圈與轉介 → 帳號與安全，2026-12-24 起含
 * `REFERRAL`，SD-NOTIFY §13.10 N-3）；站內通知一律寫入，不提供站內開關（PRD-014 G-4、G-10）。未知類別不渲染。
 * 切換即送出 NA8；失敗 → 開關回復原值並顯示「設定未儲存，請稍後再試」。
 */
const CATEGORY_META: Record<
  EmailPreferenceCategory,
  { label: string; testId: string; noteTestId: string; note: string }
> = {
  ORDER_AFFAIR: {
    label: '訂單事務',
    testId: 'preferences-toggle-order-affair-email',
    noteTestId: 'preferences-order-affair-mandatory-note',
    note: '關閉後，付款提醒、付款逾期取消、付款憑證被駁回、平台作廢付款或補款的通知仍會寄送 Email'
  },
  REFERRAL: {
    label: '信任圈與轉介',
    testId: 'preferences-toggle-referral-email',
    noteTestId: 'preferences-referral-note',
    note: '保母夥伴邀請、婉拒後的轉介推薦'
  },
  ACCOUNT_AUTH: {
    label: '帳號與安全',
    testId: 'preferences-toggle-account-auth-email',
    noteTestId: 'preferences-account-auth-locked-note',
    note: '帳號與安全通知無法關閉'
  }
};

const PreferenceRow: React.FC<{
  item: NotificationPreferenceItem;
  checked: boolean;
  saving: boolean;
  onToggle: (category: EmailPreferenceCategory, next: boolean) => void;
}> = ({ item, checked, saving, onToggle }) => {
  const meta = CATEGORY_META[item.category];
  const inputId = `pref-${item.category}`;
  const disabled = !item.editable || saving;
  return (
    <section className="card-layered stack" style={{ padding: '1.25rem', border: 'none' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
        <label
          htmlFor={inputId}
          style={{
            flex: 1,
            minWidth: 0,
            fontWeight: 700,
            color: 'var(--color-on-surface)',
            overflowWrap: 'anywhere'
          }}
        >
          {meta.label} Email 通知
        </label>
        <input
          id={inputId}
          type="checkbox"
          role="switch"
          aria-checked={checked}
          checked={checked}
          disabled={disabled}
          onChange={(e) => onToggle(item.category, e.target.checked)}
          data-testid={meta.testId}
          style={{
            flexShrink: 0,
            width: '2.75rem',
            height: '1.5rem',
            margin: 0,
            accentColor: 'var(--color-primary)',
            cursor: disabled ? 'not-allowed' : 'pointer'
          }}
        />
      </div>
      <p className="muted" data-testid={meta.noteTestId} style={{ margin: 0, lineHeight: 1.5 }}>
        {meta.note}
      </p>
    </section>
  );
};

export const PreferencesPage: React.FC = () => {
  const query = useNotificationPreferencesQuery();
  const update = useUpdateNotificationPreferenceMutation();
  // 送出中顯示目標值；失敗時清掉 → 回到伺服器值（原值）
  const [pending, setPending] = useState<{
    category: EmailPreferenceCategory;
    value: boolean;
  } | null>(null);
  const [saveError, setSaveError] = useState(false);

  const onToggle = (category: EmailPreferenceCategory, next: boolean) => {
    if (update.isPending) return;
    setSaveError(false);
    setPending({ category, value: next });
    update.mutate(
      { category, enableEmail: next },
      {
        onError: () => setSaveError(true),
        onSettled: () => setPending(null)
      }
    );
  };

  return (
    <div style={{ padding: PAGE_PADDING }} className="stack" data-testid="preferences-page">
      <div>
        <h2 style={{ margin: 0, color: 'var(--color-on-surface)' }}>通知偏好</h2>
        <p className="muted" style={{ margin: '0.25rem 0 0' }}>
          以下設定只影響 Email 通知。
        </p>
      </div>

      {query.isPending ? (
        <div
          role="status"
          className="muted"
          data-testid="preferences-loading"
          style={{ textAlign: 'center', padding: '2rem 0' }}
        >
          載入中…
        </div>
      ) : query.isError ? (
        <div role="alert" data-testid="preferences-error" className="surface-block stack">
          <p style={{ margin: 0, color: 'var(--color-error)', fontWeight: 600 }}>
            載入失敗，請稍後再試
          </p>
          <div className="btn-row">
            <Button
              variant="secondary"
              data-testid="preferences-btn-retry"
              disabled={query.isFetching}
              onClick={() => query.refetch()}
            >
              重試
            </Button>
          </div>
        </div>
      ) : (
        <>
          {saveError && (
            <p role="alert" className="field-error" data-testid="preferences-save-error">
              設定未儲存，請稍後再試
            </p>
          )}
          {query.data.items
            .filter((item) => Object.hasOwn(CATEGORY_META, item.category))
            .map((item) => (
              <PreferenceRow
                key={item.category}
                item={item}
                checked={pending?.category === item.category ? pending.value : item.enableEmail}
                saving={update.isPending}
                onToggle={onToggle}
              />
            ))}
        </>
      )}
    </div>
  );
};

export default PreferencesPage;
