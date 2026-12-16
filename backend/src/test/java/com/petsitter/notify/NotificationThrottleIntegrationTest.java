package com.petsitter.notify;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** SD-NOTIFY §4.3 節流（PRD-014 BR-5、R-5；PRD 指定以 IT 驗證，不列 AC）。 */
@DisplayName("SD-NOTIFY NotificationThrottleIntegrationTest")
class NotificationThrottleIntegrationTest extends NotifyIntegrationTestBase {

    @Test
    @DisplayName("PRD-014 BR-5 3 列待寄，相鄰兩次 Resend 呼叫間隔 ≥ min-interval（0.6 秒）")
    void throttled() throws Exception {
        settings.setMinInterval(Duration.ofMillis(600));
        UUID a = pending(sitter, "SITTER", null, now().minusMinutes(3));
        UUID b = pending(owner, "OWNER", null, now().minusMinutes(2));
        UUID c = pending(stranger, "OWNER", null, now().minusMinutes(1));
        dispatch();
        List<Instant> at = RESEND.requests().stream().map(r -> r.at()).toList();
        assertThat(at).hasSize(3);
        for (int i = 1; i < at.size(); i++) {
            // 替身記錄的是收到請求的時刻；呼叫端與收端各有毫秒級抖動，容許 30ms
            assertThat(Duration.between(at.get(i - 1), at.get(i))).isGreaterThanOrEqualTo(Duration.ofMillis(570));
        }
        for (UUID id : new UUID[]{a, b, c}) {
            assertThat(emailStatus(id)).isEqualTo("SENT");
        }
    }
}
