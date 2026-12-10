package com.petsitter.application.service.supply;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/** 標籤 / 服務區域子表（SD-SUPPLY §5.1）：整組刪除後依去重後順序重建（{@code sort_order} 0 起）；讀取依 {@code sort_order}。 */
@Component
@RequiredArgsConstructor
public class PublicProfileChildStore {

    public record Area(String city, String district) {
    }

    private final NamedParameterJdbcTemplate jdbc;

    /** 呼叫端須持有該公開檔案列鎖（{@link PublicProfileRowLocker}）。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void replace(UUID profileId, List<String> tags, List<Area> areas) {
        Map<String, Object> p = Map.of("pid", profileId);
        jdbc.update("DELETE FROM sitter_profile_tags WHERE profile_id = :pid", p);
        jdbc.update("DELETE FROM sitter_profile_service_areas WHERE profile_id = :pid", p);
        for (int i = 0; i < tags.size(); i++) {
            jdbc.update("INSERT INTO sitter_profile_tags (id, profile_id, sort_order, tag) VALUES (:id, :pid, :o, :t)",
                    Map.of("id", UUID.randomUUID(), "pid", profileId, "o", i, "t", tags.get(i)));
        }
        for (int i = 0; i < areas.size(); i++) {
            jdbc.update("""
                    INSERT INTO sitter_profile_service_areas (id, profile_id, sort_order, city, district)
                    VALUES (:id, :pid, :o, :c, :d)""",
                    Map.of("id", UUID.randomUUID(), "pid", profileId, "o", i, "c", areas.get(i).city(),
                            "d", areas.get(i).district()));
        }
    }

    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public List<String> tags(UUID profileId) {
        return jdbc.queryForList("SELECT tag FROM sitter_profile_tags WHERE profile_id = :pid ORDER BY sort_order",
                Map.of("pid", profileId), String.class);
    }

    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public List<Area> areas(UUID profileId) {
        return jdbc.query("SELECT city, district FROM sitter_profile_service_areas WHERE profile_id = :pid ORDER BY sort_order",
                Map.of("pid", profileId), (rs, i) -> new Area(rs.getString("city"), rs.getString("district")));
    }
}
