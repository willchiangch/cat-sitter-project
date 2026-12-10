package com.petsitter.application.service.supply;

import com.petsitter.application.common.text.TextRules;
import com.petsitter.application.exception.SupplyException;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * SP2 請求解析（SD-SUPPLY §6.3 SP2；PRD-018 BR-5 缺鍵與 null 分開判斷）。依序檢查 {@code displayName} → {@code bio} →
 * {@code tags} → {@code serviceAreas}，回第一個不合格欄位（400 {@code VALIDATION_FAILED}，{@code field}、{@code max}、{@code index}）。
 * 未知欄位忽略。字數 = strip 後 code point 數（GLOBAL §2.7）。
 */
@Component
@RequiredArgsConstructor
public class ProfileSaveRequestParser {

    public static final int NAME_MAX = 20;
    public static final int BIO_MAX = 1000;
    public static final int TAG_MAX = 10;
    public static final int TAGS_MAX = 10;
    public static final int AREAS_MAX = 30;

    private final TaiwanDistrictCatalog catalog;

    /** {@code rawTags}：strip 後、去重前（敏感詞 {@code index} 對應請求陣列位置）；{@code tags} / {@code areas}：去重後。 */
    public record Parsed(String displayName, String bio, List<String> rawTags, List<String> tags,
                         List<PublicProfileChildStore.Area> areas) {
    }

    public Parsed parse(JsonNode body) {
        if (body == null || !body.isObject()) {
            throw SupplyException.validation("displayName");
        }
        // displayName：鍵必填、不可 null、strip 後 1–20
        JsonNode nameNode = body.get("displayName");
        if (nameNode == null || nameNode.isNull() || !nameNode.isString()) {
            throw SupplyException.validation("displayName");
        }
        String name = TextRules.strip(nameNode.stringValue());
        if (name.isEmpty()) {
            throw SupplyException.validation("displayName");
        }
        if (TextRules.codePointLength(name) > NAME_MAX) {
            throw SupplyException.validation("displayName", Map.of("max", NAME_MAX));
        }
        // bio：鍵必填、值可 null；strip 後空 → NULL
        if (!body.has("bio")) {
            throw SupplyException.validation("bio");
        }
        JsonNode bioNode = body.get("bio");
        String bio = null;
        if (!bioNode.isNull()) {
            if (!bioNode.isString()) {
                throw SupplyException.validation("bio");
            }
            bio = TextRules.stripToNull(bioNode.stringValue());
            if (bio != null && TextRules.codePointLength(bio) > BIO_MAX) {
                throw SupplyException.validation("bio", Map.of("max", BIO_MAX));
            }
        }
        // tags
        JsonNode tagsNode = body.get("tags");
        if (tagsNode == null || tagsNode.isNull() || !tagsNode.isArray()) {
            throw SupplyException.validation("tags");
        }
        if (tagsNode.size() > TAGS_MAX) {
            throw SupplyException.validation("tags", Map.of("max", TAGS_MAX));
        }
        List<String> rawTags = new ArrayList<>();
        for (int i = 0; i < tagsNode.size(); i++) {
            JsonNode t = tagsNode.get(i);
            if (t == null || !t.isString()) {
                throw SupplyException.validation("tags", Map.of("index", i));
            }
            String tag = TextRules.strip(t.stringValue());
            if (tag.isEmpty()) {
                throw SupplyException.validation("tags", Map.of("index", i));
            }
            if (TextRules.codePointLength(tag) > TAG_MAX) {
                Map<String, Object> extra = new HashMap<>();
                extra.put("index", i);
                extra.put("max", TAG_MAX);
                throw SupplyException.validation("tags", extra);
            }
            rawTags.add(tag);
        }
        // serviceAreas
        JsonNode areasNode = body.get("serviceAreas");
        if (areasNode == null || areasNode.isNull() || !areasNode.isArray()) {
            throw SupplyException.validation("serviceAreas");
        }
        if (areasNode.size() > AREAS_MAX) {
            throw SupplyException.validation("serviceAreas", Map.of("max", AREAS_MAX));
        }
        List<PublicProfileChildStore.Area> rawAreas = new ArrayList<>();
        for (int i = 0; i < areasNode.size(); i++) {
            JsonNode a = areasNode.get(i);
            JsonNode c = a == null || !a.isObject() ? null : a.get("city");
            JsonNode d = a == null || !a.isObject() ? null : a.get("district");
            if (c == null || d == null || !c.isString() || !d.isString()) {
                throw SupplyException.validation("serviceAreas", Map.of("index", i));
            }
            String city = TextRules.strip(c.stringValue());
            String district = TextRules.strip(d.stringValue());
            if (!catalog.contains(city, district)) {
                throw SupplyException.validation("serviceAreas", Map.of("index", i));
            }
            rawAreas.add(new PublicProfileChildStore.Area(city, district));
        }
        // 去重：標籤依 TagDedupKey 保留第一個；區域完全相同者保留第一個
        List<String> tags = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (String tag : rawTags) {
            if (seen.add(TagDedupKey.of(tag))) {
                tags.add(tag);
            }
        }
        List<PublicProfileChildStore.Area> areas = new ArrayList<>(new LinkedHashSet<>(rawAreas));
        return new Parsed(name, bio, List.copyOf(rawTags), List.copyOf(tags), List.copyOf(areas));
    }
}
