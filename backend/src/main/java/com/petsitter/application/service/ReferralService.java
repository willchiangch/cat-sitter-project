package com.petsitter.application.service;

import com.petsitter.application.dto.CreateReferralRequest;
import com.petsitter.application.dto.ReferralCandidateDto;
import com.petsitter.application.common.text.TextRules;
import com.petsitter.application.exception.CommonErrorCode;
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
 * PRD-010 主流程 B/C：轉介發起與通知（D 主動分享已於 SD-TRUST §2.6.1 P10-0 關閉：必帶 orderId）。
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

    /** PRD-010 BR-12：推薦語去頭尾空白後 0–200 code point。 */
    static final int MESSAGE_MAX = 200;
    /** 送出時對象檢查的單一文案（非夥伴 / 黑名單不區分，SD-TRUST §2.6.1）。 */
    static final String TARGET_INVALID_MESSAGE = "無法轉介給所選的保母";

    /**
     * SD-SUPPLY §2.5 過渡改寫：{@code available} = {@code findVisibleIds} 含該保母 且 {@code kycPassed()} 且 {@code !suspended}
     * 且 {@code !SubscriptionQuery.current().locked()}（本節為唯一定義）；可見性與 KYC 各 1 次批次查詢，訂閱逐筆（RR-2）。
     * 黑名單前置過濾不變。
     */
    @Transactional(readOnly = true)
    public List<ReferralCandidateDto> getReferralCandidates(UUID referringSitterId, UUID ownerId) {
        // SD-TRUST §2.6.1 P10-0：呼叫者須有一張自己婉拒、owner = ownerId 的訂單，否則 403（ownerId 不存在也 403，不回 404）
        if (!orderQueryService.hasDeclinedOrderOf(referringSitterId, ownerId)) {
            throw new TrustCircleException(HttpStatus.FORBIDDEN, CommonErrorCode.FORBIDDEN.name(), CommonErrorCode.FORBIDDEN.defaultMessage());
        }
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

    /**
     * SD-TRUST §2.6.1 P10-0（CQ-14 / CQ-19）暫時收緊；所有檢查放在 service 層。判斷順序（401 / ROLE_MISMATCH 由 controller 層）：
     * recommendedSitterIds 空 → orderId 缺 → message 長度 → 訂單 404 → 非該訂單 sitter 403 → 非已婉拒 409
     * → 已轉介過 409 REFERRAL_ALREADY_SENT → 對象檢查 403 NOT_IN_TRUST_CIRCLE。{@code request.ownerId} 一律忽略（飼主取自訂單）。
     */
    @Transactional
    public void createReferral(UUID referringSitterId, CreateReferralRequest request) {
        // 去重（保留送出順序），避免重複 id 重複寫入與通知；null 元素忽略
        List<UUID> recommendedIds = request.getRecommendedSitterIds() == null ? List.of()
                : List.copyOf(new java.util.LinkedHashSet<>(request.getRecommendedSitterIds().stream()
                        .filter(java.util.Objects::nonNull).toList()));
        if (recommendedIds.isEmpty()) {
            throw TrustCircleException.validation("recommendedSitterIds", "請至少選擇一位推薦對象", null);
        }
        if (request.getOrderId() == null) {
            throw TrustCircleException.validation("orderId", "請指定要轉介的訂單", null);
        }
        // GLOBAL §2.7：去頭尾空白（含 U+3000 / U+00A0）後以 code point 計；選填欄位 strip 後為空存 NULL
        String message = TextRules.stripToNull(request.getMessage());
        if (message != null && TextRules.codePointLength(message) > MESSAGE_MAX) {
            throw TrustCircleException.validation("message", "推薦語最多 " + MESSAGE_MAX + " 字", Map.of("max", MESSAGE_MAX));
        }

        UUID orderId = request.getOrderId();
        // SD-ORDER M21：經 OrderQueryService.getParticipants，不直讀訂單聚合
        OrderQueryService.OrderParticipants participants;
        try {
            participants = orderQueryService.getParticipants(orderId);
        } catch (OrderException e) {
            throw new TrustCircleException(HttpStatus.NOT_FOUND, "MSG_DATA_F11", "找不到訂單");
        }
        if (!participants.sitterId().equals(referringSitterId)) {
            throw new TrustCircleException(HttpStatus.FORBIDDEN, "FORBIDDEN", "無權操作此訂單");
        }
        // PRD-027 BR-3 / SD-ORDER M21：訂單關聯轉介只限保母婉拒的訂單（CANCELLED、cancelledBy=SITTER、有 ORDER_REJECTED log）
        if (!orderQueryService.isDeclinedBySitter(orderId, referringSitterId)) {
            throw new TrustCircleException(HttpStatus.CONFLICT, "STATE_CONFLICT", "只有已婉拒的訂單可以轉介");
        }
        // CQ-19 / PRD-010 BR-12：同一訂單只能轉介一次；自我併發依定案不處理（不加鎖、不加唯一鍵）
        if (referralLogRepository.existsByOrderId(orderId)) {
            throw new TrustCircleException(HttpStatus.CONFLICT, "REFERRAL_ALREADY_SENT", "此訂單已轉介過");
        }
        UUID ownerId = participants.ownerId();

        User referringSitter = userRepository.findById(referringSitterId)
                .orElseThrow(() -> new TrustCircleException(HttpStatus.NOT_FOUND, "MSG_DATA_F11", "找不到使用者資料"));
        User owner = userRepository.findById(ownerId)
                .filter(u -> "OWNER".equals(u.getRole()) && !u.isDeleted())
                .orElseThrow(() -> new TrustCircleException(HttpStatus.NOT_FOUND, "MSG_DATA_F11", "找不到飼主資料"));

        // 對象檢查（審查第 4 輪 T4-3）：非夥伴與夥伴已將飼主列入黑名單合併為同一 403 與文案，不指出哪一位、不區分成因。
        // 全部通過才寫入，任一不符整筆不建立。
        List<User> recommendedSitters = new java.util.ArrayList<>(recommendedIds.size());
        for (UUID recommendedSitterId : recommendedIds) {
            TrustRelationship relationship = trustRelationshipRepository.findBetween(referringSitterId, recommendedSitterId)
                    .filter(r -> "ACCEPTED".equals(r.getStatus()))
                    .orElse(null);
            if (relationship == null || gatekeeperService.isBlocked(recommendedSitterId, ownerId, null)) {
                throw new TrustCircleException(HttpStatus.FORBIDDEN, "NOT_IN_TRUST_CIRCLE", TARGET_INVALID_MESSAGE);
            }
            recommendedSitters.add(relationship.getRequester().getId().equals(recommendedSitterId)
                    ? relationship.getRequester() : relationship.getTarget());
        }

        // 通知中的保母名稱一律 SD-SUPPLY DN-1（sitterDisplayNames）；查無 → null，範本退回「保母」。
        // 推薦人 + 被推薦保母一次批次查；清單長度未設上限，依 PublicProfileQuery.MAX_BATCH 分批
        Map<UUID, String> sitterNames = sitterNames(referringSitterId, recommendedIds);
        for (User recommendedSitter : recommendedSitters) {
            referralLogRepository.insert(ReferralLog.builder()
                    .referringSitter(referringSitter)
                    .orderId(orderId)
                    .owner(owner)
                    .recommendedSitter(recommendedSitter)
                    .message(message)
                    .build());

            // SD-NOTIFY §13.6 M-4（CQ-5）：過渡範本，對象 = 推薦人保母。對飼主：保母推薦通知（AC-4 需完整呈現推薦語）
            notificationService.enqueue(new NotificationCommand(ownerId, "OWNER", referringSitter.getId(), "REFERRAL_RECOMMENDED",
                    NotificationCategories.REFERRAL, false, null, "/booking/" + recommendedSitter.getId(),
                    NotificationParams.of("referrerName", sitterNames.get(referringSitterId), "recommendedName", sitterNames.get(recommendedSitter.getId()))
                            .with("message", message)));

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
