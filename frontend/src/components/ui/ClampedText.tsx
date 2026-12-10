import React, { useLayoutEffect, useRef, useState } from 'react';
import Button from './Button';
import { CLAMP_TOGGLE_LABEL, DEFAULT_CLAMP_LINES, isClampOverflowing } from './clampedTextLogic';

interface ClampedTextProps {
  text: string;
  /** 收合行數；模組不得自訂，除非該模組 SD 明載理由（SD-FRONTEND-SPEC §2.10） */
  lines?: number;
  /** 文字容器 testid；切換鈕為 `{testid}-toggle` */
  testid: string;
}

/**
 * 唯讀長文字收合（SD-FRONTEND-SPEC §2.10）。行數以實際渲染行數計（含 `\n` 與自動折行）：
 * 收合時套 `-webkit-line-clamp`，量測 `scrollHeight > clientHeight + 1` 才顯示切換；`ResizeObserver` 於寬度變化時重算。
 * 展開時無法量測（未套 clamp），沿用收合時的結果；寬度在展開時改變則收合後重算。
 * 文字一律以 React 文字節點輸出（SEC-WEB-6）。
 */
const ClampedText: React.FC<ClampedTextProps> = ({ text, lines = DEFAULT_CLAMP_LINES, testid }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const measure = () => setOverflowing(isClampOverflowing(el.scrollHeight, el.clientHeight));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, lines, expanded]);

  const clampStyle: React.CSSProperties = expanded
    ? {}
    : {
        display: '-webkit-box',
        WebkitLineClamp: lines,
        WebkitBoxOrient: 'vertical',
        overflow: 'hidden'
      };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
      <div
        ref={ref}
        data-testid={testid}
        style={{
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          width: '100%',
          minWidth: 0,
          ...clampStyle
        }}
      >
        {text}
      </div>
      {overflowing && (
        <Button
          type="button"
          variant="secondary"
          data-testid={`${testid}-toggle`}
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          style={{
            padding: '0.25rem 0.75rem',
            fontSize: '0.8125rem',
            whiteSpace: 'nowrap',
            flexShrink: 0
          }}
        >
          {expanded ? CLAMP_TOGGLE_LABEL.expanded : CLAMP_TOGGLE_LABEL.collapsed}
        </Button>
      )}
    </div>
  );
};

export default ClampedText;
