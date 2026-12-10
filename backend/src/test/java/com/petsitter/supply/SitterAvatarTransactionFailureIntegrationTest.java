package com.petsitter.supply;

import com.petsitter.trust.SpyIntegrationTestBase;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-SUPPLY SitterAvatarIntegrationTest（SP3 交易 B 非預期失敗）")
class SitterAvatarTransactionFailureIntegrationTest extends SpyIntegrationTestBase {

    private org.springframework.test.web.servlet.ResultActions upload(UUID s, byte[] bytes) throws Exception {
        return mvc.perform(multipart("/api/sitter/profile/avatar").file(new MockMultipartFile("file", "a.png", "image/png", bytes))
                .header("Authorization", sitterToken(s)));
    }

    @Test
    @DisplayName("PRD-018 AC-1.4 交易 B 非預期失敗 → 500 INTERNAL_ERROR；新上傳物件已 best-effort 刪除；頭像參照不變")
    void transactionBFailure() throws Exception {
        UUID s = newSitter("VERIFIED");
        upload(s, JPEG).andExpect(status().isOk());
        String first = jdbc.queryForObject("SELECT avatar_object_key FROM sitter_public_profiles WHERE sitter_id = ?", String.class, s);
        doAnswer(inv -> {
            inv.callRealMethod();
            throw new IllegalStateException("injected transaction B failure");
        }).when(spy(publicProfileRowLocker)).getOrCreateForUpdate(any());
        upload(s, PNG).andExpect(status().isInternalServerError()).andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));
        assertThat(jdbc.queryForObject("SELECT avatar_object_key FROM sitter_public_profiles WHERE sitter_id = ?", String.class, s))
                .isEqualTo(first);
        assertThat(publicStorage.keys("avatars/" + s + "/")).containsExactly(first);
        assertThat(publicStorage.putCalls.get()).isEqualTo(2);
    }
}
