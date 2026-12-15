package com.petsitter.domain.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.Immutable;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * 通知 outbox 列（SD-NOTIFY §5、baseline §3.6）。只用於 INSERT（{@code NotificationService.enqueue}）與讀取：標
 * {@code @Immutable} 避免 dirty-checking 產生整列 UPDATE；已讀欄（NA5 / NA6）與投遞欄（NC1）各由只動自己欄位的條件式
 * UPDATE 寫入，不使用 {@code @Version}（§3.2、§11 決策 3）。不繼承任何基底：舊欄 {@code version} / {@code is_deleted} /
 * {@code created_by} / {@code updated_by} / {@code updated_at} 由 DB 預設值補，contract（§5.2）刪除。
 */
@Entity
@Immutable
@Table(name = "notifications")
@Getter
@Builder
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor(access = AccessLevel.PRIVATE)
public class Notification {

    @Id
    @AssignableUuid
    private UUID id;

    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Column(name = "role_target", nullable = false, length = 20)
    private String roleTarget;

    @Column(name = "subject_user_id")
    private UUID subjectUserId;

    @Column(name = "type", length = 48)
    private String type;

    @Column(nullable = false, length = 50)
    private String category;

    @Column(name = "mandatory", nullable = false)
    private boolean mandatory;

    @Column(nullable = false, length = 150)
    private String title;

    @Column(nullable = false, columnDefinition = "TEXT")
    private String content;

    @Column(name = "link_url", length = 255)
    private String linkUrl;

    @Column(name = "related_order_id")
    private UUID relatedOrderId;

    @Column(name = "is_read", nullable = false)
    private boolean read;

    @Column(name = "read_at")
    private OffsetDateTime readAt;

    @Column(name = "email_status", nullable = false, length = 24)
    private String emailStatus;

    @Column(name = "email_attempts", nullable = false)
    private short emailAttempts;

    @Column(name = "email_next_attempt_at")
    private OffsetDateTime emailNextAttemptAt;

    @Column(name = "email_last_error", length = 500)
    private String emailLastError;

    @Column(name = "created_at", nullable = false, updatable = false)
    private OffsetDateTime createdAt;
}
