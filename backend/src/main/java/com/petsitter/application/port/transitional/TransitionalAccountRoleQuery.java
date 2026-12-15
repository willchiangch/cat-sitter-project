package com.petsitter.application.port.transitional;

import com.petsitter.application.port.AccountRoleQuery;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

/** SD-IDENTITY 未撰寫前的過渡實作（SD-NOTIFY §2.4.2）：{@code SELECT type FROM profiles WHERE user_id = ?}，{@code CLIENT} → {@code OWNER}。 */
@Component
@RequiredArgsConstructor
public class TransitionalAccountRoleQuery implements AccountRoleQuery {

    private final JdbcTemplate jdbc;

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public Set<String> profileRoles(UUID userId) {
        Set<String> out = new HashSet<>();
        for (String t : jdbc.queryForList("SELECT type FROM profiles WHERE user_id = ?", String.class, userId)) {
            if ("CLIENT".equals(t) || "OWNER".equals(t)) {
                out.add("OWNER");
            } else if ("SITTER".equals(t)) {
                out.add("SITTER");
            }
        }
        return out;
    }
}
