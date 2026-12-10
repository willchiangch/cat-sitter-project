package com.petsitter.supply;

import com.petsitter.application.port.PublicProfileQuery;
import com.petsitter.application.port.UserDisplayQuery;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("SD-SUPPLY SitterDisplayNameFallbackIntegrationTest（DN-1，TransitionalUserDisplayQuery 改寫）")
class SitterDisplayNameFallbackIntegrationTest extends SupplyIntegrationTestBase {

    @Autowired
    private UserDisplayQuery userDisplayQuery;
    @Autowired
    private PublicProfileQuery publicProfileQuery;

    @Test
    @DisplayName("SD-SUPPLY DN-1：只有公開名稱（HIDDEN 亦同）→ 公開名稱；只有帳號名稱 → 帳號名稱；兩者皆空（帳號名稱只含空白）→ 不含該鍵；findDisplayName 對「只有帳號名稱」回 empty")
    void fallback() {
        UUID onlyPublic = newSitter("VERIFIED");
        jdbc.update("UPDATE users SET full_name = '帳號甲' WHERE id = ?", onlyPublic);
        jdbc.update("INSERT INTO sitter_public_profiles (id, sitter_id, display_name, visibility) VALUES (?, ?, '公開甲', 'HIDDEN')",
                UUID.randomUUID(), onlyPublic);
        UUID onlyAccount = newSitter("VERIFIED");
        jdbc.update("UPDATE users SET full_name = ' 帳號乙 ' WHERE id = ?", onlyAccount);
        UUID neither = newSitter("VERIFIED");
        jdbc.update("UPDATE users SET full_name = '　 ' WHERE id = ?", neither);
        Map<UUID, String> m = userDisplayQuery.sitterDisplayNames(Set.of(onlyPublic, onlyAccount, neither));
        assertThat(m).containsEntry(onlyPublic, "公開甲").containsEntry(onlyAccount, "帳號乙").doesNotContainKey(neither);
        assertThat(publicProfileQuery.findDisplayName(onlyAccount)).isEmpty();
        assertThat(publicProfileQuery.findDisplayName(onlyPublic)).contains("公開甲");
    }

    @Test
    @DisplayName("SD-SUPPLY §2.4.1 批次方法上限 200（超過拋 IllegalStateException）；findVisibleIds 只含 PUBLIC")
    void batchLimits() {
        Set<UUID> many = new HashSet<>();
        for (int i = 0; i < 201; i++) {
            many.add(UUID.randomUUID());
        }
        assertThatThrownBy(() -> publicProfileQuery.findDisplayNames(many)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> publicProfileQuery.findVisibleIds(many)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> publicProfileQuery.findCards(many)).isInstanceOf(IllegalStateException.class);
        UUID hidden = newSitter("VERIFIED");
        fx.visible(hidden, false);
        List<UUID> ids = new ArrayList<>(List.of(sitter, hidden));
        assertThat(publicProfileQuery.findVisibleIds(new HashSet<>(ids))).containsExactly(sitter);
        assertThat(publicProfileQuery.isVisible(hidden)).isFalse();
        assertThat(publicProfileQuery.isVisible(UUID.randomUUID())).isFalse();
    }
}
