package com.petsitter.application.service.trust;

import com.petsitter.application.exception.KycException;
import com.petsitter.application.port.SitterAccountQuery;
import com.petsitter.domain.model.trust.KycRecord;
import com.petsitter.domain.model.trust.KycStanding;
import com.petsitter.domain.model.trust.KycStatus;
import com.petsitter.domain.repository.trust.KycRecordRepository;
import com.petsitter.infrastructure.security.TokenContext;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * K5 T2 核准 / K6 T3 退件（SD-TRUST §4.2）。不收 {@code Idempotency-Key}，重送由狀態機回 409（BR-23）。
 * 401 → 403 → 404（紀錄不存在或保母 {@code isActiveSitter} 為否）→ 400（K6 原因）→ 交易：列鎖（409 ORDER_BUSY）→
 * 重驗「保母 PENDING_REVIEW 且 latest_record_id = recordId 且紀錄 PENDING」→ 否則 409 KYC_STATE_CONFLICT（無任何寫入）。
 */
@Service
public class KycReviewService {

    private final KycRecordRepository recordRepository;
    private final SitterAccountQuery sitterAccountQuery;
    private final KycStandingLock standingLock;
    private final KycAuditWriter auditWriter;
    private final KycNotifier notifier;
    private final KycSettings settings;
    private final KycClock clock;
    private final TransactionTemplate tx;

    @PersistenceContext
    private EntityManager entityManager;

    public KycReviewService(KycRecordRepository recordRepository, SitterAccountQuery sitterAccountQuery,
                            KycStandingLock standingLock, KycAuditWriter auditWriter, KycNotifier notifier,
                            KycSettings settings, KycClock clock, PlatformTransactionManager transactionManager) {
        this.recordRepository = recordRepository;
        this.sitterAccountQuery = sitterAccountQuery;
        this.standingLock = standingLock;
        this.auditWriter = auditWriter;
        this.notifier = notifier;
        this.settings = settings;
        this.clock = clock;
        this.tx = new TransactionTemplate(transactionManager);
    }

    public KycResponses.Reviewed approve(UUID recordId) {
        UUID adminId = TokenContext.getUserId();
        UUID sitterId = targetSitter(recordId);
        return tx.execute(s -> {
            Locked locked = lockAndRecheck(sitterId, recordId);
            KycRecord record = locked.record();
            OffsetDateTime now = clock.now();
            record.setStatus(KycRecord.APPROVED);
            record.setReviewedBy(adminId);
            record.setReviewedAt(now);
            locked.standing().setKycStatus(KycStatus.VERIFIED);
            UUID notificationId = notifier.approved(sitterId);
            auditWriter.write(new KycAuditWriter.Entry(sitterId, recordId, KycAuditWriter.APPROVED, adminId,
                    KycStatus.PENDING_REVIEW.name(), KycStatus.VERIFIED.name(), null, null,
                    Map.of("notificationIds", List.of(notificationId.toString())), now));
            return new KycResponses.Reviewed(sitterId, recordId, KycStatus.VERIFIED.name());
        });
    }

    public KycResponses.Reviewed reject(UUID recordId, JsonNode body) {
        UUID adminId = TokenContext.getUserId();
        UUID sitterId = targetSitter(recordId);
        String reason = KycReasonParser.parse(body, "rejectReason", settings.getRejectReasonMax());
        return tx.execute(s -> {
            Locked locked = lockAndRecheck(sitterId, recordId);
            KycRecord record = locked.record();
            OffsetDateTime now = clock.now();
            record.setStatus(KycRecord.REJECTED);
            record.setRejectReason(reason);
            record.setReviewedBy(adminId);
            record.setReviewedAt(now);
            locked.standing().setKycStatus(KycStatus.REJECTED);
            UUID notificationId = notifier.rejected(sitterId, reason);
            auditWriter.write(new KycAuditWriter.Entry(sitterId, recordId, KycAuditWriter.REJECTED, adminId,
                    KycStatus.PENDING_REVIEW.name(), KycStatus.REJECTED.name(), reason, null,
                    Map.of("notificationIds", List.of(notificationId.toString())), now));
            return new KycResponses.Reviewed(sitterId, recordId, KycStatus.REJECTED.name());
        });
    }

    /** 不加鎖讀紀錄取 sitterId；不存在或保母已註銷 / 無 SITTER profile → 404（CQ-13）。 */
    private UUID targetSitter(UUID recordId) {
        UUID sitterId = recordRepository.findById(recordId).map(KycRecord::getSitterId).orElseThrow(KycException::notFound);
        if (!sitterAccountQuery.isActiveSitter(sitterId)) {
            throw KycException.notFound();
        }
        return sitterId;
    }

    private record Locked(KycStanding standing, KycRecord record) {
    }

    private Locked lockAndRecheck(UUID sitterId, UUID recordId) {
        KycStanding standing = standingLock.lock(sitterId);
        if (standing.getAccountClosedAt() != null) {
            // 鎖前檢查到鎖內之間帳號被註銷（CQ-13：已註銷視同不存在）
            throw KycException.notFound();
        }
        KycRecord record = recordRepository.findById(recordId).orElseThrow(KycException::notFound);
        entityManager.refresh(record);
        boolean ok = standing.getKycStatus() == KycStatus.PENDING_REVIEW
                && Objects.equals(standing.getLatestRecordId(), recordId)
                && KycRecord.PENDING.equals(record.getStatus())
                && record.getSupersededAt() == null;
        if (!ok) {
            throw KycException.stateConflict(standing.getKycStatus());
        }
        return new Locked(standing, record);
    }
}
