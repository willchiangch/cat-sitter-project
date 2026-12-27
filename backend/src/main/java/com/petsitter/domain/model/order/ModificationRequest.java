package com.petsitter.domain.model.order;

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
import jakarta.persistence.Convert;
import org.hibernate.annotations.ColumnTransformer;

import java.time.OffsetDateTime;
import java.util.EnumSet;
import java.util.Set;
import java.util.UUID;

/** 變更請求（SD-ORDER §5.1.1 第 2 段、§3.3）。 */
@Entity
@Table(name = "modification_requests")
@Getter
@Setter
@SuperBuilder
@NoArgsConstructor
public class ModificationRequest extends VersionedEntity {

    public static final Set<ModificationStatus> OPEN_STATUSES = EnumSet.of(
            ModificationStatus.REQUESTED, ModificationStatus.QUOTED,
            ModificationStatus.AWAITING_SUPPLEMENT, ModificationStatus.AWAITING_REFUND);

    @Column(name = "order_id", nullable = false, updatable = false)
    private UUID orderId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private ModificationStatus status;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, updatable = false)
    private ModificationType type;

    @Enumerated(EnumType.STRING)
    @Column(name = "initiated_by", nullable = false, updatable = false)
    private InitiatedBy initiatedBy;

    @Column(name = "initiated_by_user_id", updatable = false)
    private UUID initiatedByUserId;

    @Column(nullable = false, updatable = false, length = 200)
    private String reason;

    @Convert(converter = JsonbConverters.ModificationContentConverter.class)
    @ColumnTransformer(read = "requested_content::text", write = "?::jsonb")
    @Column(name = "requested_content", columnDefinition = "jsonb")
    private ModificationContent requestedContent;

    @Convert(converter = JsonbConverters.ModificationContentConverter.class)
    @ColumnTransformer(read = "quoted_content::text", write = "?::jsonb")
    @Column(name = "quoted_content", columnDefinition = "jsonb")
    private ModificationContent quotedContent;

    @Column(name = "system_amount")
    private Integer systemAmount;

    @Column(name = "surcharge_amount")
    private Integer surchargeAmount;

    @Column(name = "discount_amount")
    private Integer discountAmount;

    @Column(name = "adjustment_reason", length = 200)
    private String adjustmentReason;

    @Column(name = "new_total_amount")
    private Integer newTotalAmount;

    @Column(name = "quoted_net_paid")
    private Integer quotedNetPaid;

    @Column(name = "quoted_diff")
    private Integer quotedDiff;

    @Column(name = "agreed_net_paid")
    private Integer agreedNetPaid;

    @Column(name = "agreed_diff")
    private Integer agreedDiff;

    @Column(name = "quoted_at")
    private OffsetDateTime quotedAt;

    @Column(name = "agreed_at")
    private OffsetDateTime agreedAt;

    @Column(name = "expires_at")
    private OffsetDateTime expiresAt;

    @Column(name = "ended_at")
    private OffsetDateTime endedAt;

    @Column(name = "reject_reason", length = 200)
    private String rejectReason;

    @Column(name = "source_modification_id", updatable = false)
    private UUID sourceModificationId;

    public boolean isOpen() {
        return OPEN_STATUSES.contains(status);
    }

    /**
     * 衍生結束原因（SD-ORDER §3.3「endedReason 推導」，PRD-020 BR-19）：{@code status = REJECTED} 且 {@code agreed_at} 非 null
     * → {@link ModificationEndedReason#ADMIN_MEDIATED}；其他 null。E18 / E19 / E27 唯一判斷來源，不得另寫條件。
     * 不變式（{@code agreed_at} 只由 E23 / T9 寫入）由 {@code OrderAggregateArchTest} 守住。
     */
    public ModificationEndedReason endedReason() {
        return status == ModificationStatus.REJECTED && agreedAt != null ? ModificationEndedReason.ADMIN_MEDIATED : null;
    }
}
