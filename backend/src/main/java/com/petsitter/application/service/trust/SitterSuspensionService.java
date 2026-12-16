package com.petsitter.application.service.trust;

import com.petsitter.application.exception.KycException;
import com.petsitter.application.port.SitterAccountQuery;
import com.petsitter.application.service.notify.SitterPublicNames;
import com.petsitter.application.service.order.OrderQueryService;
import com.petsitter.domain.model.trust.KycStanding;
import com.petsitter.domain.model.trust.KycStatus;
import com.petsitter.infrastructure.security.TokenContext;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * K7 T4 停權 / K8 T5 解除停權（SD-TRUST §4.3）。401 → 403 → 404（{@code isActiveSitter}）→ 400（原因）→ 交易：列鎖 →
 * 重驗（VERIFIED / SUSPENDED，不要求有紀錄）→ 409 KYC_STATE_CONFLICT。T4 通知保母 + 每位未結束訂單飼主一則（同交易，任一
 * enqueue 失敗整筆回滾 500，EX-19）；T5 只通知保母，解除原因只進稽核（BR-6）。兩者都不改寫 SD-SUPPLY 的公開 / 隱藏（BR-4）。
 */
@Service
public class SitterSuspensionService {

    private final SitterAccountQuery sitterAccountQuery;
    private final KycStandingLock standingLock;
    private final OrderQueryService orderQueryService;
    private final SitterPublicNames sitterPublicNames;
    private final KycNotifier notifier;
    private final KycAuditWriter auditWriter;
    private final KycSettings settings;
    private final KycClock clock;
    private final TransactionTemplate tx;

    public SitterSuspensionService(SitterAccountQuery sitterAccountQuery, KycStandingLock standingLock,
                                   OrderQueryService orderQueryService, SitterPublicNames sitterPublicNames,
                                   KycNotifier notifier, KycAuditWriter auditWriter, KycSettings settings, KycClock clock,
                                   PlatformTransactionManager transactionManager) {
        this.sitterAccountQuery = sitterAccountQuery;
        this.standingLock = standingLock;
        this.orderQueryService = orderQueryService;
        this.sitterPublicNames = sitterPublicNames;
        this.notifier = notifier;
        this.auditWriter = auditWriter;
        this.settings = settings;
        this.clock = clock;
        this.tx = new TransactionTemplate(transactionManager);
    }

    public KycResponses.StandingChanged suspend(UUID sitterId, JsonNode body) {
        UUID adminId = TokenContext.getUserId();
        if (!sitterAccountQuery.isActiveSitter(sitterId)) {
            throw KycException.notFound();
        }
        String reason = KycReasonParser.parse(body, "suspendReason", settings.getSuspendReasonMax());
        return tx.execute(s -> {
            KycStanding standing = standingLock.lock(sitterId);
            if (standing.getAccountClosedAt() != null) {
                throw KycException.notFound(); // 鎖前檢查到鎖內之間被註銷（CQ-13）
            }
            if (standing.getKycStatus() != KycStatus.VERIFIED) {
                throw KycException.stateConflict(standing.getKycStatus());
            }
            OffsetDateTime now = clock.now();
            standing.setKycStatus(KycStatus.SUSPENDED);
            standing.setSuspendReason(reason);
            standing.setSuspendedAt(now);
            standing.setSuspendedBy(adminId);
            List<String> notificationIds = new ArrayList<>();
            notificationIds.add(notifier.suspended(sitterId, reason).toString());
            Set<UUID> owners = orderQueryService.findOwnerIdsWithUnfinishedOrders(sitterId);
            if (!owners.isEmpty()) {
                String sitterName = sitterPublicNames.of(sitterId); // 只用公開名稱；null → 範本「您預約的保母」（使用者 2026-12-16 決定）
                for (UUID owner : owners) {
                    notificationIds.add(notifier.suspendedOwner(owner, sitterId, sitterName).toString());
                }
            }
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("notificationIds", notificationIds);
            payload.put("ownerRecipientCount", owners.size());
            auditWriter.write(new KycAuditWriter.Entry(sitterId, standing.getLatestRecordId(), KycAuditWriter.SUSPENDED,
                    adminId, KycStatus.VERIFIED.name(), KycStatus.SUSPENDED.name(), reason, null, payload, now));
            return new KycResponses.StandingChanged(sitterId, KycStatus.SUSPENDED.name());
        });
    }

    public KycResponses.StandingChanged unsuspend(UUID sitterId, JsonNode body) {
        UUID adminId = TokenContext.getUserId();
        if (!sitterAccountQuery.isActiveSitter(sitterId)) {
            throw KycException.notFound();
        }
        String reason = KycReasonParser.parse(body, "unsuspendReason", settings.getUnsuspendReasonMax());
        return tx.execute(s -> {
            KycStanding standing = standingLock.lock(sitterId);
            if (standing.getAccountClosedAt() != null) {
                throw KycException.notFound(); // 鎖前檢查到鎖內之間被註銷（CQ-13）
            }
            if (standing.getKycStatus() != KycStatus.SUSPENDED) {
                throw KycException.stateConflict(standing.getKycStatus());
            }
            OffsetDateTime now = clock.now();
            standing.setKycStatus(KycStatus.VERIFIED);
            standing.clearSuspension();
            UUID notificationId = notifier.unsuspended(sitterId);
            auditWriter.write(new KycAuditWriter.Entry(sitterId, standing.getLatestRecordId(), KycAuditWriter.UNSUSPENDED,
                    adminId, KycStatus.SUSPENDED.name(), KycStatus.VERIFIED.name(), reason, null,
                    Map.of("notificationIds", List.of(notificationId.toString())), now));
            return new KycResponses.StandingChanged(sitterId, KycStatus.VERIFIED.name());
        });
    }
}
