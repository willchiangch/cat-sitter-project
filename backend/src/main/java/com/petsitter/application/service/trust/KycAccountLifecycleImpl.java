package com.petsitter.application.service.trust;

import com.petsitter.application.port.KycAccountLifecycle;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * SD-TRUST §2.3.2：在 SD-IDENTITY 的註銷交易內寫 {@code account_closed_at}（只填 NULL，不改已有值）。對非保母帳號寫入一列
 * 也無副作用（KC1 只看有紀錄者）。不刪檔，交下一次 KC1。
 */
@Service
@RequiredArgsConstructor
public class KycAccountLifecycleImpl implements KycAccountLifecycle {

    private final JdbcTemplate jdbc;

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void onAccountClosed(UUID userId, OffsetDateTime closedAt) {
        jdbc.update("""
                INSERT INTO kyc_standings (sitter_id, account_closed_at) VALUES (?, ?)
                ON CONFLICT (sitter_id) DO UPDATE
                   SET account_closed_at = COALESCE(kyc_standings.account_closed_at, EXCLUDED.account_closed_at)
                """, userId, closedAt);
    }
}
