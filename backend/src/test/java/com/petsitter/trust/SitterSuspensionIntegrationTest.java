package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST SitterSuspensionIntegrationTest（K7 / K8）")
class SitterSuspensionIntegrationTest extends TrustIntegrationTestBase {

    private String ownerContent(UUID ownerId) {
        return jdbc.queryForObject("SELECT content FROM notifications WHERE user_id = ? AND type = 'SITTER_SUSPENDED_OWNER'", String.class, ownerId);
    }

    @Test
    @DisplayName("PRD-017 AC-2.4 停權只擋新生意：E31 PAUSED、E1 / E6 403 SUBSCRIPTION_LOCKED、F3 照常；保母通知 + 每位未結束訂單飼主一則（去重、COMPLETED 不通知、不含原因）；公開設定不變")
    void suspendBlocksNewBusinessOnly() throws Exception {
        LocalDate d = today().plusDays(3);
        UUID confirmed = confirmedOrder(d);
        UUID pending = book(today().plusDays(4));
        UUID ownerC = fx.user("ownerc-" + UUID.randomUUID() + "@test.com", "OWNER");
        fx.order(ownerC, sitter, "PENDING_PAYMENT");
        fx.order(stranger, sitter, "COMPLETED");
        jdbc.update("UPDATE sitter_public_profiles SET display_name = '小明' WHERE sitter_id = ?", sitter);

        suspend(sitter, Map.of("suspendReason", "  多次違規 ")).andExpect(status().isOk())
                .andExpect(jsonPath("$.kycStatus").value("SUSPENDED")).andExpect(jsonPath("$.sitterId").value(sitter.toString()));
        Map<String, Object> st = jdbc.queryForMap("SELECT * FROM kyc_standings WHERE sitter_id = ?", sitter);
        assertThat(st.get("kyc_status")).isEqualTo("SUSPENDED");
        assertThat(st.get("suspend_reason")).isEqualTo("多次違規");
        assertThat(st.get("suspended_by")).isEqualTo(admin);
        assertThat(st.get("suspended_at")).isNotNull();
        // 通知：保母 1（mandatory、ACCOUNT_AUTH）；owner（PENDING + CONFIRMED）1、ownerC 1、stranger（只有 COMPLETED）0
        Map<String, Object> sn = jdbc.queryForMap("SELECT * FROM notifications WHERE user_id = ? AND type = 'SITTER_SUSPENDED'", sitter);
        assertThat(sn.get("content")).isEqualTo("帳號已暫停接受新預約：多次違規");
        assertThat(sn.get("mandatory")).isEqualTo(true);
        assertThat(notifications(owner, "SITTER_SUSPENDED_OWNER")).isEqualTo(1);
        assertThat(notifications(ownerC, "SITTER_SUSPENDED_OWNER")).isEqualTo(1);
        assertThat(notifications(stranger, "SITTER_SUSPENDED_OWNER")).isZero();
        Map<String, Object> on = jdbc.queryForMap("SELECT * FROM notifications WHERE user_id = ? AND type = 'SITTER_SUSPENDED_OWNER'", owner);
        assertThat(on.get("title")).isEqualTo("保母暫停接受新預約");
        assertThat(on.get("content")).isEqualTo("保母 小明 目前暫停接受新預約；已報價或已成立的訂單照常進行，待評估中的預約將無法報價");
        assertThat((String) on.get("content")).doesNotContain("多次違規");
        assertThat(on.get("mandatory")).isEqualTo(false);
        assertThat(on.get("category")).isEqualTo("ORDER_AFFAIR");
        assertThat(on.get("link_url")).isEqualTo("/owner/orders");
        assertThat(jdbc.queryForObject("SELECT payload ->> 'ownerRecipientCount' FROM kyc_audit_logs WHERE sitter_id = ? AND action = 'SITTER_SUSPENDED'",
                String.class, sitter)).isEqualTo("2");
        assertThat(jdbc.queryForObject("SELECT jsonb_array_length(payload -> 'notificationIds') FROM kyc_audit_logs WHERE sitter_id = ? AND action = 'SITTER_SUSPENDED'",
                Integer.class, sitter)).isEqualTo(3);
        // 公開 / 隱藏不被改寫（BR-4）
        assertThat(jdbc.queryForObject("SELECT visibility FROM sitter_public_profiles WHERE sitter_id = ?", String.class, sitter)).isEqualTo("PUBLIC");
        // E31 PAUSED
        mvc.perform(getAs("/api/sitters/{s}/booking-context", ownerToken(), sitter)).andExpect(jsonPath("$.bookability").value("PAUSED"));
        // E1 403
        mvc.perform(postJson("/api/orders", ownerToken(), key(), bookingBody(sitter, List.of(today().plusDays(5)), 1, 500, petA)))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("SUBSCRIPTION_LOCKED"));
        // E6 403
        mvc.perform(postJson("/api/orders/{id}/quote", sitterToken(), key(), Map.of("expectedAmount", 500), pending))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("SUBSCRIPTION_LOCKED"));
        // F3 照常
        startVisit(visits(confirmed).get(0));
    }

    @Test
    @DisplayName("PRD-017 AC-2.4 原因 1–300：空白 / 全形空白 / 301 → 400 field=suspendReason；無紀錄的 VERIFIED 保母可停權 / 解除（§3.3）")
    void suspendValidationAndNoRecord() throws Exception {
        UUID s = newSitter("VERIFIED");
        for (Object bad : List.of(Map.of("suspendReason", ""), Map.of("suspendReason", "　"), Map.of("suspendReason", "x".repeat(301)), Map.of())) {
            suspend(s, bad).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("suspendReason"));
        }
        assertThat(standing(s)).isEqualTo("VERIFIED");
        suspend(s, Map.of("suspendReason", "x".repeat(300))).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT record_id FROM kyc_audit_logs WHERE sitter_id = ?", UUID.class, s)).isNull();
        unsuspend(s, Map.of("unsuspendReason", "申訴成立")).andExpect(status().isOk());
        assertThat(standing(s)).isEqualTo("VERIFIED");
    }

    @Test
    @DisplayName("PRD-017 AC-2.5 解除停權：VERIFIED、清空 suspend_*；原因只進稽核；只通知保母（不含原因）、不通知飼主；E31 回 BOOKABLE")
    void unsuspend() throws Exception {
        book(today().plusDays(3));
        suspend(sitter, Map.of("suspendReason", "多次違規")).andExpect(status().isOk());
        int ownerBefore = count("SELECT count(*) FROM notifications WHERE user_id = ?", owner);
        for (Object bad : List.of(Map.of(), Map.of("unsuspendReason", "  "), Map.of("unsuspendReason", "y".repeat(301)))) {
            unsuspend(sitter, bad).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("unsuspendReason"));
        }
        unsuspend(sitter, Map.of("unsuspendReason", "申訴成立")).andExpect(status().isOk())
                .andExpect(jsonPath("$.kycStatus").value("VERIFIED")).andExpect(jsonPath("$.unsuspendReason").doesNotExist());
        Map<String, Object> st = jdbc.queryForMap("SELECT * FROM kyc_standings WHERE sitter_id = ?", sitter);
        assertThat(st.get("kyc_status")).isEqualTo("VERIFIED");
        assertThat(st.get("suspend_reason")).isNull();
        assertThat(st.get("suspended_at")).isNull();
        assertThat(st.get("suspended_by")).isNull();
        assertThat(jdbc.queryForObject("SELECT reason FROM kyc_audit_logs WHERE sitter_id = ? AND action = 'SITTER_UNSUSPENDED'", String.class, sitter))
                .isEqualTo("申訴成立");
        Map<String, Object> n = jdbc.queryForMap("SELECT * FROM notifications WHERE user_id = ? AND type = 'SITTER_UNSUSPENDED'", sitter);
        assertThat(n.get("title")).isEqualTo("已恢復接受新預約");
        assertThat((String) n.get("content")).doesNotContain("申訴成立");
        assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ?", owner)).isEqualTo(ownerBefore);
        mvc.perform(getAs("/api/sitter/kyc/me", sitterToken())).andExpect(jsonPath("$.suspendReason").doesNotExist())
                .andExpect(jsonPath("$.kycStatus").value("VERIFIED"));
        mvc.perform(getAs("/api/sitters/{s}/booking-context", ownerToken(), sitter)).andExpect(jsonPath("$.bookability").value("BOOKABLE"));
    }

    @Test
    @DisplayName("PRD-017 AC-2.6 情境 3 / 4：非 VERIFIED 停權、非 SUSPENDED 解除 → 409 KYC_STATE_CONFLICT（currentStatus），無寫入、無通知")
    void notAllowed() throws Exception {
        for (String st : new String[]{"UNVERIFIED", "PENDING_REVIEW", "REJECTED", "SUSPENDED"}) {
            UUID s = newSitter(st);
            suspend(s, Map.of("suspendReason", "測試")).andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("KYC_STATE_CONFLICT")).andExpect(jsonPath("$.payload.currentStatus").value(st));
            assertThat(auditActions(s)).isEmpty();
        }
        for (String st : new String[]{"UNVERIFIED", "PENDING_REVIEW", "REJECTED", "VERIFIED"}) {
            UUID s = newSitter(st);
            unsuspend(s, Map.of("unsuspendReason", "測試")).andExpect(status().isConflict())
                    .andExpect(jsonPath("$.payload.currentStatus").value(st));
            assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ?", s)).isZero();
        }
        UUID fresh = newSitter(null);
        suspend(fresh, Map.of("suspendReason", "測試")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.payload.currentStatus").value("UNVERIFIED"));
    }

    @Test
    @DisplayName("SD-TRUST §2.4 / SD-NOTIFY §7.3 飼主停權通知顯示名稱（使用者 2026-12-16 決定）：PUBLIC 公開名稱 → 公開名稱；公開檔案隱藏、只有帳號本名、兩者皆空 →「您預約的保母」，標題 / 內文一律不含本名")
    void ownerNotificationDisplayName() throws Exception {
        UUID publicName = newSitter("VERIFIED");
        jdbc.update("UPDATE users SET full_name = '本名丙' WHERE id = ?", publicName);
        jdbc.update("INSERT INTO sitter_public_profiles (id, sitter_id, display_name, visibility) VALUES (?, ?, '公開丙', 'PUBLIC')",
                UUID.randomUUID(), publicName);
        UUID hidden = newSitter("VERIFIED");
        jdbc.update("UPDATE users SET full_name = '帳號甲' WHERE id = ?", hidden);
        jdbc.update("INSERT INTO sitter_public_profiles (id, sitter_id, display_name, visibility) VALUES (?, ?, '公開甲', 'HIDDEN')",
                UUID.randomUUID(), hidden);
        UUID onlyAccount = newSitter("VERIFIED");
        jdbc.update("UPDATE users SET full_name = '  帳號乙 ' WHERE id = ?", onlyAccount);
        UUID neither = newSitter("VERIFIED");
        jdbc.update("UPDATE users SET full_name = '　 ' WHERE id = ?", neither);
        UUID o0 = fx.user("o0-" + UUID.randomUUID() + "@test.com", "OWNER");
        UUID o1 = fx.user("o1-" + UUID.randomUUID() + "@test.com", "OWNER");
        UUID o2 = fx.user("o2-" + UUID.randomUUID() + "@test.com", "OWNER");
        UUID o3 = fx.user("o3-" + UUID.randomUUID() + "@test.com", "OWNER");
        fx.order(o0, publicName, "PENDING");
        fx.order(o1, hidden, "PENDING");
        fx.order(o2, onlyAccount, "CONFIRMED");
        fx.order(o3, neither, "PENDING");
        for (UUID s : List.of(publicName, hidden, onlyAccount, neither)) {
            suspend(s, Map.of("suspendReason", "r")).andExpect(status().isOk());
        }
        assertThat(ownerContent(o0)).startsWith("保母 公開丙 目前暫停接受新預約").doesNotContain("本名丙");
        assertThat(ownerContent(o1)).startsWith("您預約的保母 目前暫停接受新預約").doesNotContain("帳號甲");
        assertThat(ownerContent(o2)).startsWith("您預約的保母 目前暫停接受新預約").doesNotContain("帳號乙");
        assertThat(ownerContent(o3)).startsWith("您預約的保母 目前暫停接受新預約");
        for (UUID o : List.of(o0, o1, o2, o3)) {
            assertThat(jdbc.queryForObject("SELECT title FROM notifications WHERE user_id = ? AND type = 'SITTER_SUSPENDED_OWNER'",
                    String.class, o)).doesNotContain("本名丙", "帳號甲", "帳號乙");
        }
    }
}
