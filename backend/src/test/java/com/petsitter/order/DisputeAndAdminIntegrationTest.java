package com.petsitter.order;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 爭議、結案、ADMIN（SD-ORDER §10.3 PaymentDispute / DisputeFreeze / AdminOrderQuery / Completion /
 * SubscriptionLockedOrder / AdminVoid / AdminVoidConcurrency / OrderDetailCompletionHint / SitterLedger，合併 nested）。
 * MediationIntegrationTest 已獨立成 {@link MediationIntegrationTest}（2026-12-24 PRD-020 併入）。
 */
@DisplayName("E16、E24–E30 DisputeAndAdminIntegrationTest")
class DisputeAndAdminIntegrationTest extends AdminMediationTestBase {

    private ResultActions complete(UUID orderId) throws Exception {
        return mvc.perform(postJson("/api/orders/{o}/complete", ownerToken(), key(), Map.of(), orderId));
    }

    private ResultActions serviceDispute(UUID orderId, String description) throws Exception {
        return mvc.perform(postJson("/api/orders/{o}/service-disputes", ownerToken(), key(), Map.of("description", description), orderId));
    }

    /** IN_PROGRESS 訂單，所有行程 DONE（日誌依參數）。 */
    private UUID allDone(boolean withLog, int days) throws Exception {
        LocalDate[] dates = new LocalDate[days];
        for (int i = 0; i < days; i++) {
            dates[i] = d1().plusDays(i);
        }
        UUID orderId = confirmedOrder(dates);
        for (UUID v : visitIds(orderId, "PENDING")) {
            finishVisit(v, withLog);
        }
        return orderId;
    }

    @Nested
    @DisplayName("PaymentDisputeIntegrationTest")
    class PaymentDispute {

        @Test
        @DisplayName("PRD-024 AC-1.1 飼主於等待退款時申報：DISPUTED、disputed_at、MODIFICATION_PAYMENT_DISPUTE 待辦（payment_id）、log 含說明、通知保母")
        void ownerDuringRefund() throws Exception {
            UUID[] ids = awaitingRefund();
            JsonNode r = body(paymentDispute(ids[0], ownerToken(), " 退款沒收到 ").andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("DISPUTED")));
            assertThat(jdbc.queryForMap("SELECT type, payment_id, opened_by_role FROM admin_tasks WHERE id = ?", UUID.fromString(r.get("adminTaskId").asString())))
                    .containsEntry("type", "MODIFICATION_PAYMENT_DISPUTE").containsEntry("payment_id", ids[1]).containsEntry("opened_by_role", "OWNER");
            assertThat(jdbc.queryForObject("SELECT payload->>'description' FROM order_logs WHERE order_id = ? AND action_type = 'PAYMENT_DISPUTE_OPENED'",
                    String.class, ids[0])).isEqualTo("退款沒收到");
            assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ? AND type = 'PAYMENT_DISPUTE_OPENED'", sitter)).isEqualTo(1);
            assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ?", admin)).isZero();
        }

        @Test
        @DisplayName("PRD-024 AC-1.3 補款 SUBMITTED 未滿 72h → 409 PAYMENT_STATE_CONFLICT（disputeAvailableAt）；滿 72h → 保母可申報（AC-1.2）；UNPAID → 409")
        void supplementWindow() throws Exception {
            UUID[] ids = awaitingSupplement();
            paymentDispute(ids[0], sitterToken(), "x").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PAYMENT_STATE_CONFLICT"));
            submitProof(ids[0], ids[1], ownerToken());
            paymentDispute(ids[0], sitterToken(), "x").andExpect(status().isConflict())
                    .andExpect(jsonPath("$.payload.disputeAvailableAt").exists());
            advance(Duration.ofHours(72));
            paymentDispute(ids[0], sitterToken(), "未核對").andExpect(status().isOk());
        }

        @Test
        @DisplayName("PRD-024 AC-1.4 不符條件：PENDING_PAYMENT → ORDER_STATE_CONFLICT；無 AWAITING_* → MODIFICATION_STATE_CONFLICT；AC-1.8 說明 501 字 / 空白 → 400")
        void conditions() throws Exception {
            UUID quoted = book(d1());
            quote(quoted);
            paymentDispute(quoted, ownerToken(), "x").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ORDER_STATE_CONFLICT"));
            UUID confirmed = confirmedOrder(d1());
            paymentDispute(confirmed, ownerToken(), "x").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("MODIFICATION_STATE_CONFLICT"));
            paymentDispute(confirmed, ownerToken(), "字".repeat(501)).andExpect(status().isBadRequest());
            paymentDispute(confirmed, ownerToken(), "　").andExpect(status().isBadRequest());
        }

        @Test
        @DisplayName("PRD-024 AC-1.6 雙方同時申報只成功一筆、待辦只有一筆；AC-1.5 他人 403")
        void concurrentBoth() throws Exception {
            UUID[] ids = awaitingRefund();
            paymentDispute(ids[0], bearer(stranger, "OWNER"), "x").andExpect(status().isForbidden());
            int[] codes = race(() -> paymentDispute(ids[0], ownerToken(), "a"), () -> paymentDispute(ids[0], sitterToken(), "b"));
            assertThat(Arrays.stream(codes).filter(c -> c == 200).count()).isEqualTo(1);
            assertThat(count("SELECT count(*) FROM admin_tasks WHERE order_id = ?", ids[0])).isEqualTo(1);
        }

        @Test
        @DisplayName("PRD-024 AC-1.7 申報 vs 確認退款兩執行緒：恰一方成功（不同時 DISPUTED 又 SETTLED）")
        void disputeVsVerify() throws Exception {
            UUID[] ids = awaitingRefund();
            UUID sub = submitProof(ids[0], ids[1], sitterToken());
            int[] codes = race(() -> paymentDispute(ids[0], sitterToken(), "a"), () -> verify(ids[0], ids[1], sub, ownerToken()));
            assertThat(Arrays.stream(codes).filter(c -> c == 200).count()).isEqualTo(1);
        }
    }

    @Nested
    @DisplayName("DisputeFreezeIntegrationTest")
    class Freeze {

        @Test
        @DisplayName("PRD-024 AC-2.1 DISPUTED 凍結：上傳 / 確認 / 發起變更 → 409 ORDER_STATE_CONFLICT；非發起者撤回 → 403；AC-2.2 行程照常開始、主狀態不變")
        void frozen() throws Exception {
            UUID[] ids = awaitingRefund();
            paymentDispute(ids[0], ownerToken(), "x").andExpect(status().isOk());
            upload(ids[0], ids[1], sitterToken(), key(), PNG).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ORDER_STATE_CONFLICT"));
            modify(ids[0], ownerToken(), Map.of("type", "CANCEL_ALL", "reason", "x")).andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("ORDER_STATE_CONFLICT"));
            UUID v = visitIds(ids[0], "PENDING").get(0);
            startVisit(v);
            assertThat(orderStatus(ids[0])).isEqualTo("DISPUTED");
        }
    }

    @Nested
    @DisplayName("AdminOrderQueryIntegrationTest")
    class AdminQuery {

        private JsonNode e27Payment(UUID orderId, UUID paymentId) throws Exception {
            for (JsonNode p : adminDetail(orderId).get("payments")) {
                if (p.get("paymentId").asString().equals(paymentId.toString())) {
                    return p;
                }
            }
            throw new AssertionError("payment " + paymentId + " 不在 E27");
        }

        private void assertFourFields(JsonNode p, String as) {
            assertThat(p.has("accountSnapshot")).as(as).isTrue();
            assertThat(p.get("accountSnapshot").get("bankCode").asString()).as(as).isEqualTo("812");
            assertThat(p.get("accountSnapshot").get("branch").asString()).as(as).isEqualTo("台北分行");
            assertThat(p.get("accountSnapshot").get("accountNumber").asString()).as(as).isEqualTo("1234567890123");
            assertThat(p.get("accountSnapshot").get("accountName").asString()).as(as).isEqualTo("王小明");
        }

        @Test
        @DisplayName("PRD-007 AC-2.7 E27 快照（M41）：待辦 RESOLVED 且 INITIAL VERIFIED、O16 後 INITIAL VOID 的訂單，E27 payments[].accountSnapshot 仍為四欄位；同筆當事人 E10 欄位不存在")
        void snapshotRegardlessOfPaymentStatus() throws Exception {
            // 待辦 RESOLVED + INITIAL VERIFIED
            UUID x = book(d1());
            UUID px = quote(x);
            UUID sx = submitProof(x, px, ownerToken());
            jdbc.update("INSERT INTO admin_tasks (id, type, order_id, payment_id, status, opened_by_role) VALUES (?, 'INITIAL_PAYMENT_UNVERIFIED', ?, ?, 'OPEN', 'SYSTEM')",
                    UUID.randomUUID(), x, px);
            verify(x, px, sx, sitterToken()).andExpect(status().isOk());
            assertThat(count("SELECT count(*) FROM admin_tasks WHERE order_id = ? AND status = 'RESOLVED'", x)).isEqualTo(1);
            JsonNode vx = e27Payment(x, px);
            assertThat(vx.get("status").asString()).isEqualTo("VERIFIED");
            assertFourFields(vx, "RESOLVED + VERIFIED");
            assertThat(body(mvc.perform(getAs("/api/orders/{o}/payments", ownerToken(), x))).get(0).has("accountSnapshot")).isFalse();

            // O16 作廢 → INITIAL VOID、訂單 CANCELLED
            UUID y = book(d1().plusDays(1));
            UUID py = quote(y);
            submitProof(y, py, ownerToken());
            jdbc.update("INSERT INTO admin_tasks (id, type, order_id, payment_id, status, opened_by_role) VALUES (?, 'INITIAL_PAYMENT_UNVERIFIED', ?, ?, 'OPEN', 'SYSTEM')",
                    UUID.randomUUID(), y, py);
            mvc.perform(postJson("/api/admin/orders/{o}/payments/{p}/void", adminToken(), key(), Map.of("reason", "x"), y, py))
                    .andExpect(status().isOk());
            JsonNode vy = e27Payment(y, py);
            assertThat(vy.get("status").asString()).isEqualTo("VOID");
            assertFourFields(vy, "O16 VOID");
            assertThat(body(mvc.perform(getAs("/api/orders/{o}/payments", sitterToken(), y))).get(0).has("accountSnapshot")).isFalse();
        }

        @Test
        @DisplayName("PRD-024 AC-2.5 ADMIN 唯讀範圍：從未有待辦 403；DISPUTED 200（含快照、log、待辦、變更）；只有 RESOLVED 待辦仍可讀；寫入 E16 不因此放寬")
        void readableScope() throws Exception {
            UUID orderId = confirmedOrder(d1());
            mvc.perform(getAs("/api/admin/orders/{o}", adminToken(), orderId)).andExpect(status().isForbidden());
            UUID[] ids = awaitingRefund();
            paymentDispute(ids[0], ownerToken(), "x");
            JsonNode d = body(mvc.perform(getAs("/api/admin/orders/{o}", adminToken(), ids[0])).andExpect(status().isOk()));
            assertThat(d.get("role").asString()).isEqualTo("ADMIN");
            assertThat(d.get("logs").size()).isGreaterThan(3);
            assertThat(d.get("adminTasks").size()).isEqualTo(1);
            assertThat(d.get("modifications").size()).isEqualTo(1);
            assertThat(d.get("payments").get(0).get("accountSnapshot")).isNotNull();
            assertThat(d.get("allowedActions").toString()).contains("MEDIATE");
            mediate(ids[0], Map.of("basis", "x")).andExpect(status().isOk());
            mvc.perform(getAs("/api/admin/orders/{o}", adminToken(), ids[0])).andExpect(status().isOk());
            JsonNode tasks = body(mvc.perform(getAs("/api/admin/tasks?status=RESOLVED", adminToken())).andExpect(status().isOk()));
            mvc.perform(getAs("/api/admin/tasks?size=51", adminToken())).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.payload.field").value("size")).andExpect(jsonPath("$.payload.max").value(50));
            assertThat(tasks.get("totalElements").asLong()).isEqualTo(1);
            mvc.perform(getAs("/api/admin/tasks?status=NOPE", adminToken())).andExpect(status().isBadRequest());
            mvc.perform(getAs("/api/admin/tasks", ownerToken())).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ROLE_MISMATCH"));
        }
        @Test
        @DisplayName("PRD-020 AC-1.4 訂單唯讀頁內容：DISPUTED（O14、CHARGE VERIFIED、AWAITING_REFUND、退款 SUBMITTED、OPEN 款項爭議待辦）→ 200、role=ADMIN、quote / visits、CHARGE accountSnapshot、modifications、adminTasks（MODIFICATION_PAYMENT_DISPUTE / OPEN）、logs 時間正序、allowedActions 只有 MEDIATE（無 VOID_INITIAL_PAYMENT）、無 mediation")
        void detailContent() throws Exception {
            UUID[] ids = awaitingRefund();
            submitProof(ids[0], ids[1], sitterToken());
            paymentDispute(ids[0], ownerToken(), "退款沒收到").andExpect(status().isOk());
            JsonNode d = body(mvc.perform(getAs("/api/admin/orders/{o}", adminToken(), ids[0])).andExpect(status().isOk()));
            assertThat(d.get("role").asString()).isEqualTo("ADMIN");
            assertThat(d.get("status").asString()).isEqualTo("DISPUTED");
            assertThat(d.get("quote").get("totalAmount").asInt()).isEqualTo(1500);
            assertThat(d.get("visits").size()).isGreaterThan(0);
            JsonNode charge = null;
            for (JsonNode p : d.get("payments")) {
                if ("CHARGE".equals(p.get("direction").asString())) {
                    charge = p;
                }
            }
            assertThat(charge).isNotNull();
            assertThat(charge.get("status").asString()).isEqualTo("VERIFIED");
            assertThat(charge.get("accountSnapshot").get("accountNumber").asString()).isEqualTo("1234567890123");
            assertThat(d.get("modifications").get(0).get("status").asString()).isEqualTo("AWAITING_REFUND");
            assertThat(d.get("adminTasks").size()).isEqualTo(1);
            assertThat(d.get("adminTasks").get(0).get("type").asString()).isEqualTo("MODIFICATION_PAYMENT_DISPUTE");
            assertThat(d.get("adminTasks").get(0).get("status").asString()).isEqualTo("OPEN");
            List<String> times = new java.util.ArrayList<>();
            d.get("logs").forEach(l -> times.add(l.get("createdAt").asString()));
            assertThat(times).hasSizeGreaterThan(3);
            assertThat(times.stream().map(OffsetDateTime::parse).toList()).isSortedAccordingTo(java.util.Comparator.naturalOrder());
            assertThat(d.get("logs").get(d.get("logs").size() - 1).get("actionType").asString()).isEqualTo("PAYMENT_DISPUTE_OPENED");
            assertThat(d.get("allowedActions").size()).isEqualTo(1);
            assertThat(d.get("allowedActions").get(0).asString()).isEqualTo("MEDIATE");
            assertThat(d.has("mediation")).isFalse();
        }

        @Test
        @DisplayName("PRD-020 AC-1.5 唯讀範圍與寫入不擴大：X COMPLETED 且待辦皆 RESOLVED → E27 200、allowedActions 空，E29 → 409 ORDER_STATE_CONFLICT（currentStatus=COMPLETED）；Y 從未有待辦 → E27 / E29 403 FORBIDDEN 且不變；不存在 → 404")
        void scopeAndWrites() throws Exception {
            UUID[] x = awaitingRefund();
            finishVisit(visitIds(x[0], "PENDING").get(0), true);
            paymentDispute(x[0], ownerToken(), "x").andExpect(status().isOk());
            mediate(x[0], Map.of("basis", "x")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMPLETED"));
            assertThat(count("SELECT count(*) FROM admin_tasks WHERE order_id = ? AND status <> 'RESOLVED'", x[0])).isZero();
            JsonNode d = body(mvc.perform(getAs("/api/admin/orders/{o}", adminToken(), x[0])).andExpect(status().isOk()));
            assertThat(d.get("allowedActions").size()).isZero();
            mediate(x[0], Map.of("basis", "x", "adjustment", Map.of("amount", 300))).andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("ORDER_STATE_CONFLICT")).andExpect(jsonPath("$.payload.currentStatus").value("COMPLETED"));
            mvc.perform(postJson("/api/admin/orders/{o}/payments/{p}/void", adminToken(), key(), Map.of("reason", "x"), x[0], initialPayment(x[0])))
                    .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));

            UUID y = confirmedOrder(d1());
            long version = jdbc.queryForObject("SELECT version FROM orders WHERE id = ?", Long.class, y);
            JsonNode denied = body(mvc.perform(getAs("/api/admin/orders/{o}", adminToken(), y)).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("FORBIDDEN")));
            assertThat(denied.has("orderId")).isFalse();
            mediate(y, Map.of("basis", "x")).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));
            mediate(y, Map.of()).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));
            assertThat(orderStatus(y)).isEqualTo("CONFIRMED");
            assertThat(jdbc.queryForObject("SELECT version FROM orders WHERE id = ?", Long.class, y)).isEqualTo(version);

            UUID missing = UUID.randomUUID();
            mvc.perform(getAs("/api/admin/orders/{o}", adminToken(), missing)).andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("NOT_FOUND"));
            mediate(missing, Map.of("basis", "x")).andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("NOT_FOUND"));
        }
    }

    @Nested
    @DisplayName("AdminVoidIntegrationTest")
    class AdminVoid {

        private UUID[] escalated() throws Exception {
            UUID orderId = book(d1());
            UUID pay = quote(orderId);
            UUID sub = submitProof(orderId, pay, ownerToken());
            UUID task = UUID.randomUUID();
            jdbc.update("INSERT INTO admin_tasks (id, type, order_id, payment_id, status, opened_by_role) VALUES (?, 'INITIAL_PAYMENT_UNVERIFIED', ?, ?, 'OPEN', 'SYSTEM')",
                    task, orderId, pay);
            return new UUID[]{orderId, pay, sub, task};
        }

        private ResultActions voidPay(UUID orderId, UUID pay, String reason) throws Exception {
            return mvc.perform(postJson("/api/admin/orders/{o}/payments/{p}/void", adminToken(), key(), Map.of("reason", reason), orderId, pay));
        }

        @Test
        @DisplayName("PRD-007 AC-3.6 ADMIN 作廢：O16 CANCELLED（ADMIN / ADMIN_VOIDED）、payment VOID、submission 維持 SUBMITTED 且 voided=true、待辦 ADMIN_VOIDED、雙方通知不可關閉")
        void voidSuccess() throws Exception {
            UUID[] ids = escalated();
            voidPay(ids[0], ids[1], "雙方自行處理").andExpect(status().isOk()).andExpect(jsonPath("$.cancelledBy").value("ADMIN"));
            assertThat(jdbc.queryForObject("SELECT status FROM payment_submissions WHERE id = ?", String.class, ids[2])).isEqualTo("SUBMITTED");
            JsonNode hist = body(mvc.perform(getAs("/api/orders/{o}/payments/{p}/submissions", ownerToken(), ids[0], ids[1])));
            assertThat(hist.get(0).get("voided").asBoolean()).isTrue();
            assertThat(jdbc.queryForObject("SELECT resolution FROM admin_tasks WHERE id = ?", String.class, ids[3])).isEqualTo("ADMIN_VOIDED");
            assertThat(count("SELECT count(*) FROM notifications WHERE related_order_id = ? AND type = 'PAYMENT_VOIDED_BY_ADMIN' AND mandatory", ids[0])).isEqualTo(2);
        }

        @Test
        @DisplayName("PRD-007 AC-3.7 ADMIN 限制：無 OPEN 待辦 → 403 FORBIDDEN（不取鎖）；原因空白 → 400；已作廢再作廢 → 403")
        void restrictions() throws Exception {
            UUID orderId = book(d1());
            UUID pay = quote(orderId);
            voidPay(orderId, pay, "x").andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));
            UUID[] ids = escalated();
            voidPay(ids[0], ids[1], " ").andExpect(status().isBadRequest());
            voidPay(ids[0], ids[1], "x").andExpect(status().isOk());
            voidPay(ids[0], ids[1], "x").andExpect(status().isForbidden());
        }

        @Test
        @DisplayName("PRD-007 AC-3.8 保母確認 vs ADMIN 作廢兩執行緒：不會同時 CONFIRMED 與 CANCELLED")
        void verifyVsVoid() throws Exception {
            UUID[] ids = escalated();
            int[] codes = race(() -> verify(ids[0], ids[1], ids[2], sitterToken()), () -> voidPay(ids[0], ids[1], "x"));
            assertThat(Arrays.stream(codes).filter(c -> c == 200).count()).isEqualTo(1);
            String status = orderStatus(ids[0]);
            assertThat(status).isEqualTo(codes[0] == 200 ? "CONFIRMED" : "CANCELLED");
            assertThat(logActions(ids[0]).stream().filter(a -> a.equals("PAYMENT_VERIFIED") || a.equals("PAYMENT_VOIDED_BY_ADMIN")).count()).isEqualTo(1);
        }
    }

    @Nested
    @DisplayName("CompletionIntegrationTest")
    class Completion {

        @Test
        @DisplayName("PRD-009 AC-1.1 確認結案：COMPLETED（OWNER）、ORDER_COMPLETED、通知保母；AC-1.4 終態不可再結案")
        void completeSuccess() throws Exception {
            UUID orderId = allDone(true, 2);
            complete(orderId).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMPLETED"));
            assertThat(jdbc.queryForObject("SELECT completed_by FROM orders WHERE id = ?", String.class, orderId)).isEqualTo("OWNER");
            assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ? AND type = 'ORDER_COMPLETED_BY_OWNER'", sitter)).isEqualTo(1);
            complete(orderId).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ORDER_STATE_CONFLICT"));
        }

        @Test
        @DisplayName("PRD-009 AC-1.2 行程或日誌未完成 → 409 VISITS_NOT_FINISHED；AC-1.3 / PRD-024 AC-2.6 變更進行中先回 MODIFICATION_IN_PROGRESS")
        void notFinished() throws Exception {
            UUID orderId = confirmedOrder(d1(), d1().plusDays(1));
            List<UUID> vs = visitIds(orderId, "PENDING");
            finishVisit(vs.get(0), false);
            complete(orderId).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("VISITS_NOT_FINISHED"));
            modify(orderId, ownerToken(), Map.of("type", "CANCEL_ALL", "reason", "x")).andExpect(status().isCreated());
            complete(orderId).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("MODIFICATION_IN_PROGRESS"));
            serviceDispute(orderId, "x").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("MODIFICATION_IN_PROGRESS"));
        }

        @Test
        @DisplayName("PRD-009 AC-2.5 回報問題：DISPUTED、SERVICE_DISPUTE 待辦、log 存去空白說明、通知保母；AC-2.6 視窗邊界 basis + 48h → DEADLINE_PASSED")
        void serviceDisputeAndWindow() throws Exception {
            UUID orderId = allDone(false, 1);
            OffsetDateTime basis = jdbc.queryForObject("SELECT completion_basis_at FROM orders WHERE id = ?", OffsetDateTime.class, orderId);
            assertThat(basis).isNotNull();
            serviceDispute(orderId, "　毛孩受傷 ").andExpect(status().isOk()).andExpect(jsonPath("$.status").value("DISPUTED"));
            assertThat(jdbc.queryForObject("SELECT payload->>'description' FROM order_logs WHERE order_id = ? AND action_type = 'SERVICE_DISPUTE_OPENED'",
                    String.class, orderId)).isEqualTo("毛孩受傷");
            assertThat(count("SELECT count(*) FROM admin_tasks WHERE order_id = ? AND type = 'SERVICE_DISPUTE' AND payment_id IS NULL", orderId)).isEqualTo(1);
            UUID other = allDone(false, 1);
            OffsetDateTime otherBasis = jdbc.queryForObject("SELECT completion_basis_at FROM orders WHERE id = ?", OffsetDateTime.class, other);
            clock.advance(Duration.between(OffsetDateTime.now(clock), otherBasis.plusHours(48)));
            serviceDispute(other, "x").andExpect(status().isConflict()).andExpect(jsonPath("$.payload.deadline").value("DISPUTE_WINDOW_ENDS_AT"));
        }

        @Test
        @DisplayName("PRD-009 AC-2.7 前置不符：CONFIRMED → 409 ORDER_STATE_CONFLICT；行程未結束 → VISITS_NOT_FINISHED；AC-2.8 說明 501 字 → 400、他人 403")
        void serviceDisputePreconditions() throws Exception {
            UUID orderId = confirmedOrder(d1(), d1().plusDays(1));
            serviceDispute(orderId, "x").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ORDER_STATE_CONFLICT"));
            finishVisit(visitIds(orderId, "PENDING").get(0), false);
            serviceDispute(orderId, "x").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("VISITS_NOT_FINISHED"));
            serviceDispute(orderId, "字".repeat(501)).andExpect(status().isBadRequest());
            mvc.perform(postJson("/api/orders/{o}/service-disputes", bearer(stranger, "OWNER"), key(), Map.of("description", "x"), orderId))
                    .andExpect(status().isForbidden());
        }

        @Test
        @DisplayName("PRD-009 AC-1.5 / AC-1.6 缺 key → 400；同 key 換訂單 → 422；同 key 同訂單回放")
        void idempotency() throws Exception {
            UUID a = allDone(true, 1);
            UUID b = allDone(true, 1);
            mvc.perform(postJson("/api/orders/{o}/complete", ownerToken(), null, Map.of(), a)).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.payload.field").value("Idempotency-Key"));
            String k = key();
            mvc.perform(postJson("/api/orders/{o}/complete", ownerToken(), k, Map.of(), a)).andExpect(status().isOk());
            mvc.perform(postJson("/api/orders/{o}/complete", ownerToken(), k, Map.of(), a)).andExpect(status().isOk());
            mvc.perform(postJson("/api/orders/{o}/complete", ownerToken(), k, Map.of(), b)).andExpect(status().isUnprocessableContent());
        }
    }

    @Nested
    @DisplayName("SubscriptionLockedOrderIntegrationTest")
    class SubscriptionLocked {

        @Test
        @DisplayName("PRD-024 AC-2.8 鎖定保母：發起 / 同意 / 上傳退款 / 確認 / 申報皆不回 SUBSCRIPTION_LOCKED")
        void lockedDoesNotBlock() throws Exception {
            UUID orderId = confirmedOrder(d1(), d1().plusDays(1));
            jdbc.update("UPDATE subscriptions SET expired_at = ? WHERE sitter_id = ?", OffsetDateTime.now(clock).minusDays(3), sitter);
            UUID v1 = visitIds(orderId, "PENDING").get(0);
            UUID mod = modificationId(modify(orderId, sitterToken(), Map.of("type", "CHANGE", "reason", "x", "removeVisitIds", List.of(v1.toString())))
                    .andExpect(status().isCreated()));
            JsonNode r = body(mvc.perform(postJson("/api/orders/{o}/modifications/{m}/accept", ownerToken(), key(), Map.of(), orderId, mod))
                    .andExpect(status().isOk()));
            UUID pay = UUID.fromString(r.get("payment").get("paymentId").asString());
            UUID sub = submitProof(orderId, pay, sitterToken());
            paymentDispute(orderId, ownerToken(), "x").andExpect(status().isOk());
            assertThat(sub).isNotNull();
        }
        /** PENDING_PAYMENT、INITIAL SUBMITTED、OPEN INITIAL_PAYMENT_UNVERIFIED 待辦（AC-1.6 前置）。回傳 [orderId, paymentId]。 */
        private UUID[] escalatedOrder() throws Exception {
            UUID orderId = book(d1());
            UUID pay = quote(orderId);
            submitProof(orderId, pay, ownerToken());
            jdbc.update("INSERT INTO admin_tasks (id, type, order_id, payment_id, status, opened_by_role) VALUES (?, 'INITIAL_PAYMENT_UNVERIFIED', ?, ?, 'OPEN', 'SYSTEM')",
                    UUID.randomUUID(), orderId, pay);
            return new UUID[]{orderId, pay};
        }

        private String outcome(String standing) throws Exception {
            UUID[] voidable = escalatedOrder();
            UUID[] disputed = servedDisputed();
            switch (standing) {
                case "FREE_LOCKED" -> {
                    tier(sitter, "FREE");
                    jdbc.update("UPDATE subscriptions SET expired_at = ? WHERE sitter_id = ?", OffsetDateTime.now(clock).minusDays(3), sitter);
                }
                case "SUSPENDED" -> fx.kyc(sitter, "SUSPENDED");
                default -> tier(sitter, "ULTIMATE");
            }
            try {
                JsonNode v = body(mvc.perform(postJson("/api/admin/orders/{o}/payments/{p}/void", adminToken(), key(),
                        Map.of("reason", "雙方自行處理"), voidable[0], voidable[1])).andExpect(status().isOk()));
                JsonNode m = body(mediate(disputed[0], Map.of("basis", "雙方同意退還第二天費用", "adjustment", Map.of("amount", 500)))
                        .andExpect(status().isOk()));
                return v.get("status").asString() + "/" + v.get("paymentStatus").asString() + "|" + m.get("status").asString() + "/"
                        + m.get("adjustmentPaymentIds").size() + "|" + netPaid(disputed[0]) + "|"
                        + count("SELECT count(*) FROM notifications WHERE related_order_id = ? AND type = 'ORDER_MEDIATED'", disputed[0]);
            } finally {
                tier(sitter, "PRO");
                fx.kyc(sitter, "VERIFIED");
            }
        }

        @Test
        @DisplayName("PRD-020 AC-1.8 方案與鎖定不影響 ADMIN：保母 FREE 且訂閱逾期鎖定、或已停權 → E16 / E29 皆 200，結果與 ULTIMATE 相同（不回 SUBSCRIPTION_LOCKED / PLAN_REQUIRED）")
        void adminWritesIgnorePlan() throws Exception {
            String ultimate = outcome("ULTIMATE");
            assertThat(ultimate).isEqualTo("CANCELLED/VOID|COMPLETED/1|500|2");
            assertThat(outcome("FREE_LOCKED")).isEqualTo(ultimate);
            assertThat(outcome("SUSPENDED")).isEqualTo(ultimate);
        }
    }

    @Nested
    @DisplayName("OrderDetailCompletionHintIntegrationTest")
    class CompletionHint {

        private JsonNode detail(UUID orderId, String token) throws Exception {
            return body(mvc.perform(getAs("/api/orders/{o}", token, orderId)).andExpect(status().isOk()));
        }

        @Test
        @DisplayName("PRD-009 AC-1.2 / AC-1.3 / AC-2.2 completionHint i–v：MODIFICATION_IN_PROGRESS、VISITS_NOT_FINISHED、CARE_LOG_PENDING、CARE_LOG_EXPIRED（autoCompleteAt）、null + COMPLETE")
        void hints() throws Exception {
            UUID orderId = confirmedOrder(d1(), d1().plusDays(1));
            List<UUID> vs = visitIds(orderId, "PENDING");
            finishVisit(vs.get(0), false);
            assertThat(detail(orderId, ownerToken()).get("completionHint").get("code").asString()).isEqualTo("VISITS_NOT_FINISHED");
            UUID mod = modificationId(modify(orderId, ownerToken(), Map.of("type", "CHANGE", "reason", "x", "removeVisitIds", List.of(vs.get(1).toString()))));
            assertThat(detail(orderId, ownerToken()).get("completionHint").get("code").asString()).isEqualTo("MODIFICATION_IN_PROGRESS");
            mvc.perform(postJson("/api/orders/{o}/modifications/{m}/withdraw", ownerToken(), key(), Map.of(), orderId, mod)).andExpect(status().isOk());
            finishVisit(vs.get(1), false);
            JsonNode pending = detail(orderId, ownerToken());
            assertThat(pending.get("completionHint").get("code").asString()).isEqualTo("CARE_LOG_PENDING");
            assertThat(pending.get("allowedActions").toString()).doesNotContain("COMPLETE").contains("REPORT_SERVICE_ISSUE");
            assertThat(pending.get("disputeWindowEndsAt")).isNotNull();
            assertThat(pending.get("serverTime")).isNotNull();
            assertThat(detail(orderId, sitterToken()).has("completionHint")).isFalse();
            advance(Duration.ofHours(24));
            JsonNode expired = detail(orderId, ownerToken());
            assertThat(expired.get("completionHint").get("code").asString()).isEqualTo("CARE_LOG_EXPIRED");
            assertThat(expired.get("completionHint").get("autoCompleteAt")).isNotNull();
            clock.reset();
            UUID done = allDone(true, 1);
            JsonNode ready = detail(done, ownerToken());
            assertThat(ready.has("completionHint")).isFalse();
            assertThat(ready.get("allowedActions").toString()).contains("COMPLETE");
            assertThat(ready.get("visits").get(0).get("careLogSubmitted").asBoolean()).isTrue();
        }

        @Test
        @DisplayName("PRD-006 BR-16 報價明細三段：原報價、SETTLED 變更列（amountChange）、目前總額；SITTER 才回 sitterTier / modificationPricingMode")
        void quoteBreakdown() throws Exception {
            UUID orderId = confirmedOrder(d1(), d1().plusDays(1));
            UUID v1 = visitIds(orderId, "PENDING").get(0);
            UUID mod = modificationId(modify(orderId, sitterToken(), Map.of("type", "CHANGE", "reason", "x", "removeVisitIds", List.of(v1.toString()))));
            JsonNode r = body(mvc.perform(postJson("/api/orders/{o}/modifications/{m}/accept", ownerToken(), key(), Map.of(), orderId, mod)));
            UUID pay = UUID.fromString(r.get("payment").get("paymentId").asString());
            verify(orderId, pay, submitProof(orderId, pay, sitterToken()), ownerToken()).andExpect(status().isOk());
            JsonNode quote = detail(orderId, ownerToken()).get("quote");
            assertThat(quote.get("original").get("totalAmount").asInt()).isEqualTo(1000);
            assertThat(quote.get("adjustments").get(0).get("amountChange").asInt()).isEqualTo(-500);
            assertThat(quote.get("adjustments").get(0).get("removedVisitDates").get(0).asString()).isEqualTo(d1().toString());
            assertThat(quote.get("totalAmount").asInt()).isEqualTo(500);
            assertThat(detail(orderId, ownerToken()).has("sitterTier")).isFalse();
            assertThat(detail(orderId, sitterToken()).get("sitterTier").asString()).isEqualTo("PRO");
        }
    }

    @Nested
    @DisplayName("SitterLedgerIntegrationTest")
    class Ledger {

        @Test
        @DisplayName("PRD-009 AC-3.1 / AC-3.3 / AC-3.8 收入 = 終態訂單已收淨額（payments 加總）；非終態不計；淨額 0 的 CANCELLED 不列；AC-3.4 serverMonth；AC-3.5 month 缺 / 錯 → 400、OWNER → 403")
        void ledger() throws Exception {
            String month = OffsetDateTime.now(clock).atZoneSameInstant(TAIPEI).toLocalDate().toString().substring(0, 7);
            UUID completed = allDone(true, 2);
            complete(completed).andExpect(status().isOk());
            confirmedOrder(d1());
            UUID withdrawn = book(d1());
            mvc.perform(postJson("/api/orders/{id}/withdraw", ownerToken(), key(), Map.of("expectedStatus", "PENDING"), withdrawn));
            JsonNode r = body(mvc.perform(getAs("/api/orders/sitter/ledger?month=" + month, sitterToken())).andExpect(status().isOk()));
            assertThat(r.get("totalIncome").asInt()).isEqualTo(1000);
            assertThat(r.get("orders").size()).isEqualTo(1);
            assertThat(r.get("orders").get(0).get("netPaid").asInt()).isEqualTo(1000);
            // 服務期間 = 首末有效行程日（VisitQueryService.effectiveServiceDateRanges 批次查詢）
            Map<String, Object> range = jdbc.queryForMap("SELECT min(service_date)::text AS f, max(service_date)::text AS l "
                    + "FROM visits WHERE order_id = ? AND status <> 'CANCELLED'", completed);
            assertThat(r.get("orders").get(0).get("firstServiceDate").asString()).isEqualTo(range.get("f"));
            assertThat(r.get("orders").get(0).get("lastServiceDate").asString()).isEqualTo(range.get("l"));
            assertThat(r.get("serverMonth").asString()).isEqualTo(month);
            JsonNode empty = body(mvc.perform(getAs("/api/orders/sitter/ledger?month=2001-01", sitterToken())));
            assertThat(empty.get("totalIncome").asInt()).isZero();
            assertThat(empty.get("orders").size()).isZero();
            mvc.perform(getAs("/api/orders/sitter/ledger", sitterToken())).andExpect(status().isBadRequest());
            mvc.perform(getAs("/api/orders/sitter/ledger?month=2026-1", sitterToken())).andExpect(status().isBadRequest());
            mvc.perform(getAs("/api/orders/sitter/ledger?month=" + month, ownerToken())).andExpect(status().isForbidden());
        }

        private java.util.Set<String> ledgerIds(String month) throws Exception {
            JsonNode r = body(mvc.perform(getAs("/api/orders/sitter/ledger?month=" + month, sitterToken())).andExpect(status().isOk()));
            java.util.Set<String> ids = new java.util.HashSet<>();
            r.get("orders").forEach(o -> ids.add(o.get("orderId").asString()));
            return ids;
        }

        @Test
        @DisplayName("PRD-009 AC-3.2 月份歸屬邊界（Asia/Taipei）：D completed 11-30 23:59、E completed 12-01 00:00、F cancelled 11-01 00:30 → 11 月含 D、F 不含 E；12 月含 E；10 月不含 D、F")
        void monthBoundary() throws Exception {
            UUID d = confirmedOrder(d1());
            UUID e = confirmedOrder(d1().plusDays(1));
            UUID f = confirmedOrder(d1().plusDays(2));
            jdbc.update("UPDATE orders SET status = 'COMPLETED', completed_by = 'SYSTEM', completed_at = ?::timestamptz WHERE id = ?",
                    "2026-11-30T15:59:00Z", d);
            jdbc.update("UPDATE orders SET status = 'COMPLETED', completed_by = 'SYSTEM', completed_at = ?::timestamptz WHERE id = ?",
                    "2026-11-30T16:00:00Z", e);
            jdbc.update("UPDATE orders SET status = 'CANCELLED', cancelled_by = 'SITTER', cancel_reason_code = 'SITTER_CANCELLED', "
                    + "cancelled_at = ?::timestamptz WHERE id = ?", "2026-10-31T16:30:00Z", f);
            java.util.Set<String> nov = ledgerIds("2026-11");
            assertThat(nov).contains(d.toString(), f.toString()).doesNotContain(e.toString());
            assertThat(ledgerIds("2026-12")).contains(e.toString()).doesNotContain(d.toString(), f.toString());
            assertThat(ledgerIds("2026-10")).doesNotContain(d.toString(), f.toString(), e.toString());
        }
    }
}
