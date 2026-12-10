package com.petsitter.application.service.supply;

import com.petsitter.application.port.PublicProfileQuery;
import com.petsitter.application.port.SitterAccountQuery;
import com.petsitter.domain.model.supply.SitterPublicProfile;
import com.petsitter.domain.repository.supply.SitterPublicProfileRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * SD-SUPPLY §2.3 / §2.4.1 {@link PublicProfileQuery} 正式實作（取代 {@code TransitionalPublicProfileQuery}）。只依賴 Repository 與
 * {@link SitterAccountQuery}，不得依賴 {@code PublicProfileViewService}（避免 SP5 → SitterBookabilityQuery → BookingRules → 本類的
 * bean 循環）。批次方法各 1 次查詢、上限 200。
 */
@Service
@RequiredArgsConstructor
public class PublicProfileQueryImpl implements PublicProfileQuery {

    private final SitterAccountQuery sitterAccountQuery;
    private final SitterPublicProfileRepository repository;
    private final PublicObjectStorage publicStorage;

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public boolean sitterExists(UUID sitterId) {
        return sitterAccountQuery.isActiveSitter(sitterId);
    }

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public boolean isVisible(UUID sitterId) {
        return repository.findBySitterId(sitterId).map(p -> SitterPublicProfile.PUBLIC.equals(p.getVisibility())).orElse(false);
    }

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public Optional<String> findDisplayName(UUID sitterId) {
        return Optional.ofNullable(findDisplayNames(Set.of(sitterId)).get(sitterId));
    }

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public Map<UUID, String> findDisplayNames(Set<UUID> sitterIds) {
        Map<UUID, String> out = new HashMap<>();
        for (SitterPublicProfile p : load(sitterIds)) {
            if (p.getDisplayName() != null && !p.getDisplayName().isBlank()) {
                out.put(p.getSitterId(), p.getDisplayName());
            }
        }
        return out;
    }

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public Set<UUID> findVisibleIds(Set<UUID> sitterIds) {
        Set<UUID> out = new HashSet<>();
        for (SitterPublicProfile p : load(sitterIds)) {
            if (SitterPublicProfile.PUBLIC.equals(p.getVisibility())) {
                out.add(p.getSitterId());
            }
        }
        return out;
    }

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public Map<UUID, ProfileCard> findCards(Set<UUID> sitterIds) {
        Map<UUID, ProfileCard> out = new HashMap<>();
        for (SitterPublicProfile p : load(sitterIds)) {
            out.put(p.getSitterId(), new ProfileCard(p.getDisplayName(),
                    p.getAvatarObjectKey() == null ? null : publicStorage.publicUrl(p.getAvatarObjectKey())));
        }
        return out;
    }

    private Iterable<SitterPublicProfile> load(Set<UUID> sitterIds) {
        if (sitterIds.size() > MAX_BATCH) {
            throw new IllegalStateException("PublicProfileQuery batch too large: " + sitterIds.size());
        }
        return sitterIds.isEmpty() ? Set.of() : repository.findBySitterIdIn(sitterIds);
    }
}
