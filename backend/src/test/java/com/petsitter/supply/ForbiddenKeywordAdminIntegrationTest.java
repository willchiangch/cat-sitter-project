package com.petsitter.supply;

import com.petsitter.trust.SpyIntegrationTestBase;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("SD-SUPPLY ForbiddenKeywordAdminIntegrationTest（SK1–SK3）")
class ForbiddenKeywordAdminIntegrationTest extends SpyIntegrationTestBase {

    private static final String KW = "/api/admin/forbidden-keywords";

    @org.springframework.beans.factory.annotation.Autowired
    @org.springframework.beans.factory.annotation.Qualifier("requestMappingHandlerMapping")
    private org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping handlerMapping;

    private org.springframework.test.web.servlet.ResultActions add(Object keyword) throws Exception {
        Map<String, Object> body = new java.util.HashMap<>();
        body.put("keyword", keyword);
        return mvc.perform(postJson(KW, adminToken(), null, body));
    }

    @Test
    @DisplayName("PRD-018 AC-3.5 新增：201（strip 後原詞）+ 稽核 1 列；空白、「 - - 」（正規化後空，reason=NORMALIZED_EMPTY）、21 字 → 400；「皮 下」「皮-下」對「皮下」→ 409 FORBIDDEN_KEYWORD_DUPLICATE")
    void add() throws Exception {
        JsonNode r = body(add(" 皮下 ").andExpect(status().isCreated()));
        assertThat(r.get("keyword").asString()).isEqualTo("皮下");
        UUID id = UUID.fromString(r.get("keywordId").asString());
        assertThat(count("SELECT count(*) FROM forbidden_keyword_audits WHERE keyword_id = ? AND action = 'FORBIDDEN_KEYWORD_ADDED'", id)).isEqualTo(1);
        add("  ").andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("keyword"));
        add(" - - ").andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.reason").value("NORMALIZED_EMPTY"));
        add("字".repeat(21)).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.max").value(20));
        add(null).andExpect(status().isBadRequest());
        for (String dup : List.of("皮 下", "皮-下", "皮\u200B下")) {
            add(dup).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("FORBIDDEN_KEYWORD_DUPLICATE"))
                    .andExpect(jsonPath("$.payload.existingKeywordId").value(id.toString()))
                    .andExpect(jsonPath("$.payload.existingKeyword").value("皮下"));
        }
    }

    @Test
    @DisplayName("PRD-018 AC-3.5 兩條執行緒同時新增「皮下」與「皮 下」→ 恰一個 201（advisory lock 7002 序列化）")
    void concurrentAdd() throws Exception {
        int[] codes = race(() -> add("皮下"), () -> add("皮 下"));
        Arrays.sort(codes);
        assertThat(codes).containsExactly(201, 409);
        assertThat(count("SELECT count(*) FROM forbidden_keywords")).isEqualTo(1);
    }

    @Test
    @DisplayName("PRD-018 AC-3.6 刪除 204 + 稽核；不存在 / 已刪除 404；q 搜尋（不分大小寫、% 跳脫）；size=101 → 400；無 PUT / PATCH")
    void deleteAndSearch() throws Exception {
        UUID id = UUID.fromString(body(add("Inject").andExpect(status().isCreated())).get("keywordId").asString());
        add("100%純").andExpect(status().isCreated());
        add("餵藥").andExpect(status().isCreated());
        JsonNode page = body(mvc.perform(getAs(KW + "?q=inj", adminToken())).andExpect(status().isOk()));
        assertThat(page.get("content").size()).isEqualTo(1);
        assertThat(page.get("content").get(0).get("keyword").asString()).isEqualTo("Inject");
        assertThat(body(mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(KW).param("q", "%")
                .header("Authorization", adminToken()))).get("totalElements").asInt()).isEqualTo(1);
        JsonNode all = body(mvc.perform(getAs(KW, adminToken())).andExpect(status().isOk()));
        assertThat(all.get("totalElements").asInt()).isEqualTo(3);
        assertThat(all.get("size").asInt()).isEqualTo(20);
        mvc.perform(getAs(KW + "?size=101", adminToken())).andExpect(status().isBadRequest()).andExpect(jsonPath("$.payload.field").value("size"));
        mvc.perform(getAs(KW + "?q=" + "字".repeat(21), adminToken())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.payload.field").value("q"));
        mvc.perform(delete(KW + "/{id}", id).header("Authorization", adminToken())).andExpect(status().isNoContent());
        assertThat(count("SELECT count(*) FROM forbidden_keyword_audits WHERE keyword_id = ? AND action = 'FORBIDDEN_KEYWORD_DELETED'", id)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT keyword FROM forbidden_keyword_audits WHERE keyword_id = ? AND action = 'FORBIDDEN_KEYWORD_DELETED'",
                String.class, id)).isEqualTo("Inject");
        mvc.perform(delete(KW + "/{id}", id).header("Authorization", adminToken())).andExpect(status().isNotFound());
        // X-8：敏感詞沒有任何 PUT / PATCH handler
        assertThat(handlerMapping.getHandlerMethods().keySet().stream()
                .filter(info -> info.getPatternValues().stream().anyMatch(pt -> pt.startsWith(KW)))
                .flatMap(info -> info.getMethodsCondition().getMethods().stream())
                .map(Enum::name).toList()).doesNotContain("PUT", "PATCH").contains("GET", "POST", "DELETE");
    }

    @Test
    @DisplayName("PRD-018 AC-3.8 稽核同交易：寫稽核後注入失敗 → 500、詞 0 列、稽核 0 列")
    void auditAtomic() throws Exception {
        doAnswer(inv -> {
            inv.callRealMethod();
            throw new IllegalStateException("injected after audit");
        }).when(spy(forbiddenKeywordAuditWriter)).write(eq("FORBIDDEN_KEYWORD_ADDED"), any(), any(), any(), any());
        add("皮下").andExpect(status().isInternalServerError());
        assertThat(count("SELECT count(*) FROM forbidden_keywords")).isZero();
        assertThat(count("SELECT count(*) FROM forbidden_keyword_audits")).isZero();
    }
}
