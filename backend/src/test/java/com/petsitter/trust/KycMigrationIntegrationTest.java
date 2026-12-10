package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DataSourceUtils;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import testsupport.migration.ScratchDatabase;

import java.sql.Connection;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("SD-TRUST KycMigrationIntegrationTest（V20261207_10 回填、§5.1.1 重新同步）")
class KycMigrationIntegrationTest extends TrustIntegrationTestBase {

    private static final Instant T0 = Instant.parse("2026-06-01T00:00:00Z");

    private static Timestamp at(int minutes) {
        return Timestamp.from(T0.plusSeconds(minutes * 60L));
    }

    private UUID user(JdbcTemplate j, boolean deleted) {
        UUID id = UUID.randomUUID();
        j.update("INSERT INTO users (id, email, password_hash, full_name, role, is_deleted, updated_at) VALUES (?, ?, 'x', 'n', 'SITTER', ?, ?)",
                id, id + "@test.com", deleted, at(5));
        return id;
    }

    private UUID sitter(JdbcTemplate j, String profileStatus, boolean deleted) {
        UUID id = user(j, deleted);
        j.update("INSERT INTO profiles (id, user_id, type, kyc_status, updated_at) VALUES (?, ?, 'SITTER', ?, ?)",
                UUID.randomUUID(), id, profileStatus, at(7));
        return id;
    }

    private UUID record(JdbcTemplate j, UUID sitter, String status, int minute, boolean deleted, String front, String selfie) {
        UUID id = UUID.randomUUID();
        j.update("INSERT INTO kyc_records (id, sitter_id, id_card_front_key, selfie_key, status, reject_reason, created_at, is_deleted) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?)", id, sitter, front, selfie, status, "REJECTED".equals(status) ? "r" : null,
                at(minute), deleted);
        return id;
    }

    private UUID record(JdbcTemplate j, UUID sitter, String status, int minute, boolean deleted) {
        return record(j, sitter, status, minute, deleted, "kyc/" + sitter + "/id-front-" + minute + ".jpg",
                "kyc/" + sitter + "/selfie-" + minute + ".png");
    }

    private Map<String, Object> standing(JdbcTemplate j, UUID sitter) {
        return j.queryForMap("SELECT * FROM kyc_standings WHERE sitter_id = ?", sitter);
    }

    /** §3.2 不變式：PENDING_REVIEW ⇔ latest_record_id 指向 PENDING；每位保母至多一筆未被取代的 PENDING。 */
    private void assertInvariant(JdbcTemplate j) {
        assertThat(j.queryForObject("""
                SELECT count(*) FROM kyc_standings s LEFT JOIN kyc_records r ON r.id = s.latest_record_id
                 WHERE (s.kyc_status = 'PENDING_REVIEW') <> (r.status IS NOT DISTINCT FROM 'PENDING' AND r.id IS NOT NULL)""",
                Integer.class)).isZero();
        assertThat(j.queryForObject("""
                SELECT count(*) FROM (SELECT sitter_id FROM kyc_records WHERE status = 'PENDING' AND superseded_at IS NULL
                 GROUP BY sitter_id HAVING count(*) > 1) x""", Integer.class)).isZero();
    }

    /** 以 SQL 模擬 K1 的 DB 效果（取代目前最新、新增未取代 PENDING）：不得撞 ux_kyc_records_open_pending。 */
    private void canSubmit(JdbcTemplate j, UUID sitter) {
        j.update("UPDATE kyc_records SET superseded_at = now() WHERE id = (SELECT latest_record_id FROM kyc_standings WHERE sitter_id = ?)", sitter);
        j.update("INSERT INTO kyc_records (id, sitter_id, id_card_front_key, selfie_key, status, front_format, selfie_format) "
                + "VALUES (?, ?, 'k1', 'k2', 'PENDING', 'JPEG', 'PNG')", UUID.randomUUID(), sitter);
    }

    private void resync(ScratchDatabase db) {
        new TransactionTemplate(new DataSourceTransactionManager(db.dataSource())).executeWithoutResult(s -> {
            Connection c = DataSourceUtils.getConnection(db.dataSource());
            ScriptUtils.executeSqlScript(c, new ClassPathResource("db/ops/kyc_standings_resync.sql"));
        });
    }

    @Test
    @DisplayName("SD-TRUST §5.1 expand 回填 B1–B4：兩種不一致狀態、無紀錄、殘留 PENDING、is_deleted 最新、大寫副檔名、SUSPENDED、已註銷、共用物件鍵；不變式成立且 UNVERIFIED / REJECTED 可提交")
    void backfill() throws Exception {
        try (ScratchDatabase db = new ScratchDatabase(dataSource)) {
            db.migrate("20261122.02");
            JdbcTemplate j = db.jdbc;
            UUID pendRejected = sitter(j, "PENDING_REVIEW", false);
            record(j, pendRejected, "REJECTED", 10, false);
            UUID pendNone = sitter(j, "PENDING_REVIEW", false);
            UUID unvPending = sitter(j, "UNVERIFIED", false);
            UUID unvPendingRec = record(j, unvPending, "PENDING", 10, false);
            UUID rejOldPending = sitter(j, "REJECTED", false);
            UUID oldPending = record(j, rejOldPending, "PENDING", 10, false);
            UUID newerRejected = record(j, rejOldPending, "REJECTED", 20, false);
            UUID deletedLatest = sitter(j, "PENDING_REVIEW", false);
            UUID validApproved = record(j, deletedLatest, "APPROVED", 10, false, "kyc/x/id-front.JPG", "kyc/x/selfie.jpeg");
            UUID deletedRec = record(j, deletedLatest, "REJECTED", 20, true);
            UUID suspended = sitter(j, "SUSPENDED", false);
            UUID closed = sitter(j, "VERIFIED", true);
            UUID shared = sitter(j, "REJECTED", false);
            UUID shared1 = record(j, shared, "REJECTED", 10, false, "kyc/s/id-front.jpg", "kyc/s/selfie.gif");
            UUID shared2 = record(j, shared, "REJECTED", 20, false, "kyc/s/id-front.jpg", "kyc/s/selfie.gif");

            db.migrate("20261207.10");

            assertThat(standing(j, pendRejected).get("kyc_status")).isEqualTo("REJECTED");
            assertThat(standing(j, pendNone).get("kyc_status")).isEqualTo("UNVERIFIED");
            assertThat(standing(j, pendNone).get("latest_record_id")).isNull();
            assertThat(standing(j, unvPending).get("kyc_status")).isEqualTo("PENDING_REVIEW");
            assertThat(standing(j, unvPending).get("latest_record_id")).isEqualTo(unvPendingRec);
            assertThat(standing(j, rejOldPending).get("kyc_status")).isEqualTo("REJECTED");
            assertThat(standing(j, rejOldPending).get("latest_record_id")).isEqualTo(newerRejected);
            assertThat(j.queryForObject("SELECT superseded_at FROM kyc_records WHERE id = ?", Timestamp.class, oldPending)).isEqualTo(at(20));
            assertThat(standing(j, deletedLatest).get("kyc_status")).isEqualTo("VERIFIED");
            assertThat(standing(j, deletedLatest).get("latest_record_id")).isEqualTo(validApproved);
            assertThat(j.queryForObject("SELECT superseded_at FROM kyc_records WHERE id = ?", Timestamp.class, deletedRec)).isEqualTo(at(20));
            assertThat(j.queryForMap("SELECT front_format, selfie_format FROM kyc_records WHERE id = ?", validApproved))
                    .containsEntry("front_format", "JPEG").containsEntry("selfie_format", "JPEG");
            assertThat(j.queryForMap("SELECT front_format, selfie_format FROM kyc_records WHERE id = ?", shared1))
                    .containsEntry("front_format", null).containsEntry("selfie_format", null);
            Map<String, Object> sus = standing(j, suspended);
            assertThat(sus.get("kyc_status")).isEqualTo("SUSPENDED");
            assertThat(sus.get("suspend_reason")).isEqualTo("遷移前停權，原因未記錄");
            assertThat(sus.get("suspended_at")).isEqualTo(at(7));
            assertThat(standing(j, closed).get("account_closed_at")).isEqualTo(at(5));
            assertThat(standing(j, closed).get("kyc_status")).isEqualTo("VERIFIED");
            assertThat(j.queryForObject("SELECT submitted_at FROM kyc_records WHERE id = ?", Timestamp.class, shared2)).isEqualTo(at(20));
            assertThat(j.queryForObject("SELECT count(*) FROM pg_indexes WHERE indexname = 'idx_kyc_sitter_pending_unique'", Integer.class)).isZero();
            assertInvariant(j);
            for (UUID s : List.of(pendRejected, pendNone, rejOldPending, shared)) {
                canSubmit(j, s);
            }
            assertInvariant(j);
        }
    }

    @Test
    @DisplayName("SD-TRUST §5.1.1 重新同步：舊程式寫入（profiles.kyc_status、PENDING 紀錄）→ 不變式成立；再跑一次結果不變；已有稽核者不被覆寫；規則 (d) 補齊舊路徑註銷的 account_closed_at（含已有稽核者）")
    void resyncScript() throws Exception {
        try (ScratchDatabase db = new ScratchDatabase(dataSource)) {
            db.migrate("20261122.02");
            JdbcTemplate j = db.jdbc;
            UUID x = sitter(j, "UNVERIFIED", false);
            UUID y = sitter(j, "VERIFIED", false);
            UUID z = sitter(j, "VERIFIED", false);
            db.migrate("20261207.10");
            Thread.sleep(20);
            // 舊 revision 在 expand 後的寫入：x 提交（profiles.kyc_status + PENDING 紀錄，舊鍵、superseded_at NULL）
            UUID xr = UUID.randomUUID();
            j.update("INSERT INTO kyc_records (id, sitter_id, id_card_front_key, selfie_key, status) VALUES (?, ?, 'kyc/" + x + "/id-front.JPG', 'kyc/" + x + "/selfie.png', 'PENDING')",
                    xr, x);
            j.update("UPDATE profiles SET kyc_status = 'PENDING_REVIEW', updated_at = now() WHERE user_id = ?", x);
            // y 已被新程式處理過（有稽核），之後舊程式改了 profiles → 不覆寫
            j.update("INSERT INTO kyc_audit_logs (sitter_id, action, operator_type, created_at) VALUES (?, 'KYC_SUBMITTED', 'SYSTEM', now())", y);
            j.update("UPDATE profiles SET kyc_status = 'SUSPENDED', updated_at = now() WHERE user_id = ?", y);
            // z 經舊路徑註銷（不呼叫 hook），且已有稽核列
            j.update("INSERT INTO kyc_audit_logs (sitter_id, action, operator_type, created_at) VALUES (?, 'KYC_SUBMITTED', 'SYSTEM', now())", z);
            j.update("UPDATE users SET is_deleted = true, updated_at = now() WHERE id = ?", z);
            assertThat(standing(j, x).get("kyc_status")).isEqualTo("UNVERIFIED");

            resync(db);
            Map<String, Object> sx = standing(j, x);
            assertThat(sx.get("kyc_status")).isEqualTo("PENDING_REVIEW");
            assertThat(sx.get("latest_record_id")).isEqualTo(xr);
            assertThat(j.queryForObject("SELECT front_format FROM kyc_records WHERE id = ?", String.class, xr)).isEqualTo("JPEG");
            assertThat(standing(j, y).get("kyc_status")).isEqualTo("VERIFIED");
            assertThat(standing(j, z).get("account_closed_at")).isNotNull();
            assertInvariant(j);
            List<Map<String, Object>> first = j.queryForList(
                    "SELECT sitter_id, kyc_status, latest_record_id, suspend_reason, account_closed_at FROM kyc_standings ORDER BY sitter_id");
            resync(db);
            assertThat(j.queryForList("SELECT sitter_id, kyc_status, latest_record_id, suspend_reason, account_closed_at FROM kyc_standings ORDER BY sitter_id"))
                    .isEqualTo(first);
        }
    }

    @Test
    @DisplayName("SD-TRUST §5.1 / 決策 21 從空 DB 依版號跑完第一次發布全部遷移（_10 → _20）成功，SD-SUPPLY _20 回填時 is_open 仍存在；_21 / _30 屬第二次發布、不在 Flyway 路徑")
    void fullChainFromEmpty() throws Exception {
        try (ScratchDatabase db = new ScratchDatabase(dataSource)) {
            db.migrate(null);
            List<String> versions = db.jdbc.queryForList(
                    "SELECT version FROM flyway_schema_history WHERE version LIKE '20261207.%' ORDER BY installed_rank", String.class);
            assertThat(versions).containsExactly("20261207.10", "20261207.20");
            assertThat(db.jdbc.queryForObject("SELECT count(*) FROM information_schema.tables WHERE table_name IN ('sitter_tags', 'sitter_service_areas')",
                    Integer.class)).isEqualTo(2);
            assertThat(db.jdbc.queryForObject("SELECT count(*) FROM information_schema.columns WHERE table_name = 'profiles' AND column_name = 'is_open'",
                    Integer.class)).isEqualTo(1);
        }
    }
}
