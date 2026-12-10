package com.petsitter.domain.model.trust;

import com.petsitter.domain.model.order.JsonbConverters;
import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.ColumnTransformer;

import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

/** KYC 稽核（SD-TRUST §7.1，append-only，與狀態變更同交易）。不可變列，不繼承基底。 */
@Entity
@Table(name = "kyc_audit_logs")
@Getter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class KycAuditLog {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @Column(name = "sitter_id", nullable = false, updatable = false)
    private UUID sitterId;

    @Column(name = "record_id", updatable = false)
    private UUID recordId;

    @Column(name = "action", nullable = false, updatable = false)
    private String action;

    @Column(name = "operator_type", nullable = false, updatable = false)
    private String operatorType;

    @Column(name = "operator_user_id", updatable = false)
    private UUID operatorUserId;

    @Column(name = "before_status", updatable = false)
    private String beforeStatus;

    @Column(name = "after_status", updatable = false)
    private String afterStatus;

    @Column(name = "reason", updatable = false)
    private String reason;

    @Column(name = "deletion_cause", updatable = false)
    private String deletionCause;

    @Convert(converter = JsonbConverters.PayloadConverter.class)
    @ColumnTransformer(read = "payload::text", write = "?::jsonb")
    @Column(name = "payload", columnDefinition = "jsonb", nullable = false, updatable = false)
    private Map<String, Object> payload;

    @Column(name = "created_at", nullable = false, updatable = false)
    private OffsetDateTime createdAt;
}
