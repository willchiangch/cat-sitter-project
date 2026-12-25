package com.petsitter.order;

import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/** PRD-020 ADMIN 調解 / 作廢測試共用造資料（不加任何註解，與 {@link OrderIntegrationTestBase} 共用同一 Spring context）。 */
abstract class AdminMediationTestBase extends OrderIntegrationTestBase {

    protected LocalDate d1() {
        return today().plusDays(5);
    }

    protected String adminToken() {
        return bearer(admin, "ADMIN");
    }

    protected ResultActions mediate(UUID orderId, Object body) throws Exception {
        return mediate(orderId, adminToken(), key(), body);
    }

    protected ResultActions mediate(UUID orderId, String token, String key, Object body) throws Exception {
        return mvc.perform(postJson("/api/admin/orders/{o}/mediation", token, key, body, orderId));
    }

    protected ResultActions paymentDispute(UUID orderId, String token, String description) throws Exception {
        return mvc.perform(postJson("/api/orders/{o}/payment-disputes", token, key(), Map.of("description", description), orderId));
    }

    protected JsonNode adminDetail(UUID orderId) throws Exception {
        return body(mvc.perform(getAs("/api/admin/orders/{o}", adminToken(), orderId)));
    }

    protected JsonNode detail(UUID orderId, String token) throws Exception {
        return body(mvc.perform(getAs("/api/orders/{o}", token, orderId)));
    }

    /** 以 SQL 把訂單改為 DISPUTED 並建 OPEN SERVICE_DISPUTE 待辦（O13 的前置不允許有 PENDING 行程，故以 SQL 造 AC-2.1 情境）。 */
    protected UUID markServiceDisputed(UUID orderId) {
        jdbc.update("UPDATE orders SET status = 'DISPUTED', disputed_at = ? WHERE id = ?", OffsetDateTime.now(clock), orderId);
        UUID task = UUID.randomUUID();
        jdbc.update("INSERT INTO admin_tasks (id, type, order_id, status, opened_by, opened_by_role) VALUES (?, 'SERVICE_DISPUTE', ?, 'OPEN', ?, 'OWNER')",
                task, orderId, owner);
        return task;
    }

    /** AC-2.1 前置：CHARGE 1000 VERIFIED、V1 DONE、V2 PENDING、DISPUTED + OPEN SERVICE_DISPUTE。回傳 [orderId, V1, V2, taskId]。 */
    protected UUID[] servedDisputed() throws Exception {
        UUID orderId = confirmedOrder(d1(), d1().plusDays(1));
        List<UUID> vs = visitIds(orderId, "PENDING");
        finishVisit(vs.get(0), true);
        UUID task = markServiceDisputed(orderId);
        return new UUID[]{orderId, vs.get(0), vs.get(1), task};
    }

    /** AC-2.2 前置：V1、V2 皆 PENDING、CHARGE 1000 VERIFIED、DISPUTED + OPEN SERVICE_DISPUTE。回傳 [orderId, taskId]。 */
    protected UUID[] unservedDisputed() throws Exception {
        UUID orderId = confirmedOrder(d1(), d1().plusDays(1));
        return new UUID[]{orderId, markServiceDisputed(orderId)};
    }

    /** CONFIRMED（3 行程）+ 保母「減少一天」變更並由飼主同意 → AWAITING_REFUND。回傳 [orderId, refundPaymentId]。 */
    protected UUID[] awaitingRefund() throws Exception {
        UUID orderId = confirmedOrder(d1(), d1().plusDays(1), d1().plusDays(2));
        UUID v1 = visitIds(orderId, "PENDING").get(0);
        UUID mod = modificationId(modify(orderId, sitterToken(), Map.of("type", "CHANGE", "reason", "x",
                "removeVisitIds", List.of(v1.toString()))));
        JsonNode r = body(mvc.perform(postJson("/api/orders/{o}/modifications/{m}/accept", ownerToken(), key(), Map.of(), orderId, mod)));
        return new UUID[]{orderId, UUID.fromString(r.get("payment").get("paymentId").asString())};
    }

    /** CONFIRMED + 新增一天變更、同意 → AWAITING_SUPPLEMENT。回傳 [orderId, supplementPaymentId]。 */
    protected UUID[] awaitingSupplement() throws Exception {
        UUID orderId = confirmedOrder(d1(), d1().plusDays(1));
        UUID mod = modificationId(modify(orderId, sitterToken(), Map.of("type", "CHANGE", "reason", "x",
                "addItems", List.of(addItem(d1().plusDays(8), planA, 1, petA)))));
        JsonNode r = body(mvc.perform(postJson("/api/orders/{o}/modifications/{m}/accept", ownerToken(), key(), Map.of(), orderId, mod)));
        return new UUID[]{orderId, UUID.fromString(r.get("payment").get("paymentId").asString())};
    }

    /** F3 開始行程（不斷言狀態碼，供競爭測試）。 */
    protected ResultActions tryStartVisit(UUID orderId, UUID visitId) throws Exception {
        return mvc.perform(post("/api/orders/{o}/visits/{v}/start", orderId, visitId).header("Authorization", sitterToken())
                .header("Idempotency-Key", key()));
    }

    protected int netPaid(UUID orderId) {
        return jdbc.queryForObject("SELECT COALESCE(SUM(CASE WHEN direction = 'CHARGE' THEN amount ELSE -amount END), 0) FROM payments "
                + "WHERE order_id = ? AND status = 'VERIFIED'", Integer.class, orderId);
    }

    protected void emailOff(UUID userId) {
        jdbc.update("INSERT INTO notification_preferences (id, user_id, category, enable_email) VALUES (?, ?, 'ORDER_AFFAIR', false) "
                + "ON CONFLICT (user_id, category) DO UPDATE SET enable_email = false", UUID.randomUUID(), userId);
    }

    /** 某型通知：收件者 → [content, email_status]。 */
    protected List<Map<String, Object>> notifications(UUID orderId, String type) {
        return jdbc.queryForList("SELECT user_id, category, content, email_status, mandatory FROM notifications "
                + "WHERE related_order_id = ? AND type = ? ORDER BY user_id", orderId, type);
    }
}
