package com.petsitter.application.exception;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/** 信任風控模組業務例外（SD-TRUST §6.5）：帶 {@link KycErrorCode} 與 payload，由 {@code TrustExceptionHandler} 對映。 */
public class KycException extends RuntimeException {

    private final KycErrorCode code;
    private final Map<String, Object> payload;

    public KycException(KycErrorCode code) {
        this(code, Map.of());
    }

    public KycException(KycErrorCode code, Map<String, Object> payload) {
        super(code.name());
        this.code = code;
        Map<String, Object> copy = new LinkedHashMap<>();
        if (payload != null) {
            payload.forEach((k, v) -> {
                if (v != null) {
                    copy.put(k, v);
                }
            });
        }
        this.payload = Collections.unmodifiableMap(copy);
    }

    public static KycException notFound() {
        return new KycException(KycErrorCode.NOT_FOUND);
    }

    public static KycException validation(String field) {
        return new KycException(KycErrorCode.VALIDATION_FAILED, Map.of("field", field));
    }

    public static KycException validation(String field, Map<String, Object> extra) {
        Map<String, Object> p = new LinkedHashMap<>();
        p.put("field", field);
        p.putAll(extra);
        return new KycException(KycErrorCode.VALIDATION_FAILED, p);
    }

    public static KycException stateConflict(Object currentStatus) {
        return new KycException(KycErrorCode.KYC_STATE_CONFLICT, Map.of("currentStatus", String.valueOf(currentStatus)));
    }

    public KycErrorCode getCode() {
        return code;
    }

    public Map<String, Object> getPayload() {
        return payload;
    }
}
