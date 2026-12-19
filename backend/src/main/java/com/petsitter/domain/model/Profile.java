package com.petsitter.domain.model;

import com.petsitter.infrastructure.security.BankAccountInfoCryptoConverter;
import jakarta.persistence.*;
import lombok.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;

import java.time.OffsetDateTime;
import java.util.UUID;

@Entity
@Table(name = "profiles")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
/**
 * 角色 profile（SD-IDENTITY 擁有，未重建）。{@code kyc_status} / {@code is_open} 已遷入 SD-TRUST {@code kyc_standings}
 * （欄位由 SD-TRUST contract V20261212_40 刪除：已建立於 db/pending，第二次發布移入 db/migration；不再映射）；公開檔案欄位已遷入 SD-SUPPLY {@code sitter_public_profiles}（舊欄位於第二次發布 SD-SUPPLY contract V20261212_30 刪除，不再映射）。
 */
public class Profile {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(nullable = false, length = 50)
    private String type; // SITTER, CLIENT

    @Builder.Default
    @Column(name = "trust_score", nullable = false)
    private int trustScore = 100;

    @Convert(converter = BankAccountInfoCryptoConverter.class)
    @org.hibernate.annotations.JdbcTypeCode(org.hibernate.type.SqlTypes.JSON)
    @Column(name = "bank_account_info", columnDefinition = "jsonb")
    private BankAccountInfo bankAccountInfo;

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private OffsetDateTime createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt;

    @Version
    private Integer version;
}

