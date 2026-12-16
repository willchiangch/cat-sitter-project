package com.petsitter.notify;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import testsupport.notify.FakeResendGateway.Reply;
import tools.jackson.databind.JsonNode;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** SD-NOTIFY §4.3 NC1（PRD-014 AC-1.3、1.4、1.5、1.8 情境 2、3.5 由偏好測試覆蓋），Resend 以 FakeResendGateway 替身。 */
@DisplayName("SD-NOTIFY NotificationEmailDispatchIntegrationTest")
class NotificationEmailDispatchIntegrationTest extends NotifyIntegrationTestBase {

    private static final Instant T = Instant.parse("2026-12-14T02:00:00Z");

    private void freezeT() {
        clock.freezeAt(T);
    }

    private OffsetDateTime t(long plusSeconds) {
        return OffsetDateTime.ofInstant(T.plusSeconds(plusSeconds), ZoneOffset.UTC);
    }

    @Test
    @DisplayName("PRD-014 AC-1.3 寄送成功與 Email 內容：Idempotency-Key = 通知 id、主旨無 CR/LF、HTML 轉義、連結 = frontend-base-url + linkPath（偽造 X-Forwarded-Host 無效）；SENT、attempts 1；再跑不重寄")
    void sentAndEmailContent() throws Exception {
        jdbc.update("UPDATE users SET full_name = ? WHERE id = ?", "王<img src=x onerror=alert(1)>\r\nBcc: evil@example.test\u2028小明", owner);
        UUID orderId = book(today().plusDays(3));
        dispatch();
        RESEND.reset();
        mvc.perform(postJson("/api/orders/{id}/decline", sitterToken(), key(), Map.of("reason", "沒空"), orderId)).andExpect(status().isOk());
        UUID n1 = jdbc.queryForObject("SELECT id FROM notifications WHERE user_id = ? AND type = 'BOOKING_DECLINED_SELF'", UUID.class, sitter);
        // 站內標題已在 enqueue 淨化；再以資料注入一段中間含 CR / LF 的標題（模擬舊資料），驗 NC1 組主旨時的第二道淨化
        assertThat((String) row(n1).get("title")).doesNotContain("\r").doesNotContain("\n");
        jdbc.update("UPDATE notifications SET title = title || ? WHERE id = ?", "\r\nX-Injected: 1\r\n尾", n1);

        JsonNode r = body(mvc.perform(post("/api/internal/cron/notifications/email-dispatch").header("X-Internal-Secret", SECRET)
                .header("X-Forwarded-Host", "evil.example").header("Host", "evil.example")).andExpect(status().isOk()));
        assertThat(r.get("job").asString()).isEqualTo("notifications/email-dispatch");
        assertThat(r.get("processed").asInt()).isEqualTo(2); // N1 + 飼主的 BOOKING_DECLINED

        var calls = RESEND.requests().stream().filter(c -> n1.toString().equals(c.idempotencyKey())).toList();
        assertThat(calls).hasSize(1);
        var call = calls.get(0);
        assertThat(call.to()).isEqualTo(email(sitter));
        assertThat(call.authorization()).isEqualTo("Bearer fake-test-key");
        JsonNode sent = json.readTree(call.body());
        String subject = sent.get("subject").asString();
        // SD 審查 R2-S9：CR / LF 放在名稱中間（尾端的會被 NotificationParams strip 掉，驗不到淨化）
        assertThat(subject).contains("王<img src=x onerror=alert(1)> Bcc: evil@example.test 小明")
                .contains(" X-Injected: 1 尾").doesNotContain("\r").doesNotContain("\n").doesNotContain("\u2028");
        String html = sent.get("html").asString();
        assertThat(html).contains("&lt;img src=x onerror=alert(1)&gt;").doesNotContain("<img");
        String base = settings.getFrontendBaseUrl().replaceAll("/+$", "");
        assertThat(html).contains("<a href=\"" + base + "/sitter/orders/" + orderId + "\">前往查看</a>").doesNotContain("evil.example");
        assertThat(emailStatus(n1)).isEqualTo("SENT");
        assertThat(attempts(n1)).isEqualTo(1);
        assertThat(row(n1).get("email_claim_token")).isNull();

        RESEND.reset();
        assertThat(dispatch().get("processed").asInt()).isZero();
        assertThat(RESEND.requests()).isEmpty();
    }

    @Test
    @DisplayName("PRD-014 AC-1.4 情境 1：5xx 退避（2^n 分鐘），未到期不呼叫；第 5 次仍 503 → FAILED、attempts 5，之後不再呼叫；訂單與站內通知不受影響")
    void retryAndCap() throws Exception {
        UUID orderId = book(today().plusDays(3));
        UUID n1 = jdbc.queryForObject("SELECT id FROM notifications WHERE user_id = ? AND type = 'NEW_BOOKING_REQUEST'", UUID.class, sitter);
        RESEND.script(email(sitter), Reply.of(503));
        freezeT();
        jdbc.update("UPDATE notifications SET email_next_attempt_at = ? WHERE id = ?", t(-60), n1);
        long[] backoffMinutes = {2, 4, 8, 16};
        for (int attempt = 1; attempt <= 5; attempt++) {
            dispatch();
            assertThat(attempts(n1)).isEqualTo(attempt);
            assertThat(RESEND.requestsTo(email(sitter))).hasSize(attempt);
            if (attempt < 5) {
                assertThat(emailStatus(n1)).isEqualTo("PENDING");
                assertThat(row(n1).get("email_last_error")).isEqualTo("HTTP 503");
                OffsetDateTime next = nextAttempt(n1);
                assertThat(next).isEqualTo(OffsetDateTime.now(clock).plusMinutes(backoffMinutes[attempt - 1]));
                dispatch(); // 未到期
                assertThat(RESEND.requestsTo(email(sitter))).hasSize(attempt);
                clock.freezeAt(next.toInstant());
            }
        }
        assertThat(emailStatus(n1)).isEqualTo("FAILED");
        clock.advance(Duration.ofDays(1));
        dispatch();
        assertThat(RESEND.requestsTo(email(sitter))).hasSize(5);
        assertThat(attempts(n1)).isEqualTo(5);
        assertThat(orderStatus(orderId)).isEqualTo("PENDING");
        assertThat(count("SELECT count(*) FROM notifications WHERE id = ?", n1)).isEqualTo(1);
    }

    @Test
    @DisplayName("PRD-014 AC-1.4 情境 2：429 + Retry-After: 120 → PENDING、attempts 1、next = T + 120 秒；錯誤字串不含回應 body")
    void retryAfter429() throws Exception {
        freezeT();
        UUID n1 = pending(sitter, "SITTER", null, t(-60));
        RESEND.script(email(sitter), Reply.retryAfter(429, "120"));
        JsonNode r = dispatch();
        counts(r, 0, 0, 1);
        assertThat(emailStatus(n1)).isEqualTo("PENDING");
        assertThat(attempts(n1)).isEqualTo(1);
        assertThat(nextAttempt(n1)).isEqualTo(t(120));
        assertThat(row(n1).get("email_last_error")).isEqualTo("HTTP 429 retry-after=120");
    }

    @Test
    @DisplayName("PRD-014 AC-1.4 情境 3：408 無 Retry-After → 指數退避（T + 2 分鐘）")
    void timeout408() throws Exception {
        freezeT();
        UUID n1 = pending(sitter, "SITTER", null, t(-60));
        RESEND.script(email(sitter), Reply.of(408));
        dispatch();
        assertThat(emailStatus(n1)).isEqualTo("PENDING");
        assertThat(attempts(n1)).isEqualTo(1);
        assertThat(nextAttempt(n1)).isEqualTo(t(120));
        assertThat(row(n1).get("email_last_error")).isEqualTo("HTTP 408");
    }

    @Test
    @DisplayName("PRD-014 CQ-13 Retry-After 上限 1 小時；HTTP-date 格式；負值 / 無法解析 → 指數退避")
    void retryAfterParsing() throws Exception {
        freezeT();
        UUID a = pending(sitter, "SITTER", null, t(-60));
        RESEND.script(email(sitter), Reply.retryAfter(408, "7200"));
        dispatch();
        assertThat(nextAttempt(a)).isEqualTo(t(3600));
        assertThat(row(a).get("email_last_error")).isEqualTo("HTTP 408 retry-after=3600");

        UUID b = pending(owner, "OWNER", null, t(-60));
        String httpDate = DateTimeFormatter.RFC_1123_DATE_TIME.format(T.plusSeconds(300).atZone(ZoneOffset.UTC));
        RESEND.script(email(owner), Reply.retryAfter(408, httpDate));
        dispatch();
        assertThat(nextAttempt(b)).isEqualTo(t(300));

        UUID c = pending(stranger, "OWNER", null, t(-60));
        RESEND.script(email(stranger), Reply.retryAfter(408, "-5"));
        dispatch();
        assertThat(nextAttempt(c)).isEqualTo(t(120));
        assertThat(row(c).get("email_last_error")).isEqualTo("HTTP 408");

        UUID d = pending(admin, "OWNER", null, t(-60));
        RESEND.script(email(admin), Reply.retryAfter(408, "soon"));
        dispatch();
        assertThat(nextAttempt(d)).isEqualTo(t(120));
    }

    @Test
    @DisplayName("PRD-014 BR-5 / 審查 I1：收到 429 本輪停止（只呼叫 1 次），其餘列租約釋放、attempts 不變")
    void stopOn429() throws Exception {
        freezeT();
        UUID first = pending(sitter, "SITTER", null, t(-120));
        UUID second = pending(owner, "OWNER", null, t(-60));
        RESEND.script(email(sitter), Reply.retryAfter(429, "1"));
        dispatch();
        assertThat(RESEND.requests()).hasSize(1);
        assertThat(attempts(first)).isEqualTo(1);
        assertThat(emailStatus(second)).isEqualTo("PENDING");
        assertThat(attempts(second)).isZero();
        assertThat(row(second).get("email_claim_token")).isNull();
        assertThat(row(second).get("email_claimed_until")).isNull();
        // 下一輪照常寄出第二列
        dispatch();
        assertThat(emailStatus(second)).isEqualTo("SENT");
    }

    @Test
    @DisplayName("PRD-014 BR-5 / 審查 I1：同一輪不重搶已處理過的列（429 + Retry-After: 0 且不停止時，本輪仍只呼叫 1 次）")
    void noReclaimInSameRun() throws Exception {
        settings.setStopOn429(false);
        UUID n = pending(sitter);
        RESEND.script(email(sitter), Reply.retryAfter(429, "0"), Reply.of(200));
        dispatch();
        assertThat(RESEND.requests()).hasSize(1);
        assertThat(attempts(n)).isEqualTo(1);
        assertThat(emailStatus(n)).isEqualTo("PENDING");
        dispatch();
        assertThat(emailStatus(n)).isEqualTo("SENT");
        assertThat(attempts(n)).isEqualTo(2);
    }

    @Test
    @DisplayName("PRD-014 AC-1.5 其他 4xx（422 / 403）→ FAILED、attempts 1，再跑不呼叫；409（CQ-16）→ FAILED、HTTP 409")
    void otherClientErrorsFail() throws Exception {
        UUID a = pending(sitter);
        UUID b = pending(owner, "OWNER", null, now().minusMinutes(1));
        UUID c = pending(stranger, "OWNER", null, now().minusMinutes(1));
        RESEND.script(email(sitter), Reply.of(422));
        RESEND.script(email(owner), Reply.of(403));
        RESEND.script(email(stranger), Reply.of(409));
        counts(dispatch(), 0, 0, 3);
        for (UUID id : new UUID[]{a, b, c}) {
            assertThat(emailStatus(id)).isEqualTo("FAILED");
            assertThat(attempts(id)).isEqualTo(1);
            assertThat(row(id).get("email_next_attempt_at")).isNull();
        }
        assertThat(row(a).get("email_last_error")).isEqualTo("HTTP 422");
        assertThat(row(c).get("email_last_error")).isEqualTo("HTTP 409");
        RESEND.reset();
        dispatch();
        assertThat(RESEND.requests()).isEmpty();
        assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ? AND id <> ?", sitter, a)).isZero();
    }

    @Test
    @DisplayName("PRD-014 D4 請求逾時 → TIMEOUT、attempts + 1、退避")
    void requestTimeout() throws Exception {
        settings.setRequestTimeout(Duration.ofMillis(300));
        UUID n = pending(sitter);
        RESEND.script(email(sitter), Reply.delayed(200, 1500));
        dispatch();
        assertThat(emailStatus(n)).isEqualTo("PENDING");
        assertThat(attempts(n)).isEqualTo(1);
        assertThat(row(n).get("email_last_error")).isEqualTo("TIMEOUT");
    }

    @Test
    @DisplayName("PRD-014 審查 R2-I2 租約過期視為一次逾時：attempts + 1、LEASE_EXPIRED、退避、本輪不寄；滿 5 次 → FAILED")
    void leaseExpired() throws Exception {
        freezeT();
        UUID n = pending(sitter, "SITTER", null, t(-600));
        jdbc.update("UPDATE notifications SET email_claim_token = ?, email_claimed_until = ? WHERE id = ?", UUID.randomUUID(), t(-1), n);
        dispatch();
        assertThat(RESEND.requests()).isEmpty();
        assertThat(attempts(n)).isEqualTo(1);
        assertThat(emailStatus(n)).isEqualTo("PENDING");
        assertThat(row(n).get("email_last_error")).isEqualTo("LEASE_EXPIRED");
        assertThat(nextAttempt(n)).isEqualTo(t(120));
        assertThat(row(n).get("email_claim_token")).isNull();

        // 租約未過期 → 不被搶
        UUID held = pending(owner, "OWNER", null, t(-600));
        jdbc.update("UPDATE notifications SET email_claim_token = ?, email_claimed_until = ? WHERE id = ?", UUID.randomUUID(), t(60), held);
        dispatch();
        assertThat(attempts(held)).isZero();
        assertThat(RESEND.requestsTo(email(owner))).isEmpty();

        UUID last = pending(stranger, "OWNER", null, t(-600));
        jdbc.update("UPDATE notifications SET email_attempts = 4, email_claim_token = ?, email_claimed_until = ? WHERE id = ?",
                UUID.randomUUID(), t(-1), last);
        dispatch();
        assertThat(emailStatus(last)).isEqualTo("FAILED");
        assertThat(attempts(last)).isEqualTo(5);
        assertThat(RESEND.requestsTo(email(stranger))).isEmpty();
    }

    @Test
    @DisplayName("PRD-014 BR-5 時間預算不足 → 不呼叫 Resend、釋放本批租約、attempts 不變")
    void budgetExhaustedReleasesLease() throws Exception {
        settings.setTimeBudget(Duration.ofSeconds(1));
        UUID n = pending(sitter);
        dispatch();
        assertThat(RESEND.requests()).isEmpty();
        assertThat(emailStatus(n)).isEqualTo("PENDING");
        assertThat(attempts(n)).isZero();
        assertThat(row(n).get("email_claim_token")).isNull();
        assertThat(row(n).get("email_claimed_until")).isNull();
    }

    @Test
    @DisplayName("PRD-014 AC-1.8 情境 2：待寄送後收件者註銷 → C11 不呼叫 Resend、轉 SKIPPED_ACCOUNT_CLOSED、attempts 不變")
    void closedAccountBeforeSend() throws Exception {
        UUID n = pending(owner, "OWNER", null, now().minusMinutes(1));
        jdbc.update("UPDATE users SET is_deleted = true WHERE id = ?", owner);
        counts(dispatch(), 1, 0, 0);
        assertThat(RESEND.requests()).isEmpty();
        assertThat(emailStatus(n)).isEqualTo("SKIPPED_ACCOUNT_CLOSED");
        assertThat(attempts(n)).isZero();
    }

    private void bulkPending(UUID recipient, int n, boolean sameCreatedAt) {
        jdbc.update("INSERT INTO notifications (id, user_id, role_target, title, content, category, mandatory, type, link_url, is_read, "
                + "email_status, email_attempts, email_next_attempt_at, created_at) "
                + "SELECT gen_random_uuid(), ?, 'SITTER', 't', 'c', 'ACCOUNT_AUTH', true, 'KYC_APPROVED', '/sitter/kyc', false, 'PENDING', 0, "
                + "now() - interval '1 hour', now() - interval '1 hour' + CASE WHEN ? THEN interval '0' ELSE g * interval '1 millisecond' END "
                + "FROM generate_series(1, ?) g", recipient, sameCreatedAt, n);
    }

    @Test
    @DisplayName("PRD-014 BR-5 時間預算也限制不呼叫 Resend 的路徑：3000 列全走 SUPPRESSED_TEST、預算 0.3 秒 → 在預算內停止、未處理列仍 PENDING 且無租約；下一輪接著處理")
    void budgetStopsSuppressedOnlyRun() throws Exception {
        UUID t = testSitter(null);
        bulkPending(t, 3000, false);
        settings.setTimeBudget(Duration.ofMillis(300));
        long start = System.nanoTime();
        JsonNode r = body(dispatchRaw("recipientUserId=" + t).andExpect(status().isOk()));
        long elapsedMs = (System.nanoTime() - start) / 1_000_000;
        int first = r.get("processed").asInt();
        assertThat(first).isLessThan(3000);
        assertThat(elapsedMs).as("一批（10 列）之內停止").isLessThan(3000L);
        assertThat(RESEND.requests()).isEmpty();
        assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ? AND email_status = 'SUPPRESSED_TEST'", t)).isEqualTo(first);
        assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ? AND email_status = 'PENDING' AND email_claim_token IS NULL", t))
                .isEqualTo(3000 - first);
        settings.setTimeBudget(Duration.ZERO);
        counts(body(dispatchRaw("recipientUserId=" + t).andExpect(status().isOk())), 0, 0, 0);
        settings.setTimeBudget(Duration.ofSeconds(50));
        JsonNode rest = body(dispatchRaw("recipientUserId=" + t).andExpect(status().isOk()));
        assertThat(rest.get("processed").asInt()).isEqualTo(3000 - first);
    }

    @Test
    @DisplayName("PRD-014 BR-5 / 審查 I1 搶單游標 (created_at, id)：25 列 created_at 完全相同、跨 3 批（chunk 10）→ 每列恰處理一次，無遺漏、無重搶")
    void cursorHandlesTies() throws Exception {
        UUID t = testSitter(null);
        bulkPending(t, 25, true);
        counts(body(dispatchRaw("recipientUserId=" + t).andExpect(status().isOk())), 25, 0, 0);
        assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ? AND email_status = 'SUPPRESSED_TEST' AND email_attempts = 0", t))
                .isEqualTo(25);
    }
}
