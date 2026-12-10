package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycFileRetentionCronIntegrationTest（KC1）")
class KycFileRetentionCronIntegrationTest extends TrustIntegrationTestBase {

    private ResultActions kc1(UUID sitterId) throws Exception {
        var b = post("/api/internal/cron/kyc/file-retention").header("X-Internal-Secret", SECRET);
        if (sitterId != null) {
            b.param("sitterId", sitterId.toString());
        }
        return mvc.perform(b);
    }

    private JsonNode kc1Ok(UUID sitterId) throws Exception {
        return body(kc1(sitterId).andExpect(status().isOk()));
    }

    private String[] keys(UUID recordId) {
        Map<String, Object> m = jdbc.queryForMap("SELECT id_card_front_key, selfie_key FROM kyc_records WHERE id = ?", recordId);
        return new String[]{(String) m.get("id_card_front_key"), (String) m.get("selfie_key")};
    }

    /** r0 退件後重提 r1（r0 superseded_at = 2026-11-01T00:00:00Z）。 */
    private UUID[] supersededAtNov1(UUID s) throws Exception {
        clock.freezeAt(Instant.parse("2026-10-31T00:00:00Z"));
        UUID r0 = submitOk(s);
        reject(r0, Map.of("rejectReason", "照片模糊")).andExpect(status().isOk());
        clock.freezeAt(Instant.parse("2026-11-01T00:00:00Z"));
        UUID r1 = submitOk(s);
        return new UUID[]{r0, r1};
    }

    @Test
    @DisplayName("PRD-017 AC-3.6 秒級邊界：2026-11-30T23:59:59Z 不刪、2026-12-01T00:00:00Z 刪；物件刪除 + files_deleted_at + 稽核 KYC_FILES_DELETED（SYSTEM、SUPERSEDED_EXPIRED）；重跑 processed=0")
    void boundary() throws Exception {
        UUID s = newSitter(null);
        UUID[] r = supersededAtNov1(s);
        String[] old = keys(r[0]);
        String[] current = keys(r[1]);
        clock.freezeAt(Instant.parse("2026-11-30T23:59:59Z"));
        assertThat(kc1Ok(null).get("processed").asInt()).isZero();
        assertThat(storage.exists(old[0])).isTrue();
        clock.freezeAt(Instant.parse("2026-12-01T00:00:00Z"));
        JsonNode res = kc1Ok(null);
        assertThat(res.get("job").asString()).isEqualTo("kyc-file-retention");
        assertThat(res.get("processed").asInt()).isEqualTo(1);
        assertThat(res.get("failed").asInt()).isZero();
        assertThat(storage.exists(old[0])).isFalse();
        assertThat(storage.exists(old[1])).isFalse();
        assertThat(storage.exists(current[0])).isTrue();
        assertThat(jdbc.queryForObject("SELECT files_deleted_at IS NOT NULL FROM kyc_records WHERE id = ?", Boolean.class, r[0])).isTrue();
        Map<String, Object> audit = jdbc.queryForMap("SELECT * FROM kyc_audit_logs WHERE record_id = ? AND action = 'KYC_FILES_DELETED'", r[0]);
        assertThat(audit.get("operator_type")).isEqualTo("SYSTEM");
        assertThat(audit.get("operator_user_id")).isNull();
        assertThat(audit.get("deletion_cause")).isEqualTo("SUPERSEDED_EXPIRED");
        assertThat(kc1Ok(null).get("processed").asInt()).isZero();
    }

    @Test
    @DisplayName("PRD-017 AC-3.6 第二物件刪除失敗 → 標記空、稽核 0、failed=1；移除注入後重跑成功")
    void secondDeleteFails() throws Exception {
        UUID s = newSitter(null);
        UUID[] r = supersededAtNov1(s);
        String[] old = keys(r[0]);
        clock.freezeAt(Instant.parse("2026-12-02T00:00:00Z"));
        storage.failDeleteObject = k -> k.equals(old[1]);
        JsonNode res = kc1Ok(null);
        assertThat(res.get("failed").asInt()).isEqualTo(1);
        assertThat(res.get("processed").asInt()).isZero();
        assertThat(jdbc.queryForObject("SELECT files_deleted_at FROM kyc_records WHERE id = ?", java.sql.Timestamp.class, r[0])).isNull();
        assertThat(count("SELECT count(*) FROM kyc_audit_logs WHERE action = 'KYC_FILES_DELETED'")).isZero();
        storage.failDeleteObject = k -> false;
        assertThat(kc1Ok(null).get("processed").asInt()).isEqualTo(1);
        assertThat(storage.exists(old[1])).isFalse();
    }

    @Test
    @DisplayName("PRD-017 AC-3.7 帳號註銷（KT3 → onAccountClosed）後下一次 KC1 刪除該保母所有未刪紀錄的證件（ACCOUNT_CLOSED）；兩者皆成立記 ACCOUNT_CLOSED")
    void accountClosed() throws Exception {
        UUID s = testSitter(null);
        UUID[] r = supersededAtNov1(s);
        clock.freezeAt(Instant.parse("2026-12-05T00:00:00Z"));
        mvc.perform(post("/api/internal/test-data/accounts/{u}/close", s).header("X-Internal-Secret", SECRET)).andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("SELECT account_closed_at IS NOT NULL FROM kyc_standings WHERE sitter_id = ?", Boolean.class, s)).isTrue();
        assertThat(kc1Ok(s).get("processed").asInt()).isEqualTo(2);
        assertThat(kycObjects(s)).isEmpty();
        assertThat(jdbc.queryForList("SELECT deletion_cause FROM kyc_audit_logs WHERE sitter_id = ? AND action = 'KYC_FILES_DELETED'", String.class, s))
                .containsOnly("ACCOUNT_CLOSED").hasSize(2);
    }

    @Test
    @DisplayName("SD-TRUST §5.1.1 舊物件鍵共用：仍被其他未刪紀錄引用的物件不刪，但寫標記與稽核（sharedObjectRetained=true）")
    void sharedLegacyKey() throws Exception {
        UUID s = newSitter("PENDING_REVIEW");
        String front = "kyc/" + s + "/id-front.jpg";
        String selfie = "kyc/" + s + "/selfie.jpg";
        storage.overwrite(front, JPEG);
        storage.overwrite(selfie, JPEG);
        UUID oldRec = UUID.randomUUID();
        UUID newRec = UUID.randomUUID();
        jdbc.update("INSERT INTO kyc_records (id, sitter_id, id_card_front_key, selfie_key, status, reject_reason, superseded_at) "
                + "VALUES (?, ?, ?, ?, 'REJECTED', 'x', ?)", oldRec, s, front, selfie, java.sql.Timestamp.from(Instant.parse("2026-10-01T00:00:00Z")));
        jdbc.update("INSERT INTO kyc_records (id, sitter_id, id_card_front_key, selfie_key, status) VALUES (?, ?, ?, ?, 'PENDING')",
                newRec, s, front, selfie);
        clock.freezeAt(Instant.parse("2026-12-01T00:00:00Z"));
        assertThat(kc1Ok(null).get("processed").asInt()).isEqualTo(1);
        assertThat(storage.exists(front)).isTrue();
        assertThat(storage.exists(selfie)).isTrue();
        assertThat(jdbc.queryForObject("SELECT payload ->> 'sharedObjectRetained' FROM kyc_audit_logs WHERE record_id = ?", String.class, oldRec))
                .isEqualTo("true");
    }

    @Test
    @DisplayName("SD-TRUST §6.4 KC1 自動觸發（無 sitterId）跳過測試帳號；帶 sitterId 只處理該測試保母；非測試帳號 sitterId → 404")
    void scope() throws Exception {
        UUID t = testSitter(null);
        supersededAtNov1(t);
        clock.freezeAt(Instant.parse("2026-12-10T00:00:00Z"));
        assertThat(kc1Ok(null).get("processed").asInt()).isZero();
        assertThat(kc1Ok(t).get("processed").asInt()).isEqualTo(1);
        UUID real = newSitter(null);
        kc1(real).andExpect(status().isNotFound());
        kc1(UUID.randomUUID()).andExpect(status().isNotFound());
    }
}
