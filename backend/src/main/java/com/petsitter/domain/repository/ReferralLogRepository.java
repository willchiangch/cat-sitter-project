package com.petsitter.domain.repository;

import com.petsitter.domain.model.ReferralLog;
import org.springframework.stereotype.Repository;

import java.util.UUID;

@Repository
/** 稽核實體：append-only（SD-GLOBAL-SPEC §4.3、NFR-003 SEC-AUDIT-3）。 */
public interface ReferralLogRepository extends AppendOnlyRepository<ReferralLog, UUID>, AppendOnlyInsert<ReferralLog> {

    /** SD-TRUST §2.6.1 P10-0（CQ-19）：同一訂單只能轉介一次；order_id 無索引，MVP 量級可接受（P10-4 建唯一索引）。 */
    boolean existsByOrderId(UUID orderId);
}
