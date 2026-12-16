package com.petsitter.application.service;

import com.petsitter.application.service.notify.NotificationCategories;
import com.petsitter.application.service.notify.NotificationCommand;
import com.petsitter.application.service.notify.NotificationParams;
import com.petsitter.application.service.notify.NotificationService;
import com.petsitter.application.service.order.OrderQueryService;
import com.petsitter.application.service.order.OrderSnapshotService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;

/**
 * PRD-013 媒體到期提醒單筆處理（SD-CARE 範圍，未重建）。SD-ORDER M15 / M32：不再整列 save 訂單，
 * 改呼叫 {@code OrderSnapshotService.markMediaExpiryWarned}（單欄 UPDATE）。SD-NOTIFY §13.6 M-5：交易內直接 enqueue
 * （過渡範本 {@code MEDIA_EXPIRY_WARNING}，對象 = 保母），取代舊 AFTER_COMMIT 非同步 listener。
 */
@Component
@RequiredArgsConstructor
public class MediaExpiryWarningBatchProcessor {

    private final OrderSnapshotService orderSnapshotService;
    private final NotificationService notificationService;

    @Transactional
    public void processWarning(OrderQueryService.MediaExpiryView order) {
        OffsetDateTime expiryTime = order.completedAt().plusDays(order.mediaRetentionDays());
        notificationService.enqueue(new NotificationCommand(order.ownerId(), "OWNER", order.sitterId(), "MEDIA_EXPIRY_WARNING",
                NotificationCategories.SERVICE_RECORD, false, null, "/owner/orders/" + order.orderId(),
                NotificationParams.of("expiryDate", expiryTime.atZoneSameInstant(NotificationParams.TAIPEI).toLocalDate())));
        orderSnapshotService.markMediaExpiryWarned(order.orderId());
    }
}
