package com.petsitter.application.dto.order;

import java.time.OffsetDateTime;
import java.util.UUID;

/** E18 / E27 每筆（created_at 倒序）；{@code endedReason} 只在調解結束時為 ADMIN_MEDIATED，其餘 null 不輸出（SD-ORDER §3.3）。 */
public record ModificationSummary(UUID modificationId, String type, String status, String initiatedBy, String reason,
                                  Integer newTotalAmount, OffsetDateTime createdAt, OffsetDateTime endedAt, String endedReason) {
}
