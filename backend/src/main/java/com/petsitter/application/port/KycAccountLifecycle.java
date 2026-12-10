package com.petsitter.application.port;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * 帳號註銷 hook（SD-TRUST §2.3.2，給 SD-IDENTITY 呼叫）。傳播 {@code MANDATORY}：所有把 {@code users.is_deleted} 設為 true
 * 的路徑都必須在同一交易呼叫。不刪檔（交下一次 KC1）。
 */
public interface KycAccountLifecycle {

    void onAccountClosed(UUID userId, OffsetDateTime closedAt);
}
