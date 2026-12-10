package com.petsitter.application.service.trust;

import com.petsitter.application.common.idempotency.IdempotencyService;
import com.petsitter.application.exception.KycException;
import com.petsitter.application.port.UserDisplayQuery;
import com.petsitter.application.service.MediaStorageService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * KC2 KYC 孤兒物件清除（SD-TRUST §6.4、決策 10）。不開 DB 寫入交易。<b>判斷順序固定</b>：(1) 列出 {@code kyc/}（帶
 * {@code sitterId} 時 {@code kyc/{sitterId}/}）物件與建立時間 → (2) 排除建立時間晚於 now − 24 小時者（帶 {@code sitterId} 不設門檻）
 * → (3) 依物件鍵解析 sitterId，{@code IdempotencyService.hasActiveClaim(sitterId, K1)} 為真 → 該保母物件本輪全部略過 →
 * (4) 剩餘物件鍵以單一查詢比對 {@code kyc_records} 引用，未被引用者刪除。先查認領、後查引用：K1 的「寫入紀錄」與「認領完成」
 * 同交易提交，查認領時尚未提交 → 略過；已提交 → 之後的引用查詢一定看得到紀錄。
 */
@Slf4j
@Service
public class KycOrphanCleanupJob {

    public static final String JOB = "kyc-orphan-cleanup";

    private final MediaStorageService storage;
    private final IdempotencyService idempotencyService;
    private final UserDisplayQuery userDisplayQuery;
    private final JdbcTemplate jdbc;
    private final KycSettings settings;
    private final KycClock clock;

    public KycOrphanCleanupJob(MediaStorageService storage, IdempotencyService idempotencyService,
                               UserDisplayQuery userDisplayQuery, JdbcTemplate jdbc, KycSettings settings, KycClock clock) {
        this.storage = storage;
        this.idempotencyService = idempotencyService;
        this.userDisplayQuery = userDisplayQuery;
        this.jdbc = jdbc;
        this.settings = settings;
        this.clock = clock;
    }

    public KycResponses.CronResult run(UUID sitterId) {
        if (sitterId != null && !userDisplayQuery.isTestAccount(sitterId)) {
            throw KycException.notFound();
        }
        OffsetDateTime started = clock.now();
        long deadline = System.nanoTime() + settings.getCronTimeBudget().toNanos();
        // (1)
        List<MediaStorageService.StoredObject> objects = storage.listObjects(sitterId == null ? "kyc/" : "kyc/" + sitterId + "/");
        int skipped = 0;
        // (2)
        OffsetDateTime minCreated = started.minus(settings.getOrphanMinAge());
        Map<UUID, List<String>> bySitter = new LinkedHashMap<>();
        for (MediaStorageService.StoredObject o : objects) {
            if (sitterId == null && (o.createdAt() == null || o.createdAt().isAfter(minCreated))) {
                skipped++;
                continue;
            }
            UUID owner = parseSitter(o.key());
            if (owner == null) {
                skipped++;
                continue;
            }
            bySitter.computeIfAbsent(owner, k -> new ArrayList<>()).add(o.key());
        }
        // (3)
        List<String> remaining = new ArrayList<>();
        for (Map.Entry<UUID, List<String>> e : bySitter.entrySet()) {
            if (idempotencyService.hasActiveClaim(e.getKey(), KycSubmissionService.ROUTE)) {
                skipped += e.getValue().size();
            } else {
                remaining.addAll(e.getValue());
            }
        }
        // (4)
        Set<String> referenced = referenced(remaining);
        int processed = 0;
        int failed = 0;
        for (String key : remaining) {
            if (referenced.contains(key)) {
                skipped++;
                continue;
            }
            if (System.nanoTime() > deadline) {
                break;
            }
            try {
                storage.deleteObject(key);
                processed++;
            } catch (RuntimeException ex) {
                failed++;
                log.error("KC2 delete failed: {}", key);
            }
        }
        return new KycResponses.CronResult(JOB, processed, skipped, failed, started, clock.now());
    }

    private Set<String> referenced(List<String> keys) {
        Set<String> out = new HashSet<>();
        if (keys.isEmpty()) {
            return out;
        }
        String[] arr = keys.toArray(String[]::new);
        jdbc.query(con -> {
            var ps = con.prepareStatement("""
                    SELECT id_card_front_key AS k FROM kyc_records WHERE id_card_front_key = ANY(?)
                    UNION SELECT selfie_key AS k FROM kyc_records WHERE selfie_key = ANY(?)""");
            ps.setArray(1, con.createArrayOf("varchar", arr));
            ps.setArray(2, con.createArrayOf("varchar", arr));
            return ps;
        }, rs -> {
            out.add(rs.getString("k"));
        });
        return out;
    }

    /** {@code kyc/{sitterId}/...}；無法解析 → null（不刪）。 */
    static UUID parseSitter(String key) {
        String[] parts = key.split("/");
        if (parts.length < 3 || !"kyc".equals(parts[0])) {
            return null;
        }
        try {
            return UUID.fromString(parts[1]);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
