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

import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("SD-TRUST KycMigrationIntegrationTest（V20261207_10 回填、§5.1.1 重新同步、§5.3 contract V20261212_40）")
class KycMigrationIntegrationTest extends TrustIntegrationTestBase {

    private static final String CONTRACT = "db/migration/V20261212_40__trust_kyc_contract.sql";
    private static final String RESYNC = "db/ops/kyc_standings_resync.sql";
    private static final String PRECHECK = "db/ops/trust_contract_precheck.sql";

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
    @DisplayName("SD-TRUST §5.1 / 決策 21 從空 DB 依版號跑完第一次發布全部遷移（_10 → _20）成功，SD-SUPPLY _20 回填時 is_open 仍存在（停在 NOTIFY expand 20261212.10 = 第一次發布狀態）")
    void fullChainFromEmpty() throws Exception {
        try (ScratchDatabase db = new ScratchDatabase(dataSource)) {
            db.migrate("20261212.10");
            List<String> versions = db.jdbc.queryForList(
                    "SELECT version FROM flyway_schema_history WHERE version LIKE '20261207.%' ORDER BY installed_rank", String.class);
            assertThat(versions).containsExactly("20261207.10", "20261207.20");
            assertThat(db.jdbc.queryForObject("SELECT count(*) FROM information_schema.tables WHERE table_name IN ('sitter_tags', 'sitter_service_areas')",
                    Integer.class)).isEqualTo(2);
            assertThat(db.jdbc.queryForObject("SELECT count(*) FROM information_schema.columns WHERE table_name = 'profiles' AND column_name = 'is_open'",
                    Integer.class)).isEqualTo(1);
        }
    }

    // ---------------------------------------------------------------- §5.3 contract V20261212_40

    private static String section(String script, String name) {
        int b = script.indexOf("-- BEGIN " + name);
        int e = script.indexOf("-- END " + name);
        assertThat(b).isNotNegative();
        assertThat(e).isGreaterThan(b);
        return script.substring(script.indexOf('\n', b) + 1, e);
    }

    private static List<String> statements(String script) {
        List<String> out = new ArrayList<>();
        org.springframework.jdbc.datasource.init.ScriptSplitAccess.splitSqlScript(script, out);
        return out;
    }

    private static String text(String classpath) throws Exception {
        return new ClassPathResource(classpath).getContentAsString(StandardCharsets.UTF_8);
    }

    private static int count(JdbcTemplate j, String sql, Object... args) {
        return j.queryForObject(sql, Integer.class, args);
    }

    private static int column(JdbcTemplate j, String table, String col) {
        return count(j, "SELECT count(*) FROM information_schema.columns WHERE table_name = ? AND column_name = ?", table, col);
    }

    private static int index(JdbcTemplate j, String name) {
        return count(j, "SELECT count(*) FROM pg_indexes WHERE indexname = ?", name);
    }

    private static boolean validated(JdbcTemplate j, String constraint) {
        return j.queryForObject("SELECT convalidated FROM pg_constraint WHERE conname = ?", Boolean.class, constraint);
    }

    /** 預檢檔：拆句、略過 BEGIN / ROLLBACK，在 readOnly 交易內逐句 queryForList（同 NotificationMigrationIntegrationTest）。 */
    private static Map<String, Long> precheck(ScratchDatabase db) throws Exception {
        List<String> sts = statements(text(PRECHECK));
        DataSourceTransactionManager tm = new DataSourceTransactionManager(db.dataSource());
        tm.setEnforceReadOnly(true);
        TransactionTemplate tx = new TransactionTemplate(tm);
        tx.setReadOnly(true);
        Map<String, Long> out = new HashMap<>();
        tx.executeWithoutResult(s -> {
            JdbcTemplate j = new JdbcTemplate(db.dataSource());
            for (String st : sts) {
                String t = st.strip().toUpperCase();
                if (t.startsWith("BEGIN") || t.startsWith("ROLLBACK")) {
                    continue;
                }
                for (Map<String, Object> r : j.queryForList(st)) {
                    if (r.containsKey("check_name")) {
                        out.put((String) r.get("check_name"), ((Number) r.get("rows_affected")).longValue());
                    } else {
                        r.forEach((k, v) -> out.put("c0_" + k, ((Number) v).longValue()));
                    }
                }
            }
            assertThatThrownBy(() -> j.update("UPDATE kyc_records SET status = status")).hasMessageContaining("read-only");
        });
        return out;
    }

    @Test
    @DisplayName("SD-TRUST §5.3 contract 第一段重新同步與 db/ops/kyc_standings_resync.sql 逐句相同（去掉 SET LOCAL lock_timeout）；開頭 SET lock_timeout = '10s'；重新同步在任何 DROP 之前")
    void contractEmbedsResync() throws Exception {
        String contract = text(CONTRACT);
        List<String> ops = statements(text(RESYNC));
        assertThat(ops.get(0).strip()).startsWith("SET LOCAL lock_timeout");
        assertThat(statements(section(contract, "RESYNC"))).isEqualTo(ops.subList(1, ops.size()));
        List<String> all = statements(contract);
        assertThat(all.get(0).strip()).isEqualTo("SET lock_timeout = '10s'");
        int firstDrop = 0;
        while (!all.get(firstDrop).strip().matches("(?s)^(DROP |ALTER TABLE \\S+\\s+DROP ).*")) {
            firstDrop++;
        }
        assertThat(all.subList(0, firstDrop)).containsAll(ops.subList(1, ops.size()));
    }

    @Test
    @DisplayName("SD-TRUST §5.3 / §13 從空 DB 依版號跑完全部遷移（TRUST _10、SUPPLY _20 expand、NOTIFY _10，再套 pending NOTIFY _20、SUPPLY _30、TRUST _40）：唯讀預檢計數正確；重新同步在 DROP 前生效（舊路徑停權 / 提交 / 註銷）；舊欄位與舊索引刪除、profiles.version 保留、兩個約束已驗證、不變式成立")
    void contractFullChain() throws Exception {
        try (ScratchDatabase db = new ScratchDatabase(dataSource)) {
            db.migrate("20261122.02");
            JdbcTemplate j = db.jdbc;
            UUID suspendedOld = sitter(j, "VERIFIED", false);
            UUID submitterOld = sitter(j, "UNVERIFIED", false);
            UUID closedOld = sitter(j, "UNVERIFIED", false);
            db.migrate("20261212.10");
            Thread.sleep(20);
            // 舊 revision 在第一次發布後的寫入：只改 profiles.kyc_status / kyc_records（舊鍵）/ users，不寫 kyc_standings
            j.update("UPDATE profiles SET kyc_status = 'SUSPENDED', updated_at = now() WHERE user_id = ?", suspendedOld);
            UUID oldRec = UUID.randomUUID();
            j.update("INSERT INTO kyc_records (id, sitter_id, id_card_front_key, selfie_key, status) VALUES (?, ?, ?, ?, 'PENDING')",
                    oldRec, submitterOld, "kyc/" + submitterOld + "/id-front.png", "kyc/" + submitterOld + "/selfie.JPG");
            j.update("UPDATE profiles SET kyc_status = 'PENDING_REVIEW', updated_at = now() WHERE user_id = ?", submitterOld);
            j.update("UPDATE users SET is_deleted = true, updated_at = now() WHERE id = ?", closedOld);
            assertThat(standing(j, suspendedOld).get("kyc_status")).isEqualTo("VERIFIED");

            Map<String, Long> pc = precheck(db);
            assertThat(pc).containsEntry("c0_expand_applied", 1L).containsEntry("c0_contract_applied", 0L)
                    .containsEntry("c0_kyc_status_column_exists", 1L).containsEntry("c0_is_deleted_column_exists", 1L)
                    .containsEntry("c01_ck_kyc_records_status_violations", 0L)
                    .containsEntry("c02_ck_kyc_records_reject_reason_violations", 0L)
                    .containsEntry("c04_ref_closed_sitters_missing_account_closed_at", 1L);
            assertThat(pc.get("c03_ref_resync_scope_sitters")).isEqualTo(2L); // closedOld 只改 users，不在 a/b/c 範圍，由規則 (d) 處理

            db.migrate(null);

            // 只驗本鏈（至 V20261212_40）；之後的遷移（例 SD-ORDER V20261220_10）不在本測試範圍
            assertThat(j.queryForList("SELECT version FROM flyway_schema_history WHERE version LIKE '202612%' AND version <= '20261212.40' AND success ORDER BY installed_rank",
                    String.class)).containsExactly("20261207.10", "20261207.20", "20261212.10", "20261212.20", "20261212.30", "20261212.40");
            Map<String, Object> sus = standing(j, suspendedOld);
            assertThat(sus.get("kyc_status")).isEqualTo("SUSPENDED");
            assertThat(sus.get("suspend_reason")).isEqualTo("遷移前停權，原因未記錄");
            assertThat(standing(j, submitterOld)).containsEntry("kyc_status", "PENDING_REVIEW").containsEntry("latest_record_id", oldRec);
            assertThat(j.queryForMap("SELECT front_format, selfie_format FROM kyc_records WHERE id = ?", oldRec))
                    .containsEntry("front_format", "PNG").containsEntry("selfie_format", "JPEG");
            assertThat(standing(j, closedOld).get("account_closed_at")).isNotNull();

            assertThat(column(j, "profiles", "is_open")).isZero();
            assertThat(column(j, "profiles", "kyc_status")).isZero();
            assertThat(column(j, "profiles", "version")).isEqualTo(1);
            for (String c : List.of("is_deleted", "created_by", "updated_by", "version")) {
                assertThat(column(j, "kyc_records", c)).as(c).isZero();
            }
            assertThat(index(j, "idx_kyc_status")).isZero();
            assertThat(index(j, "idx_kyc_sitter_id")).isZero();
            assertThat(index(j, "ix_kyc_records_pending_queue")).isEqualTo(1);
            assertThat(index(j, "ix_kyc_records_sitter_latest")).isEqualTo(1);
            assertThat(validated(j, "ck_kyc_records_status")).isTrue();
            assertThat(validated(j, "ck_kyc_records_reject_reason")).isTrue();
            assertInvariant(j);
            // 約束已驗證：新寫入違規直接被拒
            assertThatThrownBy(() -> j.update("INSERT INTO kyc_records (id, sitter_id, id_card_front_key, selfie_key, status) VALUES (?, ?, 'a', 'b', 'REJECTED')",
                    UUID.randomUUID(), submitterOld)).hasMessageContaining("ck_kyc_records_reject_reason");
        }
    }

    @Test
    @DisplayName("SD-TRUST §5.3 資料違反 ck_kyc_records_status / ck_kyc_records_reject_reason：預檢 c01 / c02 計數；contract VALIDATE 失敗、整檔回滾（重新同步不生效、欄位與索引不刪、不記版號）；修正資料後重跑成功")
    void contractValidateFailureRollsBack() throws Exception {
        try (ScratchDatabase db = new ScratchDatabase(dataSource)) {
            db.migrate("20261122.02");
            JdbcTemplate j = db.jdbc;
            UUID s = sitter(j, "VERIFIED", false);
            db.migrate("20261212.10");
            Thread.sleep(20);
            // 正常路徑不會出現違規列：expand B1 全表 UPDATE 已讓每列通過兩個 NOT VALID 約束，之後的寫入也都受檢查。
            // 違規列的 submitted_at / superseded_at 已設、物件鍵無副檔名，重新同步 B1–B3 不會改寫它們，失敗點必定是 VALIDATE。
            // 這裡以「移除約束 → 寫入違規列 → 重建為 NOT VALID」模擬約束曾被手動改動的資料庫，驗證預檢與 VALIDATE 失敗的行為。
            j.execute("ALTER TABLE kyc_records DROP CONSTRAINT ck_kyc_records_status, DROP CONSTRAINT ck_kyc_records_reject_reason");
            UUID bogus = UUID.randomUUID();
            j.update("INSERT INTO kyc_records (id, sitter_id, id_card_front_key, selfie_key, status, created_at, submitted_at, superseded_at) "
                    + "VALUES (?, ?, 'legacy-a', 'legacy-b', 'LEGACY', ?, ?, ?)", bogus, s, at(10), at(10), at(20));
            UUID noReason = UUID.randomUUID();
            j.update("INSERT INTO kyc_records (id, sitter_id, id_card_front_key, selfie_key, status, created_at, submitted_at) "
                    + "VALUES (?, ?, 'legacy-a', 'legacy-b', 'REJECTED', ?, ?)", noReason, s, at(20), at(20));
            j.execute("""
                    ALTER TABLE kyc_records
                        ADD CONSTRAINT ck_kyc_records_status CHECK (status IN ('PENDING','APPROVED','REJECTED')) NOT VALID,
                        ADD CONSTRAINT ck_kyc_records_reject_reason CHECK (
                            status <> 'REJECTED' OR (reject_reason IS NOT NULL AND char_length(reject_reason) BETWEEN 1 AND 500)) NOT VALID""");
            j.update("UPDATE profiles SET kyc_status = 'SUSPENDED', updated_at = now() WHERE user_id = ?", s);

            Map<String, Long> pc = precheck(db);
            assertThat(pc).containsEntry("c01_ck_kyc_records_status_violations", 1L)
                    .containsEntry("c02_ck_kyc_records_reject_reason_violations", 1L);

            assertThatThrownBy(() -> db.migrate(null)).hasMessageContaining("ck_kyc_records_status").hasMessageContaining("is violated by some row");
            assertThat(count(j, "SELECT count(*) FROM flyway_schema_history WHERE version = '20261212.40' AND success")).isZero();
            assertThat(column(j, "profiles", "kyc_status")).isEqualTo(1);
            assertThat(column(j, "profiles", "is_open")).isEqualTo(1);
            assertThat(column(j, "kyc_records", "is_deleted")).isEqualTo(1);
            assertThat(index(j, "idx_kyc_status")).isEqualTo(1);
            assertThat(validated(j, "ck_kyc_records_status")).isFalse();
            assertThat(standing(j, s).get("kyc_status")).isEqualTo("VERIFIED");

            // 修正資料後重跑（Flyway 在 PostgreSQL 交易內失敗不留紀錄，直接再 migrate）
            j.update("UPDATE kyc_records SET status = 'APPROVED' WHERE id = ?", bogus);
            j.update("UPDATE kyc_records SET reject_reason = '舊資料未記錄原因' WHERE id = ?", noReason);
            db.migrate(null);
            assertThat(count(j, "SELECT count(*) FROM flyway_schema_history WHERE version = '20261212.40' AND success")).isEqualTo(1);
            assertThat(standing(j, s).get("kyc_status")).isEqualTo("SUSPENDED");
            assertThat(validated(j, "ck_kyc_records_status")).isTrue();
            assertThat(validated(j, "ck_kyc_records_reject_reason")).isTrue();
        }
    }

    @Test
    @DisplayName("SD-TRUST §5.3 contract 在 profiles.is_open 已不存在時不失敗；第二段（DROP IF EXISTS / VALIDATE）在欄位與索引都已不存在時重跑不失敗")
    void contractIdempotentDropSection() throws Exception {
        try (ScratchDatabase db = new ScratchDatabase(dataSource)) {
            db.migrate("20261212.10");
            JdbcTemplate j = db.jdbc;
            j.execute("ALTER TABLE profiles DROP COLUMN is_open");
            db.migrate(null);
            assertThat(count(j, "SELECT count(*) FROM flyway_schema_history WHERE version = '20261212.40' AND success")).isEqualTo(1);
            String drops = "SET lock_timeout = '10s';\n" + section(text(CONTRACT), "CONTRACT");
            for (int i = 0; i < 2; i++) {
                try (Connection c = db.dataSource().getConnection()) {
                    ScriptUtils.executeSqlScript(c, new org.springframework.core.io.ByteArrayResource(drops.getBytes(StandardCharsets.UTF_8)));
                }
            }
            assertThat(column(j, "profiles", "kyc_status")).isZero();
            assertThat(column(j, "kyc_records", "is_deleted")).isZero();
            assertThat(validated(j, "ck_kyc_records_status")).isTrue();
            assertInvariant(j);
        }
    }
}
