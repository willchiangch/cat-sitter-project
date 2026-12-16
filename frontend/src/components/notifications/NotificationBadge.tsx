import React from 'react';
import { badgeText } from './badgeText';

const NotificationBadge: React.FC<{ count: number | null | undefined; testId: string }> = ({
  count,
  testId
}) => {
  const text = badgeText(count);
  if (!text) return null;
  return (
    <span
      data-testid={testId}
      aria-label={`${text} 則未讀`}
      style={{
        position: 'absolute',
        top: '-4px',
        right: '-10px',
        minWidth: '1.125rem',
        height: '1.125rem',
        padding: '0 0.3rem',
        boxSizing: 'border-box',
        borderRadius: '9999px',
        background: 'var(--color-error)',
        color: 'var(--color-on-error)',
        fontSize: '0.6875rem',
        fontWeight: 700,
        lineHeight: '1.125rem',
        textAlign: 'center',
        whiteSpace: 'nowrap'
      }}
    >
      {text}
    </span>
  );
};

export default NotificationBadge;
