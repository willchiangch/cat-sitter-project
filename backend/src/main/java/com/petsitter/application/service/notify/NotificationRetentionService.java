package com.petsitter.application.service.notify;

import com.petsitter.application.exception.NotificationException;
import com.petsitter.application.port.UserDisplayQuery;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;

/**
 * NC2 保留期限清理（SD-NOTIFY §4.5，BR-16）：{@code cutoff = now − retention-days}；協調者無交易，每批 {@code cleanup.batch-size}
 * 列各一個短交易，直到 0 列或時間預算用完。不論已讀與 Email 狀態。可選 {@code recipientUserId}（CQ-14）：只刪該測試帳號的通知；
 * 非測試帳號（含不存在）→ 404、不刪任何資料。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class NotificationRetentionService {

    public static final String JOB = "notifications/cleanup";

    private final NamedParameterJdbcTemplate jdbc;
    private final PlatformTransactionManager transactionManager;
    private final UserDisplayQuery userDisplayQuery;
    private final NotifySettings settings;
    private final Clock clock;

    public NotificationEmailDispatcher.DispatchResult cleanup(UUID recipientUserId) {
        if (recipientUserId != null && !userDisplayQuery.isTestAccount(recipientUserId)) {
            throw NotificationException.notFound();
        }
        OffsetDateTime started = now();
        OffsetDateTime cutoff = started.minusDays(settings.getRetentionDays());
        long deadline = System.nanoTime() + settings.getTimeBudget().toNanos();
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        String sql = "DELETE FROM notifications WHERE id IN (SELECT id FROM notifications WHERE created_at <= :cutoff"
                + (recipientUserId == null ? "" : " AND user_id = :uid")
                + " ORDER BY created_at LIMIT :limit)";
        MapSqlParameterSource ps = new MapSqlParameterSource().addValue("cutoff", cutoff)
                .addValue("limit", settings.getCleanupBatchSize()).addValue("uid", recipientUserId);
        int total = 0;
        while (System.nanoTime() < deadline) {
            Integer deleted = tx.execute(s -> jdbc.update(sql, ps));
            if (deleted == null || deleted == 0) {
                break;
            }
            total += deleted;
        }
        log.info("notification retention cleanup deleted {} rows (scoped={})", total, recipientUserId != null);
        return new NotificationEmailDispatcher.DispatchResult(JOB, total, 0, 0, started, now());
    }

    private OffsetDateTime now() {
        return OffsetDateTime.now(clock).withOffsetSameInstant(ZoneOffset.UTC);
    }
}
