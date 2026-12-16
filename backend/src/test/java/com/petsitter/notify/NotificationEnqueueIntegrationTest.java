package com.petsitter.notify;

import com.petsitter.application.exception.NotificationTemplateMismatchException;
import com.petsitter.application.service.notify.NotificationCategories;
import com.petsitter.application.service.notify.NotificationCommand;
import com.petsitter.application.service.notify.NotificationParams;
import com.petsitter.trust.SpyIntegrationTestBase;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** SD-NOTIFY §4.1 enqueue（PRD-014 AC-1.1、1.2、1.8 情境 1、3.4；審查 B1 名稱退回）。 */
@DisplayName("SD-NOTIFY NotificationEnqueueIntegrationTest")
class NotificationEnqueueIntegrationTest extends SpyIntegrationTestBase {

    @Autowired
    private TransactionTemplate tx;

    private void orderAffairEmail(UUID userId, String role, boolean on) throws Exception {
        mvc.perform(put("/api/notifications/preferences").header("Authorization", bearer(userId, role))
                        .contentType("application/json").content("{\"category\":\"ORDER_AFFAIR\",\"enableEmail\":" + on + "}"))
                .andExpect(status().isOk());
    }

    private Map<String, Object> only(UUID userId, String type) {
        return jdbc.queryForMap("SELECT * FROM notifications WHERE user_id = ? AND type = ?", userId, type);
    }

    @Test
    @DisplayName("PRD-014 AC-1.1 情境 1：O1 預約成功 → 保母 1 則 NEW_BOOKING_REQUEST（SITTER、對象 = 飼主、ORDER_AFFAIR、未讀、PENDING）")
    void sameTransactionWrite() throws Exception {
        UUID orderId = book(today().plusDays(3));
        Map<String, Object> n = only(sitter, "NEW_BOOKING_REQUEST");
        assertThat(n.get("role_target")).isEqualTo("SITTER");
        assertThat(n.get("subject_user_id")).isEqualTo(owner);
        assertThat(n.get("category")).isEqualTo("ORDER_AFFAIR");
        assertThat(n.get("related_order_id")).isEqualTo(orderId);
        assertThat(n.get("is_read")).isEqualTo(false);
        assertThat(n.get("email_status")).isEqualTo("PENDING");
        assertThat(n.get("email_next_attempt_at")).isNotNull();
        assertThat(n.get("link_url")).isEqualTo("/sitter/orders/" + orderId);
        assertThat((String) n.get("content")).contains("的新預約申請");
    }

    @Test
    @DisplayName("PRD-014 AC-1.1 情境 2：寫入通知後 O1 交易失敗 → 500，訂單 0 筆、通知 0 筆")
    void rollbackWithTransition() throws Exception {
        doAnswer(inv -> {
            inv.callRealMethod();
            throw new IllegalStateException("injected after enqueue");
        }).when(spy(notificationService)).enqueue(any());
        mvc.perform(postJson("/api/orders", ownerToken(), key(), bookingBody(sitter, java.util.List.of(today().plusDays(3)), 1, 500, petA)))
                .andExpect(status().isInternalServerError());
        assertThat(count("SELECT count(*) FROM orders")).isZero();
        assertThat(count("SELECT count(*) FROM notifications")).isZero();
    }

    @Test
    @DisplayName("PRD-014 AC-1.1 情境 3 / EX-14：範本不存在 → 500 INTERNAL_ERROR，訂單與通知皆未寫入")
    void missingTemplateRollsBack() throws Exception {
        Map<String, Object> tpl = jdbc.queryForMap("SELECT * FROM notification_templates WHERE type = 'NEW_BOOKING_REQUEST'");
        jdbc.update("DELETE FROM notification_templates WHERE type = 'NEW_BOOKING_REQUEST'");
        try {
            mvc.perform(postJson("/api/orders", ownerToken(), key(), bookingBody(sitter, java.util.List.of(today().plusDays(3)), 1, 500, petA)))
                    .andExpect(status().isInternalServerError())
                    .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));
            assertThat(count("SELECT count(*) FROM orders")).isZero();
            assertThat(count("SELECT count(*) FROM notifications")).isZero();
        } finally {
            jdbc.update("INSERT INTO notification_templates (type, category, mandatory, title_template, content_template, lifecycle, source) "
                            + "VALUES (?, ?, ?, ?, ?, ?, ?)", tpl.get("type"), tpl.get("category"), tpl.get("mandatory"),
                    tpl.get("title_template"), tpl.get("content_template"), tpl.get("lifecycle"), tpl.get("source"));
        }
    }

    @Test
    @DisplayName("PRD-014 BR-8 / BR-9：category 或 mandatory 與範本不符 → 例外、整筆回滾")
    void templateMismatchRollsBack() {
        UUID orderId = fx.order(owner, sitter, "PENDING");
        for (NotificationCommand cmd : new NotificationCommand[]{
                new NotificationCommand(sitter, "SITTER", owner, "NEW_BOOKING_REQUEST", NotificationCategories.ACCOUNT_AUTH, false, orderId,
                        "/sitter/orders/" + orderId, NotificationParams.empty()),
                new NotificationCommand(sitter, "SITTER", owner, "NEW_BOOKING_REQUEST", NotificationCategories.ORDER_AFFAIR, true, orderId,
                        "/sitter/orders/" + orderId, NotificationParams.empty())}) {
            assertThatThrownBy(() -> tx.executeWithoutResult(s -> {
                jdbc.update("UPDATE orders SET updated_at = now() WHERE id = ?", orderId);
                notificationService.enqueue(cmd);
            })).isInstanceOf(NotificationTemplateMismatchException.class);
        }
        assertThat(count("SELECT count(*) FROM notifications")).isZero();
    }

    @Test
    @DisplayName("PRD-014 AC-1.2 情境 1：保母關閉 ORDER_AFFAIR Email → 站內 1 則、SKIPPED_PREFERENCE，C11 對它不呼叫 Resend")
    void preferenceOff() throws Exception {
        orderAffairEmail(sitter, "SITTER", false);
        book(today().plusDays(3));
        Map<String, Object> n = only(sitter, "NEW_BOOKING_REQUEST");
        assertThat(n.get("email_status")).isEqualTo("SKIPPED_PREFERENCE");
        assertThat(n.get("email_next_attempt_at")).isNull();
        cron("notifications/email-dispatch");
        assertThat(RESEND.requests().stream().filter(r -> n.get("id").toString().equals(r.idempotencyKey()))).isEmpty();
    }

    @Test
    @DisplayName("PRD-014 AC-1.2 情境 2 / 3：飼主關閉 ORDER_AFFAIR Email，付款提醒（N-11）與付款逾期取消（N-12，雙方）仍 PENDING")
    void mandatoryIgnoresPreference() throws Exception {
        orderAffairEmail(owner, "OWNER", false);
        UUID orderId = book(today().plusDays(10));
        UUID pay = quote(orderId);
        assertThat(only(owner, "QUOTE_SENT").get("email_status")).isEqualTo("SKIPPED_PREFERENCE");
        OffsetDateTime remindAt = jdbc.queryForObject("SELECT remind_at FROM payments WHERE id = ?", OffsetDateTime.class, pay);
        clock.advance(Duration.between(OffsetDateTime.now(clock), remindAt));
        cron("payments/reminder");
        assertThat(only(owner, "PAYMENT_REMINDER").get("email_status")).isEqualTo("PENDING");
        OffsetDateTime due = jdbc.queryForObject("SELECT due_at FROM payments WHERE id = ?", OffsetDateTime.class, pay);
        clock.advance(Duration.between(OffsetDateTime.now(clock), due));
        cron("payments/initial-expiry");
        assertThat(only(owner, "PAYMENT_EXPIRED").get("email_status")).isEqualTo("PENDING");
        assertThat(only(sitter, "PAYMENT_EXPIRED").get("email_status")).isEqualTo("PENDING");
    }

    @Test
    @DisplayName("PRD-014 AC-1.2 情境 4：飼主關閉 ORDER_AFFAIR Email，保母婉拒（O3，可關閉）→ 飼主 SKIPPED_PREFERENCE")
    void declineFollowsPreference() throws Exception {
        orderAffairEmail(owner, "OWNER", false);
        UUID orderId = book(today().plusDays(3));
        mvc.perform(postJson("/api/orders/{id}/decline", sitterToken(), key(), Map.of("reason", "沒空"), orderId)).andExpect(status().isOk());
        assertThat(only(owner, "BOOKING_DECLINED").get("email_status")).isEqualTo("SKIPPED_PREFERENCE");
    }

    @Test
    @DisplayName("PRD-014 AC-3.4：飼主關閉 ORDER_AFFAIR Email，付款憑證被駁回（N-10，不可關閉）→ PENDING")
    void paymentRejectedMandatory() throws Exception {
        orderAffairEmail(owner, "OWNER", false);
        UUID orderId = book(today().plusDays(5));
        UUID pay = quote(orderId);
        UUID sub = submitProof(orderId, pay, ownerToken());
        mvc.perform(postJson("/api/orders/{o}/payments/{p}/reject", sitterToken(), key(), Map.of("submissionId", sub.toString(), "reason", "金額不符"),
                orderId, pay)).andExpect(status().isOk());
        Map<String, Object> n = only(owner, "PAYMENT_REJECTED");
        assertThat(n.get("email_status")).isEqualTo("PENDING");
        assertThat(n.get("mandatory")).isEqualTo(true);
        assertThat(n.get("title")).isEqualTo("付款憑證被駁回");
    }

    @Test
    @DisplayName("PRD-014 AC-1.8 情境 1：飼主已註銷且有 PENDING 訂單，保母婉拒 200；飼主站內 1 則、SKIPPED_ACCOUNT_CLOSED")
    void closedRecipient() throws Exception {
        UUID orderId = book(today().plusDays(3));
        jdbc.update("UPDATE users SET is_deleted = true WHERE id = ?", owner);
        mvc.perform(postJson("/api/orders/{id}/decline", sitterToken(), key(), Map.of("reason", "沒空"), orderId)).andExpect(status().isOk());
        Map<String, Object> n = only(owner, "BOOKING_DECLINED");
        assertThat(n.get("email_status")).isEqualTo("SKIPPED_ACCOUNT_CLOSED");
        assertThat(n.get("email_next_attempt_at")).isNull();
    }

    @Test
    @DisplayName("PRD-014 CQ-12 / 審查 B1：飼主 full_name 為 NULL → O3 婉拒 200、保母通知內容退回「飼主」")
    void ownerNameFallback() throws Exception {
        UUID orderId = book(today().plusDays(3));
        jdbc.update("UPDATE users SET full_name = NULL WHERE id = ?", owner);
        mvc.perform(postJson("/api/orders/{id}/decline", sitterToken(), key(), Map.of("reason", "沒空"), orderId)).andExpect(status().isOk());
        Map<String, Object> n = only(sitter, "BOOKING_DECLINED_SELF");
        assertThat(n.get("title")).isEqualTo("您已婉拒飼主的預約");
        assertThat(n.get("content")).isEqualTo("您已婉拒飼主的預約");
    }

    @Test
    @DisplayName("PRD-014 CQ-12 / 審查 B1：保母無任何名稱 → K7 停權 200、飼主通知「您預約的保母」、對象 = 該保母、無關聯訂單")
    void sitterNameFallback() throws Exception {
        book(today().plusDays(3));
        jdbc.update("UPDATE users SET full_name = NULL WHERE id = ?", sitter);
        jdbc.update("UPDATE sitter_public_profiles SET visibility = 'HIDDEN', display_name = NULL WHERE sitter_id = ?", sitter);
        suspend(sitter, Map.of("suspendReason", "r")).andExpect(status().isOk());
        Map<String, Object> n = only(owner, "SITTER_SUSPENDED_OWNER");
        assertThat((String) n.get("content")).startsWith("您預約的保母 目前暫停接受新預約");
        assertThat(n.get("subject_user_id")).isEqualTo(sitter);
        assertThat(n.get("related_order_id")).isNull();
    }
}
