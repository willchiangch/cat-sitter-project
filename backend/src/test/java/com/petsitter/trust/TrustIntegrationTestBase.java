package com.petsitter.trust;

import com.petsitter.fulfill.FulfillIntegrationTestBase;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMultipartHttpServletRequestBuilder;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * SD-TRUST 整合測試共用基礎（§10.1）：沿用訂單 / 履約基礎（Testcontainers PostgreSQL、真 Flyway、真 JWT + 真 filter chain、
 * 可設定 Clock、可注入失敗的 GCS fake）。預設世界的 {@code sitter} 為 VERIFIED + PUBLIC；KYC 流程測試以 {@link #newSitter} 建全新保母。
 */
public abstract class TrustIntegrationTestBase extends FulfillIntegrationTestBase {

    protected static final String K1 = "/api/sitter/kyc/submissions";
    protected static final byte[] JPEG = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0, 0, 0x10, 'J', 'F', 'I', 'F', 0, 1};
    protected static final byte[] JPEG2 = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE1, 9, 9, 9, 9};
    protected static final byte[] PNG2 = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 7, 7, 7};

    /** 全新保母：帳號 + SITTER profile；{@code status} 非 null 時寫 {@code kyc_standings}（null = 無列 = UNVERIFIED）。 */
    protected UUID newSitter(String status) {
        UUID id = fx.user("kyc-sitter-" + UUID.randomUUID() + "@test.com", "SITTER");
        jdbc.update("INSERT INTO profiles (id, user_id, type) VALUES (?, ?, 'SITTER')", UUID.randomUUID(), id);
        if (status != null) {
            fx.kyc(id, status);
        }
        return id;
    }

    protected UUID testSitter(String status) {
        UUID id = newSitter(status);
        jdbc.update("UPDATE users SET email = ? WHERE id = ?", "kyc-" + id + "@e2e-journey.test", id);
        return id;
    }

    protected String sitterToken(UUID id) {
        return bearer(id, "SITTER");
    }

    protected MockMultipartHttpServletRequestBuilder k1(String token, String key, byte[] front, byte[] selfie) {
        MockMultipartHttpServletRequestBuilder b = multipart(K1);
        if (front != null) {
            b.file(new MockMultipartFile("idCardFront", "front.jpg", "image/jpeg", front));
        }
        if (selfie != null) {
            b.file(new MockMultipartFile("selfie", "selfie.jpg", "image/jpeg", selfie));
        }
        if (token != null) {
            b.header("Authorization", token);
        }
        if (key != null) {
            b.header("Idempotency-Key", key);
        }
        return b;
    }

    protected ResultActions submit(UUID sitterId, String key, byte[] front, byte[] selfie) throws Exception {
        return mvc.perform(k1(sitterToken(sitterId), key, front, selfie));
    }

    /** K1 成功並回傳 recordId。 */
    protected UUID submitOk(UUID sitterId) throws Exception {
        return UUID.fromString(body(submit(sitterId, key(), JPEG, PNG).andExpect(status().isCreated())).get("recordId").asString());
    }

    protected ResultActions approve(UUID recordId) throws Exception {
        return mvc.perform(auth(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(
                "/api/admin/kyc/records/{r}/approve", recordId), adminToken(), null));
    }

    protected ResultActions reject(UUID recordId, Object body) throws Exception {
        return mvc.perform(postJson("/api/admin/kyc/records/{r}/reject", adminToken(), null, body, recordId));
    }

    protected ResultActions suspend(UUID sitterId, Object body) throws Exception {
        return mvc.perform(postJson("/api/admin/kyc/sitters/{s}/suspend", adminToken(), null, body, sitterId));
    }

    protected ResultActions unsuspend(UUID sitterId, Object body) throws Exception {
        return mvc.perform(postJson("/api/admin/kyc/sitters/{s}/unsuspend", adminToken(), null, body, sitterId));
    }

    protected MockHttpServletRequestBuilder getWith(String url, String token, Object... vars) {
        return getAs(url, token, vars);
    }

    protected String standing(UUID sitterId) {
        List<String> s = jdbc.queryForList("SELECT kyc_status FROM kyc_standings WHERE sitter_id = ?", String.class, sitterId);
        return s.isEmpty() ? "UNVERIFIED" : s.get(0);
    }

    protected List<String> auditActions(UUID sitterId) {
        return jdbc.queryForList("SELECT action FROM kyc_audit_logs WHERE sitter_id = ? ORDER BY created_at, id", String.class, sitterId);
    }

    protected int records(UUID sitterId) {
        return count("SELECT count(*) FROM kyc_records WHERE sitter_id = ?", sitterId);
    }

    protected List<String> kycObjects(UUID sitterId) {
        return storage.keys().stream().filter(k -> k.startsWith("kyc/" + sitterId + "/")).sorted().toList();
    }

    protected int notifications(UUID userId, String type) {
        return count("SELECT count(*) FROM notifications WHERE user_id = ? AND type = ?", userId, type);
    }

    protected Map<String, Object> reason(String field, String value) {
        return Map.of(field, value);
    }
}
