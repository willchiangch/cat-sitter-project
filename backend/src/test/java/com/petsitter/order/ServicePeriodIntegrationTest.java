package com.petsitter.order;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 服務期間口徑（SD-ORDER §6.3「服務期間口徑」、§2.4.2 ServicePeriodResolver、§10.3 ServicePeriodIntegrationTest；PRD-009 BR-27，M41）。
 * E2、E3、E4、E27、E30 各一組，每組三案例：
 * (a) 原首日行程經變更（減少，SETTLED）取消 → 下一個有效行程日 ~ 最晚有效行程日；
 * (b) 行程全部取消（O10 整筆取消）→ 原預約首末日（非 null）；
 * (c) 反例：D1 ~ D3，變更 SETTLED 新增 D4（MODIFICATION）後 O10 整筆取消 → D1 / D3（不是 D4）。
 * (b)(c) 以 PRO 保母 CANCEL_ALL 加價 300（取消費）使已收淨額 > 0，E30 才會列出。
 */
@DisplayName("PRD-009 BR-27 ServicePeriodIntegrationTest")
class ServicePeriodIntegrationTest extends AdminMediationTestBase {

    @Autowired
    private EntityManagerFactory emf;

    private LocalDate day(int i) {
        return d1().plusDays(i);
    }

    private UUID paymentOf(ResultActions accepted) throws Exception {
        return UUID.fromString(body(accepted.andExpect(status().isOk())).get("payment").get("paymentId").asString());
    }

    private ResultActions accept(UUID orderId, UUID modId) throws Exception {
        return mvc.perform(postJson("/api/orders/{o}/modifications/{m}/accept", ownerToken(), key(), Map.of(), orderId, modId));
    }

    private String modStatus(UUID modId) {
        return jdbc.queryForObject("SELECT status FROM modification_requests WHERE id = ?", String.class, modId);
    }

    /** (a) D1 ~ D3，保母減少 V1（D1）、飼主同意、退款確認 → SETTLED；訂單 CONFIRMED，有效行程 D2、D3。 */
    private UUID firstDayCancelled() throws Exception {
        UUID orderId = confirmedOrder(day(0), day(1), day(2));
        UUID v1 = visitIds(orderId, "PENDING").get(0);
        UUID mod = modificationId(modify(orderId, sitterToken(), Map.of("type", "CHANGE", "reason", "x",
                "removeVisitIds", List.of(v1.toString()))).andExpect(status().isCreated()));
        UUID pay = paymentOf(accept(orderId, mod));
        verify(orderId, pay, submitProof(orderId, pay, sitterToken()), ownerToken()).andExpect(status().isOk());
        assertThat(modStatus(mod)).isEqualTo("SETTLED");
        assertThat(orderStatus(orderId)).isEqualTo("CONFIRMED");
        assertThat(jdbc.queryForObject("SELECT first_service_date FROM orders WHERE id = ?", LocalDate.class, orderId))
                .as("orders.first_service_date 不變").isEqualTo(day(0));
        return orderId;
    }

    /** O10：保母 CANCEL_ALL 加價 300（取消費）、飼主同意、退款確認 → CANCELLED，已收淨額 300。 */
    private void cancelAllWithFee(UUID orderId) throws Exception {
        UUID mod = modificationId(modify(orderId, sitterToken(), Map.of("type", "CANCEL_ALL", "reason", "生病",
                "surchargeAmount", 300, "adjustmentReason", "取消費")).andExpect(status().isCreated()));
        UUID pay = paymentOf(accept(orderId, mod));
        verify(orderId, pay, submitProof(orderId, pay, sitterToken()), ownerToken()).andExpect(status().isOk())
                .andExpect(jsonPath("$.orderStatus").value("CANCELLED"));
        assertThat(netPaid(orderId)).isEqualTo(300);
        assertThat(count("SELECT count(*) FROM visits WHERE order_id = ? AND status <> 'CANCELLED'", orderId)).isZero();
    }

    /** (b) D1 ~ D3 → O10 整筆取消。 */
    private UUID allCancelled() throws Exception {
        UUID orderId = confirmedOrder(day(0), day(1), day(2));
        cancelAllWithFee(orderId);
        return orderId;
    }

    /** (c) D1 ~ D3 → 變更新增 D4（= D1 + 9，SETTLED，source=MODIFICATION）→ O10 整筆取消。 */
    private UUID addedThenCancelled() throws Exception {
        UUID orderId = confirmedOrder(day(0), day(1), day(2));
        UUID mod = modificationId(modify(orderId, sitterToken(), Map.of("type", "CHANGE", "reason", "x",
                "addItems", List.of(addItem(day(9), planA, 1, petA)))).andExpect(status().isCreated()));
        UUID pay = paymentOf(accept(orderId, mod));
        verify(orderId, pay, submitProof(orderId, pay, ownerToken()), sitterToken()).andExpect(status().isOk());
        assertThat(modStatus(mod)).isEqualTo("SETTLED");
        assertThat(count("SELECT count(*) FROM order_items WHERE order_id = ? AND source = 'MODIFICATION'", orderId)).isEqualTo(1);
        cancelAllWithFee(orderId);
        return orderId;
    }

    private static void assertPeriod(JsonNode n, LocalDate first, LocalDate last, String as) {
        assertThat(n.has("firstServiceDate")).as(as + " firstServiceDate 存在").isTrue();
        assertThat(n.has("lastServiceDate")).as(as + " lastServiceDate 存在").isTrue();
        assertThat(n.get("firstServiceDate").asString()).as(as + " first").isEqualTo(first.toString());
        assertThat(n.get("lastServiceDate").asString()).as(as + " last").isEqualTo(last.toString());
    }

    private Map<String, JsonNode> byId(JsonNode arr) {
        Map<String, JsonNode> m = new HashMap<>();
        arr.forEach(n -> m.put(n.get("orderId").asString(), n));
        return m;
    }

    private Map<String, JsonNode> listCards(String path, String token, String query) throws Exception {
        return byId(body(mvc.perform(getAs(path + "?" + query, token)).andExpect(status().isOk())).get("content"));
    }

    private String month() {
        return OffsetDateTime.now(clock).atZoneSameInstant(TAIPEI).toLocalDate().toString().substring(0, 7);
    }

    private Map<String, JsonNode> ledger() throws Exception {
        return byId(body(mvc.perform(getAs("/api/orders/sitter/ledger?month=" + month(), sitterToken())).andExpect(status().isOk()))
                .get("orders"));
    }

    private void makeAdminReadable(UUID orderId) {
        jdbc.update("INSERT INTO admin_tasks (id, type, order_id, status, resolution, resolved_at, opened_by, opened_by_role) "
                + "VALUES (?, 'SERVICE_DISPUTE', ?, 'RESOLVED', 'SITTER_VERIFIED', ?, ?, 'OWNER')", UUID.randomUUID(), orderId,
                OffsetDateTime.now(clock), owner);
    }

    private void markCompleted(UUID orderId) {
        jdbc.update("UPDATE orders SET status = 'COMPLETED', completed_by = 'SYSTEM', completed_at = ? WHERE id = ?",
                OffsetDateTime.now(clock), orderId);
    }

    private long statements(Callable<?> call) throws Exception {
        Statistics stats = emf.unwrap(SessionFactory.class).getStatistics();
        stats.setStatisticsEnabled(true);
        stats.clear();
        try {
            call.call();
            return stats.getPrepareStatementCount();
        } finally {
            stats.setStatisticsEnabled(false);
        }
    }

    // ------------------------------------------------------------------ E2

    @Test
    @DisplayName("PRD-009 AC-1.7 / AC-1.8 E2 服務期間：(a) 原首日被變更取消 → 下一個有效行程日；(b) O10 全取消 → 原預約首末日（非 null）；(c) 反例新增 D4 後 O10 → D1 / D3；O3 撤回亦退回原預約首末日；飼主 / 保母一致")
    void e2() throws Exception {
        UUID a = firstDayCancelled();
        UUID b = allCancelled();
        UUID c = addedThenCancelled();
        UUID withdrawn = book(day(4), day(6));
        mvc.perform(postJson("/api/orders/{id}/withdraw", ownerToken(), key(), Map.of("expectedStatus", "PENDING"), withdrawn))
                .andExpect(status().isOk());
        for (String token : List.of(ownerToken(), sitterToken())) {
            assertPeriod(detail(a, token), day(1), day(2), "(a)");
            JsonNode db = detail(b, token);
            assertPeriod(db, day(0), day(2), "(b)");
            assertThat(db.get("visits").size()).as("(b) visits[] 只列有效行程").isZero();
            assertPeriod(detail(c, token), day(0), day(2), "(c)");
            assertPeriod(detail(withdrawn, token), day(4), day(6), "O3");
        }
        // 有有效行程時 visits[] 與服務期間取自同一份資料
        JsonNode visits = detail(a, ownerToken()).get("visits");
        assertThat(visits.get(0).get("serviceDate").asString()).isEqualTo(day(1).toString());
        assertThat(visits.get(visits.size() - 1).get("serviceDate").asString()).isEqualTo(day(2).toString());
    }

    @Test
    @DisplayName("PRD-009 AC-1.8 E2 / E27 SQL 數：同一訂單有有效行程與行程全部取消（退回原預約首末日）時條數相同，resolver 不增加查詢")
    void e2AndE27NoExtraQuery() throws Exception {
        UUID orderId = confirmedOrder(day(0), day(1));
        makeAdminReadable(orderId);
        detail(orderId, ownerToken());
        long e2Effective = statements(() -> detail(orderId, ownerToken()));
        long e27Effective = statements(() -> adminDetail(orderId));
        jdbc.update("UPDATE visits SET status = 'CANCELLED', cancelled_at = now() WHERE order_id = ?", orderId);
        assertPeriod(detail(orderId, ownerToken()), day(0), day(1), "E2 全取消");
        assertPeriod(adminDetail(orderId), day(0), day(1), "E27 全取消");
        assertThat(statements(() -> detail(orderId, ownerToken()))).as("E2").isEqualTo(e2Effective);
        assertThat(statements(() -> adminDetail(orderId))).as("E27").isEqualTo(e27Effective);
    }

    // ------------------------------------------------------------------ E27

    @Test
    @DisplayName("PRD-009 AC-1.7 / AC-1.8 E27（可讀範圍 ADMIN）服務期間：(a) 原首日被變更取消 → D2 ~ D3；(b) O10 全取消 → D1 ~ D3；(c) 反例新增 D4 後 O10 → D1 / D3")
    void e27() throws Exception {
        UUID a = firstDayCancelled();
        UUID b = allCancelled();
        UUID c = addedThenCancelled();
        for (UUID id : List.of(a, b, c)) {
            makeAdminReadable(id);
        }
        assertPeriod(body(mvc.perform(getAs("/api/admin/orders/{o}", adminToken(), a)).andExpect(status().isOk())), day(1), day(2), "(a)");
        assertPeriod(adminDetail(b), day(0), day(2), "(b)");
        assertPeriod(adminDetail(c), day(0), day(2), "(c)");
    }

    // ------------------------------------------------------------------ E3

    @Test
    @DisplayName("PRD-009 AC-3.6 / AC-3.7 E3 飼主列表服務期間：tab=ACTIVE (a) 原首日被變更取消 → D2 ~ D3；tab=HISTORY (b) O10 全取消 → D1 ~ D3、(c) 反例新增 D4 後 O10 → D1 / D3")
    void e3() throws Exception {
        UUID a = firstDayCancelled();
        UUID b = allCancelled();
        UUID c = addedThenCancelled();
        assertPeriod(listCards("/api/orders/owner", ownerToken(), "tab=ACTIVE").get(a.toString()), day(1), day(2), "(a)");
        Map<String, JsonNode> history = listCards("/api/orders/owner", ownerToken(), "tab=HISTORY");
        assertPeriod(history.get(b.toString()), day(0), day(2), "(b)");
        assertPeriod(history.get(c.toString()), day(0), day(2), "(c)");
    }

    // ------------------------------------------------------------------ E4

    @Test
    @DisplayName("PRD-009 AC-3.6 / AC-3.7 E4 保母列表服務期間：tab=ACTIVE (a) 原首日被變更取消 → D2 ~ D3；tab=HISTORY (b) O10 全取消 → D1 ~ D3、(c) 反例新增 D4 後 O10 → D1 / D3")
    void e4() throws Exception {
        UUID a = firstDayCancelled();
        UUID b = allCancelled();
        UUID c = addedThenCancelled();
        assertPeriod(listCards("/api/orders/sitter", sitterToken(), "tab=ACTIVE").get(a.toString()), day(1), day(2), "(a)");
        Map<String, JsonNode> history = listCards("/api/orders/sitter", sitterToken(), "tab=HISTORY");
        assertPeriod(history.get(b.toString()), day(0), day(2), "(b)");
        assertPeriod(history.get(c.toString()), day(0), day(2), "(c)");
    }

    @Test
    @DisplayName("PRD-009 BR-27 資料異常：無有效行程且無 BOOKING 列 → 首末皆 orders.first_service_date（E3 / E4 / E2 不為 null）")
    void noBookingRowsFallsBackToFirstServiceDate() throws Exception {
        UUID orderId = fx.order(owner, sitter, "PENDING");
        LocalDate first = jdbc.queryForObject("SELECT first_service_date FROM orders WHERE id = ?", LocalDate.class, orderId);
        assertPeriod(listCards("/api/orders/owner", ownerToken(), "tab=EVALUATING").get(orderId.toString()), first, first, "E3");
        assertPeriod(listCards("/api/orders/sitter", sitterToken(), "tab=EVALUATING").get(orderId.toString()), first, first, "E4");
        assertPeriod(detail(orderId, ownerToken()), first, first, "E2");
    }

    @Test
    @DisplayName("PRD-009 AC-3.7 E3 批次 SQL 數（R8-1）：(i) size=1 / size=2 兩頁都只含有有效行程的訂單 → 條數相等；(ii) 兩頁都含無有效行程的訂單（1 筆 / 2 筆）→ 條數相等且恰為 (i) + 1（BOOKING 補查 1 條，不隨缺者筆數成長）")
    void e3BatchedStatementCount() throws Exception {
        for (int i = 0; i < 3; i++) {
            UUID o = confirmedOrder(day(i));
            markCompleted(o);
            jdbc.update("UPDATE orders SET completed_at = ? WHERE id = ?", OffsetDateTime.now(clock).minusDays(1).minusMinutes(i), o);
        }
        long one = statements(() -> listCards("/api/orders/owner", ownerToken(), "tab=HISTORY&size=1"));
        long two = statements(() -> listCards("/api/orders/owner", ownerToken(), "tab=HISTORY&size=2"));
        assertThat(two).as("(i) size=1 → %d、size=2 → %d".formatted(one, two)).isEqualTo(one);

        // 兩筆 O3 撤回（無有效行程、cancelled_at 較新 → 排在最前）
        UUID w1 = book(day(4));
        mvc.perform(postJson("/api/orders/{id}/withdraw", ownerToken(), key(), Map.of("expectedStatus", "PENDING"), w1)).andExpect(status().isOk());
        advance(Duration.ofMinutes(1));
        UUID w2 = book(day(5));
        mvc.perform(postJson("/api/orders/{id}/withdraw", ownerToken(), key(), Map.of("expectedStatus", "PENDING"), w2)).andExpect(status().isOk());
        Map<String, JsonNode> page2 = listCards("/api/orders/owner", ownerToken(), "tab=HISTORY&size=2");
        assertThat(page2.keySet()).containsExactlyInAnyOrder(w1.toString(), w2.toString());
        assertPeriod(page2.get(w1.toString()), day(4), day(4), "w1");
        assertThat(listCards("/api/orders/owner", ownerToken(), "tab=HISTORY&size=1").keySet()).containsExactly(w2.toString());
        long missingOne = statements(() -> listCards("/api/orders/owner", ownerToken(), "tab=HISTORY&size=1"));
        long missingTwo = statements(() -> listCards("/api/orders/owner", ownerToken(), "tab=HISTORY&size=2"));
        assertThat(missingTwo).as("(ii) 缺 1 筆 → %d、缺 2 筆 → %d".formatted(missingOne, missingTwo)).isEqualTo(missingOne);
        assertThat(missingOne).as("(ii) = (i) + 1").isEqualTo(one + 1);
    }

    // ------------------------------------------------------------------ E30

    @Test
    @DisplayName("PRD-009 AC-3.1 E30 帳務服務期間：(a) 原首日被變更取消的 COMPLETED → D2 ~ D3；(b) O10 全取消（已收淨額 > 0）→ D1 ~ D3；(c) 反例新增 D4 後 O10 → D1 / D3")
    void e30() throws Exception {
        UUID a = firstDayCancelled();
        markCompleted(a);
        UUID b = allCancelled();
        UUID c = addedThenCancelled();
        Map<String, JsonNode> rows = ledger();
        assertThat(rows.keySet()).contains(a.toString(), b.toString(), c.toString());
        assertPeriod(rows.get(a.toString()), day(1), day(2), "(a)");
        assertPeriod(rows.get(b.toString()), day(0), day(2), "(b)");
        assertPeriod(rows.get(c.toString()), day(0), day(2), "(c)");
    }

    @Test
    @DisplayName("PRD-009 AC-3.1 E30 批次 SQL 數（R8-1）：(i) 1 筆 / 2 筆都有有效行程 → 條數相等；淨額 0 的 CANCELLED（不列出）不觸發 BOOKING 補查；(ii) 含 1 筆 / 2 筆無有效行程（列出者）→ 條數相等且恰為 (i) + 1")
    void e30BatchedStatementCount() throws Exception {
        UUID c1 = confirmedOrder(day(0));
        markCompleted(c1);
        long one = statements(this::ledger);
        UUID c2 = confirmedOrder(day(1));
        markCompleted(c2);
        long two = statements(this::ledger);
        assertThat(two).as("(i) 1 筆 → %d、2 筆 → %d".formatted(one, two)).isEqualTo(one);

        UUID withdrawn = book(day(3));
        mvc.perform(postJson("/api/orders/{id}/withdraw", ownerToken(), key(), Map.of("expectedStatus", "PENDING"), withdrawn))
                .andExpect(status().isOk());
        assertThat(ledger().keySet()).doesNotContain(withdrawn.toString());
        assertThat(statements(this::ledger)).as("淨額 0 的 CANCELLED 不列、不補查").isEqualTo(one);

        UUID x1 = allCancelled();
        long missingOne = statements(this::ledger);
        UUID x2 = allCancelled();
        Map<String, JsonNode> rows = ledger();
        assertThat(rows.keySet()).contains(x1.toString(), x2.toString());
        long missingTwo = statements(this::ledger);
        assertThat(missingTwo).as("(ii) 缺 1 筆 → %d、缺 2 筆 → %d".formatted(missingOne, missingTwo)).isEqualTo(missingOne);
        assertThat(missingOne).as("(ii) = (i) + 1").isEqualTo(one + 1);
    }
}
