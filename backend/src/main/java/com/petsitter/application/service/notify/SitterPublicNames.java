package com.petsitter.application.service.notify;

import com.petsitter.application.port.PublicProfileQuery;
import com.petsitter.application.common.text.TextRules;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 通知中保母名稱的唯一來源（使用者 2026-12-16 決定，SD-NOTIFY §7.3）：只回 {@code PUBLIC} 且非空白的公開顯示名稱；
 * 查無、隱藏 → 不含該鍵（呼叫端傳 null，由範本退回「保母」/「您預約的保母」，或通知中心退回「保母」）。
 * 不經 DN-1 退回帳號本名 {@code users.full_name}。固定 2 次批次呼叫，與人數無關。
 */
@Component
@RequiredArgsConstructor
public class SitterPublicNames {

    private final PublicProfileQuery publicProfileQuery;

    public Map<UUID, String> of(Set<UUID> sitterIds) {
        if (sitterIds.isEmpty()) {
            return Map.of();
        }
        Map<UUID, String> names = publicProfileQuery.findDisplayNames(sitterIds);
        Set<UUID> visible = publicProfileQuery.findVisibleIds(sitterIds);
        Map<UUID, String> out = new HashMap<>();
        names.forEach((id, n) -> {
            String s = TextRules.stripToNull(n);
            if (s != null && visible.contains(id)) {
                out.put(id, s);
            }
        });
        return out;
    }

    /** 單一保母；查無或隱藏 → null。 */
    public String of(UUID sitterId) {
        return of(Set.of(sitterId)).get(sitterId);
    }
}
