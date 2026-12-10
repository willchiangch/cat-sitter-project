package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MvcResult;

import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycSubmitIdempotencyIntegrationTest（K1 @Idempotent）")
class KycSubmitIdempotencyIntegrationTest extends TrustIntegrationTestBase {

    @Test
    @DisplayName("PRD-017 AC-1.2 同 key 同內容重送：回放第一次 201（回放先於 409），紀錄 / 物件 / 稽核不增加；回放 body 與冪等紀錄不含網址")
    void replay() throws Exception {
        UUID s = newSitter(null);
        String k = key();
        String first = submit(s, k, JPEG, PNG).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String second = submit(s, k, JPEG, PNG).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(second)).isEqualTo(json.readTree(first));
        assertThat(records(s)).isEqualTo(1);
        assertThat(kycObjects(s)).hasSize(2);
        assertThat(auditActions(s)).containsExactly("KYC_SUBMITTED");
        assertThat(second).doesNotContain("http");
        assertThat(jdbc.queryForObject("SELECT response_body::text FROM idempotency_records WHERE user_id = ?", String.class, s))
                .doesNotContain("X-Goog-").doesNotContain("http");
    }

    @Test
    @DisplayName("PRD-017 AC-1.2 同 key 不同內容 → 422 IDEMPOTENCY_KEY_REUSED，不新增紀錄")
    void reused() throws Exception {
        UUID s = newSitter(null);
        String k = key();
        submit(s, k, JPEG, PNG).andExpect(status().isCreated());
        submit(s, k, JPEG, PNG2).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_KEY_REUSED"));
        assertThat(records(s)).isEqualTo(1);
    }

    @Test
    @DisplayName("PRD-017 AC-1.2 / EX-9 同 key 處理中（停在上傳後）→ 409 IDEMPOTENCY_IN_PROGRESS；放行後第一個請求 201")
    void inProgress() throws Exception {
        UUID s = newSitter(null);
        String k = key();
        CountDownLatch uploaded = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        storage.afterUpload = key -> {
            if (key.endsWith("selfie.png")) {
                uploaded.countDown();
                try {
                    release.await(10, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
        };
        CompletableFuture<MvcResult> a = CompletableFuture.supplyAsync(() -> {
            try {
                return submit(s, k, JPEG, PNG).andReturn();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(uploaded.await(10, TimeUnit.SECONDS)).isTrue();
        storage.afterUpload = null;
        submit(s, k, JPEG, PNG).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_IN_PROGRESS"));
        release.countDown();
        assertThat(a.get(20, TimeUnit.SECONDS).getResponse().getStatus()).isEqualTo(201);
        assertThat(records(s)).isEqualTo(1);
    }

    @Test
    @DisplayName("PRD-017 AC-1.2 409 KYC_STATE_CONFLICT 與 422 檔案錯誤會記錄並回放（狀態改變後同 key 仍回第一次結果）")
    void conflictAndUnprocessableReplayed() throws Exception {
        UUID s = newSitter("PENDING_REVIEW");
        String k = key();
        submit(s, k, JPEG, PNG).andExpect(status().isConflict()).andExpect(jsonPath("$.payload.currentStatus").value("PENDING_REVIEW"));
        fx.kyc(s, "UNVERIFIED");
        submit(s, k, JPEG, PNG).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("KYC_STATE_CONFLICT"));
        String k2 = key();
        byte[] html = "<html/>".getBytes(StandardCharsets.UTF_8);
        submit(s, k2, html, PNG).andExpect(status().isUnprocessableContent());
        submit(s, k2, html, PNG).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("KYC_FILE_TYPE_UNSUPPORTED"));
        assertThat(records(s)).isZero();
    }

    @Test
    @DisplayName("PRD-017 AC-1.2 503 STORAGE_UNAVAILABLE 不記錄：同 key 重試可成功")
    void storageFailureNotRecorded() throws Exception {
        UUID s = newSitter(null);
        String k = key();
        storage.failUploadOnCall = 1;
        submit(s, k, JPEG, PNG).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.code").value("STORAGE_UNAVAILABLE"));
        storage.failUploadOnCall = 0;
        submit(s, k, JPEG, PNG).andExpect(status().isCreated());
        assertThat(records(s)).isEqualTo(1);
    }
}
