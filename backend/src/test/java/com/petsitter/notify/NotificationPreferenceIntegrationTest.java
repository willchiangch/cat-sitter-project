package com.petsitter.notify;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** SD-NOTIFY §6.3 NA7 / NA8（PRD-014 AC-3.1、3.2、3.3、3.5、3.6、3.7）。 */
@DisplayName("SD-NOTIFY NotificationPreferenceIntegrationTest")
class NotificationPreferenceIntegrationTest extends NotifyIntegrationTestBase {

    private ResultActions putPref(String token, String json) throws Exception {
        return mvc.perform(put("/api/notifications/preferences").header("Authorization", token).contentType("application/json").content(json));
    }

    private JsonNode getPref(String token) throws Exception {
        return body(mvc.perform(get("/api/notifications/preferences").header("Authorization", token)).andExpect(status().isOk()));
    }

    private boolean orderAffair(JsonNode prefs) {
        return prefs.get("items").get(0).get("enableEmail").asBoolean();
    }

    private String emailStatusOf(UUID userId, String type) {
        return jdbc.queryForObject("SELECT email_status FROM notifications WHERE user_id = ? AND type = ? ORDER BY created_at DESC LIMIT 1",
                String.class, userId, type);
    }

    @Test
    @DisplayName("PRD-014 AC-3.1 從未設定：只回 ORDER_AFFAIR（開、可改）與 ACCOUNT_AUTH（開、不可改）兩類、固定順序、無站內欄位")
    void defaults() throws Exception {
        JsonNode p = getPref(sitterToken());
        assertThat(p.get("items")).hasSize(2);
        assertThat(p.get("items").get(0).get("category").asString()).isEqualTo("ORDER_AFFAIR");
        assertThat(p.get("items").get(0).get("enableEmail").asBoolean()).isTrue();
        assertThat(p.get("items").get(0).get("editable").asBoolean()).isTrue();
        assertThat(p.get("items").get(1).get("category").asString()).isEqualTo("ACCOUNT_AUTH");
        assertThat(p.get("items").get(1).get("enableEmail").asBoolean()).isTrue();
        assertThat(p.get("items").get(1).get("editable").asBoolean()).isFalse();
        assertThat(p.get("items").get(0).has("enableInApp")).isFalse();
    }

    @Test
    @DisplayName("PRD-014 AC-3.2 關閉訂單事務 Email → 200、重載仍關；新預約 SKIPPED_PREFERENCE；重新開啟後新預約 PENDING")
    void toggleOrderAffair() throws Exception {
        JsonNode r = body(putPref(sitterToken(), "{\"category\":\"ORDER_AFFAIR\",\"enableEmail\":false}").andExpect(status().isOk()));
        assertThat(orderAffair(r)).isFalse();
        assertThat(orderAffair(getPref(sitterToken()))).isFalse();
        book(today().plusDays(3));
        assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ? AND type = 'NEW_BOOKING_REQUEST'", sitter)).isEqualTo(1);
        assertThat(emailStatusOf(sitter, "NEW_BOOKING_REQUEST")).isEqualTo("SKIPPED_PREFERENCE");
        putPref(sitterToken(), "{\"category\":\"ORDER_AFFAIR\",\"enableEmail\":true}").andExpect(status().isOk());
        clock.advance(java.time.Duration.ofSeconds(1));
        book(today().plusDays(4));
        assertThat(emailStatusOf(sitter, "NEW_BOOKING_REQUEST")).isEqualTo("PENDING");
    }

    @Test
    @DisplayName("PRD-014 AC-3.3 ACCOUNT_AUTH Email 關 → 400 field=enableEmail；站內關 → 400 field=enableInApp；偏好不變；之後 KYC 核准通知 PENDING")
    void cannotDisableLocked() throws Exception {
        UUID s = newSitter(null);
        String token = sitterToken(s);
        putPref(token, "{\"category\":\"ACCOUNT_AUTH\",\"enableEmail\":false}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED")).andExpect(jsonPath("$.payload.field").value("enableEmail"));
        putPref(token, "{\"category\":\"ORDER_AFFAIR\",\"enableEmail\":true,\"enableInApp\":false}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("enableInApp"));
        assertThat(count("SELECT count(*) FROM notification_preferences WHERE user_id = ?", s)).isZero();
        putPref(token, "{\"category\":\"ACCOUNT_AUTH\",\"enableEmail\":true}").andExpect(status().isOk());
        approve(submitOk(s)).andExpect(status().isOk());
        assertThat(emailStatusOf(s, "KYC_APPROVED")).isEqualTo("PENDING");
    }

    @Test
    @DisplayName("PRD-014 AC-3.5 偏好在 enqueue 當下判定：已待寄送者關閉後仍寄出（SENT）；之後新的可關閉通知 SKIPPED_PREFERENCE")
    void preferenceTakesEffectAtEnqueue() throws Exception {
        book(today().plusDays(3));
        UUID n = jdbc.queryForObject("SELECT id FROM notifications WHERE user_id = ? AND type = 'NEW_BOOKING_REQUEST'", UUID.class, sitter);
        assertThat(emailStatus(n)).isEqualTo("PENDING");
        putPref(sitterToken(), "{\"category\":\"ORDER_AFFAIR\",\"enableEmail\":false}").andExpect(status().isOk());
        dispatch();
        assertThat(emailStatus(n)).isEqualTo("SENT");
        clock.advance(java.time.Duration.ofSeconds(1));
        book(today().plusDays(4));
        assertThat(emailStatusOf(sitter, "NEW_BOOKING_REQUEST")).isEqualTo("SKIPPED_PREFERENCE");
    }

    @Test
    @DisplayName("PRD-014 AC-3.6 帳號層級：以 SITTER 模式關閉 → OWNER 模式仍顯示關閉；以 OWNER 身分收到的報價通知（N-02）SKIPPED_PREFERENCE")
    void accountLevel() throws Exception {
        fx.profile(owner, "SITTER", "VERIFIED");
        putPref(bearer(owner, "SITTER"), "{\"category\":\"ORDER_AFFAIR\",\"enableEmail\":false}").andExpect(status().isOk());
        assertThat(orderAffair(getPref(ownerToken()))).isFalse();
        UUID orderId = book(today().plusDays(3));
        quote(orderId);
        assertThat(emailStatusOf(owner, "QUOTE_SENT")).isEqualTo("SKIPPED_PREFERENCE");
    }

    @Test
    @DisplayName("PRD-014 AC-3.7 輸入驗證：未知類別 / 不顯示類別 / 缺類別 → field=category；缺 enableEmail / 非布林 → field=enableEmail；偏好不變；同值重送 200；ADMIN 403；未帶 token 401")
    void validation() throws Exception {
        putPref(ownerToken(), "{\"category\":\"ORDER_AFFAIR\",\"enableEmail\":false}").andExpect(status().isOk());
        Map<String, String> cases = Map.of(
                "{\"category\":\"FOO\",\"enableEmail\":true}", "category",
                "{\"category\":\"SUBSCRIPTION_MAINTENANCE\",\"enableEmail\":true}", "category",
                "{\"category\":\"REFERRAL\",\"enableEmail\":true}", "category",
                "{\"enableEmail\":true}", "category",
                "{\"category\":\"ORDER_AFFAIR\"}", "enableEmail",
                "{\"category\":\"ORDER_AFFAIR\",\"enableEmail\":\"true\"}", "enableEmail");
        for (Map.Entry<String, String> c : cases.entrySet()) {
            putPref(ownerToken(), c.getKey()).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED")).andExpect(jsonPath("$.payload.field").value(c.getValue()));
        }
        assertThat(orderAffair(getPref(ownerToken()))).isFalse();
        Object stored = jdbc.queryForObject("SELECT enable_email FROM notification_preferences WHERE user_id = ? AND category = 'ORDER_AFFAIR'",
                Boolean.class, owner);
        assertThat(stored).isEqualTo(false);
        putPref(ownerToken(), "{\"category\":\"ORDER_AFFAIR\",\"enableEmail\":false}").andExpect(status().isOk());
        assertThat(count("SELECT count(*) FROM notification_preferences WHERE user_id = ?", owner)).isEqualTo(1);
        mvc.perform(get("/api/notifications/preferences").header("Authorization", bearer(admin, "ADMIN")))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ROLE_MISMATCH"));
        putPref(bearer(admin, "ADMIN"), "{\"category\":\"ORDER_AFFAIR\",\"enableEmail\":false}")
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ROLE_MISMATCH"));
        mvc.perform(get("/api/notifications/preferences")).andExpect(status().isUnauthorized());
        mvc.perform(put("/api/notifications/preferences").contentType("application/json").content("{}")).andExpect(status().isUnauthorized());
    }
}
