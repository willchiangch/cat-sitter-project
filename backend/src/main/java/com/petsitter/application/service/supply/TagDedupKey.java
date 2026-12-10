package com.petsitter.application.service.supply;

import com.petsitter.application.common.text.TextRules;

import java.text.Normalizer;

/**
 * 標籤去重鍵（SD-SUPPLY §6.3；PRD-018 BR-2、CQ-15）：NFKC → 移除 {@link TextRules#isBlankChar} → ASCII 小寫。
 * <b>不</b>移除標點 / 符號，也不移除 Cf / Mn（U-7：「老貓{U+200B}照護」≠「老貓照護」）。
 */
public final class TagDedupKey {

    private TagDedupKey() {
    }

    public static String of(String tag) {
        String nfkc = Normalizer.normalize(tag, Normalizer.Form.NFKC);
        StringBuilder sb = new StringBuilder(nfkc.length());
        nfkc.codePoints().forEach(cp -> {
            if (TextRules.isBlankChar(cp)) {
                return;
            }
            sb.appendCodePoint(cp >= 'A' && cp <= 'Z' ? cp + ('a' - 'A') : cp);
        });
        return sb.toString();
    }
}
