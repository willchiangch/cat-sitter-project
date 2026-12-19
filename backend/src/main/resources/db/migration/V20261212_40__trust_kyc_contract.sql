-- 第二次發布（SECOND RELEASE）：SD-TRUST §5.3 contract。與 SD-NOTIFY V20261212_20、SD-SUPPLY V20261212_30 同批，順序 _20 → _30 → _40（本檔）。
-- 版號原為 V20261207_30，依 SD-NOTIFY CQ-4（使用者 2026-12-12 決定）改為 V20261212_40。
-- 不在 Flyway 路徑內（誤放 db/migration 會在第一次發布執行：舊 revision 讀寫 profiles.is_open / kyc_status 失敗）。
-- 前置（SD-TRUST §5.3）：expand V20261207_10 與 SD-SUPPLY expand V20261207_20 已在先前發布執行；程式已不映射 / 不讀寫下列欄位；
--   舊 revision 無流量（T-D1）。部署前以唯讀連線執行 db/ops/trust_contract_precheck.sql：c01 / c02 非 0 時 VALIDATE 會失敗、整檔回滾，
--   須先處理資料再部署。屆時若 repo 已有更大版號，依 §5.1 版號通則改號，移回 db/migration 並去掉 .next。
-- 整檔在 Flyway 的單一交易內執行（PostgreSQL DDL 可交易）：任一句失敗（含 VALIDATE、lock_timeout 逾時）全部回滾，資料與欄位不變，可修正後重跑。
SET lock_timeout = '10s';

-- ============================================================================================================
-- 第一段：§5.1.1 重新同步（必須在任何 DROP 之前；讀 profiles.kyc_status 與 kyc_records.is_deleted）。
-- 內容與 db/ops/kyc_standings_resync.sql 逐句相同（去掉檔頭說明與 SET LOCAL lock_timeout，已由本檔開頭 SET 涵蓋）；
-- KycMigrationIntegrationTest 比對兩檔語句，任一邊修改都要同步。暫存表 ON COMMIT DROP 依賴本檔在交易內執行（Flyway 預設）。
-- BEGIN RESYNC
CREATE TEMP TABLE kyc_resync_scope ON COMMIT DROP AS
SELECT p.user_id AS sitter_id
  FROM profiles p
  JOIN users u ON u.id = p.user_id
 WHERE p.type = 'SITTER'
   AND NOT EXISTS (SELECT 1 FROM kyc_audit_logs a WHERE a.sitter_id = p.user_id)
   AND u.email NOT LIKE '%@e2e-journey.test'
   AND (p.updated_at >= (SELECT installed_on FROM flyway_schema_history WHERE version = '20261207.10')
        OR EXISTS (SELECT 1 FROM kyc_records k
                    WHERE k.sitter_id = p.user_id
                      AND k.created_at >= (SELECT installed_on FROM flyway_schema_history WHERE version = '20261207.10')));

-- B1
UPDATE kyc_records k
   SET submitted_at = k.created_at
 WHERE k.sitter_id IN (SELECT sitter_id FROM kyc_resync_scope)
   AND k.submitted_at <> k.created_at;

-- B2：有效紀錄的非最新者（superseded_at 尚未設定）= 下一筆較新有效紀錄的 created_at；is_deleted 者 = created_at
WITH ranked AS (
    SELECT id, lag(created_at) OVER (PARTITION BY sitter_id ORDER BY created_at DESC, id DESC) AS newer_created_at
      FROM kyc_records
     WHERE is_deleted = false
       AND sitter_id IN (SELECT sitter_id FROM kyc_resync_scope))
UPDATE kyc_records k
   SET superseded_at = r.newer_created_at
  FROM ranked r
 WHERE k.id = r.id AND r.newer_created_at IS NOT NULL AND k.superseded_at IS NULL;
UPDATE kyc_records
   SET superseded_at = created_at
 WHERE is_deleted = true AND superseded_at IS NULL
   AND sitter_id IN (SELECT sitter_id FROM kyc_resync_scope);

-- B3
WITH ext AS (
    SELECT id,
           CASE lower(substring(id_card_front_key FROM '\.([^.]*)$'))
               WHEN 'jpg' THEN 'JPEG' WHEN 'jpeg' THEN 'JPEG' WHEN 'png' THEN 'PNG' END AS front_fmt,
           CASE lower(substring(selfie_key FROM '\.([^.]*)$'))
               WHEN 'jpg' THEN 'JPEG' WHEN 'jpeg' THEN 'JPEG' WHEN 'png' THEN 'PNG' END AS selfie_fmt
      FROM kyc_records
     WHERE front_format IS NULL
       AND sitter_id IN (SELECT sitter_id FROM kyc_resync_scope))
UPDATE kyc_records k
   SET front_format = e.front_fmt, selfie_format = e.selfie_fmt
  FROM ext e
 WHERE k.id = e.id AND e.front_fmt IS NOT NULL AND e.selfie_fmt IS NOT NULL;

-- B4（upsert；只更新 kyc_status、latest_record_id、停權欄）
WITH latest AS (
    SELECT DISTINCT ON (sitter_id) sitter_id, id, status
      FROM kyc_records
     WHERE is_deleted = false
       AND sitter_id IN (SELECT sitter_id FROM kyc_resync_scope)
     ORDER BY sitter_id, created_at DESC, id DESC)
INSERT INTO kyc_standings (sitter_id, kyc_status, latest_record_id, suspend_reason, suspended_at)
SELECT p.user_id,
       s.status,
       l.id,
       CASE WHEN s.status = 'SUSPENDED' THEN '遷移前停權，原因未記錄' END,
       CASE WHEN s.status = 'SUSPENDED' THEN p.updated_at END
  FROM profiles p
  LEFT JOIN latest l ON l.sitter_id = p.user_id
 CROSS JOIN LATERAL (SELECT CASE
            WHEN p.kyc_status IN ('SUSPENDED', 'VERIFIED') THEN p.kyc_status
            WHEN l.status = 'PENDING' THEN 'PENDING_REVIEW'
            WHEN l.status = 'REJECTED' THEN 'REJECTED'
            WHEN l.status = 'APPROVED' THEN 'VERIFIED'
            ELSE 'UNVERIFIED' END AS status) s
 WHERE p.type = 'SITTER'
   AND p.user_id IN (SELECT sitter_id FROM kyc_resync_scope)
ON CONFLICT (sitter_id) DO UPDATE
   SET kyc_status = EXCLUDED.kyc_status,
       latest_record_id = EXCLUDED.latest_record_id,
       suspend_reason = CASE WHEN EXCLUDED.kyc_status = 'SUSPENDED'
                             THEN COALESCE(kyc_standings.suspend_reason, EXCLUDED.suspend_reason) END,
       suspended_at = CASE WHEN EXCLUDED.kyc_status = 'SUSPENDED'
                           THEN COALESCE(kyc_standings.suspended_at, EXCLUDED.suspended_at) END,
       suspended_by = CASE WHEN EXCLUDED.kyc_status = 'SUSPENDED' THEN kyc_standings.suspended_by END,
       updated_at = now();

-- 規則 (d)：註銷同步（不受範圍限制；只填 NULL）
INSERT INTO kyc_standings (sitter_id, account_closed_at)
SELECT p.user_id, u.updated_at
  FROM profiles p
  JOIN users u ON u.id = p.user_id
 WHERE p.type = 'SITTER' AND u.is_deleted = true
ON CONFLICT (sitter_id) DO UPDATE
   SET account_closed_at = COALESCE(kyc_standings.account_closed_at, EXCLUDED.account_closed_at),
       updated_at = CASE WHEN kyc_standings.account_closed_at IS NULL THEN now() ELSE kyc_standings.updated_at END;
-- END RESYNC

-- ============================================================================================================
-- 第二段：刪舊欄位 / 舊索引、驗證 NOT VALID 約束（全部 IF EXISTS / 冪等，欄位已不存在時重跑不失敗）。
-- profiles.version 不刪（去留由 SD-IDENTITY 決定）。
-- BEGIN CONTRACT
ALTER TABLE profiles DROP COLUMN IF EXISTS is_open;
ALTER TABLE profiles DROP COLUMN IF EXISTS kyc_status;
ALTER TABLE kyc_records
    DROP COLUMN IF EXISTS is_deleted,
    DROP COLUMN IF EXISTS created_by,
    DROP COLUMN IF EXISTS updated_by,
    DROP COLUMN IF EXISTS version;
DROP INDEX IF EXISTS idx_kyc_status;
DROP INDEX IF EXISTS idx_kyc_sitter_id;
ALTER TABLE kyc_records VALIDATE CONSTRAINT ck_kyc_records_status;
ALTER TABLE kyc_records VALIDATE CONSTRAINT ck_kyc_records_reject_reason;
-- END CONTRACT
