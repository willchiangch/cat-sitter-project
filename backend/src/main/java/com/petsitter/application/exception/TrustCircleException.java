package com.petsitter.application.exception;

import org.springframework.http.HttpStatus;

import java.util.Map;

/**
 * PRD-010 信任圈與轉介例外：{@code GlobalExceptionHandler.handleTrustCircle} 依 {@code status} / {@code error} 原樣輸出；
 * 可選 {@code payload}（SD-TRUST §2.6.1 P10-0：{@code field}、{@code max}）。
 */
public class TrustCircleException extends RuntimeException {
    private final HttpStatus status;
    private final String error;
    private final Map<String, Object> payload;

    public TrustCircleException(HttpStatus status, String error, String message) {
        this(status, error, message, null);
    }

    public TrustCircleException(HttpStatus status, String error, String message, Map<String, Object> payload) {
        super(message);
        this.status = status;
        this.error = error;
        this.payload = payload == null ? null : java.util.Collections.unmodifiableMap(new java.util.LinkedHashMap<>(payload));
    }

    /** 400 {@code VALIDATION_FAILED}，payload 至少含 {@code field}。 */
    public static TrustCircleException validation(String field, String message, Map<String, Object> extra) {
        Map<String, Object> p = new java.util.LinkedHashMap<>();
        p.put("field", field);
        if (extra != null) {
            p.putAll(extra);
        }
        return new TrustCircleException(HttpStatus.BAD_REQUEST, CommonErrorCode.VALIDATION_FAILED.name(), message, p);
    }

    public HttpStatus getStatus() {
        return status;
    }

    public String getError() {
        return error;
    }

    public Map<String, Object> getPayload() {
        return payload;
    }
}
