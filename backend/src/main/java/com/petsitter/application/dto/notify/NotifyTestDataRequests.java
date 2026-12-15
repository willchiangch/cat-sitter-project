package com.petsitter.application.dto.notify;

import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

/** SD-NOTIFY §6.6 NT2 / NT3 請求。 */
public final class NotifyTestDataRequests {

    private NotifyTestDataRequests() {
    }

    public record Seed(UUID recipientUserId, String recipientRole, UUID subjectUserId, String type, Map<String, String> params,
                       UUID relatedOrderId, String linkPath, Integer count, OffsetDateTime createdAt, Boolean isRead) {
    }

    public record ShiftTime(Integer minutes) {
    }
}
