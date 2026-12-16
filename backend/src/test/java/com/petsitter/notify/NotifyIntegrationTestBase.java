package com.petsitter.notify;

import com.petsitter.application.service.notify.NotifySettings;
import com.petsitter.trust.TrustIntegrationTestBase;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * SD-NOTIFY 整合測試共用：真 JWT filter chain、Testcontainers、{@code FakeResendGateway}（{@link #RESEND}）、可調 {@link NotifySettings}
 * （每個測試後還原）。預設把節流間隔調成 0，節流本身由 {@code NotificationThrottleIntegrationTest} 驗證。
 */
public abstract class NotifyIntegrationTestBase extends TrustIntegrationTestBase {

    @Autowired
    protected NotifySettings settings;

    private Duration minInterval;
    private Duration timeBudget;
    private Duration requestTimeout;
    private Duration claimLease;
    private int claimChunk;
    private boolean stopOn429;

    @BeforeEach
    void notifySettingsSnapshot() {
        minInterval = settings.getMinInterval();
        timeBudget = settings.getTimeBudget();
        requestTimeout = settings.getRequestTimeout();
        claimLease = settings.getClaimLease();
        claimChunk = settings.getClaimChunk();
        stopOn429 = settings.isStopOn429();
        settings.setMinInterval(Duration.ZERO);
    }

    @AfterEach
    void notifySettingsRestore() {
        settings.setMinInterval(minInterval);
        settings.setTimeBudget(timeBudget);
        settings.setRequestTimeout(requestTimeout);
        settings.setClaimLease(claimLease);
        settings.setClaimChunk(claimChunk);
        settings.setStopOn429(stopOn429);
    }

    protected OffsetDateTime now() {
        return OffsetDateTime.now(clock);
    }

    protected String email(UUID userId) {
        return jdbc.queryForObject("SELECT email FROM users WHERE id = ?", String.class, userId);
    }

    protected Map<String, Object> row(UUID notificationId) {
        return jdbc.queryForMap("SELECT * FROM notifications WHERE id = ?", notificationId);
    }

    protected String emailStatus(UUID notificationId) {
        return jdbc.queryForObject("SELECT email_status FROM notifications WHERE id = ?", String.class, notificationId);
    }

    protected int attempts(UUID notificationId) {
        return jdbc.queryForObject("SELECT email_attempts FROM notifications WHERE id = ?", Integer.class, notificationId);
    }

    protected OffsetDateTime nextAttempt(UUID notificationId) {
        return jdbc.queryForObject("SELECT email_next_attempt_at FROM notifications WHERE id = ?", OffsetDateTime.class, notificationId);
    }

    /** 直接寫一則到期的待寄送通知（欄位依 contract 後的 NOT NULL 補齊）；{@code createdAt} 決定搶單順序。 */
    protected UUID pending(UUID recipient, String role, UUID subject, OffsetDateTime createdAt) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO notifications (id, user_id, role_target, subject_user_id, title, content, category, mandatory, type, "
                        + "link_url, is_read, email_status, email_attempts, email_next_attempt_at, created_at) "
                        + "VALUES (?, ?, ?, ?, '測試標題', '測試內容', 'ACCOUNT_AUTH', true, 'KYC_APPROVED', '/sitter/kyc', false, 'PENDING', 0, ?, ?)",
                id, recipient, role, subject, createdAt, createdAt);
        return id;
    }

    protected UUID pending(UUID recipient) {
        return pending(recipient, "SITTER", null, now().minusMinutes(1));
    }

    /** 直接寫一則站內通知（測通知中心用）。 */
    protected UUID inApp(UUID recipient, String role, UUID subject, String title, OffsetDateTime createdAt, boolean read) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO notifications (id, user_id, role_target, subject_user_id, title, content, category, mandatory, type, "
                        + "link_url, is_read, read_at, email_status, email_attempts, created_at) "
                        + "VALUES (?, ?, ?, ?, ?, '內容', 'ORDER_AFFAIR', false, 'NEW_BOOKING_REQUEST', ?, ?, ?, 'SENT', 1, ?)",
                id, recipient, role, subject, title, "/" + role.toLowerCase() + "/orders", read, read ? createdAt : null, createdAt);
        return id;
    }

    protected ResultActions dispatchRaw(String query) throws Exception {
        return cronRaw("notifications/email-dispatch", query);
    }

    protected JsonNode dispatch() throws Exception {
        return cron("notifications/email-dispatch");
    }

    protected ResultActions read(UUID notificationId, String token) throws Exception {
        return mvc.perform(post("/api/notifications/{id}/read", notificationId).header("Authorization", token));
    }
}
