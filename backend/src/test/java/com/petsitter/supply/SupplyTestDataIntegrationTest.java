package com.petsitter.supply;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-SUPPLY SupplyTestDataIntegrationTest（§10.2 ST1 / ST2 / provision / sitter-setup / cleanup）")
class SupplyTestDataIntegrationTest extends SupplyIntegrationTestBase {

    private ResultActions internal(String path, Object body) throws Exception {
        return mvc.perform(post("/api/internal/test-data/" + path).header("X-Internal-Secret", SECRET)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    private UUID provision(String displayName) throws Exception {
        Map<String, Object> b = new HashMap<>(Map.of("email", "sup-" + UUID.randomUUID() + "@e2e-journey.test", "password", "Passw0rd!",
                "roles", List.of("SITTER")));
        if (displayName != null) {
            b.put("displayName", displayName);
        }
        return UUID.fromString(body(internal("provision-account", b).andExpect(status().isCreated())).get("userId").asString());
    }

    @Test
    @DisplayName("SD-SUPPLY §10.2 provision-account 不建公開檔案列、不建 kyc_standings；sitter-setup.profileVisible=true 以帳號名稱 / publicDisplayName / 「測試保母」補名稱")
    void provisionAndSetup() throws Exception {
        UUID a = provision("小明");
        assertThat(visibility(a)).isNull();
        assertThat(count("SELECT count(*) FROM kyc_standings WHERE sitter_id = ?", a)).isZero();
        internal("sitter-setup", Map.of("userId", a.toString(), "profileVisible", true)).andExpect(status().isOk());
        assertThat(jdbc.queryForMap("SELECT display_name, visibility FROM sitter_public_profiles WHERE sitter_id = ?", a))
                .containsEntry("display_name", "小明").containsEntry("visibility", "PUBLIC");
        UUID b = provision("帳號名");
        internal("sitter-setup", Map.of("userId", b.toString(), "publicDisplayName", "公開名", "profileVisible", true)).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT display_name FROM sitter_public_profiles WHERE sitter_id = ?", String.class, b)).isEqualTo("公開名");
        UUID c = provision(null);
        internal("sitter-setup", Map.of("userId", c.toString(), "profileVisible", true)).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT display_name FROM sitter_public_profiles WHERE sitter_id = ?", String.class, c)).isEqualTo("測試保母");
        internal("sitter-setup", Map.of("userId", c.toString(), "profileVisible", false)).andExpect(status().isOk());
        assertThat(visibility(c)).isEqualTo("HIDDEN");
        internal("sitter-setup", Map.of("userId", c.toString(), "kycStatus", "BOGUS")).andExpect(status().isBadRequest());
        internal("sitter-setup", Map.of("userId", c.toString(), "suspended", true, "kycStatus", "PENDING_REVIEW")).andExpect(status().isOk());
        assertThat(jdbc.queryForMap("SELECT kyc_status, suspend_reason FROM kyc_standings WHERE sitter_id = ?", c))
                .containsEntry("kyc_status", "SUSPENDED").containsEntry("suspend_reason", "E2E 測試停權");
        internal("sitter-setup", Map.of("userId", c.toString(), "suspended", false)).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT kyc_status FROM kyc_standings WHERE sitter_id = ?", String.class, c)).isEqualTo("VERIFIED");
    }

    @Test
    @DisplayName("SD-SUPPLY ST1 / ST2 只對測試帳號：ST1 列出 avatars/{sitterId}/ 全部物件；ST2 依詞 id 回稽核；非測試帳號 → 404")
    void st1st2() throws Exception {
        UUID t = testSitter("VERIFIED");
        sp3(sitterToken(t), JPEG, "image/jpeg", "a.jpg").andExpect(status().isOk());
        JsonNode st1 = body(mvc.perform(get("/api/internal/test-data/sitters/{s}/avatar-objects", t).header("X-Internal-Secret", SECRET))
                .andExpect(status().isOk()));
        assertThat(st1.get("objects").size()).isEqualTo(1);
        assertThat(st1.get("objects").get(0).get("contentType").asString()).isEqualTo("image/jpeg");
        assertThat(st1.get("objects").get(0).get("sizeBytes").asInt()).isEqualTo(JPEG.length);
        mvc.perform(get("/api/internal/test-data/sitters/{s}/avatar-objects", newSitter("VERIFIED")).header("X-Internal-Secret", SECRET))
                .andExpect(status().isNotFound());
        UUID testAdmin = fx.user("adm-" + UUID.randomUUID() + "@e2e-journey.test", "ADMIN");
        JsonNode kw = body(mvc.perform(postJson("/api/admin/forbidden-keywords", bearer(testAdmin, "ADMIN"), null, Map.of("keyword", "測試詞")))
                .andExpect(status().isCreated()));
        String id = kw.get("keywordId").asString();
        JsonNode st2 = body(mvc.perform(get("/api/internal/test-data/forbidden-keywords/{k}/audits", id).header("X-Internal-Secret", SECRET))
                .andExpect(status().isOk()));
        assertThat(st2.get("audits").get(0).get("action").asString()).isEqualTo("FORBIDDEN_KEYWORD_ADDED");
        assertThat(st2.get("audits").get(0).get("operatorUserId").asString()).isEqualTo(testAdmin.toString());
        JsonNode real = body(mvc.perform(postJson("/api/admin/forbidden-keywords", adminToken(), null, Map.of("keyword", "正式詞")))
                .andExpect(status().isCreated()));
        mvc.perform(get("/api/internal/test-data/forbidden-keywords/{k}/audits", real.get("keywordId").asString()).header("X-Internal-Secret", SECRET))
                .andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("SD-SUPPLY §10.2 cleanup：測試保母的公開檔案 / 標籤 / 區域與 avatars/{sitterId}/ 整個前綴、測試 ADMIN 的敏感詞與稽核清除；非測試資料保留")
    void cleanup() throws Exception {
        UUID t = testSitter("VERIFIED");
        sp2(sitterToken(t), standardProfile()).andExpect(status().isOk());
        sp3(sitterToken(t), JPEG, "image/jpeg", "a.jpg").andExpect(status().isOk());
        publicStorage.put("avatars/" + t + "/orphan.jpg", JPEG, "image/jpeg");
        UUID testAdmin = fx.user("adm-" + UUID.randomUUID() + "@e2e-journey.test", "ADMIN");
        mvc.perform(postJson("/api/admin/forbidden-keywords", bearer(testAdmin, "ADMIN"), null, Map.of("keyword", "測試詞"))).andExpect(status().isCreated());
        mvc.perform(postJson("/api/admin/forbidden-keywords", adminToken(), null, Map.of("keyword", "正式詞"))).andExpect(status().isCreated());
        UUID real = newSitter("VERIFIED");
        sp2(sitterToken(real), standardProfile()).andExpect(status().isOk());
        mvc.perform(post("/api/internal/cron/test-data/cleanup-e2e-journeys").header("X-Internal-Secret", SECRET)).andExpect(status().isOk());
        assertThat(visibility(t)).isNull();
        assertThat(publicStorage.keys("avatars/" + t + "/")).isEmpty();
        assertThat(count("SELECT count(*) FROM forbidden_keywords WHERE keyword = '測試詞'")).isZero();
        assertThat(count("SELECT count(*) FROM forbidden_keyword_audits WHERE keyword = '測試詞'")).isZero();
        assertThat(count("SELECT count(*) FROM forbidden_keywords WHERE keyword = '正式詞'")).isEqualTo(1);
        assertThat(visibility(real)).isEqualTo("HIDDEN");
        assertThat(count("SELECT count(*) FROM sitter_profile_tags t JOIN sitter_public_profiles p ON p.id = t.profile_id WHERE p.sitter_id = ?", real))
                .isEqualTo(2);
        assertThat(count("SELECT count(*) FROM users WHERE id IN (?, ?)", t, testAdmin)).isZero();
    }
}
