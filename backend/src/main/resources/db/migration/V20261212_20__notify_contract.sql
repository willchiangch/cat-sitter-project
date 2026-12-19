-- 第二次發布（SECOND RELEASE）：SD-NOTIFY §5.2 contract。與 SD-SUPPLY V20261212_30、SD-TRUST V20261212_40 同批，順序 _20（本檔）→ _30 → _40（§5.0）。
-- 不在 Flyway 路徑內（誤放 db/migration 會在第一次發布執行：ck_notifications_role 擋下舊 revision 寫的 ALL / CLIENT、
-- DROP COLUMN version 使舊 revision 寫入失敗）。前置：新前端已部署並驗收、gcloud run revisions list 確認舊 revision 無流量；
-- 部署前以唯讀連線執行 db/ops/notify_contract_precheck.sql（N-D2）。屆時若 repo 已有更大版號，依 §5.0 版號通則改號，
-- 移回 db/migration 並去掉 .next。
-- 第 0 段全部規則可重跑：R1 → R8 → R2 → R3 → P1 → P2 → R4 → R5 → R7 → R6 → 刪除 type IS NULL → R9 → 加約束。
SET lock_timeout = '10s';

-- R1：ALL / CLIENT → OWNER
UPDATE notifications SET role_target = 'OWNER' WHERE role_target IN ('CLIENT', 'ALL');

-- R8：對象等於收件者 → NULL（R2 重填或 R4 刪除）
UPDATE notifications SET subject_user_id = NULL WHERE subject_user_id = user_id;

-- R2：訂單類對象 = 訂單另一方（只填 NULL）
UPDATE notifications n
   SET subject_user_id = CASE WHEN n.user_id = o.owner_id THEN o.sitter_id ELSE o.owner_id END
  FROM orders o
 WHERE o.id = n.related_order_id
   AND n.related_order_id IS NOT NULL
   AND n.subject_user_id IS NULL
   AND (n.user_id = o.owner_id OR n.user_id = o.sitter_id)
   AND o.owner_id <> o.sitter_id;

-- R3：N-40 對象 = 該保母
UPDATE notifications n
   SET subject_user_id = k.sitter_id
  FROM kyc_audit_logs k
 WHERE n.type = 'SITTER_SUSPENDED_OWNER'
   AND n.subject_user_id IS NULL
   AND k.sitter_id <> n.user_id
   AND k.payload -> 'notificationIds' @> to_jsonb(n.id::text);

-- P1 / P2：滾動部署空窗期間舊 revision 寫入的偏好再收斂
DELETE FROM notification_preferences WHERE is_deleted;
UPDATE notification_preferences SET enable_email = true, updated_at = now()
 WHERE category IN ('SUBSCRIPTION_MAINTENANCE', 'SERVICE_RECORD', 'REFERRAL', 'ACCOUNT_AUTH') AND NOT enable_email;

-- R4：關聯訂單不存在、收件者不是訂單任一方、或 R2 後仍無對象 → 刪除
DELETE FROM notifications n
 WHERE n.related_order_id IS NOT NULL
   AND (n.subject_user_id IS NULL
        OR NOT EXISTS (SELECT 1 FROM orders o
                        WHERE o.id = n.related_order_id
                          AND (n.user_id = o.owner_id OR n.user_id = o.sitter_id)));

-- R5：已讀旗標與讀取時間雙向一致
UPDATE notifications SET read_at = created_at WHERE is_read AND read_at IS NULL;
UPDATE notifications SET read_at = NULL WHERE NOT is_read AND read_at IS NOT NULL;

-- R7：role_target 異常值正規化，其餘刪除
UPDATE notifications SET role_target = upper(btrim(role_target))
 WHERE role_target NOT IN ('OWNER', 'SITTER') AND upper(btrim(role_target)) IN ('OWNER', 'SITTER');
DELETE FROM notifications WHERE role_target NOT IN ('OWNER', 'SITTER');

-- R6：有類型但無連結 → 收件角色通知中心（R1、R7 之後）
UPDATE notifications
   SET link_url = CASE role_target WHEN 'SITTER' THEN '/sitter/notifications' ELSE '/owner/notifications' END
 WHERE type IS NOT NULL AND link_url IS NULL;

-- 第 1 段：舊 createNotification / sendNotification 寫入、type 為 NULL 的列刪除（CQ-2）
DELETE FROM notifications WHERE type IS NULL;

-- R9：有類型但 NOT_APPLICABLE → SKIPPED_PREFERENCE
UPDATE notifications SET email_status = 'SKIPPED_PREFERENCE' WHERE email_status = 'NOT_APPLICABLE';

-- 收縮 notifications
ALTER TABLE notifications
    ALTER COLUMN type SET NOT NULL,
    ALTER COLUMN link_url SET NOT NULL,
    ALTER COLUMN role_target DROP DEFAULT,
    ALTER COLUMN email_status DROP DEFAULT,
    DROP COLUMN is_deleted,
    DROP COLUMN version,
    DROP COLUMN created_by,
    DROP COLUMN updated_by,
    DROP COLUMN updated_at;
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_email_status;
ALTER TABLE notifications
    ADD CONSTRAINT ck_notifications_email_status CHECK (email_status IN
        ('PENDING','SENT','SKIPPED_PREFERENCE','SKIPPED_ACCOUNT_CLOSED','FAILED','SUPPRESSED_TEST')),
    ADD CONSTRAINT ck_notifications_role CHECK (role_target IN ('OWNER','SITTER')),
    ADD CONSTRAINT ck_notifications_subject_for_order CHECK (related_order_id IS NULL OR subject_user_id IS NOT NULL),
    ADD CONSTRAINT ck_notifications_subject_not_self CHECK (subject_user_id IS NULL OR subject_user_id <> user_id),
    ADD CONSTRAINT ck_notifications_read CHECK (is_read = (read_at IS NOT NULL));

-- 收縮 notification_preferences
ALTER TABLE notification_preferences DROP CONSTRAINT chk_pref_account_auth_locked;
ALTER TABLE notification_preferences
    DROP COLUMN enable_in_app,
    DROP COLUMN is_deleted,
    DROP COLUMN version,
    DROP COLUMN created_by,
    DROP COLUMN updated_by;
ALTER TABLE notification_preferences
    ADD CONSTRAINT ck_pref_account_auth_locked CHECK (category <> 'ACCOUNT_AUTH' OR enable_email);
DROP INDEX idx_notification_prefs_user;
