package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycSubmitIntegrationTest（K1）")
class KycSubmitIntegrationTest extends TrustIntegrationTestBase {

    @Test
    @DisplayName("PRD-017 AC-1.1 提交成功：201 recordId / PENDING_REVIEW / submittedAt；狀態、紀錄、物件鍵、判定格式、稽核 KYC_SUBMITTED；不通知、不含網址")
    void submitSuccess() throws Exception {
        UUID s = newSitter(null);
        String raw = submit(s, key(), JPEG, PNG).andExpect(status().isCreated())
                .andExpect(jsonPath("$.kycStatus").value("PENDING_REVIEW"))
                .andExpect(jsonPath("$.submittedAt").isNotEmpty())
                .andReturn().getResponse().getContentAsString();
        assertThat(raw).doesNotContain("http").doesNotContain("X-Goog-");
        UUID recordId = UUID.fromString(json.readTree(raw).get("recordId").asString());
        assertThat(standing(s)).isEqualTo("PENDING_REVIEW");
        assertThat(jdbc.queryForObject("SELECT latest_record_id FROM kyc_standings WHERE sitter_id = ?", UUID.class, s)).isEqualTo(recordId);
        Map<String, Object> r = jdbc.queryForMap("SELECT * FROM kyc_records WHERE id = ?", recordId);
        assertThat(r.get("status")).isEqualTo("PENDING");
        assertThat(r.get("front_format")).isEqualTo("JPEG");
        assertThat(r.get("selfie_format")).isEqualTo("PNG");
        assertThat(r.get("id_card_front_key")).isEqualTo("kyc/" + s + "/" + recordId + "/id-card-front.jpg");
        assertThat(r.get("selfie_key")).isEqualTo("kyc/" + s + "/" + recordId + "/selfie.png");
        assertThat(storage.object((String) r.get("id_card_front_key")).contentType()).isEqualTo("image/jpeg");
        assertThat(storage.object((String) r.get("selfie_key")).contentType()).isEqualTo("image/png");
        assertThat(auditActions(s)).containsExactly("KYC_SUBMITTED");
        assertThat(jdbc.queryForObject("SELECT operator_user_id FROM kyc_audit_logs WHERE sitter_id = ?", UUID.class, s)).isEqualTo(s);
        assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ?", s)).isZero();
    }

    @Test
    @DisplayName("PRD-017 AC-1.4 退件重提：舊紀錄 superseded_at、新紀錄 PENDING；REJECTED → PENDING_REVIEW；稽核 payload supersededRecordId")
    void resubmitAfterReject() throws Exception {
        UUID s = newSitter(null);
        UUID r0 = submitOk(s);
        reject(r0, Map.of("rejectReason", "照片模糊")).andExpect(status().isOk());
        assertThat(standing(s)).isEqualTo("REJECTED");
        UUID r1 = submitOk(s);
        assertThat(jdbc.queryForObject("SELECT superseded_at IS NOT NULL FROM kyc_records WHERE id = ?", Boolean.class, r0)).isTrue();
        assertThat(jdbc.queryForObject("SELECT status FROM kyc_records WHERE id = ?", String.class, r0)).isEqualTo("REJECTED");
        assertThat(jdbc.queryForObject("SELECT status FROM kyc_records WHERE id = ?", String.class, r1)).isEqualTo("PENDING");
        assertThat(standing(s)).isEqualTo("PENDING_REVIEW");
        assertThat(jdbc.queryForObject("SELECT payload ->> 'supersededRecordId' FROM kyc_audit_logs WHERE record_id = ? AND action = 'KYC_SUBMITTED'",
                String.class, r1)).isEqualTo(r0.toString());
        assertThat(jdbc.queryForObject("SELECT before_status FROM kyc_audit_logs WHERE record_id = ? AND action = 'KYC_SUBMITTED'",
                String.class, r1)).isEqualTo("REJECTED");
    }

    @Test
    @DisplayName("PRD-017 AC-1.5 檔案檢查：HTML 偽裝 JPEG、SVG 偽裝 PNG、GIF、0 byte → 422 KYC_FILE_TYPE_UNSUPPORTED（field）；5,242,881 → 422 KYC_FILE_TOO_LARGE（maxBytes）；5,242,880 → 201；無紀錄、無物件")
    void fileChecks() throws Exception {
        UUID s = newSitter(null);
        byte[] html = "<html><script>alert(1)</script></html>".getBytes(StandardCharsets.UTF_8);
        byte[] svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".getBytes(StandardCharsets.UTF_8);
        byte[] gif = "GIF89a....".getBytes(StandardCharsets.US_ASCII);
        submit(s, key(), html, PNG).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("KYC_FILE_TYPE_UNSUPPORTED")).andExpect(jsonPath("$.payload.field").value("idCardFront"));
        submit(s, key(), JPEG, svg).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.payload.field").value("selfie"));
        submit(s, key(), gif, PNG).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.payload.field").value("idCardFront"));
        submit(s, key(), new byte[0], PNG).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("KYC_FILE_TYPE_UNSUPPORTED"));
        byte[] big = Arrays.copyOf(JPEG, 5_242_881);
        submit(s, key(), big, PNG).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("KYC_FILE_TOO_LARGE"))
                .andExpect(jsonPath("$.payload.field").value("idCardFront"))
                .andExpect(jsonPath("$.payload.maxBytes").value(5242880));
        assertThat(records(s)).isZero();
        assertThat(kycObjects(s)).isEmpty();
        assertThat(auditActions(s)).isEmpty();
        // 大小檢查先於格式（決策 14）：超大且非圖片 → TOO_LARGE
        byte[] bigHtml = Arrays.copyOf(html, 5_242_881);
        submit(s, key(), bigHtml, PNG).andExpect(jsonPath("$.code").value("KYC_FILE_TOO_LARGE"));
        // 邊界 5,242,880 通過
        submit(s, key(), Arrays.copyOf(JPEG, 5_242_880), PNG).andExpect(status().isCreated());
    }

    @Test
    @DisplayName("PRD-017 AC-1.5 判定格式決定物件鍵副檔名與 Content-Type：PNG 宣告為 image/jpeg、檔名 .jpg → .png / image/png")
    void detectedFormatWins() throws Exception {
        UUID s = newSitter(null);
        UUID r = submitOk(s);
        String front = jdbc.queryForObject("SELECT id_card_front_key FROM kyc_records WHERE id = ?", String.class, r);
        UUID s2 = newSitter(null);
        JsonNode b = body(submit(s2, key(), PNG2, JPEG2).andExpect(status().isCreated()));
        UUID r2 = UUID.fromString(b.get("recordId").asString());
        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM kyc_records WHERE id = ?", r2);
        assertThat(front).endsWith("id-card-front.jpg");
        assertThat((String) row.get("id_card_front_key")).endsWith("id-card-front.png");
        assertThat((String) row.get("selfie_key")).endsWith("selfie.jpg");
        assertThat(storage.object((String) row.get("id_card_front_key")).contentType()).isEqualTo("image/png");
        assertThat(row.get("front_format")).isEqualTo("PNG");
    }

    @Test
    @DisplayName("PRD-017 AC-1.5 缺 part → 400 VALIDATION_FAILED（field=idCardFront / selfie）")
    void missingParts() throws Exception {
        UUID s = newSitter(null);
        submit(s, key(), null, PNG).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("idCardFront"));
        submit(s, key(), JPEG, null).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("selfie"));
        assertThat(records(s)).isZero();
    }

    @Test
    @DisplayName("PRD-017 AC-1.8 無 SITTER profile → 404 NOT_FOUND，不自動建立 profile / standing")
    void noProfile404() throws Exception {
        UUID s = fx.user("noprof-" + UUID.randomUUID() + "@test.com", "SITTER");
        submit(s, key(), JPEG, PNG).andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("NOT_FOUND"));
        assertThat(count("SELECT count(*) FROM profiles WHERE user_id = ?", s)).isZero();
        assertThat(count("SELECT count(*) FROM kyc_standings WHERE sitter_id = ?", s)).isZero();
    }

    @Test
    @DisplayName("PRD-017 §3 判斷順序：403 先於 400、404 先於 400、400 先於 409、409 先於 422")
    void decisionOrder() throws Exception {
        UUID s = newSitter(null);
        mvc.perform(k1(bearer(owner, "OWNER"), null, null, null)).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ROLE_MISMATCH"));
        UUID noProfile = fx.user("noprof-" + UUID.randomUUID() + "@test.com", "SITTER");
        mvc.perform(k1(sitterToken(noProfile), null, null, null)).andExpect(status().isNotFound());
        UUID pending = newSitter("PENDING_REVIEW");
        mvc.perform(k1(sitterToken(pending), null, JPEG, PNG)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("Idempotency-Key"));
        mvc.perform(k1(sitterToken(pending), key(), JPEG, null)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("selfie"));
        byte[] html = "<html/>".getBytes(StandardCharsets.UTF_8);
        mvc.perform(k1(sitterToken(pending), key(), html, PNG)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("KYC_STATE_CONFLICT"))
                .andExpect(jsonPath("$.payload.currentStatus").value("PENDING_REVIEW"));
        assertThat(records(s)).isZero();
    }
}
