-- SD-TRUST §5.1.1 滾動部署空窗的重新同步（可重跑；不在 Flyway 路徑內）。
-- 執行時機：部署清單 T-D4（新 revision 接 100% 流量後），執行需使用者當次同意。
-- 執行方式（單一交易，任何錯誤整批回滾後可重跑）：
--   psql "$DATABASE_URL" --single-transaction -v ON_ERROR_STOP=1 -f kyc_standings_resync.sql
-- contract 遷移 V20261212_40（原 V20261207_30，SD-NOTIFY CQ-4 改號；已移入 db/migration/V20261212_40__trust_kyc_contract.sql（第二次發布），
--   第二次發布移入 db/migration）第一段內嵌本檔全部語句（不含 SET LOCAL），在任何 DROP 之前執行；
--   KycMigrationIntegrationTest 逐句比對兩檔，修改本檔須同步修改 contract。
--
-- 範圍（規則 a/b/c）：kyc_audit_logs 0 列（新程式從未處理過）、非 @e2e-journey.test 帳號、
--   profiles.updated_at 或任一 kyc_records.created_at ≥ expand 遷移（version 20261207.10）套用時間。
-- 動作：對範圍內保母重跑 B1、B2、B3（只處理尚未依規則設定的紀錄）與 B4（只更新 kyc_status、latest_record_id、停權欄）。
-- 規則 (d)（不受 a/b/c 限制）：已註銷保母（users.is_deleted = true）補 account_closed_at（只填 NULL，不改已有值）。
SET LOCAL lock_timeout = '10s';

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
