-- ============================================================
-- SD-NOTIFY §5.4（2026-12-24，PRD-020 / PRD-010 核准回寫）：只改 notification_templates 既有兩列，不動結構。
-- 相容前一版程式（滾動部署）：
--   ORDER_MEDIATED：outcomeLabel 以可空區段寫入；舊程式傳空參數時渲染為舊文字「平台已完成此訂單的調解」，不拋例外。
--   TRUST_CIRCLE_INVITED：只改 lifecycle / source，文字與參數不變。
-- 以 type 主鍵定位，重跑結果相同；category / mandatory 不變。不修改已上線的 V20261212_10 種子。
-- ============================================================
SET lock_timeout = '10s';

UPDATE notification_templates
SET content_template = '平台已完成此訂單的調解{{#outcomeLabel}}，結果：{{outcomeLabel}}{{/outcomeLabel}}',
    lifecycle        = 'ACTIVE',
    source           = 'PRD-020 BR-13',
    updated_at       = now()
WHERE type = 'ORDER_MEDIATED';

UPDATE notification_templates
SET lifecycle  = 'ACTIVE',
    source     = 'PRD-010 BR-13',
    updated_at = now()
WHERE type = 'TRUST_CIRCLE_INVITED';
