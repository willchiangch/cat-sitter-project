package com.petsitter.application.exception;

/** SD-NOTIFY §2.4.1 步驟 1：{@code notification_templates} 查無該類型 → 500（EX-14），觸發轉移整筆回滾。 */
public class NotificationTemplateMissingException extends RuntimeException {

    public NotificationTemplateMissingException(String type) {
        super("notification template missing: " + type);
    }
}
