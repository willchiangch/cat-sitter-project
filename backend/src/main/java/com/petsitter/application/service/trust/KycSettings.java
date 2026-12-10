package com.petsitter.application.service.trust;

import lombok.Getter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Duration;

/** {@code app.trust.*} 參數（SD-TRUST §8.3；皆可由環境變數覆寫）。 */
@Getter
@Component
public class KycSettings {

    /** BR-8。 */
    @Value("${app.trust.kyc.max-file-bytes:5242880}")
    private long maxFileBytes;

    /** BR-12：V4 簽名網址 300 秒。 */
    @Value("${app.trust.kyc.signed-url-ttl:PT5M}")
    private Duration signedUrlTtl;

    /** BR-13（暫定，NFR-008 核准後覆核）。 */
    @Value("${app.trust.kyc.superseded-file-retention:P30D}")
    private Duration supersededFileRetention;

    /** 技術決策 10：KC2 排程觸發的年齡門檻。 */
    @Value("${app.trust.kyc.orphan-min-age:PT24H}")
    private Duration orphanMinAge;

    /** 每檔上傳逾時（兩檔合計小於冪等認領鎖定 30 秒，§6.4 KC2）。 */
    @Value("${app.trust.kyc.upload-timeout:PT10S}")
    private Duration uploadTimeout;

    @Value("${app.trust.kyc.reject-reason-max:500}")
    private int rejectReasonMax;

    @Value("${app.trust.kyc.suspend-reason-max:300}")
    private int suspendReasonMax;

    @Value("${app.trust.kyc.unsuspend-reason-max:300}")
    private int unsuspendReasonMax;

    @Value("${app.trust.cron.batch-size:200}")
    private int cronBatchSize;

    @Value("${app.trust.cron.time-budget:PT50S}")
    private Duration cronTimeBudget;
}
