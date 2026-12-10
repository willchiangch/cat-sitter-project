package com.petsitter.supply;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import testsupport.migration.ScratchDatabase;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("SD-SUPPLY SupplyMigrationIntegrationTest（V20261207_20 回填；_21 收縮屬第二次發布）")
class SupplyMigrationIntegrationTest extends SupplyIntegrationTestBase {

    private UUID sitter(JdbcTemplate j, String name, String bio, boolean visible, boolean open) {
        UUID id = UUID.randomUUID();
        j.update("INSERT INTO users (id, email, password_hash, full_name, role) VALUES (?, ?, 'x', 'n', 'SITTER')", id, id + "@test.com");
        j.update("INSERT INTO profiles (id, user_id, type, display_name, bio, is_visible, is_open) VALUES (?, ?, 'SITTER', ?, ?, ?, ?)",
                UUID.randomUUID(), id, name, bio, visible, open);
        return id;
    }

    private Map<String, Object> row(JdbcTemplate j, UUID s) {
        return j.queryForMap("SELECT display_name, bio, visibility FROM sitter_public_profiles WHERE sitter_id = ?", s);
    }

    @Test
    @DisplayName("SD-SUPPLY §5.1 回填：is_visible AND is_open 且名稱合法 → PUBLIC，其餘 HIDDEN；名稱只含 U+2002 / U+3000 → NULL 且 HIDDEN；超長名稱 / 自介 → NULL；去頭尾空白；標籤 / 區域不回填；第一次發布保留舊欄與舊表；第二次發布 _21（db/pending）可套用")
    void backfill() throws Exception {
        try (ScratchDatabase db = new ScratchDatabase(dataSource)) {
            db.migrate("20261207.10");
            JdbcTemplate j = db.jdbc;
            UUID pub = sitter(j, "  小明 ", " 自介 ", true, true);
            UUID notOpen = sitter(j, "小華", null, true, false);
            UUID notVisible = sitter(j, "小美", null, false, true);
            UUID blankName = sitter(j, String.valueOf((char) 0x2002) + (char) 0x3000, null, true, true);
            UUID longName = sitter(j, "名".repeat(21), "字".repeat(1001), true, true);
            db.migrate("20261207.20");
            assertThat(row(j, pub)).containsEntry("display_name", "小明").containsEntry("bio", "自介").containsEntry("visibility", "PUBLIC");
            assertThat(row(j, notOpen)).containsEntry("visibility", "HIDDEN").containsEntry("display_name", "小華");
            assertThat(row(j, notVisible)).containsEntry("visibility", "HIDDEN");
            assertThat(row(j, blankName)).containsEntry("display_name", null).containsEntry("visibility", "HIDDEN");
            assertThat(row(j, longName)).containsEntry("display_name", null).containsEntry("bio", null).containsEntry("visibility", "HIDDEN");
            assertThat(j.queryForObject("SELECT count(*) FROM sitter_profile_tags", Integer.class)).isZero();
            // 第一次發布：舊欄位 / 舊表保留（SD-SUPPLY §5.2：_21 屬第二次發布），新程式不讀寫它們
            assertThat(j.queryForList("SELECT column_name FROM information_schema.columns WHERE table_name = 'profiles'", String.class))
                    .contains("is_visible", "display_name", "bio", "avatar_url");
            assertThat(j.queryForObject("SELECT count(*) FROM information_schema.tables WHERE table_name IN ('sitter_tags', 'sitter_service_areas')",
                    Integer.class)).isEqualTo(2);
            // 第二次發布的收縮腳本（db/pending，不在 Flyway 路徑）可在 _20 之後套用
            org.springframework.jdbc.datasource.init.ScriptUtils.executeSqlScript(db.dataSource().getConnection(),
                    new org.springframework.core.io.ClassPathResource("db/pending/V20261207_21__supply_public_profile_contract.sql.next"));
            List<String> cols = j.queryForList("SELECT column_name FROM information_schema.columns WHERE table_name = 'profiles'", String.class);
            assertThat(cols).doesNotContain("is_visible", "display_name", "bio", "avatar_url").contains("is_open", "kyc_status", "version");
            assertThat(j.queryForObject("SELECT count(*) FROM information_schema.tables WHERE table_name IN ('sitter_tags', 'sitter_service_areas')",
                    Integer.class)).isZero();
        }
    }

    @Test
    @DisplayName("SD-SUPPLY §5.1 is_open 欄位不存在時回填不失敗且全為 HIDDEN（to_jsonb 防禦讀取）")
    void isOpenMissing() throws Exception {
        try (ScratchDatabase db = new ScratchDatabase(dataSource)) {
            db.migrate("20261207.10");
            JdbcTemplate j = db.jdbc;
            UUID s = sitter(j, "小明", null, true, true);
            j.execute("ALTER TABLE profiles DROP COLUMN is_open");
            db.migrate("20261207.20");
            assertThat(row(j, s)).containsEntry("visibility", "HIDDEN").containsEntry("display_name", "小明");
        }
    }
}
