import React, { useEffect, useRef } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { useRole } from '../../contexts/useRole';
import { useSitterKycSummaryQuery } from '../../hooks/useKyc';
import { kycBannerText } from './kycBanner';
import { STATUS_TONE_STYLE } from '../ui/statusTone';

const AppHeader: React.FC = () => {
  const { currentRole } = useRole();
  const navigate = useNavigate();
  const location = useLocation();
  const currentViewName = location.pathname;
  // 頁首鈴鐺與下拉已移除（PRD-014 G-1、SD-NOTIFY §9.1）：通知入口改為底部導覽 `nav-bottom-notifications`

  // 保母認證橫幅（SD-TRUST §9.1）：只在 SITTER 角色呼叫 K9（不簽網址）；載入中 / 失敗 → 不顯示橫幅（不擋頁面）。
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
          // header 本身已在 main 的 1.5rem padding 內，左右只留 0.75rem（G5 量測）
          padding: '0 0.75rem',
          borderBottom: '1px solid var(--color-outline-variant)'
        }}
      >
        {/* 返回上一頁 + Logo（minWidth 0：長內容不撐破 390px 殼） */}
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
