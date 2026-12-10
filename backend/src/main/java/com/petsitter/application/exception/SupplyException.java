package com.petsitter.application.exception;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/** 保母供給模組業務例外（SD-SUPPLY §6.4）：帶 {@link SupplyErrorCode} 與 payload，由 {@code SupplyExceptionHandler} 對映。 */
public class SupplyException extends RuntimeException {

    private final SupplyErrorCode code;
    private final Map<String, Object> payload;

    public SupplyException(SupplyErrorCode code) {
        this(code, Map.of());
    }

    public SupplyException(SupplyErrorCode code, Map<String, Object> payload) {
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

    public static SupplyException notFound() {
        return new SupplyException(SupplyErrorCode.NOT_FOUND);
    }

    public static SupplyException validation(String field) {
        return new SupplyException(SupplyErrorCode.VALIDATION_FAILED, Map.of("field", field));
    }

    /** {@code extra} 的 null 值不輸出（例：{@code index} 只在陣列項目錯誤時帶）。 */
    public static SupplyException validation(String field, Map<String, Object> extra) {
        Map<String, Object> p = new LinkedHashMap<>();
        p.put("field", field);
        p.putAll(extra);
        return new SupplyException(SupplyErrorCode.VALIDATION_FAILED, p);
    }

    public SupplyErrorCode getCode() {
        return code;
    }

    public Map<String, Object> getPayload() {
        return payload;
    }
}
