package com.petsitter.domain.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.Immutable;

/** 通知範本（SD-NOTIFY §5.1、§7.3，BR-8）：種子資料由 Flyway 寫入，程式唯讀；{@code enqueue} 每次以 PK 讀取，不快取（決策 7）。 */
@Entity
@Immutable
@Table(name = "notification_templates")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class NotificationTemplate {

    @Id
    @Column(length = 48)
    private String type;

    @Column(nullable = false, length = 32)
    private String category;

    @Column(nullable = false)
    private boolean mandatory;

    @Column(name = "title_template", nullable = false, length = 300)
    private String titleTemplate;

    @Column(name = "content_template", nullable = false, columnDefinition = "TEXT")
    private String contentTemplate;

    @Column(nullable = false, length = 16)
    private String lifecycle;
}
