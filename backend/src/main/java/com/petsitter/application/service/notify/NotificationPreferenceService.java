package com.petsitter.application.service.notify;

import com.petsitter.application.dto.notify.NotificationResponses;
import com.petsitter.domain.model.NotificationPreference;
import com.petsitter.domain.repository.NotificationPreferenceRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

/**
 * 通知偏好（SD-NOTIFY §6.3 NA7 / NA8，BR-2、BR-18、BR-26）：帳號層級（以 {@code user_id} 為鍵，不分角色，AC-3.6）；只回
 * {@code ORDER_AFFAIR}、{@code ACCOUNT_AUTH} 兩類，固定順序；無列 = 開。寫入為單句 upsert（同值重送結果相同）。
 */
@Service
@RequiredArgsConstructor
public class NotificationPreferenceService {

    private final NotificationPreferenceRepository repository;
    private final NamedParameterJdbcTemplate jdbc;
    private final Clock clock;

    /** NA7。 */
    @Transactional(readOnly = true)
    public NotificationResponses.Preferences get(UUID userId) {
        boolean orderAffair = repository.findByUserIdAndCategory(userId, NotificationCategories.ORDER_AFFAIR)
                .map(NotificationPreference::isEnableEmail).orElse(true);
        return new NotificationResponses.Preferences(List.of(
                new NotificationResponses.PreferenceItem(NotificationCategories.ORDER_AFFAIR, orderAffair, true),
                new NotificationResponses.PreferenceItem(NotificationCategories.ACCOUNT_AUTH, true, false)));
    }

    /** NA8：驗證先於寫入；{@code ACCOUNT_AUTH = true} 為 no-op。 */
    @Transactional
    public NotificationResponses.Preferences update(UUID userId, JsonNode body) {
        NotificationPreferenceValidator.Valid v = NotificationPreferenceValidator.validate(body);
        if (NotificationCategories.ORDER_AFFAIR.equals(v.category())) {
            upsert(userId, v.category(), v.enableEmail());
        }
        return get(userId);
    }

    /** 單句 upsert（NA8 與 test-data 共用）。 */
    void upsert(UUID userId, String category, boolean enableEmail) {
        jdbc.update("""
                INSERT INTO notification_preferences (id, user_id, category, enable_email, created_at, updated_at)
                VALUES (:id, :u, :c, :e, :now, :now)
                ON CONFLICT (user_id, category) DO UPDATE SET enable_email = EXCLUDED.enable_email, updated_at = EXCLUDED.updated_at""",
                new MapSqlParameterSource().addValue("id", UUID.randomUUID()).addValue("u", userId).addValue("c", category)
                        .addValue("e", enableEmail).addValue("now", OffsetDateTime.now(clock).withOffsetSameInstant(ZoneOffset.UTC)));
    }
}
