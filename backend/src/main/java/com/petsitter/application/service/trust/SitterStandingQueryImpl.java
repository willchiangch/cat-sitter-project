package com.petsitter.application.service.trust;

import com.petsitter.application.port.SitterStandingQuery;
import com.petsitter.domain.model.trust.KycStanding;
import com.petsitter.domain.model.trust.KycStatus;
import com.petsitter.domain.repository.trust.KycStandingRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** SD-TRUST §2.3.1 {@code SitterStandingQuery} 正式實作（取代過渡 {@code TransitionalSitterStandingQuery}）。 */
@Service
@RequiredArgsConstructor
public class SitterStandingQueryImpl implements SitterStandingQuery {

    private final KycStandingRepository repository;

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public SitterStanding get(UUID sitterId) {
        return repository.findBySitterId(sitterId).map(s -> SitterStanding.of(s.getKycStatus()))
                .orElse(SitterStanding.of(KycStatus.UNVERIFIED));
    }

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public Map<UUID, SitterStanding> getAll(Collection<UUID> sitterIds) {
        Set<UUID> ids = new LinkedHashSet<>(sitterIds);
        if (ids.size() > MAX_BATCH) {
            throw new IllegalStateException("SitterStandingQuery.getAll batch too large: " + ids.size());
        }
        Map<UUID, SitterStanding> out = new LinkedHashMap<>();
        ids.forEach(id -> out.put(id, SitterStanding.of(KycStatus.UNVERIFIED)));
        if (ids.isEmpty()) {
            return out;
        }
        for (KycStanding s : repository.findBySitterIdIn(ids)) {
            out.put(s.getSitterId(), SitterStanding.of(s.getKycStatus()));
        }
        return out;
    }
}
