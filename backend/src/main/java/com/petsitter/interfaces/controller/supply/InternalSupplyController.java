package com.petsitter.interfaces.controller.supply;

import com.petsitter.application.service.supply.AvatarOrphanCleanupJob;
import com.petsitter.application.service.supply.SupplyTestDataService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;
import java.util.UUID;

/** SD-SUPPLY SC1 / ST1 / ST2（{@code X-Internal-Secret}，GLOBAL §3.7）。 */
@RestController
@RequestMapping("/api/internal")
@RequiredArgsConstructor
public class InternalSupplyController {

    private final AvatarOrphanCleanupJob orphanCleanupJob;
    private final SupplyTestDataService testDataService;

    /** SC1（Cloud Scheduler {@code 58 4 * * *} Asia/Taipei）；{@code sitterId} 僅測試帳號。 */
    @PostMapping("/cron/storage/avatar-orphans")
    public AvatarOrphanCleanupJob.Result avatarOrphans(@RequestParam(required = false) UUID sitterId) {
        return orphanCleanupJob.run(sitterId);
    }

    /** ST1。 */
    @GetMapping("/test-data/sitters/{sitterId}/avatar-objects")
    public Map<String, Object> avatarObjects(@PathVariable UUID sitterId) {
        return testDataService.avatarObjects(sitterId);
    }

    /** ST2。 */
    @GetMapping("/test-data/forbidden-keywords/{keywordId}/audits")
    public Map<String, Object> keywordAudits(@PathVariable UUID keywordId) {
        return testDataService.keywordAudits(keywordId);
    }
}
