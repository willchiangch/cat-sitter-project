package com.petsitter.domain.model.trust;

import com.petsitter.domain.model.AuditedEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import lombok.experimental.SuperBuilder;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * KYC 紀錄（SD-TRUST §3.2 / §5.1）：{@code PENDING → APPROVED / REJECTED}；被新提交取代只寫 {@code superseded_at}；
 * {@code files_deleted_at} 是檔案生命週期標記。所有寫入都在 {@code kyc_standings} 列鎖下或 KC1 列鎖下，不需版本。
 * {@code is_deleted} / {@code created_by} / {@code updated_by} / {@code version} 舊欄位不映射（contract 遷移刪除）。
 */
@Entity
@Table(name = "kyc_records")
@Getter
@Setter
@SuperBuilder
@NoArgsConstructor
public class KycRecord extends AuditedEntity {

    public static final String PENDING = "PENDING";
    public static final String APPROVED = "APPROVED";
    public static final String REJECTED = "REJECTED";

    @Column(name = "sitter_id", nullable = false, updatable = false)
    private UUID sitterId;

    @Column(name = "id_card_front_key", nullable = false, length = 512, updatable = false)
    private String idCardFrontKey;

    @Column(name = "selfie_key", nullable = false, length = 512, updatable = false)
    private String selfieKey;

    @Column(name = "status", nullable = false, length = 50)
    private String status;

    @Column(name = "reject_reason", length = 500)
    private String rejectReason;

    @Column(name = "reviewed_by")
    private UUID reviewedBy;

    @Column(name = "reviewed_at")
    private OffsetDateTime reviewedAt;

    @Column(name = "submitted_at", nullable = false)
    private OffsetDateTime submittedAt;

    /** 判定格式 {@code JPEG} / {@code PNG}；遷移前舊資料可為 null（簽名改 octet-stream + attachment，§5.2）。 */
    @Column(name = "front_format", length = 8, updatable = false)
    private String frontFormat;

    @Column(name = "selfie_format", length = 8, updatable = false)
    private String selfieFormat;

    @Column(name = "superseded_at")
    private OffsetDateTime supersededAt;

    @Column(name = "files_deleted_at")
    private OffsetDateTime filesDeletedAt;
}
