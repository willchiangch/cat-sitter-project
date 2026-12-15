package com.petsitter.application.exception;

/** SD-NOTIFY §7.2：區段外的必要參數缺值或範本語法錯誤 → 500（EX-14）。訊息只含類型，不含參數值。 */
public class NotificationRenderException extends RuntimeException {

    public NotificationRenderException(String type, Throwable cause) {
        super("notification render failed: " + type, cause);
    }
}
