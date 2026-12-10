package com.petsitter.trust;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-TRUST KycSubmitFailureIntegrationTest（K1 上傳 / 交易失敗清除）")
class KycSubmitFailureIntegrationTest extends SpyIntegrationTestBase {

    @Test
    @DisplayName("PRD-017 AC-1.6 情境 1 第二次上傳失敗 → 503 STORAGE_UNAVAILABLE；已上傳的第一個物件同步刪除；無紀錄、無稽核、狀態不變")
    void secondUploadFails() throws Exception {
        UUID s = newSitter(null);
        storage.failUploadOnCall = 2;
        submit(s, key(), JPEG, PNG).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("STORAGE_UNAVAILABLE"));
        assertThat(kycObjects(s)).isEmpty();
        assertThat(records(s)).isZero();
        assertThat(auditActions(s)).isEmpty();
        assertThat(standing(s)).isEqualTo("UNVERIFIED");
    }

    @Test
    @DisplayName("PRD-017 AC-1.6 情境 1 上傳失敗且刪除也失敗 → 503；物件留給 KC2，紀錄 0")
    void uploadAndDeleteFail() throws Exception {
        UUID s = newSitter(null);
        storage.failUploadOnCall = 2;
        storage.failDeleteObject = k -> true;
        submit(s, key(), JPEG, PNG).andExpect(status().isServiceUnavailable());
        assertThat(kycObjects(s)).hasSize(1);
        assertThat(records(s)).isZero();
    }

    @Test
    @DisplayName("PRD-017 AC-1.6 情境 2 上傳後交易失敗（repository 例外）→ 500 INTERNAL_ERROR；兩物件交易外刪除；紀錄 / 稽核 0、狀態回滾；同 key 可重試")
    void transactionFailureCleansObjects() throws Exception {
        UUID s = newSitter(null);
        String k = key();
        doAnswer(inv -> {
            inv.callRealMethod();
            throw new IllegalStateException("injected after audit insert");
        }).when(spy(kycAuditWriter)).write(any());
        submit(s, k, JPEG, PNG).andExpect(status().isInternalServerError()).andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));
        assertThat(kycObjects(s)).isEmpty();
        assertThat(records(s)).isZero();
        assertThat(auditActions(s)).isEmpty();
        assertThat(standing(s)).isEqualTo("UNVERIFIED");
        assertThat(storage.ioInsideTransaction()).isEmpty();
        org.mockito.Mockito.reset(spy(kycAuditWriter));
        submit(s, k, JPEG, PNG).andExpect(status().isCreated());
    }
}
