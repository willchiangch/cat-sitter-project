package com.petsitter.application.service.supply;

import com.petsitter.application.exception.SupplyException;
import com.petsitter.application.port.UserDisplayQuery;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * SC1 頭像孤兒清除（SD-SUPPLY §6.3 SC1、決策 D-12）：列出公開 bucket {@code avatars/}（帶 {@code sitterId} 時只列該前綴，須為測試帳號
 * 否則 404）→ 每頁以 {@code ux_spp_avatar_key} 批次反查（1 次 {@code = ANY} 查詢）→ 未被參照且超過寬限期 → 以 generation 前置條件刪除。
 * 單次最多刪 {@code avatar-orphan-max-deletes}、時間預算到即停（下次再續）。自動觸發不排除測試帳號；DB 查詢自動提交、不持有連線。
 */
@Slf4j
@Service
public class AvatarOrphanCleanupJob {

    public static final String JOB = "avatar-orphans";

    private final PublicObjectStorage publicStorage;
    private final JdbcTemplate jdbc;
    private final UserDisplayQuery userDisplayQuery;
    private final SupplySettings settings;
    private final Clock clock;

    public AvatarOrphanCleanupJob(PublicObjectStorage publicStorage, JdbcTemplate jdbc, UserDisplayQuery userDisplayQuery,
                                  SupplySettings settings, Clock clock) {
        this.publicStorage = publicStorage;
        this.jdbc = jdbc;
        this.userDisplayQuery = userDisplayQuery;
        this.settings = settings;
        this.clock = clock;
    }

    public record Result(String job, int processed, int skipped, int failed, OffsetDateTime startedAt, OffsetDateTime finishedAt) {
    }

    public Result run(UUID sitterId) {
        if (sitterId != null && !userDisplayQuery.isTestAccount(sitterId)) {
            throw SupplyException.notFound();
        }
        OffsetDateTime started = now();
        long deadline = System.nanoTime() + settings.getAvatarOrphanTimeBudget().toNanos();
        OffsetDateTime graceLimit = started.minus(settings.getAvatarOrphanGrace());
        String prefix = sitterId == null ? "avatars/" : "avatars/" + sitterId + "/";
        int processed = 0;
        int skipped = 0;
        int failed = 0;
        String token = null;
        outer:
        do {
            if (System.nanoTime() > deadline) {
                break;
            }
            PublicObjectStorage.ObjectPage page = publicStorage.list(prefix, token);
            Set<String> referenced = referenced(page.objects().stream().map(PublicObjectStorage.StoredObject::key).toList());
            for (PublicObjectStorage.StoredObject o : page.objects()) {
                if (System.nanoTime() > deadline || processed >= settings.getAvatarOrphanMaxDeletes()) {
                    break outer;
                }
                if (referenced.contains(o.key()) || o.createdAt() == null || o.createdAt().isAfter(graceLimit)) {
                    skipped++;
                    continue;
                }
                try {
                    if (publicStorage.delete(o.key(), o.generation())) {
                        processed++;
                    } else {
                        skipped++;
                    }
                } catch (RuntimeException e) {
                    failed++;
                    log.warn("SC1 avatar delete failed: {}", o.key());
                }
            }
            token = page.nextPageToken();
        } while (token != null);
        return new Result(JOB, processed, skipped, failed, started, now());
    }

    private Set<String> referenced(List<String> keys) {
        Set<String> out = new HashSet<>();
        if (keys.isEmpty()) {
            return out;
        }
        String[] arr = keys.toArray(String[]::new);
        jdbc.query(con -> {
            var ps = con.prepareStatement("SELECT avatar_object_key FROM sitter_public_profiles WHERE avatar_object_key = ANY(?)");
            ps.setArray(1, con.createArrayOf("varchar", arr));
            return ps;
        }, rs -> {
            out.add(rs.getString(1));
        });
        return out;
    }

    private OffsetDateTime now() {
        return OffsetDateTime.now(clock).withOffsetSameInstant(ZoneOffset.UTC);
    }
}
