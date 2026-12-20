package com.petsitter.supply;

import com.petsitter.order.OrderIntegrationTestBase;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import tools.jackson.databind.JsonNode;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 問卷管理（PRD-004 現行 API）請求 / 回應形狀：前端表單（SitterQuestionManager emptyForm）不送 sortOrder / isActive，
 * Jackson 3 預設 FAIL_ON_NULL_FOR_PRIMITIVES=true 時曾回 400 field=body（2026-12-20 正式站 E2E PB-96 發現）；
 * 回應欄位名須為 isActive（前端 SitterQuestion.isActive）。
 */
@DisplayName("問卷管理 API：不帶 sortOrder / isActive 可新增與編輯，回應欄位為 isActive")
class SitterQuestionRequestShapeIntegrationTest extends OrderIntegrationTestBase {

    private static final String FORM_BODY =
            "{\"questionText\":\"毛孩有無過敏？\",\"answerType\":\"INPUT\",\"options\":[],\"required\":true}";

    @Test
    @DisplayName("POST 不帶 sortOrder / isActive → 200、啟用中、有 sortOrder；GET 列表回 isActive")
    void createWithoutPrimitives() throws Exception {
        JsonNode created = body(mvc.perform(postJson("/api/sitter/questions", sitterToken(), null, FORM_BODY))
                .andExpect(status().isOk()));
        JsonNode data = created.get("data");
        assertThat(data.get("id").asString()).isNotBlank();
        assertThat(data.get("isActive").asBoolean()).isTrue();
        assertThat(data.has("active")).isFalse();
        assertThat(data.get("sortOrder").isNumber()).isTrue();
        assertThat(data.get("required").asBoolean()).isTrue();

        JsonNode list = body(mvc.perform(getAs("/api/sitter/questions", sitterToken())).andExpect(status().isOk()));
        assertThat(list.size()).isGreaterThanOrEqualTo(1);
        assertThat(list.get(0).has("isActive")).isTrue();
    }

    @Test
    @DisplayName("PUT 不帶 sortOrder / isActive → 200，啟用狀態不被改動")
    void updateWithoutPrimitives() throws Exception {
        String id = body(mvc.perform(postJson("/api/sitter/questions", sitterToken(), null, FORM_BODY))
                .andExpect(status().isOk())).get("data").get("id").asString();
        JsonNode updated = body(mvc.perform(put("/api/sitter/questions/{id}", id).header("Authorization", sitterToken())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"questionText\":\"改過的題目\",\"answerType\":\"INPUT\",\"options\":[],\"required\":false}"))
                .andExpect(status().isOk()));
        assertThat(updated.get("data").get("questionText").asString()).isEqualTo("改過的題目");
        assertThat(updated.get("data").get("isActive").asBoolean()).isTrue();
    }

    @Test
    @DisplayName("請求帶 isActive=false / sortOrder=99 → 新增與編輯都不採用（啟停走 toggle、排序走 sort 端點）；不帶 required 視為非必填")
    void clientPrimitivesIgnored() throws Exception {
        JsonNode first = body(mvc.perform(postJson("/api/sitter/questions", sitterToken(), null,
                "{\"questionText\":\"q1\",\"answerType\":\"INPUT\",\"options\":[],\"isActive\":false,\"sortOrder\":99}"))
                .andExpect(status().isOk())).get("data");
        assertThat(first.get("isActive").asBoolean()).isTrue();
        assertThat(first.get("sortOrder").asInt()).isNotEqualTo(99);
        assertThat(first.get("required").asBoolean()).isFalse();
        int serviceSortOrder = first.get("sortOrder").asInt();

        JsonNode updated = body(mvc.perform(put("/api/sitter/questions/{id}", first.get("id").asString())
                .header("Authorization", sitterToken()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"questionText\":\"q1b\",\"answerType\":\"INPUT\",\"options\":[],\"required\":true,\"isActive\":false,\"sortOrder\":99}"))
                .andExpect(status().isOk())).get("data");
        assertThat(updated.get("isActive").asBoolean()).isTrue();
        assertThat(updated.get("sortOrder").asInt()).isEqualTo(serviceSortOrder);
        assertThat(updated.get("required").asBoolean()).isTrue();
    }
}
