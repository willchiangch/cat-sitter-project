import React from 'react';
import { NavLink } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { useRole } from '../../contexts/useRole';
import { useUnreadCountQuery } from '../../hooks/useNotifications';
import NotificationBadge from '../notifications/NotificationBadge';
import { notificationsHomeOf } from '../notifications/notificationRoutes';

/**
 * 底部導覽（SD-NOTIFY §9.1 全站列、§9.3；CQ-6）：SD-FRONTEND-SPEC 尚未定義完整五項 BottomNav（§3 待辦、
 * SD-NOTIFY §13.2 F-1），依 CQ-6 本次只放「通知」單項 `nav-bottom-notifications`，徽章為目前角色未讀數。
 * ADMIN 不渲染、不呼叫 NA4（SD-NOTIFY §9.3）。
 */
const BottomNav: React.FC = () => {
  const { currentRole } = useRole();
  const { data } = useUnreadCountQuery(currentRole);
  if (currentRole === 'admin') return null;

  return (
    <nav
      aria-label="底部導覽"
      className="glass-panel"
      style={{
        flexShrink: 0,
        display: 'flex',
        justifyContent: 'space-around',
        alignItems: 'center',
        height: '64px',
        padding: '0 1.5rem',
        background: 'var(--color-surface-low)'
      }}
    >
      <NavLink
        to={notificationsHomeOf(currentRole)}
        data-testid="nav-bottom-notifications"
        style={({ isActive }) => ({
          display: 'inline-flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '0.125rem',
          padding: '0.375rem 1rem',
          textDecoration: 'none',
          fontSize: '0.75rem',
          fontWeight: 600,
          whiteSpace: 'nowrap',
          color: isActive ? 'var(--color-primary)' : 'var(--color-on-surface-variant)'
        })}
      >
        <span style={{ position: 'relative', display: 'inline-flex' }}>
          <Bell size={22} aria-hidden="true" />
          <NotificationBadge count={data?.unreadCount} testId="nav-bottom-notifications-badge" />
        </span>
        通知
      </NavLink>
    </nav>
  );
};

export default BottomNav;
