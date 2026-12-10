package com.petsitter.domain.repository.supply;

import com.petsitter.domain.model.supply.SitterPublicProfile;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** {@code sitter_public_profiles}：只准 SD-SUPPLY 模組使用。 */
public interface SitterPublicProfileRepository extends JpaRepository<SitterPublicProfile, UUID> {

    Optional<SitterPublicProfile> findBySitterId(UUID sitterId);

    List<SitterPublicProfile> findBySitterIdIn(Collection<UUID> sitterIds);
}
