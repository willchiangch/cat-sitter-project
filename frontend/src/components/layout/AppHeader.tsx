import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { useRole } from '../../contexts/useRole';
import {
  useUnreadCountQuery,
  useNotificationsQuery,
  useMarkAsReadMutation,
  useMarkAllAsReadMutation
} from '../../hooks/useNotifications';
import { useSitterKycSummaryQuery } from '../../hooks/useKyc';
import { kycBannerText } from './kycBanner';
import type { NotificationDto } from '../../api/notificationApi';
import { resolveNotificationLink } from '../notifications/resolveNotificationLink';
import { formatDateTime } from '../../utils/datetime';
import { STATUS_TONE_STYLE } from '../ui/statusTone';

const AppHeader: React.FC = () => {
  const { currentRole } = useRole();
  const navigate = useNavigate();
  const location = useLocation();
  const currentViewName = location.pathname;
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const roleParam =
    currentRole === 'client' ? 'OWNER' : currentRole === 'sitter' ? 'SITTER' : undefined;

  // 1. 查詢未讀通知數 (Polling 60秒， stales 30秒)
  const { data: unreadCount = 0 } = useUnreadCountQuery(roleParam);

  // 2. 查詢最近的通知列表 (Dropdown 只顯示前 10 筆)
  const { data: notificationsData } = useNotificationsQuery(0, 10, undefined, roleParam);
  const recentNotifications = notificationsData?.content || [];

  const markAsReadMutation = useMarkAsReadMutation(roleParam);
  const markAllAsReadMutation = useMarkAllAsReadMutation(roleParam);

  // 3. 保母認證橫幅（SD-TRUST §9.1）：只在 SITTER 角色呼叫 K9（不簽網址）；載入中 / 失敗 → 不顯示橫幅（不擋頁面）。
  // 與 /sitter/kyc 頁面共用同一個 query key，送出 / 409 後一起失效重抓；換頁時重新檢查（管理員可能已審核）
  const isSitter = currentRole === 'sitter';
  const {
    data: kycSummary,
    isError: kycError,
    refetch: refetchKyc
  } = useSitterKycSummaryQuery(isSitter);
  const kycCheckedPathRef = useRef(currentViewName);
  useEffect(() => {
    // 首次掛載由 useQuery 自己抓，這裡只負責「換頁後」重新檢查，避免一進站就打兩次
    if (kycCheckedPathRef.current === currentViewName) return;
    kycCheckedPathRef.current = currentViewName;
    if (isSitter) refetchKyc();
  }, [isSitter, currentViewName, refetchKyc]);
  const bannerText = isSitter && !kycError && kycSummary ? kycBannerText(kycSummary) : null;

  // 4. 點選外部關閉 Dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleNotificationClick = async (noti: NotificationDto) => {
    setDropdownOpen(false);
    if (!noti.isRead) {
      await markAsReadMutation.mutateAsync(noti.id);
    }

    // 依據 linkUrl 切換視圖（舊通知的不存在路徑在 resolveNotificationLink 轉換）
    const target = resolveNotificationLink(noti.linkUrl);
    if (target) navigate(target);
  };

  return (
    <div
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 100,
        display: 'flex',
        flexDirection: 'column',
        width: '100%'
      }}
    >
      {/* 頂部導覽列 */}
      <header
        className="glass-panel"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          height: '64px',
          // header 本身已在 main 的 1.5rem padding 內；再留 1.5rem 時返回鍵 + Logo + 「返回 Demo 首頁」+ 鈴鐺
          // 放不下，鈴鐺被擠出殼外約 3px（G5 量測）
          padding: '0 0.75rem',
          borderBottom: '1px solid var(--color-outline-variant)'
        }}
      >
        {/* 左側：返回上一頁 + Logo（minWidth 0 讓它讓位給右側小鈴鐺，不把鈴鐺擠出殼外） */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
          {location.pathname !== '/demo' && (
            <button
              onClick={() => navigate(-1)}
              aria-label="返回上一頁"
              data-testid="btn-back"
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                padding: '6px',
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--color-on-surface)'
              }}
              onMouseEnter={(e) =>
                (e.currentTarget.style.backgroundColor = 'var(--color-surface-low)')
              }
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
            >
              <ChevronLeft size={22} />
            </button>
          )}
          <div
            onClick={() => navigate('/demo')}
            style={{
              fontFamily: 'var(--font-display)',
              fontWeight: 700,
              fontSize: '1.25rem',
              color: 'var(--color-primary)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem'
            }}
          >
            🐾 WhiskerWatch
          </div>
          {location.pathname !== '/demo' && (
            <button
              onClick={() => navigate('/demo')}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: 'var(--color-on-surface-variant)',
                fontSize: '0.7rem',
                textDecoration: 'underline',
                whiteSpace: 'nowrap'
              }}
            >
              返回 Demo 首頁
            </button>
          )}
        </div>

        {/* 右側小鈴鐺 */}
        <div style={{ position: 'relative', flexShrink: 0 }} ref={dropdownRef}>
          <button
            onClick={() => setDropdownOpen(!dropdownOpen)}
            data-testid={`${currentRole}-header-bell`}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              fontSize: '1.5rem',
              padding: '6px',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              position: 'relative',
              transition: 'background-color 0.2s',
              outline: 'none'
            }}
            onMouseEnter={(e) =>
              (e.currentTarget.style.backgroundColor = 'var(--color-surface-low)')
            }
            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
          >
            🔔
            {unreadCount > 0 && (
              <span
                style={{
                  position: 'absolute',
                  top: '2px',
                  right: '2px',
                  backgroundColor: '#b02500',
                  color: 'white',
                  borderRadius: '50%',
                  fontSize: '0.65rem',
                  fontWeight: 'bold',
                  minWidth: '16px',
                  height: '16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '2px',
                  boxShadow: '0 2px 6px rgba(0,0,0,0.15)'
                }}
              >
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>

          {/* 下拉選單 Dropdown */}
          {dropdownOpen && (
            <div
              className="card-layered"
              data-testid={`${currentRole}-header-bell-dropdown`}
              style={{
                position: 'absolute',
                top: '48px',
                right: '0',
                width: '320px',
                maxHeight: '400px',
                display: 'flex',
                flexDirection: 'column',
                padding: '0.75rem 0',
                animation: 'fade-in 0.2s ease',
                zIndex: 200,
                border: '1px solid var(--color-outline-variant)'
              }}
            >
              {/* Dropdown Header */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '0.5rem 1rem 0.75rem 1rem',
                  borderBottom: '1px solid var(--color-surface-low)'
                }}
              >
                <span style={{ fontWeight: 700, fontSize: '0.9rem' }}>最新通知</span>
                {unreadCount > 0 && (
                  <button
                    onClick={() => markAllAsReadMutation.mutate()}
                    data-testid={`${currentRole}-header-bell-readall`}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--color-primary)',
                      fontSize: '0.8rem',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    全部標示已讀
                  </button>
                )}
              </div>

              {/* Dropdown 內容清單 */}
              <div style={{ overflowY: 'auto', flex: 1, maxHeight: '280px' }}>
                {recentNotifications.length === 0 ? (
                  <div
                    style={{
                      padding: '2rem',
                      textAlign: 'center',
                      color: 'var(--color-on-surface-variant)',
                      fontSize: '0.875rem'
                    }}
                  >
                    目前沒有通知 🐾
                  </div>
                ) : (
                  recentNotifications.map((noti) => (
                    <div
                      key={noti.id}
                      onClick={() => handleNotificationClick(noti)}
                      data-testid={`${currentRole}-header-bell-item-${noti.id}`}
                      style={{
                        padding: '0.75rem 1rem',
                        borderBottom: '1px solid var(--color-surface-low)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.25rem',
                        backgroundColor: noti.isRead ? 'transparent' : 'var(--color-surface-low)',
                        transition: 'background-color 0.2s'
                      }}
                      onMouseEnter={(e) =>
                        (e.currentTarget.style.backgroundColor = 'var(--color-surface-high)')
                      }
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.backgroundColor = noti.isRead
                          ? 'transparent'
                          : 'var(--color-surface-low)')
                      }
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center'
                        }}
                      >
                        <span
                          style={{
                            fontWeight: noti.isRead ? 500 : 700,
                            fontSize: '0.85rem',
                            color: 'var(--color-on-surface)'
                          }}
                        >
                          {noti.title}
                        </span>
                        {!noti.isRead && (
                          <span
                            style={{
                              width: '6px',
                              height: '6px',
                              borderRadius: '50%',
                              backgroundColor: 'var(--color-primary)'
                            }}
                          />
                        )}
                      </div>
                      <span
                        style={{
                          fontSize: '0.75rem',
                          color: 'var(--color-on-surface-variant)',
                          lineHeight: 1.3
                        }}
                      >
                        {noti.content}
                      </span>
                      <span
                        style={{
                          fontSize: '0.65rem',
                          color: 'var(--color-on-surface-variant)',
                          alignSelf: 'flex-end'
                        }}
                      >
                        {formatDateTime(noti.createdAt)}
                      </span>
                    </div>
                  ))
                )}
              </div>

              {/* Dropdown Footer */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  padding: '0.75rem 1rem 0.25rem 1rem',
                  borderTop: '1px solid var(--color-surface-low)',
                  fontSize: '0.8rem'
                }}
              >
                <button
                  onClick={() => {
                    setDropdownOpen(false);
                    navigate('/notifications');
                  }}
                  data-testid={`${currentRole}-header-bell-viewall`}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--color-primary)',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  進入通知中心
                </button>
                <button
                  onClick={() => {
                    setDropdownOpen(false);
                    navigate('/preferences');
                  }}
                  data-testid={`${currentRole}-header-bell-preferences`}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--color-on-surface-variant)',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  偏好設定
                </button>
                <button
                  onClick={() => {
                    setDropdownOpen(false);
                    navigate('/account-settings');
                  }}
                  data-testid={`${currentRole}-header-bell-account-settings`}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--color-on-surface-variant)',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  帳號設定
                </button>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* 保母認證橫幅（SD-TRUST §9.2 / PRD-017 BR-14）：VERIFIED 無橫幅；整條可點，導向 /sitter/kyc */}
      {bannerText && (
        <Link
          to="/sitter/kyc"
          data-testid="sitter-kyc-banner"
          style={{
            display: 'block',
            padding: '10px 1.5rem',
            backgroundColor: STATUS_TONE_STYLE.warning.backgroundColor,
            color: STATUS_TONE_STYLE.warning.color,
            fontSize: '0.8125rem',
            fontWeight: 600,
            lineHeight: 1.4,
            overflowWrap: 'anywhere',
            textDecoration: 'none',
            animation: 'fade-in 0.3s ease'
          }}
        >
          {bannerText}
        </Link>
      )}
    </div>
  );
};

export default AppHeader;
