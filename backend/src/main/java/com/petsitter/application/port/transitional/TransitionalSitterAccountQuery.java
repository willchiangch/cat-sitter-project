package com.petsitter.application.port.transitional;

import com.petsitter.application.port.SitterAccountQuery;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/**
 * SD-IDENTITY 未重建前的過渡實作（SD-TRUST M26、SD-SUPPLY §2.4.2；兩 SD 共用）：帳號存在、{@code users.is_deleted = false}
 * 且有 {@code profiles.type = 'SITTER'}。單次查詢。
 */
@Component
@RequiredArgsConstructor
public class TransitionalSitterAccountQuery implements SitterAccountQuery {

    private final JdbcTemplate jdbc;

    @Override
    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    public boolean isActiveSitter(UUID userId) {
        if (userId == null) {
            return false;
        }
        Boolean active = jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM users u JOIN profiles p ON p.user_id = u.id AND p.type = 'SITTER'
                                WHERE u.id = ? AND u.is_deleted = false)""", Boolean.class, userId);
        return Boolean.TRUE.equals(active);
    }
}
