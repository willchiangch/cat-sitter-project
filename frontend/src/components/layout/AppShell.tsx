import React from 'react';

interface AppShellProps {
  children: React.ReactNode;
  /** 殼底部固定區（BottomNav），不隨內容捲動 */
  footer?: React.ReactNode;
}

const AppShell: React.FC<AppShellProps> = ({ children, footer }) => {
  return (
    <div
      style={{
        maxWidth: 'var(--max-width-mobile)',
        margin: '0 auto',
        height: '100vh',
        backgroundColor: 'var(--color-surface)',
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        boxShadow: 'var(--shadow-ambient)',
        overflow: 'hidden'
      }}
    >
      <main
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '0 1.5rem'
        }}
      >
        {children}
      </main>
      {footer}
    </div>
  );
};

export default AppShell;
