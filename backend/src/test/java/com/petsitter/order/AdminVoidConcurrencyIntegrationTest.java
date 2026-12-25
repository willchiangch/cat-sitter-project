package com.petsitter.order;

import com.petsitter.application.service.order.OrderLockService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.util.AopTestUtils;
import org.springframework.test.web.servlet.ResultActions;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.reset;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * E16 兩位 ADMIN / 保母確認與作廢競爭（SD-ORDER §10.3 AdminVoidConcurrencyIntegrationTest 2026-12-24 新增案例；PRD-020 AC-1.7）。
 * 「已通過授權檢查、尚未取鎖」以 {@code @MockitoSpyBean OrderLockService} + {@link CountDownLatch} 停住後到者，讓另一方先完成（審查第 3 輪 O-7）。
 */
@DisplayName("E16 AdminVoidConcurrencyIntegrationTest（PRD-020）")
class AdminVoidConcurrencyIntegrationTest extends AdminMediationTestBase {

    @MockitoSpyBean
    private OrderLockService orderLockService;

    @AfterEach
    void resetSpy() {
        reset(AopTestUtils.<OrderLockService>getUltimateTargetObject(orderLockService));
    }

    /** PENDING_PAYMENT、INITIAL SUBMITTED、OPEN INITIAL_PAYMENT_UNVERIFIED 待辦。回傳 [orderId, paymentId, submissionId]。 */
    private UUID[] escalated() throws Exception {
        UUID orderId = book(d1());
        UUID pay = quote(orderId);
        UUID sub = submitProof(orderId, pay, ownerToken());
        jdbc.update("INSERT INTO admin_tasks (id, type, order_id, payment_id, status, opened_by_role) VALUES (?, 'INITIAL_PAYMENT_UNVERIFIED', ?, ?, 'OPEN', 'SYSTEM')",
                UUID.randomUUID(), orderId, pay);
        return new UUID[]{orderId, pay, sub};
    }

    private ResultActions voidPay(String token, UUID orderId, UUID pay) throws Exception {
        return mvc.perform(postJson("/api/admin/orders/{o}/payments/{p}/void", token, key(), Map.of("reason", "雙方自行處理"), orderId, pay));
    }

    private void assertSingleVoid(UUID orderId) {
        assertThat(count("SELECT count(*) FROM order_logs WHERE order_id = ? AND action_type = 'PAYMENT_VOIDED_BY_ADMIN'", orderId)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM notifications WHERE related_order_id = ? AND type = 'PAYMENT_VOIDED_BY_ADMIN' AND user_id = ?",
                orderId, owner)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM notifications WHERE related_order_id = ? AND type = 'PAYMENT_VOIDED_BY_ADMIN' AND user_id = ?",
                orderId, sitter)).isEqualTo(1);
    }

    /**
     * 讓下一次 {@code lockForTransition} 停在取鎖前（已通過鎖前授權），{@code reached} 觸發後由呼叫端放行 {@code release}；
     * 只攔截一次，之後的呼叫照常。
     */
    private void pauseNextLock(CountDownLatch reached, CountDownLatch release) {
        AtomicBoolean armed = new AtomicBoolean(true);
        doAnswer(inv -> {
            if (armed.compareAndSet(true, false)) {
                reached.countDown();
                assertThat(release.await(20, TimeUnit.SECONDS)).isTrue();
            }
            return inv.callRealMethod();
        }).when(AopTestUtils.<OrderLockService>getUltimateTargetObject(orderLockService)).lockForTransition(any());
    }

    @Test
    @DisplayName("PRD-020 AC-1.7 兩位 ADMIN 依序作廢（ADMIN-1 完成後 ADMIN-2 才送）→ ADMIN-2 403 FORBIDDEN（待辦已關閉，取鎖前）；作廢 log 1 筆、每方作廢通知 1 則")
    void secondAdminSequential() throws Exception {
        UUID admin2 = fx.user("admin2-" + UUID.randomUUID() + "@test.com", "ADMIN");
        UUID[] ids = escalated();
        voidPay(adminToken(), ids[0], ids[1]).andExpect(status().isOk());
        voidPay(bearer(admin2, "ADMIN"), ids[0], ids[1]).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));
        assertSingleVoid(ids[0]);
    }

    @Test
    @DisplayName("PRD-020 AC-1.7 ADMIN-2 已通過授權、停在取鎖前，ADMIN-1 先完成 → ADMIN-2 409 PAYMENT_STATE_CONFLICT（鎖後重驗）；作廢 log 1 筆、每方作廢通知 1 則")
    void secondAdminPassedAuthorization() throws Exception {
        UUID admin2 = fx.user("admin2-" + UUID.randomUUID() + "@test.com", "ADMIN");
        UUID[] ids = escalated();
        CountDownLatch reached = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        pauseNextLock(reached, release);
        CompletableFuture<Integer> second = CompletableFuture.supplyAsync(() -> {
            try {
                return voidPay(bearer(admin2, "ADMIN"), ids[0], ids[1]).andReturn().getResponse().getStatus();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(reached.await(20, TimeUnit.SECONDS)).isTrue();
        voidPay(adminToken(), ids[0], ids[1]).andExpect(status().isOk());
        release.countDown();
        assertThat(second.get(30, TimeUnit.SECONDS)).isEqualTo(409);
        assertSingleVoid(ids[0]);
        assertThat(orderStatus(ids[0])).isEqualTo("CANCELLED");
    }

    @Test
    @DisplayName("PRD-020 AC-1.7 舊畫面：保母先確認收款（待辦 RESOLVED）後 ADMIN 才作廢 → 403 FORBIDDEN、訂單 CONFIRMED；ADMIN 已通過授權而保母先取得鎖 → ADMIN 409 PAYMENT_STATE_CONFLICT、payment VERIFIED")
    void sitterVerifiesFirst() throws Exception {
        UUID[] a = escalated();
        verify(a[0], a[1], a[2], sitterToken()).andExpect(status().isOk());
        voidPay(adminToken(), a[0], a[1]).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));
        assertThat(orderStatus(a[0])).isEqualTo("CONFIRMED");

        UUID[] b = escalated();
        CountDownLatch reached = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        pauseNextLock(reached, release);
        CompletableFuture<String> adminCall = CompletableFuture.supplyAsync(() -> {
            try {
                return voidPay(adminToken(), b[0], b[1]).andReturn().getResponse().getContentAsString();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(reached.await(20, TimeUnit.SECONDS)).isTrue();
        verify(b[0], b[1], b[2], sitterToken()).andExpect(status().isOk());
        release.countDown();
        assertThat(json.readTree(adminCall.get(30, TimeUnit.SECONDS)).get("code").asString()).isEqualTo("PAYMENT_STATE_CONFLICT");
        assertThat(jdbc.queryForObject("SELECT status FROM payments WHERE id = ?", String.class, b[1])).isEqualTo("VERIFIED");
        assertThat(orderStatus(b[0])).isEqualTo("CONFIRMED");
        assertThat(count("SELECT count(*) FROM order_logs WHERE order_id = ? AND action_type = 'PAYMENT_VOIDED_BY_ADMIN'", b[0])).isZero();
    }
}
