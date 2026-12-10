package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-NOTIFY 過渡 NotificationEmailDispatchScopeIntegrationTest（C11 ?recipientUserId=，SD-TRUST §7.2）")
class NotificationEmailDispatchScopeIntegrationTest extends TrustIntegrationTestBase {

    private MockHttpServletRequestBuilder c11() {
        return post("/api/internal/cron/notifications/email-dispatch").header("X-Internal-Secret", SECRET);
    }

    private String emailStatus(UUID userId, String type) {
        return jdbc.queryForObject("SELECT email_status FROM notifications WHERE user_id = ? AND type = ?", String.class, userId, type);
    }

    @Test
    @DisplayName("SD-TRUST §7.2 recipientUserId：只處理該收件者；KYC mandatory 通知 → SUPPRESSED_TEST；其他測試收件者仍 PENDING")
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
    @DisplayName("SD-TRUST §7.2 recipientUserId 不是 @e2e-journey.test → 404 NOT_FOUND、不處理任何資料")
    void nonTestRecipient404() throws Exception {
        UUID real = newSitter(null);
        reject(submitOk(real), Map.of("rejectReason", "x")).andExpect(status().isOk());
        mvc.perform(c11().param("recipientUserId", real.toString())).andExpect(status().isNotFound());
        assertThat(emailStatus(real, "KYC_REJECTED")).isEqualTo("PENDING");
    }

    @Test
    @DisplayName("SD-TRUST §7.2 與 orderId 同時帶 → 取交集")
    void intersection() throws Exception {
        UUID t = testSitter("VERIFIED");
        UUID o = fx.user("io-" + UUID.randomUUID() + "@e2e-journey.test", "OWNER");
        UUID order = fx.order(o, t, "PENDING");
        jdbc.update("INSERT INTO notifications (id, user_id, title, content, category, type, related_order_id, email_status) "
                + "VALUES (?, ?, 't', 'c', 'ORDER_AFFAIR', 'ORDER_X', ?, 'PENDING')", UUID.randomUUID(), t, order);
        suspend(t, Map.of("suspendReason", "r")).andExpect(status().isOk());
        mvc.perform(c11().param("recipientUserId", t.toString()).param("orderId", order.toString())).andExpect(status().isOk());
        assertThat(emailStatus(t, "ORDER_X")).isEqualTo("SUPPRESSED_TEST");
        assertThat(emailStatus(t, "SITTER_SUSPENDED")).isEqualTo("PENDING");
        assertThat(emailStatus(o, "SITTER_SUSPENDED_OWNER")).isEqualTo("PENDING");
    }
}
