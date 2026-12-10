package com.petsitter.application.service.supply;

import lombok.Getter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Duration;

/** {@code app.supply.*} 參數（SD-SUPPLY §8.1；皆可由環境變數覆寫）。 */
@Getter
@Component
public class SupplySettings {

    @Value("${app.supply.avatar-max-bytes:2097152}")
    private long avatarMaxBytes;

    /** SC1 寬限期：給「已上傳、交易 B 尚未提交」留餘裕。 */
    @Value("${app.supply.avatar-orphan-grace:PT1H}")
    private Duration avatarOrphanGrace;

    @Value("${app.supply.avatar-orphan-max-deletes:500}")
    private int avatarOrphanMaxDeletes;

    /** 小於 Scheduler {@code attempt-deadline} 60s。 */
    @Value("${app.supply.avatar-orphan-time-budget:PT45S}")
    private Duration avatarOrphanTimeBudget;
}
