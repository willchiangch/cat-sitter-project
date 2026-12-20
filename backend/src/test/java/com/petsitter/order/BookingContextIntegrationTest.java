package com.petsitter.order;

import com.petsitter.application.port.RegularListQuery;
import org.junit.jupiter.api.DisplayName;
import org.mockito.Mockito;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import tools.jackson.databind.JsonNode;

import java.time.OffsetDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.never;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** E31 booking-context（SD-ORDER §6.3 E31、§10.3 BookingContextIntegrationTest）。 */
@DisplayName("E31 BookingContextIntegrationTest")
class BookingContextIntegrationTest extends OrderIntegrationTestBase {

    /** R1：包住 TransitionalRegularListQuery（恆 false），在名單案例以 doReturn(true) 模擬（SD-ORDER §10.3、§8.5）。 */
    @MockitoSpyBean
    RegularListQuery regularListQuery;

    private JsonNode ctx(String token) throws Exception {
        return body(mvc.perform(getAs("/api/sitters/{id}/booking-context", token, sitter)).andExpect(status().isOk()));
    }

    @Test
    @DisplayName("PRD-005 AC-1.1 匿名可瀏覽（BOOKABLE、方案清單、serverTime），不回問卷；OWNER 回問卷")
    void anonymousAndOwner() throws Exception {
        JsonNode anon = ctx(null);
        assertThat(anon.get("bookability").asString()).isEqualTo("BOOKABLE");
        assertThat(anon.get("plans").size()).isEqualTo(2);
        assertThat(anon.get("serverTime")).isNotNull();
        assertThat(anon.has("questionnaire")).isFalse();
        JsonNode asOwner = ctx(ownerToken());
        assertThat(asOwner.get("questionnaire").get("required").asBoolean()).isFalse();
        assertThat(asOwner.get("questionnaire").get("exemptReason").asString()).isEqualTo("NO_ACTIVE_QUESTIONS");
        mvc.perform(getAs("/api/sitters/{id}/booking-context", null, UUID.randomUUID())).andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("PRD-005 AC-1.2 KYC 未通過 → NOT_VERIFIED 且不回方案")
    void notVerified() throws Exception {
        fx.kyc(sitter, "UNVERIFIED");
        JsonNode r = ctx(ownerToken());
        assertThat(r.get("bookability").asString()).isEqualTo("NOT_VERIFIED");
        assertThat(r.get("plans").size()).isZero();
    }

    @Test
    @DisplayName("PRD-005 AC-1.3 / AC-1.5 隱藏、全域黑名單、全域白名單外 → UNAVAILABLE（三者回應相同、不回方案）")
    void unavailable() throws Exception {
        fx.visible(sitter, false);
        JsonNode hidden = ctx(ownerToken());
        fx.visible(sitter, true);
        jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, target_user_id) VALUES (?, ?, 'BLACK', 'GLOBAL', ?)",
                UUID.randomUUID(), sitter, owner);
        JsonNode black = ctx(ownerToken());
        jdbc.update("DELETE FROM gatekeeper_rules");
        tier(sitter, "ULTIMATE");
        jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, target_user_id) VALUES (?, ?, 'WHITE', 'GLOBAL', ?)",
                UUID.randomUUID(), sitter, stranger);
        JsonNode white = ctx(null);
        for (JsonNode n : new JsonNode[]{hidden, black, white}) {
            assertThat(n.get("bookability").asString()).isEqualTo("UNAVAILABLE");
            assertThat(n.get("plans").size()).isZero();
        }
        assertThat(ctx(bearer(stranger, "OWNER")).get("bookability").asString()).isEqualTo("BOOKABLE");
    }

    @Test
    @DisplayName("PRD-005 AC-1.4 方案黑 / 白名單依等級：ULTIMATE 白名單方案只給名單內、黑名單方案不給名單內；BASIC 全部可見")
    void planGatekeeperByTier() throws Exception {
        tier(sitter, "ULTIMATE");
        jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, plan_id, target_user_id) VALUES (?, ?, 'WHITE', 'PLAN', ?, ?)",
                UUID.randomUUID(), sitter, planA, owner);
        jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, plan_id, target_user_id) VALUES (?, ?, 'BLACK', 'PLAN', ?, ?)",
                UUID.randomUUID(), sitter, planB, stranger);
        assertThat(ctx(ownerToken()).get("plans").size()).isEqualTo(2);
        assertThat(ctx(bearer(stranger, "OWNER")).get("plans").size()).isZero();
        assertThat(ctx(null).get("plans").size()).isEqualTo(1);
        tier(sitter, "PRO");
        assertThat(ctx(null).get("plans").size()).isEqualTo(2);
        assertThat(ctx(bearer(stranger, "OWNER")).get("plans").size()).isEqualTo(1);
        tier(sitter, "BASIC");
        assertThat(ctx(bearer(stranger, "OWNER")).get("plans").size()).isEqualTo(2);
    }

    @Test
    @DisplayName("PRD-005 AC-1.6 / AC-1.7 訂閱鎖定、停權、月額度滿 → 同一 PAUSED（方案仍可見）")
    void paused() throws Exception {
        jdbc.update("UPDATE subscriptions SET expired_at = ? WHERE sitter_id = ?", OffsetDateTime.now(clock).minusDays(3), sitter);
        assertThat(ctx(ownerToken()).get("bookability").asString()).isEqualTo("PAUSED");
        jdbc.update("UPDATE subscriptions SET expired_at = NULL WHERE sitter_id = ?", sitter);
        fx.kyc(sitter, "SUSPENDED");
        JsonNode suspended = ctx(ownerToken());
        assertThat(suspended.get("bookability").asString()).isEqualTo("PAUSED");
        assertThat(suspended.get("plans").size()).isEqualTo(2);
        fx.kyc(sitter, "VERIFIED");
        tier(sitter, "FREE");
        for (int i = 0; i < 3; i++) {
            UUID o = fx.order(owner, sitter, "CONFIRMED");
            jdbc.update("UPDATE orders SET confirmed_at = ? WHERE id = ?", OffsetDateTime.now(clock), o);
        }
        assertThat(ctx(ownerToken()).get("bookability").asString()).isEqualTo("PAUSED");
    }

    @Test
    @DisplayName("PRD-005 AC-1.8 自己的頁面 → SELF（即使鎖定且隱藏）")
    void self() throws Exception {
        fx.visible(sitter, false);
        jdbc.update("UPDATE subscriptions SET expired_at = ? WHERE sitter_id = ?", OffsetDateTime.now(clock).minusDays(3), sitter);
        mvc.perform(getAs("/api/sitters/{id}/booking-context", bearer(sitter, "OWNER"), sitter))
                .andExpect(status().isOk()).andExpect(jsonPath("$.bookability").value("SELF"));
    }

    @Test
    @DisplayName("PRD-005 AC-2.3 可預約區間只在 PRO / ULTIMATE 且未鎖定時回傳")
    void bookableRange() throws Exception {
        jdbc.update("UPDATE service_plans SET start_date = ?, end_date = ? WHERE id = ?", today().plusDays(5), today().plusDays(9), planA);
        JsonNode pro = ctx(null);
        assertThat(pro.get("plans").findValues("bookableFrom")).hasSize(1);
        tier(sitter, "BASIC");
        assertThat(ctx(null).get("plans").findValues("bookableFrom")).isEmpty();
    }

    private UUID activeQuestion() {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO sitter_questions (id, sitter_id, question_text, answer_type, options, required, is_active, sort_order) "
                + "VALUES (?, ?, '餵食方式', 'INPUT', '[]'::jsonb, true, true, 1)", id, sitter);
        return id;
    }

    @Test
    @DisplayName("PRD-005 AC-3.7 OWNER 在熟客名單（保母登錄）→ questionnaire.required=false、exemptReason=SITTER_LISTED、questions 空陣列；熟客優先 REGULAR_OWNER 且不呼叫 isListed")
    void sitterListedContext() throws Exception {
        activeQuestion();
        assertThat(ctx(ownerToken()).get("questionnaire").get("required").asBoolean()).isTrue();
        doReturn(true).when(regularListQuery).isListed(sitter, owner);
        JsonNode q = ctx(ownerToken()).get("questionnaire");
        assertThat(q.get("required").asBoolean()).isFalse();
        assertThat(q.get("exemptReason").asString()).isEqualTo("SITTER_LISTED");
        assertThat(q.get("questions").isArray()).isTrue();
        assertThat(q.get("questions").size()).isZero();

        fx.order(owner, sitter, "COMPLETED");
        clearInvocations(regularListQuery);
        JsonNode regular = ctx(ownerToken()).get("questionnaire");
        assertThat(regular.get("exemptReason").asString()).isEqualTo("REGULAR_OWNER");
        assertThat(regular.get("questions").size()).isZero();
        Mockito.verify(regularListQuery, never()).isListed(any(), any());
    }

    @Test
    @DisplayName("PRD-005 AC-3.7 匿名與 SITTER token 檢視 E31 不呼叫 RegularListQuery.isListed、不回問卷")
    void anonymousAndSitterDoNotQueryList() throws Exception {
        activeQuestion();
        doReturn(true).when(regularListQuery).isListed(any(), any());
        JsonNode anon = ctx(null);
        assertThat(anon.has("questionnaire")).isFalse();
        JsonNode asSitter = ctx(bearer(stranger, "SITTER"));
        assertThat(asSitter.has("questionnaire")).isFalse();
        JsonNode self = ctx(sitterToken());
        assertThat(self.has("questionnaire")).isFalse();
        Mockito.verify(regularListQuery, never()).isListed(any(), any());
    }

    @Test
    @DisplayName("PRD-005 AC-1.3 / AC-1.5（SD-ORDER M34 N3）R1 過渡門禁：target_user_id 為 NULL 的全域黑 / 白名單列不參與比對、不啟用白名單模式（匿名與登入飼主仍 BOOKABLE、方案不被過濾）")
    void nullTargetRulesIgnored() throws Exception {
        tier(sitter, "ULTIMATE");
        // R1 schema 的 target_user_id 為 NOT NULL；模擬 R2 放寬約束後寫入的 Email-only 規則，測試結束還原。
        jdbc.execute("ALTER TABLE gatekeeper_rules ALTER COLUMN target_user_id DROP NOT NULL");
        try {
            jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, target_user_id) VALUES (?, ?, 'BLACK', 'GLOBAL', NULL)",
                    UUID.randomUUID(), sitter);
            jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, target_user_id) VALUES (?, ?, 'WHITE', 'GLOBAL', NULL)",
                    UUID.randomUUID(), sitter);
            jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, plan_id, target_user_id) VALUES (?, ?, 'WHITE', 'PLAN', ?, NULL)",
                    UUID.randomUUID(), sitter, planA);
            for (String token : new String[]{null, ownerToken()}) {
                JsonNode r = ctx(token);
                assertThat(r.get("bookability").asString()).isEqualTo("BOOKABLE");
                assertThat(r.get("plans").size()).isEqualTo(2);
            }
        } finally {
            jdbc.update("DELETE FROM gatekeeper_rules WHERE target_user_id IS NULL");
            jdbc.execute("ALTER TABLE gatekeeper_rules ALTER COLUMN target_user_id SET NOT NULL");
        }
    }
}
