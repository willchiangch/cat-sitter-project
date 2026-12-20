package com.petsitter.application.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;
import java.util.UUID;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SitterQuestionDto {
    private UUID id;

    @NotBlank(message = "題目內容不能為空")
    @Size(max = 200, message = "題目內容上限 200 字")
    private String questionText;

    @NotNull(message = "回答類型不能為空")
    @Pattern(regexp = "^(RADIO|CHECKBOX|INPUT|TEXTAREA)$", message = "回答類型必須是 RADIO, CHECKBOX, INPUT 或 TEXTAREA")
    private String answerType;

    @Builder.Default
    private List<@Size(max = 50, message = "選項內容上限 50 字") String> options = List.of();

    private Boolean required;
    // Jackson 3 預設 FAIL_ON_NULL_FOR_PRIMITIVES=true：新增 / 編輯請求不帶這兩欄（前端表單不送）時 primitive 會 400，改包裝型別；
    // 新增時由 service 決定（sortOrder 接在最後、啟用），請求值不採用。Boolean 的 getter 為 getIsActive()，JSON 欄位名為 isActive（前端 SitterQuestion.isActive）
    private Integer sortOrder;
    private Boolean isActive;
    private Integer version;
}
