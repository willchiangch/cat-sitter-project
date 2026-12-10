package com.petsitter.application.service.trust;

import com.petsitter.domain.model.trust.KycAuditLog;
import com.petsitter.domain.repository.trust.KycAuditLogRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/** KYC 稽核（SD-TRUST §7.1）：與狀態變更同交易（{@code MANDATORY}）；append-only；log 不印稽核全文（GLOBAL §2.9）。 */
@Component
@RequiredArgsConstructor
public class KycAuditWriter {

    public static final String SUBMITTED = "KYC_SUBMITTED";
    public static final String APPROVED = "KYC_APPROVED";
    public static final String REJECTED = "KYC_REJECTED";
    public static final String SUSPENDED = "SITTER_SUSPENDED";
    public static final String UNSUSPENDED = "SITTER_UNSUSPENDED";
    public static final String FILES_DELETED = "KYC_FILES_DELETED";

    private final KycAuditLogRepository repository;

    public record Entry(UUID sitterId, UUID recordId, String action, UUID operatorUserId, String beforeStatus,
                        String afterStatus, String reason, String deletionCause, Map<String, Object> payload,
                        OffsetDateTime createdAt) {
    }

    /** {@code operatorUserId == null} → {@code SYSTEM}。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public KycAuditLog write(Entry e) {
        Map<String, Object> payload = new LinkedHashMap<>();
        if (e.payload() != null) {
            e.payload().forEach((k, v) -> {
                if (v != null) {
                    payload.put(k, v);
                }
            });
        }
        return repository.insert(KycAuditLog.builder()
                .sitterId(e.sitterId())
                .recordId(e.recordId())
                .action(e.action())
                .operatorType(e.operatorUserId() == null ? "SYSTEM" : "USER")
                .operatorUserId(e.operatorUserId())
                .beforeStatus(e.beforeStatus())
                .afterStatus(e.afterStatus())
                .reason(e.reason())
                .deletionCause(e.deletionCause())
                .payload(payload)
                .createdAt(e.createdAt())
                .build());
    }
}
