package com.petsitter.trust;

import com.petsitter.application.service.notify.NotificationCommand;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycAuditAtomicityIntegrationTest（稽核 / 通知與轉移同交易）")
class KycAuditAtomicityIntegrationTest extends SpyIntegrationTestBase {

    @Test
    @DisplayName("PRD-017 AC-2.8 情境 1 核准時寫稽核後注入失敗 → 500；紀錄仍 PENDING、狀態 PENDING_REVIEW、稽核 / 通知 0（整筆回滾）")
    void approveRollsBack() throws Exception {
        UUID s = newSitter(null);
        UUID r = submitOk(s);
        doAnswer(inv -> {
            inv.callRealMethod();
            throw new IllegalStateException("injected after audit");
        }).when(spy(kycAuditWriter)).write(argThat(e -> "KYC_APPROVED".equals(e.action())));
        approve(r).andExpect(status().isInternalServerError()).andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));
        assertThat(jdbc.queryForObject("SELECT status FROM kyc_records WHERE id = ?", String.class, r)).isEqualTo("PENDING");
        assertThat(jdbc.queryForObject("SELECT reviewed_by FROM kyc_records WHERE id = ?", UUID.class, r)).isNull();
        assertThat(standing(s)).isEqualTo("PENDING_REVIEW");
        assertThat(auditActions(s)).containsExactly("KYC_SUBMITTED");
        assertThat(notifications(s, "KYC_APPROVED")).isZero();
    }

    @Test
    @DisplayName("PRD-017 EX-19 停權時飼主通知 enqueue 例外 → 500；standing、稽核、通知皆 0（整筆回滾）")
    void suspendEnqueueFailure() throws Exception {
        book(today().plusDays(3));
        doThrow(new IllegalStateException("injected enqueue failure")).when(spy(notificationService))
                .enqueue(argThat((NotificationCommand c) -> c != null && "SITTER_SUSPENDED_OWNER".equals(c.type())));
        suspend(sitter, Map.of("suspendReason", "多次違規")).andExpect(status().isInternalServerError());
        assertThat(standing(sitter)).isEqualTo("VERIFIED");
        assertThat(auditActions(sitter)).isEmpty();
        assertThat(notifications(sitter, "SITTER_SUSPENDED")).isZero();
        assertThat(notifications(owner, "SITTER_SUSPENDED_OWNER")).isZero();
        assertThat(jdbc.queryForObject("SELECT suspend_reason FROM kyc_standings WHERE sitter_id = ?", String.class, sitter)).isNull();
    }

    @Test
    @DisplayName("PRD-017 AC-1.6 / §7.1 退件時通知寫入失敗 → 500、無稽核（稽核 MANDATORY、與狀態同交易）")
    void rejectNotificationFailure() throws Exception {
        UUID s = newSitter(null);
        UUID r = submitOk(s);
        doThrow(new IllegalStateException("x")).when(spy(notificationService)).enqueue(any());
        reject(r, Map.of("rejectReason", "照片模糊")).andExpect(status().isInternalServerError());
        assertThat(standing(s)).isEqualTo("PENDING_REVIEW");
        assertThat(auditActions(s)).containsExactly("KYC_SUBMITTED");
    }
}
