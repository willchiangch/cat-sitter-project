package com.petsitter.interfaces.controller.trust;

import com.petsitter.application.service.trust.KycQueryService;
import com.petsitter.application.service.trust.KycResponses;
import com.petsitter.application.service.trust.KycReviewService;
import com.petsitter.application.service.trust.SitterSuspensionService;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.UUID;

/**
 * ADMIN 端 KYC（SD-TRUST §6.2 K3–K8）。路徑 {@code recordId} / {@code sitterId} 是操作對象（GLOBAL §3.4 允許的例外）；
 * 不收 {@code Idempotency-Key}，重送由狀態機回 409（BR-23）。
 */
@RestController
@RequestMapping("/api/admin/kyc")
@RequiredArgsConstructor
@PreAuthorize("hasRole('ADMIN')")
public class AdminKycController {

    private final KycQueryService queryService;
    private final KycReviewService reviewService;
    private final SitterSuspensionService suspensionService;

    /** K3 待審清單（{@code submittedAt} 舊到新）。 */
    @GetMapping("/pending")
    public KycResponses.PendingPage pending(@RequestParam(required = false) Integer page,
                                            @RequestParam(required = false) Integer size) {
        return queryService.pending(page, size);
    }

    /** K4 保母詳情（只回最新一筆）。 */
    @GetMapping("/sitters/{sitterId}")
    public KycResponses.SitterDetail sitter(@PathVariable UUID sitterId) {
        return queryService.sitterDetail(sitterId);
    }

    /** K5 T2 核准（無 body）。 */
    @PostMapping("/records/{recordId}/approve")
    public KycResponses.Reviewed approve(@PathVariable UUID recordId) {
        return reviewService.approve(recordId);
    }

    /** K6 T3 退件（{@code rejectReason} 1–500）。 */
    @PostMapping("/records/{recordId}/reject")
    public KycResponses.Reviewed reject(@PathVariable UUID recordId, @RequestBody(required = false) JsonNode body) {
        return reviewService.reject(recordId, body);
    }

    /** K7 T4 停權（{@code suspendReason} 1–300）。 */
    @PostMapping("/sitters/{sitterId}/suspend")
    public KycResponses.StandingChanged suspend(@PathVariable UUID sitterId, @RequestBody(required = false) JsonNode body) {
        return suspensionService.suspend(sitterId, body);
    }

    /** K8 T5 解除停權（{@code unsuspendReason} 1–300，只進稽核）。 */
    @PostMapping("/sitters/{sitterId}/unsuspend")
    public KycResponses.StandingChanged unsuspend(@PathVariable UUID sitterId, @RequestBody(required = false) JsonNode body) {
        return suspensionService.unsuspend(sitterId, body);
    }
}
