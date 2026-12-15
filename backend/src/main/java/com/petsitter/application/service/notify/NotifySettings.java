package com.petsitter.application.service.notify;

import lombok.Getter;
import lombok.Setter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Duration;

/**
 * {@code app.notify.*} 參數（SD-NOTIFY §8.2，皆可由環境變數覆寫）。有 setter 只為整合測試在執行期調整（例：縮短時間預算、
 * 加長節流間隔），正式程式不呼叫。
 */
@Getter
@Setter
@Component
public class NotifySettings {

    @Value("${app.notify.email.max-attempts:5}")
    private int maxAttempts;

    /** 下次 = 回應時刻 + base × 2^attempts。 */
    @Value("${app.notify.email.backoff-base:PT1M}")
    private Duration backoffBase;

    @Value("${app.notify.email.min-interval:PT0.6S}")
    private Duration minInterval;

    @Value("${app.notify.email.retry-after-cap:PT1H}")
    private Duration retryAfterCap;

    @Value("${app.notify.email.stop-on-429:true}")
    private boolean stopOn429;

    @Value("${app.notify.email.claim-chunk:10}")
    private int claimChunk;

    @Value("${app.notify.email.claim-lease:PT2M}")
    private Duration claimLease;

    @Value("${app.notify.email.request-timeout:PT10S}")
    private Duration requestTimeout;

    @Value("${app.notify.email.connect-timeout:PT5S}")
    private Duration connectTimeout;

    @Value("${app.notify.cron.time-budget:PT50S}")
    private Duration timeBudget;

    @Value("${app.notify.retention-days:90}")
    private int retentionDays;

    @Value("${app.notify.cleanup.batch-size:1000}")
    private int cleanupBatchSize;

    @Value("${app.frontend-base-url}")
    private String frontendBaseUrl;
}
