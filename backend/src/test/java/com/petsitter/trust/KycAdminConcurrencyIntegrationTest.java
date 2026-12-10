package com.petsitter.trust;

import com.petsitter.application.exception.PersistenceErrorClassifier;
import com.petsitter.domain.model.trust.KycStanding;
import com.petsitter.domain.model.trust.KycStatus;
import com.petsitter.domain.repository.trust.KycStandingRepository;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.time.Duration;
import java.util.Arrays;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycAdminConcurrencyIntegrationTest（kyc_standings 列鎖序列化）")
class KycAdminConcurrencyIntegrationTest extends TrustIntegrationTestBase {

    @Autowired
    private KycStandingRepository standingRepository;
    @Autowired
    private PlatformTransactionManager transactionManager;

    private static void oneOkOneConflict(int[] codes) {
        Arrays.sort(codes);
        assertThat(codes).containsExactly(200, 409);
    }

    @Test
    @DisplayName("PRD-017 AC-2.7 核准 vs 退件同時送出：恰一個 200、另一個 409；稽核與通知恰 1 組")
    void approveVsReject() throws Exception {
        UUID s = newSitter(null);
        UUID r = submitOk(s);
        oneOkOneConflict(race(() -> approve(r), () -> reject(r, Map.of("rejectReason", "併發退件"))));
        String st = standing(s);
        assertThat(st).isIn("VERIFIED", "REJECTED");
        assertThat(count("SELECT count(*) FROM kyc_audit_logs WHERE sitter_id = ? AND action IN ('KYC_APPROVED','KYC_REJECTED')", s)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ? AND type IN ('KYC_APPROVED','KYC_REJECTED')", s)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT status FROM kyc_records WHERE id = ?", String.class, r))
                .isEqualTo("VERIFIED".equals(st) ? "APPROVED" : "REJECTED");
    }

    @Test
    @DisplayName("PRD-017 AC-2.7 解除 vs 解除、停權 vs 停權：各恰一個 200、另一個 409；稽核與通知恰 1 組")
    void unsuspendTwiceAndSuspendTwice() throws Exception {
        UUID s = newSitter("SUSPENDED");
        oneOkOneConflict(race(() -> unsuspend(s, Map.of("unsuspendReason", "a")), () -> unsuspend(s, Map.of("unsuspendReason", "b"))));
        assertThat(count("SELECT count(*) FROM kyc_audit_logs WHERE sitter_id = ? AND action = 'SITTER_UNSUSPENDED'", s)).isEqualTo(1);
        assertThat(notifications(s, "SITTER_UNSUSPENDED")).isEqualTo(1);
        oneOkOneConflict(race(() -> suspend(s, Map.of("suspendReason", "a")), () -> suspend(s, Map.of("suspendReason", "b"))));
        assertThat(count("SELECT count(*) FROM kyc_audit_logs WHERE sitter_id = ? AND action = 'SITTER_SUSPENDED'", s)).isEqualTo(1);
        assertThat(notifications(s, "SITTER_SUSPENDED")).isEqualTo(1);
        assertThat(standing(s)).isEqualTo("SUSPENDED");
    }

    @Test
    @DisplayName("PRD-017 EX-17 鎖等待逾時（另一交易持有 kyc_standings 列鎖 > 3 秒）→ 409 ORDER_BUSY + Retry-After: 1，無寫入")
    void lockTimeout() throws Exception {
        UUID s = newSitter("VERIFIED");
        CountDownLatch locked = new CountDownLatch(1);
        CompletableFuture<Void> holder = CompletableFuture.runAsync(() -> {
            try (Connection c = dataSource.getConnection()) {
                c.setAutoCommit(false);
                try (PreparedStatement ps = c.prepareStatement("SELECT id FROM kyc_standings WHERE sitter_id = ? FOR UPDATE")) {
                    ps.setObject(1, s);
                    ps.executeQuery();
                }
                locked.countDown();
                Thread.sleep(Duration.ofSeconds(5).toMillis());
                c.rollback();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
        suspend(s, Map.of("suspendReason", "x")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("ORDER_BUSY")).andExpect(header().string("Retry-After", "1"));
        holder.get(15, TimeUnit.SECONDS);
        assertThat(standing(s)).isEqualTo("VERIFIED");
        assertThat(auditActions(s)).isEmpty();
    }

    @Test
    @DisplayName("SD-TRUST §3.4 @Version 防線：繞過鎖直接併發更新 → 樂觀鎖衝突（分類為 VERSION_CONFLICT → ORDER_BUSY）")
    void versionGuard() {
        UUID s = newSitter("VERIFIED");
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        assertThatThrownBy(() -> tx.executeWithoutResult(st -> {
            KycStanding standing = standingRepository.findBySitterId(s).orElseThrow();
            jdbcBump(s);
            standing.setKycStatus(KycStatus.SUSPENDED);
            standing.setSuspendReason("x");
            standing.setSuspendedAt(java.time.OffsetDateTime.now());
            standingRepository.flush();
        })).satisfies(e -> assertThat(PersistenceErrorClassifier.classify(e).kind())
                .isEqualTo(PersistenceErrorClassifier.Kind.VERSION_CONFLICT));
        assertThat(standing(s)).isEqualTo("VERIFIED");
    }

    private void jdbcBump(UUID sitterId) {
        try (Connection c = dataSource.getConnection()) {
            c.setAutoCommit(true);
            try (PreparedStatement ps = c.prepareStatement("UPDATE kyc_standings SET version = version + 1 WHERE sitter_id = ?")) {
                ps.setObject(1, sitterId);
                ps.executeUpdate();
            }
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
