package com.petsitter.supply;

import com.petsitter.application.service.supply.KeywordNormalizer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("SD-SUPPLY KeywordNormalizerTest（單元）")
class KeywordNormalizerTest {

    @Test
    @DisplayName("PRD-018 AC-3.1 NFKC、空白種類（U+3000 / U+00A0 / Tab / 換行）、標點與符號類別、emoji、ASCII 小寫但不轉非 ASCII")
    void normalize() {
        assertThat(KeywordNormalizer.normalize("ＩＮＪＥＣＴ")).isEqualTo("inject");
        assertThat(KeywordNormalizer.normalize("皮-下")).isEqualTo("皮下");
        assertThat(KeywordNormalizer.normalize("皮 下")).isEqualTo("皮下");
        assertThat(KeywordNormalizer.normalize("皮" + (char) 0x3000 + "下" + (char) 0x00A0 + "\t\n")).isEqualTo("皮下");
        assertThat(KeywordNormalizer.normalize("Hello，World！")).isEqualTo("helloworld");
        assertThat(KeywordNormalizer.normalize("$100+")).isEqualTo("100");
        assertThat(KeywordNormalizer.normalize("🔞")).isEmpty();
        assertThat(KeywordNormalizer.normalize(" - - ")).isEmpty();
        assertThat(KeywordNormalizer.normalize("ÄÖ")).isEqualTo("ÄÖ");
        assertThat(KeywordNormalizer.normalize(null)).isEmpty();
    }

    @Test
    @DisplayName("PRD-018 BR-13（CQ-1 / CQ-8）移除 Cf（U+200B、U+200D、U+2060、U+FEFF、U+202E）與 Mn（U+034F、U+FE0F、U+FE00）")
    void removesFormatAndMarks() {
        for (int cp : new int[]{0x200B, 0x200D, 0x2060, 0xFEFF, 0x202E, 0x034F, 0xFE0F, 0xFE00}) {
            assertThat(KeywordNormalizer.normalize("皮" + new String(Character.toChars(cp)) + "下")).as(Integer.toHexString(cp)).isEqualTo("皮下");
        }
    }
}
