package com.petsitter.domain.repository.trust;

import com.petsitter.domain.model.trust.KycAuditLog;
import com.petsitter.domain.repository.AppendOnlyInsert;
import com.petsitter.domain.repository.AppendOnlyRepository;

import java.util.List;
import java.util.UUID;

/** 稽核實體：append-only（SD-GLOBAL-SPEC §4.3、SD-TRUST §7.1）。 */
public interface KycAuditLogRepository extends AppendOnlyRepository<KycAuditLog, UUID>, AppendOnlyInsert<KycAuditLog> {

    List<KycAuditLog> findBySitterIdOrderByCreatedAtAscIdAsc(UUID sitterId);
}
