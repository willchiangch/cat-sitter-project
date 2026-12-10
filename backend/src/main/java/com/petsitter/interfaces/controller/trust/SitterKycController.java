package com.petsitter.interfaces.controller.trust;

import com.petsitter.application.common.idempotency.Idempotent;
import com.petsitter.application.service.trust.KycQueryService;
import com.petsitter.application.service.trust.KycResponses;
import com.petsitter.application.service.trust.KycSubmissionService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/**
 * 保母端 KYC（SD-TRUST §6.2 K1 / K2 / K9）。身分一律 token；不宣告任何 {@code sitterId} / {@code recordId} 參數（多帶被忽略）。
 * 不標 {@code @RequirePlan}（BR-17）。{@code /api/sitter/kyc} 本身不映射任何方法（決策 16：舊端點一致 404）。
 */
@RestController
@RequestMapping("/api/sitter/kyc")
@RequiredArgsConstructor
@PreAuthorize("hasRole('SITTER')")
public class SitterKycController {

    static final String KEY = "Idempotency-Key";

    private final KycSubmissionService submissionService;
    private final KycQueryService queryService;

    /** K1 T1 提交（multipart {@code idCardFront}、{@code selfie}；{@code Idempotency-Key} 必填，第 6 步檢查）。 */
    @PostMapping("/submissions")
    @Idempotent
    public ResponseEntity<KycResponses.Submitted> submit(
            @RequestHeader(value = KEY, required = false) String key,
            @RequestPart(value = "idCardFront", required = false) MultipartFile idCardFront,
            @RequestPart(value = "selfie", required = false) MultipartFile selfie) {
        return ResponseEntity.status(HttpStatus.CREATED).body(submissionService.submit(idCardFront, selfie));
    }

    /** K2：最新一筆紀錄與 300 秒簽名網址。 */
    @GetMapping("/me")
    public KycResponses.Me me() {
        return queryService.me();
    }

    /** K9：橫幅用，不簽網址。 */
    @GetMapping("/summary")
    public KycResponses.Summary summary() {
        return queryService.summary();
    }
}
