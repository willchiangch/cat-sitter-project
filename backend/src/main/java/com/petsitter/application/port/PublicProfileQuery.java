package com.petsitter.application.port;

import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * 保母公開檔案查詢（SD-SUPPLY §2.3 / §2.4.1；SD-ORDER §2.4.2）。唯讀、不取鎖；批次方法上限 200（超過拋
 * {@link IllegalStateException}，屬程式錯誤 → 500）。
 */
public interface PublicProfileQuery {

    int MAX_BATCH = 200;

    /** 委派 {@code SitterAccountQuery.isActiveSitter}：E1 / E31 / SP5 的 404 判斷。 */
    boolean sitterExists(UUID sitterId);

    /** 有列且 {@code visibility = PUBLIC}；無列 → false。 */
    boolean isVisible(UUID sitterId);

    /** 只回公開檔案顯示名稱（不論 PUBLIC / HIDDEN），不含帳號名稱退回（DN-1 完整退回見 {@code UserDisplayQuery}）。 */
    Optional<String> findDisplayName(UUID sitterId);

    Map<UUID, String> findDisplayNames(Set<UUID> sitterIds);

    Set<UUID> findVisibleIds(Set<UUID> sitterIds);

    Map<UUID, ProfileCard> findCards(Set<UUID> sitterIds);

    /** 我的最愛等清單用（{@code displayName}、{@code avatarUrl} 皆可為 null）。 */
    record ProfileCard(String displayName, String avatarUrl) {
    }
}
