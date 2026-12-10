-- SD-SUPPLY §5.1 擴張遷移（第一次發布）：公開檔案 / 標籤 / 服務區域 / 敏感詞稽核，並回填顯示名稱、自介與公開設定。
-- 只新增表與回填，不刪不改舊欄位（滾動部署期間舊 revision 仍讀 profiles.* 舊欄位）。
-- profiles.is_open 以 (to_jsonb(p) ->> 'is_open')::boolean 防禦讀取：該欄由 SD-TRUST contract（V20261207_30）刪除，
-- 欄位不存在時為 NULL → HIDDEN，不會因欄位缺失而失敗。
SET lock_timeout = '10s';

-- 1. 公開檔案（一保母一列；無列 = HIDDEN、名稱未儲存）
CREATE TABLE sitter_public_profiles (
    id                 UUID PRIMARY KEY,
    sitter_id          UUID NOT NULL REFERENCES users(id),
    display_name       VARCHAR(20),
    bio                VARCHAR(1000),
    avatar_object_key  VARCHAR(200),
    visibility         VARCHAR(10) NOT NULL DEFAULT 'HIDDEN',
    version            INT NOT NULL DEFAULT 0,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ux_spp_sitter UNIQUE (sitter_id),
    CONSTRAINT ck_spp_visibility CHECK (visibility IN ('PUBLIC', 'HIDDEN')),
    CONSTRAINT ck_spp_public_needs_name CHECK (visibility = 'HIDDEN' OR display_name IS NOT NULL),
    CONSTRAINT ck_spp_display_name_len CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 1 AND 20),
    CONSTRAINT ck_spp_bio_len CHECK (bio IS NULL OR char_length(bio) BETWEEN 1 AND 1000),
    CONSTRAINT ck_spp_avatar_key CHECK (avatar_object_key IS NULL OR avatar_object_key LIKE 'avatars/%')
);
-- SC1 以物件鍵批次反查是否仍被參照；同一物件不得被兩列參照
CREATE UNIQUE INDEX ux_spp_avatar_key ON sitter_public_profiles (avatar_object_key) WHERE avatar_object_key IS NOT NULL;

-- 2. 標籤（整組取代；保留送出順序）
CREATE TABLE sitter_profile_tags (
    id          UUID PRIMARY KEY,
    profile_id  UUID NOT NULL REFERENCES sitter_public_profiles(id) ON DELETE CASCADE,
    sort_order  SMALLINT NOT NULL,
    tag         VARCHAR(10) NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ux_spt_order UNIQUE (profile_id, sort_order),
    CONSTRAINT ck_spt_order CHECK (sort_order BETWEEN 0 AND 9),
    CONSTRAINT ck_spt_len CHECK (char_length(tag) BETWEEN 1 AND 10)
);

-- 3. 服務區域（值來自 supply/taiwan-districts.json；整組取代）
CREATE TABLE sitter_profile_service_areas (
    id          UUID PRIMARY KEY,
    profile_id  UUID NOT NULL REFERENCES sitter_public_profiles(id) ON DELETE CASCADE,
    sort_order  SMALLINT NOT NULL,
    city        VARCHAR(10) NOT NULL,
    district    VARCHAR(10) NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ux_spsa_order UNIQUE (profile_id, sort_order),
    CONSTRAINT ux_spsa_area UNIQUE (profile_id, city, district),
    CONSTRAINT ck_spsa_order CHECK (sort_order BETWEEN 0 AND 29)
);

-- 4. 敏感詞稽核（append-only，與異動同交易）
CREATE TABLE forbidden_keyword_audits (
    id                UUID PRIMARY KEY,
    action            VARCHAR(30) NOT NULL,
    keyword_id        UUID NOT NULL,
    keyword           VARCHAR(50) NOT NULL,
    operator_user_id  UUID NOT NULL REFERENCES users(id),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_fka_action CHECK (action IN ('FORBIDDEN_KEYWORD_ADDED', 'FORBIDDEN_KEYWORD_DELETED'))
);
CREATE INDEX ix_fka_keyword ON forbidden_keyword_audits (keyword_id, created_at);

-- 5. 回填（只回填文字與公開設定；標籤、區域、頭像不回填）
-- 去頭尾空白字元類 = Java Character.isWhitespace + U+00A0（TextRules.isBlankChar，GLOBAL §2.7）
INSERT INTO sitter_public_profiles (id, sitter_id, display_name, bio, visibility)
SELECT gen_random_uuid(), p.user_id, n.name, b.bio,
       CASE WHEN p.is_visible AND (to_jsonb(p) ->> 'is_open')::boolean AND n.name IS NOT NULL THEN 'PUBLIC' ELSE 'HIDDEN' END
FROM profiles p
CROSS JOIN LATERAL (SELECT NULLIF(regexp_replace(coalesce(p.display_name, ''),
        '^[\u0009-\u000d\u001c-\u001f\u0020\u00a0\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+|[\u0009-\u000d\u001c-\u001f\u0020\u00a0\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+$', '', 'g'), '') AS s) t
CROSS JOIN LATERAL (SELECT CASE WHEN char_length(t.s) <= 20 THEN t.s END AS name) n
CROSS JOIN LATERAL (SELECT CASE WHEN char_length(nullif(regexp_replace(coalesce(p.bio, ''),
        '^[\u0009-\u000d\u001c-\u001f\u0020\u00a0\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+|[\u0009-\u000d\u001c-\u001f\u0020\u00a0\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+$', '', 'g'), '')) <= 1000
        THEN nullif(regexp_replace(coalesce(p.bio, ''),
        '^[\u0009-\u000d\u001c-\u001f\u0020\u00a0\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+|[\u0009-\u000d\u001c-\u001f\u0020\u00a0\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+$', '', 'g'), '') END AS bio) b
WHERE p.type = 'SITTER';
