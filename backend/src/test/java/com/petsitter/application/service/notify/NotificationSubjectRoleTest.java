package com.petsitter.application.service.notify;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** SD-NOTIFY §6.3 對象角色由「收件角色 + 類型」決定（使用者 2026-12-16 決定）。 */
class NotificationSubjectRoleTest {

    @Test
    @DisplayName("SD-NOTIFY §6.3 OWNER 收件 → 對象保母；SITTER 收件 → 訂單類對象飼主，信任圈 / 收到推薦對象保母")
    void mapping() {
        assertThat(NotificationSubjectRole.of("OWNER", "QUOTE_SENT")).isEqualTo("SITTER");
        assertThat(NotificationSubjectRole.of("OWNER", "REFERRAL_RECOMMENDED")).isEqualTo("SITTER");
        assertThat(NotificationSubjectRole.of("SITTER", "NEW_BOOKING_REQUEST")).isEqualTo("OWNER");
        assertThat(NotificationSubjectRole.of("SITTER", "TRUST_CIRCLE_INVITED")).isEqualTo("SITTER");
        assertThat(NotificationSubjectRole.of("SITTER", "TRUST_CIRCLE_ACCEPTED")).isEqualTo("SITTER");
        assertThat(NotificationSubjectRole.of("SITTER", "REFERRAL_RECEIVED")).isEqualTo("SITTER");
    }
}
