package com.petsitter.notify;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import testsupport.notify.FakeResendGateway.Reply;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/** SD-NOTIFY §4.3 搶單（PRD-014 AC-1.6 情境 1，審查 I3）：兩條執行緒真打 NC1，不 mock 鎖。 */
@DisplayName("SD-NOTIFY NotificationDispatchConcurrencyIntegrationTest")
class NotificationDispatchConcurrencyIntegrationTest extends NotifyIntegrationTestBase {

    @Test
    @DisplayName("PRD-014 AC-1.6 情境 1：Resend 延遲 3 秒、兩個 C11 同時執行 → 對 N1 恰呼叫 1 次、SENT、attempts 1、兩者皆 200；搶單期間 NA5 不被阻塞")
    void twoDispatchersOneSend() throws Exception {
        UUID n1 = pending(sitter);
        RESEND.script(email(sitter), Reply.delayed(200, 3000));

        CompletableFuture<Long> readDuring = CompletableFuture.supplyAsync(() -> {
            try {
                long deadline = System.currentTimeMillis() + 5000;
                while (RESEND.requests().isEmpty() && System.currentTimeMillis() < deadline) {
                    Thread.sleep(20);
                }
                long start = System.nanoTime();
                int st = read(n1, bearer(sitter, "SITTER")).andReturn().getResponse().getStatus();
                assertThat(st).isEqualTo(200);
                return (System.nanoTime() - start) / 1_000_000;
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        int[] codes = race(
                () -> mvc.perform(post("/api/internal/cron/notifications/email-dispatch").header("X-Internal-Secret", SECRET)),
                () -> mvc.perform(post("/api/internal/cron/notifications/email-dispatch").header("X-Internal-Secret", SECRET)));
        assertThat(codes).containsExactly(200, 200);
        assertThat(RESEND.requests().stream().filter(r -> n1.toString().equals(r.idempotencyKey()))).hasSize(1);
        assertThat(emailStatus(n1)).isEqualTo("SENT");
        assertThat(attempts(n1)).isEqualTo(1);
        // 第三個執行緒在 Resend 呼叫進行中標記已讀：不等搶單者（列鎖已隨搶單語句提交釋放）
        assertThat(readDuring.get(10, TimeUnit.SECONDS)).isLessThan(2000L);
        assertThat(row(n1).get("is_read")).isEqualTo(true);
    }

    @Test
    @DisplayName("PRD-014 審查 I3：另一交易持有訂單 FOR NO KEY UPDATE 時，搶單不被阻塞且仍搶到該訂單的通知（FOR UPDATE OF n 只鎖通知列）")
    void orderRowLockDoesNotBlockClaim() throws Exception {
        UUID orderId = fx.order(owner, sitter, "CONFIRMED");
        UUID n = pending(sitter, "SITTER", owner, now().minusMinutes(1));
        jdbc.update("UPDATE notifications SET related_order_id = ? WHERE id = ?", orderId, n);
        CountDownLatch locked = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(1);
        CompletableFuture<Void> holder = CompletableFuture.runAsync(() -> {
            try (Connection c = dataSource.getConnection()) {
                c.setAutoCommit(false);
                try (PreparedStatement ps = c.prepareStatement("SELECT id FROM orders WHERE id = ? FOR NO KEY UPDATE")) {
                    ps.setObject(1, orderId);
                    ps.executeQuery();
                }
                locked.countDown();
                done.await(15, TimeUnit.SECONDS);
                c.rollback();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
        try {
            Instant start = Instant.now();
            dispatch();
            assertThat(Duration.between(start, Instant.now())).isLessThan(Duration.ofSeconds(5));
            assertThat(emailStatus(n)).isEqualTo("SENT");
        } finally {
            done.countDown();
            holder.get(10, TimeUnit.SECONDS);
        }
    }
}
