package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;

import java.util.Map;
import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycBookabilityIntegrationTest（PRD-017 BR-2 與真 E31）")
class KycBookabilityIntegrationTest extends TrustIntegrationTestBase {

    private UUID publicSitter() {
        UUID s = newSitter(null);
        fx.visible(s, true);
        tier(s, "PRO");
        fx.plan(s, "到府餵食", 500);
        return s;
    }

    private void e31(UUID s, String expected) throws Exception {
        mvc.perform(getAs("/api/sitters/{s}/booking-context", ownerToken(), s)).andExpect(status().isOk())
                .andExpect(jsonPath("$.bookability").value(expected));
    }

    @Test
    @DisplayName("PRD-017 AC-2.2 / BR-2：UNVERIFIED、PENDING_REVIEW、REJECTED → E31 NOT_VERIFIED；核准後真 E31 → BOOKABLE")
    void approveMakesBookable() throws Exception {
        UUID s = publicSitter();
        e31(s, "NOT_VERIFIED");
        UUID r0 = submitOk(s);
        e31(s, "NOT_VERIFIED");
        reject(r0, Map.of("rejectReason", "照片模糊")).andExpect(status().isOk());
        e31(s, "NOT_VERIFIED");
        approve(submitOk(s)).andExpect(status().isOk());
        e31(s, "BOOKABLE");
    }

    @Test
    @DisplayName("PRD-017 AC-2.5 情境 3 / BR-2：SUSPENDED → E31 PAUSED（kycPassed 仍為真，不是 NOT_VERIFIED）；解除後 BOOKABLE")
    void suspendedIsPausedThenBookable() throws Exception {
        UUID s = publicSitter();
        approve(submitOk(s)).andExpect(status().isOk());
        suspend(s, Map.of("suspendReason", "r")).andExpect(status().isOk());
        e31(s, "PAUSED");
        unsuspend(s, Map.of("unsuspendReason", "ok")).andExpect(status().isOk());
        e31(s, "BOOKABLE");
    }

    @Test
    @DisplayName("PRD-017 AC-1.7 不擋角色與方案設定：UNVERIFIED 保母呼叫現行方案儲存端點 → 2xx")
    void unverifiedCanSavePlans() throws Exception {
        UUID s = newSitter(null);
        mvc.perform(post("/api/sitter/plans").header("Authorization", sitterToken(s)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"新方案\",\"price\":500,\"durationMinutes\":30,\"defaultTasks\":[],\"applicablePetTypes\":[\"CAT\"],\"sortOrder\":0}"))
                .andExpect(status().is2xxSuccessful());
    }
}
