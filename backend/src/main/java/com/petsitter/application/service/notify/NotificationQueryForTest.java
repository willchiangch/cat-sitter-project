package com.petsitter.application.service.notify;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * test-data 端點專用查詢（SD-NOTIFY §2.4.3；SD-ORDER §10.4 inspect、SD-TRUST KT1）。只准 test 端點與 test-data Service 依賴
 * （{@code NotifyArchTest}）。{@code emailStatus} 值域見 §3.2。
 */
@Service
@RequiredArgsConstructor
public class NotificationQueryForTest {

    private static final String COLUMNS = """
            id AS "notificationId", type, category, user_id AS "recipientUserId", role_target AS "recipientRole",
            subject_user_id AS "subjectUserId", mandatory, email_status AS "emailStatus", email_attempts AS "emailAttempts",
            is_read AS "isRead", link_url AS "linkPath", created_at AS "createdAt\"""";

    private final NamedParameterJdbcTemplate jdbc;

    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public List<Map<String, Object>> findByRelatedOrderId(UUID orderId) {
        return jdbc.queryForList("SELECT " + COLUMNS + " FROM notifications WHERE related_order_id = :orderId ORDER BY created_at, id",
                Map.of("orderId", orderId));
    }

    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public List<Map<String, Object>> findByIds(Set<UUID> ids) {
        if (ids == null || ids.isEmpty()) {
            return List.of();
        }
        return jdbc.queryForList("SELECT " + COLUMNS + ", title, content FROM notifications WHERE id IN (:ids) ORDER BY created_at, id",
                Map.of("ids", ids));
    }
}
