package com.petsitter.interfaces.advice;

import com.petsitter.application.exception.AbstractModuleExceptionHandler;
import com.petsitter.application.exception.ApiErrors;
import com.petsitter.application.exception.CommonErrorCode;
import com.petsitter.application.exception.ErrorResponse;
import com.petsitter.application.exception.StorageUnavailableException;
import com.petsitter.application.exception.SupplyErrorCode;
import com.petsitter.application.exception.SupplyException;
import com.petsitter.interfaces.controller.supply.SitterPublicProfileController;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.util.Map;

/**
 * 保母供給專屬例外對映（SD-SUPPLY §6.4），只套 {@code interfaces.controller.supply}。子表唯一約束（{@code ux_spt_order}、
 * {@code ux_spsa_order}、{@code ux_spsa_area}、{@code ux_spp_avatar_key}）23505 → 500（列鎖下不可能併發，屬程式錯誤，D-17）；
 * {@code ux_spp_sitter} → 409 {@code ORDER_BUSY}；其餘沿用基底。
 */
@Slf4j
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(basePackageClasses = SitterPublicProfileController.class)
public class SupplyExceptionHandler extends AbstractModuleExceptionHandler {

    private static final ConstraintError PROGRAM_ERROR = new ConstraintError(HttpStatus.INTERNAL_SERVER_ERROR,
            CommonErrorCode.INTERNAL_ERROR.name(), CommonErrorCode.INTERNAL_ERROR.defaultMessage());

    @Override
    protected Map<String, ConstraintError> uniqueViolationMappings() {
        return Map.of("ux_spt_order", PROGRAM_ERROR, "ux_spsa_order", PROGRAM_ERROR, "ux_spsa_area", PROGRAM_ERROR,
                "ux_spp_avatar_key", PROGRAM_ERROR);
    }

    @ExceptionHandler(SupplyException.class)
    public ResponseEntity<ErrorResponse> handleSupply(SupplyException ex) {
        SupplyErrorCode code = ex.getCode();
        return ApiErrors.of(code.status(), code.name(), code.defaultMessage(), ex.getPayload());
    }

    @ExceptionHandler(StorageUnavailableException.class)
    public ResponseEntity<ErrorResponse> handleStorage(StorageUnavailableException ex) {
        log.error("storage unavailable: {}", ex.getMessage());
        return ApiErrors.of(CommonErrorCode.STORAGE_UNAVAILABLE);
    }
}
