package com.petsitter.interfaces.advice;

import com.petsitter.application.exception.AbstractModuleExceptionHandler;
import com.petsitter.application.exception.ApiErrors;
import com.petsitter.application.exception.CommonErrorCode;
import com.petsitter.application.exception.ErrorResponse;
import com.petsitter.application.exception.IdempotencyException;
import com.petsitter.application.exception.KycErrorCode;
import com.petsitter.application.exception.KycException;
import com.petsitter.application.exception.StorageUnavailableException;
import com.petsitter.interfaces.controller.trust.SitterKycController;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * 信任風控專屬例外對映（SD-TRUST §6.5），只套 {@code interfaces.controller.trust}（K1–K9、KC1–KC2、KT1–KT3）。
 * 鎖逾時 / 死結 / {@code @Version} → 409 {@code ORDER_BUSY}；{@code ux_kyc_records_open_pending} 23505 由 Service 轉為
 * {@code KYC_STATE_CONFLICT}（需重查 currentStatus），其他 23505 → {@code ORDER_BUSY}；其餘 SQLSTATE → 500（基底）。
 */
@Slf4j
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(basePackageClasses = SitterKycController.class)
public class TrustExceptionHandler extends AbstractModuleExceptionHandler {

    @ExceptionHandler(KycException.class)
    public ResponseEntity<ErrorResponse> handleKyc(KycException ex) {
        KycErrorCode code = ex.getCode();
        return ApiErrors.of(code.status(), code.name(), code.defaultMessage(), ex.getPayload());
    }

    @ExceptionHandler(IdempotencyException.class)
    public ResponseEntity<ErrorResponse> handleIdempotency(IdempotencyException ex) {
        return ApiErrors.of(ex.getKind().code());
    }

    @ExceptionHandler(StorageUnavailableException.class)
    public ResponseEntity<ErrorResponse> handleStorage(StorageUnavailableException ex) {
        log.error("storage unavailable: {}", ex.getMessage());
        return ApiErrors.of(CommonErrorCode.STORAGE_UNAVAILABLE);
    }
}
