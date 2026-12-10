package com.petsitter.supply;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.beans.factory.annotation.Autowired;
import com.petsitter.application.service.supply.SupplySettings;
import tools.jackson.databind.JsonNode;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-SUPPLY AvatarOrphanCleanupIntegrationTest（SC1）")
class AvatarOrphanCleanupIntegrationTest extends SupplyIntegrationTestBase {

    @Autowired
    private SupplySettings settings;

    private org.springframework.test.web.servlet.ResultActions sc1(UUID sitterId) throws Exception {
        var b = post("/api/internal/cron/storage/avatar-orphans").header("X-Internal-Secret", SECRET);
        if (sitterId != null) {
            b.param("sitterId", sitterId.toString());
        }
        return mvc.perform(b);
    }

    private String obj(UUID s, OffsetDateTime createdAt) {
        String k = "avatars/" + s + "/" + UUID.randomUUID() + ".jpg";
        publicStorage.putAt(k, JPEG, "image/jpeg", createdAt);
        return k;
    }

    @Test
    @DisplayName("PRD-018 AC-1.8 情境 2 / AC-1.4：未參照且過寬限期 → 刪；寬限期內 → 留；仍被參照 → 留；回應鍵 job / processed / skipped / failed / startedAt / finishedAt；可重跑")
    void orphanRules() throws Exception {
        UUID s = newSitter("VERIFIED");
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        String old = obj(s, now.minusHours(2));
        String young = obj(s, now.minusMinutes(10));
        String referenced = obj(s, now.minusHours(5));
        jdbc.update("INSERT INTO sitter_public_profiles (id, sitter_id, avatar_object_key) VALUES (?, ?, ?)", UUID.randomUUID(), s, referenced);
        JsonNode r = body(sc1(null).andExpect(status().isOk()));
        assertThat(r.get("job").asString()).isEqualTo("avatar-orphans");
        assertThat(r.get("processed").asInt()).isEqualTo(1);
        assertThat(r.get("skipped").asInt()).isEqualTo(2);
        assertThat(r.get("failed").asInt()).isZero();
        assertThat(r.has("startedAt") && r.has("finishedAt")).isTrue();
        assertThat(publicStorage.exists(old)).isFalse();
        assertThat(publicStorage.exists(young)).isTrue();
        assertThat(publicStorage.exists(referenced)).isTrue();
        assertThat(body(sc1(null).andExpect(status().isOk())).get("processed").asInt()).isZero();
    }

    @Test
    @DisplayName("SD-SUPPLY SC1 sitterId 範圍只處理該測試帳號前綴；非測試帳號 sitterId → 404；單筆刪除失敗計入 failed 不中止")
    void scopeAndFailures() throws Exception {
        UUID t = testSitter("VERIFIED");
        UUID other = newSitter("VERIFIED");
        OffsetDateTime past = OffsetDateTime.now(ZoneOffset.UTC).minusHours(3);
        String a = obj(t, past);
        String b = obj(t, past);
        String o = obj(other, past);
        publicStorage.failDelete = k -> k.equals(a);
        JsonNode r = body(sc1(t).andExpect(status().isOk()));
        assertThat(r.get("failed").asInt()).isEqualTo(1);
        assertThat(r.get("processed").asInt()).isEqualTo(1);
        assertThat(publicStorage.exists(b)).isFalse();
        assertThat(publicStorage.exists(o)).isTrue();
        sc1(other).andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("SD-SUPPLY SC1 時間預算到即停：PT0S → processed=0，恢復後可重跑刪除")
    void timeBudget() throws Exception {
        UUID s = newSitter("VERIFIED");
        String k = obj(s, OffsetDateTime.now(ZoneOffset.UTC).minusHours(3));
        Duration original = settings.getAvatarOrphanTimeBudget();
        try {
            ReflectionTestUtils.setField(settings, "avatarOrphanTimeBudget", Duration.ZERO);
            assertThat(body(sc1(null).andExpect(status().isOk())).get("processed").asInt()).isZero();
            assertThat(publicStorage.exists(k)).isTrue();
        } finally {
            ReflectionTestUtils.setField(settings, "avatarOrphanTimeBudget", original);
        }
        assertThat(body(sc1(null).andExpect(status().isOk())).get("processed").asInt()).isEqualTo(1);
    }
}
