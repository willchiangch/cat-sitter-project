package com.petsitter.notify;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.List;
import java.util.UUID;
import java.util.function.Function;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * SD-NOTIFY §6.1 / §6.4、§10.1 SEC-AZ-1 五案例（PRD-014 AC-2.7、AC-3.7 的 401 / 403）：真 JWT + 真 filter chain，不用 {@code @WithMockUser}。
 * 權限矩陣：NA1–NA8 × {OWNER、SITTER、ADMIN、匿名}；NA5 判定順序。
 */
@DisplayName("SD-NOTIFY NotificationSecurityIntegrationTest")
class NotificationSecurityIntegrationTest extends NotifyIntegrationTestBase {

    private record Endpoint(String name, Function<UUID, MockHttpServletRequestBuilder> request) {
    }

    private List<Endpoint> endpoints() {
        return List.of(
                new Endpoint("NA1", id -> get("/api/notifications/groups")),
                new Endpoint("NA2", id -> get("/api/notifications/groups/{s}/items", UUID.randomUUID())),
                new Endpoint("NA3", id -> get("/api/notifications/groups/platform/items")),
                new Endpoint("NA4", id -> get("/api/notifications/unread-count")),
                new Endpoint("NA5", id -> post("/api/notifications/{id}/read", id)),
                new Endpoint("NA6", id -> post("/api/notifications/read-all")),
                new Endpoint("NA7", id -> get("/api/notifications/preferences")),
                new Endpoint("NA8", id -> put("/api/notifications/preferences").contentType("application/json")
                        .content("{\"category\":\"ORDER_AFFAIR\",\"enableEmail\":true}")));
    }

    @Test
    @DisplayName("PRD-014 AC-2.7 / AC-3.7 權限矩陣：OWNER / SITTER 本人 200；ADMIN → 403 ROLE_MISMATCH；未帶 token → 401 UNAUTHENTICATED")
    void matrix() throws Exception {
        UUID ownerN = inApp(owner, "OWNER", sitter, "o", now(), false);
        UUID sitterN = inApp(sitter, "SITTER", owner, "s", now(), false);
        for (Endpoint e : endpoints()) {
            assertThat(mvc.perform(e.request().apply(ownerN).header("Authorization", bearer(owner, "OWNER"))).andReturn().getResponse().getStatus())
                    .as(e.name() + " OWNER").isEqualTo(200);
            assertThat(mvc.perform(e.request().apply(sitterN).header("Authorization", bearer(sitter, "SITTER"))).andReturn().getResponse().getStatus())
                    .as(e.name() + " SITTER").isEqualTo(200);
            mvc.perform(e.request().apply(ownerN).header("Authorization", bearer(admin, "ADMIN")))
                    .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ROLE_MISMATCH"));
            mvc.perform(e.request().apply(ownerN)).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
        }
    }

    @Test
    @DisplayName("PRD-014 AC-2.7 NA5 越權：他人通知 → 403 FORBIDDEN（他人 SITTER 通知以 OWNER token 也回 FORBIDDEN，不洩漏收件角色）、仍未讀；不存在 → 404")
    void otherUsersNotification() throws Exception {
        UUID v = fx.user("v-" + UUID.randomUUID() + "@test.com", "SITTER");
        UUID vOwner = inApp(v, "OWNER", sitter, "v-o", now(), false);
        UUID vSitter = inApp(v, "SITTER", owner, "v-s", now(), false);
        read(vOwner, bearer(owner, "OWNER")).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));
        read(vSitter, bearer(owner, "OWNER")).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));
        assertThat(row(vOwner).get("is_read")).isEqualTo(false);
        assertThat(row(vSitter).get("is_read")).isEqualTo(false);
        read(UUID.randomUUID(), bearer(owner, "OWNER")).andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("NOT_FOUND"));
    }

    @Test
    @DisplayName("SD-NOTIFY §6.4 NA5 判定順序五步：401（未登入）→ 403 ROLE_MISMATCH（ADMIN，端點層）→ 404 → 403 FORBIDDEN → 403 ROLE_MISMATCH（本人他角色）→ 200")
    void na5DecisionOrder() throws Exception {
        UUID missing = UUID.randomUUID();
        UUID others = inApp(stranger, "OWNER", sitter, "x", now(), false);
        UUID ownSitterRole = inApp(owner, "SITTER", stranger, "y", now(), false);
        UUID ownOwnerRole = inApp(owner, "OWNER", sitter, "z", now(), false);
        mvc.perform(post("/api/notifications/{id}/read", missing)).andExpect(status().isUnauthorized());
        read(missing, bearer(admin, "ADMIN")).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ROLE_MISMATCH"));
        read(missing, bearer(owner, "OWNER")).andExpect(status().isNotFound());
        read(others, bearer(owner, "OWNER")).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));
        read(ownSitterRole, bearer(owner, "OWNER")).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ROLE_MISMATCH"));
        assertThat(row(ownSitterRole).get("is_read")).isEqualTo(false);
        read(ownOwnerRole, bearer(owner, "OWNER")).andExpect(status().isOk());
    }

    @Test
    @DisplayName("PRD-014 G-11 / SD §6.2：舊平鋪列表 GET /api/notifications 已移除（不映射）")
    void legacyListRemoved() throws Exception {
        int st = mvc.perform(get("/api/notifications").header("Authorization", bearer(owner, "OWNER"))).andReturn().getResponse().getStatus();
        assertThat(st).isIn(404, 405);
    }
}
