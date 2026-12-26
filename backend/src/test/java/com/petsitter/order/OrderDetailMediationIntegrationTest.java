package com.petsitter.order;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** E2 / E27 {@code mediation}（SD-ORDER §10.3 OrderDetailMediationIntegrationTest；PRD-020 AC-3.3、AC-3.4）。 */
@DisplayName("E2 / E27 OrderDetailMediationIntegrationTest")
class OrderDetailMediationIntegrationTest extends AdminMediationTestBase {

    @Autowired
    private EntityManagerFactory emf;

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
}
