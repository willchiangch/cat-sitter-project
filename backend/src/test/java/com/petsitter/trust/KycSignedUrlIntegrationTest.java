package com.petsitter.trust;

import com.petsitter.application.service.MediaStorageService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycSignedUrlIntegrationTest（K2 / K4 簽名網址）")
class KycSignedUrlIntegrationTest extends TrustIntegrationTestBase {

    @Test
    @DisplayName("PRD-017 AC-3.2 本人 K2 與 ADMIN K4：V4 簽名 300 秒、判定格式 + inline、只回最新一筆；DB（kyc_records / idempotency_records）不存網址")
    void signedUrls() throws Exception {
        UUID s = newSitter(null);
        UUID r0 = submitOk(s);
        reject(r0, Map.of("rejectReason", "照片模糊")).andExpect(status().isOk());
        UUID r1 = submitOk(s);
        JsonNode me = body(mvc.perform(getAs("/api/sitter/kyc/me", sitterToken(s))).andExpect(status().isOk()));
        assertThat(me.get("kycStatus").asString()).isEqualTo("PENDING_REVIEW");
        JsonNode latest = me.get("latestRecord");
        assertThat(latest.get("recordId").asString()).isEqualTo(r1.toString());
        assertThat(latest.has("rejectReason")).isFalse();
        String front = latest.get("files").get("idCardFront").get("url").asString();
        assertThat(front).contains("X-Goog-Expires=300").contains("response-content-disposition=inline")
                .contains("response-content-type=image%2Fjpeg");
        assertThat(latest.get("files").get("selfie").get("contentType").asString()).isEqualTo("image/png");
        assertThat(latest.get("filesUrlExpiresAt").asString()).isNotEmpty();
        assertThat(me.toString()).doesNotContain(r0.toString());
        JsonNode admin = body(mvc.perform(getAs("/api/admin/kyc/sitters/{s}", adminToken(), s)).andExpect(status().isOk()));
        assertThat(admin.get("latestRecord").get("recordId").asString()).isEqualTo(r1.toString());
        assertThat(admin.get("latestRecord").get("files").get("idCardFront").get("url").asString()).contains("X-Goog-Expires=300");
        assertThat(admin.get("email").asString()).isNotEmpty();
        assertThat(count("SELECT count(*) FROM kyc_records WHERE id_card_front_key LIKE '%X-Goog-%' OR selfie_key LIKE '%X-Goog-%'")).isZero();
        assertThat(count("SELECT count(*) FROM idempotency_records WHERE response_body::text LIKE '%X-Goog-%'")).isZero();
    }

    @Test
    @DisplayName("PRD-017 AC-3.5 簽發失敗 → K2 / K4 503 STORAGE_UNAVAILABLE，整筆不回部分網址")
    void signFailure() throws Exception {
        UUID s = newSitter(null);
        submitOk(s);
        storage.failSign = true;
        String body = mvc.perform(getAs("/api/sitter/kyc/me", sitterToken(s))).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("STORAGE_UNAVAILABLE")).andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain("http").doesNotContain("X-Goog-");
        mvc.perform(getAs("/api/admin/kyc/sitters/{s}", adminToken(), s)).andExpect(status().isServiceUnavailable());
    }

    @Test
    @DisplayName("SD-TRUST §5.2 舊資料（判定格式 NULL）簽名帶 application/octet-stream + attachment；files_deleted_at 有值不輸出 files")
    void legacyAndDeleted() throws Exception {
        UUID s = newSitter("PENDING_REVIEW");
        UUID r = UUID.randomUUID();
        jdbc.update("INSERT INTO kyc_records (id, sitter_id, id_card_front_key, selfie_key, status) VALUES (?, ?, ?, ?, 'PENDING')",
                r, s, "kyc/" + s + "/id-front.JPG", "kyc/" + s + "/selfie.html");
        jdbc.update("UPDATE kyc_standings SET latest_record_id = ? WHERE sitter_id = ?", r, s);
        JsonNode me = body(mvc.perform(getAs("/api/sitter/kyc/me", sitterToken(s))).andExpect(status().isOk()));
        JsonNode file = me.get("latestRecord").get("files").get("selfie");
        assertThat(file.get("contentType").asString()).isEqualTo("application/octet-stream");
        assertThat(file.get("url").asString()).contains("response-content-disposition=attachment")
                .contains("response-content-type=application%2Foctet-stream");
        assertThat(storage.lastDisposition).isEqualTo(MediaStorageService.Disposition.ATTACHMENT);
        jdbc.update("UPDATE kyc_records SET files_deleted_at = now() WHERE id = ?", r);
        JsonNode after = body(mvc.perform(getAs("/api/sitter/kyc/me", sitterToken(s))).andExpect(status().isOk()));
        assertThat(after.get("latestRecord").has("files")).isFalse();
        assertThat(after.get("latestRecord").has("filesUrlExpiresAt")).isFalse();
    }

    @Test
    @DisplayName("PRD-017 AC-3.2 從未提交 → K2 不輸出 latestRecord；SUSPENDED 才輸出 suspendReason")
    void noRecord() throws Exception {
        UUID s = newSitter(null);
        JsonNode me = body(mvc.perform(getAs("/api/sitter/kyc/me", sitterToken(s))).andExpect(status().isOk()));
        assertThat(me.get("kycStatus").asString()).isEqualTo("UNVERIFIED");
        assertThat(me.has("latestRecord")).isFalse();
        assertThat(me.has("suspendReason")).isFalse();
        UUID sus = newSitter("SUSPENDED");
        JsonNode s2 = body(mvc.perform(getAs("/api/sitter/kyc/me", sitterToken(sus))).andExpect(status().isOk()));
        assertThat(s2.get("suspendReason").asString()).isEqualTo("測試停權");
        assertThat(storage.signReadCalls.get()).isZero();
    }
}
