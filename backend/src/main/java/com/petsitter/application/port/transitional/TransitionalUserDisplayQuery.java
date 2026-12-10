package com.petsitter.application.port.transitional;

import com.petsitter.application.common.text.TextRules;
import com.petsitter.application.port.PublicProfileQuery;
import com.petsitter.application.port.UserDisplayQuery;
import com.petsitter.domain.model.User;
import com.petsitter.domain.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * SD-IDENTITY / SD-SUPPLY 未重建前的過渡實作。保母名稱為 SD-SUPPLY DN-1 完整退回的<b>唯一實作</b>（SD-SUPPLY §8.4）：
 * (1) {@link PublicProfileQuery#findDisplayNames} 的公開檔案顯示名稱（不論 PUBLIC / HIDDEN）→ (2) 帳號名稱
 * {@code users.full_name} strip 後非空 → 兩者皆空則不含該鍵（由呼叫端的固定文案處理）。固定 2 次查詢。
 */
@Component
@RequiredArgsConstructor
public class TransitionalUserDisplayQuery implements UserDisplayQuery {

    public static final String TEST_EMAIL_SUFFIX = "@e2e-journey.test";

    private final UserRepository userRepository;
    private final PublicProfileQuery publicProfileQuery;

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public Map<UUID, String> sitterDisplayNames(Set<UUID> sitterIds) {
        Map<UUID, String> out = new HashMap<>();
        if (sitterIds == null || sitterIds.isEmpty()) {
            return out;
        }
        Map<UUID, String> publicNames = publicProfileQuery.findDisplayNames(sitterIds);
        for (User u : userRepository.findAllById(sitterIds)) {
            String name = publicNames.get(u.getId());
            if (name == null) {
                name = TextRules.stripToNull(u.getFullName());
            }
            if (name != null) {
                out.put(u.getId(), name);
            }
        }
        return out;
    }

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public Map<UUID, String> ownerDisplayNames(Set<UUID> ownerIds) {
        Map<UUID, String> out = new HashMap<>();
        for (User u : userRepository.findAllById(ownerIds)) {
            out.put(u.getId(), u.getFullName());
        }
        return out;
    }

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public boolean isTestAccount(UUID userId) {
        return userRepository.findById(userId).map(u -> u.getEmail() != null && u.getEmail().endsWith(TEST_EMAIL_SUFFIX))
                .orElse(false);
    }
}
