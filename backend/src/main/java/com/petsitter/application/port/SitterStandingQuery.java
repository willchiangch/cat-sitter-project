package com.petsitter.application.port;

import com.petsitter.domain.model.trust.KycStatus;

import java.util.Collection;
import java.util.Map;
import java.util.UUID;

/**
 * 保母認證 / 停權查詢（SD-TRUST §2.3.1，SD-ORDER §2.4.2、SD-SUPPLY §2.4.2 的唯一資料來源）。唯讀、不取鎖；
 * {@code kyc_standings} 無列 → {@code UNVERIFIED}；不檢查保母 profile 是否存在、不揭露原因。
 */
public interface SitterStandingQuery {

    /** {@link #getAll} 單次上限（超過拋 {@link IllegalStateException}，屬程式錯誤 → 500）。 */
    int MAX_BATCH = 200;

    SitterStanding get(UUID sitterId);

    /** 單次 {@code WHERE sitter_id = ANY(:ids)}；每個輸入 id 都有值。 */
    Map<UUID, SitterStanding> getAll(Collection<UUID> sitterIds);

    /**
     * {@code kycStatus} 回原值（含 {@code SUSPENDED}）；{@code suspended} = {@code kycStatus == SUSPENDED}。
     * 呼叫端一律用 {@link #kycPassed()} 判斷「KYC 已通過」、用 {@code suspended} 判斷停權，不得比對字串。
     */
    record SitterStanding(KycStatus kycStatus, boolean suspended) {

        public static SitterStanding of(KycStatus status) {
            return new SitterStanding(status, status == KycStatus.SUSPENDED);
        }

        /** {@code VERIFIED} 或 {@code SUSPENDED}。 */
        public boolean kycPassed() {
            return kycStatus == KycStatus.VERIFIED || kycStatus == KycStatus.SUSPENDED;
        }
    }
}
