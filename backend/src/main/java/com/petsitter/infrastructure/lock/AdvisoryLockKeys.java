package com.petsitter.infrastructure.lock;

/**
 * {@code pg_advisory_xact_lock(int, int)} 第一個參數（命名空間）的集中登記處（SD-SUPPLY §8.1 / §8.4）。新增命名空間須在此登記。
 */
public final class AdvisoryLockKeys {

    /** SD-000 單一 session：同一使用者的 refresh token 換發（{@link AdvisoryLockService}）。 */
    public static final int USER_SESSION = 7001;

    /** SD-SUPPLY SK2：敏感詞新增序列化（常數鍵 {@code (7002, 0)}）。 */
    public static final int FORBIDDEN_KEYWORD_ADD = 7002;

    private AdvisoryLockKeys() {
    }
}
