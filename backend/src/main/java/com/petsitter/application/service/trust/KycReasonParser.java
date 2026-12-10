package com.petsitter.application.service.trust;

import com.petsitter.application.common.text.TextRules;
import com.petsitter.application.exception.KycException;
import tools.jackson.databind.JsonNode;

import java.util.Map;

/**
 * K6–K8 原因欄（SD-TRUST §6.3、GLOBAL §2.7）：缺、null、非字串、strip 後空白 → 400 {@code field}；超長 → 400
 * {@code field} + {@code max}。字數 = strip 後 code point 數；回傳 strip 後的值。
 */
final class KycReasonParser {

    private KycReasonParser() {
    }

    static String parse(JsonNode body, String field, int max) {
        JsonNode node = body == null || !body.isObject() ? null : body.get(field);
        if (node == null || node.isNull() || !node.isString()) {
            throw KycException.validation(field);
        }
        String stripped = TextRules.strip(node.stringValue());
        if (stripped.isEmpty()) {
            throw KycException.validation(field);
        }
        if (TextRules.codePointLength(stripped) > max) {
            throw KycException.validation(field, Map.of("max", max));
        }
        return stripped;
    }
}
