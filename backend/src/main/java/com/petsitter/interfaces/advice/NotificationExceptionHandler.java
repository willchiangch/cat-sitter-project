package com.petsitter.interfaces.advice;

import com.petsitter.application.exception.AbstractModuleExceptionHandler;
import com.petsitter.application.exception.ApiErrors;
import com.petsitter.application.exception.ErrorResponse;
import com.petsitter.application.exception.NotificationException;
import com.petsitter.interfaces.controller.notify.NotificationController;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * 通知模組例外對映（SD-NOTIFY §6.1 / §6.4），只套 {@code interfaces.controller.notify}（NA1–NA8、NC1–NC2、NT1–NT3）。
 * {@link NotificationException} 只用共用碼；其餘（{@code TestDataException}、Spring MVC 格式錯誤、未處理例外）落到 {@code GlobalExceptionHandler}。
 */
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(basePackageClasses = NotificationController.class)
public class NotificationExceptionHandler extends AbstractModuleExceptionHandler {

    @ExceptionHandler(NotificationException.class)
    public ResponseEntity<ErrorResponse> handleNotification(NotificationException ex) {
        return ApiErrors.of(ex.getCode(), ex.getPayload());
    }
}
