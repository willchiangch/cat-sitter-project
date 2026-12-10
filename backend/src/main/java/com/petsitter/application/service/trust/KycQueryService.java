package com.petsitter.application.service.trust;

import com.petsitter.application.common.validation.PageParams;
import com.petsitter.application.exception.KycException;
import com.petsitter.application.exception.StorageUnavailableException;
import com.petsitter.application.port.AccountQuery;
import com.petsitter.application.port.SitterAccountQuery;
import com.petsitter.application.service.MediaStorageService;
import com.petsitter.domain.model.trust.KycRecord;
import com.petsitter.domain.model.trust.KycStanding;
import com.petsitter.domain.model.trust.KycStatus;
import com.petsitter.domain.repository.trust.KycRecordRepository;
import com.petsitter.domain.repository.trust.KycStandingRepository;
import com.petsitter.infrastructure.security.TokenContext;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * K2 / K9 / K3 / K4 讀取（SD-TRUST §6.3）。唯讀、不取鎖；簽名網址在交易外產生（300 秒，每次即時簽名、不快取，決策 15），
 * 任一張失敗 → 503、整筆不回網址。只回最新一筆紀錄（BR-18），不含被取代的舊紀錄、不含解除停權原因（BR-6）。
 */
@Slf4j
@Service
public class KycQueryService {

    static final String OCTET_STREAM = "application/octet-stream";

    private final SitterAccountQuery sitterAccountQuery;
    private final AccountQuery accountQuery;
    private final KycStandingRepository standingRepository;
    private final KycRecordRepository recordRepository;
    private final MediaStorageService storage;
    private final KycSettings settings;
    private final KycClock clock;
    private final NamedParameterJdbcTemplate jdbc;
    private final TransactionTemplate readTx;

    public KycQueryService(SitterAccountQuery sitterAccountQuery, AccountQuery accountQuery,
                           KycStandingRepository standingRepository, KycRecordRepository recordRepository,
                           MediaStorageService storage, KycSettings settings, KycClock clock, NamedParameterJdbcTemplate jdbc,
                           PlatformTransactionManager transactionManager) {
        this.sitterAccountQuery = sitterAccountQuery;
        this.accountQuery = accountQuery;
        this.standingRepository = standingRepository;
        this.recordRepository = recordRepository;
        this.storage = storage;
        this.settings = settings;
        this.clock = clock;
        this.jdbc = jdbc;
        this.readTx = new TransactionTemplate(transactionManager);
        this.readTx.setReadOnly(true);
    }

    private record Snapshot(KycStanding standing, KycRecord latest) {

        KycStatus status() {
            return standing == null ? KycStatus.UNVERIFIED : standing.getKycStatus();
        }

        String suspendReason() {
            return standing != null && standing.getKycStatus() == KycStatus.SUSPENDED ? standing.getSuspendReason() : null;
        }
    }

    private Snapshot load(UUID sitterId) {
        return readTx.execute(s -> {
            KycStanding standing = standingRepository.findBySitterId(sitterId).orElse(null);
            KycRecord latest = standing == null || standing.getLatestRecordId() == null ? null
                    : recordRepository.findById(standing.getLatestRecordId()).orElse(null);
            return new Snapshot(standing, latest);
        });
    }

    /** K2 {@code GET /api/sitter/kyc/me}。 */
    public KycResponses.Me me() {
        UUID sitterId = TokenContext.getUserId();
        if (!sitterAccountQuery.isActiveSitter(sitterId)) {
            throw KycException.notFound();
        }
        Snapshot snap = load(sitterId);
        return new KycResponses.Me(snap.status().name(), snap.suspendReason(), latestRecord(snap.latest(), false));
    }

    /** K9 {@code GET /api/sitter/kyc/summary}：不呼叫 GCS，GCS 故障時仍 200。 */
    public KycResponses.Summary summary() {
        UUID sitterId = TokenContext.getUserId();
        if (!sitterAccountQuery.isActiveSitter(sitterId)) {
            throw KycException.notFound();
        }
        Snapshot snap = load(sitterId);
        String rejectReason = snap.latest() != null && KycRecord.REJECTED.equals(snap.latest().getStatus())
                ? snap.latest().getRejectReason() : null;
        return new KycResponses.Summary(snap.status().name(), rejectReason, snap.suspendReason());
    }

    /** K3 {@code GET /api/admin/kyc/pending}：固定 3 次查詢（紀錄、計數、帳號）。 */
    public KycResponses.PendingPage pending(Integer page, Integer size) {
        PageParams params = PageParams.of(page, size);
        Map<String, Object> args = Map.of("limit", params.size(), "offset", (long) params.page() * params.size());
        String from = """
                FROM kyc_records r
                JOIN kyc_standings s ON s.sitter_id = r.sitter_id AND s.latest_record_id = r.id
                WHERE r.status = 'PENDING' AND s.kyc_status = 'PENDING_REVIEW' AND s.account_closed_at IS NULL
                """;
        record Row(UUID recordId, UUID sitterId, OffsetDateTime submittedAt) {
        }
        List<Row> rows = readTx.execute(s -> jdbc.query("SELECT r.id, r.sitter_id, r.submitted_at " + from
                        + " ORDER BY r.submitted_at ASC, r.id ASC LIMIT :limit OFFSET :offset", args,
                (rs, i) -> new Row(rs.getObject("id", UUID.class), rs.getObject("sitter_id", UUID.class),
                        rs.getObject("submitted_at", OffsetDateTime.class))));
        Long total = readTx.execute(s -> jdbc.queryForObject("SELECT count(*) " + from, Map.of(), Long.class));
        Set<UUID> sitterIds = new LinkedHashSet<>();
        rows.forEach(r -> sitterIds.add(r.sitterId()));
        Map<UUID, AccountQuery.AccountSummary> accounts = accountQuery.findSummaries(sitterIds);
        List<KycResponses.PendingItem> content = new ArrayList<>();
        for (Row r : rows) {
            AccountQuery.AccountSummary a = accounts.get(r.sitterId());
            if (a != null && a.closed()) {
                // §2.3.2 不變式被破壞（account_closed_at 未同步）：照常輸出，提示執行 §5.1.1 重新同步
                log.error("kyc invariant broken: closed account listed in K3 (account_closed_at is null), sitterId={}", r.sitterId());
            }
            content.add(new KycResponses.PendingItem(r.recordId(), r.sitterId(), a == null ? null : a.email(),
                    a == null ? null : a.fullName(), r.submittedAt()));
        }
        return new KycResponses.PendingPage(content, params.page(), params.size(), total == null ? 0 : total);
    }

    /** K4 {@code GET /api/admin/kyc/sitters/{sitterId}}。 */
    public KycResponses.SitterDetail sitterDetail(UUID sitterId) {
        if (!sitterAccountQuery.isActiveSitter(sitterId)) {
            throw KycException.notFound();
        }
        Snapshot snap = load(sitterId);
        AccountQuery.AccountSummary account = accountQuery.findSummaries(Set.of(sitterId)).get(sitterId);
        OffsetDateTime suspendedAt = snap.status() == KycStatus.SUSPENDED ? snap.standing().getSuspendedAt() : null;
        return new KycResponses.SitterDetail(sitterId, account == null ? null : account.email(),
                account == null ? null : account.fullName(), snap.status().name(), snap.suspendReason(), suspendedAt,
                latestRecord(snap.latest(), true));
    }

    /** 簽名在交易外；{@code files_deleted_at} 有值時不輸出 {@code files}。 */
    private KycResponses.LatestRecord latestRecord(KycRecord r, boolean admin) {
        if (r == null) {
            return null;
        }
        KycResponses.Files files = null;
        OffsetDateTime expiresAt = null;
        if (r.getFilesDeletedAt() == null) {
            OffsetDateTime signedAt = clock.now();
            files = new KycResponses.Files(sign(r.getIdCardFrontKey(), r.getFrontFormat()),
                    sign(r.getSelfieKey(), r.getSelfieFormat()));
            expiresAt = signedAt.plus(settings.getSignedUrlTtl());
        }
        String rejectReason = KycRecord.REJECTED.equals(r.getStatus()) ? r.getRejectReason() : null;
        return new KycResponses.LatestRecord(r.getId(), r.getStatus(), r.getSubmittedAt(), rejectReason, files, expiresAt,
                admin ? r.getReviewedAt() : null, admin ? r.getReviewedBy() : null);
    }

    /** 正常物件：判定格式 + inline；格式未知的舊資料：octet-stream + attachment（§5.2、決策 19）。 */
    private KycResponses.SignedFile sign(String key, String format) {
        String contentType = Optional.ofNullable(format).map(f -> KycFileInspector.Format.valueOf(f).contentType())
                .orElse(OCTET_STREAM);
        MediaStorageService.Disposition disposition = format == null ? MediaStorageService.Disposition.ATTACHMENT
                : MediaStorageService.Disposition.INLINE;
        try {
            return new KycResponses.SignedFile(storage.generateSignedUrl(key, settings.getSignedUrlTtl(), contentType,
                    disposition), contentType);
        } catch (StorageUnavailableException e) {
            throw e;
        } catch (RuntimeException e) {
            throw new StorageUnavailableException("kyc sign url failed", e);
        }
    }
}
