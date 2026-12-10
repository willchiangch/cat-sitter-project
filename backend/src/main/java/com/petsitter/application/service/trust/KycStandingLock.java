package com.petsitter.application.service.trust;

import com.petsitter.application.exception.OrderBusyException;
import com.petsitter.application.exception.PersistenceErrorClassifier;
import com.petsitter.domain.model.trust.KycStanding;
import com.petsitter.domain.repository.trust.KycStandingRepository;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/**
 * {@code kyc_standings} 列鎖（SD-TRUST §3.4）：{@code SET LOCAL lock_timeout = '3s'} →
 * {@code INSERT ... ON CONFLICT (sitter_id) DO NOTHING}（確保列存在）→ {@code SELECT ... FOR UPDATE} → 已受管則 {@code refresh}。
 * 逾時 / 死結（55P03 / 40P01）→ 409 {@code ORDER_BUSY}。鎖順序：一律先鎖本列，再讀寫 {@code kyc_records}、{@code kyc_audit_logs}。
 */
@Component
@RequiredArgsConstructor
public class KycStandingLock {

    static final String LOCK_TIMEOUT = "3s";

    private final JdbcTemplate jdbc;
    private final KycStandingRepository repository;

    @PersistenceContext
    private EntityManager entityManager;

    @Transactional(propagation = Propagation.MANDATORY)
    public KycStanding lock(UUID sitterId) {
        try {
            jdbc.execute("SET LOCAL lock_timeout = '" + LOCK_TIMEOUT + "'");
            jdbc.update("INSERT INTO kyc_standings (sitter_id) VALUES (?) ON CONFLICT (sitter_id) DO NOTHING", sitterId);
            jdbc.queryForList("SELECT id FROM kyc_standings WHERE sitter_id = ? FOR UPDATE", UUID.class, sitterId);
        } catch (PessimisticLockingFailureException e) {
            throw new OrderBusyException(e);
        } catch (DataAccessException e) {
            if (PersistenceErrorClassifier.classify(e).kind() == PersistenceErrorClassifier.Kind.LOCK_UNAVAILABLE) {
                throw new OrderBusyException(e);
            }
            throw e;
        }
        KycStanding standing = repository.findBySitterId(sitterId)
                .orElseThrow(() -> new IllegalStateException("kyc_standings row missing after insert"));
        entityManager.refresh(standing);
        return standing;
    }
}
