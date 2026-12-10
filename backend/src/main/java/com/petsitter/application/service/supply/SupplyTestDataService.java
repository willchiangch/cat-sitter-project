package com.petsitter.application.service.supply;

import com.petsitter.application.exception.TestDataException;
import com.petsitter.application.port.UserDisplayQuery;
import com.petsitter.domain.model.supply.ForbiddenKeywordAudit;
import com.petsitter.domain.repository.supply.ForbiddenKeywordAuditRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** SD-SUPPLY ST1 / ST2（{@code X-Internal-Secret}；只對 {@code @e2e-journey.test} 帳號，否則 404）。 */
@Service
@RequiredArgsConstructor
public class SupplyTestDataService {

    private final UserDisplayQuery userDisplayQuery;
    private final PublicProfileTestSupport testSupport;
    private final ForbiddenKeywordAuditRepository auditRepository;

    /** ST1。 */
    public Map<String, Object> avatarObjects(UUID sitterId) {
        if (sitterId == null || !userDisplayQuery.isTestAccount(sitterId)) {
            throw TestDataException.notFound();
        }
        List<Map<String, Object>> objects = testSupport.listAvatarObjects(sitterId).stream().map(o -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("objectKey", o.key());
            m.put("contentType", o.contentType());
            m.put("sizeBytes", o.sizeBytes());
            m.put("createdAt", o.createdAt());
            return m;
        }).toList();
        return Map.of("objects", objects);
    }

    /** ST2：該詞任何稽核列的操作者不是測試帳號 → 404（無稽核列亦 404）。 */
    @Transactional(readOnly = true)
    public Map<String, Object> keywordAudits(UUID keywordId) {
        List<ForbiddenKeywordAudit> audits = auditRepository.findByKeywordIdOrderByCreatedAtAscIdAsc(keywordId);
        if (audits.isEmpty() || audits.stream().anyMatch(a -> !userDisplayQuery.isTestAccount(a.getOperatorUserId()))) {
            throw TestDataException.notFound();
        }
        return Map.of("audits", audits.stream().map(a -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("action", a.getAction());
            m.put("operatorUserId", a.getOperatorUserId());
            m.put("keywordId", a.getKeywordId());
            m.put("keyword", a.getKeyword());
            m.put("createdAt", a.getCreatedAt());
            return m;
        }).toList());
    }
}
