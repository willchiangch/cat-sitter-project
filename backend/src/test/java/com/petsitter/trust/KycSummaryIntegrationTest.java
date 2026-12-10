package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycSummaryIntegrationTest（K9 橫幅）")
class KycSummaryIntegrationTest extends TrustIntegrationTestBase {

    private JsonNode summary(UUID s) throws Exception {
        String raw = mvc.perform(getAs("/api/sitter/kyc/summary", sitterToken(s))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(raw).doesNotContain("http").doesNotContain("X-Goog-");
        return json.readTree(raw);
    }

    @Test
    @DisplayName("PRD-017 AC-1.7 K9 五種狀態：rejectReason 只在最新紀錄 REJECTED、suspendReason 只在 SUSPENDED；不呼叫簽名")
    void fiveStates() throws Exception {
        UUID un = newSitter(null);
        assertThat(summary(un).get("kycStatus").asString()).isEqualTo("UNVERIFIED");
        assertThat(summary(un).has("rejectReason")).isFalse();
        UUID pend = newSitter(null);
        UUID r = submitOk(pend);
        assertThat(summary(pend).get("kycStatus").asString()).isEqualTo("PENDING_REVIEW");
        reject(r, Map.of("rejectReason", "  照片模糊  ")).andExpect(status().isOk());
        JsonNode rej = summary(pend);
        assertThat(rej.get("kycStatus").asString()).isEqualTo("REJECTED");
        assertThat(rej.get("rejectReason").asString()).isEqualTo("照片模糊");
        submitOk(pend);
        assertThat(summary(pend).has("rejectReason")).isFalse();
        UUID ver = newSitter("VERIFIED");
        JsonNode v = summary(ver);
        assertThat(v.get("kycStatus").asString()).isEqualTo("VERIFIED");
        assertThat(v.has("suspendReason")).isFalse();
        UUID sus = newSitter("VERIFIED");
        suspend(sus, Map.of("suspendReason", "多次違規")).andExpect(status().isOk());
        JsonNode su = summary(sus);
        assertThat(su.get("kycStatus").asString()).isEqualTo("SUSPENDED");
        assertThat(su.get("suspendReason").asString()).isEqualTo("多次違規");
        assertThat(storage.signReadCalls.get()).isZero();
    }

    @Test
    @DisplayName("PRD-017 AC-1.7 GCS 簽名故障時 K9 仍 200（橫幅不受影響）")
    void gcsDownStillOk() throws Exception {
        UUID s = newSitter(null);
        submitOk(s);
        storage.failSign = true;
        assertThat(summary(s).get("kycStatus").asString()).isEqualTo("PENDING_REVIEW");
    }
}
