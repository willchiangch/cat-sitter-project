package com.petsitter.domain.model.order;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.time.OffsetDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/** SD-ORDER §3.3「endedReason 推導」真值表：8 種狀態 × agreed_at 有 / 無（§10.3、M39）。 */
@DisplayName("ModificationRequest.endedReason() 真值表")
class ModificationEndedReasonTest {

    private static ModificationRequest row(ModificationStatus status, OffsetDateTime agreedAt) {
        return ModificationRequest.builder().status(status).agreedAt(agreedAt).build();
    }

    @ParameterizedTest(name = "{0} + agreed_at 非 null")
    @EnumSource(ModificationStatus.class)
    @DisplayName("PRD-020 AC-3.6 agreed_at 非 null：只有 REJECTED → ADMIN_MEDIATED，其餘 7 種狀態 null")
    void withAgreedAt(ModificationStatus status) {
        ModificationEndedReason expected = status == ModificationStatus.REJECTED ? ModificationEndedReason.ADMIN_MEDIATED : null;
        assertThat(row(status, OffsetDateTime.parse("2026-12-27T10:00:00+08:00")).endedReason()).isEqualTo(expected);
    }

    @ParameterizedTest(name = "{0} + agreed_at null")
    @EnumSource(ModificationStatus.class)
    @DisplayName("PRD-020 AC-3.6 agreed_at null：8 種狀態皆 null（含 E21 拒絕的 REJECTED）")
    void withoutAgreedAt(ModificationStatus status) {
        assertThat(row(status, null).endedReason()).isNull();
    }
}
