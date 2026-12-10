-- SD-SUPPLY §5.2 收縮遷移：刪除已遷入 sitter_public_profiles 的舊欄位與舊標籤 / 服務區域表。
-- 不刪 profiles.is_open（SD-TRUST V20261207_30 刪）、profiles.version（SD-IDENTITY 決定去留）。
-- 前置：程式碼已無 is_visible / profiles.display_name / bio / avatar_url / sitter_tags / sitter_service_areas 參照，
-- Profile 實體已移除對應映射（ddl-auto: validate）。
SET lock_timeout = '10s';

ALTER TABLE profiles DROP COLUMN is_visible,
    DROP COLUMN display_name, DROP COLUMN bio, DROP COLUMN avatar_url;
DROP TABLE sitter_tags;
DROP TABLE sitter_service_areas;
