package com.petsitter.order;

import com.petsitter.application.service.notify.NotificationCommand;
import com.petsitter.application.service.notify.NotificationService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.util.AopTestUtils;
import tools.jackson.databind.JsonNode;

import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.reset;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * E29 調解（SD-ORDER §10.3 MediationIntegrationTest：PRD-024 AC-2.3 / AC-2.4；PRD-020 AC-2.1–2.5、AC-2.7、AC-3.1、AC-3.2、
 * AC-3.5）。AC-3.5 以 {@code @MockitoSpyBean NotificationService} 注入例外。
 */
@DisplayName("E29 MediationIntegrationTest")
class MediationIntegrationTest extends AdminMediationTestBase {

    @MockitoSpyBean
    private NotificationService notificationService;

    @AfterEach
    void resetSpy() {
        reset(AopTestUtils.<NotificationService>getUltimateTargetObject(notificationService));
    }

    private static Map<String, Object> req(Object... kv) {
        Map<String, Object> m = new HashMap<>();
        for (int i = 0; i < kv.length; i += 2) {
            m.put((String) kv[i], kv[i + 1]);
        }
        return m;
    }

    private Map<String, Object> orderState(UUID orderId) {
        Map<String, Object> s = new HashMap<>();
        s.put("order", jdbc.queryForMap("SELECT status, version FROM orders WHERE id = ?", orderId));
        s.put("visits", jdbc.queryForList("SELECT id, status FROM visits WHERE order_id = ? ORDER BY id", orderId));
        s.put("payments", jdbc.queryForList("SELECT id, status, purpose FROM payments WHERE order_id = ? ORDER BY id", orderId));
        s.put("mods", jdbc.queryForList("SELECT id, status FROM modification_requests WHERE order_id = ? ORDER BY id", orderId));
        s.put("tasks", jdbc.queryForList("SELECT id, status FROM admin_tasks WHERE order_id = ? ORDER BY id", orderId));
        s.put("logs", count("SELECT count(*) FROM order_logs WHERE order_id = ?", orderId));
        s.put("notifications", count("SELECT count(*) FROM notifications WHERE related_order_id = ?", orderId));
        return s;
    }

    // ------------------------------------------------------------------ PRD-024（原 DisputeAndAdminIntegrationTest 移入）

    @Test
    @DisplayName("PRD-024 AC-2.3 UNPAID 退款：變更 REJECTED、payment VOID、待辦 RESOLVED、無行程服務 → O17 CANCELLED（ADMIN_MEDIATED）")
    void unpaidRefundCancelled() throws Exception {
        UUID[] ids = awaitingRefund();
        paymentDispute(ids[0], ownerToken(), "x");
        mediate(ids[0], Map.of("basis", "雙方同意取消")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CANCELLED"));
        assertThat(jdbc.queryForObject("SELECT status FROM payments WHERE id = ?", String.class, ids[1])).isEqualTo("VOID");
        assertThat(count("SELECT count(*) FROM modification_requests WHERE order_id = ? AND status = 'REJECTED'", ids[0])).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM admin_tasks WHERE order_id = ? AND status = 'RESOLVED' AND resolution = 'ADMIN_MEDIATED'", ids[0])).isEqualTo(1);
        assertThat(jdbc.queryForMap("SELECT cancelled_by, cancel_reason_code FROM orders WHERE id = ?", ids[0]))
                .containsEntry("cancelled_by", "ADMIN").containsEntry("cancel_reason_code", "ADMIN_MEDIATED");
        assertThat(logActions(ids[0])).contains("ORDER_MEDIATED");
    }

    @Test
    @DisplayName("PRD-024 AC-2.4 SUBMITTED 退款須標 exported（缺 → 400 paymentIds、整筆不生效）；exported → VOID + 等額 ADMIN_ADJUSTMENT（source）；有 DONE → O15 COMPLETED；手動調整超過 → 422")
    void submittedRefundExported() throws Exception {
        UUID[] ids = awaitingRefund();
        UUID done = visitIds(ids[0], "PENDING").get(0);
        finishVisit(done, true);
        submitProof(ids[0], ids[1], sitterToken());
        paymentDispute(ids[0], ownerToken(), "x").andExpect(status().isOk());
        mediate(ids[0], Map.of("basis", "x")).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.paymentIds[0]").value(ids[1].toString()));
        assertThat(orderStatus(ids[0])).isEqualTo("DISPUTED");
        JsonNode r = body(mediate(ids[0], Map.of("basis", "部分退費", "refundDecisions", List.of(Map.of("paymentId", ids[1].toString(), "exported", true)),
                "adjustment", Map.of("amount", 200))).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("COMPLETED")));
        assertThat(r.get("adjustmentPaymentIds").size()).isEqualTo(2);
        assertThat(count("SELECT count(*) FROM payments WHERE order_id = ? AND purpose = 'ADMIN_ADJUSTMENT' AND source_payment_id = ? AND amount = 500",
                ids[0], ids[1])).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT completed_by FROM orders WHERE id = ?", String.class, ids[0])).isEqualTo("ADMIN");
    }

    @Test
    @DisplayName("PRD-024 AC-2.3 不可讀（範圍外）→ 403 先於欄位驗證；有 IN_PROGRESS 行程 → 409 VISITS_NOT_FINISHED")
    void preconditions() throws Exception {
        UUID[] ids = awaitingRefund();
        mediate(ids[0], Map.of()).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));
        paymentDispute(ids[0], ownerToken(), "x");
        startVisit(visitIds(ids[0], "PENDING").get(0));
        mediate(ids[0], Map.of("basis", "x")).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("VISITS_NOT_FINISHED"));
    }

    // ------------------------------------------------------------------ PRD-020 子模組 2

    @Test
    @DisplayName("PRD-020 AC-2.1 O15 登記調解退款：200 COMPLETED；V2 CANCELLED；新增 REFUND / ADMIN_ADJUSTMENT 500 VERIFIED（adjustment_basis = 頂層 basis）；已收淨額 500、total_amount 不變；待辦 RESOLVED ADMIN_MEDIATED；ORDER_MEDIATED payload 含 outcome、adjustmentAmount、basis 全文、cancelledVisitIds")
    void o15WithAdjustment() throws Exception {
        UUID[] ids = servedDisputed();
        UUID orderId = ids[0];
        String basis = "雙方同意退還第二天費用";
        JsonNode r = body(mediate(orderId, req("basis", " " + basis + "　", "adjustment", Map.of("amount", 500)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMPLETED")));
        assertThat(r.get("adjustmentPaymentIds").size()).isEqualTo(1);
        UUID adj = UUID.fromString(r.get("adjustmentPaymentIds").get(0).asString());
        assertThat(jdbc.queryForObject("SELECT status FROM visits WHERE id = ?", String.class, ids[2])).isEqualTo("CANCELLED");
        assertThat(jdbc.queryForObject("SELECT status FROM visits WHERE id = ?", String.class, ids[1])).isEqualTo("DONE");
        assertThat(jdbc.queryForMap("SELECT direction, method, purpose, amount, status, adjustment_basis, source_payment_id FROM payments WHERE id = ?", adj))
                .containsEntry("direction", "REFUND").containsEntry("method", "ADMIN_ADJUSTMENT").containsEntry("purpose", "ADMIN_ADJUSTMENT")
                .containsEntry("amount", 500).containsEntry("status", "VERIFIED").containsEntry("adjustment_basis", basis)
                .containsEntry("source_payment_id", null);
        assertThat(netPaid(orderId)).isEqualTo(500);
        assertThat(jdbc.queryForObject("SELECT total_amount FROM orders WHERE id = ?", Integer.class, orderId)).isEqualTo(1000);
        assertThat(jdbc.queryForMap("SELECT status, resolution FROM admin_tasks WHERE id = ?", ids[3]))
                .containsEntry("status", "RESOLVED").containsEntry("resolution", "ADMIN_MEDIATED");
        assertThat(logActions(orderId).stream().filter("ORDER_MEDIATED"::equals).count()).isEqualTo(1);
        Map<String, Object> p = jdbc.queryForMap("SELECT payload->>'outcome' AS outcome, payload->>'adjustmentAmount' AS amount, "
                + "payload->>'basis' AS basis, payload->'cancelledVisitIds'->>0 AS v, jsonb_array_length(payload->'cancelledVisitIds') AS n "
                + "FROM order_logs WHERE order_id = ? AND action_type = 'ORDER_MEDIATED'", orderId);
        assertThat(p).containsEntry("outcome", "COMPLETED").containsEntry("amount", "500").containsEntry("basis", basis)
                .containsEntry("v", ids[2].toString()).containsEntry("n", 1);
    }

    @Test
    @DisplayName("PRD-020 AC-2.2 O17 無已提供服務：CANCELLED（cancelled_by=ADMIN、ADMIN_MEDIATED）、行程全 CANCELLED、變更 REJECTED、UNPAID 退款 VOID、調解退款 1500 → 已收淨額 0；另一筆只填依據 → CANCELLED、無 ADMIN_ADJUSTMENT、淨額不變")
    void o17() throws Exception {
        UUID[] a = awaitingRefund();
        paymentDispute(a[0], ownerToken(), "x").andExpect(status().isOk());
        mediate(a[0], req("basis", "服務未開始，雙方同意取消並全額退款", "adjustment", Map.of("amount", 1500)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CANCELLED"));
        assertThat(jdbc.queryForMap("SELECT cancelled_by, cancel_reason_code FROM orders WHERE id = ?", a[0]))
                .containsEntry("cancelled_by", "ADMIN").containsEntry("cancel_reason_code", "ADMIN_MEDIATED");
        assertThat(count("SELECT count(*) FROM visits WHERE order_id = ? AND status <> 'CANCELLED'", a[0])).isZero();
        assertThat(count("SELECT count(*) FROM modification_requests WHERE order_id = ? AND status <> 'REJECTED'", a[0])).isZero();
        assertThat(jdbc.queryForObject("SELECT status FROM payments WHERE id = ?", String.class, a[1])).isEqualTo("VOID");
        assertThat(count("SELECT count(*) FROM payments WHERE order_id = ? AND purpose = 'ADMIN_ADJUSTMENT' AND amount = 1500 AND status = 'VERIFIED'", a[0]))
                .isEqualTo(1);
        assertThat(netPaid(a[0])).isZero();

        UUID[] b = awaitingRefund();
        paymentDispute(b[0], ownerToken(), "x").andExpect(status().isOk());
        mediate(b[0], req("basis", "服務未開始")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CANCELLED"))
                .andExpect(jsonPath("$.adjustmentPaymentIds.length()").value(0));
        assertThat(count("SELECT count(*) FROM payments WHERE order_id = ? AND purpose = 'ADMIN_ADJUSTMENT'", b[0])).isZero();
        assertThat(netPaid(b[0])).isEqualTo(1500);
    }

    @Test
    @DisplayName("PRD-020 AC-2.3 SUBMITTED 退款：未標示 → 400 field=refundDecisions、paymentIds=[R1]、全部不變；已匯出 + 1001 → 422 maxAmount=1000、全部不變；已匯出 + 1000 → 200 COMPLETED、R1 VOID、補登 500 與手動 1000、淨額 0、變更 REJECTED")
    void submittedRefundCap() throws Exception {
        UUID[] ids = awaitingRefund();
        finishVisit(visitIds(ids[0], "PENDING").get(0), true);
        submitProof(ids[0], ids[1], sitterToken());
        paymentDispute(ids[0], ownerToken(), "x").andExpect(status().isOk());
        assertThat(netPaid(ids[0])).isEqualTo(1500);
        Map<String, Object> before = orderState(ids[0]);
        mediate(ids[0], req("basis", "x", "refundDecisions", List.of())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED")).andExpect(jsonPath("$.payload.field").value("refundDecisions"))
                .andExpect(jsonPath("$.payload.paymentIds.length()").value(1))
                .andExpect(jsonPath("$.payload.paymentIds[0]").value(ids[1].toString()));
        assertThat(orderState(ids[0])).isEqualTo(before);
        List<Map<String, Object>> exported = List.of(Map.of("paymentId", ids[1].toString(), "exported", true));
        mediate(ids[0], req("basis", "x", "refundDecisions", exported, "adjustment", Map.of("amount", 1001)))
                .andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.code").value("INVALID_ADJUSTMENT_AMOUNT"))
                .andExpect(jsonPath("$.payload.maxAmount").value(1000));
        assertThat(orderState(ids[0])).isEqualTo(before);
        JsonNode r = body(mediate(ids[0], req("basis", "退款已匯出，另全額退還", "refundDecisions", exported, "adjustment", Map.of("amount", 1000)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMPLETED")));
        assertThat(jdbc.queryForObject("SELECT status FROM payments WHERE id = ?", String.class, ids[1])).isEqualTo("VOID");
        UUID auto = UUID.fromString(r.get("adjustmentPaymentIds").get(0).asString());
        UUID manual = UUID.fromString(r.get("adjustmentPaymentIds").get(1).asString());
        assertThat(jdbc.queryForMap("SELECT amount, source_payment_id FROM payments WHERE id = ?", auto))
                .containsEntry("amount", 500).containsEntry("source_payment_id", ids[1]);
        assertThat(jdbc.queryForMap("SELECT amount, source_payment_id, adjustment_basis FROM payments WHERE id = ?", manual))
                .containsEntry("amount", 1000).containsEntry("source_payment_id", null).containsEntry("adjustment_basis", "退款已匯出，另全額退還");
        assertThat(netPaid(ids[0])).isZero();
        assertThat(count("SELECT count(*) FROM modification_requests WHERE order_id = ? AND status = 'REJECTED'", ids[0])).isEqualTo(1);
    }

    @Test
    @DisplayName("PRD-020 AC-2.3 refundDecisions 列出非本訂單 SUBMITTED 退款的 id 一律忽略；格式錯（UUID 不合法、exported 缺漏、同一 paymentId 重複）→ G6 400 field=refundDecisions")
    void refundDecisionFormat() throws Exception {
        UUID[] ids = servedDisputed();
        String r1 = UUID.randomUUID().toString();
        for (Object bad : List.of(
                List.of(Map.of("paymentId", "not-a-uuid", "exported", true)),
                List.of(Map.of("paymentId", r1)),
                List.of(Map.of("paymentId", r1, "exported", true), Map.of("paymentId", r1, "exported", false)))) {
            mediate(ids[0], req("basis", "x", "refundDecisions", bad)).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.payload.field").value("refundDecisions"));
        }
        assertThat(orderStatus(ids[0])).isEqualTo("DISPUTED");
        mediate(ids[0], req("basis", "x", "refundDecisions", List.of(Map.of("paymentId", r1, "exported", true))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.adjustmentPaymentIds.length()").value(0));
    }

    @Test
    @DisplayName("PRD-020 AC-2.4 有 IN_PROGRESS 行程 → 409 VISITS_NOT_FINISHED（visitIds=[V1]）；訂單、行程、變更、payment、待辦不變，order_logs 不新增")
    void visitInProgress() throws Exception {
        UUID orderId = confirmedOrder(d1(), d1().plusDays(1));
        UUID v1 = visitIds(orderId, "PENDING").get(0);
        startVisit(v1);
        markServiceDisputed(orderId);
        Map<String, Object> before = orderState(orderId);
        mediate(orderId, req("basis", "x", "adjustment", Map.of("amount", 100))).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("VISITS_NOT_FINISHED"))
                .andExpect(jsonPath("$.payload.visitIds.length()").value(1))
                .andExpect(jsonPath("$.payload.visitIds[0]").value(v1.toString()));
        assertThat(orderState(orderId)).isEqualTo(before);
    }

    @Test
    @DisplayName("PRD-020 AC-2.5 欄位驗證：basis 缺 / 空字串 / 只有空白（含 U+3000）/ 501 code point → 400 field=basis；adjustment.amount 0 / 1,000,000 / 負數 / 小數（100.5、100.0）→ 400 field=adjustment.amount；每個 400 資料不變；basis 恰 500 字（前後空白 strip）+ 調解退款 1 → 200")
    void fieldValidation() throws Exception {
        UUID[] ids = servedDisputed();
        Map<String, Object> before = orderState(ids[0]);
        for (Map<String, Object> bad : List.of(req(), req("basis", ""), req("basis", " 　  "), req("basis", "字".repeat(501)),
                req("basis", null), req("basis", "😀".repeat(501)))) {
            mediate(ids[0], bad).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.payload.field").value("basis"));
        }
        for (Object amount : List.of(0, 1_000_000, -1)) {
            mediate(ids[0], req("basis", "x", "adjustment", Map.of("amount", amount))).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.payload.field").value("adjustment.amount"));
        }
        for (String literal : List.of("100.5", "100.0")) {
            mediate(ids[0], "{\"basis\":\"x\",\"adjustment\":{\"amount\":" + literal + "}}").andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.payload.field").value("adjustment.amount"));
        }
        mediate(ids[0], req("basis", "x", "adjustment", Map.of())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("adjustment.amount"));
        assertThat(orderState(ids[0])).isEqualTo(before);
        String basis500 = "😀" + "字".repeat(499);
        mediate(ids[0], req("basis", "　 " + basis500 + " ", "adjustment", Map.of("amount", 1))).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT payload->>'basis' FROM order_logs WHERE order_id = ? AND action_type = 'ORDER_MEDIATED'", String.class, ids[0]))
                .isEqualTo(basis500);
    }

    @Test
    @DisplayName("PRD-020 AC-2.5 / SD-ORDER E29 過渡（M35）：只帶 adjustment.basis → 當作 basis；兩者並存以頂層為準；頂層為空字串不退回 → 400 field=basis")
    void transitionalAdjustmentBasis() throws Exception {
        UUID[] a = servedDisputed();
        mediate(a[0], req("basis", "", "adjustment", Map.of("amount", 100, "basis", "舊欄位"))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("basis"));
        mediate(a[0], req("adjustment", Map.of("amount", 100, "basis", "　 "))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("basis"));
        mediate(a[0], req("adjustment", Map.of("amount", 100, "basis", " 舊前端依據 "))).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT payload->>'basis' FROM order_logs WHERE order_id = ? AND action_type = 'ORDER_MEDIATED'", String.class, a[0]))
                .isEqualTo("舊前端依據");
        assertThat(jdbc.queryForObject("SELECT adjustment_basis FROM payments WHERE order_id = ? AND purpose = 'ADMIN_ADJUSTMENT'", String.class, a[0]))
                .isEqualTo("舊前端依據");

        UUID[] b = servedDisputed();
        mediate(b[0], req("basis", "頂層依據", "adjustment", Map.of("amount", 100, "basis", "舊欄位"))).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT payload->>'basis' FROM order_logs WHERE order_id = ? AND action_type = 'ORDER_MEDIATED'", String.class, b[0]))
                .isEqualTo("頂層依據");
        assertThat(jdbc.queryForObject("SELECT adjustment_basis FROM payments WHERE order_id = ? AND purpose = 'ADMIN_ADJUSTMENT'", String.class, b[0]))
                .isEqualTo("頂層依據");
    }

    @Test
    @DisplayName("PRD-020 AC-2.7 冪等：同 key 同內容兩次皆 200 且回應相同，ADMIN_ADJUSTMENT / ORDER_MEDIATED / 每方通知各 1；同 key 改金額 → 422 IDEMPOTENCY_KEY_REUSED；不帶 key → 400 field=Idempotency-Key")
    void idempotency() throws Exception {
        UUID[] ids = servedDisputed();
        mediate(ids[0], adminToken(), null, req("basis", "x", "adjustment", Map.of("amount", 500))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("Idempotency-Key"));
        String k = key();
        Map<String, Object> req = req("basis", "雙方同意退還第二天費用", "adjustment", Map.of("amount", 500));
        String first = mediate(ids[0], adminToken(), k, req).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String second = mediate(ids[0], adminToken(), k, req).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(second)).isEqualTo(json.readTree(first));
        assertThat(count("SELECT count(*) FROM payments WHERE order_id = ? AND purpose = 'ADMIN_ADJUSTMENT'", ids[0])).isEqualTo(1);
        assertThat(logActions(ids[0]).stream().filter("ORDER_MEDIATED"::equals).count()).isEqualTo(1);
        assertThat(notifications(ids[0], "ORDER_MEDIATED")).hasSize(2);
        mediate(ids[0], adminToken(), k, req("basis", "雙方同意退還第二天費用", "adjustment", Map.of("amount", 400)))
                .andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_KEY_REUSED"));
    }

    // ------------------------------------------------------------------ PRD-020 子模組 3（通知）

    @Test
    @DisplayName("PRD-020 AC-3.1 ORDER_MEDIATED：O15 雙方各 1 則、ORDER_AFFAIR、非 mandatory、內容「平台已完成此訂單的調解，結果：已結案」；飼主關閉 Email → SKIPPED_PREFERENCE、保母 PENDING；O17 內容「結果：已取消」")
    void mediatedNotification() throws Exception {
        emailOff(owner);
        UUID[] ids = servedDisputed();
        mediate(ids[0], req("basis", "x", "adjustment", Map.of("amount", 500))).andExpect(status().isOk());
        List<Map<String, Object>> n = notifications(ids[0], "ORDER_MEDIATED");
        assertThat(n).hasSize(2);
        for (Map<String, Object> row : n) {
            assertThat(row).containsEntry("category", "ORDER_AFFAIR").containsEntry("mandatory", false)
                    .containsEntry("content", "平台已完成此訂單的調解，結果：已結案");
            assertThat(row.get("email_status")).isEqualTo(owner.equals(row.get("user_id")) ? "SKIPPED_PREFERENCE" : "PENDING");
        }
        assertThat(n.stream().map(r -> r.get("user_id")).toList()).containsExactlyInAnyOrder(owner, sitter);

        UUID[] c = unservedDisputed();
        mediate(c[0], req("basis", "x")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CANCELLED"));
        assertThat(notifications(c[0], "ORDER_MEDIATED")).hasSize(2)
                .allSatisfy(row -> assertThat(row).containsEntry("content", "平台已完成此訂單的調解，結果：已取消"));
    }

    @Test
    @DisplayName("PRD-020 AC-3.2 作廢 SUBMITTED 補款：補款 VOID、無新 payment；雙方各 1 則 ORDER_MEDIATED（Email 依偏好 → SKIPPED_PREFERENCE）與 1 則 SUPPLEMENT_VOIDED_BY_ADMIN（mandatory → PENDING）")
    void supplementVoided() throws Exception {
        UUID[] ids = awaitingSupplement();
        submitProof(ids[0], ids[1], ownerToken());
        advance(Duration.ofHours(72));
        paymentDispute(ids[0], sitterToken(), "未核對").andExpect(status().isOk());
        emailOff(owner);
        emailOff(sitter);
        int paymentsBefore = count("SELECT count(*) FROM payments WHERE order_id = ?", ids[0]);
        mediate(ids[0], req("basis", "此筆補款由雙方自行處理")).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT status FROM payments WHERE id = ?", String.class, ids[1])).isEqualTo("VOID");
        assertThat(count("SELECT count(*) FROM payments WHERE order_id = ?", ids[0])).isEqualTo(paymentsBefore);
        assertThat(notifications(ids[0], "ORDER_MEDIATED")).hasSize(2)
                .allSatisfy(row -> assertThat(row).containsEntry("email_status", "SKIPPED_PREFERENCE"));
        List<Map<String, Object>> voided = notifications(ids[0], "SUPPLEMENT_VOIDED_BY_ADMIN");
        assertThat(voided).hasSize(2).allSatisfy(row -> assertThat(row).containsEntry("mandatory", true).containsEntry("email_status", "PENDING"));
        assertThat(voided.stream().map(r -> r.get("user_id")).toList()).containsExactlyInAnyOrder(owner, sitter);
    }

    @Test
    @DisplayName("PRD-020 AC-3.5 寫入 ORDER_MEDIATED 通知後交易失敗 → 500 INTERNAL_ERROR；訂單仍 DISPUTED、V2 仍 PENDING、無 ADMIN_ADJUSTMENT、待辦仍 OPEN、order_logs 與通知 0 筆新增、冪等紀錄刪除")
    void enqueueFailureRollsBack() throws Exception {
        UUID[] ids = servedDisputed();
        Map<String, Object> before = orderState(ids[0]);
        doAnswer(inv -> {
            Object id = inv.callRealMethod();
            if ("ORDER_MEDIATED".equals(((NotificationCommand) inv.getArgument(0)).type())) {
                throw new IllegalStateException("outbox write failed (test)");
            }
            return id;
        }).when(AopTestUtils.<NotificationService>getUltimateTargetObject(notificationService)).enqueue(any());
        String k = key();
        mediate(ids[0], adminToken(), k, req("basis", "x", "adjustment", Map.of("amount", 500))).andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));
        assertThat(orderState(ids[0])).isEqualTo(before);
        assertThat(orderStatus(ids[0])).isEqualTo("DISPUTED");
        assertThat(jdbc.queryForObject("SELECT status FROM visits WHERE id = ?", String.class, ids[2])).isEqualTo("PENDING");
        assertThat(count("SELECT count(*) FROM payments WHERE order_id = ? AND purpose = 'ADMIN_ADJUSTMENT'", ids[0])).isZero();
        assertThat(jdbc.queryForObject("SELECT status FROM admin_tasks WHERE id = ?", String.class, ids[3])).isEqualTo("OPEN");
        assertThat(count("SELECT count(*) FROM idempotency_records WHERE idempotency_key = ?", k)).isZero();
    }
}
