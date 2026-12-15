package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-NOTIFY NotificationEmailDispatchScopeIntegrationTest（NC1 範圍參數，PRD-014 AC-1.7，自 SD-TRUST 接手）")
class NotificationEmailDispatchScopeIntegrationTest extends TrustIntegrationTestBase {

    private MockHttpServletRequestBuilder c11() {
        return post("/api/internal/cron/notifications/email-dispatch").header("X-Internal-Secret", SECRET);
    }

    private String emailStatus(UUID userId, String type) {
        return jdbc.queryForObject("SELECT email_status FROM notifications WHERE user_id = ? AND type = ?", String.class, userId, type);
    }

    @Test
    @DisplayName("PRD-014 AC-1.7 情境 1 recipientUserId：只處理該收件者；KYC mandatory 通知 → SUPPRESSED_TEST；其他測試收件者仍 PENDING")
    void onlyThatRecipient() throws Exception {
        UUID a = testSitter(null);
        UUID b = testSitter(null);
        reject(submitOk(a), Map.of("rejectReason", "x")).andExpect(status().isOk());
        reject(submitOk(b), Map.of("rejectReason", "x")).andExpect(status().isOk());
        mvc.perform(c11().param("recipientUserId", a.toString())).andExpect(status().isOk());
        assertThat(emailStatus(a, "KYC_REJECTED")).isEqualTo("SUPPRESSED_TEST");
        assertThat(emailStatus(b, "KYC_REJECTED")).isEqualTo("PENDING");
    }

    @Test
    @DisplayName("PRD-014 AC-1.7 情境 2 recipientUserId 不是 @e2e-journey.test → 404 NOT_FOUND、不處理任何資料")
    void nonTestRecipient404() throws Exception {
        UUID real = newSitter(null);
        reject(submitOk(real), Map.of("rejectReason", "x")).andExpect(status().isOk());
        mvc.perform(c11().param("recipientUserId", real.toString())).andExpect(status().isNotFound());
        assertThat(emailStatus(real, "KYC_REJECTED")).isEqualTo("PENDING");
    }

    @Test
    @DisplayName("PRD-014 AC-1.7 recipientUserId 與 orderId 同時帶 → 取交集")
    void intersection() throws Exception {
        UUID t = testSitter("VERIFIED");
        UUID o = fx.user("io-" + UUID.randomUUID() + "@e2e-journey.test", "OWNER");
        UUID order = fx.order(o, t, "PENDING");
        insertPending(t, "SITTER", o, order, "ORDER_X");
        suspend(t, Map.of("suspendReason", "r")).andExpect(status().isOk());
        mvc.perform(c11().param("recipientUserId", t.toString()).param("orderId", order.toString())).andExpect(status().isOk());
        assertThat(emailStatus(t, "ORDER_X")).isEqualTo("SUPPRESSED_TEST");
        assertThat(emailStatus(t, "SITTER_SUSPENDED")).isEqualTo("PENDING");
        assertThat(emailStatus(o, "SITTER_SUSPENDED_OWNER")).isEqualTo("PENDING");
    }

    /** contract 後 type / link_url NOT NULL、role_target / email_status 無預設值：原生插入一律補齊欄位（SD-NOTIFY §10.2 審查 R2-S8）。 */
    private UUID insertPending(UUID recipient, String role, UUID subject, UUID order, String type) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO notifications (id, user_id, role_target, subject_user_id, title, content, category, mandatory, type, "
                + "link_url, related_order_id, is_read, email_status, email_attempts, email_next_attempt_at, created_at) "
                + "VALUES (?, ?, ?, ?, 't', 'c', 'ORDER_AFFAIR', false, ?, '/owner/orders', ?, false, 'PENDING', 0, now() - interval '1 minute', now())",
                id, recipient, role, subject, type, order);
        return id;
    }

    @Test
    @DisplayName("PRD-014 AC-1.7 情境 3 orderId：只有飼主是測試帳號 → 404 不處理；雙方皆測試帳號 → 200，只處理該訂單的通知")
    void orderScopeRequiresBothTestAccounts() throws Exception {
        UUID realSitter = newSitter("VERIFIED");
        UUID testOwner = fx.user("x-" + UUID.randomUUID() + "@e2e-journey.test", "OWNER");
        UUID x = fx.order(testOwner, realSitter, "PENDING");
        UUID nx = insertPending(testOwner, "OWNER", realSitter, x, "ORDER_X");
        mvc.perform(c11().param("orderId", x.toString())).andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("SELECT email_status FROM notifications WHERE id = ?", String.class, nx)).isEqualTo("PENDING");

        UUID testSitter2 = testSitter("VERIFIED");
        UUID y = fx.order(testOwner, testSitter2, "PENDING");
        UUID ny = insertPending(testOwner, "OWNER", testSitter2, y, "ORDER_Y");
        UUID other = fx.order(testOwner, testSitter2, "PENDING");
        UUID nOther = insertPending(testSitter2, "SITTER", testOwner, other, "ORDER_Z");
        mvc.perform(c11().param("orderId", y.toString())).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT email_status FROM notifications WHERE id = ?", String.class, ny)).isEqualTo("SUPPRESSED_TEST");
        assertThat(jdbc.queryForObject("SELECT email_status FROM notifications WHERE id = ?", String.class, nOther)).isEqualTo("PENDING");
        mvc.perform(c11().param("orderId", UUID.randomUUID().toString())).andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("PRD-014 BR-22 自動觸發（不帶範圍參數）跳過測試帳號收件者與測試訂單的通知，非測試資料照常寄出")
    void unscopedSkipsTestData() throws Exception {
        UUID t = testSitter("VERIFIED");
        UUID realOwner = fx.user("r-" + UUID.randomUUID() + "@test.com", "OWNER");
        UUID testOwner = fx.user("t-" + UUID.randomUUID() + "@e2e-journey.test", "OWNER");
        UUID mixed = fx.order(realOwner, t, "PENDING");
        UUID toTest = insertPending(t, "SITTER", realOwner, mixed, "A");
        UUID realRecipientTestOrder = insertPending(realOwner, "OWNER", t, mixed, "B");
        UUID real = newSitter("VERIFIED");
        UUID realOrder = fx.order(realOwner, real, "PENDING");
        UUID plain = insertPending(realOwner, "OWNER", real, realOrder, "C");
        UUID testOrder2 = fx.order(testOwner, real, "PENDING");
        UUID toTestOwner = insertPending(testOwner, "OWNER", real, testOrder2, "D");
        mvc.perform(c11()).andExpect(status().isOk());
        for (UUID id : new UUID[]{toTest, realRecipientTestOrder, toTestOwner}) {
            assertThat(jdbc.queryForObject("SELECT email_status FROM notifications WHERE id = ?", String.class, id)).isEqualTo("PENDING");
        }
        assertThat(jdbc.queryForObject("SELECT email_status FROM notifications WHERE id = ?", String.class, plain)).isEqualTo("SENT");
    }
}
