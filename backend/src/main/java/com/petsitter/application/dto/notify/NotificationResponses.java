package com.petsitter.application.dto.notify;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/** SD-NOTIFY §6.3 回應（null 欄位不輸出，G-12）。 */
public final class NotificationResponses {

    private NotificationResponses() {
    }

    public record Latest(UUID notificationId, String title, OffsetDateTime createdAt) {
    }

    public record Platform(long unreadCount, Latest latest) {
    }

    public record Group(UUID subjectUserId, String subjectDisplayName, boolean subjectClosed, long unreadCount, Latest latest) {
    }

    /** NA1。 */
    public record Groups(Platform platform, List<Group> content, int page, int size, long totalElements) {
    }

    public record Subject(UUID subjectUserId, String subjectDisplayName, Boolean subjectClosed) {
    }

    public record Item(UUID id, String type, String category, String title, String content, String linkPath, boolean isRead,
                       OffsetDateTime readAt, OffsetDateTime createdAt) {
    }

    /** NA2 / NA3（NA3 不輸出 {@code subject}）。 */
    public record Items(Subject subject, List<Item> content, int page, int size, long totalElements) {
    }

    /** NA4。 */
    public record UnreadCount(long unreadCount, boolean otherRoleHasUnread, boolean otherRoleAvailable) {
    }

    /** NA5。 */
    public record Read(UUID id, boolean isRead, OffsetDateTime readAt) {
    }

    /** NA6。 */
    public record ReadAll(int updated) {
    }

    public record PreferenceItem(String category, boolean enableEmail, boolean editable) {
    }

    /** NA7 / NA8。 */
    public record Preferences(List<PreferenceItem> items) {
    }
}
