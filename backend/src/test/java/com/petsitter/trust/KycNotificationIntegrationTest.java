package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycNotificationIntegrationTest（§7.2）")
class KycNotificationIntegrationTest extends SpyIntegrationTestBase {

    private void dispatch() throws Exception {
        mvc.perform(post("/api/internal/cron/notifications/email-dispatch").header("X-Internal-Secret", SECRET)).andExpect(status().isOk());
    }

    @Test
    @DisplayName("PRD-017 AC-2.8 情境 2 Resend 回 500：轉移已提交、站內通知已寫；email_status 仍 PENDING、email_attempts 遞增（C11 重試）")
    void resendFailureKeepsPending() throws Exception {
        UUID s = newSitter(null);
        UUID r = submitOk(s);
        approve(r).andExpect(status().isOk());
        doReturn(com.petsitter.application.service.EmailDeliveryResult.http(500)).when(emailService).deliver(any(), any(), any(), any());
        dispatch();
        Map<String, Object> n = jdbc.queryForMap("SELECT * FROM notifications WHERE user_id = ? AND type = 'KYC_APPROVED'", s);
        assertThat(n.get("email_status")).isEqualTo("PENDING");
        assertThat(((Number) n.get("email_attempts")).intValue()).isEqualTo(1);
        assertThat(standing(s)).isEqualTo("VERIFIED");
    }

    @Test
    @DisplayName("PRD-017 §7.2 保母四種通知 mandatory、ACCOUNT_AUTH、連結 /sitter/kyc、文案參數；保母已關閉所有可關閉類別仍 PENDING")
    void sitterNotificationsMandatory() throws Exception {
        UUID s = newSitter("VERIFIED");
        for (String category : new String[]{"ORDER_AFFAIR", "SUBSCRIPTION_MAINTENANCE", "SERVICE_RECORD", "REFERRAL"}) {
            jdbc.update("INSERT INTO notification_preferences (id, user_id, category, enable_in_app, enable_email) VALUES (?, ?, ?, true, false)",
                    UUID.randomUUID(), s, category);
        }
        suspend(s, Map.of("suspendReason", "多次違規")).andExpect(status().isOk());
        unsuspend(s, Map.of("unsuspendReason", "申訴成立")).andExpect(status().isOk());
        UUID t = newSitter(null);
        reject(submitOk(t), Map.of("rejectReason", "照片模糊")).andExpect(status().isOk());
        for (Map<String, Object> n : jdbc.queryForList("SELECT * FROM notifications WHERE user_id IN (?, ?)", s, t)) {
            assertThat(n.get("mandatory")).as(String.valueOf(n.get("type"))).isEqualTo(true);
            assertThat(n.get("category")).isEqualTo("ACCOUNT_AUTH");
            assertThat(n.get("link_url")).isEqualTo("/sitter/kyc");
            assertThat(n.get("email_status")).isEqualTo("PENDING");
            assertThat(n.get("role_target")).isEqualTo("SITTER");
        }
        assertThat(jdbc.queryForObject("SELECT title FROM notifications WHERE user_id = ? AND type = 'SITTER_SUSPENDED'", String.class, s))
                .isEqualTo("帳號已暫停接受新預約");
        assertThat(jdbc.queryForObject("SELECT content FROM notifications WHERE user_id = ? AND type = 'SITTER_UNSUSPENDED'", String.class, s))
                .isEqualTo("已恢復接受新預約");
        assertThat(jdbc.queryForObject("SELECT title FROM notifications WHERE user_id = ? AND type = 'KYC_REJECTED'", String.class, t))
                .isEqualTo("實名認證未通過");
    }

    @Test
    @DisplayName("PRD-017 §7.2 飼主停權通知依偏好：ORDER_AFFAIR 關 → SKIPPED_PREFERENCE；開 → PENDING")
    void ownerNotificationFollowsPreference() throws Exception {
        book(today().plusDays(3));
        UUID o2 = fx.user("o2-" + UUID.randomUUID() + "@test.com", "OWNER");
        fx.order(o2, sitter, "PENDING");
        jdbc.update("INSERT INTO notification_preferences (id, user_id, category, enable_in_app, enable_email) VALUES (?, ?, 'ORDER_AFFAIR', true, false)",
                UUID.randomUUID(), o2);
        suspend(sitter, Map.of("suspendReason", "r")).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT email_status FROM notifications WHERE user_id = ? AND type = 'SITTER_SUSPENDED_OWNER'", String.class, owner))
                .isEqualTo("PENDING");
        assertThat(jdbc.queryForObject("SELECT email_status FROM notifications WHERE user_id = ? AND type = 'SITTER_SUSPENDED_OWNER'", String.class, o2))
                .isEqualTo("SKIPPED_PREFERENCE");
    }
}
