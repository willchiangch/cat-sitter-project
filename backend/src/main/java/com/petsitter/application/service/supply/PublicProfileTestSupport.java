package com.petsitter.application.service.supply;

import com.petsitter.application.common.text.TextRules;
import com.petsitter.domain.model.supply.SitterPublicProfile;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * SD-SUPPLY §2.3 / §10.2 測試支援（只給 test-data / cleanup）。
 * <ul>
 *   <li>{@link #forceVisibility}：{@code sitter-setup.profileVisible}；{@code true} 時名稱未儲存者先補名稱再設 PUBLIC（D-9）</li>
 *   <li>{@link #setDisplayName}：{@code sitter-setup.publicDisplayName}（不做敏感詞檢查）</li>
 *   <li>{@link #cleanup}：刪子表 → 公開檔案 → 測試 ADMIN 的敏感詞稽核 → 敏感詞（專用 JdbcTemplate，不經 AppendOnlyRepository）</li>
 * </ul>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class PublicProfileTestSupport {

    static final String FALLBACK_NAME = "測試保母";

    private final NamedParameterJdbcTemplate jdbc;
    private final PublicObjectStorage publicStorage;

    @Transactional(propagation = Propagation.REQUIRED)
    public void setDisplayName(UUID sitterId, String displayName) {
        String name = TextRules.stripToNull(displayName);
        ensureRow(sitterId);
        jdbc.update("UPDATE sitter_public_profiles SET display_name = :n, updated_at = now() WHERE sitter_id = :id",
                params("id", sitterId, "n", name == null ? null : truncate(name)));
    }

    @Transactional(propagation = Propagation.REQUIRED)
    public void forceVisibility(UUID sitterId, boolean visible, String displayNameIfMissing) {
        ensureRow(sitterId);
        if (visible) {
            String current = jdbc.queryForObject("SELECT display_name FROM sitter_public_profiles WHERE sitter_id = :id",
                    Map.of("id", sitterId), String.class);
            if (current == null) {
                String name = TextRules.stripToNull(displayNameIfMissing);
                jdbc.update("UPDATE sitter_public_profiles SET display_name = :n WHERE sitter_id = :id",
                        params("id", sitterId, "n", name == null ? FALLBACK_NAME : truncate(name)));
            }
        }
        jdbc.update("UPDATE sitter_public_profiles SET visibility = :v, updated_at = now() WHERE sitter_id = :id",
                Map.of("id", sitterId, "v", visible ? SitterPublicProfile.PUBLIC : SitterPublicProfile.HIDDEN));
    }

    /** ST1：列出 {@code avatars/{sitterId}/} 下所有物件（含未被參照者）。 */
    public List<PublicObjectStorage.StoredObject> listAvatarObjects(UUID sitterId) {
        List<PublicObjectStorage.StoredObject> out = new ArrayList<>();
        String token = null;
        do {
            PublicObjectStorage.ObjectPage page = publicStorage.list("avatars/" + sitterId + "/", token);
            out.addAll(page.objects());
            token = page.nextPageToken();
        } while (token != null);
        return out;
    }

    /** 須在 SD-ORDER cleanup 刪 {@code users} 之前、同一 DB 交易內呼叫；commit 後再呼叫 {@link #deleteAvatarPrefixes}。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void cleanup(Set<UUID> sitterIds, Set<UUID> testAdminIds) {
        if (!sitterIds.isEmpty()) {
            Map<String, Object> ids = Map.of("ids", sitterIds);
            String profiles = "(SELECT id FROM sitter_public_profiles WHERE sitter_id IN (:ids))";
            jdbc.update("DELETE FROM sitter_profile_tags WHERE profile_id IN " + profiles, ids);
            jdbc.update("DELETE FROM sitter_profile_service_areas WHERE profile_id IN " + profiles, ids);
            jdbc.update("DELETE FROM sitter_public_profiles WHERE sitter_id IN (:ids)", ids);
        }
        if (!testAdminIds.isEmpty()) {
            Map<String, Object> admins = Map.of("ids", testAdminIds);
            jdbc.update("""
                    DELETE FROM forbidden_keyword_audits
                     WHERE operator_user_id IN (:ids)
                        OR keyword_id IN (SELECT id FROM forbidden_keywords WHERE created_by IN (:ids))""", admins);
            jdbc.update("DELETE FROM forbidden_keywords WHERE created_by IN (:ids)", admins);
        }
    }

    /** commit 後交易外：刪 {@code avatars/{sitterId}/} 整個前綴（含被更換的舊物件與孤兒）；失敗只記 log。 */
    public void deleteAvatarPrefixes(Set<UUID> sitterIds) {
        for (UUID id : sitterIds) {
            try {
                for (PublicObjectStorage.StoredObject o : listAvatarObjects(id)) {
                    publicStorage.delete(o.key(), null);
                }
            } catch (RuntimeException e) {
                log.warn("cleanup-e2e-journeys: delete avatar prefix failed for {}", id);
            }
        }
    }

    private void ensureRow(UUID sitterId) {
        jdbc.update("INSERT INTO sitter_public_profiles (id, sitter_id) VALUES (:pid, :id) ON CONFLICT (sitter_id) DO NOTHING",
                Map.of("pid", UUID.randomUUID(), "id", sitterId));
    }

    /** 帳號名稱 strip 後前 20 字（code point）。 */
    static String truncate(String name) {
        int[] cps = name.codePoints().toArray();
        return cps.length <= ProfileSaveRequestParser.NAME_MAX ? name
                : new String(cps, 0, ProfileSaveRequestParser.NAME_MAX);
    }

    private static Map<String, Object> params(String k1, Object v1, String k2, Object v2) {
        Map<String, Object> m = new java.util.HashMap<>();
        m.put(k1, v1);
        m.put(k2, v2);
        return m;
    }
}
