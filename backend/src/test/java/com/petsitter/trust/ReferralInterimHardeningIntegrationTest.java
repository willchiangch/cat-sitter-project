package com.petsitter.trust;

import com.petsitter.order.OrderIntegrationTestBase;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * SD-TRUST §2.6.1 P10-0（CQ-14 / CQ-19，PRD-010 BR-10 / BR-12）：已部署轉介 {@code ownerId} 通道暫時收緊。
 * 真 JWT + 真 filter chain（Testcontainers PostgreSQL），打 {@code POST /api/sitter/trust-circle/referrals} 與
 * {@code GET /api/sitter/trust-circle/referral-candidates?ownerId=}。預設世界：{@code sitter} 為轉介保母、{@code owner} 為飼主。
 */
@DisplayName("SD-TRUST §2.6.1 P10-0 ReferralInterimHardeningIntegrationTest")
class ReferralInterimHardeningIntegrationTest extends OrderIntegrationTestBase {

    private static final String REFERRALS = "/api/sitter/trust-circle/referrals";
    private static final String CANDIDATES = "/api/sitter/trust-circle/referral-candidates?ownerId={o}";

    /** 信任圈夥伴（VERIFIED、公開）。 */
    private UUID partner;
    /** 第二位夥伴（供去重 / 多位推薦）。 */
    private UUID partner2;

    @BeforeEach
    void world() {
        partner = fx.user("partner-" + UUID.randomUUID() + "@test.com", "SITTER");
        fx.profile(partner, "SITTER", "VERIFIED");
        partner2 = fx.user("partner2-" + UUID.randomUUID() + "@test.com", "SITTER");
        fx.profile(partner2, "SITTER", "VERIFIED");
        trust(sitter, partner);
        trust(partner2, sitter);
    }

    private void trust(UUID a, UUID b) {
        jdbc.update("INSERT INTO trust_relationships (id, requester_id, target_id, status) VALUES (?, ?, ?, 'ACCEPTED')",
                UUID.randomUUID(), a, b);
    }

    private ResultActions refer(String token, Map<String, Object> body) throws Exception {
        return mvc.perform(postJson(REFERRALS, token, null, body));
    }

    private Map<String, Object> body(UUID orderId, List<UUID> targets, String message) {
        Map<String, Object> m = new HashMap<>();
        if (orderId != null) {
            m.put("orderId", orderId.toString());
        }
        if (targets != null) {
            m.put("recommendedSitterIds", targets.stream().map(UUID::toString).toList());
        }
        if (message != null) {
            m.put("message", message);
        }
        return m;
    }

    private int referralRows() {
        return count("SELECT count(*) FROM referral_logs");
    }

    private int notificationRows() {
        return count("SELECT count(*) FROM notifications");
    }

    private int notificationsOf(UUID userId, String type) {
        return count("SELECT count(*) FROM notifications WHERE user_id = ? AND type = ?", userId, type);
    }

    private void blacklist(UUID sitterId, UUID clientId) {
        tier(sitterId, "PRO");
        jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, target_user_id) VALUES (?, ?, 'BLACK', 'GLOBAL', ?)",
                UUID.randomUUID(), sitterId, clientId);
    }

    // ------------------------------------------------------------------ POST /referrals

    @Test
    @DisplayName("PRD-010 BR-10 不帶 orderId、只帶 ownerId → 400 VALIDATION_FAILED field=orderId；referral_logs、notifications 皆 0 列新增")
    void ownerIdOnlyRejected() throws Exception {
        int n0 = notificationRows();
        Map<String, Object> b = body(null, List.of(partner), "推薦");
        b.put("ownerId", owner.toString());
        refer(sitterToken(), b).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.payload.field").value("orderId"));
        assertThat(referralRows()).isZero();
        assertThat(notificationRows()).isEqualTo(n0);
    }

    @Test
    @DisplayName("PRD-010 BR-12 message strip 後 200 code point → 200（含 U+3000 頭尾、emoji 以 code point 計）；201 → 400 field=message、payload max=200")
    void messageLength() throws Exception {
        String twoHundred = "貓".repeat(199) + "😺";
        refer(sitterToken(), body(fx.declinedOrder(owner, sitter), List.of(partner), "　 " + twoHundred + "　 "))
                .andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT message FROM referral_logs", String.class)).isEqualTo(twoHundred);

        int n0 = notificationRows();
        refer(sitterToken(), body(fx.declinedOrder(owner, sitter), List.of(partner), "　" + twoHundred + "喵　"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.payload.field").value("message"))
                .andExpect(jsonPath("$.payload.max").value(200));
        assertThat(referralRows()).isEqualTo(1);
        assertThat(notificationRows()).isEqualTo(n0);
    }

    @Test
    @DisplayName("PRD-010 BR-12 message 前後含空白 → referral_logs.message 與通知內容皆為 strip 後值；只有空白 → 存 NULL")
    void messageStoredStripped() throws Exception {
        UUID orderId = fx.declinedOrder(owner, sitter);
        refer(sitterToken(), body(orderId, List.of(partner), "  擅長照顧老貓　\n")).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT message FROM referral_logs WHERE order_id = ?", String.class, orderId))
                .isEqualTo("擅長照顧老貓");
        String content = jdbc.queryForObject("SELECT content FROM notifications WHERE user_id = ? AND type = 'REFERRAL_RECOMMENDED'",
                String.class, owner);
        assertThat(content).endsWith("：擅長照顧老貓");

        UUID blank = fx.declinedOrder(owner, sitter);
        refer(sitterToken(), body(blank, List.of(partner), " 　 ")).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT message FROM referral_logs WHERE order_id = ?", String.class, blank)).isNull();
        // 純空白 → 範本 {{#message}} 區段不輸出：內容 = 上一則去掉「：擅長照顧老貓」（同推薦人、同被推薦保母），不含「：」
        List<String> contents = jdbc.queryForList("SELECT content FROM notifications WHERE user_id = ? AND type = 'REFERRAL_RECOMMENDED'"
                + " AND content NOT LIKE '%擅長照顧老貓%'", String.class, owner);
        assertThat(contents).hasSize(1);
        assertThat(contents.get(0)).doesNotContain("：").isEqualTo(content.substring(0, content.length() - "：擅長照顧老貓".length()));
    }

    @Test
    @DisplayName("PRD-010 BR-10 帶 orderId 且 body 同時帶他人 ownerId → ownerId 忽略：通知收件者與 referral_logs.owner_id 為訂單 owner")
    void bodyOwnerIdIgnored() throws Exception {
        UUID orderId = fx.declinedOrder(owner, sitter);
        Map<String, Object> b = body(orderId, List.of(partner), "推薦");
        b.put("ownerId", stranger.toString());
        refer(sitterToken(), b).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("SUCCESS"));
        assertThat(jdbc.queryForObject("SELECT owner_id FROM referral_logs", UUID.class)).isEqualTo(owner);
        assertThat(notificationsOf(owner, "REFERRAL_RECOMMENDED")).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ?", stranger)).isZero();
    }

    @Test
    @DisplayName("PRD-010 BR-12 / CQ-19 同一 orderId 第二次送出 → 409 REFERRAL_ALREADY_SENT，referral_logs 與通知不增加")
    void secondReferralRejected() throws Exception {
        UUID orderId = fx.declinedOrder(owner, sitter);
        refer(sitterToken(), body(orderId, List.of(partner), "第一次")).andExpect(status().isOk());
        int rows = referralRows();
        int n = notificationRows();
        refer(sitterToken(), body(orderId, List.of(partner2), "第二次")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REFERRAL_ALREADY_SENT"));
        assertThat(referralRows()).isEqualTo(rows);
        assertThat(notificationRows()).isEqualTo(n);
    }

    @Test
    @DisplayName("SD-TRUST §2.6.1 recommendedSitterIds 含重複 id → 每位只寫 1 列 referral_logs、飼主與被推薦保母各 1 則通知")
    void duplicateTargetsDeduplicated() throws Exception {
        UUID orderId = fx.declinedOrder(owner, sitter);
        refer(sitterToken(), body(orderId, List.of(partner, partner, partner2, partner), "推薦")).andExpect(status().isOk());
        assertThat(count("SELECT count(*) FROM referral_logs WHERE recommended_sitter_id = ?", partner)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM referral_logs WHERE recommended_sitter_id = ?", partner2)).isEqualTo(1);
        assertThat(notificationsOf(owner, "REFERRAL_RECOMMENDED")).isEqualTo(2);
        assertThat(notificationsOf(partner, "REFERRAL_RECEIVED")).isEqualTo(1);
        assertThat(notificationsOf(partner2, "REFERRAL_RECEIVED")).isEqualTo(1);
    }

    @Test
    @DisplayName("PRD-010 BR-12 非信任圈夥伴與已將飼主列入黑名單的夥伴 → 相同 403 NOT_IN_TRUST_CIRCLE 與相同文案「無法轉介給所選的保母」，整筆不建立")
    void nonPartnerAndBlacklistedSameResponse() throws Exception {
        UUID notPartner = fx.user("np-" + UUID.randomUUID() + "@test.com", "SITTER");
        fx.profile(notPartner, "SITTER", "VERIFIED");
        blacklist(partner2, owner);
        int n0 = notificationRows();

        JsonNode a = body(refer(sitterToken(), body(fx.declinedOrder(owner, sitter), List.of(partner, notPartner), "推薦"))
                .andExpect(status().isForbidden()));
        JsonNode b = body(refer(sitterToken(), body(fx.declinedOrder(owner, sitter), List.of(partner, partner2), "推薦"))
                .andExpect(status().isForbidden()));
        for (JsonNode r : List.of(a, b)) {
            assertThat(r.get("code").asString()).isEqualTo("NOT_IN_TRUST_CIRCLE");
            assertThat(r.get("message").asString()).isEqualTo("無法轉介給所選的保母");
        }
        assertThat(a.get("payload")).isEqualTo(b.get("payload"));
        assertThat(a.toString()).doesNotContain(notPartner.toString()).doesNotContain("黑名單");
        assertThat(b.toString()).doesNotContain(partner2.toString()).doesNotContain("黑名單");
        assertThat(referralRows()).isZero();
        assertThat(notificationRows()).isEqualTo(n0);
    }

    @Test
    @DisplayName("SD-TRUST §2.6.1 空 recommendedSitterIds / 缺欄位 → 400 VALIDATION_FAILED field=recommendedSitterIds")
    void emptyTargets() throws Exception {
        UUID orderId = fx.declinedOrder(owner, sitter);
        refer(sitterToken(), body(orderId, List.of(), "推薦")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.payload.field").value("recommendedSitterIds"));
        refer(sitterToken(), body(orderId, null, "推薦")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("recommendedSitterIds"));
        assertThat(referralRows()).isZero();
    }

    @Test
    @DisplayName("SD-TRUST §2.6.1 判斷順序：recommendedSitterIds 空 → orderId 缺 → message 長度 → 訂單 404 → 非該訂單 sitter 403 → 非已婉拒 409 → 已轉介 409 → 對象 403")
    void evaluationOrder() throws Exception {
        String tooLong = "a".repeat(201);
        // 空對象優先於缺 orderId 與 message 過長
        refer(sitterToken(), body(null, List.of(), tooLong)).andExpect(jsonPath("$.payload.field").value("recommendedSitterIds"));
        // 缺 orderId 優先於 message 過長
        refer(sitterToken(), body(null, List.of(partner), tooLong)).andExpect(jsonPath("$.payload.field").value("orderId"));
        // message 過長優先於訂單不存在
        refer(sitterToken(), body(UUID.randomUUID(), List.of(partner), tooLong)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("message"));
        // 訂單不存在 → 404
        refer(sitterToken(), body(UUID.randomUUID(), List.of(UUID.randomUUID()), "x")).andExpect(status().isNotFound());
        // 他人訂單（已婉拒）→ 403 FORBIDDEN，優先於對象檢查
        UUID otherSitter = fx.user("os-" + UUID.randomUUID() + "@test.com", "SITTER");
        UUID othersDeclined = fx.declinedOrder(owner, otherSitter);
        refer(sitterToken(), body(othersDeclined, List.of(UUID.randomUUID()), "x")).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));
        // 非已婉拒 → 409 STATE_CONFLICT，優先於對象檢查
        UUID completed = fx.order(owner, sitter, "COMPLETED");
        refer(sitterToken(), body(completed, List.of(UUID.randomUUID()), "x")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("STATE_CONFLICT"));
        // 已轉介 409 優先於對象檢查
        UUID declined = fx.declinedOrder(owner, sitter);
        refer(sitterToken(), body(declined, List.of(partner), "x")).andExpect(status().isOk());
        refer(sitterToken(), body(declined, List.of(UUID.randomUUID()), "x")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REFERRAL_ALREADY_SENT"));
        // 最後才是對象檢查
        refer(sitterToken(), body(fx.declinedOrder(owner, sitter), List.of(UUID.randomUUID()), "x")).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("NOT_IN_TRUST_CIRCLE"));
        assertThat(referralRows()).isEqualTo(1);
    }

    @Test
    @DisplayName("SD-TRUST §2.6.1 訂單關聯轉介成功（真婉拒流程 E7 → 帶 orderId）→ 200，referral_logs.order_id / owner_id 取自訂單")
    void declinedViaApiSucceeds() throws Exception {
        UUID orderId = book(today().plusDays(5));
        mvc.perform(postJson("/api/orders/{id}/decline", sitterToken(), key(), Map.of("reason", "當週已滿"), orderId))
                .andExpect(status().isOk());
        refer(sitterToken(), body(orderId, List.of(partner), "推薦")).andExpect(status().isOk());
        assertThat(jdbc.queryForMap("SELECT order_id, owner_id FROM referral_logs"))
                .containsEntry("order_id", orderId).containsEntry("owner_id", owner);
    }

    // ------------------------------------------------------------------ GET /referral-candidates

    @Test
    @DisplayName("SD-TRUST §2.6.1 候選：呼叫者對該飼主有已婉拒訂單（真婉拒流程）→ 200 且含夥伴；已將該飼主列入黑名單的夥伴不在候選")
    void candidatesAllowedWithDeclinedOrder() throws Exception {
        UUID orderId = book(today().plusDays(5));
        mvc.perform(postJson("/api/orders/{id}/decline", sitterToken(), key(), Map.of("reason", "當週已滿"), orderId))
                .andExpect(status().isOk());
        blacklist(partner2, owner);
        JsonNode r = body(mvc.perform(getAs(CANDIDATES, sitterToken(), owner)).andExpect(status().isOk()));
        assertThat(r.toString()).contains(partner.toString()).doesNotContain(partner2.toString());
    }

    @Test
    @DisplayName("SD-TRUST §2.6.1 候選：只有 COMPLETED / O4 逾期取消 / O7 付款前保母取消 / 飼主撤回的訂單 → 403 FORBIDDEN，不回候選")
    void candidatesForbiddenWithoutDecline() throws Exception {
        fx.order(owner, sitter, "COMPLETED");
        fx.order(owner, sitter, "CANCELLED"); // O4：SYSTEM / REVIEW_EXPIRED
        UUID o7 = book(today().plusDays(8));
        quote(o7);
        mvc.perform(postJson("/api/orders/{id}/sitter-cancel", sitterToken(), key(), Map.of("reason", "臨時有事"), o7))
                .andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT cancelled_by FROM orders WHERE id = ?", String.class, o7)).isEqualTo("SITTER");
        UUID withdrawn = book(today().plusDays(7));
        mvc.perform(postJson("/api/orders/{id}/withdraw", ownerToken(), key(), Map.of("expectedStatus", "PENDING"), withdrawn))
                .andExpect(status().isOk());

        JsonNode r = body(mvc.perform(getAs(CANDIDATES, sitterToken(), owner)).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN")));
        assertThat(r.toString()).doesNotContain(partner.toString());
    }

    @Test
    @DisplayName("SD-TRUST §2.6.1 候選：ownerId 不存在 → 403 FORBIDDEN（不回 404）；他保母婉拒的訂單不算 → 403")
    void candidatesForbiddenUnknownOwnerOrOthersDecline() throws Exception {
        mvc.perform(getAs(CANDIDATES, sitterToken(), UUID.randomUUID())).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));
        UUID otherSitter = fx.user("os-" + UUID.randomUUID() + "@test.com", "SITTER");
        fx.declinedOrder(owner, otherSitter);
        mvc.perform(getAs(CANDIDATES, sitterToken(), owner)).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));
        // 對照：婉拒者本人 → 200
        mvc.perform(getAs(CANDIDATES, bearer(otherSitter, "SITTER"), owner)).andExpect(status().isOk());
    }

    // ------------------------------------------------------------------ 安全（GLOBAL §3.4、NFR-003 SEC-AZ-1）

    @Test
    @DisplayName("NFR-003 SEC-AZ-1 兩端點以 OWNER token 呼叫 → 403 ROLE_MISMATCH；無 token → 401 UNAUTHENTICATED；不寫轉介")
    void roleAndAuthentication() throws Exception {
        UUID orderId = fx.declinedOrder(owner, sitter);
        Map<String, Object> b = body(orderId, List.of(partner), "推薦");
        refer(ownerToken(), b).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ROLE_MISMATCH"));
        refer(null, b).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
        mvc.perform(getAs(CANDIDATES, ownerToken(), owner)).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ROLE_MISMATCH"));
        mvc.perform(getAs(CANDIDATES, null, owner)).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
        assertThat(referralRows()).isZero();
        // 對照：本人 SITTER → 200
        refer(sitterToken(), b).andExpect(status().isOk());
        mvc.perform(getAs(CANDIDATES, sitterToken(), owner)).andExpect(status().isOk());
    }
}
