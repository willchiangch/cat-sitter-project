package com.petsitter.application.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.UUID;

/**
 * PRD-019：我的最愛保母清單項目
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class FavoriteSitterDto {
    private UUID sitterId;
    private String displayName;
    private String avatarUrl;
    private boolean removed; // 帳號已被註銷/軟刪除
    /** SD-SUPPLY §8.4 過渡：公開檔案非 PUBLIC（PRD-019 增補時改為只回 bookability）。舊 {@code tags} 欄已移除（舊標籤表收縮）。 */
    private boolean hidden;
}
