-- 第二次發布（SECOND RELEASE）：與 SD-NOTIFY V20261212_20、SD-TRUST V20261212_40 一起套用，順序 _20 → _30（本檔）→ _40；SD-SUPPLY §5.2。
-- 版號原為 V20261207_21，依 SD-NOTIFY CQ-4（使用者 2026-12-12 決定）改為大於第一次發布 NOTIFY expand V20261212_10。
-- 不在 Flyway 路徑內。前置：前端已部署並驗收、舊 revision 無流量；屆時若 repo 已有更大版號，依 SD-SUPPLY §5.1 版號通則改為屆時最大號 + 1，
-- 並移回 db/migration（檔名去掉 .next）。
-- SD-SUPPLY §5.2 收縮遷移：刪除已遷入 sitter_public_profiles 的舊欄位與舊標籤 / 服務區域表。
-- 不刪 profiles.is_open（SD-TRUST V20261212_40 刪）、profiles.version（SD-IDENTITY 決定去留）。
-- 前置：程式碼已無 is_visible / profiles.display_name / bio / avatar_url / sitter_tags / sitter_service_areas 參照，
-- Profile 實體已移除對應映射（ddl-auto: validate）。
SET lock_timeout = '10s';

ALTER TABLE profiles DROP COLUMN is_visible,
    DROP COLUMN display_name, DROP COLUMN bio, DROP COLUMN avatar_url;
DROP TABLE sitter_tags;
DROP TABLE sitter_service_areas;
