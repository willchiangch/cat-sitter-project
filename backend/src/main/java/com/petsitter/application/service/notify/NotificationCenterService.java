package com.petsitter.application.service.notify;

import com.petsitter.application.common.text.TextRules;
import com.petsitter.application.common.validation.PageParams;
import com.petsitter.application.dto.notify.NotificationResponses;
import com.petsitter.application.exception.NotificationException;
import com.petsitter.application.port.AccountQuery;
import com.petsitter.application.port.AccountRoleQuery;
import com.petsitter.application.port.PublicProfileQuery;
import com.petsitter.application.port.UserDisplayQuery;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 通知中心（SD-NOTIFY §6.3 NA1–NA6，BR-11–BR-16）。身分與角色一律由呼叫端傳入 token 值（userId、currentRole）；
 * 所有查詢恆加 {@code user_id = token AND role_target = currentRole}。NA2 / NA3 不寫已讀；NA5 / NA6 是唯一寫 {@code is_read} 的路徑，
 * 皆為只動已讀欄的條件式 UPDATE（不取列鎖，§4.2）。
 */
@Service
@RequiredArgsConstructor
public class NotificationCenterService {

    private final NamedParameterJdbcTemplate jdbc;
    private final UserDisplayQuery userDisplayQuery;
    private final AccountQuery accountQuery;
    private final AccountRoleQuery accountRoleQuery;
    private final PublicProfileQuery publicProfileQuery;
    private final Clock clock;

    /** 名稱查不到時的退回文案（使用者 2026-12-16 決定；保母不退回帳號本名）。 */
    static final String OWNER_FALLBACK = "飼主";
    static final String SITTER_FALLBACK = "保母";

    private record GroupRow(UUID subject, long unread) {
    }

    /** NA1：第一層依對象彙整；平台群組只在 page = 0 且有平台通知時輸出（不計入分頁）。 */
    @Transactional(readOnly = true)
    public NotificationResponses.Groups groups(UUID userId, String role, PageParams page) {
        MapSqlParameterSource ps = base(userId, role).addValue("size", page.size()).addValue("offset", (long) page.page() * page.size());
        List<GroupRow> rows = jdbc.query("""
                SELECT subject_user_id, count(*) FILTER (WHERE NOT is_read) AS unread, max(created_at) AS latest_at
                FROM notifications WHERE user_id = :u AND role_target = :r AND subject_user_id IS NOT NULL
                GROUP BY subject_user_id ORDER BY latest_at DESC, subject_user_id LIMIT :size OFFSET :offset""", ps,
                (rs, i) -> new GroupRow(rs.getObject("subject_user_id", UUID.class), rs.getLong("unread")));
        Long total = jdbc.queryForObject("""
                SELECT count(DISTINCT subject_user_id) FROM notifications
                WHERE user_id = :u AND role_target = :r AND subject_user_id IS NOT NULL""", ps, Long.class);
        Map<UUID, NotificationResponses.Latest> latest = new HashMap<>();
        Map<UUID, String> subjectRoles = new HashMap<>();
        Set<UUID> subjects = new LinkedHashSet<>();
        rows.forEach(r -> subjects.add(r.subject()));
        if (!subjects.isEmpty()) {
            jdbc.query("""
                    SELECT DISTINCT ON (subject_user_id) subject_user_id, id, title, type, created_at FROM notifications
                    WHERE user_id = :u AND role_target = :r AND subject_user_id IN (:subjects)
                    ORDER BY subject_user_id, created_at DESC, id DESC""", base(userId, role).addValue("subjects", subjects),
                    rs -> {
                        UUID s = rs.getObject("subject_user_id", UUID.class);
                        latest.put(s, latestOf(rs));
                        // 群組的對象角色依最新一則通知的情境（同一對象跨情境時以最新為準）
                        subjectRoles.put(s, NotificationSubjectRole.of(role, rs.getString("type")));
                    });
        }
        NotificationResponses.Platform platform = null;
        if (page.page() == 0) {
            List<NotificationResponses.Platform> p = jdbc.query("""
                    SELECT id, title, created_at, count(*) FILTER (WHERE NOT is_read) OVER () AS unread FROM notifications
                    WHERE user_id = :u AND role_target = :r AND subject_user_id IS NULL
                    ORDER BY created_at DESC, id DESC LIMIT 1""", base(userId, role),
                    (rs, i) -> new NotificationResponses.Platform(rs.getLong("unread"), latestOf(rs)));
            platform = p.isEmpty() ? null : p.get(0);
        }
        Names names = names(subjectRoles);
        List<NotificationResponses.Group> content = new ArrayList<>();
        for (GroupRow r : rows) {
            boolean closed = names.closed().contains(r.subject());
            content.add(new NotificationResponses.Group(r.subject(), closed ? null : names.names().get(r.subject()), closed,
                    r.unread(), latest.get(r.subject())));
        }
        return new NotificationResponses.Groups(platform, content, page.page(), page.size(), total == null ? 0 : total);
    }

    /** NA2：單一對象（篩選，不是資源：無通知時 200 空列表，不透露 UUID 是否為帳號）。 */
    @Transactional(readOnly = true)
    public NotificationResponses.Items subjectItems(UUID userId, String role, UUID subjectUserId, PageParams page) {
        Page p = items(userId, role, "subject_user_id = :s", subjectUserId, page);
        NotificationResponses.Subject subject;
        if (p.total() == 0) {
            subject = new NotificationResponses.Subject(subjectUserId, null, null);
        } else {
            String type = jdbc.queryForObject("""
                    SELECT type FROM notifications WHERE user_id = :u AND role_target = :r AND subject_user_id = :s
                    ORDER BY created_at DESC, id DESC LIMIT 1""", base(userId, role).addValue("s", subjectUserId), String.class);
            Names names = names(Map.of(subjectUserId, NotificationSubjectRole.of(role, type)));
            boolean closed = names.closed().contains(subjectUserId);
            subject = new NotificationResponses.Subject(subjectUserId, closed ? null : names.names().get(subjectUserId), closed);
        }
        return new NotificationResponses.Items(subject, p.items(), page.page(), page.size(), p.total());
    }

    /** NA3：平台通知（{@code subject_user_id IS NULL}）。 */
    @Transactional(readOnly = true)
    public NotificationResponses.Items platformItems(UUID userId, String role, PageParams page) {
        Page p = items(userId, role, "subject_user_id IS NULL", null, page);
        return new NotificationResponses.Items(null, p.items(), page.page(), page.size(), p.total());
    }

    /** NA4：目前角色未讀實數（不封頂，BR-15）；另一角色只回布林（BR-11）。 */
    @Transactional(readOnly = true)
    public NotificationResponses.UnreadCount unreadCount(UUID userId, String role) {
        Long unread = jdbc.queryForObject("""
                SELECT count(*) FROM notifications WHERE user_id = :u AND role_target = :r AND NOT is_read""",
                base(userId, role), Long.class);
        String other = "OWNER".equals(role) ? "SITTER" : "OWNER";
        boolean available = accountRoleQuery.profileRoles(userId).contains(other);
        boolean otherUnread = available && Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM notifications WHERE user_id = :u AND role_target = :r AND NOT is_read)""",
                base(userId, other), Boolean.class));
        return new NotificationResponses.UnreadCount(unread == null ? 0 : unread, otherUnread, available);
    }

    /** NA5：判定順序 404 → 403 FORBIDDEN → 403 ROLE_MISMATCH（§6.4）；條件式 UPDATE，重送回原 {@code readAt}。 */
    @Transactional
    public NotificationResponses.Read markRead(UUID userId, String role, UUID notificationId) {
        Map<String, Object> row = findOwnerRow(notificationId);
        if (row == null) {
            throw NotificationException.notFound();
        }
        if (!userId.equals(row.get("user_id"))) {
            throw NotificationException.forbidden();
        }
        if (!role.equals(row.get("role_target"))) {
            throw NotificationException.roleMismatch();
        }
        List<OffsetDateTime> updated = jdbc.query("""
                UPDATE notifications SET is_read = true, read_at = :now WHERE id = :id AND is_read = false RETURNING read_at""",
                new MapSqlParameterSource().addValue("now", now()).addValue("id", notificationId),
                (rs, i) -> utc(rs.getObject("read_at", OffsetDateTime.class)));
        if (!updated.isEmpty()) {
            return new NotificationResponses.Read(notificationId, true, updated.get(0));
        }
        Map<String, Object> again = findOwnerRow(notificationId);
        if (again == null) {
            throw NotificationException.notFound();
        }
        return new NotificationResponses.Read(notificationId, true, utc((OffsetDateTime) again.get("read_at")));
    }

    /** NA6：只更新目前角色。 */
    @Transactional
    public NotificationResponses.ReadAll markAllRead(UUID userId, String role) {
        int n = jdbc.update("""
                UPDATE notifications SET is_read = true, read_at = :now WHERE user_id = :u AND role_target = :r AND NOT is_read""",
                base(userId, role).addValue("now", now()));
        return new NotificationResponses.ReadAll(n);
    }

    // ------------------------------------------------------------------

    private record Page(List<NotificationResponses.Item> items, long total) {
    }

    private record Names(Map<UUID, String> names, Set<UUID> closed) {
    }

    private Page items(UUID userId, String role, String filter, UUID subject, PageParams page) {
        MapSqlParameterSource ps = base(userId, role).addValue("s", subject).addValue("size", page.size())
                .addValue("offset", (long) page.page() * page.size());
        List<NotificationResponses.Item> items = jdbc.query(
                "SELECT id, type, category, title, content, link_url, is_read, read_at, created_at FROM notifications "
                        + "WHERE user_id = :u AND role_target = :r AND " + filter
                        + " ORDER BY created_at DESC, id DESC LIMIT :size OFFSET :offset", ps,
                (rs, i) -> new NotificationResponses.Item(rs.getObject("id", UUID.class), rs.getString("type"),
                        rs.getString("category"), rs.getString("title"), rs.getString("content"), rs.getString("link_url"),
                        rs.getBoolean("is_read"), rs.getBoolean("is_read") ? utc(rs.getObject("read_at", OffsetDateTime.class)) : null,
                        utc(rs.getObject("created_at", OffsetDateTime.class))));
        Long total = jdbc.queryForObject("SELECT count(*) FROM notifications WHERE user_id = :u AND role_target = :r AND " + filter,
                ps, Long.class);
        return new Page(items, total == null ? 0 : total);
    }

    /**
     * 對象名稱（使用者 2026-12-16 決定）：依該通知情境中的對象角色批次查詢。飼主 → {@code ownerDisplayNames}（帳號名稱），
     * 查無 → 「飼主」；保母 → {@code PublicProfileQuery.findDisplayNames}（只取公開名稱，不經 DN-1 退回帳號本名），查無 → 「保母」。
     * 每種角色至多一次呼叫，註銷狀態一次呼叫；與群組數無關。
     */
    private Names names(Map<UUID, String> subjectRoles) {
        if (subjectRoles.isEmpty()) {
            return new Names(Map.of(), Set.of());
        }
        Set<UUID> owners = new LinkedHashSet<>();
        Set<UUID> sitters = new LinkedHashSet<>();
        subjectRoles.forEach((id, r) -> ("SITTER".equals(r) ? sitters : owners).add(id));
        Map<UUID, String> raw = new HashMap<>();
        if (!owners.isEmpty()) {
            raw.putAll(userDisplayQuery.ownerDisplayNames(owners));
        }
        Map<UUID, String> sitterNames = sitters.isEmpty() ? Map.of() : publicProfileQuery.findDisplayNames(sitters);
        Map<UUID, String> names = new HashMap<>();
        for (UUID id : owners) {
            String s = TextRules.stripToNull(raw.get(id));
            names.put(id, s != null ? s : OWNER_FALLBACK);
        }
        for (UUID id : sitters) {
            String s = TextRules.stripToNull(sitterNames.get(id));
            names.put(id, s != null ? s : SITTER_FALLBACK);
        }
        Set<UUID> closed = new java.util.HashSet<>();
        accountQuery.findSummaries(subjectRoles.keySet()).forEach((k, v) -> {
            if (v.closed()) {
                closed.add(k);
            }
        });
        return new Names(names, closed);
    }

    private Map<String, Object> findOwnerRow(UUID id) {
        List<Map<String, Object>> rows = jdbc.query("SELECT user_id, role_target, is_read, read_at FROM notifications WHERE id = :id",
                Map.of("id", id), (rs, i) -> {
                    Map<String, Object> m = new HashMap<>();
                    m.put("user_id", rs.getObject("user_id", UUID.class));
                    m.put("role_target", rs.getString("role_target"));
                    m.put("read_at", rs.getObject("read_at", OffsetDateTime.class));
                    return m;
                });
        return rows.isEmpty() ? null : rows.get(0);
    }

    private static NotificationResponses.Latest latestOf(ResultSet rs) throws SQLException {
        return new NotificationResponses.Latest(rs.getObject("id", UUID.class), rs.getString("title"),
                utc(rs.getObject("created_at", OffsetDateTime.class)));
    }

    private static MapSqlParameterSource base(UUID userId, String role) {
        return new MapSqlParameterSource().addValue("u", userId).addValue("r", role);
    }

    private static OffsetDateTime utc(OffsetDateTime t) {
        return t == null ? null : t.withOffsetSameInstant(ZoneOffset.UTC);
    }

    private OffsetDateTime now() {
        return OffsetDateTime.now(clock).withOffsetSameInstant(ZoneOffset.UTC);
    }
}
