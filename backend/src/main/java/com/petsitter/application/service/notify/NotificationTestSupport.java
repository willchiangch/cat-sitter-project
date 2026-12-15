package com.petsitter.application.service.notify;

import com.petsitter.application.exception.TestDataException;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.Map;
import java.util.UUID;

/**
 * test-data 掛點（SD-NOTIFY §6.6）：SD-ORDER §10.4 {@code sitter-setup} / {@code owner-setup} 的 {@code emailPreferences}、
 * {@code cleanup-e2e-journeys} 的清除。呼叫端已驗證是測試帳號。
 */
@Component
@RequiredArgsConstructor
public class NotificationTestSupport {

    private final NotificationPreferenceService preferenceService;
    private final NamedParameterJdbcTemplate jdbc;

    /**
     * 可寫五類（含隱藏類別，測試需要）；{@code ACCOUNT_AUTH = false} 或未知類別 → 400 {@code field = emailPreferences.{類別}}，
     * 呼叫端交易整筆 rollback（驗證先於任何寫入）。
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void setEmailPreferences(UUID userId, Map<String, Boolean> prefs) {
        if (prefs == null) {
            return;
        }
        prefs.forEach((category, enabled) -> {
            if (!NotificationCommand.CATEGORIES.contains(category) || enabled == null
                    || (NotificationCategories.ACCOUNT_AUTH.equals(category) && !enabled)) {
                throw TestDataException.validation("emailPreferences." + category);
            }
        });
        prefs.forEach((category, enabled) -> preferenceService.upsert(userId, category, enabled));
    }

    /** 刪除收件者或對象為這些帳號的通知、以及其偏好（由 {@code E2eJourneyDataCleanupService} 在刪 users 之前呼叫）。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public int purgeForUsers(Collection<UUID> userIds) {
        if (userIds == null || userIds.isEmpty()) {
            return 0;
        }
        Map<String, Object> ids = Map.of("ids", userIds);
        int n = jdbc.update("DELETE FROM notifications WHERE user_id IN (:ids) OR subject_user_id IN (:ids)", ids);
        jdbc.update("DELETE FROM notification_preferences WHERE user_id IN (:ids)", ids);
        return n;
    }
}
