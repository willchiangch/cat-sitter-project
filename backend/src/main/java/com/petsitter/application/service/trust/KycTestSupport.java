package com.petsitter.application.service.trust;

import com.petsitter.application.service.MediaStorageService;
import com.petsitter.domain.model.trust.KycStatus;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * SD-TRUST §2.5 測試支援（只給 test-data / cleanup，{@code TrustModuleBoundaryArchTest} 限呼叫者）。
 * <ul>
 *   <li>{@link #setStanding}：{@code sitter-setup} 的 {@code kycStatus} / {@code suspended}，寫 {@code kyc_standings}（不建紀錄、
 *       不寫稽核、不發通知，決策 13）</li>
 *   <li>{@link #purgeForUsers}：{@code cleanup-e2e-journeys} 硬刪測試帳號的 {@code kyc_audit_logs} → {@code kyc_standings} →
 *       {@code kyc_records}（原生 SQL 繞過 append-only Repository，Q-6），回傳物件鍵由呼叫端於 commit 後刪除</li>
 * </ul>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class KycTestSupport {

    public static final String DEFAULT_SUSPEND_REASON = "E2E 測試停權";

    private final NamedParameterJdbcTemplate jdbc;
    private final MediaStorageService storage;
    private final Clock clock;

    @Transactional(propagation = Propagation.REQUIRED)
    public void setStanding(UUID sitterId, KycStatus status, String suspendReason) {
        boolean suspended = status == KycStatus.SUSPENDED;
        OffsetDateTime now = OffsetDateTime.now(clock).withOffsetSameInstant(ZoneOffset.UTC);
        Map<String, Object> args = new java.util.HashMap<>();
        args.put("sitterId", sitterId);
        args.put("status", status.name());
        args.put("reason", suspended ? (suspendReason == null ? DEFAULT_SUSPEND_REASON : suspendReason) : null);
        args.put("at", suspended ? now : null);
        jdbc.update("""
                INSERT INTO kyc_standings (sitter_id, kyc_status, suspend_reason, suspended_at)
                VALUES (:sitterId, :status, :reason, CAST(:at AS timestamptz))
                ON CONFLICT (sitter_id) DO UPDATE
                   SET kyc_status = EXCLUDED.kyc_status, suspend_reason = EXCLUDED.suspend_reason,
                       suspended_at = EXCLUDED.suspended_at, suspended_by = NULL, updated_at = now()
                """, args);
    }

    /**
     * 測試帳號若被「非測試保母」的稽核列以 {@code operator_user_id} 引用（append-only，不改寫），該帳號跳過刪除並記 ERROR。
     * cleanup 先呼叫本方法，把回傳的帳號自整批清除範圍移除。
     */
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public Set<UUID> retainedByForeignAudit(Set<UUID> userIds) {
        if (userIds.isEmpty()) {
            return Set.of();
        }
        List<UUID> retained = jdbc.queryForList("""
                SELECT DISTINCT a.operator_user_id FROM kyc_audit_logs a
                 WHERE a.operator_user_id IN (:ids) AND a.sitter_id NOT IN (:ids)
                """, Map.of("ids", userIds), UUID.class);
        for (UUID id : retained) {
            log.error("cleanup-e2e-journeys: test account referenced by non-test kyc_audit_logs, skipped userId={}", id);
        }
        return new HashSet<>(retained);
    }

    /**
     * (1) 收集物件鍵（含已刪除標記者，以 GCS 實況為準）→ (2) 非測試保母列上指向測試帳號的 {@code reviewed_by} /
     * {@code suspended_by} 設 NULL → 硬刪稽核 → 認證狀態 → 紀錄。須在 {@code profiles} / {@code users} 刪除之前呼叫。
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public List<String> purgeForUsers(Set<UUID> userIds) {
        if (userIds.isEmpty()) {
            return List.of();
        }
        Map<String, Object> ids = Map.of("ids", userIds);
        List<String> keys = new ArrayList<>();
        jdbc.query("SELECT id_card_front_key, selfie_key FROM kyc_records WHERE sitter_id IN (:ids)", ids, rs -> {
            keys.add(rs.getString(1));
            keys.add(rs.getString(2));
        });
        jdbc.update("UPDATE kyc_records SET reviewed_by = NULL WHERE reviewed_by IN (:ids) AND sitter_id NOT IN (:ids)", ids);
        jdbc.update("UPDATE kyc_standings SET suspended_by = NULL WHERE suspended_by IN (:ids) AND sitter_id NOT IN (:ids)", ids);
        jdbc.update("UPDATE kyc_standings SET latest_record_id = NULL WHERE sitter_id IN (:ids)", ids);
        jdbc.update("DELETE FROM kyc_audit_logs WHERE sitter_id IN (:ids)", ids);
        jdbc.update("DELETE FROM kyc_standings WHERE sitter_id IN (:ids)", ids);
        jdbc.update("DELETE FROM kyc_records WHERE sitter_id IN (:ids)", ids);
        return keys.stream().filter(Objects::nonNull).distinct().toList();
    }

    /** (3) commit 後交易外：刪 {@link #purgeForUsers} 回傳的物件，再以 {@code kyc/{sitterId}/} 前綴 list 補刪孤兒；失敗只記 log。 */
    public void deleteObjects(List<String> keys, Set<UUID> sitterIds) {
        Set<String> all = new java.util.LinkedHashSet<>(keys);
        for (UUID id : sitterIds) {
            try {
                storage.listObjects("kyc/" + id + "/").forEach(o -> all.add(o.key()));
            } catch (RuntimeException e) {
                log.warn("cleanup-e2e-journeys: list kyc prefix failed for {}", id);
            }
        }
        for (String key : all) {
            try {
                storage.deleteObject(key);
            } catch (RuntimeException e) {
                log.warn("cleanup-e2e-journeys: delete kyc object failed: {}", key);
            }
        }
    }
}
