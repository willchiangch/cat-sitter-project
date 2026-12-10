package com.petsitter.application.service.supply;

import com.petsitter.application.exception.SupplyErrorCode;
import com.petsitter.application.exception.SupplyException;
import com.petsitter.application.port.SitterStandingQuery;
import com.petsitter.application.port.SubscriptionQuery;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.UUID;

/**
 * 鎖定 / 停權對公開檔案設定的阻擋（SD-SUPPLY §2.4.2、決策 D-6）：{@code SubscriptionQuery.current().locked()} <b>或</b>
 * {@code SitterStandingQuery.get().suspended()} → 403 {@code SUBSCRIPTION_LOCKED}（判斷順序 S7）。
 */
@Component
@RequiredArgsConstructor
public class SupplyLockPolicy {

    private final SubscriptionQuery subscriptionQuery;
    private final SitterStandingQuery sitterStandingQuery;

    public void requireNotLocked(UUID sitterId) {
        if (subscriptionQuery.current(sitterId).locked() || sitterStandingQuery.get(sitterId).suspended()) {
            throw new SupplyException(SupplyErrorCode.SUBSCRIPTION_LOCKED);
        }
    }
}
