package com.petsitter.interfaces.controller;

import com.petsitter.application.service.LegacyTrustScoreService;
import com.petsitter.infrastructure.security.TokenContext;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * 內部信用指標管理（PRD-020 主流程 E，Draft）：自原 {@code AdminKycController} 搬出，路徑與行為不變（SD-TRUST §8.5 M2 / M12）；
 * 留待 PRD-020 重建。
 */
@RestController
@RequestMapping("/api/admin/sitters")
@RequiredArgsConstructor
@PreAuthorize("hasRole('ADMIN')")
public class AdminTrustScoreController {

    private final LegacyTrustScoreService trustScoreService;

    @GetMapping("/trust-scores")
    public ResponseEntity<Map<String, Object>> listSitterTrustScores() {
        return ResponseEntity.ok(Map.of("code", 200, "message", "OK", "data", trustScoreService.listSitterTrustScores()));
    }

    @PostMapping("/{sitterId}/trust-score/adjust")
    public ResponseEntity<Map<String, Object>> adjustTrustScore(@PathVariable UUID sitterId,
                                                                @RequestHeader(value = "Idempotency-Key") String idempotencyKey,
                                                                @RequestBody Map<String, Object> body) {
        UUID adminId = TokenContext.getUserId();
        int delta = ((Number) body.get("delta")).intValue();
        String reason = (String) body.get("reason");
        trustScoreService.adjustTrustScore(sitterId, adminId, delta, reason, idempotencyKey);
        Map<String, Object> response = new HashMap<>();
        response.put("code", 200);
        response.put("message", "信用指標已成功更新");
        response.put("data", null);
        return ResponseEntity.ok(response);
    }
}
