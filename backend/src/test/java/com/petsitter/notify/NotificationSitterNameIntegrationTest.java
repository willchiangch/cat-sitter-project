package com.petsitter.notify;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * SD-NOTIFY §7.3 通知標題 / 內文的保母名稱依 SD-SUPPLY DN-1（{@code UserDisplayQuery.sitterDisplayNames}；使用者 2026-12-16 改決定）：
 * 過渡事件 {@code TRUST_CIRCLE_INVITED}、{@code TRUST_CIRCLE_ACCEPTED}、{@code REFERRAL_RECOMMENDED}、{@code REFERRAL_RECEIVED}
 * 經真 API 觸發，以 NA2（收件者 token）與 NT1（{@code X-Internal-Secret}）兩條路徑斷言 title / content。
 */
@DisplayName("SD-NOTIFY NotificationSitterNameIntegrationTest")
class NotificationSitterNameIntegrationTest extends NotifyIntegrationTestBase {

    /** 測試帳號保母（NT1 需要）；{@code publicName} null → 公開檔案 HIDDEN 且無名稱；{@code hidden} → 有名稱但 HIDDEN。 */
    private UUID sitterNamed(String fullName, String publicName, boolean hidden) {
        UUID s = testSitter("VERIFIED");
        jdbc.update("UPDATE users SET full_name = ? WHERE id = ?", fullName, s);
        jdbc.update("""
                INSERT INTO sitter_public_profiles (id, sitter_id, display_name, visibility) VALUES (?, ?, ?, ?)
                ON CONFLICT (sitter_id) DO UPDATE SET display_name = EXCLUDED.display_name, visibility = EXCLUDED.visibility""",
                UUID.randomUUID(), s, publicName, publicName == null || hidden ? "HIDDEN" : "PUBLIC");
        return s;
    }

    private UUID testOwner() {
        UUID o = fx.user("own-" + UUID.randomUUID() + "@test.com", "OWNER");
        jdbc.update("UPDATE users SET email = ?, full_name = '飼主小王' WHERE id = ?", "own-" + o + "@e2e-journey.test", o);
        return o;
    }

    /** NA2 與 NT1 都取該則通知的 title + content；兩邊必須一致，回傳 NA2 的。 */
    private String texts(UUID recipient, String role, UUID subject, String type) throws Exception {
        JsonNode na2 = body(mvc.perform(getAs("/api/notifications/groups/{s}/items", bearer(recipient, role), subject))
                .andExpect(status().isOk()));
        StringBuilder a = new StringBuilder();
        for (JsonNode n : na2.get("content")) {
            a.append(n.get("title").asString()).append('|').append(n.get("content").asString()).append('\n');
        }
        JsonNode nt1 = body(mvc.perform(getAs("/api/internal/test-data/notifications?recipientUserId=" + recipient
                + "&recipientRole=" + role + "&type=" + type, null).header("X-Internal-Secret", SECRET)).andExpect(status().isOk()));
        assertThat(nt1.get("content")).hasSize(1);
        String b = nt1.get("content").get(0).get("title").asString() + "|" + nt1.get("content").get(0).get("content").asString();
        assertThat(a.toString()).contains(b);
        return a.toString();
    }

    private void invite(UUID from, UUID to) throws Exception {
        mvc.perform(post("/api/sitter/trust-circle/requests/{t}", to).header("Authorization", bearer(from, "SITTER")))
                .andExpect(status().isOk());
    }

    private void accept(UUID from, UUID to) throws Exception {
        UUID rel = jdbc.queryForObject("SELECT id FROM trust_relationships WHERE requester_id = ? AND target_id = ?", UUID.class, from, to);
        mvc.perform(postJson("/api/sitter/trust-circle/requests/{r}/respond", bearer(to, "SITTER"), null, Map.of("accept", true), rel))
                .andExpect(status().isOk());
    }

    @Test
    @DisplayName("SD-NOTIFY §7.3 TRUST_CIRCLE_INVITED / ACCEPTED：邀請人與同意人名稱公開名稱優先於帳號顯示名稱（DN-1），NA2 / NT1 一致")
    void trustCircleUsesPublicNames() throws Exception {
        UUID a = sitterNamed("王美花", "小花姐姐", false);
        UUID b = sitterNamed("林大明", "大明哥", false);
        invite(a, b);
        assertThat(texts(b, "SITTER", a, "TRUST_CIRCLE_INVITED")).contains("小花姐姐 邀請您加入信任圈").doesNotContain("王美花");
        accept(a, b);
        assertThat(texts(a, "SITTER", b, "TRUST_CIRCLE_ACCEPTED")).contains("大明哥 同意加入您的信任圈").doesNotContain("林大明");
    }

    @Test
    @DisplayName("SD-NOTIFY §7.3 TRUST_CIRCLE_INVITED / ACCEPTED 名稱依 DN-1：HIDDEN 公開名稱仍顯示；無公開名稱 → 帳號顯示名稱；兩者皆空 →「保母」")
    void trustCircleFollowsDn1() throws Exception {
        UUID hidden = sitterNamed("張隱藏", "隱藏的名字", true);
        UUID accountOnly = sitterNamed("李無名", null, false);
        UUID neither = sitterNamed("　 ", null, false);
        invite(hidden, accountOnly);
        assertThat(texts(accountOnly, "SITTER", hidden, "TRUST_CIRCLE_INVITED")).contains("|隱藏的名字 邀請您加入信任圈")
                .doesNotContain("張隱藏");
        accept(hidden, accountOnly);
        assertThat(texts(hidden, "SITTER", accountOnly, "TRUST_CIRCLE_ACCEPTED")).contains("|李無名 同意加入您的信任圈");
        invite(neither, hidden);
        assertThat(texts(hidden, "SITTER", neither, "TRUST_CIRCLE_INVITED")).contains("|保母邀請您加入信任圈");
    }

    @Test
    @DisplayName("SD-NOTIFY §7.3 REFERRAL_RECOMMENDED / REFERRAL_RECEIVED 名稱依 DN-1：推薦人公開名稱優先於帳號名稱；被推薦保母無公開名稱 → 帳號顯示名稱")
    void referralFollowsDn1() throws Exception {
        UUID a = sitterNamed("王美花", "小花姐姐", false);
        UUID b = sitterNamed("林大明", "大明哥", false);
        UUID h = sitterNamed("張無公開", null, false);
        invite(a, b);
        accept(a, b);
        invite(h, a);
        accept(h, a);
        UUID o = testOwner();
        UUID declined = fx.declinedOrder(o, a); // SD-TRUST §2.6.1 P10-0：必帶已婉拒訂單 orderId，飼主取自訂單
        mvc.perform(postJson("/api/sitter/trust-circle/referrals", bearer(a, "SITTER"), null,
                Map.of("orderId", declined.toString(), "recommendedSitterIds", List.of(b.toString(), h.toString()), "message", "很細心")))
                .andExpect(status().isOk());

        JsonNode na2 = body(mvc.perform(getAs("/api/notifications/groups/{s}/items", bearer(o, "OWNER"), a)).andExpect(status().isOk()));
        assertThat(na2.toString()).contains("小花姐姐 推薦保母 大明哥：很細心", "小花姐姐 推薦保母 張無公開：很細心")
                .doesNotContain("王美花", "林大明");
        JsonNode nt1 = body(mvc.perform(getAs("/api/internal/test-data/notifications?recipientUserId=" + o
                + "&recipientRole=OWNER&type=REFERRAL_RECOMMENDED", null).header("X-Internal-Secret", SECRET)).andExpect(status().isOk()));
        assertThat(nt1.get("content")).hasSize(2);
        assertThat(nt1.toString()).contains("大明哥", "張無公開").doesNotContain("王美花", "林大明");

        assertThat(texts(b, "SITTER", a, "REFERRAL_RECEIVED")).contains("小花姐姐 將飼主 飼主小王 轉介給您").doesNotContain("王美花");
        assertThat(texts(h, "SITTER", a, "REFERRAL_RECEIVED")).contains("小花姐姐 將飼主 飼主小王 轉介給您");
    }
}
