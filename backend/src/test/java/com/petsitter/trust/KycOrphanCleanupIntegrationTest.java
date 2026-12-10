package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycOrphanCleanupIntegrationTest（KC2）")
class KycOrphanCleanupIntegrationTest extends TrustIntegrationTestBase {

    private ResultActions kc2(UUID sitterId) throws Exception {
        var b = post("/api/internal/cron/storage/kyc-orphans").header("X-Internal-Secret", SECRET);
        if (sitterId != null) {
            b.param("sitterId", sitterId.toString());
        }
        return mvc.perform(b);
    }

    private String orphan(UUID s) {
        String k = "kyc/" + s + "/" + UUID.randomUUID() + "/selfie.png";
        storage.overwrite(k, PNG);
        return k;
    }

    private void claim(UUID s, OffsetDateTime lockedUntil) {
        jdbc.update("""
                INSERT INTO idempotency_records (id, user_id, scope, idempotency_key, request_hash, status, claim_token, locked_until, created_at, expires_at)
                VALUES (?, ?, 'POST /api/sitter/kyc/submissions', ?, 'h', 'PROCESSING', ?, ?, now(), now() + interval '1 day')""",
                UUID.randomUUID(), s, UUID.randomUUID().toString(), UUID.randomUUID(), java.sql.Timestamp.from(lockedUntil.toInstant()));
    }

    @Test
    @DisplayName("SD-TRUST §6.4 KC2：未被 kyc_records 引用的物件刪除、被引用者保留；回應 job / processed / skipped / failed")
    void deletesUnreferenced() throws Exception {
        UUID s = testSitter(null);
        submitOk(s);
        String o = orphan(s);
        JsonNode res = body(kc2(s).andExpect(status().isOk()));
        assertThat(res.get("job").asString()).isEqualTo("kyc-orphan-cleanup");
        assertThat(res.get("processed").asInt()).isEqualTo(1);
        assertThat(res.get("skipped").asInt()).isEqualTo(2);
        assertThat(storage.exists(o)).isFalse();
        assertThat(kycObjects(s)).hasSize(2);
    }

    @Test
    @DisplayName("SD-TRUST §6.4 有效認領（PROCESSING 且 locked_until > now）時該保母物件全部略過；locked_until 已過 → 照刪")
    void activeClaimProtects() throws Exception {
        UUID s = testSitter(null);
        String o = orphan(s);
        claim(s, OffsetDateTime.now(clock).plusSeconds(30));
        assertThat(body(kc2(s).andExpect(status().isOk())).get("processed").asInt()).isZero();
        assertThat(storage.exists(o)).isTrue();
        jdbc.update("UPDATE idempotency_records SET locked_until = now() - interval '1 minute' WHERE user_id = ?", s);
        assertThat(body(kc2(s).andExpect(status().isOk())).get("processed").asInt()).isEqualTo(1);
        assertThat(storage.exists(o)).isFalse();
    }

    @Test
    @DisplayName("SD-TRUST §6.4 排程觸發（無 sitterId）24 小時門檻：23 小時內建立者保留、超過 24 小時者刪除；非測試帳號 sitterId → 404")
    void ageThreshold() throws Exception {
        clock.freezeAt(Instant.parse("2026-12-10T00:00:00Z"));
        UUID s = newSitter(null);
        String young = orphan(s);
        String old = orphan(s);
        storage.setCreatedAt(young, OffsetDateTime.parse("2026-12-09T01:00:00Z"));
        storage.setCreatedAt(old, OffsetDateTime.parse("2026-12-08T23:00:00Z"));
        assertThat(body(kc2(null).andExpect(status().isOk())).get("processed").asInt()).isEqualTo(1);
        assertThat(storage.exists(young)).isTrue();
        assertThat(storage.exists(old)).isFalse();
        kc2(s).andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("SD-TRUST §6.4 交錯：KC2 列出物件後、查認領前 K1 提交 → 先查認領後查引用，不誤刪（latch 控制）")
    void interleavedSubmitNotDeleted() throws Exception {
        UUID s = testSitter(null);
        CountDownLatch uploaded = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        storage.afterUpload = k -> {
            if (k.endsWith("selfie.png") && uploaded.getCount() > 0) {
                uploaded.countDown();
                try {
                    release.await(10, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
        };
        CompletableFuture<MvcResult> k1 = CompletableFuture.supplyAsync(() -> {
            try {
                return submit(s, key(), JPEG, PNG).andReturn();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(uploaded.await(10, TimeUnit.SECONDS)).isTrue();
        storage.afterList = () -> {
            storage.afterList = null;
            release.countDown();
            try {
                k1.get(20, TimeUnit.SECONDS);
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        };
        JsonNode res = body(kc2(s).andExpect(status().isOk()));
        assertThat(k1.get().getResponse().getStatus()).isEqualTo(201);
        assertThat(res.get("processed").asInt()).isZero();
        assertThat(kycObjects(s)).hasSize(2);
    }

    @Test
    @DisplayName("SD-TRUST §6.4 進行中的 K1 超過預設認領鎖定 30 秒（停在上傳後、時鐘前進 35 秒）時，KC2 ?sitterId= 仍視為有效認領不刪（K1 上傳前延長認領）；放行後 201 且物件齊全")
    void longRunningSubmitProtected() throws Exception {
        UUID s = testSitter(null);
        clock.freezeAt(Instant.parse("2026-12-10T00:00:00Z"));
        CountDownLatch uploaded = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        storage.afterUpload = k -> {
            if (k.endsWith("selfie.png") && uploaded.getCount() > 0) {
                uploaded.countDown();
                try {
                    release.await(20, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
        };
        CompletableFuture<MvcResult> k1 = CompletableFuture.supplyAsync(() -> {
            try {
                return submit(s, key(), JPEG, PNG).andReturn();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(uploaded.await(10, TimeUnit.SECONDS)).isTrue();
        clock.advance(java.time.Duration.ofSeconds(35));
        JsonNode res = body(kc2(s).andExpect(status().isOk()));
        assertThat(res.get("processed").asInt()).isZero();
        assertThat(kycObjects(s)).hasSize(2);
        release.countDown();
        assertThat(k1.get(20, TimeUnit.SECONDS).getResponse().getStatus()).isEqualTo(201);
        assertThat(kycObjects(s)).hasSize(2);
        assertThat(body(kc2(s).andExpect(status().isOk())).get("processed").asInt()).isZero();
    }
}
