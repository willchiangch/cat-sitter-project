package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MvcResult;

import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycSubmitConcurrencyIntegrationTest（K1 列鎖重驗）")
class KycSubmitConcurrencyIntegrationTest extends TrustIntegrationTestBase {

    @Test
    @DisplayName("PRD-017 AC-1.3 情境 1 狀態不允許提交：PENDING_REVIEW / VERIFIED / SUSPENDED → 409 KYC_STATE_CONFLICT（currentStatus），預檢擋下不上傳")
    void notAllowedStates() throws Exception {
        for (String st : new String[]{"PENDING_REVIEW", "VERIFIED", "SUSPENDED"}) {
            UUID s = newSitter(st);
            submit(s, key(), JPEG, PNG).andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("KYC_STATE_CONFLICT"))
                    .andExpect(jsonPath("$.payload.currentStatus").value(st));
            assertThat(kycObjects(s)).isEmpty();
            assertThat(records(s)).isZero();
        }
        assertThat(storage.uploadCalls.get()).isZero();
    }

    @Test
    @DisplayName("PRD-017 AC-1.3 情境 2 併發：A 停在上傳後、B 完成後放行 A → A 鎖內重驗 409、A 的兩物件被刪；恰一筆 PENDING")
    void raceLoserObjectsDeleted() throws Exception {
        UUID s = newSitter(null);
        String keyA = key();
        Set<String> aKeys = ConcurrentHashMap.newKeySet();
        CountDownLatch aUploaded = new CountDownLatch(1);
        CountDownLatch releaseA = new CountDownLatch(1);
        // A：以專屬執行緒送出，hook 依物件上傳順序辨識 A（A 先上傳兩物件後停住）
        storage.afterUpload = k -> {
            if (aUploaded.getCount() > 0) {
                aKeys.add(k);
                if (k.endsWith("selfie.png")) {
                    aUploaded.countDown();
                    try {
                        releaseA.await(10, TimeUnit.SECONDS);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                }
            }
        };
        CompletableFuture<MvcResult> a = CompletableFuture.supplyAsync(() -> {
            try {
                return submit(s, keyA, JPEG, PNG).andReturn();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(aUploaded.await(10, TimeUnit.SECONDS)).isTrue();
        submit(s, key(), JPEG, PNG).andExpect(status().isCreated());
        releaseA.countDown();
        MvcResult ra = a.get(20, TimeUnit.SECONDS);
        assertThat(ra.getResponse().getStatus()).isEqualTo(409);
        assertThat(json.readTree(ra.getResponse().getContentAsString()).get("payload").get("currentStatus").asString())
                .isEqualTo("PENDING_REVIEW");
        assertThat(aKeys).hasSize(2);
        for (String k : aKeys) {
            assertThat(storage.exists(k)).as("loser object " + k).isFalse();
        }
        assertThat(count("SELECT count(*) FROM kyc_records WHERE sitter_id = ? AND status = 'PENDING'", s)).isEqualTo(1);
        assertThat(kycObjects(s)).hasSize(2);
        assertThat(auditActions(s)).containsExactly("KYC_SUBMITTED");
    }

    @Test
    @DisplayName("PRD-017 AC-1.3 情境 2 落敗者刪除失敗 → 物件留下，KC2（帶 sitterId）清除未被引用者")
    void loserDeleteFailureCleanedByKc2() throws Exception {
        UUID s = testSitter(null);
        CountDownLatch aUploaded = new CountDownLatch(1);
        CountDownLatch releaseA = new CountDownLatch(1);
        Set<String> aKeys = ConcurrentHashMap.newKeySet();
        storage.afterUpload = k -> {
            if (aUploaded.getCount() > 0) {
                aKeys.add(k);
                if (k.endsWith("selfie.png")) {
                    aUploaded.countDown();
                    try {
                        releaseA.await(10, TimeUnit.SECONDS);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                }
            }
        };
        CompletableFuture<MvcResult> a = CompletableFuture.supplyAsync(() -> {
            try {
                return submit(s, key(), JPEG, PNG).andReturn();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(aUploaded.await(10, TimeUnit.SECONDS)).isTrue();
        submit(s, key(), JPEG, PNG).andExpect(status().isCreated());
        storage.failDeleteObject = aKeys::contains;
        releaseA.countDown();
        assertThat(a.get(20, TimeUnit.SECONDS).getResponse().getStatus()).isEqualTo(409);
        assertThat(kycObjects(s)).hasSize(4);
        storage.failDeleteObject = k -> false;
        mvc.perform(post("/api/internal/cron/storage/kyc-orphans").param("sitterId", s.toString()).header("X-Internal-Secret", SECRET))
                .andExpect(status().isOk()).andExpect(jsonPath("$.processed").value(2));
        assertThat(kycObjects(s)).hasSize(2).doesNotContainAnyElementsOf(aKeys);
    }
}
