package com.petsitter.domain.repository.trust;

import com.petsitter.domain.model.trust.KycRecord;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

/** {@code kyc_records}：只准 SD-TRUST 模組使用（{@code TrustModuleBoundaryArchTest}）。 */
public interface KycRecordRepository extends JpaRepository<KycRecord, UUID> {

    List<KycRecord> findBySitterIdOrderBySubmittedAtAscIdAsc(UUID sitterId);
}
