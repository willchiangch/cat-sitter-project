package com.petsitter.supply;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 真 JWT + 真 filter chain（不用 {@code @WithMockUser}）。SEC-AZ-1 五案例中「他人 403」不適用：SP1–SP4 只依 token、無他人資源路徑；
 * SK1–SK3 任何 ADMIN 皆可操作（SD-SUPPLY §10.1）。
 */
@DisplayName("SD-SUPPLY SupplyIdentityFromTokenSecurityTest（AC-1.6 / AC-3.7、GLOBAL §3.4）")
class SupplyIdentityFromTokenSecurityTest extends SupplyIntegrationTestBase {

    private MockHttpServletRequestBuilder req(HttpMethod m, String url, String token) {
        MockHttpServletRequestBuilder b = request(m, url).contentType("application/json").content("{}");
        if (token != null) {
            b.header("Authorization", token);
        }
        return b;
    }

    private int code(HttpMethod m, String url, String token) throws Exception {
        MvcResult r = mvc.perform(req(m, url, token)).andReturn();
        return r.getResponse().getStatus();
    }

    @Test
    @DisplayName("PRD-018 AC-1.6 SP1–SP4：SITTER 本人 2xx；OWNER / ADMIN 403 ROLE_MISMATCH；匿名 401；SITTER 無 profile 404 且未建列")
    void sitterEndpoints() throws Exception {
        UUID s = newSitter("VERIFIED");
        sp1(sitterToken(s)).andExpect(status().isOk());
        sp2(sitterToken(s), standardProfile()).andExpect(status().isOk());
        sp3(sitterToken(s), PNG, "image/png", "a.png").andExpect(status().isOk());
        sp4(sitterToken(s), "PUBLIC").andExpect(status().isOk());
        List<Object[]> eps = List.of(new Object[]{HttpMethod.GET, SP}, new Object[]{HttpMethod.PUT, SP},
                new Object[]{HttpMethod.POST, SP + "/avatar"}, new Object[]{HttpMethod.PUT, SP + "/visibility"});
        for (Object[] ep : eps) {
            HttpMethod m = (HttpMethod) ep[0];
            String url = (String) ep[1];
            for (String token : List.of(ownerToken(), adminToken())) {
                MvcResult r = mvc.perform(req(m, url, token)).andReturn();
                assertThat(r.getResponse().getStatus()).as(m + " " + url).isEqualTo(403);
                assertThat(r.getResponse().getContentAsString()).contains("ROLE_MISMATCH");
            }
            assertThat(code(m, url, null)).as(m + " " + url).isEqualTo(401);
        }
        UUID noProfile = fx.user("np-" + UUID.randomUUID() + "@test.com", "SITTER");
        sp1(sitterToken(noProfile)).andExpect(status().isNotFound());
        sp2(sitterToken(noProfile), standardProfile()).andExpect(status().isNotFound());
        sp3(sitterToken(noProfile), PNG, "image/png", "a.png").andExpect(status().isNotFound());
        sp4(sitterToken(noProfile), "HIDDEN").andExpect(status().isNotFound());
        assertThat(visibility(noProfile)).isNull();
    }

    @Test
    @DisplayName("PRD-018 AC-3.7 SK1–SK3：ADMIN 2xx；SITTER / OWNER 403；匿名 401；SP5 匿名 200；SP6 需登入（任一角色）")
    void adminEndpoints() throws Exception {
        String kw = "/api/admin/forbidden-keywords";
        UUID id = UUID.randomUUID();
        for (String token : List.of(sitterToken(), ownerToken())) {
            assertThat(code(HttpMethod.GET, kw, token)).isEqualTo(403);
            assertThat(code(HttpMethod.POST, kw, token)).isEqualTo(403);
            assertThat(code(HttpMethod.DELETE, kw + "/" + id, token)).isEqualTo(403);
        }
        assertThat(code(HttpMethod.GET, kw, null)).isEqualTo(401);
        assertThat(code(HttpMethod.POST, kw, null)).isEqualTo(401);
        assertThat(code(HttpMethod.DELETE, kw + "/" + id, null)).isEqualTo(401);
        assertThat(code(HttpMethod.GET, kw, adminToken())).isEqualTo(200);
        assertThat(code(HttpMethod.DELETE, kw + "/" + id, adminToken())).isEqualTo(404);
        mvc.perform(getAs("/api/sitters/{s}/profile", null, sitter)).andExpect(status().isOk());
        mvc.perform(getAs("/api/service-areas", null)).andExpect(status().isUnauthorized());
        for (String token : List.of(sitterToken(), ownerToken(), adminToken())) {
            mvc.perform(getAs("/api/service-areas", token)).andExpect(status().isOk());
        }
    }

    @Test
    @DisplayName("GLOBAL §3.4 身分取自 token：SP2 body 帶他人 sitterId 只改自己")
    void bodySitterIdIgnored() throws Exception {
        UUID a = newSitter("VERIFIED");
        UUID b = newSitter("VERIFIED");
        sp2(sitterToken(b), standardProfile()).andExpect(status().isOk());
        var body = profile("我是A", null, List.of(), List.of());
        body.put("sitterId", b.toString());
        sp2(sitterToken(a), body).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT display_name FROM sitter_public_profiles WHERE sitter_id = ?", String.class, b)).isEqualTo("小明保母");
        assertThat(jdbc.queryForObject("SELECT display_name FROM sitter_public_profiles WHERE sitter_id = ?", String.class, a)).isEqualTo("我是A");
    }
}
