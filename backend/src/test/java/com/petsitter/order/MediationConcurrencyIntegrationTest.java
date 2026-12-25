package com.petsitter.order;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * E29 併發（SD-ORDER §10.3 MediationConcurrencyIntegrationTest；PRD-020 AC-2.6、AC-2.8）：Testcontainers PostgreSQL、
 * 兩條執行緒真打 API（不 mock 鎖），另以先後呼叫重現「誰先取得訂單鎖」的兩種結果。
 */
@DisplayName("E29 MediationConcurrencyIntegrationTest")
class MediationConcurrencyIntegrationTest extends AdminMediationTestBase {

    private int mediatedLogs(UUID orderId) {
        return count("SELECT count(*) FROM order_logs WHERE order_id = ? AND action_type = 'ORDER_MEDIATED'", orderId);
    }

    private List<Integer> adjustmentAmounts(UUID orderId) {
        return jdbc.queryForList("SELECT amount FROM payments WHERE order_id = ? AND purpose = 'ADMIN_ADJUSTMENT' ORDER BY amount",
                Integer.class, orderId);
    }

    @Test
    @DisplayName("PRD-020 AC-2.6 ADMIN-1 先成功（COMPLETED）後 ADMIN-2 以舊畫面送出（調解退款 300、不同 key）→ 409 ORDER_STATE_CONFLICT（currentStatus=COMPLETED）；只 1 筆 ORDER_MEDIATED 與 ADMIN-1 的 ADMIN_ADJUSTMENT")
    void secondAdminAfterFirst() throws Exception {
        UUID admin2 = fx.user("admin2-" + UUID.randomUUID() + "@test.com", "ADMIN");
        UUID[] ids = servedDisputed();
        mediate(ids[0], adminToken(), key(), Map.of("basis", "ADMIN-1 依據", "adjustment", Map.of("amount", 500)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMPLETED"));
        mediate(ids[0], bearer(admin2, "ADMIN"), key(), Map.of("basis", "ADMIN-2 依據", "adjustment", Map.of("amount", 300)))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ORDER_STATE_CONFLICT"))
                .andExpect(jsonPath("$.payload.currentStatus").value("COMPLETED"));
        assertThat(mediatedLogs(ids[0])).isEqualTo(1);
        assertThat(adjustmentAmounts(ids[0])).containsExactly(500);
        assertThat(jdbc.queryForObject("SELECT operator_user_id FROM order_logs WHERE order_id = ? AND action_type = 'ORDER_MEDIATED'",
                UUID.class, ids[0])).isEqualTo(admin);
    }

    @Test
    @DisplayName("PRD-020 AC-2.6 兩位 ADMIN 同時調解（兩執行緒、不同 key）：恰一方 200、另一方 409 ORDER_STATE_CONFLICT（currentStatus）；只 1 筆 ORDER_MEDIATED、只有勝方的 ADMIN_ADJUSTMENT、每方通知 1 則")
    void twoAdminsRace() throws Exception {
        UUID admin2 = fx.user("admin2-" + UUID.randomUUID() + "@test.com", "ADMIN");
        UUID[] ids = servedDisputed();
        int[] codes = race(
                () -> mediate(ids[0], adminToken(), key(), Map.of("basis", "ADMIN-1", "adjustment", Map.of("amount", 500))),
                () -> mediate(ids[0], bearer(admin2, "ADMIN"), key(), Map.of("basis", "ADMIN-2", "adjustment", Map.of("amount", 300))));
        assertThat(Arrays.stream(codes).filter(c -> c == 200).count()).isEqualTo(1);
        assertThat(Arrays.stream(codes).filter(c -> c == 409).count()).isEqualTo(1);
        assertThat(mediatedLogs(ids[0])).isEqualTo(1);
        int winnerAmount = codes[0] == 200 ? 500 : 300;
        assertThat(adjustmentAmounts(ids[0])).containsExactly(winnerAmount);
        assertThat(notifications(ids[0], "ORDER_MEDIATED")).hasSize(2);
        assertThat(orderStatus(ids[0])).isEqualTo("COMPLETED");
    }

    @Test
    @DisplayName("PRD-020 AC-2.8 保母先取得鎖（開始 V2）→ V2 IN_PROGRESS、調解 409 VISITS_NOT_FINISHED（visitIds=[V2]）；ADMIN 先取得鎖 → 調解 200 COMPLETED、V2 CANCELLED、保母開始 V2 → 409 ORDER_STATE_CONFLICT（currentStatus=COMPLETED）")
    void startVisitVsMediationOrdered() throws Exception {
        UUID[] a = servedDisputed();
        makeStartable(a[2]);
        tryStartVisit(a[0], a[2]).andExpect(status().isOk());
        mediate(a[0], Map.of("basis", "x")).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("VISITS_NOT_FINISHED"))
                .andExpect(jsonPath("$.payload.visitIds[0]").value(a[2].toString()));
        assertThat(jdbc.queryForObject("SELECT status FROM visits WHERE id = ?", String.class, a[2])).isEqualTo("IN_PROGRESS");
        assertThat(orderStatus(a[0])).isEqualTo("DISPUTED");

        UUID[] b = servedDisputed();
        makeStartable(b[2]);
        mediate(b[0], Map.of("basis", "x")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMPLETED"));
        assertThat(jdbc.queryForObject("SELECT status FROM visits WHERE id = ?", String.class, b[2])).isEqualTo("CANCELLED");
        tryStartVisit(b[0], b[2]).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ORDER_STATE_CONFLICT"))
                .andExpect(jsonPath("$.payload.currentStatus").value("COMPLETED"));
    }

    @Test
    @DisplayName("PRD-020 AC-2.8 保母開始 V2 與 ADMIN 調解兩執行緒同時送出：依鎖先後恰得兩種結果之一（開始 200 + 調解 409 VISITS_NOT_FINISHED，或調解 200 COMPLETED + 開始 409 ORDER_STATE_CONFLICT），不會兩者皆成功")
    void startVisitVsMediationRace() throws Exception {
        UUID[] ids = servedDisputed();
        makeStartable(ids[2]);
        int[] codes = race(() -> tryStartVisit(ids[0], ids[2]), () -> mediate(ids[0], Map.of("basis", "x")));
        String visit = jdbc.queryForObject("SELECT status FROM visits WHERE id = ?", String.class, ids[2]);
        if (codes[0] == 200) {
            assertThat(codes[1]).isEqualTo(409);
            assertThat(visit).isEqualTo("IN_PROGRESS");
            assertThat(orderStatus(ids[0])).isEqualTo("DISPUTED");
            assertThat(mediatedLogs(ids[0])).isZero();
        } else {
            assertThat(codes[0]).isEqualTo(409);
            assertThat(codes[1]).isEqualTo(200);
            assertThat(visit).isEqualTo("CANCELLED");
            assertThat(orderStatus(ids[0])).isEqualTo("COMPLETED");
            assertThat(mediatedLogs(ids[0])).isEqualTo(1);
        }
    }
}
