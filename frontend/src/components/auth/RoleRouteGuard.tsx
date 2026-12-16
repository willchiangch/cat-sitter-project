import { useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import Button from '../ui/Button';
import { useRole, type Role } from '../../contexts/useRole';
import { RoleSwitchError } from '../../contexts/manualRoleSwitch';
import { useUnreadCountQuery } from '../../hooks/useNotifications';
import { notificationsHomeOf, roleDisplayName } from '../notifications/notificationRoutes';
import { decideRoleRoute, needsRoleCheck, type UnreadCountState } from './roleRouteGuardLogic';

interface GuardLocationState {
  /** 切換失敗視同取消，導回通知中心後在頁首顯示（SD-NOTIFY §9.4、TS-014 NL-10(b)） */
  roleSwitchError?: string;
}

const SWITCH_FAILED = '切換身分失敗，請稍後再試';

/**
 * BR-25 全站角色前綴路由守衛（SD-NOTIFY §9.4、PRD-014 AC-2.5）。
 * 位置：`RequireAuth` 內、`RequireRole` 外的 layout route；依 pathname 只對 `/owner/*`、`/sitter/*` 判定
 * （公開別名 `/sitter/:sitterId/profile` 在 `RequireAuth` 外，不經過這裡，CQ-8）。
 * 不判定來源、不自動切換、不呼叫 NA5（不標已讀，BR-14）。判定表見 roleRouteGuardLogic.ts。
 */
const RoleRouteGuard = () => {
  const { currentRole, setRole } = useRole();
  const location = useLocation();
  const navigate = useNavigate();
  const [switching, setSwitching] = useState(false);

  const checking = needsRoleCheck(location.pathname, currentRole);
  // 與底部導覽徽章同一個 query key（React Query 去重）；ADMIN 不呼叫
  const unreadQuery = useUnreadCountQuery(currentRole);
  const unread: UnreadCountState = unreadQuery.isPending
    ? { status: 'pending' }
    : unreadQuery.isError
      ? { status: 'error' }
      : { status: 'success', otherRoleAvailable: unreadQuery.data.otherRoleAvailable };
  const decision = decideRoleRoute(location.pathname, currentRole, unread);

  const errorBanner = (location.state as GuardLocationState | null)?.roleSwitchError;

  if (checking && decision.kind === 'loading') {
    return (
      <div
        role="status"
        className="muted"
        data-testid="role-switch-guard-loading"
        style={{ padding: '2rem 0', textAlign: 'center' }}
      >
        載入中…
      </div>
    );
  }

  if (decision.kind === 'prompt') {
    const targetRole: Role = decision.routeRole;
    const target = `${location.pathname}${location.search}${location.hash}`;
    const cancelTo = notificationsHomeOf(currentRole);

    const onConfirm = async () => {
      setSwitching(true);
      try {
        // 沿用 /demo `btn-role-toggle` 同一套切換：RoleContext.setRole → manual 模式 POST /api/auth/switch-role
        await setRole(targetRole);
        navigate(target, { replace: true });
      } catch (err) {
        const message = err instanceof RoleSwitchError ? err.message : SWITCH_FAILED;
        navigate(cancelTo, {
          replace: true,
          state: { roleSwitchError: message } satisfies GuardLocationState
        });
      } finally {
        setSwitching(false);
      }
    };

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="role-switch-prompt-message"
        data-testid="role-switch-prompt"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 1000,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '1.5rem',
          background: 'rgba(45, 47, 46, 0.4)',
          backdropFilter: 'blur(4px)',
          WebkitBackdropFilter: 'blur(4px)'
        }}
      >
        <div
          className="card-layered stack"
          style={{ width: '100%', maxWidth: '342px', boxSizing: 'border-box', gap: '1.25rem' }}
        >
          <p
            id="role-switch-prompt-message"
            data-testid="role-switch-prompt-message"
            style={{
              margin: 0,
              fontSize: '1rem',
              fontWeight: 600,
              color: 'var(--color-on-surface)',
              overflowWrap: 'anywhere'
            }}
          >
            此頁面屬於{roleDisplayName(targetRole)}身分，是否切換？
          </p>
          <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
            <Button
              variant="secondary"
              data-testid="role-switch-prompt-btn-cancel"
              disabled={switching}
              onClick={() => navigate(cancelTo, { replace: true })}
            >
              取消
            </Button>
            <Button
              className="btn-primary"
              data-testid="role-switch-prompt-btn-confirm"
              disabled={switching}
              onClick={onConfirm}
              style={{ padding: '0.75rem 1.5rem', whiteSpace: 'nowrap' }}
            >
              {switching ? '切換中…' : '切換'}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {errorBanner && (
        <p role="alert" className="field-error" data-testid="role-switch-error">
          {errorBanner}
        </p>
      )}
      <Outlet />
    </>
  );
};

export default RoleRouteGuard;
