package com.petsitter.order;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** E2 / E27 {@code mediation}、E18 / E19 / E27 {@code endedReason}（SD-ORDER §10.3 OrderDetailMediationIntegrationTest；PRD-020 AC-3.3、AC-3.4、AC-3.6、AC-3.7）。 */
@DisplayName("E2 / E27 OrderDetailMediationIntegrationTest")
class OrderDetailMediationIntegrationTest extends AdminMediationTestBase {

    @Autowired
    private EntityManagerFactory emf;
    @Value("${app.security.internal-secret}")
    private String cronSecret;

    private OffsetDateTime col(String column, UUID orderId) {
        return jdbc.queryForObject("SELECT " + column + " FROM orders WHERE id = ?", OffsetDateTime.class, orderId);
    }

    /** 三方（OWNER / SITTER E2、ADMIN E27）的 mediation 必須相同；回傳其一。 */
    private JsonNode sameMediation(UUID orderId) throws Exception {
        JsonNode o = detail(orderId, ownerToken()).get("mediation");
        JsonNode s = detail(orderId, sitterToken()).get("mediation");
        JsonNode a = adminDetail(orderId).get("mediation");
        assertThat(o).isNotNull();
        assertThat(s).isEqualTo(o);
        assertThat(a).isEqualTo(o);
        return o;
    }

    @Test
    @DisplayName("PRD-020 AC-3.3 O15：E2（OWNER / SITTER）與 E27 回相同 mediation：outcome=COMPLETED、basis 全文、adjustments 依 created_at → EXPORTED_REFUND 先於 MANUAL → id 正序且 source（EXPORTED_REFUND 補登 / MANUAL）；mediatedAt = orders.completed_at（不是 log created_at）")
    void o15Mediation() throws Exception {
        UUID[] ids = awaitingRefund();
        finishVisit(visitIds(ids[0], "PENDING").get(0), true);
        submitProof(ids[0], ids[1], sitterToken());
        paymentDispute(ids[0], ownerToken(), "x").andExpect(status().isOk());
        String basis = "雙方同意退還第二天費用".repeat(10);
        mediate(ids[0], Map.of("basis", basis, "refundDecisions", List.of(Map.of("paymentId", ids[1].toString(), "exported", true)),
                "adjustment", Map.of("amount", 1000))).andExpect(status().isOk());
        // 讓終態時間與 log created_at 必然不同，證明 mediatedAt 取 completed_at
        jdbc.update("UPDATE orders SET completed_at = completed_at + interval '7 minutes' WHERE id = ?", ids[0]);
        JsonNode m = sameMediation(ids[0]);
        assertThat(m.get("outcome").asString()).isEqualTo("COMPLETED");
        assertThat(m.get("basis").asString()).isEqualTo(basis);
        assertThat(OffsetDateTime.parse(m.get("mediatedAt").asString())).isEqualTo(col("completed_at", ids[0]));
        OffsetDateTime logAt = jdbc.queryForObject("SELECT created_at FROM order_logs WHERE order_id = ? AND action_type = 'ORDER_MEDIATED'",
                OffsetDateTime.class, ids[0]);
        assertThat(OffsetDateTime.parse(m.get("mediatedAt").asString())).isNotEqualTo(logAt);
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT id, amount, source_payment_id FROM payments WHERE order_id = ? "
                + "AND purpose = 'ADMIN_ADJUSTMENT' ORDER BY created_at, (source_payment_id IS NULL), id", ids[0]);
        assertThat(m.get("adjustments").size()).isEqualTo(2).isEqualTo(rows.size());
        for (int i = 0; i < rows.size(); i++) {
            JsonNode adj = m.get("adjustments").get(i);
            assertThat(adj.get("paymentId").asString()).isEqualTo(rows.get(i).get("id").toString());
            assertThat(adj.get("amount").asInt()).isEqualTo(rows.get(i).get("amount"));
            assertThat(adj.get("source").asString()).isEqualTo(rows.get(i).get("source_payment_id") == null ? "MANUAL" : "EXPORTED_REFUND");
        }
        List<String> sources = new java.util.ArrayList<>();
        m.get("adjustments").forEach(adj -> sources.add(adj.get("source").asString()));
        assertThat(sources).containsExactlyInAnyOrder("MANUAL", "EXPORTED_REFUND");
        assertThat(detail(ids[0], ownerToken()).get("allowedActions").size()).isZero();
    }

    @Test
    @DisplayName("PRD-020 AC-3.3 M37 adjustments 排序：同一 created_at 的 1 筆 MANUAL（UUID 最小）+ 2 筆 EXPORTED_REFUND → 補登在前（彼此依 id，無號序）、MANUAL 最後；不同 created_at 時依時間（MANUAL 較早即排第一）；E2（OWNER / SITTER）與 E27 相同")
    void adjustmentOrder() throws Exception {
        UUID[] ids = awaitingRefund();
        finishVisit(visitIds(ids[0], "PENDING").get(0), true);
        submitProof(ids[0], ids[1], sitterToken());
        paymentDispute(ids[0], ownerToken(), "x").andExpect(status().isOk());
        mediate(ids[0], Map.of("basis", "排序", "refundDecisions", List.of(Map.of("paymentId", ids[1].toString(), "exported", true)),
                "adjustment", Map.of("amount", 1000))).andExpect(status().isOk());
        UUID manual = UUID.fromString("00000000-0000-4000-8000-000000000000");
        // 第一筆補登 id 改為 1000…、另造一筆以 INITIAL 為來源的補登 id = ffff…（UUID.compareTo 有號比較會把 ffff… 排在前，藉此驗無號序）
        UUID exportedLow = UUID.fromString("10000000-0000-4000-8000-000000000000");
        UUID exportedHigh = UUID.fromString("ffffffff-ffff-4fff-8fff-ffffffffffff");
        jdbc.update("UPDATE payments SET id = ? WHERE order_id = ? AND purpose = 'ADMIN_ADJUSTMENT' AND source_payment_id IS NULL", manual, ids[0]);
        jdbc.update("UPDATE payments SET id = ? WHERE order_id = ? AND purpose = 'ADMIN_ADJUSTMENT' AND source_payment_id IS NOT NULL",
                exportedLow, ids[0]);
        jdbc.update("INSERT INTO payments (id, order_id, source_payment_id, direction, purpose, method, amount, status, adjustment_basis, "
                + "verified_at, verified_by, created_by, created_at, updated_at) SELECT ?, order_id, "
                + "(SELECT id FROM payments WHERE order_id = ? AND purpose = 'INITIAL'), direction, purpose, method, 200, status, "
                + "adjustment_basis, verified_at, verified_by, created_by, created_at, updated_at FROM payments WHERE id = ?",
                exportedHigh, ids[0], exportedLow);
        OffsetDateTime at = OffsetDateTime.parse("2026-12-20T10:00:00Z");
        jdbc.update("UPDATE payments SET created_at = ? WHERE order_id = ? AND purpose = 'ADMIN_ADJUSTMENT'", at, ids[0]);
        assertThat(adjustmentIds(sameMediation(ids[0]))).containsExactly(exportedLow.toString(), exportedHigh.toString(), manual.toString());
        assertThat(adjustmentSources(sameMediation(ids[0]))).containsExactly("EXPORTED_REFUND", "EXPORTED_REFUND", "MANUAL");
        // E2 payments[] 維持原查詢順序（created_at → id）：同一 created_at 時 manual(0000) → exportedLow(1000) → exportedHigh(ffff)，
        // 與 adjustments 順序不同，證明排序只套在 adjustments 副本、沒漏到 paymentRows
        List<String> e2Adjustments = new java.util.ArrayList<>();
        detail(ids[0], ownerToken()).get("payments").forEach(p -> {
            if ("ADMIN_ADJUSTMENT".equals(p.get("purpose").asString())) {
                e2Adjustments.add(p.get("paymentId").asString());
            }
        });
        assertThat(e2Adjustments).containsExactly(manual.toString(), exportedLow.toString(), exportedHigh.toString());
        List<String> paymentOrder = jdbc.queryForList("SELECT id::text FROM payments WHERE order_id = ? ORDER BY created_at, id",
                String.class, ids[0]);
        List<String> e2Payments = new java.util.ArrayList<>();
        detail(ids[0], ownerToken()).get("payments").forEach(p -> e2Payments.add(p.get("paymentId").asString()));
        assertThat(e2Payments).containsExactlyElementsOf(paymentOrder);

        // 不同 created_at：時間優先於 source / id
        jdbc.update("UPDATE payments SET created_at = ? WHERE id = ?", at.minusSeconds(1), manual);
        jdbc.update("UPDATE payments SET created_at = ? WHERE id = ?", at.plusSeconds(1), exportedLow);
        assertThat(adjustmentIds(sameMediation(ids[0]))).containsExactly(manual.toString(), exportedHigh.toString(), exportedLow.toString());
    }

    private static List<String> adjustmentIds(JsonNode mediation) {
        List<String> out = new java.util.ArrayList<>();
        mediation.get("adjustments").forEach(adj -> out.add(adj.get("paymentId").asString()));
        return out;
    }

    private static List<String> adjustmentSources(JsonNode mediation) {
        List<String> out = new java.util.ArrayList<>();
        mediation.get("adjustments").forEach(adj -> out.add(adj.get("source").asString()));
        return out;
    }

    @Test
    @DisplayName("PRD-020 AC-3.4 O17 未登記調解退款：outcome=CANCELLED、adjustments 為空陣列、basis 全文、cancellation.reasonCode=ADMIN_MEDIATED；mediatedAt = orders.cancelled_at；E27 內容相同且無調解 / 作廢入口")
    void o17Mediation() throws Exception {
        UUID[] ids = unservedDisputed();
        mediate(ids[0], Map.of("basis", "服務未開始，雙方同意取消並全額退款")).andExpect(status().isOk());
        jdbc.update("UPDATE orders SET cancelled_at = cancelled_at + interval '7 minutes' WHERE id = ?", ids[0]);
        JsonNode m = sameMediation(ids[0]);
        assertThat(m.get("outcome").asString()).isEqualTo("CANCELLED");
        assertThat(m.get("basis").asString()).isEqualTo("服務未開始，雙方同意取消並全額退款");
        assertThat(m.get("adjustments").isArray()).isTrue();
        assertThat(m.get("adjustments").size()).isZero();
        assertThat(OffsetDateTime.parse(m.get("mediatedAt").asString())).isEqualTo(col("cancelled_at", ids[0]));
        JsonNode owner = detail(ids[0], ownerToken());
        assertThat(owner.get("cancellation").get("reasonCode").asString()).isEqualTo("ADMIN_MEDIATED");
        assertThat(owner.get("cancellation").get("cancelledBy").asString()).isEqualTo("ADMIN");
        JsonNode admin = adminDetail(ids[0]);
        assertThat(admin.get("allowedActions").size()).isZero();
        assertThat(admin.get("cancellation").get("reasonCode").asString()).isEqualTo("ADMIN_MEDIATED");
    }

    @Test
    @DisplayName("PRD-020 AC-3.3 舊資料（CQ-54）：payload \"basis\": null → 退回 MANUAL.adjustment_basis；缺鍵同樣退回；無 MANUAL → 不輸出 basis（其餘欄位照常）")
    void legacyBasisFallback() throws Exception {
        UUID[] a = servedDisputed();
        mediate(a[0], Map.of("basis", "舊依據", "adjustment", Map.of("amount", 300))).andExpect(status().isOk());
        jdbc.update("UPDATE order_logs SET payload = jsonb_set(payload, '{basis}', 'null'::jsonb) WHERE order_id = ? AND action_type = 'ORDER_MEDIATED'", a[0]);
        jdbc.update("UPDATE payments SET adjustment_basis = '手動調整的舊依據' WHERE order_id = ? AND purpose = 'ADMIN_ADJUSTMENT'", a[0]);
        assertThat(sameMediation(a[0]).get("basis").asString()).isEqualTo("手動調整的舊依據");
        jdbc.update("UPDATE order_logs SET payload = payload - 'basis' WHERE order_id = ? AND action_type = 'ORDER_MEDIATED'", a[0]);
        assertThat(sameMediation(a[0]).get("basis").asString()).isEqualTo("手動調整的舊依據");

        UUID[] b = unservedDisputed();
        mediate(b[0], Map.of("basis", "x")).andExpect(status().isOk());
        jdbc.update("UPDATE order_logs SET payload = jsonb_set(payload, '{basis}', 'null'::jsonb) WHERE order_id = ? AND action_type = 'ORDER_MEDIATED'", b[0]);
        JsonNode m = sameMediation(b[0]);
        assertThat(m.has("basis")).isFalse();
        assertThat(m.get("outcome").asString()).isEqualTo("CANCELLED");
        assertThat(m.get("adjustments").size()).isZero();
    }

    @Test
    @DisplayName("PRD-020 AC-3.3 O11 / O12 結案與非終態訂單不輸出 mediation；非調解結案的終態不查 order_logs ORDER_MEDIATED（Hibernate statement 計數：改 completed_by=ADMIN 後恰多 1 句）")
    void nonMediatedHasNoMediation() throws Exception {
        UUID confirmed = confirmedOrder(d1());
        assertThat(detail(confirmed, ownerToken()).has("mediation")).isFalse();
        UUID o11 = confirmedOrder(d1().plusDays(1));
        finishVisit(visitIds(o11, "PENDING").get(0), true);
        mvc.perform(postJson("/api/orders/{o}/complete", ownerToken(), key(), Map.of(), o11)).andExpect(status().isOk());
        assertThat(detail(o11, ownerToken()).has("mediation")).isFalse();
        assertThat(detail(o11, sitterToken()).has("mediation")).isFalse();
        long owner = statements(o11);
        jdbc.update("UPDATE orders SET completed_by = 'SYSTEM' WHERE id = ?", o11);
        assertThat(detail(o11, ownerToken()).has("mediation")).isFalse();
        assertThat(statements(o11)).isEqualTo(owner);
        jdbc.update("UPDATE orders SET completed_by = 'ADMIN' WHERE id = ?", o11);
        assertThat(statements(o11)).isEqualTo(owner + 1);
        assertThat(detail(o11, ownerToken()).has("mediation")).isFalse();
    }

    private long statements(UUID orderId) throws Exception {
        Statistics stats = emf.unwrap(SessionFactory.class).getStatistics();
        stats.setStatisticsEnabled(true);
        stats.clear();
        try {
            detail(orderId, ownerToken());
            return stats.getPrepareStatementCount();
        } finally {
            stats.setStatisticsEnabled(false);
        }
    }

    // ------------------------------------------------------------------ PRD-020 AC-3.6 endedReason（M39）

    private JsonNode e18(UUID orderId, String token) throws Exception {
        return body(mvc.perform(getAs("/api/orders/{o}/modifications", token, orderId)).andExpect(status().isOk()));
    }

    private JsonNode e19(UUID orderId, UUID modId, String token) throws Exception {
        return body(mvc.perform(getAs("/api/orders/{o}/modifications/{m}", token, orderId, modId)).andExpect(status().isOk()));
    }

    private static JsonNode row(JsonNode list, UUID modId) {
        for (JsonNode n : list) {
            if (n.get("modificationId").asString().equals(modId.toString())) {
                return n;
            }
        }
        throw new AssertionError("modification " + modId + " 不在清單中：" + list);
    }

    private ResultActions rejectMod(UUID orderId, UUID modId, String token, Map<String, Object> body) throws Exception {
        return mvc.perform(postJson("/api/orders/{o}/modifications/{m}/reject", token, key(), body, orderId, modId));
    }

    private JsonNode accept(UUID orderId, UUID modId) throws Exception {
        return body(mvc.perform(postJson("/api/orders/{o}/modifications/{m}/accept", ownerToken(), key(), Map.of(), orderId, modId))
                .andExpect(status().isOk()));
    }

    private void supplementExpiryCron() throws Exception {
        mvc.perform(post("/api/internal/cron/modifications/supplement-expiry").header("X-Internal-Secret", cronSecret))
                .andExpect(status().isOk());
    }

    private static void assertMediated(JsonNode n) {
        assertThat(n.get("status").asString()).isEqualTo("REJECTED");
        assertThat(n.get("endedReason").asString()).isEqualTo("ADMIN_MEDIATED");
    }

    /**
     * 對照案讓 ADMIN 可讀（AdminOrderAccessPolicy：DISPUTED 或曾有待辦）：以 SQL 補一筆已 RESOLVED 的待辦，不改訂單 / 變更狀態，
     * 也不產生 OPEN 待辦（不影響 allowedActions）。
     */
    private void makeAdminReadable(UUID orderId) {
        OffsetDateTime now = OffsetDateTime.now(clock);
        jdbc.update("INSERT INTO admin_tasks (id, type, order_id, status, resolution, resolved_at, opened_by, opened_by_role) "
                + "VALUES (?, 'SERVICE_DISPUTE', ?, 'RESOLVED', 'SITTER_VERIFIED', ?, ?, 'OWNER')", UUID.randomUUID(), orderId, now, owner);
    }

    /** E18（OWNER / SITTER / ADMIN）、E19（OWNER / SITTER / ADMIN）與 E27 modifications[] 中該筆皆不含 endedReason 鍵。 */
    private void assertNoEndedReasonAnywhere(UUID orderId, UUID modId) throws Exception {
        makeAdminReadable(orderId);
        for (String token : List.of(ownerToken(), sitterToken(), adminToken())) {
            assertThat(row(e18(orderId, token), modId).has("endedReason")).isFalse();
            assertThat(e19(orderId, modId, token).has("endedReason")).isFalse();
        }
        assertThat(row(adminDetail(orderId).get("modifications"), modId).has("endedReason")).isFalse();
    }

    @Test
    @DisplayName("PRD-020 AC-3.6 O15：同一訂單 M0（保母 E21 拒絕）+ M1（減少 V1、E23 同意 → AWAITING_REFUND → O14 → E29 O15）；M1 於 E18、E27、E19（OWNER / SITTER / ADMIN token）皆 status=REJECTED、endedReason=ADMIN_MEDIATED、allowedActions=[]、無 rejectReason；M0 回應不含 endedReason 鍵")
    void endedReasonO15() throws Exception {
        UUID orderId = confirmedOrder(d1(), d1().plusDays(1), d1().plusDays(2));
        List<UUID> vs = visitIds(orderId, "PENDING");
        UUID m0 = modificationId(modify(orderId, ownerToken(), Map.of("type", "CHANGE", "reason", "想取消一天",
                "removeVisitIds", List.of(vs.get(2).toString()))).andExpect(status().isCreated()));
        rejectMod(orderId, m0, sitterToken(), Map.of("reason", "那天可以照常服務")).andExpect(status().isOk());
        UUID m1 = modificationId(modify(orderId, sitterToken(), Map.of("type", "CHANGE", "reason", "減少一天",
                "removeVisitIds", List.of(vs.get(0).toString()))).andExpect(status().isCreated()));
        UUID refund = UUID.fromString(accept(orderId, m1).get("payment").get("paymentId").asString());
        finishVisit(vs.get(1), true);
        submitProof(orderId, refund, sitterToken());
        paymentDispute(orderId, ownerToken(), "退款有爭議").andExpect(status().isOk());
        mediate(orderId, Map.of("basis", "依匯出紀錄結案", "refundDecisions", List.of(Map.of("paymentId", refund.toString(), "exported", true))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMPLETED"));
        assertThat(jdbc.queryForMap("SELECT status, agreed_at IS NOT NULL AS agreed, reject_reason FROM modification_requests WHERE id = ?", m1))
                .containsEntry("status", "REJECTED").containsEntry("agreed", true).containsEntry("reject_reason", null);

        // E18（三種 token）與 E27
        for (String token : List.of(ownerToken(), sitterToken(), adminToken())) {
            JsonNode list = e18(orderId, token);
            assertMediated(row(list, m1));
            assertThat(row(list, m0).get("status").asString()).isEqualTo("REJECTED");
            assertThat(row(list, m0).has("endedReason")).isFalse();
        }
        JsonNode e27 = adminDetail(orderId).get("modifications");
        assertMediated(row(e27, m1));
        assertThat(row(e27, m0).has("endedReason")).isFalse();
        assertThat(row(e27, m1)).isEqualTo(row(e18(orderId, ownerToken()), m1));

        // E19：OWNER / SITTER / ADMIN
        for (String token : List.of(ownerToken(), sitterToken(), adminToken())) {
            JsonNode d = e19(orderId, m1, token);
            assertMediated(d);
            assertThat(d.get("allowedActions").isArray()).isTrue();
            assertThat(d.get("allowedActions").size()).isZero();
            assertThat(d.has("rejectReason")).isFalse();
            JsonNode d0 = e19(orderId, m0, token);
            assertThat(d0.get("status").asString()).isEqualTo("REJECTED");
            assertThat(d0.has("endedReason")).isFalse();
            assertThat(d0.get("rejectReason").asString()).isEqualTo("那天可以照常服務");
        }
    }

    @Test
    @DisplayName("PRD-020 AC-3.6 O17：M2（減少 V1、AWAITING_REFUND 未付 → O14 → E29 O17 CANCELLED）E19（OWNER）與 E18 endedReason=ADMIN_MEDIATED、allowedActions=[]")
    void endedReasonO17() throws Exception {
        UUID[] ids = awaitingRefund();
        UUID m2 = UUID.fromString(e18(ids[0], ownerToken()).get(0).get("modificationId").asString());
        paymentDispute(ids[0], ownerToken(), "x").andExpect(status().isOk());
        mediate(ids[0], Map.of("basis", "服務未開始，雙方同意取消")).andExpect(status().isOk());
        assertThat(orderStatus(ids[0])).isEqualTo("CANCELLED");
        JsonNode d = e19(ids[0], m2, ownerToken());
        assertMediated(d);
        assertThat(d.get("allowedActions").size()).isZero();
        assertMediated(row(e18(ids[0], ownerToken()), m2));
        assertMediated(row(adminDetail(ids[0]).get("modifications"), m2));
    }

    @Test
    @DisplayName("PRD-020 AC-3.6 對照：飼主 E21 拒絕 QUOTED、SETTLED（退款確認）、AWAITING_SUPPLEMENT → EXPIRED（C6）皆不含 endedReason 鍵（E18 / E19 各以 OWNER / SITTER / ADMIN token、E27；以 RESOLVED 待辦讓 ADMIN 可讀）")
    void endedReasonControls() throws Exception {
        // 飼主 E21 拒絕 QUOTED（T4 OWNER）
        UUID a = confirmedOrder(d1(), d1().plusDays(1));
        UUID quoted = modificationId(modify(a, sitterToken(), Map.of("type", "CHANGE", "reason", "x",
                "removeVisitIds", List.of(visitIds(a, "PENDING").get(0).toString()))).andExpect(status().isCreated()));
        rejectMod(a, quoted, ownerToken(), Map.of()).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT status FROM modification_requests WHERE id = ?", String.class, quoted)).isEqualTo("REJECTED");
        assertNoEndedReasonAnywhere(a, quoted);

        // SETTLED：減少一天 → AWAITING_REFUND → 保母上傳、飼主確認 → SETTLED（agreed_at 非 null 但非 REJECTED）
        UUID[] b = awaitingRefund();
        UUID settled = UUID.fromString(e18(b[0], ownerToken()).get(0).get("modificationId").asString());
        UUID sub = submitProof(b[0], b[1], sitterToken());
        verify(b[0], b[1], sub, ownerToken()).andExpect(status().isOk());
        assertThat(jdbc.queryForMap("SELECT status, agreed_at IS NOT NULL AS agreed FROM modification_requests WHERE id = ?", settled))
                .containsEntry("status", "SETTLED").containsEntry("agreed", true);
        assertNoEndedReasonAnywhere(b[0], settled);

        // C6：AWAITING_SUPPLEMENT 補款 UNPAID 逾時 → EXPIRED（agreed_at 非 null 但非 REJECTED）
        UUID[] c = awaitingSupplement();
        UUID expired = UUID.fromString(e18(c[0], ownerToken()).get(0).get("modificationId").asString());
        advance(Duration.ofHours(72));
        supplementExpiryCron();
        assertThat(jdbc.queryForMap("SELECT status, agreed_at IS NOT NULL AS agreed FROM modification_requests WHERE id = ?", expired))
                .containsEntry("status", "EXPIRED").containsEntry("agreed", true);
        assertNoEndedReasonAnywhere(c[0], expired);
    }

    @Test
    @DisplayName("PRD-020 AC-3.6 SYSTEM 退款列（T9）經 E29 結束亦為 ADMIN_MEDIATED；其來源 EXPIRED 變更不含 endedReason（E18、E19 OWNER / ADMIN、E27）")
    void endedReasonSystemRefund() throws Exception {
        UUID orderId = confirmedOrder(d1(), d1().plusDays(1), d1().plusDays(2));
        List<UUID> vs = visitIds(orderId, "PENDING");
        UUID source = modificationId(modify(orderId, sitterToken(), Map.of("type", "CHANGE", "reason", "x",
                "removeVisitIds", List.of(vs.get(0).toString()),
                "addItems", List.of(addItem(d1().plusDays(10), planA, 1, petA), addItem(d1().plusDays(11), planA, 1, petA))))
                .andExpect(status().isCreated()));
        accept(orderId, source);
        advance(Duration.ofHours(72));
        supplementExpiryCron();
        UUID sys = jdbc.queryForObject("SELECT id FROM modification_requests WHERE source_modification_id = ? AND initiated_by = 'SYSTEM' "
                + "AND status = 'AWAITING_REFUND'", UUID.class, source);
        assertThat(e19(orderId, sys, ownerToken()).has("endedReason")).isFalse();
        paymentDispute(orderId, ownerToken(), "x").andExpect(status().isOk());
        mediate(orderId, Map.of("basis", "系統退款由平台處理")).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT status FROM modification_requests WHERE id = ?", String.class, sys)).isEqualTo("REJECTED");

        JsonNode list = e18(orderId, ownerToken());
        assertMediated(row(list, sys));
        assertThat(row(list, sys).get("initiatedBy").asString()).isEqualTo("SYSTEM");
        assertThat(row(list, source).get("status").asString()).isEqualTo("EXPIRED");
        assertThat(row(list, source).has("endedReason")).isFalse();
        for (String token : List.of(ownerToken(), adminToken())) {
            JsonNode d = e19(orderId, sys, token);
            assertMediated(d);
            assertThat(d.get("allowedActions").size()).isZero();
            assertThat(e19(orderId, source, token).has("endedReason")).isFalse();
        }
        JsonNode e27 = adminDetail(orderId).get("modifications");
        assertMediated(row(e27, sys));
        assertThat(row(e27, source).has("endedReason")).isFalse();
    }

    // ------------------------------------------------------------------ PRD-020 AC-3.7 調解結束變更的差額（M40）

    /** E19 議定金額三欄（OWNER / SITTER token 必須相同）。 */
    private List<Integer> agreedAmounts(UUID orderId, UUID modId) throws Exception {
        List<Integer> owner = amounts(e19(orderId, modId, ownerToken()));
        assertThat(amounts(e19(orderId, modId, sitterToken()))).isEqualTo(owner);
        return owner;
    }

    private static List<Integer> amounts(JsonNode d) {
        return List.of(d.get("newTotalAmount").asInt(), d.get("netPaid").asInt(), d.get("diff").asInt());
    }

    @Test
    @DisplayName("PRD-020 AC-3.7 E19 newTotalAmount / netPaid / diff 為議定值、調解前後相同（OWNER / SITTER token）：M1 差額 −500（AWAITING_REFUND，E29 退款 exported=true 等額補登 ADMIN_ADJUSTMENT，實際已收淨額 1000 但 netPaid 仍 1500）→ O15；MS 差額 +500（AWAITING_SUPPLEMENT，補款 SUBMITTED）→ O17 CANCELLED")
    void mediatedDiffUnchanged() throws Exception {
        // M1：3 天 1500 → 減少一天，差額 −500
        UUID[] r = awaitingRefund();
        UUID m1 = UUID.fromString(e18(r[0], ownerToken()).get(0).get("modificationId").asString());
        List<Integer> before = agreedAmounts(r[0], m1);
        assertThat(before).containsExactly(1000, 1500, -500);
        finishVisit(visitIds(r[0], "PENDING").get(0), true);
        submitProof(r[0], r[1], sitterToken());
        paymentDispute(r[0], ownerToken(), "退款有爭議").andExpect(status().isOk());
        mediate(r[0], Map.of("basis", "依匯出紀錄結案", "refundDecisions", List.of(Map.of("paymentId", r[1].toString(), "exported", true))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMPLETED"));
        assertThat(jdbc.queryForObject("SELECT amount FROM payments WHERE order_id = ? AND purpose = 'ADMIN_ADJUSTMENT' "
                + "AND source_payment_id = ? AND status = 'VERIFIED'", Integer.class, r[0], r[1])).isEqualTo(500);
        assertThat(netPaid(r[0])).isEqualTo(1000);
        assertMediated(e19(r[0], m1, ownerToken()));
        assertThat(agreedAmounts(r[0], m1)).isEqualTo(before);

        // MS：2 天 1000 → 新增一天，差額 +500；補款 SUBMITTED → 保母 O14 → E29 O17
        UUID[] s = awaitingSupplement();
        UUID ms = UUID.fromString(e18(s[0], ownerToken()).get(0).get("modificationId").asString());
        List<Integer> beforeS = agreedAmounts(s[0], ms);
        assertThat(beforeS).containsExactly(1500, 1000, 500);
        submitProof(s[0], s[1], ownerToken());
        advance(Duration.ofHours(72));
        paymentDispute(s[0], sitterToken(), "未核對").andExpect(status().isOk());
        mediate(s[0], Map.of("basis", "服務未開始，雙方同意取消")).andExpect(status().isOk());
        assertThat(orderStatus(s[0])).isEqualTo("CANCELLED");
        assertMediated(e19(s[0], ms, ownerToken()));
        assertThat(agreedAmounts(s[0], ms)).isEqualTo(beforeS);
    }
}
