import React from 'react';
import type { KycFileLink, KycLatestRecord } from '../../api/kycApi';

/** 證件卡片自身內距縮小，讓證件照更寬（頁面容器內距不動，SD-FRONTEND-SPEC §2.4 N17） */
export const DOCUMENTS_CARD_PADDING = '1rem 0.5rem';

const PARTS = [
  { key: 'idCardFront', slug: 'id-card-front', label: '身分證正面' },
  { key: 'selfie', slug: 'selfie', label: '半身自拍照' }
] as const;

/** 只有 `image/jpeg` / `image/png` 放進 img；遷移前舊資料（`application/octet-stream`）改下載連結（SD-TRUST §9.2、決策 19） */
const isInlineImage = (f: KycFileLink) =>
  f.contentType === 'image/jpeg' || f.contentType === 'image/png';

/**
 * 證件圖（SD-TRUST §9.2）：只用 K2 / K4 回傳的簽名網址（300 秒），過期後由頁面「重新載入」重抓。
 * testid：`{prefix}-image-id-card-front`、`{prefix}-image-selfie`；舊資料 `{prefix}-legacy-file-*`。
 */
const KycDocuments: React.FC<{ files: NonNullable<KycLatestRecord['files']>; prefix: string }> = ({
  files,
  prefix
}) => (
  <div
    style={{
      display: 'grid',
      // 單欄：390px 殼內證件照仍需 > 250px 寬才看得清楚（ui 驗收 U1、SD-FRONTEND-SPEC §2.4 N17）
      gridTemplateColumns: 'minmax(0, 1fr)',
      gap: '0.75rem'
    }}
  >
    {PARTS.map(({ key, slug, label }) => {
      const f = files[key];
      return (
        <figure key={key} style={{ margin: 0, minWidth: 0 }}>
          <figcaption className="field-label">{label}</figcaption>
          {isInlineImage(f) ? (
            <img
              src={f.url}
              alt={label}
              data-testid={`${prefix}-image-${slug}`}
              style={{
                width: '100%',
                maxHeight: '14rem',
                objectFit: 'contain',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--color-surface-low)',
                display: 'block'
              }}
            />
          ) : (
            <a
              href={f.url}
              download
              rel="noopener noreferrer"
              data-testid={`${prefix}-legacy-file-${slug}`}
              className="surface-block"
              style={{
                display: 'block',
                color: 'var(--color-primary)',
                fontWeight: 600,
                overflowWrap: 'anywhere'
              }}
            >
              下載{label}檔案
            </a>
          )}
        </figure>
      );
    })}
  </div>
);

export default KycDocuments;
