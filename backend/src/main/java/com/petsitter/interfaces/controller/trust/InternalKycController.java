package com.petsitter.interfaces.controller.trust;

import com.petsitter.application.service.AccountTestDataService;
import com.petsitter.application.service.trust.KycFileRetentionJob;
import com.petsitter.application.service.trust.KycOrphanCleanupJob;
import com.petsitter.application.service.trust.KycResponses;
import com.petsitter.application.service.trust.KycTestDataService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.Map;
import java.util.UUID;

/**
 * SD-TRUST §6.4 內部端點（{@code X-Internal-Secret}，GLOBAL §3.7；不符 403）：KC1、KC2 排程；KT1–KT3 測試支援。
 * 帶 {@code sitterId} / {@code recordId} / {@code userId} 時對象必須是 {@code @e2e-journey.test} 帳號，否則 404。
 */
@RestController
@RequestMapping("/api/internal")
@RequiredArgsConstructor
public class InternalKycController {

    private final KycFileRetentionJob fileRetentionJob;
    private final KycOrphanCleanupJob orphanCleanupJob;
    private final KycTestDataService testDataService;
    private final AccountTestDataService accountTestDataService;

    /** KC1（Cloud Scheduler {@code 42 3 * * *} Asia/Taipei）。 */
    @PostMapping("/cron/kyc/file-retention")
    public KycResponses.CronResult fileRetention(@RequestParam(required = false) UUID sitterId) {
        return fileRetentionJob.run(sitterId);
    }

    /** KC2（Cloud Scheduler {@code 43 4 * * *} Asia/Taipei）。 */
    @PostMapping("/cron/storage/kyc-orphans")
    public KycResponses.CronResult kycOrphans(@RequestParam(required = false) UUID sitterId) {
        return orphanCleanupJob.run(sitterId);
    }

    /** KT1 唯讀檢查。 */
    @GetMapping("/test-data/kyc/sitters/{sitterId}/inspect")
    public Map<String, Object> inspect(@PathVariable UUID sitterId) {
        return testDataService.inspect(sitterId);
    }

    /** KT2 紀錄時間平移（204）。 */
    @PostMapping("/test-data/kyc/records/{recordId}/shift-time")
    public ResponseEntity<Void> shiftTime(@PathVariable UUID recordId, @RequestBody(required = false) JsonNode body) {
        testDataService.shiftTime(recordId, body);
        return ResponseEntity.noContent().build();
    }

    /** KT3 帳號註銷（SD-IDENTITY 擁有，本次發布過渡實作；204）。 */
    @PostMapping("/test-data/accounts/{userId}/close")
    public ResponseEntity<Void> closeAccount(@PathVariable UUID userId) {
        accountTestDataService.close(userId);
        return ResponseEntity.noContent().build();
    }
}
