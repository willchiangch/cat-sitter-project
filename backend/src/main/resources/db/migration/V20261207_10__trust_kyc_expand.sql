-- SD-TRUST §5.1 expand 遷移（第一次發布）：kyc_standings、kyc_records 擴充、kyc_audit_logs 與回填 B1–B5。
-- 相容前一版程式：只新增表 / 欄位 / 約束 / 索引（新欄位有預設值，舊程式 INSERT kyc_records 不受影響）；
-- 唯一刪除的是 idx_kyc_sitter_pending_unique，於同檔先建涵蓋舊程式寫入的 ux_kyc_records_open_pending 之後才刪。
-- 舊欄位（profiles.kyc_status / is_open、kyc_records.is_deleted / created_by / updated_by / version）於 contract（V20261207_30）刪除。
SET lock_timeout = '10s';

-- 1. 保母認證狀態（每位保母至多一列；無列 = UNVERIFIED）
CREATE TABLE kyc_standings (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sitter_id          UUID NOT NULL REFERENCES users(id),
    kyc_status         VARCHAR(20) NOT NULL DEFAULT 'UNVERIFIED',
    latest_record_id   UUID REFERENCES kyc_records(id),
    suspend_reason     VARCHAR(300),
    suspended_at       TIMESTAMPTZ,
    suspended_by       UUID REFERENCES users(id),
    account_closed_at  TIMESTAMPTZ,
    version            INT NOT NULL DEFAULT 0,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ux_kyc_standings_sitter UNIQUE (sitter_id),
    CONSTRAINT ck_kyc_standings_status CHECK (kyc_status IN ('UNVERIFIED','PENDING_REVIEW','VERIFIED','REJECTED','SUSPENDED')),
    CONSTRAINT ck_kyc_standings_suspended CHECK (kyc_status <> 'SUSPENDED' OR (suspend_reason IS NOT NULL AND suspended_at IS NOT NULL)),
    CONSTRAINT ck_kyc_standings_not_suspended CHECK (kyc_status = 'SUSPENDED' OR (suspend_reason IS NULL AND suspended_at IS NULL AND suspended_by IS NULL)),
    CONSTRAINT ck_kyc_standings_suspend_reason CHECK (suspend_reason IS NULL OR char_length(suspend_reason) BETWEEN 1 AND 300)
);
CREATE INDEX ix_kyc_standings_closed ON kyc_standings (account_closed_at) WHERE account_closed_at IS NOT NULL;

-- 2. kyc_records 擴充
ALTER TABLE kyc_records
    ADD COLUMN submitted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    ADD COLUMN front_format      VARCHAR(8),
    ADD COLUMN selfie_format     VARCHAR(8),
    ADD COLUMN superseded_at     TIMESTAMPTZ,
    ADD COLUMN files_deleted_at  TIMESTAMPTZ;
ALTER TABLE kyc_records
    ADD CONSTRAINT ck_kyc_records_status CHECK (status IN ('PENDING','APPROVED','REJECTED')) NOT VALID,
    ADD CONSTRAINT ck_kyc_records_formats CHECK (
        (front_format IS NULL) = (selfie_format IS NULL)
        AND (front_format IS NULL OR front_format IN ('JPEG','PNG'))
        AND (selfie_format IS NULL OR selfie_format IN ('JPEG','PNG'))),
    ADD CONSTRAINT ck_kyc_records_reject_reason CHECK (
        status <> 'REJECTED' OR (reject_reason IS NOT NULL AND char_length(reject_reason) BETWEEN 1 AND 500)) NOT VALID;
CREATE INDEX ix_kyc_records_pending_queue ON kyc_records (submitted_at, id) WHERE status = 'PENDING';
CREATE INDEX ix_kyc_records_sitter_latest ON kyc_records (sitter_id, submitted_at DESC, id DESC);
CREATE INDEX ix_kyc_records_retention ON kyc_records (superseded_at)
    WHERE files_deleted_at IS NULL AND superseded_at IS NOT NULL;

-- 3. KYC 稽核（append-only）
CREATE TABLE kyc_audit_logs (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sitter_id         UUID NOT NULL REFERENCES users(id),
    record_id         UUID REFERENCES kyc_records(id),
    action            VARCHAR(32) NOT NULL,
    operator_type     VARCHAR(8)  NOT NULL,
    operator_user_id  UUID REFERENCES users(id),
    before_status     VARCHAR(20),
    after_status      VARCHAR(20),
    reason            VARCHAR(500),
    deletion_cause    VARCHAR(24),
    payload           JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ NOT NULL,
    CONSTRAINT ck_kyc_audit_action CHECK (action IN ('KYC_SUBMITTED','KYC_APPROVED','KYC_REJECTED','SITTER_SUSPENDED','SITTER_UNSUSPENDED','KYC_FILES_DELETED')),
    CONSTRAINT ck_kyc_audit_operator CHECK (operator_type IN ('USER','SYSTEM') AND ((operator_type = 'SYSTEM') = (operator_user_id IS NULL))),
    CONSTRAINT ck_kyc_audit_deletion CHECK ((action = 'KYC_FILES_DELETED') = (deletion_cause IS NOT NULL)
        AND (deletion_cause IS NULL OR deletion_cause IN ('SUPERSEDED_EXPIRED','ACCOUNT_CLOSED')))
);
CREATE INDEX ix_kyc_audit_sitter ON kyc_audit_logs (sitter_id, created_at);

-- ---------------------------------------------------------------- 回填（B1 → B5）
-- 有效紀錄 = is_deleted = false；最新紀錄 = 該保母有效紀錄依 created_at DESC, id DESC 第一筆；
-- 副檔名 = 物件鍵最後一個 '.' 之後的字串取 lower()。

-- B1
UPDATE kyc_records SET submitted_at = created_at;

-- B2：有效紀錄的非最新者 = 下一筆較新有效紀錄的 created_at；is_deleted = true 者 = created_at
WITH ranked AS (
    SELECT id, lag(created_at) OVER (PARTITION BY sitter_id ORDER BY created_at DESC, id DESC) AS newer_created_at
    FROM kyc_records
    WHERE is_deleted = false)
UPDATE kyc_records k
   SET superseded_at = r.newer_created_at
  FROM ranked r
 WHERE k.id = r.id AND r.newer_created_at IS NOT NULL;
UPDATE kyc_records SET superseded_at = created_at WHERE is_deleted = true;

-- B2a：每位保母至多 1 筆「未被取代的 PENDING」，再刪舊索引
CREATE UNIQUE INDEX ux_kyc_records_open_pending ON kyc_records (sitter_id) WHERE status = 'PENDING' AND superseded_at IS NULL;
DROP INDEX IF EXISTS idx_kyc_sitter_pending_unique;

-- B3：判定格式（兩者有任一無法判定 → 兩者皆 NULL）
WITH ext AS (
    SELECT id,
           CASE lower(substring(id_card_front_key FROM '\.([^.]*)$'))
               WHEN 'jpg' THEN 'JPEG' WHEN 'jpeg' THEN 'JPEG' WHEN 'png' THEN 'PNG' END AS front_fmt,
           CASE lower(substring(selfie_key FROM '\.([^.]*)$'))
               WHEN 'jpg' THEN 'JPEG' WHEN 'jpeg' THEN 'JPEG' WHEN 'png' THEN 'PNG' END AS selfie_fmt
    FROM kyc_records)
UPDATE kyc_records k
   SET front_format = e.front_fmt, selfie_format = e.selfie_fmt
  FROM ext e
 WHERE k.id = e.id AND e.front_fmt IS NOT NULL AND e.selfie_fmt IS NOT NULL;

-- B4：每個 SITTER profile 一列；profiles.kyc_status 為 SUSPENDED / VERIFIED 沿用，其餘依最新紀錄推導
WITH latest AS (
    SELECT DISTINCT ON (sitter_id) sitter_id, id, status
    FROM kyc_records
    WHERE is_deleted = false
    ORDER BY sitter_id, created_at DESC, id DESC)
INSERT INTO kyc_standings (sitter_id, kyc_status, latest_record_id, suspend_reason, suspended_at, account_closed_at)
SELECT p.user_id,
       s.status,
       l.id,
       CASE WHEN s.status = 'SUSPENDED' THEN '遷移前停權，原因未記錄' END,
       CASE WHEN s.status = 'SUSPENDED' THEN p.updated_at END,
       CASE WHEN u.is_deleted THEN u.updated_at END
  FROM profiles p
  JOIN users u ON u.id = p.user_id
  LEFT JOIN latest l ON l.sitter_id = p.user_id
 CROSS JOIN LATERAL (SELECT CASE
            WHEN p.kyc_status IN ('SUSPENDED', 'VERIFIED') THEN p.kyc_status
            WHEN l.status = 'PENDING' THEN 'PENDING_REVIEW'
            WHEN l.status = 'REJECTED' THEN 'REJECTED'
            WHEN l.status = 'APPROVED' THEN 'VERIFIED'
            ELSE 'UNVERIFIED' END AS status) s
 WHERE p.type = 'SITTER';

-- B5：稽核不回填（遷移前的操作留在 log_user_action）
