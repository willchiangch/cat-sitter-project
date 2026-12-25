package com.petsitter.supply;

import com.petsitter.application.dto.FavoriteSitterDto;
import com.petsitter.application.dto.ReferralCandidateDto;
import com.petsitter.application.service.FavoriteSitterService;
import com.petsitter.application.service.ReferralService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/** SD-SUPPLY §10.1 ReferralCandidateIntegrationTest、FavoriteSitterIntegrationTest（過渡改寫，§2.5 / §8.4）。 */
@DisplayName("SD-SUPPLY ReferralCandidateIntegrationTest / FavoriteSitterIntegrationTest（過渡改寫）")
class ReferralAndFavoriteIntegrationTest extends SupplyIntegrationTestBase {

    @Autowired
    private ReferralService referralService;
    @Autowired
    private FavoriteSitterService favoriteSitterService;

    private UUID ok() {
        UUID s = newSitter("VERIFIED");
        fx.visible(s, true);
        return s;
    }

    private void trust(UUID a, UUID b) {
        jdbc.update("INSERT INTO trust_relationships (id, requester_id, target_id, status) VALUES (?, ?, ?, 'ACCEPTED')", UUID.randomUUID(), a, b);
    }

    @Test
    @DisplayName("SD-SUPPLY §2.5 轉介候選 available：隱藏、KYC 未通過、停權、訂閱鎖定各 → false；四者皆通過 → true；不讀 is_open")
    void referralAvailability() {
        UUID allOk = ok();
        UUID hidden = newSitter("VERIFIED");
        UUID notKyc = newSitter("PENDING_REVIEW");
        fx.visible(notKyc, true);
        UUID suspended = newSitter("SUSPENDED");
        fx.visible(suspended, true);
        UUID locked = ok();
        lockSubscription(locked);
        for (UUID c : List.of(allOk, hidden, notKyc, suspended, locked)) {
            trust(sitter, c);
        }
        fx.declinedOrder(owner, sitter); // SD-TRUST §2.6.1 P10-0：候選查詢需呼叫者婉拒過該飼主的訂單
        Map<UUID, Boolean> m = referralService.getReferralCandidates(sitter, owner).stream()
                .collect(Collectors.toMap(ReferralCandidateDto::getSitterId, ReferralCandidateDto::isAvailable));
        assertThat(m).containsEntry(allOk, true).containsEntry(hidden, false).containsEntry(notKyc, false)
                .containsEntry(suspended, false).containsEntry(locked, false);
    }

    @Test
    @DisplayName("SD-SUPPLY §8.4 我的最愛 hidden = 不在 findVisibleIds；名稱 / 頭像取 findCards（未設定名稱退回帳號名稱）；KYC 與停權不影響 hidden")
    void favorites() {
        UUID visible = ok();
        jdbc.update("UPDATE sitter_public_profiles SET display_name = '公開名', avatar_object_key = ? WHERE sitter_id = ?",
                "avatars/" + visible + "/a.jpg", visible);
        UUID hidden = newSitter("VERIFIED");
        jdbc.update("UPDATE users SET full_name = '帳號名' WHERE id = ?", hidden);
        for (UUID s : List.of(visible, hidden)) {
            jdbc.update("INSERT INTO favorite_sitters (id, owner_id, sitter_id) VALUES (?, ?, ?)", UUID.randomUUID(), owner, s);
        }
        Map<UUID, FavoriteSitterDto> m = favoriteSitterService.listFavorites(owner).stream()
                .collect(Collectors.toMap(FavoriteSitterDto::getSitterId, Function.identity()));
        assertThat(m.get(visible).isHidden()).isFalse();
        assertThat(m.get(visible).getDisplayName()).isEqualTo("公開名");
        assertThat(m.get(visible).getAvatarUrl()).endsWith("avatars/" + visible + "/a.jpg");
        assertThat(m.get(hidden).isHidden()).isTrue();
        assertThat(m.get(hidden).getDisplayName()).isEqualTo("帳號名");
        assertThat(m.get(hidden).getAvatarUrl()).isNull();
    }
}
