package com.petsitter.fulfill;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.ResultMatcher;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.hamcrest.Matchers.matchesPattern;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * SD-ORDER §10.4 測試支援端點（{@code /api/internal/test-data/**} 與帶 {@code orderId} 的排程觸發）的非 2xx 一律為
 * SD-GLOBAL-SPEC §2.6 格式：{@code code}、{@code message}、{@code payload}（有才輸出）、{@code traceId}；
 * 不得出現 Spring 預設錯誤體欄位（{@code error}、{@code status}、{@code path}）。
 */
@DisplayName("§10.4 InternalTestDataErrorFormatIntegrationTest")
class InternalTestDataErrorFormatIntegrationTest extends FulfillIntegrationTestBase {

    private static final String TD = "/api/internal/test-data/";

    private ResultActions td(String path, Object body) throws Exception {
        return mvc.perform(post(TD + path).header("X-Internal-Secret", SECRET).contentType(MediaType.APPLICATION_JSON)
                .content(body instanceof String s ? s : json.writeValueAsString(body)));
    }

    private static ResultMatcher std(String code) {
        return r -> {
            jsonPath("$.code").value(code).match(r);
            jsonPath("$.message").isNotEmpty().match(r);
            jsonPath("$.traceId").value(matchesPattern("^[0-9a-f]{32}$")).match(r);
            jsonPath("$.error").doesNotExist().match(r);
            jsonPath("$.status").doesNotExist().match(r);
            jsonPath("$.path").doesNotExist().match(r);
        };
    }

    private static ResultMatcher field(String f) {
        return jsonPath("$.payload.field").value(f);
    }

    private String testEmail() {
        return "journey-fmt-" + UUID.randomUUID() + "@e2e-journey.test";
    }

    private UUID provision() throws Exception {
        return UUID.fromString(body(td("provision-account", Map.of("email", testEmail(), "password", "Passw0rd!", "roles", List.of("SITTER")))
                .andExpect(status().isCreated())).get("userId").asString());
    }

    @Test
    @DisplayName("§10.4 provision-account：非測試網域 403 FORBIDDEN、缺 password / 不支援的角色 / email 已存在 400 VALIDATION_FAILED（field）、body 非 JSON 400、缺 secret 403；皆為 §2.6 格式且不建帳號")
    void provisionErrors() throws Exception {
        td("provision-account", Map.of("email", "x@gmail.com", "password", "p", "roles", List.of("OWNER")))
                .andExpect(status().isForbidden()).andExpect(std("FORBIDDEN")).andExpect(jsonPath("$.payload").doesNotExist());
        td("provision-account", Map.of("email", testEmail(), "roles", List.of("OWNER")))
                .andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED")).andExpect(field("password"));
        td("provision-account", Map.of("email", testEmail(), "password", "p", "roles", List.of("ROOT")))
                .andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED")).andExpect(field("roles"));
        String dup = testEmail();
        td("provision-account", Map.of("email", dup, "password", "p")).andExpect(status().isCreated());
        td("provision-account", Map.of("email", dup, "password", "p"))
                .andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED")).andExpect(field("email"));
        td("provision-account", "{not json").andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED"));
        mvc.perform(post(TD + "provision-account").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden()).andExpect(std("FORBIDDEN"));
        org.assertj.core.api.Assertions.assertThat(count("SELECT count(*) FROM users WHERE email LIKE '%@e2e-journey.test'")).isEqualTo(1);
    }

    @Test
    @DisplayName("§10.4 sitter-setup / owner-setup：非測試帳號 / 不存在 userId 404 NOT_FOUND；tier 不支援、陣列缺 key、favoriteFillerCount 負數、DB 約束違反 400 VALIDATION_FAILED（field）")
    void setupErrors() throws Exception {
        td("sitter-setup", Map.of("userId", sitter.toString(), "tier", "PRO")).andExpect(status().isNotFound()).andExpect(std("NOT_FOUND"));
        td("sitter-setup", Map.of("userId", UUID.randomUUID().toString())).andExpect(status().isNotFound()).andExpect(std("NOT_FOUND"));
        td("sitter-setup", Map.of()).andExpect(status().isNotFound()).andExpect(std("NOT_FOUND"));
        td("owner-setup", Map.of("userId", owner.toString())).andExpect(status().isNotFound()).andExpect(std("NOT_FOUND"));

        UUID s = provision();
        td("sitter-setup", Map.of("userId", s.toString(), "tier", "GOLD"))
                .andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED")).andExpect(field("tier"));
        td("sitter-setup", Map.of("userId", s.toString(), "plans", List.of(Map.of("key", "p1"), Map.of("title", "無 key"))))
                .andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED")).andExpect(field("plans[1].key"));
        td("sitter-setup", Map.of("userId", s.toString(), "questions", List.of(Map.of("text", "q"))))
                .andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED")).andExpect(field("questions[0].key"));
        td("sitter-setup", Map.of("userId", s.toString(), "emailPreferences", Map.of("NOT_A_CATEGORY", true)))
                .andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED")).andExpect(field("emailPreferences.NOT_A_CATEGORY"));
        // SD-NOTIFY §6.6：ACCOUNT_AUTH 不可關 → 400 field=emailPreferences.ACCOUNT_AUTH，整筆 rollback（plans 不寫入）
        td("sitter-setup", Map.of("userId", s.toString(), "plans", List.of(Map.of("key", "p1", "title", "餵食", "unitPrice", 500)),
                "emailPreferences", Map.of("ORDER_AFFAIR", false, "ACCOUNT_AUTH", false)))
                .andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED")).andExpect(field("emailPreferences.ACCOUNT_AUTH"));
        td("sitter-setup", "{\"userId\":\"not-a-uuid\"}").andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED"));
        org.assertj.core.api.Assertions.assertThat(count("SELECT count(*) FROM service_plans WHERE sitter_id = ?", s)).isZero();
        org.assertj.core.api.Assertions.assertThat(count("SELECT count(*) FROM notification_preferences WHERE user_id = ?", s)).isZero();
        // TS-017 S-ap / S-sm 的「所有可關閉類別」= 4 類（不含 ACCOUNT_AUTH）→ 200
        td("sitter-setup", Map.of("userId", s.toString(), "emailPreferences", Map.of("ORDER_AFFAIR", false,
                "SUBSCRIPTION_MAINTENANCE", false, "SERVICE_RECORD", false, "REFERRAL", false))).andExpect(status().isOk());
        org.assertj.core.api.Assertions.assertThat(count(
                "SELECT count(*) FROM notification_preferences WHERE user_id = ? AND enable_email = false", s)).isEqualTo(4);

        UUID o = provision();
        td("owner-setup", Map.of("userId", o.toString(), "pets", List.of(Map.of("name", "咪"))))
                .andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED")).andExpect(field("pets[0].key"));
        td("owner-setup", Map.of("userId", o.toString(), "favoriteFillerCount", -1))
                .andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED")).andExpect(field("favoriteFillerCount"));
    }

    @Test
    @DisplayName("§10.4 inspect / shift-time、SD-FULFILL FT1 / FT2、排程 ?orderId=：非測試帳號訂單 / 行程 404 NOT_FOUND、欄位錯誤 400 VALIDATION_FAILED、路徑非 UUID 400；皆為 §2.6 格式")
    void orderVisitCronErrors() throws Exception {
        LocalDate d = today().plusDays(1);
        UUID normal = confirmedOrder(d);
        UUID normalVisit = visits(normal).get(0);
        mvc.perform(get(TD + "orders/{o}/inspect", normal).header("X-Internal-Secret", SECRET))
                .andExpect(status().isNotFound()).andExpect(std("NOT_FOUND"));
        mvc.perform(get(TD + "orders/{o}/inspect", "not-a-uuid").header("X-Internal-Secret", SECRET))
                .andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED"));
        td("orders/" + normal + "/shift-time", Map.of("target", "REVIEW_EXPIRES_AT", "minutes", -1))
                .andExpect(status().isNotFound()).andExpect(std("NOT_FOUND"));
        td("visits/" + normalVisit + "/force-status", Map.of("status", "IN_PROGRESS"))
                .andExpect(status().isNotFound()).andExpect(std("NOT_FOUND"));
        td("visits/" + normalVisit + "/shift-time", Map.of("target", "SERVICE_DATE", "days", 1))
                .andExpect(status().isNotFound()).andExpect(std("NOT_FOUND"));
        cronRaw("orders/review-expiry", "orderId=" + normal).andExpect(status().isNotFound()).andExpect(std("NOT_FOUND"));
        cronRaw("visits/in-progress-timeout", "orderId=" + normal).andExpect(status().isNotFound()).andExpect(std("NOT_FOUND"));
        cronRaw("orders/review-expiry", "orderId=bad").andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED"));

        UUID testOrder = testAccountConfirmedOrder(d);
        td("orders/" + testOrder + "/shift-time", Map.of("target", "BOGUS", "minutes", 1))
                .andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED")).andExpect(field("target"));
        td("visits/" + visits(testOrder).get(0) + "/force-status", Map.of("status", "BOGUS"))
                .andExpect(status().isBadRequest()).andExpect(std("VALIDATION_FAILED")).andExpect(field("status"));
    }
}
