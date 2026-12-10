package com.petsitter.application.exception;

/** 呼叫需持有 {@code kyc_standings} 列鎖的方法卻未持有（程式錯誤 → 500，SD-TRUST §6.5）。 */
public class KycStandingLockNotHeldException extends IllegalStateException {

    public KycStandingLockNotHeldException(String message) {
        super(message);
    }
}
