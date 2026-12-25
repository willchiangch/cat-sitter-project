package com.petsitter.application.dto.order;

import io.swagger.v3.oas.annotations.media.Schema;

import java.math.BigDecimal;
import java.util.List;

/** E17 / E20 / E21 request（型別規則見 SD-ORDER §6.1）。 */
public final class ModificationRequests {

    private ModificationRequests() {
    }

    public record AddItem(String date, String planId, BigDecimal dailyCount, List<String> petIds) {
    }

    /** E17：type、reason、removeVisitIds、addItems、（SITTER）加減與原因。 */
    public record Initiate(String type, String reason, List<String> removeVisitIds, List<AddItem> addItems,
                           BigDecimal surchargeAmount, BigDecimal discountAmount, String adjustmentReason) {
    }

    /** E20。 */
    public record Quote(List<String> removeVisitIds, List<AddItem> addItems, BigDecimal surchargeAmount,
                        BigDecimal discountAmount, String adjustmentReason) {
    }

    public record Reject(String reason) {
    }

    public record Description(String description) {
    }

    public record RefundDecision(String paymentId, Boolean exported) {
    }

    /**
     * E29 調解退款：契約只有 {@code amount}。{@code basis} 為 M35 過渡相容欄位（舊前端只送 {@code adjustment.basis}），
     * 頂層 {@code basis} 缺欄時才採用；M36 刪除（SD-ORDER §6.3 E29、§8.4.2）。
     */
    public record Adjustment(BigDecimal amount,
                             @Schema(deprecated = true, description = "M35 過渡：頂層 basis 缺欄時才採用；M36 移除")
                             String basis) {
    }

    /** E29：頂層 {@code basis} 必填（2026-12-24 起，PRD-020 BR-9）。 */
    public record Mediation(String basis, List<RefundDecision> refundDecisions, Adjustment adjustment) {
    }

    /** E16。 */
    public record Void(String reason) {
    }
}
