package com.petsitter.application.service.supply;

import com.petsitter.application.exception.OrderBusyException;
import com.petsitter.application.exception.PersistenceErrorClassifier;
import com.petsitter.domain.model.supply.SitterPublicProfile;
import com.petsitter.domain.repository.supply.SitterPublicProfileRepository;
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
 * 公開檔案寫入鎖（SD-SUPPLY §3.2）：{@code SET LOCAL lock_timeout = '3s'} → {@code INSERT ... ON CONFLICT (sitter_id) DO NOTHING}
 * → {@code SELECT ... FOR NO KEY UPDATE}（不擋 tags / areas 的 FK {@code KEY SHARE}）→ 已受管則 refresh。逾時 → 409 {@code ORDER_BUSY}。
 */
@Component
@RequiredArgsConstructor
public class PublicProfileRowLocker {

    private final JdbcTemplate jdbc;
    private final SitterPublicProfileRepository repository;

    @PersistenceContext
    private EntityManager entityManager;

    @Transactional(propagation = Propagation.MANDATORY)
    public SitterPublicProfile getOrCreateForUpdate(UUID sitterId) {
        try {
            jdbc.execute("SET LOCAL lock_timeout = '3s'");
            jdbc.update("INSERT INTO sitter_public_profiles (id, sitter_id) VALUES (?, ?) ON CONFLICT (sitter_id) DO NOTHING",
                    UUID.randomUUID(), sitterId);
            jdbc.queryForList("SELECT id FROM sitter_public_profiles WHERE sitter_id = ? FOR NO KEY UPDATE", UUID.class, sitterId);
        } catch (PessimisticLockingFailureException e) {
            throw new OrderBusyException(e);
        } catch (DataAccessException e) {
            if (PersistenceErrorClassifier.classify(e).kind() == PersistenceErrorClassifier.Kind.LOCK_UNAVAILABLE) {
                throw new OrderBusyException(e);
            }
            throw e;
        }
        SitterPublicProfile profile = repository.findBySitterId(sitterId)
                .orElseThrow(() -> new IllegalStateException("sitter_public_profiles row missing after insert"));
        entityManager.refresh(profile);
        return profile;
    }
}
