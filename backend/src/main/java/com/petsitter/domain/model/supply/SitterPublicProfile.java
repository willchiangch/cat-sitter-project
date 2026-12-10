package com.petsitter.domain.model.supply;

import com.petsitter.domain.model.VersionedEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import lombok.experimental.SuperBuilder;

import java.util.UUID;

/**
 * 保母公開檔案（SD-SUPPLY §5.1，一保母一列；無列 = HIDDEN、顯示名稱未儲存）。列由 {@code PublicProfileRowLocker} 以
 * {@code INSERT ... ON CONFLICT DO NOTHING} 建立後 {@code FOR NO KEY UPDATE}；{@code @Version} 只作最後防線。
 * 標籤 / 服務區域子表由 {@code PublicProfileChildStore} 以整組取代寫入。
 */
@Entity
@Table(name = "sitter_public_profiles")
@Getter
@Setter
@SuperBuilder
@NoArgsConstructor
public class SitterPublicProfile extends VersionedEntity {

    public static final String PUBLIC = "PUBLIC";
    public static final String HIDDEN = "HIDDEN";

    @Column(name = "sitter_id", nullable = false, updatable = false)
    private UUID sitterId;

    @Column(name = "display_name", length = 20)
    private String displayName;

    @Column(name = "bio", length = 1000)
    private String bio;

    @Column(name = "avatar_object_key", length = 200)
    private String avatarObjectKey;

    @Column(name = "visibility", nullable = false, length = 10)
    private String visibility;
}
