package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import tools.jackson.databind.JsonNode;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycTestDataEndpointsIntegrationTest（KT1–KT3、KC 範圍、cleanup）")
class KycTestDataEndpointsIntegrationTest extends TrustIntegrationTestBase {

    private JsonNode kt1(UUID s) throws Exception {
        return body(mvc.perform(get("/api/internal/test-data/kyc/sitters/{s}/inspect", s).header("X-Internal-Secret", SECRET))
                .andExpect(status().isOk()));
    }

    private org.springframework.test.web.servlet.ResultActions kt2(UUID recordId, String body) throws Exception {
        return mvc.perform(post("/api/internal/test-data/kyc/records/{r}/shift-time", recordId).header("X-Internal-Secret", SECRET)
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    @Test
    @DisplayName("SD-TRUST §6.4 KT1 形狀：records（objectKeys / detectedFormats）、audits（operator / reason 含解除原因）、storageObjects、notifications（經稽核 notificationIds）")
    void kt1Shape() throws Exception {
        UUID s = testSitter(null);
        UUID r = submitOk(s);
        approve(r).andExpect(status().isOk());
        suspend(s, Map.of("suspendReason", "多次違規")).andExpect(status().isOk());
        unsuspend(s, Map.of("unsuspendReason", "申訴成立")).andExpect(status().isOk());
        JsonNode n = kt1(s);
        assertThat(n.get("profileExists").asBoolean()).isTrue();
        assertThat(n.get("kycStatus").asString()).isEqualTo("VERIFIED");
        JsonNode rec = n.get("records").get(0);
        assertThat(rec.get("recordId").asString()).isEqualTo(r.toString());
        assertThat(rec.get("detectedFormats").get("idCardFront").asString()).isEqualTo("JPEG");
        assertThat(rec.get("objectKeys").get("selfie").asString()).endsWith("selfie.png");
        assertThat(rec.get("reviewerUserId").asString()).isEqualTo(admin.toString());
        assertThat(n.get("audits").size()).isEqualTo(4);
        assertThat(n.get("audits").get(0).get("operator").asString()).isEqualTo(s.toString());
        assertThat(n.get("audits").get(3).get("reason").asString()).isEqualTo("申訴成立");
        assertThat(n.get("storageObjects").size()).isEqualTo(2);
        assertThat(n.get("notifications").size()).isEqualTo(3);
        assertThat(n.get("notifications").get(0).get("linkPath").asString()).isEqualTo("/sitter/kyc");
        assertThat(n.get("notifications").get(0).get("emailStatus").asString()).isEqualTo("PENDING");
        assertThat(n.toString()).doesNotContain("X-Goog-");
        // C11 ?recipientUserId= 後 → SUPPRESSED_TEST
        mvc.perform(post("/api/internal/cron/notifications/email-dispatch").param("recipientUserId", s.toString())
                .header("X-Internal-Secret", SECRET)).andExpect(status().isOk());
        assertThat(kt1(s).get("notifications").get(0).get("emailStatus").asString()).isEqualTo("SUPPRESSED_TEST");
    }

    @Test
    @DisplayName("SD-TRUST §6.4 KT1 對已註銷測試保母仍 200 且 accountClosedAt 有值（KT3）；非測試帳號 / 不存在 → 404")
    void kt1ClosedAndScope() throws Exception {
        UUID s = testSitter(null);
        submitOk(s);
        mvc.perform(post("/api/internal/test-data/accounts/{u}/close", s).header("X-Internal-Secret", SECRET)).andExpect(status().isNoContent());
        JsonNode n = kt1(s);
        assertThat(n.get("accountClosedAt").asString()).isNotEmpty();
        assertThat(jdbc.queryForObject("SELECT is_deleted FROM users WHERE id = ?", Boolean.class, s)).isTrue();
        mvc.perform(get("/api/internal/test-data/kyc/sitters/{s}/inspect", newSitter(null)).header("X-Internal-Secret", SECRET))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("NOT_FOUND"));
        mvc.perform(get("/api/internal/test-data/kyc/sitters/{s}/inspect", UUID.randomUUID()).header("X-Internal-Secret", SECRET))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/internal/test-data/kyc/sitters/{s}/inspect", s)).andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("SD-TRUST §6.4 KT3：有未結束訂單 → 400 field=userId；非測試帳號 → 404")
    void kt3() throws Exception {
        jdbc.update("UPDATE users SET email = ? WHERE id = ?", "kt3-" + sitter + "@e2e-journey.test", sitter);
        book(today().plusDays(3));
        mvc.perform(post("/api/internal/test-data/accounts/{u}/close", sitter).header("X-Internal-Secret", SECRET))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("userId"));
        mvc.perform(post("/api/internal/test-data/accounts/{u}/close", stranger).header("X-Internal-Secret", SECRET))
                .andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("SD-TRUST §6.4 KT2：SUBMITTED_AT / SUPERSEDED_AT 平移（不寫稽核）；SUPERSEDED_AT 為 NULL → 400 field=target；未知 target → 400；非測試帳號紀錄 → 404")
    void kt2() throws Exception {
        UUID s = testSitter(null);
        UUID r0 = submitOk(s);
        reject(r0, Map.of("rejectReason", "x")).andExpect(status().isOk());
        UUID r1 = submitOk(s);
        int audits = auditActions(s).size();
        java.sql.Timestamp before = jdbc.queryForObject("SELECT superseded_at FROM kyc_records WHERE id = ?", java.sql.Timestamp.class, r0);
        kt2(r0, "{\"target\":\"SUPERSEDED_AT\",\"minutes\":-60}").andExpect(status().isNoContent());
        java.sql.Timestamp after = jdbc.queryForObject("SELECT superseded_at FROM kyc_records WHERE id = ?", java.sql.Timestamp.class, r0);
        assertThat(before.getTime() - after.getTime()).isEqualTo(60 * 60_000L);
        kt2(r1, "{\"target\":\"SUBMITTED_AT\",\"minutes\":5}").andExpect(status().isNoContent());
        kt2(r1, "{\"target\":\"SUPERSEDED_AT\",\"minutes\":5}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("target"));
        kt2(r1, "{\"target\":\"OTHER\",\"minutes\":5}").andExpect(status().isBadRequest());
        assertThat(auditActions(s)).hasSize(audits);
        UUID real = newSitter(null);
        UUID rr = submitOk(real);
        kt2(rr, "{\"target\":\"SUBMITTED_AT\",\"minutes\":5}").andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("SD-TRUST §6.4 cleanup-e2e-journeys：刪測試帳號的 kyc_audit_logs / kyc_standings / kyc_records 與物件（含前綴孤兒）；非測試保母列上指向測試 ADMIN 的 reviewed_by / suspended_by 清空；稽核引用時該測試 ADMIN 跳過刪除")
    void cleanup() throws Exception {
        UUID t = testSitter(null);
        UUID tr = submitOk(t);
        approve(tr).andExpect(status().isOk());
        storage.overwrite("kyc/" + t + "/" + UUID.randomUUID() + "/orphan.png", PNG);
        // 測試 ADMIN 審核非測試保母（reviewed_by）並停權另一個非測試保母（suspended_by）
        UUID testAdmin = fx.user("adm-" + UUID.randomUUID() + "@e2e-journey.test", "ADMIN");
        UUID real = newSitter(null);
        UUID rr = submitOk(real);
        jdbc.update("UPDATE kyc_records SET reviewed_by = ? WHERE id = ?", testAdmin, rr);
        UUID real2 = newSitter("SUSPENDED");
        jdbc.update("UPDATE kyc_standings SET suspended_by = ? WHERE sitter_id = ?", testAdmin, real2);
        mvc.perform(post("/api/internal/cron/test-data/cleanup-e2e-journeys").header("X-Internal-Secret", SECRET)).andExpect(status().isOk());
        assertThat(count("SELECT count(*) FROM kyc_records WHERE sitter_id = ?", t)).isZero();
        assertThat(count("SELECT count(*) FROM kyc_standings WHERE sitter_id = ?", t)).isZero();
        assertThat(count("SELECT count(*) FROM kyc_audit_logs WHERE sitter_id = ?", t)).isZero();
        assertThat(kycObjects(t)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT reviewed_by FROM kyc_records WHERE id = ?", UUID.class, rr)).isNull();
        assertThat(jdbc.queryForObject("SELECT suspended_by FROM kyc_standings WHERE sitter_id = ?", UUID.class, real2)).isNull();
        assertThat(count("SELECT count(*) FROM users WHERE id = ?", testAdmin)).isZero();
        assertThat(kycObjects(real)).hasSize(2);

        // 非測試保母的稽核列以 operator 引用測試 ADMIN → 該帳號跳過刪除，其他測試帳號照常
        UUID testAdmin2 = fx.user("adm2-" + UUID.randomUUID() + "@e2e-journey.test", "ADMIN");
        UUID other = testSitter(null);
        jdbc.update("INSERT INTO kyc_audit_logs (sitter_id, action, operator_type, operator_user_id, created_at) "
                + "VALUES (?, 'SITTER_SUSPENDED', 'USER', ?, now())", real, testAdmin2);
        mvc.perform(post("/api/internal/cron/test-data/cleanup-e2e-journeys").header("X-Internal-Secret", SECRET)).andExpect(status().isOk());
        assertThat(count("SELECT count(*) FROM users WHERE id = ?", testAdmin2)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM users WHERE id = ?", other)).isZero();
    }
}
