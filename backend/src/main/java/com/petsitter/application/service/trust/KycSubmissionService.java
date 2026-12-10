package com.petsitter.application.service.trust;

import com.petsitter.application.common.idempotency.IdempotencyClaim;
import com.petsitter.application.common.idempotency.IdempotencyContext;
import com.petsitter.application.common.idempotency.IdempotencyService;
import com.petsitter.application.exception.KycException;
import com.petsitter.application.exception.PersistenceErrorClassifier;
import com.petsitter.application.exception.StorageUnavailableException;
import com.petsitter.application.port.SitterAccountQuery;
import com.petsitter.application.port.SitterStandingQuery;
import com.petsitter.application.service.MediaStorageService;
import com.petsitter.domain.model.trust.KycRecord;
import com.petsitter.domain.model.trust.KycStanding;
import com.petsitter.domain.model.trust.KycStatus;
import com.petsitter.domain.repository.trust.KycRecordRepository;
import com.petsitter.infrastructure.security.TokenContext;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * K1 T1 提交（SD-TRUST §4.1）。判斷順序：G1 401 → G2 回放 → G3 403（以上在 filter / 攔截器 / {@code @PreAuthorize}）→
 * G4 404（{@code isActiveSitter}，不自動建立）→ G6 400（key、idCardFront、selfie）→ G7 認領 → 預檢 409（無鎖）→
 * 第 12 步 422（逐檔大小 → 格式）→ 交易外上傳（失敗 503）→ 交易：列鎖重驗 → 寫入 → 稽核 → 冪等 complete。
 * 交易失敗（409 / 500 / ORDER_BUSY）→ 交易外刪除兩物件（失敗交 KC2）。物件鍵含預先產生的 {@code recordId}，刪自己的物件永遠安全。
 */
@Slf4j
@Service
public class KycSubmissionService {

    public static final String ROUTE = "POST /api/sitter/kyc/submissions";
    static final String UNIQUE_OPEN_PENDING = "ux_kyc_records_open_pending";
    private static final Set<KycStatus> SUBMITTABLE = EnumSet.of(KycStatus.UNVERIFIED, KycStatus.REJECTED);

    private final SitterAccountQuery sitterAccountQuery;
    private final SitterStandingQuery sitterStandingQuery;
    private final IdempotencyService idempotencyService;
    private final KycFileInspector inspector;
    private final MediaStorageService storage;
    private final KycStandingLock standingLock;
    private final KycRecordRepository recordRepository;
    private final KycAuditWriter auditWriter;
    private final KycSettings settings;
    private final KycClock clock;
    private final TransactionTemplate tx;
    private final ExecutorService uploadExecutor = Executors.newVirtualThreadPerTaskExecutor();

    public KycSubmissionService(SitterAccountQuery sitterAccountQuery, SitterStandingQuery sitterStandingQuery,
                                IdempotencyService idempotencyService, KycFileInspector inspector, MediaStorageService storage,
                                KycStandingLock standingLock, KycRecordRepository recordRepository, KycAuditWriter auditWriter,
                                KycSettings settings, KycClock clock, PlatformTransactionManager transactionManager) {
        this.sitterAccountQuery = sitterAccountQuery;
        this.sitterStandingQuery = sitterStandingQuery;
        this.idempotencyService = idempotencyService;
        this.inspector = inspector;
        this.storage = storage;
        this.standingLock = standingLock;
        this.recordRepository = recordRepository;
        this.auditWriter = auditWriter;
        this.settings = settings;
        this.clock = clock;
        this.tx = new TransactionTemplate(transactionManager);
    }

    @PreDestroy
    void shutdown() {
        uploadExecutor.shutdownNow();
    }

    public KycResponses.Submitted submit(MultipartFile idCardFront, MultipartFile selfie) {
        UUID sitterId = TokenContext.getUserId();
        if (!sitterAccountQuery.isActiveSitter(sitterId)) {
            throw KycException.notFound();
        }
        IdempotencyContext ctx = idempotencyService.currentContext()
                .orElseThrow(() -> KycException.validation("Idempotency-Key"));
        if (idCardFront == null) {
            throw KycException.validation("idCardFront");
        }
        if (selfie == null) {
            throw KycException.validation("selfie");
        }
        IdempotencyClaim claim = idempotencyService.claim(ctx);
        // 預檢（無鎖；不允許 → 409，記錄回放、不上傳）
        KycStatus current = sitterStandingQuery.get(sitterId).kycStatus();
        if (!SUBMITTABLE.contains(current)) {
            throw KycException.stateConflict(current);
        }
        KycFileInspector.Inspected front = inspector.inspect("idCardFront", idCardFront);
        KycFileInspector.Inspected self = inspector.inspect("selfie", selfie);

        // 上傳前延長認領：兩檔上傳最長 2 × upload-timeout，之後的交易再保留 PROCESSING_LOCK 餘裕，
        // 讓 KC2（帶 sitterId 不設年齡門檻）的 hasActiveClaim 在本請求提交前一定為真，不會刪到進行中的物件
        idempotencyService.extendClaim(claim, settings.getUploadTimeout().multipliedBy(2).plus(IdempotencyService.PROCESSING_LOCK));
        UUID recordId = UUID.randomUUID();
        String frontKey = objectKey(sitterId, recordId, "id-card-front", front.format());
        String selfieKey = objectKey(sitterId, recordId, "selfie", self.format());
        List<String> uploaded = new ArrayList<>();
        try {
            upload(frontKey, front);
            uploaded.add(frontKey);
            upload(selfieKey, self);
            uploaded.add(selfieKey);
        } catch (RuntimeException e) {
            deleteQuietly(uploaded.isEmpty() ? List.of(frontKey) : List.of(frontKey, selfieKey));
            throw e instanceof StorageUnavailableException s ? s : new StorageUnavailableException("kyc upload failed", e);
        }
        try {
            return tx.execute(status -> applyInTx(sitterId, recordId, frontKey, selfieKey, front.format(), self.format(), claim));
        } catch (DataIntegrityViolationException e) {
            deleteQuietly(List.of(frontKey, selfieKey));
            PersistenceErrorClassifier.Classification c = PersistenceErrorClassifier.classify(e);
            if (c.kind() == PersistenceErrorClassifier.Kind.UNIQUE_VIOLATION && UNIQUE_OPEN_PENDING.equals(c.constraintName())) {
                throw KycException.stateConflict(sitterStandingQuery.get(sitterId).kycStatus());
            }
            throw e;
        } catch (RuntimeException e) {
            deleteQuietly(List.of(frontKey, selfieKey));
            throw e;
        }
    }

    private KycResponses.Submitted applyInTx(UUID sitterId, UUID recordId, String frontKey, String selfieKey,
                                             KycFileInspector.Format frontFormat, KycFileInspector.Format selfieFormat,
                                             IdempotencyClaim claim) {
        KycStanding standing = standingLock.lock(sitterId);
        KycStatus before = standing.getKycStatus();
        if (!SUBMITTABLE.contains(before)) {
            throw KycException.stateConflict(before);
        }
        OffsetDateTime now = clock.now();
        UUID previous = standing.getLatestRecordId();
        if (previous != null) {
            recordRepository.findById(previous).filter(r -> r.getSupersededAt() == null)
                    .ifPresent(r -> r.setSupersededAt(now));
            recordRepository.flush();
        }
        recordRepository.saveAndFlush(KycRecord.builder()
                .id(recordId)
                .sitterId(sitterId)
                .idCardFrontKey(frontKey)
                .selfieKey(selfieKey)
                .status(KycRecord.PENDING)
                .submittedAt(now)
                .frontFormat(frontFormat.name())
                .selfieFormat(selfieFormat.name())
                .build());
        standing.setKycStatus(KycStatus.PENDING_REVIEW);
        standing.setLatestRecordId(recordId);
        Map<String, Object> payload = new LinkedHashMap<>();
        if (previous != null) {
            payload.put("supersededRecordId", previous.toString());
        }
        payload.put("formats", Map.of("idCardFront", frontFormat.name(), "selfie", selfieFormat.name()));
        auditWriter.write(new KycAuditWriter.Entry(sitterId, recordId, KycAuditWriter.SUBMITTED, sitterId, before.name(),
                KycStatus.PENDING_REVIEW.name(), null, null, payload, now));
        KycResponses.Submitted resp = new KycResponses.Submitted(recordId, KycStatus.PENDING_REVIEW.name(), now);
        idempotencyService.complete(claim, 201, resp);
        return resp;
    }

    static String objectKey(UUID sitterId, UUID recordId, String part, KycFileInspector.Format format) {
        return "kyc/" + sitterId + "/" + recordId + "/" + part + "." + format.extension();
    }

    /** 每檔上傳逾時 {@code app.trust.kyc.upload-timeout}：逾時視為上傳失敗（503）。 */
    private void upload(String key, KycFileInspector.Inspected file) {
        Future<?> f = uploadExecutor.submit(() -> storage.uploadPrivateIfAbsent(key, file.bytes(), file.format().contentType()));
        try {
            f.get(settings.getUploadTimeout().toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            f.cancel(true);
            throw new StorageUnavailableException("kyc upload timeout", e);
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            if (cause instanceof StorageUnavailableException s) {
                throw s;
            }
            throw new StorageUnavailableException("kyc upload failed", cause);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new StorageUnavailableException("kyc upload interrupted", e);
        }
    }

    /** 交易外 best-effort 刪除；失敗只記 WARN（含物件鍵、不含網址），交 KC2。 */
    private void deleteQuietly(List<String> keys) {
        for (String key : keys) {
            try {
                storage.deleteObject(key);
            } catch (RuntimeException e) {
                log.warn("kyc object cleanup failed, left for KC2: {}", key);
            }
        }
    }
}
