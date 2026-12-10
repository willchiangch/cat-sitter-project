package com.petsitter.domain.model.trust;

import com.petsitter.domain.model.VersionedEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import lombok.experimental.SuperBuilder;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * 保母認證狀態（SD-TRUST §3.1 / §5.1，每位保母至多一列，無列 = UNVERIFIED）。列由 {@code KycStandingLock} 以
 * {@code INSERT ... ON CONFLICT DO NOTHING} 建立後 {@code FOR UPDATE}；{@code @Version} 只作最後防線。
 */
@Entity
@Table(name = "kyc_standings")
@Getter
@Setter
@SuperBuilder
@NoArgsConstructor
public class KycStanding extends VersionedEntity {

    @Column(name = "sitter_id", nullable = false, updatable = false)
    private UUID sitterId;

    @Enumerated(EnumType.STRING)
    @Column(name = "kyc_status", nullable = false, length = 20)
    private KycStatus kycStatus;

    @Column(name = "latest_record_id")
    private UUID latestRecordId;

    @Column(name = "suspend_reason", length = 300)
    private String suspendReason;

    @Column(name = "suspended_at")
    private OffsetDateTime suspendedAt;

    @Column(name = "suspended_by")
    private UUID suspendedBy;

    @Column(name = "account_closed_at")
    private OffsetDateTime accountClosedAt;

    public void clearSuspension() {
        this.suspendReason = null;
        this.suspendedAt = null;
        this.suspendedBy = null;
    }
}
