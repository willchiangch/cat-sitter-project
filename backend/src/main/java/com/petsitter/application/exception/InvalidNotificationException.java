package com.petsitter.application.exception;

/**
 * 通知契約違反（SD-NOTIFY §2.4.1 {@code NotificationCommand} 建構檢查、{@code NotificationParams} 型別檢查）：程式錯誤，
 * 不由任何 advice 轉成業務碼 → {@code GlobalExceptionHandler} 500 {@code INTERNAL_ERROR}，觸發轉移整筆回滾（EX-14）。
 * <p>
 * 不用 {@link IllegalArgumentException}：GLOBAL §2.6 把 {@code IllegalArgumentException} 對映 400 {@code VALIDATION_FAILED}，
 * 與 SD 要求的 500 衝突（實作細節，已回寫 SD-NOTIFY §2.4.1）。
 */
public class InvalidNotificationException extends RuntimeException {

    public InvalidNotificationException(String message) {
        super(message);
    }
}
