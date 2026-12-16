package com.petsitter.application.service.notify;

import com.petsitter.application.exception.NotificationException;
import com.petsitter.application.exception.OrderException;
import com.petsitter.application.port.AccountQuery;
import com.petsitter.application.port.UserDisplayQuery;
import com.petsitter.application.port.transitional.TransitionalUserDisplayQuery;
import com.petsitter.application.service.EmailDeliveryResult;
import com.petsitter.application.service.EmailService;
import com.petsitter.application.service.order.OrderQueryService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * NC1 Email 投遞（SD-NOTIFY §4.3，BR-5、BR-6、BR-22、BR-23、D3–D6 / D8）。協調者無交易：搶單（CTE {@code FOR UPDATE OF n SKIP LOCKED}
 * + 租約欄位）與每列結果各是自動提交的短語句，Resend 呼叫期間不持有 DB 連線。結果以 {@code email_claim_token} 條件式 UPDATE 寫回
 * （0 列 = skipped）。重試 5 次指數退避；429 / 408 依 {@code Retry-After}（上限 1 小時），收到 429 本輪停止；409 與其他 4xx 直接
 * {@code FAILED}（CQ-16）。租約過期視為一次逾時（{@code LEASE_EXPIRED}，本輪不寄）。節流：同一執行者兩次呼叫間隔 ≥ {@code min-interval}。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class NotificationEmailDispatcher {

    public static final String JOB = "notifications/email-dispatch";
    private static final String TEST_SUFFIX = TransitionalUserDisplayQuery.TEST_EMAIL_SUFFIX;

    private final NamedParameterJdbcTemplate jdbc;
    private final EmailService emailService;
    private final NotificationEmailRenderer emailRenderer;
    private final AccountQuery accountQuery;
    private final UserDisplayQuery userDisplayQuery;
    private final OrderQueryService orderQueryService;
    private final NotifySettings settings;
    private final Clock clock;

    public record DispatchResult(String job, int processed, int skipped, int failed, OffsetDateTime startedAt,
                                 OffsetDateTime finishedAt) {
    }

    private record Claimed(UUID id, UUID userId, String title, String content, String linkPath, int attempts,
                           boolean leaseExpired) {
    }

    private static final class Run {
        final UUID token = UUID.randomUUID();
        /** 本輪已搶過的最後一筆 (created_at, id)：搶單依此遞增排序，下一批只取更後面的列 → 同輪不重搶，且不隨處理量增長（審查 I1）。 */
        OffsetDateTime cursorCreatedAt;
        UUID cursorId;
        final long deadline;
        long lastCallNanos;
        boolean hasCalled;
        int processed;
        int skipped;
        int failed;
        boolean stop;

        Run(long deadline) {
            this.deadline = deadline;
        }
    }

    public DispatchResult dispatch(UUID orderId, UUID recipientUserId) {
        checkScope(orderId, recipientUserId);
        OffsetDateTime started = now();
        Run run = new Run(System.nanoTime() + settings.getTimeBudget().toNanos());
        try {
            while (!run.stop) {
                // 每批搶單前檢查預算：不呼叫 Resend 的路徑（SUPPRESSED_TEST / SKIPPED_ACCOUNT_CLOSED / LEASE_EXPIRED）也受 50 秒限制
                if (System.nanoTime() >= run.deadline) {
                    break;
                }
                List<Claimed> batch = claim(run, orderId, recipientUserId);
                if (batch.isEmpty()) {
                    break;
                }
                processBatch(run, batch);
            }
        } finally {
            release(run.token);
        }
        return new DispatchResult(JOB, run.processed, run.skipped, run.failed, started, now());
    }

    /** 範圍檢查先於任何寫入；不符 → 404（BR-22、EX-17）。{@code orderId}：雙方皆須是測試帳號（G-15）。 */
    private void checkScope(UUID orderId, UUID recipientUserId) {
        if (recipientUserId != null && !userDisplayQuery.isTestAccount(recipientUserId)) {
            throw NotificationException.notFound();
        }
        if (orderId != null) {
            OrderQueryService.OrderParticipants p;
            try {
                p = orderQueryService.getParticipants(orderId);
            } catch (OrderException e) {
                throw NotificationException.notFound();
            }
            if (!userDisplayQuery.isTestAccount(p.ownerId()) || !userDisplayQuery.isTestAccount(p.sitterId())) {
                throw NotificationException.notFound();
            }
        }
    }

    private List<Claimed> claim(Run run, UUID orderId, UUID recipientUserId) {
        OffsetDateTime now = now();
        MapSqlParameterSource ps = new MapSqlParameterSource()
                .addValue("now", now)
                .addValue("until", now.plus(settings.getClaimLease()))
                .addValue("mine", run.token)
                .addValue("chunk", settings.getClaimChunk());
        StringBuilder where = new StringBuilder("""
                n.email_status = 'PENDING'
                  AND (n.email_next_attempt_at IS NULL OR n.email_next_attempt_at <= :now)
                  AND (n.email_claimed_until IS NULL OR n.email_claimed_until < :now)""");
        if (orderId != null) {
            where.append(" AND n.related_order_id = :orderId");
            ps.addValue("orderId", orderId);
        }
        if (recipientUserId != null) {
            where.append(" AND n.user_id = :uid");
            ps.addValue("uid", recipientUserId);
        }
        if (orderId == null && recipientUserId == null) {
            // 排程觸發：排除測試資料（子查詢判斷，不 JOIN 進主查詢，列鎖只落在 notifications；審查 I3）
            where.append("""
                     AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = n.user_id AND u.email LIKE :testPattern)
                     AND (n.related_order_id IS NULL OR NOT EXISTS (
                          SELECT 1 FROM orders o JOIN users x ON x.id = o.owner_id OR x.id = o.sitter_id
                          WHERE o.id = n.related_order_id AND x.email LIKE :testPattern))""");
            ps.addValue("testPattern", "%" + TEST_SUFFIX);
        }
        if (run.cursorId != null) {
            where.append(" AND (n.created_at, n.id) > (:cursorCreatedAt, :cursorId)");
            ps.addValue("cursorCreatedAt", run.cursorCreatedAt).addValue("cursorId", run.cursorId);
        }
        // 外層 SELECT 依 PostgreSQL 的 (created_at, id) 排序回傳，最後一列即為游標（不在 Java 端比 UUID：排序規則與 PG 不同）
        String sql = "WITH c AS (SELECT n.id, n.email_claim_token AS old_token FROM notifications n WHERE " + where
                + " ORDER BY n.created_at, n.id LIMIT :chunk FOR UPDATE OF n SKIP LOCKED), "
                + "u AS (UPDATE notifications t SET email_claim_token = :mine, email_claimed_until = :until FROM c WHERE t.id = c.id "
                + "RETURNING t.id, t.user_id, t.title, t.content, t.link_url, t.email_attempts, t.created_at, "
                + "(c.old_token IS NOT NULL) AS lease_expired) "
                + "SELECT * FROM u ORDER BY created_at, id";
        List<Map<String, Object>> rows = jdbc.queryForList(sql, ps);
        List<Claimed> out = new ArrayList<>();
        for (Map<String, Object> r : rows) {
            UUID id = (UUID) r.get("id");
            run.cursorCreatedAt = ((java.sql.Timestamp) r.get("created_at")).toInstant().atOffset(ZoneOffset.UTC);
            run.cursorId = id;
            out.add(new Claimed(id, (UUID) r.get("user_id"), (String) r.get("title"), (String) r.get("content"),
                    (String) r.get("link_url"), ((Number) r.get("email_attempts")).intValue(),
                    Boolean.TRUE.equals(r.get("lease_expired"))));
        }
        return out;
    }

    private void processBatch(Run run, List<Claimed> batch) {
        List<Claimed> sendable = new ArrayList<>();
        for (Claimed c : batch) {
            if (c.leaseExpired()) {
                // 租約過期 = 前一執行者崩潰或逾時：算一次逾時，本輪不寄（§3.2，審查 R2-I2）
                log.warn("notification email lease expired: id={}", c.id());
                writeRetryOrFail(run, c, c.attempts() + 1, now(), null, "LEASE_EXPIRED");
            } else {
                sendable.add(c);
            }
        }
        if (sendable.isEmpty()) {
            return;
        }
        Map<UUID, AccountQuery.AccountSummary> accounts = accountQuery.findSummaries(
                sendable.stream().map(Claimed::userId).collect(Collectors.toSet()));
        for (Claimed c : sendable) {
            if (run.stop) {
                return;
            }
            AccountQuery.AccountSummary a = accounts.get(c.userId());
            if (a == null || a.closed()) {
                writeTerminal(run, c, "SKIPPED_ACCOUNT_CLOSED", c.attempts(), true);
                continue;
            }
            if (a.email() == null || a.email().endsWith(TEST_SUFFIX)) {
                writeTerminal(run, c, "SUPPRESSED_TEST", c.attempts(), true);
                continue;
            }
            if (!budgetAllowsCall(run)) {
                run.stop = true;
                return;
            }
            throttle(run);
            NotificationEmailRenderer.Email email = emailRenderer.render(c.title(), c.content(), c.linkPath());
            EmailDeliveryResult r = emailService.deliver(a.email(), email.subject(), email.html(), c.id().toString());
            classify(run, c, r);
        }
    }

    private void classify(Run run, Claimed c, EmailDeliveryResult r) {
        int attempts = c.attempts() + 1;
        OffsetDateTime responseAt = now();
        if (r.failure() == EmailDeliveryResult.Failure.TIMEOUT) {
            writeRetryOrFail(run, c, attempts, responseAt, null, "TIMEOUT");
            return;
        }
        if (r.failure() == EmailDeliveryResult.Failure.NETWORK) {
            writeRetryOrFail(run, c, attempts, responseAt, null, "NETWORK");
            return;
        }
        int status = r.status();
        if (status >= 200 && status < 300) {
            writeTerminal(run, c, "SENT", attempts, true);
            return;
        }
        if (status == 429 || status == 408) {
            Duration retryAfter = parseRetryAfter(r.retryAfter(), responseAt);
            String error = retryAfter == null ? "HTTP " + status : "HTTP " + status + " retry-after=" + retryAfter.toSeconds();
            writeRetryOrFail(run, c, attempts, responseAt, retryAfter, error);
            if (status == 429 && settings.isStopOn429()) {
                // Resend 限流為帳號層級：本輪停止，其餘租約於 dispatch 結束時釋放（CQ-13、審查 I1）
                run.stop = true;
            }
            return;
        }
        if (status >= 400 && status < 500) {
            if (status == 409) {
                log.warn("notification email got HTTP 409, marked FAILED: id={}", c.id());
            }
            writeFailed(run, c, attempts, "HTTP " + status);
            return;
        }
        writeRetryOrFail(run, c, attempts, responseAt, null, "HTTP " + status);
    }

    /** 整數秒或 HTTP-date；缺漏、無法解析、負值 → null（改用指數退避）；上限 {@code retry-after-cap}（CQ-13）。 */
    Duration parseRetryAfter(String header, OffsetDateTime responseAt) {
        if (header == null || header.isBlank()) {
            return null;
        }
        String h = header.strip();
        Duration d;
        try {
            long seconds = Long.parseLong(h);
            d = Duration.ofSeconds(seconds);
        } catch (NumberFormatException e) {
            try {
                ZonedDateTime at = ZonedDateTime.parse(h, DateTimeFormatter.RFC_1123_DATE_TIME);
                d = Duration.between(responseAt.toInstant(), at.toInstant());
            } catch (RuntimeException ex) {
                return null;
            }
        }
        if (d.isNegative()) {
            return null;
        }
        return d.compareTo(settings.getRetryAfterCap()) > 0 ? settings.getRetryAfterCap() : d;
    }

    private void writeRetryOrFail(Run run, Claimed c, int attempts, OffsetDateTime responseAt, Duration retryAfter, String error) {
        if (attempts >= settings.getMaxAttempts()) {
            writeFailed(run, c, attempts, error);
            return;
        }
        Duration wait = retryAfter != null ? retryAfter : settings.getBackoffBase().multipliedBy(1L << attempts);
        int n = jdbc.update("""
                UPDATE notifications SET email_attempts = :attempts, email_next_attempt_at = :next, email_last_error = :error,
                       email_claim_token = NULL, email_claimed_until = NULL
                WHERE id = :id AND email_claim_token = :mine AND email_status = 'PENDING'""",
                new MapSqlParameterSource().addValue("attempts", attempts).addValue("next", responseAt.plus(wait))
                        .addValue("error", error).addValue("id", c.id()).addValue("mine", run.token));
        count(run, c, n, false);
    }

    private void writeFailed(Run run, Claimed c, int attempts, String error) {
        int n = jdbc.update("""
                UPDATE notifications SET email_status = 'FAILED', email_attempts = :attempts, email_next_attempt_at = NULL,
                       email_last_error = :error, email_claim_token = NULL, email_claimed_until = NULL
                WHERE id = :id AND email_claim_token = :mine AND email_status = 'PENDING'""",
                new MapSqlParameterSource().addValue("attempts", attempts).addValue("error", error).addValue("id", c.id())
                        .addValue("mine", run.token));
        count(run, c, n, false);
    }

    private void writeTerminal(Run run, Claimed c, String status, int attempts, boolean processed) {
        int n = jdbc.update("""
                UPDATE notifications SET email_status = :status, email_attempts = :attempts, email_next_attempt_at = NULL,
                       email_claim_token = NULL, email_claimed_until = NULL
                WHERE id = :id AND email_claim_token = :mine AND email_status = 'PENDING'""",
                new MapSqlParameterSource().addValue("status", status).addValue("attempts", attempts).addValue("id", c.id())
                        .addValue("mine", run.token));
        count(run, c, n, processed);
    }


    private static void count(Run run, Claimed c, int updated, boolean processed) {
        if (updated == 0) {
            // 租約過期被他人接手、或列已被 NC2 刪除
            log.warn("notification email result not written (claim lost): id={}", c.id());
            run.skipped++;
        } else if (processed) {
            run.processed++;
        } else {
            run.failed++;
        }
    }

    private boolean budgetAllowsCall(Run run) {
        long needed = settings.getRequestTimeout().plus(settings.getMinInterval()).toNanos();
        return run.deadline - System.nanoTime() >= needed;
    }

    private void throttle(Run run) {
        long interval = settings.getMinInterval().toNanos();
        if (run.hasCalled) {
            long wait = run.lastCallNanos + interval - System.nanoTime();
            if (wait > 0) {
                try {
                    Thread.sleep(Duration.ofNanos(wait));
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
        }
        run.lastCallNanos = System.nanoTime();
        run.hasCalled = true;
    }

    /** 釋放本輪仍持有的租約（預算用完、429 停止或例外）。 */
    private void release(UUID token) {
        jdbc.update("""
                UPDATE notifications SET email_claim_token = NULL, email_claimed_until = NULL
                WHERE email_claim_token = :mine AND email_status = 'PENDING'""", Map.of("mine", token));
    }

    private OffsetDateTime now() {
        return OffsetDateTime.now(clock).withOffsetSameInstant(ZoneOffset.UTC);
    }
}
