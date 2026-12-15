package com.petsitter.application.exception;

/** SD-NOTIFY §2.4.1 步驟 2：呼叫端 {@code category} / {@code mandatory} 與範本列不符 → 500（BR-4、EX-14）。 */
public class NotificationTemplateMismatchException extends RuntimeException {

    public NotificationTemplateMismatchException(String type) {
        super("notification template category / mandatory mismatch: " + type);
    }
}
