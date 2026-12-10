package com.petsitter.application.service.supply;

import com.petsitter.domain.model.supply.ForbiddenKeywordAudit;
import com.petsitter.domain.repository.supply.ForbiddenKeywordAuditRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.UUID;

/** 敏感詞稽核（SD-SUPPLY §7、AC-3.8）：與異動同交易（{@code MANDATORY}），append-only。 */
@Component
@RequiredArgsConstructor
public class ForbiddenKeywordAuditWriter {

    private final ForbiddenKeywordAuditRepository repository;

    @Transactional(propagation = Propagation.MANDATORY)
    public void write(String action, UUID keywordId, String keyword, UUID operatorUserId, OffsetDateTime at) {
        repository.insert(ForbiddenKeywordAudit.builder()
                .id(UUID.randomUUID())
                .action(action)
                .keywordId(keywordId)
                .keyword(keyword)
                .operatorUserId(operatorUserId)
                .createdAt(at)
                .build());
    }
}
