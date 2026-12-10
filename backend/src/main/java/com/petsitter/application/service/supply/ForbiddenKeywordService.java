package com.petsitter.application.service.supply;

import com.petsitter.application.common.text.TextRules;
import com.petsitter.application.common.validation.PageParams;
import com.petsitter.application.exception.SupplyErrorCode;
import com.petsitter.application.exception.SupplyException;
import com.petsitter.domain.model.supply.ForbiddenKeywordAudit;
import com.petsitter.infrastructure.lock.AdvisoryLockKeys;
import com.petsitter.infrastructure.security.TokenContext;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 敏感詞庫維護（SD-SUPPLY §4.4、SK1–SK3；AC-3.5 / 3.6 / 3.8）。不快取：SP2 每次在自己的交易內讀詞庫。
 * 新增以 {@code pg_advisory_xact_lock(7002, 0)} 序列化，正規化後重複 → 409；稽核與異動同交易。無 PUT / PATCH（X-8）。
 */
@Service
@RequiredArgsConstructor
public class ForbiddenKeywordService {

    public static final int KEYWORD_MAX = 20;

    private final JdbcTemplate jdbc;
    private final ForbiddenKeywordMatcher matcher;
    private final ForbiddenKeywordAuditWriter auditWriter;
    private final Clock clock;

    public record KeywordView(UUID keywordId, String keyword, OffsetDateTime createdAt) {
    }

    public record KeywordPage(List<KeywordView> content, int page, int size, long totalElements) {
    }

    /** SK1：{@code q} 原詞不分大小寫子字串（ILIKE，跳脫 % _ \）；{@code created_at} 倒序、{@code id} 倒序。 */
    @Transactional(readOnly = true)
    public KeywordPage list(String q, Integer page, Integer size) {
        String query = TextRules.stripToNull(q);
        if (query != null && TextRules.codePointLength(query) > KEYWORD_MAX) {
            throw SupplyException.validation("q", Map.of("max", KEYWORD_MAX));
        }
        PageParams params = PageParams.of(page, size);
        String pattern = query == null ? null
                : "%" + query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
        List<KeywordView> content = jdbc.query("""
                SELECT id, keyword, created_at FROM forbidden_keywords
                 WHERE (CAST(? AS text) IS NULL OR keyword ILIKE CAST(? AS text) ESCAPE '\\')
                 ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?""",
                (rs, i) -> new KeywordView(rs.getObject("id", UUID.class), rs.getString("keyword"),
                        rs.getObject("created_at", OffsetDateTime.class)),
                pattern, pattern, params.size(), (long) params.page() * params.size());
        Long total = jdbc.queryForObject("""
                SELECT count(*) FROM forbidden_keywords
                 WHERE (CAST(? AS text) IS NULL OR keyword ILIKE CAST(? AS text) ESCAPE '\\')""", Long.class, pattern, pattern);
        return new KeywordPage(content, params.page(), params.size(), total == null ? 0 : total);
    }

    /** SK2。 */
    @Transactional
    public KeywordView add(JsonNode body) {
        UUID adminId = TokenContext.getUserId();
        JsonNode node = body == null || !body.isObject() ? null : body.get("keyword");
        if (node == null || !node.isString()) {
            throw SupplyException.validation("keyword");
        }
        String keyword = TextRules.strip(node.stringValue());
        if (keyword.isEmpty()) {
            throw SupplyException.validation("keyword");
        }
        if (TextRules.codePointLength(keyword) > KEYWORD_MAX) {
            throw SupplyException.validation("keyword", Map.of("max", KEYWORD_MAX));
        }
        String normalized = KeywordNormalizer.normalize(keyword);
        if (normalized.isEmpty()) {
            throw SupplyException.validation("keyword", Map.of("reason", "NORMALIZED_EMPTY"));
        }
        jdbc.execute("SELECT pg_advisory_xact_lock(" + AdvisoryLockKeys.FORBIDDEN_KEYWORD_ADD + ", 0)");
        for (ForbiddenKeywordMatcher.Word w : matcher.loadWords()) {
            if (w.normalized().equals(normalized)) {
                throw new SupplyException(SupplyErrorCode.FORBIDDEN_KEYWORD_DUPLICATE,
                        Map.of("existingKeywordId", w.id().toString(), "existingKeyword", w.keyword()));
            }
        }
        UUID id = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(clock).withOffsetSameInstant(ZoneOffset.UTC);
        jdbc.update("INSERT INTO forbidden_keywords (id, keyword, created_by, created_at) VALUES (?, ?, ?, ?)",
                id, keyword, adminId, now);
        auditWriter.write(ForbiddenKeywordAudit.ADDED, id, keyword, adminId, now);
        return new KeywordView(id, keyword, now);
    }

    /** SK3：{@code DELETE ... RETURNING keyword} 0 列 → 404。 */
    @Transactional
    public void delete(UUID keywordId) {
        UUID adminId = TokenContext.getUserId();
        List<String> deleted = jdbc.queryForList("DELETE FROM forbidden_keywords WHERE id = ? RETURNING keyword",
                String.class, keywordId);
        if (deleted.isEmpty()) {
            throw SupplyException.notFound();
        }
        auditWriter.write(ForbiddenKeywordAudit.DELETED, keywordId, deleted.get(0), adminId,
                OffsetDateTime.now(clock).withOffsetSameInstant(ZoneOffset.UTC));
    }
}
