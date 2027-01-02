package com.petsitter.domain.model.order;

/**
 * 變更結束原因（讀取端衍生，不落表；SD-ORDER §3.3「endedReason 推導」、PRD-020 BR-19）。
 * 唯一來源：{@link ModificationRequest#endedReason()}。
 */
public enum ModificationEndedReason {
    /** {@code REJECTED} 且 {@code agreed_at} 非 null：經 E29 由 {@code AWAITING_*} 結束。 */
    ADMIN_MEDIATED
}
