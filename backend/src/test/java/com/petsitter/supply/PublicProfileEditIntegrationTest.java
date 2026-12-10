package com.petsitter.supply;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-SUPPLY PublicProfileEditIntegrationTest（SP1 / SP2 / SP4）")
class PublicProfileEditIntegrationTest extends SupplyIntegrationTestBase {

    private List<String> tagsOf(UUID s) {
        return jdbc.queryForList("SELECT t.tag FROM sitter_profile_tags t JOIN sitter_public_profiles p ON p.id = t.profile_id "
                + "WHERE p.sitter_id = ? ORDER BY t.sort_order", String.class, s);
    }

    @Test
    @DisplayName("PRD-018 AC-1.1 整筆覆寫：SP2 回應 = SP1；再存一次標籤 / 區域整組取代；body 多帶他人 sitterId / visibility / avatarUrl / version 只改自己且不影響")
    void overwrite() throws Exception {
        UUID s = newSitter("VERIFIED");
        JsonNode saved = body(sp2(sitterToken(s), standardProfile()).andExpect(status().isOk()));
        JsonNode read = body(sp1(sitterToken(s)).andExpect(status().isOk()));
        assertThat(read).isEqualTo(saved);
        assertThat(read.get("displayName").asString()).isEqualTo("小明保母");
        assertThat(read.get("visibility").asString()).isEqualTo("HIDDEN");
        Map<String, Object> second = profile("小明", null, List.of("新標籤"), List.of(area("臺中市", "西屯區")));
        second.put("sitterId", sitter.toString());
        second.put("visibility", "PUBLIC");
        second.put("avatarUrl", "https://evil.example/x.png");
        second.put("version", 99);
        JsonNode r2 = body(sp2(sitterToken(s), second).andExpect(status().isOk()));
        assertThat(r2.get("tags").size()).isEqualTo(1);
        assertThat(r2.get("serviceAreas").get(0).get("city").asString()).isEqualTo("臺中市");
        assertThat(r2.has("bio")).isFalse();
        assertThat(r2.get("visibility").asString()).isEqualTo("HIDDEN");
        assertThat(r2.has("avatarUrl")).isFalse();
        assertThat(tagsOf(s)).containsExactly("新標籤");
        assertThat(jdbc.queryForObject("SELECT display_name FROM sitter_public_profiles WHERE sitter_id = ?", String.class, sitter))
                .isNotEqualTo("小明");
    }

    @Test
    @DisplayName("PRD-018 AC-1.1 / BR-5 缺鍵與 null 分開：displayName 缺 / null、bio 缺、tags null、serviceAreas 缺 → 400；bio null / \"\" / 空白 → 存 NULL")
    void missingVsNull() throws Exception {
        UUID s = newSitter("VERIFIED");
        Map<String, Object> m = new HashMap<>(standardProfile());
        m.remove("displayName");
        sp2(sitterToken(s), m).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("displayName"));
        m = new HashMap<>(standardProfile());
        m.put("displayName", null);
        sp2(sitterToken(s), m).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("displayName"));
        m = new HashMap<>(standardProfile());
        m.remove("bio");
        sp2(sitterToken(s), m).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("bio"));
        m = new HashMap<>(standardProfile());
        m.put("tags", null);
        sp2(sitterToken(s), m).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("tags"));
        m = new HashMap<>(standardProfile());
        m.remove("serviceAreas");
        sp2(sitterToken(s), m).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("serviceAreas"));
        for (Object bio : Arrays.asList(null, "", "  　 ")) {
            m = new HashMap<>(standardProfile());
            m.put("bio", bio);
            sp2(sitterToken(s), m).andExpect(status().isOk()).andExpect(jsonPath("$.bio").doesNotExist());
            assertThat(jdbc.queryForObject("SELECT bio FROM sitter_public_profiles WHERE sitter_id = ?", String.class, s)).isNull();
        }
    }

    @Test
    @DisplayName("PRD-018 AC-1.2 上限邊界：名稱 20 / 21、自介 1000 / 1001、標籤 10 / 11 個（去重前計數）、標籤 10 / 11 字（index）、區域 30 / 31；去重保留第一個；「台北市」別名 → 400 index")
    void limits() throws Exception {
        UUID s = newSitter("VERIFIED");
        String t = sitterToken(s);
        sp2(t, profile("名".repeat(20), null, List.of(), List.of())).andExpect(status().isOk());
        sp2(t, profile("名".repeat(21), null, List.of(), List.of())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("displayName")).andExpect(jsonPath("$.payload.max").value(20));
        sp2(t, profile("  　  ", null, List.of(), List.of())).andExpect(status().isBadRequest());
        sp2(t, profile("n", "字".repeat(1000), List.of(), List.of())).andExpect(status().isOk());
        sp2(t, profile("n", "字".repeat(1001), List.of(), List.of())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.max").value(1000));
        List<String> ten = new ArrayList<>();
        for (int i = 0; i < 10; i++) {
            ten.add("t" + i);
        }
        sp2(t, profile("n", null, ten, List.of())).andExpect(status().isOk());
        List<String> eleven = new ArrayList<>(ten);
        eleven.add("t0");
        sp2(t, profile("n", null, eleven, List.of())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("tags")).andExpect(jsonPath("$.payload.max").value(10));
        sp2(t, profile("n", null, List.of("ok", "一二三四五六七八九十十"), List.of())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.index").value(1)).andExpect(jsonPath("$.payload.max").value(10));
        sp2(t, profile("n", null, List.of("ok", "  "), List.of())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.index").value(1));
        sp2(t, profile("n", null, List.of(), areas(30))).andExpect(status().isOk());
        sp2(t, profile("n", null, List.of(), areas(31))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("serviceAreas")).andExpect(jsonPath("$.payload.max").value(30));
        sp2(t, profile("n", null, List.of(), List.of(area("臺北市", "大安區"), area("台北市", "大安區")))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("serviceAreas")).andExpect(jsonPath("$.payload.index").value(1));
        sp2(t, profile("n", null, List.of(), List.of(area("臺北市", "東區")))).andExpect(status().isBadRequest());
        JsonNode r = body(sp2(t, profile("n", null, List.of("Cat", "cat", "ＣＡＴ", "老貓 照護", "老貓照護", "C++", "C"),
                List.of(area("臺北市", "中正區"), area("基隆市", "中正區"), area("臺北市", "中正區")))).andExpect(status().isOk()));
        assertThat(r.get("tags").toString()).isEqualTo("[\"Cat\",\"老貓 照護\",\"C++\",\"C\"]");
        assertThat(r.get("serviceAreas").size()).isEqualTo(2);
        assertThat(r.get("serviceAreas").get(1).get("city").asString()).isEqualTo("基隆市");
    }

    @Test
    @DisplayName("PRD-018 AC-1.5 鎖定與停權：SP2 / SP3 / SP4（含相同值）→ 403 SUBSCRIPTION_LOCKED、資料不變、未寫 GCS；SP1 照常 200；KYC PENDING_REVIEW 可編輯")
    void lockedAndSuspended() throws Exception {
        for (String mode : List.of("LOCKED", "SUSPENDED")) {
            UUID s = newSitter("VERIFIED");
            tier(s, "PRO");
            sp2(sitterToken(s), standardProfile()).andExpect(status().isOk());
            if ("LOCKED".equals(mode)) {
                lockSubscription(s);
            } else {
                fx.kyc(s, "SUSPENDED");
            }
            sp2(sitterToken(s), profile("改名", null, List.of(), List.of())).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("SUBSCRIPTION_LOCKED"));
            sp3(sitterToken(s), PNG, "image/png", "a.png").andExpect(status().isForbidden());
            sp4(sitterToken(s), "PUBLIC").andExpect(status().isForbidden());
            sp4(sitterToken(s), "HIDDEN").andExpect(status().isForbidden());
            sp1(sitterToken(s)).andExpect(status().isOk()).andExpect(jsonPath("$.displayName").value("小明保母"));
            assertThat(visibility(s)).isEqualTo("HIDDEN");
        }
        assertThat(publicStorage.putCalls.get()).isZero();
        UUID pending = newSitter("PENDING_REVIEW");
        sp2(sitterToken(pending), standardProfile()).andExpect(status().isOk());
    }

    @Test
    @DisplayName("PRD-018 AC-1.7 預設隱藏與切換：新保母 SP1 HIDDEN 且不建列；名稱未儲存切 PUBLIC → 422 PROFILE_INCOMPLETE（不留列）；存名稱後 PUBLIC 200、相同值 200；隱藏中真打 E6 報價成功")
    void defaultHiddenAndToggle() throws Exception {
        UUID s = newSitter("VERIFIED");
        sp1(sitterToken(s)).andExpect(status().isOk()).andExpect(jsonPath("$.visibility").value("HIDDEN"))
                .andExpect(jsonPath("$.tags").isArray()).andExpect(jsonPath("$.displayName").doesNotExist());
        assertThat(visibility(s)).isNull();
        sp4(sitterToken(s), "PUBLIC").andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("PROFILE_INCOMPLETE")).andExpect(jsonPath("$.payload.field").value("displayName"));
        assertThat(visibility(s)).isNull();
        sp4(sitterToken(s), "OPEN").andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("visibility"));
        sp4(sitterToken(s), null).andExpect(status().isBadRequest());
        sp2(sitterToken(s), standardProfile()).andExpect(status().isOk());
        sp4(sitterToken(s), "PUBLIC").andExpect(status().isOk()).andExpect(jsonPath("$.visibility").value("PUBLIC"));
        sp4(sitterToken(s), "PUBLIC").andExpect(status().isOk());
        sp4(sitterToken(s), "HIDDEN").andExpect(status().isOk()).andExpect(jsonPath("$.visibility").value("HIDDEN"));

        // 隱藏不影響 E6 報價（E6 不讀公開狀態）
        UUID orderId = book(today().plusDays(3));
        fx.visible(sitter, false);
        quote(orderId);
        assertThat(orderStatus(orderId)).isEqualTo("PENDING_PAYMENT");
    }

    @Test
    @DisplayName("PRD-018 §6.1 判斷順序：404 先於 400、400 先於 422、422 先於 403")
    void decisionOrder() throws Exception {
        addKeyword("皮下");
        UUID noProfile = fx.user("np-" + UUID.randomUUID() + "@test.com", "SITTER");
        sp2(sitterToken(noProfile), "{}").andExpect(status().isNotFound());
        assertThat(visibility(noProfile)).isNull();
        UUID s = newSitter("VERIFIED");
        sp2(sitterToken(s), profile("皮下", null, List.of("x".repeat(11)), List.of())).andExpect(status().isBadRequest());
        lockSubscription(s);
        sp2(sitterToken(s), profile("皮下", null, List.of(), List.of())).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("PROFILE_FORBIDDEN_KEYWORD"));
        sp2(sitterToken(s), profile("ok", null, List.of(), List.of())).andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("PRD-018 EX-13 併發：兩條執行緒同時 SP2 不同標籤組 → 最終標籤恰為其中一組（不混合），無 500")
    void concurrentSaves() throws Exception {
        UUID s = newSitter("VERIFIED");
        sp2(sitterToken(s), standardProfile()).andExpect(status().isOk());
        List<String> a = List.of("甲1", "甲2", "甲3");
        List<String> b = List.of("乙1", "乙2");
        int[] codes = race(() -> sp2(sitterToken(s), profile("A", null, a, List.of())),
                () -> sp2(sitterToken(s), profile("B", null, b, List.of())));
        assertThat(codes).doesNotContain(500);
        assertThat(tagsOf(s)).satisfiesAnyOf(t -> assertThat(t).isEqualTo(a), t -> assertThat(t).isEqualTo(b));
    }
}
