package com.petsitter.domain.model.supply;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;
import java.util.UUID;

/** 敏感詞稽核（SD-SUPPLY §5.1 / §7，append-only，與異動同交易）。不可變列，不繼承基底。 */
@Entity
@Table(name = "forbidden_keyword_audits")
@Getter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ForbiddenKeywordAudit {

    public static final String ADDED = "FORBIDDEN_KEYWORD_ADDED";
    public static final String DELETED = "FORBIDDEN_KEYWORD_DELETED";

    @Id
    @Column(name = "id", updatable = false)
    private UUID id;

    @Column(name = "action", nullable = false, updatable = false)
    private String action;

    @Column(name = "keyword_id", nullable = false, updatable = false)
    private UUID keywordId;

    @Column(name = "keyword", nullable = false, updatable = false)
    private String keyword;

    @Column(name = "operator_user_id", nullable = false, updatable = false)
    private UUID operatorUserId;

    @Column(name = "created_at", nullable = false, updatable = false)
    private OffsetDateTime createdAt;
}
