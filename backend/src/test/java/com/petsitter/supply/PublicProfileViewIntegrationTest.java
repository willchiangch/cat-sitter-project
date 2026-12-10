package com.petsitter.supply;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-SUPPLY PublicProfileViewIntegrationTest（SP5）")
class PublicProfileViewIntegrationTest extends SupplyIntegrationTestBase {

    private JsonNode sp5(UUID s, String token) throws Exception {
        String raw = mvc.perform(getAs("/api/sitters/{s}/profile", token, s)).andExpect(status().isOk()).andReturn().getResponse()
                .getContentAsString();
        assertThat(raw).doesNotContain("isOpen").doesNotContain("gated").doesNotContain("kycStatus").doesNotContain("suspended")
                .doesNotContain("\"visibility\"");
        return json.readTree(raw);
    }

    private String e31(UUID s, String token) throws Exception {
        return body(mvc.perform(getAs("/api/sitters/{s}/booking-context", token, s)).andExpect(status().isOk())).get("bookability").asString();
    }

    private List<String> keys(JsonNode n) {
        List<String> out = new ArrayList<>();
        n.propertyNames().forEach(out::add);
        return out;
    }

    private void savePublic(UUID s) throws Exception {
        sp2(sitterToken(s), standardProfile()).andExpect(status().isOk());
        sp4(sitterToken(s), "PUBLIC").andExpect(status().isOk());
    }

    @Test
    @DisplayName("PRD-018 AC-2.1 BOOKABLE / PAUSED 回完整檔案（五欄）；AC-2.2 NOT_VERIFIED 只回 sitterId、bookability")
    void fullAndLimited() throws Exception {
        UUID s = newSitter("VERIFIED");
        tier(s, "PRO");
        savePublic(s);
        JsonNode full = sp5(s, null);
        assertThat(full.get("bookability").asString()).isEqualTo("BOOKABLE");
        assertThat(full.get("displayName").asString()).isEqualTo("小明保母");
        assertThat(full.get("tags").size()).isEqualTo(2);
        assertThat(full.get("serviceAreas").get(0).get("city").asString()).isEqualTo("臺北市");
        fx.kyc(s, "SUSPENDED");
        JsonNode paused = sp5(s, ownerToken());
        assertThat(paused.get("bookability").asString()).isEqualTo("PAUSED");
        assertThat(paused.get("displayName").asString()).isEqualTo("小明保母");
        fx.kyc(s, "PENDING_REVIEW");
        JsonNode nv = sp5(s, null);
        assertThat(keys(nv)).containsExactlyInAnyOrder("sitterId", "bookability");
        assertThat(nv.get("bookability").asString()).isEqualTo("NOT_VERIFIED");
    }

    @Test
    @DisplayName("PRD-018 AC-2.3 UNAVAILABLE 三成因（隱藏、全域黑名單、白名單外）回應逐鍵相同（排除 sitterId）；BASIC 降級黑名單失效、PRO 白名單失效")
    void unavailableCauses() throws Exception {
        UUID hidden = newSitter("VERIFIED");
        tier(hidden, "PRO");
        sp2(sitterToken(hidden), standardProfile()).andExpect(status().isOk());
        UUID black = newSitter("VERIFIED");
        tier(black, "PRO");
        savePublic(black);
        jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, target_user_id) VALUES (?, ?, 'BLACK', 'GLOBAL', ?)",
                UUID.randomUUID(), black, owner);
        UUID white = newSitter("VERIFIED");
        tier(white, "ULTIMATE");
        savePublic(white);
        jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, target_user_id) VALUES (?, ?, 'WHITE', 'GLOBAL', ?)",
                UUID.randomUUID(), white, stranger);
        JsonNode a = sp5(hidden, ownerToken());
        JsonNode b = sp5(black, ownerToken());
        JsonNode c = sp5(white, ownerToken());
        for (JsonNode n : List.of(a, b, c)) {
            assertThat(keys(n)).containsExactlyInAnyOrder("sitterId", "bookability");
            assertThat(n.get("bookability").asString()).isEqualTo("UNAVAILABLE");
        }
        tier(black, "BASIC");
        assertThat(sp5(black, ownerToken()).get("bookability").asString()).isEqualTo("BOOKABLE");
        tier(white, "PRO");
        assertThat(sp5(white, ownerToken()).get("bookability").asString()).isEqualTo("BOOKABLE");
    }

    @Test
    @DisplayName("PRD-018 AC-2.4 本人預覽：token 為本人即 SELF（不論 currentRole；隱藏、未儲存也回完整空檔案）；query viewerId 被忽略")
    void selfPreview() throws Exception {
        UUID s = newSitter(null);
        JsonNode empty = sp5(s, sitterToken(s));
        assertThat(empty.get("bookability").asString()).isEqualTo("SELF");
        assertThat(empty.get("tags").size()).isZero();
        assertThat(empty.has("displayName")).isFalse();
        sp2(sitterToken(s), standardProfile()).andExpect(status().isOk());
        assertThat(sp5(s, bearer(s, "OWNER")).get("displayName").asString()).isEqualTo("小明保母");
        JsonNode viaQuery = body(mvc.perform(getAs("/api/sitters/{s}/profile?viewerId={v}", null, s, s)).andExpect(status().isOk()));
        assertThat(viaQuery.get("bookability").asString()).isEqualTo("NOT_VERIFIED");
    }

    @Test
    @DisplayName("PRD-018 AC-2.5 404：不存在、已註銷、只有 OWNER profile")
    void notFound() throws Exception {
        mvc.perform(getAs("/api/sitters/{s}/profile", null, UUID.randomUUID())).andExpect(status().isNotFound());
        UUID closed = newSitter("VERIFIED");
        jdbc.update("UPDATE users SET is_deleted = true WHERE id = ?", closed);
        mvc.perform(getAs("/api/sitters/{s}/profile", null, closed)).andExpect(status().isNotFound());
        mvc.perform(getAs("/api/sitters/{s}/profile", ownerToken(), owner)).andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("PRD-018 AC-2.6 與 E31 一致：五組資料同一呼叫者同時刻 SP5 與 E31 的 bookability 相同")
    void consistentWithE31() throws Exception {
        UUID bookable = newSitter("VERIFIED");
        tier(bookable, "PRO");
        savePublic(bookable);
        UUID paused = newSitter("SUSPENDED");
        tier(paused, "PRO");
        jdbc.update("INSERT INTO sitter_public_profiles (id, sitter_id, display_name, visibility) VALUES (?, ?, 'p', 'PUBLIC')", UUID.randomUUID(), paused);
        UUID nv = newSitter("REJECTED");
        UUID hidden = newSitter("VERIFIED");
        tier(hidden, "PRO");
        for (UUID s : List.of(bookable, paused, nv, hidden, sitter)) {
            for (String token : java.util.Arrays.asList(null, ownerToken(), sitterToken(s))) {
                assertThat(sp5(s, token).get("bookability").asString()).as(s + " " + token).isEqualTo(e31(s, token));
            }
        }
    }
}
