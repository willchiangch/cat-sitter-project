import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Heart } from 'lucide-react';
import Button from '../ui/Button';
import ClampedText from '../ui/ClampedText';
import { usePublicSitterProfileQuery } from '../../hooks/usePublicProfile';
import { addFavoriteSitter, getMyFavorites, removeFavoriteSitter } from '../../api/favoriteApi';
import { getApiError } from '../../api/apiError';

/** 預設頭像：無 `avatarUrl` 時顯示名稱首字並帶 `data-default="true"`（SD-SUPPLY §9.2） */
const AVATAR_SIZE = 56;

/**
 * 預約頁頁首（SD-SUPPLY §9.1–§9.3、SD-ORDER §9.2）：**只依 SP5 回應的 `bookability`** 渲染，與 E31 並行、互不推導。
 * `NOT_VERIFIED` / `UNAVAILABLE` 不渲染任何 `public-booking-sitter-*`；自介 / 標籤 / 區域缺 → 該區塊不渲染；
 * 自介以 `ClampedText`（5 行）收合；區域文字固定「{city}{district}」；文字一律以 React 文字節點輸出（SEC-WEB-6）。
 * 收藏愛心（PRD-019，`client-booking-favorite-toggle`）只對飼主有效，查詢失敗時維持未收藏樣式。
 */
const BookingSitterCard: React.FC<{ sitterId: string; canFavorite: boolean }> = ({
  sitterId,
  canFavorite
}) => {
  const qc = useQueryClient();
  const profileQuery = usePublicSitterProfileQuery(sitterId);
  const profile = profileQuery.data;
  const favorites = useQuery({
    queryKey: ['favorites'],
    queryFn: getMyFavorites,
    enabled: canFavorite,
    retry: false
  });
  const isFavorited = (favorites.data ?? []).some((f) => f.sitterId === sitterId);
  const toggle = useMutation({
    mutationFn: () => (isFavorited ? removeFavoriteSitter(sitterId) : addFavoriteSitter(sitterId)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['favorites'] })
  });

  const favoriteButton = canFavorite && (
    <button
      type="button"
      onClick={() => !toggle.isPending && toggle.mutate()}
      disabled={toggle.isPending}
      aria-label={isFavorited ? '移除收藏' : '加入收藏'}
      aria-pressed={isFavorited}
      data-testid="client-booking-favorite-toggle"
      style={{
        background: 'none',
        border: 'none',
        cursor: 'pointer',
        flexShrink: 0,
        marginLeft: 'auto',
        padding: 4
      }}
    >
      <Heart
        size={22}
        fill={isFavorited ? 'currentColor' : 'none'}
        style={{
          color: isFavorited ? 'var(--color-error)' : 'var(--color-on-surface-variant)'
        }}
      />
    </button>
  );

  if (profileQuery.isLoading)
    return (
      <section
        className="card-layered"
        aria-busy="true"
        data-testid="public-booking-header-loading"
        style={{ padding: '1.25rem', display: 'flex', gap: '0.75rem', alignItems: 'center' }}
      >
        <div
          style={{
            width: AVATAR_SIZE,
            height: AVATAR_SIZE,
            borderRadius: '50%',
            background: 'var(--color-surface-low)',
            flexShrink: 0
          }}
        />
        <div
          style={{
            flex: 1,
            height: '1.25rem',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--color-surface-low)'
          }}
        />
      </section>
    );

  if (profileQuery.error || !profile) {
    const notFound = getApiError(profileQuery.error).code === 'NOT_FOUND';
    return (
      <section className="card-layered stack" style={{ padding: '1.25rem' }}>
        <p className="muted" style={{ margin: 0 }}>
          {notFound ? '找不到此保母' : '保母資料暫時無法載入'}
        </p>
        {!notFound && (
          <div className="btn-row">
            <Button type="button" variant="secondary" onClick={() => profileQuery.refetch()}>
              重試
            </Button>
          </div>
        )}
      </section>
    );
  }

  // 受限回應只有 sitterId / bookability：不渲染任何頁首內容（不揭露名稱與自介）
  if (profile.bookability === 'NOT_VERIFIED' || profile.bookability === 'UNAVAILABLE')
    return favoriteButton ? <div style={{ display: 'flex' }}>{favoriteButton}</div> : null;

  const tags = profile.tags ?? [];
  const areas = profile.serviceAreas ?? [];
  const initial = [...(profile.displayName ?? '保')][0];

  return (
    <section
      className="card-layered stack"
      style={{ padding: '1.25rem' }}
      data-testid="public-booking-sitter-header"
    >
      {/* 頭像與愛心同列、名稱獨佔下一列（長名稱不被頭像擠成多行，驗收 N14 / K7） */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
        {profile.avatarUrl ? (
          <img
            src={profile.avatarUrl}
            alt=""
            data-testid="public-booking-sitter-avatar"
            style={{
              width: AVATAR_SIZE,
              height: AVATAR_SIZE,
              borderRadius: '50%',
              objectFit: 'cover',
              flexShrink: 0
            }}
          />
        ) : (
          <div
            data-testid="public-booking-sitter-avatar"
            data-default="true"
            aria-hidden="true"
            style={{
              width: AVATAR_SIZE,
              height: AVATAR_SIZE,
              borderRadius: '50%',
              flexShrink: 0,
              background: 'var(--color-primary-container)',
              color: 'var(--color-on-primary-container)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 700,
              fontSize: '1.25rem'
            }}
          >
            {initial}
          </div>
        )}
        {profile.displayName && (
          <h2
            style={{
              margin: 0,
              order: 3,
              flexBasis: '100%',
              minWidth: 0,
              overflowWrap: 'anywhere'
            }}
            data-testid="public-booking-sitter-name"
          >
            {profile.displayName}
          </h2>
        )}
        {favoriteButton}
      </div>
      {profile.bio && (
        <div className="muted">
          <ClampedText text={profile.bio} testid="public-booking-sitter-bio" />
        </div>
      )}
      {tags.length > 0 && (
        <div className="btn-row" data-testid="public-booking-sitter-tags">
          {tags.map((tag, n) => (
            <span
              key={`${n}-${tag}`}
              className="surface-block"
              data-testid={`public-booking-sitter-tag-${n}`}
              style={{ padding: '0.125rem 0.5rem', fontSize: '0.75rem', overflowWrap: 'anywhere' }}
            >
              {tag}
            </span>
          ))}
        </div>
      )}
      {areas.length > 0 && (
        <div className="stack" style={{ gap: '0.25rem' }}>
          <span className="field-label" style={{ margin: 0 }}>
            服務區域
          </span>
          <div className="btn-row" data-testid="public-booking-sitter-areas">
            {areas.map((a, n) => (
              <span
                key={`${n}-${a.city}-${a.district}`}
                className="surface-block"
                data-testid={`public-booking-sitter-area-${n}`}
                style={{ padding: '0.125rem 0.5rem', fontSize: '0.75rem' }}
              >
                {`${a.city}${a.district}`}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};

export default BookingSitterCard;
