package com.petsitter.domain.repository.supply;

import com.petsitter.domain.model.supply.ForbiddenKeywordAudit;
import com.petsitter.domain.repository.AppendOnlyInsert;
import com.petsitter.domain.repository.AppendOnlyRepository;

import java.util.List;
import java.util.UUID;

/** 稽核實體：append-only（SD-GLOBAL-SPEC §4.3、SD-SUPPLY §7）。 */
public interface ForbiddenKeywordAuditRepository extends AppendOnlyRepository<ForbiddenKeywordAudit, UUID>,
        AppendOnlyInsert<ForbiddenKeywordAudit> {

    List<ForbiddenKeywordAudit> findByKeywordIdOrderByCreatedAtAscIdAsc(UUID keywordId);
}
