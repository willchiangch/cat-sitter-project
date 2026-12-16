package com.petsitter.domain.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.Immutable;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * 通知偏好（SD-NOTIFY §5、BR-2）：帳號 × 類別 × Email。寫入只經 NA8 / test-data 的單句 upsert（{@code ON CONFLICT}），
 * 實體只讀；舊欄 {@code enable_in_app} / {@code is_deleted} / {@code version} / {@code created_by} / {@code updated_by}
 * 由 DB 預設值補，contract 刪除。
 */
@Entity
@Immutable
@Table(name = "notification_preferences")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class NotificationPreference {

    @Id
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(nullable = false, length = 50)
    private String category;

    @Column(name = "enable_email", nullable = false)
    private boolean enableEmail;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt;

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt;
}
