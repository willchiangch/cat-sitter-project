package com.petsitter.application.service.trust;

import com.petsitter.application.service.notify.NotificationCategories;
import com.petsitter.application.service.notify.NotificationCommand;
import com.petsitter.application.service.notify.NotificationParams;
import com.petsitter.application.service.notify.NotificationService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/**
 * KYC 通知（SD-TRUST §7.2；SD-NOTIFY §13.5 T-1）：轉移交易內 {@link NotificationService#enqueue}（{@code MANDATORY}），回傳
 * notification id 供稽核 payload {@code notificationIds}。保母四種為 mandatory、類別 {@code ACCOUNT_AUTH}、無對象（平台通知）；
 * 飼主停權通知依偏好、類別 {@code ORDER_AFFAIR}、對象 = 該保母、無關聯訂單（PRD-014 CQ-20）。
 */
@Component
@RequiredArgsConstructor
public class KycNotifier {

    static final String KYC_LINK = "/sitter/kyc";
    static final String OWNER_LINK = "/owner/orders";

    private final NotificationService notificationService;

    @Transactional(propagation = Propagation.MANDATORY)
    public UUID approved(UUID sitterId) {
        return sitter(sitterId, "KYC_APPROVED", NotificationParams.empty());
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public UUID rejected(UUID sitterId, String rejectReason) {
        return sitter(sitterId, "KYC_REJECTED", NotificationParams.of("rejectReason", rejectReason));
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public UUID suspended(UUID sitterId, String suspendReason) {
        return sitter(sitterId, "SITTER_SUSPENDED", NotificationParams.of("suspendReason", suspendReason));
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public UUID unsuspended(UUID sitterId) {
        return sitter(sitterId, "SITTER_UNSUSPENDED", NotificationParams.empty());
    }

    /** {@code sitterName} 為 null → 內文以「您預約的保母」取代「保母 {顯示名稱}」（SD-TRUST CQ-4）。不含停權原因。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public UUID suspendedOwner(UUID ownerId, UUID sitterId, String sitterName) {
        return notificationService.enqueue(new NotificationCommand(ownerId, "OWNER", sitterId, "SITTER_SUSPENDED_OWNER",
                NotificationCategories.ORDER_AFFAIR, false, null, OWNER_LINK, NotificationParams.of("sitterName", sitterName)));
    }

    private UUID sitter(UUID sitterId, String type, NotificationParams params) {
        return notificationService.enqueue(new NotificationCommand(sitterId, "SITTER", null, type, NotificationCategories.ACCOUNT_AUTH,
                true, null, KYC_LINK, params));
    }
}
