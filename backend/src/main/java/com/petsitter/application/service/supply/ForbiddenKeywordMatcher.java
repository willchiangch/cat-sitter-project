package com.petsitter.application.service.supply;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * 敏感詞比對（SD-SUPPLY §6.3 SP2、AC-3.1–3.4）：每次請求在呼叫端交易內即時讀 {@code forbidden_keywords}（不快取）；
 * 正規化後為空的詞跳過不比對並記 WARN（只記 id，D-15）。子字串比對；多詞命中選擇：欄位順序 → 命中起點最小 →
 * 正規化後較長的詞 → 原詞 code point 字典序較小者。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class ForbiddenKeywordMatcher {

    private final JdbcTemplate jdbc;

    /** 待檢查欄位：{@code field}、{@code index}（標籤的請求陣列位置，其他 null）、原文。 */
    public record Target(String field, Integer index, String value) {
    }

    public record Hit(String field, Integer index, String keyword) {
    }

    record Word(UUID id, String keyword, String normalized) {
    }

    public Optional<Hit> findFirstHit(List<Target> targets) {
        List<Word> words = loadWords();
        for (Target t : targets) {
            if (t.value() == null) {
                continue;
            }
            String text = KeywordNormalizer.normalize(t.value());
            Word best = null;
            int bestPos = Integer.MAX_VALUE;
            for (Word w : words) {
                int pos = text.indexOf(w.normalized());
                if (pos < 0) {
                    continue;
                }
                if (best == null || pos < bestPos
                        || (pos == bestPos && w.normalized().length() > best.normalized().length())
                        || (pos == bestPos && w.normalized().length() == best.normalized().length()
                        && compareCodePoints(w.keyword(), best.keyword()) < 0)) {
                    best = w;
                    bestPos = pos;
                }
            }
            if (best != null) {
                return Optional.of(new Hit(t.field(), t.index(), best.keyword()));
            }
        }
        return Optional.empty();
    }

    List<Word> loadWords() {
        List<Word> out = new ArrayList<>();
        jdbc.query("SELECT id, keyword FROM forbidden_keywords", rs -> {
            UUID id = rs.getObject("id", UUID.class);
            String keyword = rs.getString("keyword");
            String normalized = KeywordNormalizer.normalize(keyword);
            if (normalized.isEmpty()) {
                log.warn("forbidden keyword normalizes to empty, skipped: id={}", id);
                return;
            }
            out.add(new Word(id, keyword, normalized));
        });
        return out;
    }

    static int compareCodePoints(String a, String b) {
        int[] x = a.codePoints().toArray();
        int[] y = b.codePoints().toArray();
        for (int i = 0; i < Math.min(x.length, y.length); i++) {
            if (x[i] != y[i]) {
                return Integer.compare(x[i], y[i]);
            }
        }
        return Integer.compare(x.length, y.length);
    }
}
