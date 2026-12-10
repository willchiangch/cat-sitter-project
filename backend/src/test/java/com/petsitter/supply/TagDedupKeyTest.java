package com.petsitter.supply;

import com.petsitter.application.service.supply.TagDedupKey;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("SD-SUPPLY TagDedupKeyTest（單元）")
class TagDedupKeyTest {

    @Test
    @DisplayName("PRD-018 AC-1.2 / BR-2：NFKC + 移除空白 + ASCII 小寫；不移除標點 / 符號、不移除 Cf / Mn")
    void key() {
        assertThat(TagDedupKey.of("Cat")).isEqualTo(TagDedupKey.of("cat")).isEqualTo(TagDedupKey.of("ＣＡＴ"));
        assertThat(TagDedupKey.of("老貓 照護")).isEqualTo(TagDedupKey.of("老貓照護"));
        assertThat(TagDedupKey.of("老貓" + (char) 0x3000 + "照護")).isEqualTo(TagDedupKey.of("老貓照護"));
        assertThat(TagDedupKey.of("老貓" + (char) 0x200B + "照護")).isNotEqualTo(TagDedupKey.of("老貓照護"));
        assertThat(TagDedupKey.of("老貓" + (char) 0x034F + "照護")).isNotEqualTo(TagDedupKey.of("老貓照護"));
        assertThat(TagDedupKey.of("🐱")).isNotEqualTo(TagDedupKey.of("🐶"));
        assertThat(TagDedupKey.of("C++")).isNotEqualTo(TagDedupKey.of("C"));
    }
}
