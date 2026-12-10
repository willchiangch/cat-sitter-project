package com.petsitter.application.port.transitional;

import com.petsitter.application.port.AccountQuery;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** SD-IDENTITY 未重建前的過渡實作（SD-TRUST §2.4）：讀 {@code users}，單次查詢、≤ 200 筆。 */
@Component
@RequiredArgsConstructor
public class TransitionalAccountQuery implements AccountQuery {

    private final NamedParameterJdbcTemplate jdbc;

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public Map<UUID, AccountSummary> findSummaries(Set<UUID> userIds) {
        if (userIds.size() > MAX_BATCH) {
            throw new IllegalStateException("findSummaries batch too large: " + userIds.size());
        }
        Map<UUID, AccountSummary> out = new HashMap<>();
        if (userIds.isEmpty()) {
            return out;
        }
        jdbc.query("SELECT id, email, full_name, is_deleted FROM users WHERE id IN (:ids)", Map.of("ids", userIds),
                rs -> {
                    out.put(rs.getObject("id", UUID.class), new AccountSummary(rs.getString("email"),
                            rs.getString("full_name"), rs.getBoolean("is_deleted")));
                });
        return out;
    }
}
