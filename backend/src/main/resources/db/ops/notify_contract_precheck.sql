-- SD-NOTIFY §5.2 / §8.4 N-D2 (1)：contract 遷移 V20261212_20 的部署前預檢（唯讀；不在 Flyway 路徑內）。
--
-- 執行時機：expand V20261212_10 已套用（第一次發布完成）、contract V20261212_20 尚未套用時。
--   第一次發布前執行會因 notifications.subject_user_id 不存在而報錯（無害，但沒有結果）。
--   先看 c0：expand_applied 必須為 1、contract_applied 必須為 0，否則結果不具意義。
-- 執行方式（使用者以唯讀連線執行；整份包在 READ ONLY 交易內，任何寫入都會被資料庫拒絕）：
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f notify_contract_precheck.sql
-- NotificationMigrationIntegrationTest 以 ScriptUtils.splitSqlScript 拆句、略過 BEGIN / ROLLBACK，
--   在 readOnly TransactionTemplate 內以 JdbcTemplate.queryForList 逐句執行同一份檔案並斷言各計數（SD-NOTIFY §10.2）。
--   因此每個語句以分號結尾，字串常值內不得出現分號。
--
-- 結果解讀（contract 第一段依 SD-NOTIFY §5.2 第 0 段順序跑 R1–R9 與 P1–P2，R7 先於 R6，下列每項都有對應規則，非 0 不會讓 contract 失敗）：
--   c1  R7  role_target 異常值（正規化或刪除）
--   c2  R4  關聯訂單不存在（刪除）
--   c3  R4  收件者不是訂單任一方（刪除）
--   c4  R8  對象等於收件者（對象設 NULL；有關聯訂單者再由 R2 重填或 R4 刪除）
--   c5  R5  已讀旗標與讀取時間不一致（雙向修正）
--   c6  R6  有類型但無連結（補該角色通知中心）
--   c7  R4  有關聯訂單、目前無對象、R2 也推導不出（刪除）。與 c2 / c3 重疊，不可相加；
--           R4 實際刪除筆數看 c14（三個條件取聯集、已去重）
--   c8  —   type IS NULL 的舊列（contract 刪除，CQ-2）
--   c10 R9  有類型但 email_status = NOT_APPLICABLE（改為 SKIPPED_PREFERENCE）
--   c11 R1  role_target 為 ALL / CLIENT（改為 OWNER）
--   c12 P1  偏好軟刪列（刪除）
--   c13 P2  隱藏類別 Email 偏好為關（改為開）
--   c14 R4  R4 實際會刪除的列數（去重）
--   c9  參考：舊 dispatcher 嘗試過、仍待寄送的列（N-D1；與 contract 無關）
-- 規模異常大（例 c14、c8）時先停下來查原因再部署。

BEGIN READ ONLY;

-- c0 前置檢查
SELECT (SELECT count(*) FROM flyway_schema_history WHERE version = '20261212.10' AND success) AS expand_applied,
       (SELECT count(*) FROM flyway_schema_history WHERE version = '20261212.20') AS contract_applied,
       (SELECT count(*) FROM information_schema.columns
         WHERE table_name = 'notifications' AND column_name = 'subject_user_id') AS subject_column_exists;

SELECT 'c01_role_target_unexpected' AS check_name, count(*) AS rows_affected
  FROM notifications
 WHERE role_target NOT IN ('OWNER', 'SITTER', 'ALL', 'CLIENT')
UNION ALL
SELECT 'c02_related_order_missing', count(*)
  FROM notifications n
 WHERE n.related_order_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.id = n.related_order_id)
UNION ALL
SELECT 'c03_recipient_not_order_party', count(*)
  FROM notifications n
  JOIN orders o ON o.id = n.related_order_id
 WHERE n.user_id <> o.owner_id
   AND n.user_id <> o.sitter_id
UNION ALL
SELECT 'c04_subject_equals_recipient', count(*)
  FROM notifications
 WHERE subject_user_id = user_id
UNION ALL
SELECT 'c05_read_flag_mismatch', count(*)
  FROM notifications
 WHERE (is_read AND read_at IS NULL)
    OR (NOT is_read AND read_at IS NOT NULL)
UNION ALL
SELECT 'c06_typed_without_link', count(*)
  FROM notifications
 WHERE type IS NOT NULL
   AND link_url IS NULL
UNION ALL
SELECT 'c07_order_notification_without_subject_after_r2', count(*)
  FROM notifications n
 WHERE n.related_order_id IS NOT NULL
   AND (n.subject_user_id IS NULL OR n.subject_user_id = n.user_id)
   AND NOT EXISTS (
         SELECT 1 FROM orders o
          WHERE o.id = n.related_order_id
            AND (n.user_id = o.owner_id OR n.user_id = o.sitter_id))
UNION ALL
SELECT 'c08_legacy_type_null_to_delete', count(*)
  FROM notifications
 WHERE type IS NULL
UNION ALL
SELECT 'c09_ref_pending_with_attempts', count(*)
  FROM notifications
 WHERE email_status = 'PENDING'
   AND email_attempts > 0
UNION ALL
SELECT 'c10_typed_not_applicable', count(*)
  FROM notifications
 WHERE type IS NOT NULL
   AND email_status = 'NOT_APPLICABLE'
UNION ALL
SELECT 'c11_role_target_all_or_client', count(*)
  FROM notifications
 WHERE role_target IN ('ALL', 'CLIENT')
UNION ALL
SELECT 'c12_pref_soft_deleted', count(*)
  FROM notification_preferences
 WHERE is_deleted
UNION ALL
SELECT 'c13_pref_hidden_category_email_off', count(*)
  FROM notification_preferences
 WHERE category IN ('SUBSCRIPTION_MAINTENANCE', 'SERVICE_RECORD', 'REFERRAL')
   AND NOT enable_email
UNION ALL
SELECT 'c14_r4_rows_to_delete', count(*)
  FROM notifications n
 WHERE n.related_order_id IS NOT NULL
   AND NOT EXISTS (
         SELECT 1 FROM orders o
          WHERE o.id = n.related_order_id
            AND (n.user_id = o.owner_id OR n.user_id = o.sitter_id))
ORDER BY check_name;

ROLLBACK;
