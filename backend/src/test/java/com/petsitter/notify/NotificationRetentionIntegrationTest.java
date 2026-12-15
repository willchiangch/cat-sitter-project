package com.petsitter.notify;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** SD-NOTIFY §4.5 NC2 保留期限清理（PRD-014 AC-2.8 情境 3、EX-24、CQ-14）。 */
@DisplayName("SD-NOTIFY NotificationRetentionIntegrationTest")
class NotificationRetentionIntegrationTest extends NotifyIntegrationTestBase {

    @Test
    @DisplayName("PRD-014 AC-2.8 情境 3：now − 91 天者刪除、now − 89 天者保留（皆未讀）；列表與未讀數只計後者")
    void retention() throws Exception {
        UUID old = inApp(sitter, "SITTER", owner, "舊", now().minusDays(91), false);
        UUID recent = inApp(sitter, "SITTER", owner, "新", now().minusDays(89), false);
        JsonNode r = cron("notifications/cleanup");
        assertThat(r.get("job").asString()).isEqualTo("notifications/cleanup");
        assertThat(r.get("processed").asInt()).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM notifications WHERE id = ?", old)).isZero();
        assertThat(count("SELECT count(*) FROM notifications WHERE id = ?", recent)).isEqualTo(1);
        JsonNode unread = body(mvc.perform(getAs("/api/notifications/unread-count", sitterToken())).andExpect(status().isOk()));
        assertThat(unread.get("unreadCount").asInt()).isEqualTo(1);
        JsonNode items = body(mvc.perform(getAs("/api/notifications/groups/{s}/items", sitterToken(), owner)).andExpect(status().isOk()));
        assertThat(items.get("content").findValuesAsString("id")).containsExactly(recent.toString());
        assertThat(cron("notifications/cleanup").get("processed").asInt()).isZero();
    }

    @Test
    @DisplayName("PRD-014 EX-24：清理先刪除 → 標記已讀得 404 NOT_FOUND")
    void readAfterCleanup() throws Exception {
        UUID old = inApp(sitter, "SITTER", owner, "舊", now().minusDays(91), false);
        cron("notifications/cleanup");
        read(old, sitterToken()).andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("NOT_FOUND"));
    }

    @Test
    @DisplayName("PRD-014 CQ-14：?recipientUserId= 只刪該測試帳號的過期通知；非測試帳號 → 404、不刪任何資料；帶 orderId → 400")
    void scopedCleanup() throws Exception {
        UUID t = testSitter(null);
        UUID tOld = inApp(t, "SITTER", owner, "t 舊", now().minusDays(100), false);
        UUID otherOld = inApp(sitter, "SITTER", owner, "他人舊", now().minusDays(100), false);
        cronRaw("notifications/cleanup", "recipientUserId=" + sitter).andExpect(status().isNotFound());
        assertThat(count("SELECT count(*) FROM notifications")).isEqualTo(2);
        cronRaw("notifications/cleanup", "orderId=" + UUID.randomUUID()).andExpect(status().isBadRequest());
        assertThat(count("SELECT count(*) FROM notifications")).isEqualTo(2);
        JsonNode r = body(cronRaw("notifications/cleanup", "recipientUserId=" + t).andExpect(status().isOk()));
        assertThat(r.get("processed").asInt()).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM notifications WHERE id = ?", tOld)).isZero();
        assertThat(count("SELECT count(*) FROM notifications WHERE id = ?", otherOld)).isEqualTo(1);
    }

    @Test
    @DisplayName("SD-NOTIFY §6.6 NT2 / NT3 / NT1：造資料（count、createdAt、isRead）→ 平移 → NC2 帶 recipientUserId 清掉；非測試帳號 404；type 不存在 / linkPath 非法 → 400")
    void testDataEndpoints() throws Exception {
        UUID t = testSitter(null);
        UUID o = fx.user("nt-" + UUID.randomUUID() + "@e2e-journey.test", "OWNER");
        JsonNode seeded = body(mvc.perform(postJson("/api/internal/test-data/notifications", null, null, java.util.Map.of(
                        "recipientUserId", t.toString(), "recipientRole", "SITTER", "subjectUserId", o.toString(),
                        "type", "NEW_BOOKING_REQUEST", "params", java.util.Map.of("ownerName", "飼主 A"),
                        "linkPath", "/sitter/orders", "count", 3, "createdAt", "2026-12-10T02:00:00Z", "isRead", true))
                .header("X-Internal-Secret", SECRET)).andExpect(status().isOk()));
        assertThat(seeded.get("notificationIds")).hasSize(3);
        UUID first = UUID.fromString(seeded.get("notificationIds").get(0).asString());

        JsonNode list = body(mvc.perform(getAs("/api/internal/test-data/notifications?recipientUserId=" + t + "&recipientRole=SITTER", null)
                .header("X-Internal-Secret", SECRET)).andExpect(status().isOk()));
        assertThat(list.get("totalElements").asInt()).isEqualTo(3);
        JsonNode item = list.get("content").get(0);
        assertThat(item.get("recipientRole").asString()).isEqualTo("SITTER");
        assertThat(item.get("subjectUserId").asString()).isEqualTo(o.toString());
        assertThat(item.get("isRead").asBoolean()).isTrue();
        assertThat(item.get("content").asString()).contains("飼主 A");
        assertThat(item.get("emailStatus").asString()).isEqualTo("PENDING");
        assertThat(item.has("relatedOrderId")).isFalse();

        mvc.perform(postJson("/api/internal/test-data/notifications/{id}/shift-time", null, null, java.util.Map.of("minutes", -200 * 24 * 60), first)
                .header("X-Internal-Secret", SECRET)).andExpect(status().isOk());
        assertThat(body(cronRaw("notifications/cleanup", "recipientUserId=" + t).andExpect(status().isOk())).get("processed").asInt()).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ?", t)).isEqualTo(2);

        mvc.perform(getAs("/api/internal/test-data/notifications?recipientUserId=" + sitter, null).header("X-Internal-Secret", SECRET))
                .andExpect(status().isNotFound());
        mvc.perform(postJson("/api/internal/test-data/notifications", null, null, java.util.Map.of("recipientUserId", sitter.toString(),
                "recipientRole", "SITTER", "type", "KYC_APPROVED", "linkPath", "/sitter/kyc")).header("X-Internal-Secret", SECRET))
                .andExpect(status().isNotFound());
        mvc.perform(postJson("/api/internal/test-data/notifications", null, null, java.util.Map.of("recipientUserId", t.toString(),
                "recipientRole", "SITTER", "type", "NO_SUCH_TYPE", "linkPath", "/sitter/kyc")).header("X-Internal-Secret", SECRET))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("type"));
        mvc.perform(postJson("/api/internal/test-data/notifications", null, null, java.util.Map.of("recipientUserId", t.toString(),
                "recipientRole", "SITTER", "type", "KYC_APPROVED", "linkPath", "//evil.example")).header("X-Internal-Secret", SECRET))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("linkPath"));
        mvc.perform(postJson("/api/internal/test-data/notifications", null, null, java.util.Map.of("recipientUserId", t.toString(),
                "recipientRole", "SITTER", "type", "KYC_APPROVED", "linkPath", "/sitter/kyc", "count", 151)).header("X-Internal-Secret", SECRET))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("count"));
        mvc.perform(postJson("/api/internal/test-data/notifications/{id}/shift-time", null, null, java.util.Map.of("minutes", 1), UUID.randomUUID())
                .header("X-Internal-Secret", SECRET)).andExpect(status().isNotFound());
        mvc.perform(getAs("/api/internal/test-data/notifications?recipientUserId=" + t, null)).andExpect(status().isForbidden());
    }
}
