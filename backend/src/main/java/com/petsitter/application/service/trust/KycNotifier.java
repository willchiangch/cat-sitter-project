package com.petsitter.application.service.trust;

import com.petsitter.application.service.NotificationService;
import com.petsitter.application.service.notify.NotificationCommand;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * KYC 通知（SD-TRUST §7.2）：轉移交易內 {@link NotificationService#enqueue}（{@code MANDATORY}），回傳 notification id 供稽核
 * payload {@code notificationIds}。保母四種為 mandatory、類別 {@code ACCOUNT_AUTH}；飼主停權通知依偏好、類別 {@code ORDER_AFFAIR}。
 */
@Component
@RequiredArgsConstructor
public class KycNotifier {

    static final String KYC_LINK = "/sitter/kyc";
    static final String OWNER_LINK = "/owner/orders";
    static final String ACCOUNT_AUTH = "ACCOUNT_AUTH";
    static final String ORDER_AFFAIR = "ORDER_AFFAIR";

    private final NotificationService notificationService;

    @Transactional(propagation = Propagation.MANDATORY)
    public UUID approved(UUID sitterId) {
        return sitter(sitterId, "KYC_APPROVED", Map.of());
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public UUID rejected(UUID sitterId, String rejectReason) {
        return sitter(sitterId, "KYC_REJECTED", Map.of("rejectReason", rejectReason));
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public UUID suspended(UUID sitterId, String suspendReason) {
        return sitter(sitterId, "SITTER_SUSPENDED", Map.of("suspendReason", suspendReason));
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public UUID unsuspended(UUID sitterId) {
        return sitter(sitterId, "SITTER_UNSUSPENDED", Map.of());
    }

    /** {@code sitterName} 為 null → 內文以「您預約的保母」取代「保母 {顯示名稱}」（CQ-4）。不含停權原因。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public UUID suspendedOwner(UUID ownerId, String sitterName) {
        Map<String, Object> params = new HashMap<>();
        if (sitterName != null) {
            params.put("sitterName", sitterName);
        }
        return notificationService.enqueue(new NotificationCommand(ownerId, "OWNER", "SITTER_SUSPENDED_OWNER", false,
                null, OWNER_LINK, params, ORDER_AFFAIR));
    }

    private UUID sitter(UUID sitterId, String type, Map<String, Object> params) {
        return notificationService.enqueue(new NotificationCommand(sitterId, "SITTER", type, true, null, KYC_LINK, params,
                ACCOUNT_AUTH));
    }
}
