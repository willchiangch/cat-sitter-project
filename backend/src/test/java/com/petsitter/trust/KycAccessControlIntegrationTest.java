package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * NFR-003 SEC-AZ-1 案例（真 JWT + 真 filter chain，不用 {@code @WithMockUser}）：保母端無資源 id、ADMIN 端任何 ADMIN 皆可操作，
 * 「他人 403」不適用（SD-TRUST §1 註）；其餘四案例（本人 2xx、錯角色 403 ROLE_MISMATCH、無 token 401、不存在 404）每支端點皆測。
 */
@DisplayName("SD-TRUST KycAccessControlIntegrationTest（K1–K9 權限）")
class KycAccessControlIntegrationTest extends TrustIntegrationTestBase {

    private MockHttpServletRequestBuilder req(HttpMethod m, String url, String token, Object... vars) {
        MockHttpServletRequestBuilder b = request(m, url, vars).contentType("application/json").content("{\"rejectReason\":\"x\",\"suspendReason\":\"x\",\"unsuspendReason\":\"x\"}");
        if (token != null) {
            b.header("Authorization", token);
        }
        return b;
    }

    @Test
    @DisplayName("PRD-017 AC-1.8 K1 / K2 / K9：SITTER 本人 2xx；OWNER / ADMIN 403 ROLE_MISMATCH；無 token 401；無 SITTER profile 404")
    void sitterEndpoints() throws Exception {
        UUID s = newSitter(null);
        submit(s, key(), JPEG, PNG).andExpect(status().isCreated());
        mvc.perform(getAs("/api/sitter/kyc/me", sitterToken(s))).andExpect(status().isOk());
        mvc.perform(getAs("/api/sitter/kyc/summary", sitterToken(s))).andExpect(status().isOk());
        for (String token : List.of(bearer(owner, "OWNER"), adminToken())) {
            mvc.perform(k1(token, key(), JPEG, PNG)).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ROLE_MISMATCH"));
            mvc.perform(getAs("/api/sitter/kyc/me", token)).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ROLE_MISMATCH"));
            mvc.perform(getAs("/api/sitter/kyc/summary", token)).andExpect(status().isForbidden());
        }
        mvc.perform(k1(null, key(), JPEG, PNG)).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
        mvc.perform(getAs("/api/sitter/kyc/me", null)).andExpect(status().isUnauthorized());
        mvc.perform(getAs("/api/sitter/kyc/summary", null)).andExpect(status().isUnauthorized());
        UUID noProfile = fx.user("np-" + UUID.randomUUID() + "@test.com", "SITTER");
        mvc.perform(getAs("/api/sitter/kyc/me", sitterToken(noProfile))).andExpect(status().isNotFound());
        mvc.perform(getAs("/api/sitter/kyc/summary", sitterToken(noProfile))).andExpect(status().isNotFound());
        assertThat(count("SELECT count(*) FROM kyc_standings WHERE sitter_id = ?", noProfile)).isZero();
    }

    @Test
    @DisplayName("PRD-017 AC-3.3 K2 不宣告任何 id 參數：多帶他人 sitterId / recordId 被忽略，只回本人；拒絕回應不含網址")
    void k2IgnoresIds() throws Exception {
        UUID a = newSitter(null);
        UUID b = newSitter(null);
        UUID rb = submitOk(b);
        UUID ra = submitOk(a);
        JsonNode me = body(mvc.perform(getAs("/api/sitter/kyc/me?sitterId={b}&recordId={r}", sitterToken(a), b, rb)).andExpect(status().isOk()));
        assertThat(me.get("latestRecord").get("recordId").asString()).isEqualTo(ra.toString());
        assertThat(me.toString()).doesNotContain(b.toString());
        String denied = mvc.perform(getAs("/api/sitter/kyc/me", bearer(owner, "OWNER"))).andReturn().getResponse().getContentAsString();
        assertThat(denied).doesNotContain("http");
    }

    @Test
    @DisplayName("PRD-017 AC-3.4 K3–K8：ADMIN 2xx；SITTER / OWNER 403 ROLE_MISMATCH；無 token 401；不存在 404（拒絕回應不含網址）")
    void adminEndpoints() throws Exception {
        UUID s = newSitter(null);
        UUID r = submitOk(s);
        UUID v = newSitter("VERIFIED");
        UUID missing = UUID.randomUUID();
        record Ep(HttpMethod m, String url, Object id, Object missingId) {
        }
        List<Ep> eps = List.of(
                new Ep(HttpMethod.GET, "/api/admin/kyc/pending", null, null),
                new Ep(HttpMethod.GET, "/api/admin/kyc/sitters/{id}", s, missing),
                new Ep(HttpMethod.POST, "/api/admin/kyc/records/{id}/reject", r, missing),
                new Ep(HttpMethod.POST, "/api/admin/kyc/sitters/{id}/suspend", v, missing),
                new Ep(HttpMethod.POST, "/api/admin/kyc/sitters/{id}/unsuspend", v, missing),
                new Ep(HttpMethod.POST, "/api/admin/kyc/records/{id}/approve", r, missing));
        for (Ep ep : eps) {
            Object[] vars = ep.id() == null ? new Object[0] : new Object[]{ep.id()};
            for (String token : List.of(sitterToken(s), bearer(owner, "OWNER"))) {
                MvcResult res = mvc.perform(req(ep.m(), ep.url(), token, vars)).andReturn();
                assertThat(res.getResponse().getStatus()).as(ep.url()).isEqualTo(403);
                assertThat(res.getResponse().getContentAsString()).contains("ROLE_MISMATCH").doesNotContain("http");
            }
            assertThat(mvc.perform(req(ep.m(), ep.url(), null, vars)).andReturn().getResponse().getStatus()).as(ep.url()).isEqualTo(401);
            if (ep.missingId() != null) {
                assertThat(mvc.perform(req(ep.m(), ep.url(), adminToken(), ep.missingId())).andReturn().getResponse().getStatus())
                        .as(ep.url() + " missing").isEqualTo(404);
            }
        }
        // ADMIN 本人 2xx（依序：清單、詳情、退件、停權、解除停權）
        mvc.perform(getAs("/api/admin/kyc/pending", adminToken())).andExpect(status().isOk());
        mvc.perform(getAs("/api/admin/kyc/sitters/{id}", adminToken(), s)).andExpect(status().isOk());
        reject(r, Map.of("rejectReason", "x")).andExpect(status().isOk());
        suspend(v, Map.of("suspendReason", "x")).andExpect(status().isOk());
        unsuspend(v, Map.of("unsuspendReason", "x")).andExpect(status().isOk());
        UUID s2 = newSitter(null);
        approve(submitOk(s2)).andExpect(status().isOk());
        // K4–K8 對 OWNER 帳號的 userId（無 SITTER profile）→ 404
        mvc.perform(getAs("/api/admin/kyc/sitters/{id}", adminToken(), owner)).andExpect(status().isNotFound());
        suspend(owner, Map.of("suspendReason", "x")).andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("PRD-017 Q-8 舊端點帶有效 token 一律 404 NOT_FOUND、無 token 401（含 POST /api/sitter/kyc）")
    void oldEndpointsGone() throws Exception {
        UUID s = newSitter("VERIFIED");
        UUID id = UUID.randomUUID();
        record Old(HttpMethod m, String url, String token) {
        }
        List<Old> olds = List.of(
                new Old(HttpMethod.PUT, "/api/sitter/kyc/open", sitterToken(s)),
                new Old(HttpMethod.GET, "/api/sitter/kyc/open", sitterToken(s)),
                new Old(HttpMethod.POST, "/api/sitter/kyc", sitterToken(s)),
                new Old(HttpMethod.GET, "/api/sitter/kyc/status", sitterToken(s)),
                new Old(HttpMethod.GET, "/api/sitter/kyc/media/selfie", sitterToken(s)),
                new Old(HttpMethod.GET, "/api/admin/kyc/" + id, adminToken()),
                new Old(HttpMethod.GET, "/api/admin/kyc/" + id + "/media/selfie", adminToken()),
                new Old(HttpMethod.POST, "/api/admin/kyc/" + id + "/review", adminToken()),
                new Old(HttpMethod.POST, "/api/admin/sitters/" + id + "/suspend", adminToken()),
                new Old(HttpMethod.POST, "/api/admin/sitters/" + id + "/unsuspend", adminToken()));
        for (Old o : olds) {
            MvcResult withToken = mvc.perform(req(o.m(), o.url(), o.token())).andReturn();
            assertThat(withToken.getResponse().getStatus()).as(o.m() + " " + o.url()).isEqualTo(404);
            assertThat(withToken.getResponse().getContentAsString()).contains("NOT_FOUND");
            assertThat(mvc.perform(req(o.m(), o.url(), null)).andReturn().getResponse().getStatus()).as(o.url()).isEqualTo(401);
        }
    }

    @Test
    @DisplayName("CQ-13 已註銷保母：K4–K8 404、K3 不列（同一保母兩邊結果一致）；K1 / K2 / K9 404")
    void closedSitter() throws Exception {
        UUID s = newSitter(null);
        UUID r = submitOk(s);
        jdbc.update("UPDATE users SET is_deleted = true WHERE id = ?", s);
        jdbc.update("UPDATE kyc_standings SET account_closed_at = now() WHERE sitter_id = ?", s);
        JsonNode pending = body(mvc.perform(getAs("/api/admin/kyc/pending?size=100", adminToken())).andExpect(status().isOk()));
        assertThat(pending.toString()).doesNotContain(s.toString());
        mvc.perform(getAs("/api/admin/kyc/sitters/{id}", adminToken(), s)).andExpect(status().isNotFound());
        approve(r).andExpect(status().isNotFound());
        reject(r, Map.of("rejectReason", "x")).andExpect(status().isNotFound());
        suspend(s, Map.of("suspendReason", "x")).andExpect(status().isNotFound());
        unsuspend(s, Map.of("unsuspendReason", "x")).andExpect(status().isNotFound());
        mvc.perform(getAs("/api/sitter/kyc/me", sitterToken(s))).andExpect(status().isNotFound());
        mvc.perform(getAs("/api/sitter/kyc/summary", sitterToken(s))).andExpect(status().isNotFound());
        submit(s, key(), JPEG, PNG).andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("CQ-13 鎖前檢查通過、鎖內才看到 account_closed_at（註銷與審核 / 停權交錯）→ K5 / K6 / K7 / K8 皆 404，無任何寫入")
    void closedDetectedInsideLock() throws Exception {
        UUID s = newSitter(null);
        UUID r = submitOk(s);
        // users.is_deleted 仍為 false（鎖前 isActiveSitter 通過），但 kyc_standings 已有 account_closed_at（hook 已在註銷交易內寫入）
        jdbc.update("UPDATE kyc_standings SET account_closed_at = now() WHERE sitter_id = ?", s);
        approve(r).andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("NOT_FOUND"));
        reject(r, Map.of("rejectReason", "x")).andExpect(status().isNotFound());
        UUID v = newSitter("VERIFIED");
        jdbc.update("UPDATE kyc_standings SET account_closed_at = now() WHERE sitter_id = ?", v);
        suspend(v, Map.of("suspendReason", "x")).andExpect(status().isNotFound());
        UUID sus = newSitter("SUSPENDED");
        jdbc.update("UPDATE kyc_standings SET account_closed_at = now() WHERE sitter_id = ?", sus);
        unsuspend(sus, Map.of("unsuspendReason", "x")).andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("SELECT status FROM kyc_records WHERE id = ?", String.class, r)).isEqualTo("PENDING");
        assertThat(standing(v)).isEqualTo("VERIFIED");
        assertThat(standing(sus)).isEqualTo("SUSPENDED");
        assertThat(auditActions(v)).isEmpty();
        assertThat(auditActions(s)).containsExactly("KYC_SUBMITTED");
    }
}
