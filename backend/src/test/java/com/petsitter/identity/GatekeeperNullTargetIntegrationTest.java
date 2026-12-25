package com.petsitter.identity;

import com.petsitter.application.dto.ReferralCandidateDto;
import com.petsitter.application.service.ReferralService;
import com.petsitter.order.OrderIntegrationTestBase;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * SD-ORDER §8.5 R1（審查追加）：R2 的 Email-only 門禁規則（gatekeeper_rules.target_user_id 為 NULL）在 R1 程式上不得造成 500
 * 或誤開白名單模式。R1 schema 的 target_user_id 為 NOT NULL，測試內暫時 DROP NOT NULL 模擬 R2 放寬後的狀態，結束還原。
 */
@DisplayName("R1 門禁 NULL target_user_id：GatekeeperController 列表 / GatekeeperService.isBlocked")
class GatekeeperNullTargetIntegrationTest extends OrderIntegrationTestBase {

    @Autowired
    private ReferralService referralService;

    @BeforeEach
    void relaxNotNull() {
        jdbc.execute("ALTER TABLE gatekeeper_rules ALTER COLUMN target_user_id DROP NOT NULL");
    }

    @AfterEach
    void restoreNotNull() {
        jdbc.update("DELETE FROM gatekeeper_rules WHERE target_user_id IS NULL");
        jdbc.execute("ALTER TABLE gatekeeper_rules ALTER COLUMN target_user_id SET NOT NULL");
    }

    private void nullRule(String ruleType, String scopeType, UUID planId) {
        jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, plan_id, target_user_id) VALUES (?, ?, ?, ?, ?, NULL)",
                UUID.randomUUID(), sitter, ruleType, scopeType, planId);
    }

    @Test
    @DisplayName("GET /api/sitter/gatekeeper：有 target_user_id 為 NULL 的列 → 200，NULL 列不列出（R1 不解讀、避免誤刪），一般列照常")
    void listRulesWithNullTarget() throws Exception {
        tier(sitter, "ULTIMATE");
        nullRule("WHITE", "GLOBAL", null);
        jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, target_user_id) VALUES (?, ?, 'BLACK', 'GLOBAL', ?)",
                UUID.randomUUID(), sitter, stranger);
        JsonNode list = body(mvc.perform(getAs("/api/sitter/gatekeeper", sitterToken())).andExpect(status().isOk()));
        // NULL 列不顯示（R1 不解讀 R2 的 Email-only 規則，也避免被誤刪），一般列照常輸出
        assertThat(list.size()).isEqualTo(1);
        assertThat(list.get(0).get("ruleType").asString()).isEqualTo("BLACK");
        assertThat(list.get(0).get("targetEmail").asString()).contains("@");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM gatekeeper_rules WHERE sitter_id = ? AND target_user_id IS NULL",
                Integer.class, sitter)).isEqualTo(1);
    }

    @Test
    @DisplayName("ULTIMATE 保母有 NULL 全域白名單 + NULL 方案白名單：公開方案列表（/api/sitters/{id}/plans）對登入飼主不被過濾")
    void publicPlansNotFiltered() throws Exception {
        tier(sitter, "ULTIMATE");
        nullRule("WHITE", "PLAN", planA);
        JsonNode planOnly = body(mvc.perform(getAs("/api/sitters/{id}/plans", ownerToken(), sitter)).andExpect(status().isOk()));
        assertThat(planOnly.get("data").size()).isEqualTo(2);
        nullRule("WHITE", "GLOBAL", null);
        JsonNode r = body(mvc.perform(getAs("/api/sitters/{id}/plans", ownerToken(), sitter)).andExpect(status().isOk()));
        assertThat(r.get("data").size()).isEqualTo(2);
    }

    @Test
    @DisplayName("ULTIMATE 保母有 NULL 全域白名單：ReferralService 推薦候選不剔除該保母")
    void referralNotExcluded() {
        tier(sitter, "ULTIMATE");
        nullRule("WHITE", "GLOBAL", null);
        nullRule("BLACK", "GLOBAL", null);
        UUID referrer = fx.user("referrer-" + UUID.randomUUID() + "@test.com", "SITTER");
        fx.profile(referrer, "SITTER", "VERIFIED");
        jdbc.update("INSERT INTO trust_relationships (id, requester_id, target_id, status) VALUES (?, ?, ?, 'ACCEPTED')",
                UUID.randomUUID(), referrer, sitter);
        fx.declinedOrder(owner, referrer); // SD-TRUST §2.6.1 P10-0：候選查詢需 referrer 婉拒過 owner 的訂單
        assertThat(referralService.getReferralCandidates(referrer, owner))
                .extracting(ReferralCandidateDto::getSitterId).contains(sitter);
    }
}
