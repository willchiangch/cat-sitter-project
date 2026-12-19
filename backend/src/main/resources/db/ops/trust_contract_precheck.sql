-- SD-TRUST §5.3：contract 遷移 V20261212_40 的部署前預檢（唯讀；不在 Flyway 路徑內）。
--
-- 執行時機：expand V20261207_10 已套用（第一次發布完成）、contract V20261212_40 尚未套用時。
--   先看 c0：expand_applied 必須為 1、contract_applied 必須為 0、kyc_status_column_exists / is_deleted_column_exists 必須為 1，
--   否則結果不具意義（contract 已套用後再跑不會報錯，但計數已無意義）。
-- 執行方式（使用者以唯讀連線執行；整份包在 READ ONLY 交易內，任何寫入都會被資料庫拒絕）：
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f trust_contract_precheck.sql
-- KycMigrationIntegrationTest 以 ScriptSplitAccess 拆句、略過 BEGIN / ROLLBACK，在 readOnly 交易內逐句 queryForList 並斷言計數
--   （同 notify_contract_precheck.sql 的做法）。因此每個語句以分號結尾，字串常值內不得出現分號。
--
-- 結果解讀：
--   c01  違反 ck_kyc_records_status（status 不在 PENDING / APPROVED / REJECTED）的列數
--   c02  違反 ck_kyc_records_reject_reason（REJECTED 但原因為 NULL 或長度不在 1–500）的列數
--        c01 / c02 任一非 0：contract 的 VALIDATE CONSTRAINT 會失敗、整檔回滾（欄位不刪、重新同步不生效），
--        須先處理資料（屬 SD 未定義的資料修正，需另行決定規則）再部署。
--        正常情況兩者必為 0：expand B1 對 kyc_records 全表 UPDATE，已讓每列通過兩個 NOT VALID 約束（違規列會讓 expand 失敗），
--        之後的 INSERT / UPDATE 也都受檢查；非 0 表示約束曾被手動移除或改動，先查原因。
--   c03  參考：contract 第一段重新同步範圍內（§5.1.1 規則 a/b/c）的保母數
--   c04  參考：規則 (d) 會補 account_closed_at 的已註銷保母數
-- 規模異常大（例 c03）時先停下來查原因再部署。

BEGIN READ ONLY;

-- c0 前置檢查
SELECT (SELECT count(*) FROM flyway_schema_history WHERE version = '20261207.10' AND success) AS expand_applied,
       (SELECT count(*) FROM flyway_schema_history WHERE version = '20261212.40') AS contract_applied,
       (SELECT count(*) FROM information_schema.columns
         WHERE table_name = 'profiles' AND column_name = 'kyc_status') AS kyc_status_column_exists,
       (SELECT count(*) FROM information_schema.columns
         WHERE table_name = 'kyc_records' AND column_name = 'is_deleted') AS is_deleted_column_exists;

SELECT 'c01_ck_kyc_records_status_violations' AS check_name, count(*) AS rows_affected
  FROM kyc_records
 WHERE status IS NULL
    OR status NOT IN ('PENDING', 'APPROVED', 'REJECTED')
UNION ALL
SELECT 'c02_ck_kyc_records_reject_reason_violations', count(*)
  FROM kyc_records
 WHERE status = 'REJECTED'
   AND (reject_reason IS NULL OR char_length(reject_reason) NOT BETWEEN 1 AND 500)
UNION ALL
SELECT 'c03_ref_resync_scope_sitters', count(*)
  FROM profiles p
  JOIN users u ON u.id = p.user_id
 WHERE p.type = 'SITTER'
   AND NOT EXISTS (SELECT 1 FROM kyc_audit_logs a WHERE a.sitter_id = p.user_id)
   AND u.email NOT LIKE '%@e2e-journey.test'
   AND (p.updated_at >= (SELECT installed_on FROM flyway_schema_history WHERE version = '20261207.10')
        OR EXISTS (SELECT 1 FROM kyc_records k
                    WHERE k.sitter_id = p.user_id
                      AND k.created_at >= (SELECT installed_on FROM flyway_schema_history WHERE version = '20261207.10')))
UNION ALL
SELECT 'c04_ref_closed_sitters_missing_account_closed_at', count(*)
  FROM profiles p
  JOIN users u ON u.id = p.user_id
  LEFT JOIN kyc_standings s ON s.sitter_id = p.user_id
 WHERE p.type = 'SITTER'
   AND u.is_deleted = true
   AND s.account_closed_at IS NULL
ORDER BY check_name;

ROLLBACK;
