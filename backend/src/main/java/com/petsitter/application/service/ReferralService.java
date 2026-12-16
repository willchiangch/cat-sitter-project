package com.petsitter.application.service;

import com.petsitter.application.dto.CreateReferralRequest;
import com.petsitter.application.dto.ReferralCandidateDto;
import com.petsitter.application.exception.TrustCircleException;
import com.petsitter.application.service.notify.NotificationCategories;
import com.petsitter.application.service.notify.NotificationCommand;
import com.petsitter.application.service.notify.NotificationParams;
import com.petsitter.application.service.notify.NotificationService;
import com.petsitter.domain.model.ReferralLog;
import com.petsitter.domain.model.TrustRelationship;
import com.petsitter.domain.model.User;
import com.petsitter.application.exception.OrderException;
import com.petsitter.application.service.order.OrderQueryService;
import com.petsitter.application.port.PublicProfileQuery;
import com.petsitter.application.port.UserDisplayQuery;
import com.petsitter.application.port.SitterStandingQuery;
import com.petsitter.application.port.SubscriptionQuery;
import com.petsitter.domain.repository.ReferralLogRepository;
import com.petsitter.domain.repository.TrustRelationshipRepository;
import com.petsitter.domain.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * PRD-010 主流程 B/C/D：轉介發起、通知與主動分享。
 * 轉介僅為資訊媒介，後續預約由飼主與被轉介保母重新建立合約 (PRD-010 資料規則)。
 */
@Service
@RequiredArgsConstructor
public class ReferralService {

    private final TrustRelationshipRepository trustRelationshipRepository;
    private final ReferralLogRepository referralLogRepository;
    private final OrderQueryService orderQueryService;
    private final UserRepository userRepository;
    private final PublicProfileQuery publicProfileQuery;
    private final SitterStandingQuery sitterStandingQuery;
    private final SubscriptionQuery subscriptionQuery;
    private final GatekeeperService gatekeeperService;
    private final NotificationService notificationService;
    private final UserDisplayQuery userDisplayQuery;

    /**
     * SD-SUPPLY §2.5 過渡改寫：{@code available} = {@code findVisibleIds} 含該保母 且 {@code kycPassed()} 且 {@code !suspended}
     * 且 {@code !SubscriptionQuery.current().locked()}（本節為唯一定義）；可見性與 KYC 各 1 次批次查詢，訂閱逐筆（RR-2）。
     * 黑名單前置過濾不變。
     */
    @Transactional(readOnly = true)
    public List<ReferralCandidateDto> getReferralCandidates(UUID referringSitterId, UUID ownerId) {
        List<User> candidates = trustRelationshipRepository.findAcceptedBySitterId(referringSitterId).stream()
                .map(r -> r.getRequester().getId().equals(referringSitterId) ? r.getTarget() : r.getRequester())
                // 黑名單前置過濾：已將該飼主列入黑名單的信任圈保母不顯示於可選清單 (PRD-010 主流程 B.2)
                .filter(candidate -> !gatekeeperService.isBlocked(candidate.getId(), ownerId, null))
                .toList();
        java.util.Set<UUID> ids = candidates.stream().map(User::getId).collect(java.util.stream.Collectors.toSet());
        java.util.Set<UUID> visible = new java.util.HashSet<>();
        java.util.Map<UUID, SitterStandingQuery.SitterStanding> standings = new java.util.HashMap<>();
        List<UUID> idList = List.copyOf(ids);
        for (int i = 0; i < idList.size(); i += PublicProfileQuery.MAX_BATCH) {
            java.util.Set<UUID> chunk = java.util.Set.copyOf(idList.subList(i, Math.min(idList.size(), i + PublicProfileQuery.MAX_BATCH)));
            visible.addAll(publicProfileQuery.findVisibleIds(chunk));
            standings.putAll(sitterStandingQuery.getAll(chunk));
        }
        return candidates.stream()
                .map(candidate -> {
                    SitterStandingQuery.SitterStanding st = standings.get(candidate.getId());
                    boolean available = visible.contains(candidate.getId()) && st != null && st.kycPassed() && !st.suspended()
                            && !subscriptionQuery.current(candidate.getId()).locked();
                    return ReferralCandidateDto.builder()
                            .sitterId(candidate.getId())
                            .displayName(candidate.getFullName())
                            .available(available)
                            .build();
                })
                .toList();
    }

    @Transactional
    public void createReferral(UUID referringSitterId, CreateReferralRequest request) {
        if (request.getRecommendedSitterIds() == null || request.getRecommendedSitterIds().isEmpty()) {
            throw new TrustCircleException(HttpStatus.BAD_REQUEST, "MSG_DATA_INVALID_INPUT", "請至少選擇一位推薦對象");
        }

        UUID orderId = null;
        UUID ownerId;
        User referringSitter = userRepository.findById(referringSitterId)
                .orElseThrow(() -> new TrustCircleException(HttpStatus.NOT_FOUND, "MSG_DATA_F11", "找不到使用者資料"));

        if (request.getOrderId() != null) {
            // SD-ORDER M21：經 OrderQueryService.getParticipants，不直讀訂單聚合
            OrderQueryService.OrderParticipants participants;
            try {
                participants = orderQueryService.getParticipants(request.getOrderId());
            } catch (OrderException e) {
                throw new TrustCircleException(HttpStatus.NOT_FOUND, "MSG_DATA_F11", "找不到訂單");
            }
            if (!participants.sitterId().equals(referringSitterId)) {
                throw new TrustCircleException(HttpStatus.FORBIDDEN, "FORBIDDEN", "無權操作此訂單");
            }
            // PRD-027 BR-3 / SD-ORDER M21：訂單關聯轉介只限保母婉拒的訂單（CANCELLED、cancelledBy=SITTER、有 ORDER_REJECTED log）
            if (!orderQueryService.isDeclinedBySitter(request.getOrderId(), referringSitterId)) {
                throw new TrustCircleException(HttpStatus.CONFLICT, "STATE_CONFLICT", "只有已婉拒的訂單可以轉介");
            }
            orderId = request.getOrderId();
            ownerId = participants.ownerId();
        } else {
            if (request.getOwnerId() == null) {
                throw new TrustCircleException(HttpStatus.BAD_REQUEST, "MSG_DATA_INVALID_INPUT", "請指定要通知的飼主");
            }
            ownerId = request.getOwnerId();
        }

        User owner = userRepository.findById(ownerId)
                .filter(u -> "OWNER".equals(u.getRole()) && !u.isDeleted())
                .orElseThrow(() -> new TrustCircleException(HttpStatus.NOT_FOUND, "MSG_DATA_F11", "找不到飼主資料"));

        // 通知中的保母名稱一律 SD-SUPPLY DN-1（sitterDisplayNames）；查無 → null，範本退回「保母」。
        // 推薦人 + 被推薦保母一次批次查；清單長度未設上限，依 PublicProfileQuery.MAX_BATCH 分批
        Map<UUID, String> sitterNames = sitterNames(referringSitterId, request.getRecommendedSitterIds());
        for (UUID recommendedSitterId : request.getRecommendedSitterIds()) {
            TrustRelationship relationship = trustRelationshipRepository.findBetween(referringSitterId, recommendedSitterId)
                    .filter(r -> "ACCEPTED".equals(r.getStatus()))
                    .orElseThrow(() -> new TrustCircleException(HttpStatus.FORBIDDEN, "NOT_IN_TRUST_CIRCLE",
                            "只能轉介給信任圈內的保母，請先建立信任關係"));

            if (gatekeeperService.isBlocked(recommendedSitterId, ownerId, null)) {
                throw new TrustCircleException(HttpStatus.FORBIDDEN, "FORBIDDEN", "此保母已將該飼主列入黑名單，無法轉介");
            }

            User recommendedSitter = relationship.getRequester().getId().equals(recommendedSitterId)
                    ? relationship.getRequester() : relationship.getTarget();

            referralLogRepository.insert(ReferralLog.builder()
                    .referringSitter(referringSitter)
                    .orderId(orderId)
                    .owner(owner)
                    .recommendedSitter(recommendedSitter)
                    .message(request.getMessage())
                    .build());

            // SD-NOTIFY §13.6 M-4（CQ-5）：過渡範本，對象 = 推薦人保母。對飼主：保母推薦通知（AC-4 需完整呈現推薦語）
            notificationService.enqueue(new NotificationCommand(ownerId, "OWNER", referringSitter.getId(), "REFERRAL_RECOMMENDED",
                    NotificationCategories.REFERRAL, false, null, "/booking/" + recommendedSitter.getId(),
                    NotificationParams.of("referrerName", sitterNames.get(referringSitterId), "recommendedName", sitterNames.get(recommendedSitter.getId()))
                            .with("message", request.getMessage())));

            // 對被推薦保母：收到轉介通知
            notificationService.enqueue(new NotificationCommand(recommendedSitter.getId(), "SITTER", referringSitter.getId(),
                    "REFERRAL_RECEIVED", NotificationCategories.REFERRAL, false, null, "/sitter/trust-circle",
                    NotificationParams.of("referrerName", sitterNames.get(referringSitterId), "ownerName", owner.getFullName())));
        }
    }

    private Map<UUID, String> sitterNames(UUID referringSitterId, List<UUID> recommended) {
        List<UUID> ids = new java.util.ArrayList<>(new java.util.LinkedHashSet<>(recommended));
        ids.add(referringSitterId);
        Map<UUID, String> out = new java.util.HashMap<>();
        for (int i = 0; i < ids.size(); i += PublicProfileQuery.MAX_BATCH) {
            out.putAll(userDisplayQuery.sitterDisplayNames(
                    new java.util.HashSet<>(ids.subList(i, Math.min(ids.size(), i + PublicProfileQuery.MAX_BATCH)))));
        }
        return out;
    }
}
