package com.petsitter.application.service.notify;

import com.petsitter.application.exception.NotificationException;
import tools.jackson.databind.JsonNode;

/**
 * NA8 輸入驗證（SD-NOTIFY §6.3 NA8，BR-2、BR-18、AC-3.3、AC-3.7）：{@code category} 只接受 {@code ORDER_AFFAIR}、
 * {@code REFERRAL}（2026-12-24 起，§13.10 N-3）與 {@code ACCOUNT_AUTH}（後者只接受 {@code enableEmail = true}，no-op）；{@code enableEmail} 必填布林；舊相容欄位
 * {@code enableInApp} 出現且非 {@code true} → 400。驗證先於寫入。
 */
public final class NotificationPreferenceValidator {

    public record Valid(String category, boolean enableEmail) {
    }

    private NotificationPreferenceValidator() {
    }

    public static Valid validate(JsonNode body) {
        if (body == null || !body.isObject()) {
            throw NotificationException.validation("category");
        }
        JsonNode c = body.get("category");
        if (c == null || !c.isString()) {
            throw NotificationException.validation("category");
        }
        String category = c.asString();
        if (!NotificationCategories.ORDER_AFFAIR.equals(category) && !NotificationCategories.REFERRAL.equals(category)
                && !NotificationCategories.ACCOUNT_AUTH.equals(category)) {
            throw NotificationException.validation("category");
        }
        JsonNode e = body.get("enableEmail");
        if (e == null || !e.isBoolean()) {
            throw NotificationException.validation("enableEmail");
        }
        boolean enableEmail = e.asBoolean();
        if (NotificationCategories.ACCOUNT_AUTH.equals(category) && !enableEmail) {
            throw NotificationException.validation("enableEmail");
        }
        JsonNode inApp = body.get("enableInApp");
        if (inApp != null && !inApp.isNull() && !(inApp.isBoolean() && inApp.asBoolean())) {
            throw NotificationException.validation("enableInApp");
        }
        return new Valid(category, enableEmail);
    }
}
