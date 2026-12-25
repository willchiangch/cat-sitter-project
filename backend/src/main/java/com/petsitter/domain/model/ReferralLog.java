package com.petsitter.domain.model;

import jakarta.persistence.*;
import lombok.*;
import lombok.experimental.SuperBuilder;

/**
 * PRD-010: 保母轉介紀錄。order_id 欄位仍可為 null（既有 D 流程舊資料）；SD-TRUST §2.6.1 P10-0 起新寫入必帶 orderId
 */
@Entity
@Table(name = "referral_logs")
@Getter
@Setter
@SuperBuilder
@NoArgsConstructor
@AllArgsConstructor
public class ReferralLog extends BaseEntity {

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "referring_sitter_id", nullable = false)
    private User referringSitter;

    /** 轉介來源訂單（SD-ORDER 擁有 orders；此處只存 id，不建 JPA 關聯）。 */
    @Column(name = "order_id")
    private java.util.UUID orderId;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "owner_id", nullable = false)
    private User owner;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "recommended_sitter_id", nullable = false)
    private User recommendedSitter;

    @Column(columnDefinition = "TEXT")
    private String message;
}
