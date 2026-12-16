package com.petsitter.infrastructure.cron;

import com.petsitter.application.service.fulfill.ServiceReportUploadOrphanCronService;
import com.petsitter.application.service.fulfill.VisitTimeoutCronService;
import com.petsitter.application.service.order.OrderCronService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 僅在本地開發時模擬 Cloud Scheduler（SD-ORDER §8.1 / M27）：每 15 分鐘依序呼叫 C1–C8，每日呼叫 C9、C10；SD-FULFILL FC1、FC2、
 * SD-TRUST KC1 / KC2、SD-SUPPLY SC1、SD-NOTIFY NC1 依各自分鐘（SD-ORDER §8.3 D5）。
 * 測試設定以 {@code app.local-cron.enabled=false} 關閉，避免排程在整合測試中途推進資料。
 */
@Slf4j
@Component
@Profile("local")
@EnableScheduling
@ConditionalOnProperty(name = "app.local-cron.enabled", havingValue = "true", matchIfMissing = true)
@RequiredArgsConstructor
public class LocalCronSimulator {

    private final OrderCronService orderCronService;
    private final com.petsitter.application.service.notify.NotificationEmailDispatcher notificationEmailDispatcher;
    private final com.petsitter.application.service.notify.NotificationRetentionService notificationRetentionService;
    private final VisitTimeoutCronService visitTimeoutCronService;
    private final ServiceReportUploadOrphanCronService orphanCronService;
    private final com.petsitter.application.service.trust.KycFileRetentionJob kycFileRetentionJob;
    private final com.petsitter.application.service.trust.KycOrphanCleanupJob kycOrphanCleanupJob;
    private final com.petsitter.application.service.supply.AvatarOrphanCleanupJob avatarOrphanCleanupJob;

    /** SD-TRUST KC1（{@code 42 3 * * *}）。 */
    @Scheduled(cron = "0 42 3 * * *", zone = "Asia/Taipei")
    public void simulateKycFileRetention() {
        kycFileRetentionJob.run(null);
    }

    /** SD-TRUST KC2（{@code 43 4 * * *}）。 */
    @Scheduled(cron = "0 43 4 * * *", zone = "Asia/Taipei")
    public void simulateKycOrphans() {
        kycOrphanCleanupJob.run(null);
    }

    /** SD-SUPPLY SC1（{@code 58 4 * * *}）。 */
    @Scheduled(cron = "0 58 4 * * *", zone = "Asia/Taipei")
    public void simulateAvatarOrphans() {
        avatarOrphanCleanupJob.run(null);
    }

    /** SD-FULFILL FC1（{@code 7-59/15}）。 */
    @Scheduled(cron = "0 7-59/15 * * * *", zone = "Asia/Taipei")
    public void simulateVisitTimeout() {
        visitTimeoutCronService.run(null);
    }

    /** SD-FULFILL FC2（{@code 27 * * * *}）。 */
    @Scheduled(cron = "0 27 * * * *", zone = "Asia/Taipei")
    public void simulateCareLogOrphans() {
        orphanCronService.run(null);
    }

    /** SD-NOTIFY NC1（{@code 4-59/5}，M-11）。 */
    @Scheduled(cron = "0 4-59/5 * * * *", zone = "Asia/Taipei")
    public void simulateEmailDispatch() {
        notificationEmailDispatcher.dispatch(null, null);
    }

    @Scheduled(cron = "0 */15 * * * *")
    public void simulateOrderCrons() {
        log.info("[LocalCronSimulator] C1–C8");
        orderCronService.reviewExpiry(null);
        orderCronService.paymentReminder(null);
        orderCronService.initialPaymentExpiry(null);
        orderCronService.paymentEscalation(null);
        orderCronService.modificationExpiry(null);
        orderCronService.supplementExpiry(null);
        orderCronService.zombieVisits(null);
        orderCronService.autoComplete(null);
    }

    @Scheduled(cron = "0 0 3 * * ?")
    public void simulateDailyCleanups() {
        log.info("[LocalCronSimulator] C9 / C10 / notification cleanup");
        orderCronService.idempotencyCleanup();
        orderCronService.paymentProofOrphans();
        notificationRetentionService.cleanup(null);
    }
}
