package com.petsitter.supply;

import com.petsitter.application.exception.ErrorResponse;
import com.petsitter.application.exception.GlobalExceptionHandler;
import com.petsitter.application.service.supply.SitterAvatarService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.http.ResponseEntity;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import tools.jackson.databind.JsonNode;

import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-SUPPLY SitterAvatarIntegrationTest（SP3）")
class SitterAvatarIntegrationTest extends SupplyIntegrationTestBase {

    @Autowired
    private Environment environment;

    private String avatarKey(UUID s) {
        return jdbc.queryForObject("SELECT avatar_object_key FROM sitter_public_profiles WHERE sitter_id = ?", String.class, s);
    }

    @Test
    @DisplayName("PRD-018 AC-1.3 大小邊界：2,097,152 → 200（avatarUrl 為公開網址、物件鍵 avatars/{sitterId}/{uploadId}.jpg、Content-Type image/jpeg）；2,097,153 → 422 AVATAR_FILE_TOO_LARGE（maxBytes）")
    void sizeBoundary() throws Exception {
        UUID s = newSitter("VERIFIED");
        JsonNode r = body(sp3(sitterToken(s), Arrays.copyOf(JPEG, 2_097_152), "image/jpeg", "a.jpg").andExpect(status().isOk()));
        String key = avatarKey(s);
        assertThat(key).matches("avatars/" + s + "/[0-9a-f-]{36}\\.jpg");
        assertThat(r.get("avatarUrl").asString()).isEqualTo("https://storage.googleapis.com/test-avatars/" + key);
        assertThat(publicStorage.get(key).contentType()).isEqualTo("image/jpeg");
        assertThat(publicStorage.get(key).bytes()).hasSize(2_097_152);
        sp3(sitterToken(s), Arrays.copyOf(JPEG, 2_097_153), "image/jpeg", "a.jpg").andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("AVATAR_FILE_TOO_LARGE")).andExpect(jsonPath("$.payload.maxBytes").value(2097152));
    }

    @Test
    @DisplayName("PRD-018 AC-1.3 檔頭判定：HTML 偽裝 JPEG、SVG 偽裝 PNG、WebP、GIF → 422 AVATAR_FILE_TYPE_UNSUPPORTED 且無新物件；兩者同時不符回格式錯誤；PNG 宣告 JPEG → .png / image/png；缺 file → 400")
    void typeChecks() throws Exception {
        UUID s = newSitter("VERIFIED");
        byte[] webp = {'R', 'I', 'F', 'F', 0, 0, 0, 0, 'W', 'E', 'B', 'P', 0, 0};
        for (byte[] bad : List.of("<html></html>".getBytes(StandardCharsets.UTF_8), "<svg/>".getBytes(StandardCharsets.UTF_8), webp,
                "GIF89a".getBytes(StandardCharsets.US_ASCII), Arrays.copyOf("<html>".getBytes(StandardCharsets.UTF_8), 2_097_153))) {
            sp3(sitterToken(s), bad, "image/jpeg", "x.jpg").andExpect(status().isUnprocessableContent())
                    .andExpect(jsonPath("$.code").value("AVATAR_FILE_TYPE_UNSUPPORTED"));
        }
        assertThat(publicStorage.putCalls.get()).isZero();
        sp3(sitterToken(s), PNG, "image/jpeg", "x.jpg").andExpect(status().isOk());
        assertThat(avatarKey(s)).endsWith(".png");
        assertThat(publicStorage.get(avatarKey(s)).contentType()).isEqualTo("image/png");
        sp3(sitterToken(s), null, null, null).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("file"));
    }

    @Test
    @DisplayName("PRD-018 AC-1.3 容器上限：spring.servlet.multipart 單檔 20MB / 請求 21MB；超過（MaxUploadSizeExceededException，早於 403 / 404）→ 400 VALIDATION_FAILED")
    void containerLimit() throws Exception {
        assertThat(environment.getProperty("spring.servlet.multipart.max-file-size")).isEqualTo("20MB");
        assertThat(environment.getProperty("spring.servlet.multipart.max-request-size")).isEqualTo("21MB");
        GlobalExceptionHandler handler = new GlobalExceptionHandler();
        Method m = GlobalExceptionHandler.class.getMethod("handleMultipart", org.springframework.web.multipart.MultipartException.class);
        @SuppressWarnings("unchecked")
        ResponseEntity<ErrorResponse> r = (ResponseEntity<ErrorResponse>) m.invoke(handler, new MaxUploadSizeExceededException(20_971_520L));
        assertThat(r.getStatusCode().value()).isEqualTo(400);
        assertThat(r.getBody().code()).isEqualTo("VALIDATION_FAILED");
    }

    @Test
    @DisplayName("PRD-018 AC-1.4 GCS 上傳失敗 → 503 STORAGE_UNAVAILABLE、參照不變；交易 B 失敗（列鎖逾時）→ 新物件已刪、參照不變")
    void storageFailures() throws Exception {
        UUID s = newSitter("VERIFIED");
        sp3(sitterToken(s), JPEG, "image/jpeg", "a.jpg").andExpect(status().isOk());
        String first = avatarKey(s);
        publicStorage.failPut = true;
        sp3(sitterToken(s), PNG, "image/png", "a.png").andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("STORAGE_UNAVAILABLE"));
        assertThat(avatarKey(s)).isEqualTo(first);
        publicStorage.failPut = false;
        // 交易 B 失敗：另一交易持有公開檔案列鎖 > 3 秒
        java.util.concurrent.CountDownLatch locked = new java.util.concurrent.CountDownLatch(1);
        var holder = java.util.concurrent.CompletableFuture.runAsync(() -> {
            try (var c = dataSource.getConnection()) {
                c.setAutoCommit(false);
                try (var ps = c.prepareStatement("SELECT id FROM sitter_public_profiles WHERE sitter_id = ? FOR UPDATE")) {
                    ps.setObject(1, s);
                    ps.executeQuery();
                }
                locked.countDown();
                Thread.sleep(5000);
                c.rollback();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(locked.await(10, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
        sp3(sitterToken(s), PNG, "image/png", "b.png").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ORDER_BUSY"));
        holder.get(15, java.util.concurrent.TimeUnit.SECONDS);
        assertThat(avatarKey(s)).isEqualTo(first);
        assertThat(publicStorage.keys("avatars/" + s + "/")).containsExactly(first);
        assertThat(publicStorage.ioInsideTransaction).isEmpty();
    }

    @Test
    @DisplayName("PRD-018 AC-1.8 更換頭像：提交後刪舊物件；刪舊失敗仍 200（留給 SC1）；連續兩次上傳最終前綴下只剩 1 物件")
    void replace() throws Exception {
        UUID s = newSitter("VERIFIED");
        sp3(sitterToken(s), JPEG, "image/jpeg", "a.jpg").andExpect(status().isOk());
        String first = avatarKey(s);
        sp3(sitterToken(s), PNG, "image/png", "b.png").andExpect(status().isOk());
        String second = avatarKey(s);
        assertThat(second).isNotEqualTo(first);
        assertThat(publicStorage.keys("avatars/" + s + "/")).containsExactly(second);
        publicStorage.failDelete = k -> k.equals(second);
        sp3(sitterToken(s), JPEG2, "image/jpeg", "c.jpg").andExpect(status().isOk());
        assertThat(publicStorage.keys("avatars/" + s + "/")).hasSize(2).contains(second);
        assertThat(publicStorage.ioInsideTransaction).isEmpty();
    }

    @Test
    @DisplayName("SD-SUPPLY 決策 D-16 前置檢查期間不持有交易：SitterAvatarService 未標 @Transactional（只在交易 B 開短交易）")
    void noTransactionAroundInspection() throws Exception {
        assertThat(SitterAvatarService.class.isAnnotationPresent(org.springframework.transaction.annotation.Transactional.class)).isFalse();
        assertThat(SitterAvatarService.class.getMethod("upload", org.springframework.web.multipart.MultipartFile.class)
                .isAnnotationPresent(org.springframework.transaction.annotation.Transactional.class)).isFalse();
    }
}
