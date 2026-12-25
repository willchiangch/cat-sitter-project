package com.petsitter.application.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;
import java.util.UUID;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class CreateReferralRequest {
    private UUID orderId; // 必填（SD-TRUST §2.6.1 P10-0）：缺漏 → 400 VALIDATION_FAILED field=orderId
    /** 已忽略（SD-TRUST §2.6.1 P10-0，飼主一律取自訂單）；暫留避免舊前端送出時 400，P10-4 刪除。 */
    private UUID ownerId;
    private List<UUID> recommendedSitterIds;
    private String message;
}
