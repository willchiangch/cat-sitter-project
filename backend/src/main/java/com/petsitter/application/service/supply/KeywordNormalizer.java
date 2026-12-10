package com.petsitter.application.service.supply;

import com.petsitter.application.common.text.TextRules;

import java.text.Normalizer;

/**
 * 敏感詞比對用正規化（SD-SUPPLY §6.3 SP2；PRD-018 BR-13，CQ-1 / CQ-8）。不改寫儲存值：
 * (1) NFKC；(2) 依 code point 移除 {@link TextRules#isBlankChar}、Unicode 標點（Pc Pd Ps Pe Pi Pf Po）、符號（Sm Sc Sk So）、
 * 格式字元 Cf、組合用字元 Mn；(3) ASCII A–Z 轉小寫（非 ASCII 字母不轉）。
 */
public final class KeywordNormalizer {

    private KeywordNormalizer() {
    }

    public static String normalize(String value) {
        if (value == null) {
            return "";
        }
        String nfkc = Normalizer.normalize(value, Normalizer.Form.NFKC);
        StringBuilder sb = new StringBuilder(nfkc.length());
        nfkc.codePoints().forEach(cp -> {
            if (removed(cp)) {
                return;
            }
            sb.appendCodePoint(cp >= 'A' && cp <= 'Z' ? cp + ('a' - 'A') : cp);
        });
        return sb.toString();
    }

    static boolean removed(int cp) {
        if (TextRules.isBlankChar(cp)) {
            return true;
        }
        return switch (Character.getType(cp)) {
            case Character.CONNECTOR_PUNCTUATION, Character.DASH_PUNCTUATION, Character.START_PUNCTUATION,
                 Character.END_PUNCTUATION, Character.INITIAL_QUOTE_PUNCTUATION, Character.FINAL_QUOTE_PUNCTUATION,
                 Character.OTHER_PUNCTUATION, Character.MATH_SYMBOL, Character.CURRENCY_SYMBOL, Character.MODIFIER_SYMBOL,
                 Character.OTHER_SYMBOL, Character.FORMAT, Character.NON_SPACING_MARK -> true;
            default -> false;
        };
    }
}
