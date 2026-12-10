package com.petsitter.application.service.trust;

import com.petsitter.application.exception.KycException;
import com.petsitter.application.port.UserDisplayQuery;
import com.petsitter.application.service.MediaStorageService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * KC1 證件實體檔刪除（SD-TRUST §4.4、§6.4；AC-3.6 / 3.7）。候選（唯讀）：{@code files_deleted_at IS NULL} 且
 * （{@code superseded_at <= now − 30 天} 或保母 {@code account_closed_at IS NOT NULL}）；兩者皆成立記 {@code ACCOUNT_CLOSED}。
 * 協調者不開交易：先刪 GCS（不存在視為成功；仍被其他未刪紀錄引用的舊物件鍵略過），兩物件都成功才開短交易
 * {@code FOR UPDATE SKIP LOCKED} 重驗並寫標記 + 稽核（SYSTEM）。無 {@code sitterId}（Cloud Scheduler）時排除測試帳號。
 */
@Slf4j
@Service
public class KycFileRetentionJob {

    public static final String JOB = "kyc-file-retention";
    static final String ACCOUNT_CLOSED = "ACCOUNT_CLOSED";
    static final String SUPERSEDED_EXPIRED = "SUPERSEDED_EXPIRED";

    private final NamedParameterJdbcTemplate jdbc;
    private final MediaStorageService storage;
    private final KycAuditWriter auditWriter;
    private final UserDisplayQuery userDisplayQuery;
    private final KycSettings settings;
    private final KycClock clock;
    private final TransactionTemplate tx;

    public KycFileRetentionJob(NamedParameterJdbcTemplate jdbc, MediaStorageService storage, KycAuditWriter auditWriter,
                               UserDisplayQuery userDisplayQuery, KycSettings settings, KycClock clock,
                               PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.storage = storage;
        this.auditWriter = auditWriter;
        this.userDisplayQuery = userDisplayQuery;
        this.settings = settings;
        this.clock = clock;
        this.tx = new TransactionTemplate(transactionManager);
    }

    private record Candidate(UUID recordId, UUID sitterId, String frontKey, String selfieKey) {
    }

    public KycResponses.CronResult run(UUID sitterId) {
        if (sitterId != null && !userDisplayQuery.isTestAccount(sitterId)) {
            throw KycException.notFound();
        }
        OffsetDateTime started = clock.now();
        long deadline = System.nanoTime() + settings.getCronTimeBudget().toNanos();
        OffsetDateTime cutoff = started.minus(settings.getSupersededFileRetention());
        MapSqlParameterSource args = new MapSqlParameterSource()
                .addValue("cutoff", cutoff)
                .addValue("sitterId", sitterId, java.sql.Types.OTHER)
                .addValue("limit", settings.getCronBatchSize());
        List<Candidate> candidates = jdbc.query("""
                SELECT r.id, r.sitter_id, r.id_card_front_key, r.selfie_key
                  FROM kyc_records r
                  JOIN users u ON u.id = r.sitter_id
                  LEFT JOIN kyc_standings s ON s.sitter_id = r.sitter_id
                 WHERE r.files_deleted_at IS NULL
                   AND ((r.superseded_at IS NOT NULL AND r.superseded_at <= :cutoff) OR s.account_closed_at IS NOT NULL)
                   AND (CAST(:sitterId AS uuid) IS NULL OR r.sitter_id = CAST(:sitterId AS uuid))
                   AND (CAST(:sitterId AS uuid) IS NOT NULL OR u.email NOT LIKE '%@e2e-journey.test')
                 ORDER BY coalesce(r.superseded_at, s.account_closed_at), r.id
                 LIMIT :limit
                """, args, (rs, i) -> new Candidate(rs.getObject("id", UUID.class), rs.getObject("sitter_id", UUID.class),
                rs.getString("id_card_front_key"), rs.getString("selfie_key")));
        int processed = 0;
        int skipped = 0;
        int failed = 0;
        List<UUID> failedIds = new ArrayList<>();
        for (Candidate c : candidates) {
            if (System.nanoTime() > deadline) {
                break;
            }
            try {
                boolean sharedRetained = false;
                boolean deleteFailed = false;
                for (String key : new String[]{c.frontKey(), c.selfieKey()}) {
                    if (referencedElsewhere(key, c.recordId())) {
                        sharedRetained = true;
                        continue;
                    }
                    try {
                        storage.deleteObject(key);
                    } catch (RuntimeException e) {
                        deleteFailed = true;
                        break;
                    }
                }
                if (deleteFailed) {
                    failed++;
                    failedIds.add(c.recordId());
                    continue;
                }
                boolean retained = sharedRetained;
                Boolean marked = tx.execute(s -> mark(c, cutoff, retained));
                if (Boolean.TRUE.equals(marked)) {
                    processed++;
                } else {
                    skipped++;
                }
            } catch (RuntimeException e) {
                failed++;
                failedIds.add(c.recordId());
                log.error("KC1 record failed, recordId={}", c.recordId(), e);
            }
        }
        if (failed > 0) {
            log.error("KC1 kyc-file-retention failed records (will retry next run): {}", failedIds);
        }
        return new KycResponses.CronResult(JOB, processed, skipped, failed, started, clock.now());
    }

    /** 舊程式固定鍵（重提覆寫）可能被多筆紀錄共用：其他未刪紀錄仍引用 → 不刪該物件（§5.1.1）。 */
    private boolean referencedElsewhere(String key, UUID recordId) {
        Integer n = jdbc.queryForObject("""
                SELECT count(*) FROM kyc_records
                 WHERE id <> :id AND files_deleted_at IS NULL AND (id_card_front_key = :key OR selfie_key = :key)
                """, Map.of("id", recordId, "key", key), Integer.class);
        return n != null && n > 0;
    }

    /** 短交易：鎖紀錄列（SKIP LOCKED，鎖不到 → skipped）、重驗條件後寫標記與稽核。 */
    private boolean mark(Candidate c, OffsetDateTime cutoff, boolean sharedRetained) {
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT r.files_deleted_at, r.superseded_at, s.account_closed_at
                  FROM kyc_records r LEFT JOIN kyc_standings s ON s.sitter_id = r.sitter_id
                 WHERE r.id = :id FOR UPDATE OF r SKIP LOCKED
                """, Map.of("id", c.recordId()));
        if (rows.isEmpty()) {
            return false;
        }
        Map<String, Object> row = rows.get(0);
        if (row.get("files_deleted_at") != null) {
            return false;
        }
        boolean closed = row.get("account_closed_at") != null;
        OffsetDateTime superseded = toOffset(row.get("superseded_at"));
        boolean expired = superseded != null && !superseded.isAfter(cutoff);
        if (!closed && !expired) {
            return false;
        }
        OffsetDateTime now = clock.now();
        jdbc.update("UPDATE kyc_records SET files_deleted_at = :now, updated_at = :now WHERE id = :id",
                Map.of("now", now, "id", c.recordId()));
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("objectKeys", List.of(c.frontKey(), c.selfieKey()));
        payload.put("sharedObjectRetained", sharedRetained);
        auditWriter.write(new KycAuditWriter.Entry(c.sitterId(), c.recordId(), KycAuditWriter.FILES_DELETED, null, null,
                null, null, closed ? ACCOUNT_CLOSED : SUPERSEDED_EXPIRED, payload, now));
        return true;
    }

    private static OffsetDateTime toOffset(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof OffsetDateTime o) {
            return o;
        }
        if (v instanceof java.sql.Timestamp t) {
            return t.toInstant().atOffset(java.time.ZoneOffset.UTC);
        }
        throw new IllegalStateException("unexpected timestamp type " + v.getClass());
    }
}
