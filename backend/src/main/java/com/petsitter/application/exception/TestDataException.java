package com.petsitter.application.exception;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 測試支援端點（{@code /api/internal/test-data/**}，SD-ORDER §10.4）的錯誤：只用共用碼（{@code FORBIDDEN} /
 * {@code NOT_FOUND} / {@code VALIDATION_FAILED}），由 {@link GlobalExceptionHandler} 轉成 §2.6 格式。
 */
public class TestDataException extends RuntimeException {

    private final CommonErrorCode code;
    private final Map<String, Object> payload;

    private TestDataException(CommonErrorCode code, Map<String, Object> payload) {
        super(code.name());
        this.code = code;
        this.payload = payload == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(payload));
    }

    /** 非 {@code @e2e-journey.test} 帳號的建立請求 → 403 {@code FORBIDDEN}。 */
    public static TestDataException forbidden() {
        return new TestDataException(CommonErrorCode.FORBIDDEN, Map.of());
    }

    /** 目標帳號不存在或不是測試帳號 → 404 {@code NOT_FOUND}。 */
    public static TestDataException notFound() {
        return new TestDataException(CommonErrorCode.NOT_FOUND, Map.of());
    }

    /** 400 {@code VALIDATION_FAILED}，payload 帶 {@code field}。 */
    public static TestDataException validation(String field) {
        return new TestDataException(CommonErrorCode.VALIDATION_FAILED, Map.of("field", field));
    }

    public CommonErrorCode getCode() {
        return code;
    }

    public Map<String, Object> getPayload() {
        return payload;
    }
}
