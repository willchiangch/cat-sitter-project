package com.petsitter.application.service;

import com.petsitter.application.dto.SitterTrustScoreDto;
import com.petsitter.application.exception.LegacyBusinessException;
import com.petsitter.application.port.SitterStandingQuery;
import com.petsitter.domain.model.Profile;
import com.petsitter.domain.model.User;
import com.petsitter.domain.repository.ProfileRepository;
import com.petsitter.domain.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 信用分數（PRD-020 主流程 E，Draft；SD-TRUST §8.5 M3 / M12）：原 {@code KycServiceImpl} 的兩個方法搬出，行為不變；
 * 只把 {@code kycStatus} 改為 {@link SitterStandingQuery#getAll}（每批 ≤ 200）。其餘留待 PRD-020。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class LegacyTrustScoreService {

    private static final int TRUST_SCORE_HIGH_RISK_THRESHOLD = 60;

    private final ProfileRepository profileRepository;
    private final UserRepository userRepository;
    private final LegacyIdempotencyService legacyIdempotencyService;
    private final AuditLogService auditLogService;
    private final SitterStandingQuery sitterStandingQuery;

    @Transactional
    public void adjustTrustScore(UUID sitterId, UUID adminId, int delta, String reason, String idempotencyKey) {
        legacyIdempotencyService.checkAndConsume(idempotencyKey, adminId);
        if (reason == null || reason.trim().isEmpty()) {
            // M12 行為不變：沿用原 KycException 的 400 MSG_DATA_INVALID_INPUT
            throw new LegacyBusinessException(org.springframework.http.HttpStatus.BAD_REQUEST, "MSG_DATA_INVALID_INPUT", "異動原因不可為空");
        }
        Profile profile = profileRepository.findByUserIdAndType(sitterId, "SITTER")
                .orElseThrow(() -> new LegacyBusinessException(org.springframework.http.HttpStatus.NOT_FOUND, "MSG_DATA_F11", "找不到該保母資料"));
        int previousScore = profile.getTrustScore();
        profile.setTrustScore(previousScore + delta);
        profileRepository.save(profile);
        auditLogService.writeLog(adminId, "ADMIN_TRUST_SCORE_ADJUST", "SUCCESS",
                String.format("sitterId=%s, delta=%+d, previousScore=%d, newScore=%d, reason=%s",
                        sitterId, delta, previousScore, profile.getTrustScore(), reason));
        log.info("Trust score for sitter {} adjusted from {} to {}", sitterId, previousScore, profile.getTrustScore());
    }

    @Transactional(readOnly = true)
    public List<SitterTrustScoreDto> listSitterTrustScores() {
        List<Profile> profiles = profileRepository.findAllSitterProfilesOrderByTrustScoreAsc();
        Map<UUID, SitterStandingQuery.SitterStanding> standings = new HashMap<>();
        List<UUID> ids = profiles.stream().map(Profile::getUserId).toList();
        for (int i = 0; i < ids.size(); i += SitterStandingQuery.MAX_BATCH) {
            standings.putAll(sitterStandingQuery.getAll(ids.subList(i, Math.min(ids.size(), i + SitterStandingQuery.MAX_BATCH))));
        }
        Map<UUID, User> users = new HashMap<>();
        userRepository.findAllById(ids).forEach(u -> users.put(u.getId(), u));
        List<SitterTrustScoreDto> out = new ArrayList<>();
        for (Profile profile : profiles) {
            User user = users.get(profile.getUserId());
            out.add(SitterTrustScoreDto.builder()
                    .sitterId(profile.getUserId())
                    .fullName(user != null ? user.getFullName() : "")
                    .email(user != null ? user.getEmail() : "")
                    .trustScore(profile.getTrustScore())
                    .highRisk(profile.getTrustScore() < TRUST_SCORE_HIGH_RISK_THRESHOLD)
                    .kycStatus(standings.get(profile.getUserId()).kycStatus().name())
                    .build());
        }
        return out;
    }
}
