package com.petsitter.supply;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ExtendWith(OutputCaptureExtension.class)
@DisplayName("SD-SUPPLY ForbiddenKeywordMatchIntegrationTest（SP2 敏感詞）")
class ForbiddenKeywordMatchIntegrationTest extends SupplyIntegrationTestBase {

    private UUID s;

    private org.springframework.test.web.servlet.ResultActions save(String name, String bio, List<String> tags) throws Exception {
        if (s == null) {
            s = newSitter("VERIFIED");
        }
        return sp2(sitterToken(s), profile(name, bio, tags, List.of(area("臺北市", "大安區"))));
    }

    @Test
    @DisplayName("PRD-018 AC-3.1 正規化防繞過：「可以做皮 下注射」「皮-下」「ＩＮＪＥＣＴ」、Cf「皮{U+200B}下」、Mn「皮{U+034F}下」→ 422 PROFILE_FORBIDDEN_KEYWORD（keyword = 詞庫原詞）")
    void normalization() throws Exception {
        addKeyword("皮下");
        addKeyword("inject");
        for (String bio : List.of("可以做皮 下注射", "皮-下", "皮\u200B下", "皮\u034F下", "皮\uFEFF下")) {
            save("名", bio, List.of()).andExpect(status().isUnprocessableContent())
                    .andExpect(jsonPath("$.code").value("PROFILE_FORBIDDEN_KEYWORD"))
                    .andExpect(jsonPath("$.payload.field").value("bio")).andExpect(jsonPath("$.payload.keyword").value("皮下"));
        }
        save("名", "ＩＮＪＥＣＴ now", List.of()).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.payload.keyword").value("inject"));
    }

    @Test
    @DisplayName("PRD-018 AC-3.2 檢查欄位：displayName、tags（index = 請求陣列位置）；服務區域不檢查；「Hello，World！」原樣存（儲存值不正規化）")
    void fields() throws Exception {
        addKeyword("住宿");
        save("住宿保母", null, List.of()).andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.payload.field").value("displayName"));
        save("名", null, List.of("a", "a", "提供住宿")).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.payload.field").value("tags")).andExpect(jsonPath("$.payload.index").value(2));
        save("名", "Hello，World！", List.of()).andExpect(status().isOk()).andExpect(jsonPath("$.bio").value("Hello，World！"));
        addKeyword("大安");
        save("名", null, List.of()).andExpect(status().isOk());
    }

    @Test
    @DisplayName("PRD-018 AC-3.3 子字串誤判接受：「不提供住宿服務」命中「住宿」")
    void substring() throws Exception {
        addKeyword("住宿");
        save("名", "不提供住宿服務", List.of()).andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.payload.keyword").value("住宿"));
    }

    @Test
    @DisplayName("PRD-018 AC-3.4 不追溯、全欄位重驗：新增詞不改既有列；之後任一次 SP2 重驗四個文字欄（含未改動欄）；新增後同一 JVM 下一請求即生效（無快取）")
    void noRetroactiveButRevalidate() throws Exception {
        save("名", "我會餵藥", List.of()).andExpect(status().isOk());
        mvc.perform(postJson("/api/admin/forbidden-keywords", adminToken(), null, Map.of("keyword", "餵藥"))).andExpect(status().isCreated());
        assertThat(jdbc.queryForObject("SELECT bio FROM sitter_public_profiles WHERE sitter_id = ?", String.class, s)).isEqualTo("我會餵藥");
        save("新名", "我會餵藥", List.of()).andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.payload.field").value("bio"));
    }

    @Test
    @DisplayName("PRD-018 BR-13 多詞命中選擇：欄位順序 → 命中位置最前 → 較長詞 → 字典序；「皮下{k}與住宿{k}」→「皮下」")
    void multiHit() throws Exception {
        addKeyword("住宿");
        addKeyword("皮下");
        addKeyword("皮下注");
        save("名", "要皮下注射與住宿", List.of()).andExpect(jsonPath("$.payload.keyword").value("皮下注"));
        save("住宿", "皮下", List.of()).andExpect(jsonPath("$.payload.field").value("displayName"));
        save("名", "我要住宿與皮下", List.of()).andExpect(jsonPath("$.payload.keyword").value("住宿"));
    }

    @Test
    @DisplayName("SD-SUPPLY D-15 DB 直接插入正規化後為空的詞（🔞、!!!、U+200B）→ 任何 bio 皆 200，且記 WARN（只記 id）")
    void emptyNormalizedSkipped(CapturedOutput output) throws Exception {
        addKeyword("🔞");
        addKeyword("!!!");
        addKeyword("\u200B");
        save("名", "任意自介", List.of("x")).andExpect(status().isOk());
        assertThat(output.getOut()).contains("forbidden keyword normalizes to empty, skipped");
    }
}
