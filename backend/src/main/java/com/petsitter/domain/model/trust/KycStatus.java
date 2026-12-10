package com.petsitter.domain.model.trust;

/** 保母認證狀態（PRD-017 §5 五值；SD-TRUST §3.1）。{@code kyc_standings} 無列 = {@link #UNVERIFIED}。 */
public enum KycStatus {
    UNVERIFIED, PENDING_REVIEW, VERIFIED, REJECTED, SUSPENDED
}
