package com.petsitter.interfaces.controller.notify;

import com.petsitter.application.exception.NotificationException;
import com.petsitter.application.service.notify.NotificationEmailDispatcher;
import com.petsitter.application.service.notify.NotificationRetentionService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * 通知排程 NC1 / NC2（SD-NOTIFY §6.5；{@code /api/internal/**} 由 {@code InternalSecretFilter} 驗證 {@code X-Internal-Secret}）。
 * NC1（C11）自 {@code InternalOrderCronController} 移入、NC2 自 {@code InternalCronController} 移入，路徑不變。
 */
@RestController
@RequestMapping("/api/internal/cron/notifications")
@RequiredArgsConstructor
public class InternalNotifyCronController {

    private final NotificationEmailDispatcher dispatcher;
    private final NotificationRetentionService retentionService;

    /** NC1：可選 {@code orderId}（雙方皆測試帳號）、{@code recipientUserId}（測試帳號）；同帶取交集。 */
    @PostMapping("/email-dispatch")
    public NotificationEmailDispatcher.DispatchResult emailDispatch(@RequestParam(required = false) UUID orderId,
                                                                    @RequestParam(required = false) UUID recipientUserId) {
        return dispatcher.dispatch(orderId, recipientUserId);
    }

    /** NC2：可選 {@code recipientUserId}（測試帳號，CQ-14）；帶 {@code orderId} → 400。 */
    @PostMapping("/cleanup")
    public NotificationEmailDispatcher.DispatchResult cleanup(@RequestParam(required = false) String orderId,
                                                              @RequestParam(required = false) UUID recipientUserId) {
        if (orderId != null) {
            throw NotificationException.validation("orderId");
        }
        return retentionService.cleanup(recipientUserId);
    }
}
