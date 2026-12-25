package com.petsitter.notify;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.transaction.support.TransactionTemplate;
import testsupport.migration.ScratchDatabase;
import testsupport.order.OrderFixtures;
import tools.jackson.databind.JsonNode;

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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * SD-NOTIFY §5 遷移（PRD-014 AC-3.8、BR-26）：expand V20261212_10 回填 R1–R3 / P1–P3；expand 後模擬舊 revision 寫入；
 * 唯讀預檢 db/ops/notify_contract_precheck.sql 計數；contract（db/migration/V20261212_20，ScriptUtils 執行）R1–R9 收斂、第 0 段可重跑。
 */
@DisplayName("SD-NOTIFY NotificationMigrationIntegrationTest")
class NotificationMigrationIntegrationTest extends NotifyIntegrationTestBase {

    private static final String CONTRACT = "db/migration/V20261212_20__notify_contract.sql";
    private static final String PRECHECK = "db/ops/notify_contract_precheck.sql";
    private static final Timestamp T0 = Timestamp.from(Instant.parse("2026-11-01T00:00:00Z"));

    /** 舊欄位寫入（第一次發布前 / 舊 revision）；{@code null} 欄位不帶，交給預設值。 */
    private UUID n(JdbcTemplate j, UUID user, String role, UUID subject, String type, UUID order, String link, boolean read,
                   Timestamp readAt, String emailStatus) {
        UUID id = UUID.randomUUID();
        List<String> cols = new ArrayList<>(List.of("id", "user_id", "title", "content", "category", "is_read", "read_at", "created_at"));
        List<Object> vals = new ArrayList<>(List.of(id, user, "t", "c", "ORDER_AFFAIR", read));
        vals.add(readAt);
        vals.add(T0);
        if (role != null) { cols.add("role_target"); vals.add(role); }
        if (subject != null) { cols.add("subject_user_id"); vals.add(subject); }
        if (type != null) { cols.add("type"); vals.add(type); }
        if (order != null) { cols.add("related_order_id"); vals.add(order); }
        if (link != null) { cols.add("link_url"); vals.add(link); }
        if (emailStatus != null) { cols.add("email_status"); vals.add(emailStatus); }
        j.update("INSERT INTO notifications (" + String.join(", ", cols) + ") VALUES (" + "?, ".repeat(cols.size() - 1) + "?)", vals.toArray());
        return id;
    }

    private void pref(JdbcTemplate j, UUID user, String category, boolean inApp, boolean email, boolean deleted) {
        j.update("INSERT INTO notification_preferences (id, user_id, category, enable_in_app, enable_email, is_deleted) VALUES (?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), user, category, inApp, email, deleted);
    }

    private static Map<String, Object> row(JdbcTemplate j, UUID id) {
        List<Map<String, Object>> r = j.queryForList("SELECT * FROM notifications WHERE id = ?", id);
        return r.isEmpty() ? null : r.get(0);
    }

    private static Boolean email(JdbcTemplate j, UUID user, String category) {
        List<Boolean> r = j.queryForList("SELECT enable_email FROM notification_preferences WHERE user_id = ? AND category = ?", Boolean.class,
                user, category);
        return r.isEmpty() ? null : r.get(0);
    }

    private static List<Map<String, Object>> snapshot(JdbcTemplate j) {
        List<Map<String, Object>> out = new ArrayList<>(j.queryForList("SELECT * FROM notifications ORDER BY id"));
        out.addAll(j.queryForList("SELECT * FROM notification_preferences ORDER BY id"));
        return out;
    }

    private static void exec(ScratchDatabase db, String sql) throws Exception {
        try (Connection c = db.dataSource().getConnection()) {
            ScriptUtils.executeSqlScript(c, new org.springframework.core.io.ByteArrayResource(sql.getBytes(StandardCharsets.UTF_8)));
        }
    }

    /** 預檢檔：splitSqlScript 拆句、略過 BEGIN / ROLLBACK，在 readOnly 交易內逐句 queryForList（審查 R4-S2）。 */
    private static Map<String, Long> precheck(ScratchDatabase db) throws Exception {
        String script = new ClassPathResource(PRECHECK).getContentAsString(StandardCharsets.UTF_8);
        List<String> statements = new ArrayList<>();
        org.springframework.jdbc.datasource.init.ScriptSplitAccess.splitSqlScript(script, statements);
        DataSourceTransactionManager tm = new DataSourceTransactionManager(db.dataSource());
        tm.setEnforceReadOnly(true);
        TransactionTemplate tx = new TransactionTemplate(tm);
        tx.setReadOnly(true);
        Map<String, Long> out = new HashMap<>();
        tx.executeWithoutResult(s -> {
            for (String st : statements) {
                String t = st.strip().toUpperCase();
                if (t.startsWith("BEGIN") || t.startsWith("ROLLBACK")) {
                    continue;
                }
                for (Map<String, Object> r : db.jdbc.queryForList(st)) {
                    if (r.containsKey("check_name")) {
                        out.put((String) r.get("check_name"), ((Number) r.get("rows_affected")).longValue());
                    } else {
                        r.forEach((k, v) -> out.put("c0_" + k, ((Number) v).longValue()));
                    }
                }
                // 唯讀交易確實生效：任何寫入會被資料庫拒絕
            }
            assertThatThrownBy(() -> db.jdbc.update("UPDATE notifications SET title = title")).hasMessageContaining("read-only");
        });
        return out;
    }

    @Test
    @DisplayName("PRD-014 AC-3.8 / BR-26 + SD §5 R1–R9：expand 回填 → 舊 revision 寫入 → 唯讀預檢計數 → contract 收斂、第 0 段可重跑、約束生效")
    void expandPrecheckContract() throws Exception {
        try (ScratchDatabase db = new ScratchDatabase(dataSource)) {
            db.migrate("20261207.20");
            JdbcTemplate j = db.jdbc;
            OrderFixtures f = new OrderFixtures(j);
            UUID o = f.user("mo-" + UUID.randomUUID() + "@test.com", "OWNER");
            UUID s = f.user("ms-" + UUID.randomUUID() + "@test.com", "SITTER");
            UUID x = f.user("mx-" + UUID.randomUUID() + "@test.com", "OWNER");
            UUID p = f.user("mp-" + UUID.randomUUID() + "@test.com", "OWNER");
            UUID q = f.user("mq-" + UUID.randomUUID() + "@test.com", "OWNER");
            UUID order = f.order(o, s, "PENDING");

            // 第一次發布前的舊資料
            UUID n1 = n(j, s, "ALL", null, "NEW_BOOKING_REQUEST", order, "/sitter/orders/" + order, false, null, "SENT");
            UUID n2 = n(j, o, "CLIENT", null, "QUOTE_SENT", order, "/owner/orders/" + order, false, null, "SENT");
            UUID n3 = n(j, o, "OWNER", null, "SITTER_SUSPENDED_OWNER", null, "/owner/orders", false, null, "SENT");
            j.update("INSERT INTO kyc_audit_logs (id, sitter_id, action, operator_type, payload, created_at) VALUES (?, ?, 'SITTER_SUSPENDED', 'SYSTEM', ?::jsonb, ?)",
                    UUID.randomUUID(), s, "{\"notificationIds\":[\"" + n3 + "\"]}", T0);
            pref(j, p, "ORDER_AFFAIR", true, false, false);
            pref(j, p, "SUBSCRIPTION_MAINTENANCE", true, false, false);
            pref(j, p, "REFERRAL", false, false, false);
            pref(j, x, "ORDER_AFFAIR", true, false, true);

            db.migrate("20261212.10");
            assertThat(row(j, n1)).containsEntry("role_target", "OWNER").containsEntry("subject_user_id", o); // R1（收件者為保母仍依規則改 OWNER）、R2
            assertThat(row(j, n2)).containsEntry("role_target", "OWNER").containsEntry("subject_user_id", s);
            assertThat(row(j, n3)).containsEntry("subject_user_id", s); // R3
            assertThat(email(j, p, "ORDER_AFFAIR")).isFalse(); // BR-26 保留
            assertThat(email(j, p, "SUBSCRIPTION_MAINTENANCE")).isTrue(); // P2
            assertThat(email(j, p, "REFERRAL")).isTrue();
            assertThat(email(j, x, "ORDER_AFFAIR")).isNull(); // P1
            assertThat(email(j, q, "ORDER_AFFAIR")).isNull();
            assertThat(j.queryForObject("SELECT count(*) FROM notification_templates", Integer.class)).isEqualTo(59);

            // expand 後、contract 前：舊 revision 仍在寫（ALL / CLIENT、無 subject、NOT_APPLICABLE、各種髒資料）
            UUID n5 = n(j, s, "SITTER", o, "A", null, "/sitter/x", true, null, "SENT");
            UUID n6 = n(j, s, "SITTER", o, "A", null, "/sitter/x", false, T0, "SENT");
            UUID n7 = n(j, s, "SITTER", o, "A", null, null, false, null, "SENT");
            UUID n8 = n(j, s, " sitter ", o, "A", null, "/sitter/x", false, null, "SENT");
            UUID n9 = n(j, s, "WEIRD", null, "A", null, "/sitter/x", false, null, "SENT");
            UUID n10 = n(j, s, "SITTER", s, "A", order, "/sitter/x", false, null, "SENT");
            UUID n11 = n(j, s, "SITTER", s, "A", null, "/sitter/x", false, null, "SENT");
            UUID n12 = n(j, o, "OWNER", null, null, null, "/owner/x", false, null, null);
            UUID n13 = n(j, o, "OWNER", null, "A", null, "/owner/x", false, null, "NOT_APPLICABLE");
            UUID n14 = n(j, x, "OWNER", null, "A", order, "/owner/x", false, null, "SENT");
            UUID n15 = n(j, o, null, null, "KYC_APPROVED", null, "/owner/x", false, null, null);
            UUID n16 = n(j, o, "CLIENT", null, "A", null, "/owner/x", false, null, "SENT");
            UUID n17 = n(j, o, "OWNER", null, "A", UUID.randomUUID(), "/owner/x", false, null, "SENT");
            pref(j, q, "SUBSCRIPTION_MAINTENANCE", true, false, false);
            pref(j, q, "REFERRAL", true, true, true);

            List<Map<String, Object>> before = snapshot(j);
            Map<String, Long> c = precheck(db);
            assertThat(snapshot(j)).isEqualTo(before);
            assertThat(c).containsEntry("c0_expand_applied", 1L).containsEntry("c0_contract_applied", 0L).containsEntry("c0_subject_column_exists", 1L);
            assertThat(c).containsEntry("c01_role_target_unexpected", 2L)
                    .containsEntry("c02_related_order_missing", 1L)
                    .containsEntry("c03_recipient_not_order_party", 1L)
                    .containsEntry("c04_subject_equals_recipient", 2L)
                    .containsEntry("c05_read_flag_mismatch", 2L)
                    .containsEntry("c06_typed_without_link", 1L)
                    .containsEntry("c07_order_notification_without_subject_after_r2", 2L)
                    .containsEntry("c08_legacy_type_null_to_delete", 1L)
                    .containsEntry("c09_ref_pending_with_attempts", 0L)
                    .containsEntry("c10_typed_not_applicable", 2L)
                    .containsEntry("c11_role_target_all_or_client", 2L)
                    .containsEntry("c12_pref_soft_deleted", 1L)
                    .containsEntry("c13_pref_hidden_category_email_off", 1L)
                    .containsEntry("c14_r4_rows_to_delete", 2L);

            String contract = new ClassPathResource(CONTRACT).getContentAsString(StandardCharsets.UTF_8);
            int split = contract.indexOf("-- 收縮 notifications");
            assertThat(split).isPositive();
            String section0 = contract.substring(0, split);
            exec(db, section0);
            List<Map<String, Object>> once = snapshot(j);
            exec(db, section0);
            assertThat(snapshot(j)).as("第 0 段可重跑").isEqualTo(once);
            exec(db, contract.substring(split));

            assertThat(row(j, n1)).containsEntry("role_target", "OWNER").containsEntry("subject_user_id", o);
            assertThat(row(j, n5).get("read_at")).isNotNull();
            assertThat(row(j, n6).get("read_at")).isNull();
            assertThat(row(j, n7)).containsEntry("link_url", "/sitter/notifications");
            assertThat(row(j, n8)).containsEntry("role_target", "SITTER");
            assertThat(row(j, n9)).isNull();
            assertThat(row(j, n10)).containsEntry("subject_user_id", o);
            assertThat(row(j, n11).get("subject_user_id")).isNull();
            assertThat(row(j, n12)).isNull();
            assertThat(row(j, n13)).containsEntry("email_status", "SKIPPED_PREFERENCE");
            assertThat(row(j, n14)).isNull();
            assertThat(row(j, n15)).containsEntry("role_target", "OWNER").containsEntry("email_status", "SKIPPED_PREFERENCE");
            assertThat(row(j, n16)).containsEntry("role_target", "OWNER");
            assertThat(row(j, n17)).isNull();
            assertThat(email(j, q, "SUBSCRIPTION_MAINTENANCE")).isTrue();
            assertThat(email(j, q, "REFERRAL")).isNull();
            assertThat(email(j, p, "ORDER_AFFAIR")).isFalse();

            List<String> cols = j.queryForList("SELECT column_name FROM information_schema.columns WHERE table_name = 'notifications'", String.class);
            assertThat(cols).doesNotContain("is_deleted", "version", "created_by", "updated_by", "updated_at")
                    .contains("subject_user_id", "email_claim_token", "email_claimed_until");
            assertThat(j.queryForList("SELECT column_name FROM information_schema.columns WHERE table_name = 'notification_preferences'", String.class))
                    .doesNotContain("enable_in_app", "is_deleted", "version");
            // 新程式的 INSERT 欄位集合（Notification 實體）在 contract 後仍可寫入；舊 revision 的 ALL / NOT_APPLICABLE / 無類型寫入被擋
            UUID ok = UUID.randomUUID();
            j.update("INSERT INTO notifications (id, user_id, role_target, subject_user_id, type, category, mandatory, title, content, link_url, "
                    + "related_order_id, is_read, read_at, email_status, email_attempts, email_next_attempt_at, email_last_error, created_at) "
                    + "VALUES (?, ?, 'SITTER', ?, 'NEW_BOOKING_REQUEST', 'ORDER_AFFAIR', false, 't', 'c', '/sitter/x', ?, false, NULL, 'PENDING', 0, now(), NULL, now())",
                    ok, s, o, order);
            assertThatThrownBy(() -> n(j, o, "ALL", null, "A", null, "/owner/x", false, null, "SENT")).hasMessageContaining("ck_notifications_role");
            assertThatThrownBy(() -> n(j, o, "OWNER", null, "A", null, "/owner/x", false, null, "NOT_APPLICABLE"))
                    .hasMessageContaining("ck_notifications_email_status");
            assertThatThrownBy(() -> n(j, o, "OWNER", null, null, null, "/owner/x", false, null, "SENT")).hasMessageContaining("type");
            assertThatThrownBy(() -> n(j, s, "SITTER", null, "A", order, "/sitter/x", false, null, "SENT"))
                    .hasMessageContaining("ck_notifications_subject_for_order");
            assertThatThrownBy(() -> n(j, s, "SITTER", s, "A", null, "/sitter/x", false, null, "SENT"))
                    .hasMessageContaining("ck_notifications_subject_not_self");
            assertThatThrownBy(() -> n(j, s, "SITTER", null, "A", null, "/sitter/x", true, null, "SENT")).hasMessageContaining("ck_notifications_read");
            assertThatThrownBy(() -> j.update("INSERT INTO notification_preferences (id, user_id, category, enable_email) VALUES (?, ?, 'ACCOUNT_AUTH', false)",
                    UUID.randomUUID(), p)).hasMessageContaining("ck_pref_account_auth_locked");
            j.update("INSERT INTO notification_preferences (id, user_id, category, enable_email) VALUES (?, ?, 'ACCOUNT_AUTH', true)", UUID.randomUUID(), p);
        }
    }

    @Test
    @DisplayName("SD-NOTIFY §5 / §5.4：空 DB 依版號跑完全部遷移（含第二次發布 contract V20261212_20、範本更新 V20261224_10）成功；兩列範本 lifecycle = ACTIVE")
    void fromEmptyDatabase() throws Exception {
        try (ScratchDatabase db = new ScratchDatabase(dataSource)) {
            db.migrate(null);
            assertThat(db.jdbc.queryForObject("SELECT count(*) FROM flyway_schema_history WHERE version = '20261212.20' AND success", Integer.class))
                    .isEqualTo(1);
            assertThat(db.jdbc.queryForObject("SELECT count(*) FROM notification_templates", Integer.class)).isEqualTo(59);
            // §5.4 V20261224_10：ORDER_MEDIATED、TRUST_CIRCLE_INVITED 改 ACTIVE，列數不變
            assertThat(db.jdbc.queryForObject("SELECT count(*) FROM flyway_schema_history WHERE version = '20261224.10' AND success", Integer.class))
                    .isEqualTo(1);
            assertThat(db.jdbc.queryForList("SELECT lifecycle FROM notification_templates WHERE type IN ('ORDER_MEDIATED', 'TRUST_CIRCLE_INVITED')",
                    String.class)).containsExactly("ACTIVE", "ACTIVE");
            assertThat(db.jdbc.queryForObject("SELECT content_template FROM notification_templates WHERE type = 'ORDER_MEDIATED'", String.class))
                    .isEqualTo("平台已完成此訂單的調解{{#outcomeLabel}}，結果：{{outcomeLabel}}{{/outcomeLabel}}");
            assertThat(db.jdbc.queryForObject("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'notifications' AND column_name = 'type'",
                    String.class)).isEqualTo("NO");
        }
    }

    @Test
    @DisplayName("PRD-014 AC-3.8 線上資料：舊偏好「ORDER_AFFAIR 站內開 / Email 關、SUBSCRIPTION_MAINTENANCE Email 關、REFERRAL 站內關 / Email 關」→ 偏好頁 ORDER_AFFAIR 關、ACCOUNT_AUTH 開且鎖；無列者兩類皆開；新預約站內 1 則、Email SKIPPED_PREFERENCE（舊站內值不影響寫入）")
    void legacyPreferencesInEffect() throws Exception {
        jdbc.update("INSERT INTO notification_preferences (id, user_id, category, enable_email) VALUES (?, ?, 'ORDER_AFFAIR', false)",
                UUID.randomUUID(), sitter);
        JsonNode prefs = body(mvc.perform(get("/api/notifications/preferences").header("Authorization", sitterToken())).andExpect(status().isOk()));
        assertThat(prefs.get("items").get(0).get("enableEmail").asBoolean()).isFalse();
        assertThat(prefs.get("items").get(2).get("category").asString()).isEqualTo("ACCOUNT_AUTH");
        assertThat(prefs.get("items").get(2).get("enableEmail").asBoolean()).isTrue();
        assertThat(prefs.get("items").get(2).get("editable").asBoolean()).isFalse();
        JsonNode none = body(mvc.perform(get("/api/notifications/preferences").header("Authorization", ownerToken())).andExpect(status().isOk()));
        assertThat(none.get("items").get(0).get("enableEmail").asBoolean()).isTrue();
        book(today().plusDays(3));
        assertThat(jdbc.queryForObject("SELECT email_status FROM notifications WHERE user_id = ? AND type = 'NEW_BOOKING_REQUEST'", String.class, sitter))
                .isEqualTo("SKIPPED_PREFERENCE");
    }
}
