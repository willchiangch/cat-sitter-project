package com.petsitter.order;

import com.petsitter.application.port.RegularListQuery;
import com.petsitter.application.port.transitional.TransitionalRegularListQuery;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.mockito.Mockito;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.util.AopTestUtils;
import tools.jackson.databind.JsonNode;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.never;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * E1 事前問卷（SD-ORDER §3.4、§10.3 BookingQuestionnaireIntegrationTest）。
 * 熟客名單（保母登錄）R1 階段以 {@link MockitoSpyBean} 包住 {@link TransitionalRegularListQuery}：預設走真實過渡實作（恆 false，案例 (7)），
 * 需要在名單上的案例以 {@code doReturn(true)} 依 (sitterId, ownerId) 模擬。
 */
@DisplayName("E1 BookingQuestionnaireIntegrationTest")
class BookingQuestionnaireIntegrationTest extends OrderIntegrationTestBase {

    @MockitoSpyBean
    RegularListQuery regularListQuery;

    private UUID q1;
    private UUID q2;
    private UUID q3;
    private UUID q4;

    private UUID question(String text, String type, String options, boolean required, boolean active, int sort) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO sitter_questions (id, sitter_id, question_text, answer_type, options, required, is_active, sort_order) "
                + "VALUES (?, ?, ?, ?, ?::jsonb, ?, ?, ?)", id, sitter, text, type, options, required, active, sort);
        return id;
    }

    @BeforeEach
    void questions() {
        q1 = question("是否有其他寵物", "RADIO", "[\"是\",\"否\"]", true, true, 1);
        q2 = question("餵食方式", "INPUT", "[]", true, true, 2);
        q3 = question("其他備註", "TEXTAREA", "[]", false, true, 3);
        q4 = question("已停用", "INPUT", "[]", true, false, 4);
    }

    private Map<String, Object> withAnswers(List<Map<String, Object>> answers) {
        Map<String, Object> b = new HashMap<>(bookingBody(sitter, List.of(today().plusDays(3)), 1, 500, petA));
        b.put("answers", answers);
        return b;
    }

    private static Map<String, Object> a(UUID q, Object value) {
        Map<String, Object> m = new HashMap<>();
        m.put("questionId", q.toString());
        m.put("value", value);
        return m;
    }

    @Test
    @DisplayName("PRD-005 AC-3.5 新客戶填寫：COMPLETED、每題一列快照（題目文字 / 題型 / 答案，未答存 JSON null，實際寫 DB 再讀回）")
    void completedSnapshotRoundTrip() throws Exception {
        JsonNode r = body(mvc.perform(postJson("/api/orders", ownerToken(), key(),
                        withAnswers(List.of(a(q1, "是"), a(q2, " 每天餵兩次 ")))))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.questionnaireStatus").value("COMPLETED")));
        UUID orderId = UUID.fromString(r.get("orderId").asString());
        assertThat(jdbc.queryForObject("SELECT questionnaire_exempt_reason FROM orders WHERE id = ?", String.class, orderId)).isNull();
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT question_text, question_type, answer::text AS a, jsonb_typeof(answer) AS t FROM order_answers WHERE order_id = ? ORDER BY sort_order", orderId);
        assertThat(rows).hasSize(3);
        assertThat(rows.get(0).get("a")).isEqualTo("[\"是\"]");
        assertThat(rows.get(1).get("a")).isEqualTo("\"每天餵兩次\"");
        assertThat(rows.get(2).get("t")).isEqualTo("null");
        assertThat(rows.get(2).get("a")).isEqualTo("null");
        // 題目修改後快照不變；E5 讀回（未答 → 欄位不輸出）
        jdbc.update("UPDATE sitter_questions SET question_text = '改過了' WHERE id = ?", q1);
        JsonNode eval = body(mvc.perform(getAs("/api/orders/{id}/evaluation", sitterToken(), orderId)).andExpect(status().isOk()));
        JsonNode answers = eval.get("questionnaire").get("answers");
        assertThat(answers.get(0).get("questionText").asString()).isEqualTo("是否有其他寵物");
        assertThat(answers.get(0).get("answer").get(0).asString()).isEqualTo("是");
        assertThat(answers.get(2).has("answer")).isFalse();
    }

    @Test
    @DisplayName("PRD-005 AC-3.6 必填缺答 / 只有空白 / 選項不在當下題目 → 409 QUESTIONNAIRE_CHANGED（payload questions）；停用題目答案忽略")
    void questionnaireChanged() throws Exception {
        mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of(a(q1, "是")))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("QUESTIONNAIRE_CHANGED"))
                .andExpect(jsonPath("$.payload.questions.length()").value(3));
        mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of(a(q1, "是"), a(q2, "　 ")))))
                .andExpect(status().isConflict());
        mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of(a(q1, "也許"), a(q2, "x")))))
                .andExpect(status().isConflict());
        mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of(a(q1, "是"), a(q2, "x"), a(q4, "ignored")))))
                .andExpect(status().isCreated());
        assertThat(count("SELECT count(*) FROM order_answers WHERE question_id = ?", q4)).isZero();
    }

    @Test
    @DisplayName("PRD-005 AC-3.6 長度：簡答 strip 後 201 字 → 400（payload questionId）、200 字加前後空白 → 201；同題重複 → 400")
    void lengthAndDuplicate() throws Exception {
        String s200 = "字".repeat(200);
        mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of(a(q1, "是"), a(q2, s200 + "多")))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.questionId").value(q2.toString()));
        mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of(a(q1, "是"), a(q1, "否"), a(q2, "x")))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.questionId").value(q1.toString()));
        mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of(a(q1, "是"), a(q2, "　" + s200 + " ")))))
                .andExpect(status().isCreated());
    }

    private void listed(boolean v) {
        doReturn(v).when(regularListQuery).isListed(sitter, owner);
    }

    private UUID created(JsonNode r) {
        return UUID.fromString(r.get("orderId").asString());
    }

    private String exemptReason(UUID orderId) {
        return jdbc.queryForObject("SELECT questionnaire_exempt_reason FROM orders WHERE id = ?", String.class, orderId);
    }

    private String questionnaireStatus(UUID orderId) {
        return jdbc.queryForObject("SELECT questionnaire_status FROM orders WHERE id = ?", String.class, orderId);
    }

    private Map<String, Object> validAnswers() {
        return withAnswers(List.of(a(q1, "是"), a(q2, "x")));
    }

    @Test
    @DisplayName("PRD-005 AC-3.5 情境 2 熟客（有 COMPLETED 訂單）送單仍帶答案 → NOT_REQUIRED + REGULAR_OWNER、答案不存")
    void regularOwnerExempt() throws Exception {
        fx.order(owner, sitter, "COMPLETED");
        JsonNode r = body(mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of(a(q1, "是")))))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.questionnaireStatus").value("NOT_REQUIRED")));
        UUID orderId = created(r);
        assertThat(exemptReason(orderId)).isEqualTo("REGULAR_OWNER");
        assertThat(count("SELECT count(*) FROM order_answers WHERE order_id = ?", orderId)).isZero();
    }

    @Test
    @DisplayName("PRD-005 AC-3.5 情境 3 / 4 保母無啟用題目 → NO_ACTIVE_QUESTIONS；熟客且無題目 → REGULAR_OWNER")
    void noActiveQuestionsAndRegularWithoutQuestions() throws Exception {
        jdbc.update("UPDATE sitter_questions SET is_active = false WHERE sitter_id = ?", sitter);
        UUID first = created(body(mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of())))
                .andExpect(status().isCreated())));
        assertThat(questionnaireStatus(first)).isEqualTo("NOT_REQUIRED");
        assertThat(exemptReason(first)).isEqualTo("NO_ACTIVE_QUESTIONS");
        fx.order(owner, sitter, "COMPLETED");
        UUID second = created(body(mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of())))
                .andExpect(status().isCreated())));
        assertThat(exemptReason(second)).isEqualTo("REGULAR_OWNER");
    }

    @Test
    @DisplayName("PRD-005 AC-3.7 (1) 在熟客名單、有啟用題目、帶答案 → 201 NOT_REQUIRED + SITTER_LISTED、order_answers 0 列、ORDER_CREATED payload questionnaireExemptReason=SITTER_LISTED")
    void sitterListedExempt() throws Exception {
        listed(true);
        JsonNode r = body(mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of(a(q1, "是"), a(q2, "x")))))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.questionnaireStatus").value("NOT_REQUIRED")));
        UUID orderId = created(r);
        assertThat(questionnaireStatus(orderId)).isEqualTo("NOT_REQUIRED");
        assertThat(exemptReason(orderId)).isEqualTo("SITTER_LISTED");
        assertThat(count("SELECT count(*) FROM order_answers WHERE order_id = ?", orderId)).isZero();
        assertThat(jdbc.queryForObject("SELECT payload->>'questionnaireExemptReason' FROM order_logs WHERE order_id = ? AND action_type = 'ORDER_CREATED'",
                String.class, orderId)).isEqualTo("SITTER_LISTED");
        assertThat(jdbc.queryForObject("SELECT payload->>'questionnaireStatus' FROM order_logs WHERE order_id = ? AND action_type = 'ORDER_CREATED'",
                String.class, orderId)).isEqualTo("NOT_REQUIRED");
        Mockito.verify(regularListQuery).isListed(sitter, owner);
    }

    @Test
    @DisplayName("PRD-005 AC-3.7 (2) 優先序：在名單且有 COMPLETED 訂單 → REGULAR_OWNER 且 isListed 未被呼叫；在名單且無啟用題目 → SITTER_LISTED")
    void priority() throws Exception {
        listed(true);
        jdbc.update("UPDATE sitter_questions SET is_active = false WHERE sitter_id = ?", sitter);
        UUID listedNoQuestions = created(body(mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of())))
                .andExpect(status().isCreated())));
        assertThat(exemptReason(listedNoQuestions)).isEqualTo("SITTER_LISTED");

        fx.order(owner, sitter, "COMPLETED");
        clearInvocations(regularListQuery);
        UUID regular = created(body(mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of())))
                .andExpect(status().isCreated())));
        assertThat(exemptReason(regular)).isEqualTo("REGULAR_OWNER");
        Mockito.verify(regularListQuery, never()).isListed(any(), any());
    }

    @Test
    @DisplayName("PRD-005 AC-3.7 (3) 送單當下判定：需填訂單 A 在加入名單後三欄與答案不變、新單 SITTER_LISTED；移出名單後新單需填")
    void decidedAtSubmission() throws Exception {
        UUID a = created(body(mvc.perform(postJson("/api/orders", ownerToken(), key(), validAnswers())).andExpect(status().isCreated())));
        Map<String, Object> before = jdbc.queryForMap(
                "SELECT questionnaire_status, questionnaire_exempt_reason, (SELECT count(*) FROM order_answers WHERE order_id = ?) AS n FROM orders WHERE id = ?",
                a, a);
        assertThat(before.get("questionnaire_status")).isEqualTo("COMPLETED");
        assertThat(((Number) before.get("n")).intValue()).isEqualTo(3);

        listed(true);
        UUID b = created(body(mvc.perform(postJson("/api/orders", ownerToken(), key(), validAnswers())).andExpect(status().isCreated())));
        assertThat(exemptReason(b)).isEqualTo("SITTER_LISTED");
        assertThat(count("SELECT count(*) FROM order_answers WHERE order_id = ?", b)).isZero();
        assertThat(jdbc.queryForMap(
                "SELECT questionnaire_status, questionnaire_exempt_reason, (SELECT count(*) FROM order_answers WHERE order_id = ?) AS n FROM orders WHERE id = ?",
                a, a)).isEqualTo(before);

        listed(false);
        mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of())))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("QUESTIONNAIRE_CHANGED"));
        UUID c = created(body(mvc.perform(postJson("/api/orders", ownerToken(), key(), validAnswers())).andExpect(status().isCreated())));
        assertThat(questionnaireStatus(c)).isEqualTo("COMPLETED");
        assertThat(exemptReason(c)).isNull();
        assertThat(exemptReason(b)).isEqualTo("SITTER_LISTED");
    }

    @Test
    @DisplayName("PRD-005 AC-3.7 (4) 開頁時在名單（E31 免填）、送單時被移出且未帶答案 → 409 QUESTIONNAIRE_CHANGED（payload 帶目前題目）")
    void removedBetweenOpenAndSubmit() throws Exception {
        listed(true);
        JsonNode ctx = body(mvc.perform(getAs("/api/sitters/{id}/booking-context", ownerToken(), sitter)).andExpect(status().isOk()));
        assertThat(ctx.get("questionnaire").get("required").asBoolean()).isFalse();
        assertThat(ctx.get("questionnaire").get("exemptReason").asString()).isEqualTo("SITTER_LISTED");
        listed(false);
        mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of())))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("QUESTIONNAIRE_CHANGED"))
                .andExpect(jsonPath("$.payload.questions.length()").value(3));
        assertThat(count("SELECT count(*) FROM orders WHERE status = 'PENDING'")).isZero();
    }

    @Test
    @DisplayName("PRD-005 AC-3.7 (5) 全域黑名單（PRO）且在熟客名單 → 403 SITTER_NOT_BOOKABLE reason=UNAVAILABLE、無新訂單")
    void blacklistedEvenIfListed() throws Exception {
        listed(true);
        jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, target_user_id) VALUES (?, ?, 'BLACK', 'GLOBAL', ?)",
                UUID.randomUUID(), sitter, owner);
        mvc.perform(postJson("/api/orders", ownerToken(), key(), validAnswers()))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("SITTER_NOT_BOOKABLE"))
                .andExpect(jsonPath("$.payload.reason").value("UNAVAILABLE"));
        assertThat(count("SELECT count(*) FROM orders")).isZero();
    }

    @Test
    @DisplayName("PRD-005 AC-3.7 (6) 只有 CANCELLED 訂單（非熟客）且在名單 → SITTER_LISTED")
    void cancelledOnlyAndListed() throws Exception {
        fx.order(owner, sitter, "CANCELLED");
        listed(true);
        UUID orderId = created(body(mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of())))
                .andExpect(status().isCreated())));
        assertThat(exemptReason(orderId)).isEqualTo("SITTER_LISTED");
    }

    @Test
    @DisplayName("PRD-001 BR-30 / PRD-005 AC-3.7 (7) 過渡實作 TransitionalRegularListQuery 恆 false：即使有 NO_QUESTIONNAIRE 規則（ULTIMATE）仍需填；無題目 → NO_ACTIVE_QUESTIONS")
    void transitionalNeverListed() throws Exception {
        assertThat(AopTestUtils.<Object>getUltimateTargetObject(regularListQuery)).isInstanceOf(TransitionalRegularListQuery.class);
        tier(sitter, "ULTIMATE");
        jdbc.update("INSERT INTO gatekeeper_rules (id, sitter_id, rule_type, scope_type, target_user_id) VALUES (?, ?, 'NO_QUESTIONNAIRE', 'GLOBAL', ?)",
                UUID.randomUUID(), sitter, owner);
        assertThat(new TransitionalRegularListQuery().isListed(sitter, owner)).isFalse();
        mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of())))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("QUESTIONNAIRE_CHANGED"));
        UUID completed = created(body(mvc.perform(postJson("/api/orders", ownerToken(), key(), validAnswers())).andExpect(status().isCreated())));
        assertThat(questionnaireStatus(completed)).isEqualTo("COMPLETED");
        jdbc.update("UPDATE sitter_questions SET is_active = false WHERE sitter_id = ?", sitter);
        UUID noQuestions = created(body(mvc.perform(postJson("/api/orders", ownerToken(), key(), withAnswers(List.of())))
                .andExpect(status().isCreated())));
        assertThat(exemptReason(noQuestions)).isEqualTo("NO_ACTIVE_QUESTIONS");
        assertThat(count("SELECT count(*) FROM orders WHERE questionnaire_exempt_reason = 'SITTER_LISTED'")).isZero();
    }

    @Test
    @DisplayName("PRD-005 AC-3.7 (8) ck_orders_questionnaire：NOT_REQUIRED + SITTER_LISTED 可寫；COMPLETED + SITTER_LISTED、NOT_REQUIRED + 其他字串被拒")
    void checkConstraint() {
        UUID ok = fx.order(owner, sitter, "PENDING");
        jdbc.update("UPDATE orders SET questionnaire_status = 'NOT_REQUIRED', questionnaire_exempt_reason = 'SITTER_LISTED' WHERE id = ?", ok);
        assertThat(exemptReason(ok)).isEqualTo("SITTER_LISTED");
        assertThatThrownBy(() -> jdbc.update(
                "UPDATE orders SET questionnaire_status = 'COMPLETED', questionnaire_exempt_reason = 'SITTER_LISTED' WHERE id = ?", ok))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("ck_orders_questionnaire");
        assertThatThrownBy(() -> jdbc.update(
                "UPDATE orders SET questionnaire_status = 'NOT_REQUIRED', questionnaire_exempt_reason = 'NO_QUESTIONNAIRE' WHERE id = ?", ok))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("ck_orders_questionnaire");
        assertThat(exemptReason(ok)).isEqualTo("SITTER_LISTED");
    }

    @Test
    @DisplayName("PRD-005 AC-3.5 E31 對 OWNER 回傳需填與題目（停用題不列）")
    void contextListsQuestions() throws Exception {
        JsonNode ctx = body(mvc.perform(getAs("/api/sitters/{id}/booking-context", ownerToken(), sitter)));
        assertThat(ctx.get("questionnaire").get("required").asBoolean()).isTrue();
        assertThat(ctx.get("questionnaire").get("questions").size()).isEqualTo(3);
        assertThat(LocalDate.now()).isNotNull();
    }
}
