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

/** SD-ORDER §10.4 / SD-TRUST KT1 inspect 用（SD-NOTIFY 過渡）：依關聯訂單或通知 id 列出通知與 Email 投遞狀態。 */
@Service
@RequiredArgsConstructor
public class NotificationQueryForTest {

    private final NamedParameterJdbcTemplate jdbc;

    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public List<Map<String, Object>> findByRelatedOrderId(UUID orderId) {
        return jdbc.queryForList("""
                SELECT type, user_id AS "recipientUserId", role_target AS "recipientRole", mandatory,
                       email_status AS "emailStatus", created_at AS "createdAt"
                FROM notifications WHERE related_order_id = :orderId ORDER BY created_at, id""", Map.of("orderId", orderId));
    }

    /** SD-TRUST §6.4 KT1 {@code notifications[]}：{@code notificationIds} 聯集（SD-TRUST §2.4，SD-NOTIFY 過渡新增）。 */
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public List<Map<String, Object>> findByIds(Set<UUID> ids) {
        if (ids == null || ids.isEmpty()) {
            return List.of();
        }
        return jdbc.queryForList("""
                SELECT id AS "notificationId", type, user_id AS "recipientUserId", role_target AS "recipientRole", mandatory,
                       email_status AS "emailStatus", link_url AS "linkPath", title, content, created_at AS "createdAt"
                FROM notifications WHERE id IN (:ids) ORDER BY created_at, id""", Map.of("ids", ids));
    }
}
