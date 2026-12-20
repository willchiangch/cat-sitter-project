-- SD-ORDER §5.1.1b（2026-12-20 核准後修訂，熟客名單（保母登錄））：ck_orders_questionnaire 免填原因加入 SITTER_LISTED。
-- expand-only：新約束為舊約束超集，舊 revision 寫入照常通過；不改欄位、不動資料、不建索引，無對應 contract。
-- 單一交易內 DROP + ADD（同一個 ALTER TABLE），取 orders ACCESS EXCLUSIVE 並全表驗證；lock_timeout 逾時則整檔回滾，可直接重新部署。
-- 回滾邊界：SD-IDENTITY 開始寫入 SITTER_LISTED 後，後端不得退回不認得此值的版本（§5.1.1b、§8.5）。
SET LOCAL lock_timeout = '10s';

ALTER TABLE orders
    DROP CONSTRAINT ck_orders_questionnaire,
    ADD CONSTRAINT ck_orders_questionnaire CHECK (
        (questionnaire_status = 'COMPLETED' AND questionnaire_exempt_reason IS NULL)
     OR (questionnaire_status = 'NOT_REQUIRED'
         AND questionnaire_exempt_reason IN ('REGULAR_OWNER','SITTER_LISTED','NO_ACTIVE_QUESTIONS')));
