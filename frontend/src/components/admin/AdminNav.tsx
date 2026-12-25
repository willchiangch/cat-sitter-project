import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useRole } from '../../contexts/useRole';
import { ADMIN_NAV_ITEMS } from './adminNavItems';

/**
 * `/admin/*` 共用導覽（SD-ORDER §9.1、PRD-020 §4.1、AC-1.1）：只有 ADMIN 角色渲染；OWNER / SITTER 不渲染任何
 * `admin-nav-*`。後台桌機優先，在 390px 殼內以換行排列不溢出（SD-FRONTEND-SPEC §2.4、§5）。
 */
const isUnder = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

const AdminNav: React.FC = () => {
  const { currentRole } = useRole();
  const { pathname } = useLocation();
  if (currentRole !== 'admin') return null;
  return (
    <nav aria-label="管理後台" style={{ padding: '0 1.5rem' }} data-testid="admin-nav">
      <ul
        style={{
          listStyle: 'none',
          margin: 0,
          padding: 0,
          display: 'flex',
          flexWrap: 'wrap',
          gap: '0.5rem'
        }}
      >
        {ADMIN_NAV_ITEMS.map((item) => {
          // 作用中：目前路徑在 `to` 之下，或在過渡轉址目標之下（`/admin/sitters` → `/admin/trust-scores`）
          const isActive = [item.to, ...(item.activePrefixes ?? [])].some((p) =>
            isUnder(pathname, p)
          );
          return (
            <li key={item.testId} style={{ flexShrink: 0 }}>
              <Link
                to={item.to}
                data-testid={item.testId}
                aria-current={isActive ? 'page' : undefined}
                style={{
                  display: 'inline-block',
                  padding: '0.375rem 0.875rem',
                  borderRadius: '9999px',
                  whiteSpace: 'nowrap',
                  textDecoration: 'none',
                  fontSize: '0.875rem',
                  fontWeight: 600,
                  background: isActive
                    ? 'var(--color-primary-container)'
                    : 'var(--color-surface-low)',
                  color: isActive
                    ? 'var(--color-on-primary-container)'
                    : 'var(--color-on-surface-variant)'
                }}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};

export default AdminNav;
