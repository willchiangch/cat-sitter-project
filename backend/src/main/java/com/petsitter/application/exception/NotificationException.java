package com.petsitter.application.exception;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 通知模組業務例外（SD-NOTIFY §6.1 / §6.4）：只用共用碼 {@code VALIDATION_FAILED} / {@code NOT_FOUND} / {@code FORBIDDEN} /
 * {@code ROLE_MISMATCH}，由 {@code NotificationExceptionHandler}（模組 advice）與 {@code GlobalExceptionHandler}（後備）對映。
 */
public class NotificationException extends RuntimeException {

    private final CommonErrorCode code;
    private final Map<String, Object> payload;

    private NotificationException(CommonErrorCode code, Map<String, Object> payload) {
        super(code.name());
        this.code = code;
        this.payload = payload == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(payload));
    }

    public static NotificationException validation(String field) {
        return new NotificationException(CommonErrorCode.VALIDATION_FAILED, Map.of("field", field));
    }

    public static NotificationException notFound() {
        return new NotificationException(CommonErrorCode.NOT_FOUND, Map.of());
    }

    public static NotificationException forbidden() {
        return new NotificationException(CommonErrorCode.FORBIDDEN, Map.of());
    }

    public static NotificationException roleMismatch() {
        return new NotificationException(CommonErrorCode.ROLE_MISMATCH, Map.of());
    }

    public CommonErrorCode getCode() {
        return code;
    }

    public Map<String, Object> getPayload() {
        return payload;
    }
}
