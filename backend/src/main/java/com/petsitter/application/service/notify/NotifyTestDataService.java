package com.petsitter.application.service.notify;

import com.petsitter.application.common.validation.PageParams;
import com.petsitter.application.dto.notify.NotifyTestDataRequests;
import com.petsitter.application.exception.TestDataException;
import com.petsitter.application.port.UserDisplayQuery;
import com.petsitter.domain.model.NotificationTemplate;
import com.petsitter.domain.repository.NotificationTemplateRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 測試資料端點 NT1–NT3（SD-NOTIFY §6.6；錯誤格式與碼依 SD-ORDER §10.4 前言：{@link TestDataException}）。只接受
 * {@code @e2e-journey.test} 帳號（否則 404）。NT2 一律經真實 {@code enqueue}（{@code category} / {@code mandatory} 取範本值）。
 */
@Service
@RequiredArgsConstructor
public class NotifyTestDataService {

    public static final int SEED_MAX = 150;

    private final UserDisplayQuery userDisplayQuery;
    private final NotificationTemplateRepository templateRepository;
    private final NotificationService notificationService;
    private final NamedParameterJdbcTemplate jdbc;
    private final jakarta.persistence.EntityManager entityManager;

    /** NT1：平鋪查詢某測試帳號的通知（{@code created_at DESC, id DESC}）。 */
    @Transactional(readOnly = true)
    public Map<String, Object> list(UUID recipientUserId, String recipientRole, String type, Integer page, Integer size) {
        if (recipientUserId == null) {
            throw TestDataException.validation("recipientUserId");
        }
        if (recipientRole != null && !"OWNER".equals(recipientRole) && !"SITTER".equals(recipientRole)) {
            throw TestDataException.validation("recipientRole");
        }
        PageParams pp = PageParams.of(page, size);
        requireTestUser(recipientUserId);
        StringBuilder where = new StringBuilder("user_id = :u");
        MapSqlParameterSource ps = new MapSqlParameterSource().addValue("u", recipientUserId)
                .addValue("size", pp.size()).addValue("offset", (long) pp.page() * pp.size());
        if (recipientRole != null) {
            where.append(" AND role_target = :r");
            ps.addValue("r", recipientRole);
        }
        if (type != null && !type.isBlank()) {
            where.append(" AND type = :t");
            ps.addValue("t", type);
        }
        List<Map<String, Object>> content = jdbc.query("SELECT id, type, category, role_target, subject_user_id, related_order_id, "
                        + "mandatory, title, content, link_url, is_read, read_at, email_status, email_attempts, email_next_attempt_at, "
                        + "email_last_error, created_at FROM notifications WHERE " + where
                        + " ORDER BY created_at DESC, id DESC LIMIT :size OFFSET :offset", ps,
                (rs, i) -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("notificationId", rs.getObject("id", UUID.class));
                    m.put("type", rs.getString("type"));
                    m.put("category", rs.getString("category"));
                    m.put("recipientRole", rs.getString("role_target"));
                    m.put("subjectUserId", rs.getObject("subject_user_id", UUID.class));
                    m.put("relatedOrderId", rs.getObject("related_order_id", UUID.class));
                    m.put("mandatory", rs.getBoolean("mandatory"));
                    m.put("title", rs.getString("title"));
                    m.put("content", rs.getString("content"));
                    m.put("linkPath", rs.getString("link_url"));
                    m.put("isRead", rs.getBoolean("is_read"));
                    m.put("readAt", utc(rs.getObject("read_at", OffsetDateTime.class)));
                    m.put("emailStatus", rs.getString("email_status"));
                    m.put("emailAttempts", rs.getInt("email_attempts"));
                    m.put("emailNextAttemptAt", utc(rs.getObject("email_next_attempt_at", OffsetDateTime.class)));
                    m.put("emailLastError", rs.getString("email_last_error"));
                    m.put("createdAt", utc(rs.getObject("created_at", OffsetDateTime.class)));
                    m.values().removeIf(java.util.Objects::isNull);
                    return m;
                });
        Long total = jdbc.queryForObject("SELECT count(*) FROM notifications WHERE " + where, ps, Long.class);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("content", content);
        out.put("page", pp.page());
        out.put("size", pp.size());
        out.put("totalElements", total == null ? 0 : total);
        return out;
    }

    /** NT2：一個交易內呼叫 {@code enqueue} {@code count} 次，再依需要改寫 {@code created_at} / {@code is_read}。 */
    @Transactional
    public Map<String, Object> seed(NotifyTestDataRequests.Seed req) {
        if (req == null || req.recipientUserId() == null) {
            throw TestDataException.validation("recipientUserId");
        }
        if (!"OWNER".equals(req.recipientRole()) && !"SITTER".equals(req.recipientRole())) {
            throw TestDataException.validation("recipientRole");
        }
        if (req.type() == null || req.type().isBlank()) {
            throw TestDataException.validation("type");
        }
        if (req.linkPath() == null || !NotificationCommand.LINK_PATH.matcher(req.linkPath()).matches()) {
            // 與 NotificationCommand 同一白名單；先在這裡擋成 400，避免 enqueue 的 InvalidNotificationException 變成 500
            throw TestDataException.validation("linkPath");
        }
        if (req.recipientUserId().equals(req.subjectUserId()) || (req.relatedOrderId() != null && req.subjectUserId() == null)) {
            throw TestDataException.validation("subjectUserId");
        }
        int count = req.count() == null ? 1 : req.count();
        if (count < 1 || count > SEED_MAX) {
            throw TestDataException.validation("count");
        }
        requireTestUser(req.recipientUserId());
        if (req.subjectUserId() != null) {
            requireTestUser(req.subjectUserId());
        }
        NotificationTemplate template = templateRepository.findById(req.type())
                .orElseThrow(() -> TestDataException.validation("type"));
        NotificationParams params = NotificationParams.empty();
        if (req.params() != null) {
            for (Map.Entry<String, String> e : req.params().entrySet()) {
                params = params.with(e.getKey(), e.getValue());
            }
        }
        List<UUID> ids = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            ids.add(notificationService.enqueue(new NotificationCommand(req.recipientUserId(), req.recipientRole(),
                    req.subjectUserId(), req.type(), template.getCategory(), template.isMandatory(), req.relatedOrderId(),
                    req.linkPath(), params)));
        }
        // enqueue 經 JPA save（INSERT 延到 flush）；下面的 JDBC 改寫前先 flush，否則 UPDATE 會落空
        entityManager.flush();
        MapSqlParameterSource ps = new MapSqlParameterSource().addValue("ids", ids);
        if (req.createdAt() != null) {
            jdbc.update("UPDATE notifications SET created_at = :at WHERE id IN (:ids)", ps.addValue("at", req.createdAt()));
        }
        if (Boolean.TRUE.equals(req.isRead())) {
            jdbc.update("UPDATE notifications SET is_read = true, read_at = created_at WHERE id IN (:ids)", ps);
        }
        return Map.of("notificationIds", ids);
    }

    /** NT3：平移 {@code created_at}（負值 = 提前）。 */
    @Transactional
    public void shiftTime(UUID notificationId, NotifyTestDataRequests.ShiftTime req) {
        if (req == null || req.minutes() == null) {
            throw TestDataException.validation("minutes");
        }
        List<UUID> owner = jdbc.queryForList("SELECT user_id FROM notifications WHERE id = :id", Map.of("id", notificationId), UUID.class);
        if (owner.isEmpty() || !userDisplayQuery.isTestAccount(owner.get(0))) {
            throw TestDataException.notFound();
        }
        jdbc.update("UPDATE notifications SET created_at = created_at + make_interval(mins => :m) WHERE id = :id",
                new MapSqlParameterSource().addValue("m", req.minutes()).addValue("id", notificationId));
    }

    private void requireTestUser(UUID userId) {
        if (!userDisplayQuery.isTestAccount(userId)) {
            throw TestDataException.notFound();
        }
    }

    private static OffsetDateTime utc(OffsetDateTime t) {
        return t == null ? null : t.withOffsetSameInstant(ZoneOffset.UTC);
    }
}
