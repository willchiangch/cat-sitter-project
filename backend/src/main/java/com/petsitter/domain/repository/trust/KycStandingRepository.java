package com.petsitter.domain.repository.trust;

import com.petsitter.domain.model.trust.KycStanding;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** {@code kyc_standings}：只准 SD-TRUST 模組使用（{@code TrustModuleBoundaryArchTest}）。 */
public interface KycStandingRepository extends JpaRepository<KycStanding, UUID> {

    Optional<KycStanding> findBySitterId(UUID sitterId);

    List<KycStanding> findBySitterIdIn(Collection<UUID> sitterIds);
}
