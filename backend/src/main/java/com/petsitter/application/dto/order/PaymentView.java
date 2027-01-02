package com.petsitter.application.dto.order;

import io.swagger.v3.oas.annotations.media.Schema;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/** E10 每筆 payment（E2 摘要不含 accountSnapshot）。 */
public record PaymentView(UUID paymentId, String direction, String purpose, String method, int amount, String status,
                          OffsetDateTime dueAt, OffsetDateTime escalateAt,
                          @Schema(description = "收款帳號快照（SD-ORDER §6.3 E10 快照可見規則）：只在 direction=CHARGE 且（檢視者為可讀範圍 ADMIN，"
                                  + "或 status 為 UNPAID / SUBMITTED）時回傳；其餘情況欄位不輸出。REFUND 一律不輸出。")
                          AccountSnapshot accountSnapshot,
                          UUID currentSubmissionId, OffsetDateTime createdAt, OffsetDateTime verifiedAt,
                          OffsetDateTime voidedAt, List<String> allowedActions) {

    public record AccountSnapshot(String bankCode, String branch, String accountNumber, String accountName) {
    }

    public PaymentView withoutSnapshot() {
        return new PaymentView(paymentId, direction, purpose, method, amount, status, dueAt, escalateAt, null,
                currentSubmissionId, createdAt, verifiedAt, voidedAt, allowedActions);
    }
}
