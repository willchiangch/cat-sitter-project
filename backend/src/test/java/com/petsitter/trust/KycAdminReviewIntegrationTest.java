package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycAdminReviewIntegrationTest（K3 / K5 / K6）")
class KycAdminReviewIntegrationTest extends TrustIntegrationTestBase {

    @Test
    @DisplayName("PRD-017 AC-2.1 待審清單：submittedAt 舊到新、Email / 註冊姓名；只列最新且 PENDING_REVIEW；size=101 → 400（max=100）")
    void pendingList() throws Exception {
        clock.freezeAt(java.time.Instant.parse("2026-12-01T00:00:00Z"));
        UUID a = newSitter(null);
        UUID ra = submitOk(a);
        clock.advance(Duration.ofSeconds(1));
        UUID b = newSitter(null);
        UUID rb = submitOk(b);
        UUID c = newSitter(null);
        reject(submitOk(c), Map.of("rejectReason", "照片模糊")).andExpect(status().isOk());
        JsonNode page = body(mvc.perform(getAs("/api/admin/kyc/pending?size=100", adminToken())).andExpect(status().isOk()));
        List<String> ids = new ArrayList<>();
        page.get("content").forEach(n -> ids.add(n.get("recordId").asString()));
        assertThat(ids).containsExactly(ra.toString(), rb.toString());
        JsonNode first = page.get("content").get(0);
        assertThat(first.get("sitterId").asString()).isEqualTo(a.toString());
        assertThat(first.get("email").asString()).startsWith("kyc-sitter-");
        assertThat(first.get("fullName").asString()).isNotEmpty();
        assertThat(first.get("submittedAt").asString()).isNotEmpty();
        assertThat(page.get("totalElements").asInt()).isEqualTo(2);
        assertThat(page.get("size").asInt()).isEqualTo(100);
        mvc.perform(getAs("/api/admin/kyc/pending?size=101", adminToken())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("size")).andExpect(jsonPath("$.payload.max").value(100));
        mvc.perform(getAs("/api/admin/kyc/pending?page=-1", adminToken())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("page"));
        JsonNode p2 = body(mvc.perform(getAs("/api/admin/kyc/pending?size=1&page=1", adminToken())).andExpect(status().isOk()));
        assertThat(p2.get("content").get(0).get("recordId").asString()).isEqualTo(rb.toString());
    }

    @Test
    @DisplayName("PRD-017 AC-2.2 核准：200 VERIFIED；紀錄 APPROVED、reviewed_by / reviewed_at；稽核 KYC_APPROVED（notificationIds）；通知 KYC_APPROVED mandatory")
    void approve() throws Exception {
        UUID s = newSitter(null);
        UUID r = submitOk(s);
        approve(r).andExpect(status().isOk()).andExpect(jsonPath("$.kycStatus").value("VERIFIED"))
                .andExpect(jsonPath("$.recordId").value(r.toString())).andExpect(jsonPath("$.sitterId").value(s.toString()));
        Map<String, Object> rec = jdbc.queryForMap("SELECT status, reviewed_by, reviewed_at FROM kyc_records WHERE id = ?", r);
        assertThat(rec.get("status")).isEqualTo("APPROVED");
        assertThat(rec.get("reviewed_by")).isEqualTo(admin);
        assertThat(rec.get("reviewed_at")).isNotNull();
        assertThat(standing(s)).isEqualTo("VERIFIED");
        assertThat(auditActions(s)).containsExactly("KYC_SUBMITTED", "KYC_APPROVED");
        UUID notificationId = UUID.fromString(jdbc.queryForObject(
                "SELECT payload -> 'notificationIds' ->> 0 FROM kyc_audit_logs WHERE sitter_id = ? AND action = 'KYC_APPROVED'", String.class, s));
        Map<String, Object> n = jdbc.queryForMap("SELECT * FROM notifications WHERE id = ?", notificationId);
        assertThat(n.get("type")).isEqualTo("KYC_APPROVED");
        assertThat(n.get("mandatory")).isEqualTo(true);
        assertThat(n.get("link_url")).isEqualTo("/sitter/kyc");
        assertThat(n.get("title")).isEqualTo("實名認證已通過");
    }

    @Test
    @DisplayName("PRD-017 AC-2.3 退件：原因 strip 後 1–500 code point；缺 / null / 空白 / 全形空白 / 501 → 400 field=rejectReason（超長帶 max）；成功存 strip 後原因、通知含原因")
    void reject() throws Exception {
        UUID s = newSitter(null);
        UUID r = submitOk(s);
        Map<String, Object> nullReason = new HashMap<>();
        nullReason.put("rejectReason", null);
        for (Object bad : List.of(Map.of(), nullReason, Map.of("rejectReason", ""), Map.of("rejectReason", "   "),
                Map.of("rejectReason", "　　"), Map.of("rejectReason", 123))) {
            reject(r, bad).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("rejectReason"));
        }
        reject(r, Map.of("rejectReason", "a".repeat(500) + "🐱")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.max").value(500));
        assertThat(standing(s)).isEqualTo("PENDING_REVIEW");
        String reason = "退件測試" + "a".repeat(495) + "🐱";
        reject(r, Map.of("rejectReason", "  " + reason + "  ")).andExpect(status().isOk())
                .andExpect(jsonPath("$.kycStatus").value("REJECTED"));
        assertThat(jdbc.queryForObject("SELECT reject_reason FROM kyc_records WHERE id = ?", String.class, r)).isEqualTo(reason);
        assertThat(jdbc.queryForObject("SELECT reason FROM kyc_audit_logs WHERE sitter_id = ? AND action = 'KYC_REJECTED'", String.class, s))
                .isEqualTo(reason);
        Map<String, Object> n = jdbc.queryForMap("SELECT * FROM notifications WHERE user_id = ? AND type = 'KYC_REJECTED'", s);
        assertThat(n.get("content")).isEqualTo("實名認證未通過：" + reason);
        assertThat(n.get("link_url")).isEqualTo("/sitter/kyc");
        assertThat(n.get("category")).isEqualTo("ACCOUNT_AUTH");
    }

    @Test
    @DisplayName("PRD-017 AC-2.6 情境 1 / 2 / 5：已核准 / 已退件 / 已被取代的紀錄再送 K5 或 K6 → 409 KYC_STATE_CONFLICT（currentStatus），無寫入、無通知")
    void notAllowedTransitions() throws Exception {
        UUID s = newSitter(null);
        UUID r = submitOk(s);
        approve(r).andExpect(status().isOk());
        approve(r).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("KYC_STATE_CONFLICT"))
                .andExpect(jsonPath("$.payload.currentStatus").value("VERIFIED"));
        reject(r, Map.of("rejectReason", "x")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.payload.currentStatus").value("VERIFIED"));
        assertThat(auditActions(s)).containsExactly("KYC_SUBMITTED", "KYC_APPROVED");
        assertThat(notifications(s, "KYC_APPROVED")).isEqualTo(1);

        UUID t = newSitter(null);
        UUID r0 = submitOk(t);
        reject(r0, Map.of("rejectReason", "照片模糊")).andExpect(status().isOk());
        reject(r0, Map.of("rejectReason", "再退一次")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.payload.currentStatus").value("REJECTED"));
        assertThat(jdbc.queryForObject("SELECT reject_reason FROM kyc_records WHERE id = ?", String.class, r0)).isEqualTo("照片模糊");
        UUID r1 = submitOk(t);
        approve(r0).andExpect(status().isConflict()).andExpect(jsonPath("$.payload.currentStatus").value("PENDING_REVIEW"));
        reject(r0, Map.of("rejectReason", "x")).andExpect(status().isConflict());
        assertThat(jdbc.queryForObject("SELECT status FROM kyc_records WHERE id = ?", String.class, r1)).isEqualTo("PENDING");
        assertThat(notifications(t, "KYC_REJECTED")).isEqualTo(1);
    }
}
