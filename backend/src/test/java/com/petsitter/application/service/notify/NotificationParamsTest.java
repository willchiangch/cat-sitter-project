package com.petsitter.application.service.notify;

import com.petsitter.application.exception.InvalidNotificationException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** SD-NOTIFY §7.2：參數型別與格式（金額 / 時間 / 日期），拒絕裸數字。 */
class NotificationParamsTest {

    @Test
    @DisplayName("PRD-014 BR-8 金額格式 $ 1,800；0 與百萬")
    void money() {
        assertThat(NotificationParams.of("amount", NotificationParams.money(1800)).toContext()).containsEntry("amount", "$ 1,800");
        assertThat(NotificationParams.money(0).toString()).isEqualTo("$ 0");
        assertThat(NotificationParams.money(1234567).toString()).isEqualTo("$ 1,234,567");
    }

    @Test
    @DisplayName("PRD-014 BR-8 時間以 Asia/Taipei yyyy-MM-dd HH:mm 輸出（OffsetDateTime / Instant）；日期 yyyy-MM-dd")
    void timeAndDate() {
        OffsetDateTime t = OffsetDateTime.of(2026, 12, 10, 2, 0, 0, 0, ZoneOffset.UTC);
        Map<String, Object> ctx = NotificationParams.empty()
                .with("a", t)
                .with("b", Instant.parse("2026-12-31T16:30:00Z"))
                .with("c", LocalDate.of(2027, 1, 5))
                .toContext();
        assertThat(ctx).containsEntry("a", "2026-12-10 10:00").containsEntry("b", "2027-01-01 00:30").containsEntry("c", "2027-01-05");
    }

    @Test
    @DisplayName("PRD-014 BR-8 裸數字 / BigDecimal / 其他型別 → InvalidNotificationException")
    void rejectsRawNumbers() {
        assertThatThrownBy(() -> NotificationParams.of("amount", 1800)).isInstanceOf(InvalidNotificationException.class);
        assertThatThrownBy(() -> NotificationParams.of("amount", 1800L)).isInstanceOf(InvalidNotificationException.class);
        assertThatThrownBy(() -> NotificationParams.of("amount", new BigDecimal("1800"))).isInstanceOf(InvalidNotificationException.class);
        assertThatThrownBy(() -> NotificationParams.of("x", true)).isInstanceOf(InvalidNotificationException.class);
        assertThatThrownBy(() -> NotificationParams.of("x", List.of("a"))).isInstanceOf(InvalidNotificationException.class);
        assertThatThrownBy(() -> NotificationParams.of(" ", "a")).isInstanceOf(InvalidNotificationException.class);
    }

    @Test
    @DisplayName("PRD-014 BR-8 空白字串 / null 視為未提供；字串 strip；清單轉為 List<Map>")
    void blankAndList() {
        NotificationParams p = NotificationParams.of("a", "  ", "b", null).with("c", "  x  ")
                .with("visits", List.of(NotificationParams.of("serviceDate", LocalDate.of(2026, 12, 1))));
        assertThat(p.keys()).containsExactly("c", "visits");
        assertThat(p.toContext()).containsEntry("c", "x");
        assertThat(p.toContext().get("visits")).isEqualTo(List.of(Map.of("serviceDate", "2026-12-01")));
        assertThat(p.toString()).doesNotContain("x\"").isEqualTo("NotificationParams[c, visits]");
    }
}
