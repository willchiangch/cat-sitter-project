package com.petsitter.application.service.notify;

import com.petsitter.application.exception.InvalidNotificationException;

import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * {@code NotificationService.enqueue()} 的參數（SD-NOTIFY §2.4.1）。建構時檢查（違反 → {@link InvalidNotificationException} → 500）：
 * 收件角色只能 OWNER / SITTER；有關聯訂單時必須有對象；對象不得等於收件者；{@code linkPath} 符合站內路徑字元白名單
 * （以 {@code /} 開頭、第二字元不是 {@code /} 或 {@code \}、不含 {@code %}、控制字元、空白、引號、角括號與非 ASCII，≤ 255）。
 */
public record NotificationCommand(UUID recipientUserId, String recipientRole, UUID subjectUserId, String type,
                                  String category, boolean mandatory, UUID relatedOrderId, String linkPath,
                                  NotificationParams params) {

    public static final Set<String> CATEGORIES =
            Set.of("ORDER_AFFAIR", "ACCOUNT_AUTH", "SUBSCRIPTION_MAINTENANCE", "SERVICE_RECORD", "REFERRAL");
    public static final Pattern LINK_PATH = Pattern.compile("^/[A-Za-z0-9_.-][A-Za-z0-9/_.-]{0,253}$");

    public NotificationCommand {
        if (recipientUserId == null) {
            throw new InvalidNotificationException("recipientUserId required");
        }
        if (!"OWNER".equals(recipientRole) && !"SITTER".equals(recipientRole)) {
            throw new InvalidNotificationException("recipientRole must be OWNER or SITTER");
        }
        if (type == null || type.isBlank()) {
            throw new InvalidNotificationException("type required");
        }
        if (category == null || !CATEGORIES.contains(category)) {
            throw new InvalidNotificationException("category invalid");
        }
        if (relatedOrderId != null && subjectUserId == null) {
            throw new InvalidNotificationException("subjectUserId required when relatedOrderId is set");
        }
        if (recipientUserId.equals(subjectUserId)) {
            throw new InvalidNotificationException("subjectUserId must differ from recipientUserId");
        }
        if (linkPath == null || !LINK_PATH.matcher(linkPath).matches()) {
            throw new InvalidNotificationException("linkPath not allowed");
        }
        params = params == null ? NotificationParams.empty() : params;
    }
}
